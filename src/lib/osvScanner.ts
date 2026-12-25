import type { SecuritySeverity } from './types';

export type ManifestEcosystem = 'npm' | 'PyPI' | 'Maven';

export type ManifestKind =
  | 'package.json'
  | 'package-lock.json'
  | 'pnpm-lock.yaml'
  | 'requirements.txt'
  | 'poetry.lock'
  | 'pom.xml';

export interface ManifestFile {
  path: string;
  content: string;
  ecosystem: ManifestEcosystem;
  kind?: ManifestKind;
}

export interface ParsedDependency {
  name: string;
  version: string;
  ecosystem: ManifestEcosystem;
  manifestPath: string;
  isTransitive?: boolean;
}

export interface DependencyCveFinding {
  id: string;
  category: 'dependency_cves';
  severity: SecuritySeverity;
  title: string;
  file: string;
  evidence: string;
  fix: string;
}

interface OsvBatchResponse {
  results?: Array<{
    vulns?: Array<{ id: string; modified?: string }>;
  }>;
}

interface OsvVulnDetail {
  id: string;
  summary?: string;
  aliases?: string[];
  database_specific?: {
    severity?: string;
  };
  severity?: Array<{
    type?: string;
    score?: string;
  }>;
  affected?: Array<{
    ranges?: Array<{
      events?: Array<{ introduced?: string; fixed?: string }>;
    }>;
  }>;
}

const OSV_BATCH_URL = 'https://api.osv.dev/v1/querybatch';
const OSV_VULN_URL = 'https://api.osv.dev/v1/vulns';
const OSV_TIMEOUT_MS = 8_000;
const MAX_DEPS_PER_SCAN = 400;
const OSV_BATCH_CHUNK_SIZE = 200;
const MAX_VULN_DETAILS = 15;

function cleanSemver(raw: string): string | null {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed === '*' ||
    /^(latest|next|canary|workspace:|file:|link:|git\+|https?:|github:)/i.test(
      trimmed
    )
  ) {
    return null;
  }

  const match = trimmed.match(/(\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?)/);
  return match ? match[1] : null;
}

function inferManifestKind(manifest: ManifestFile): ManifestKind {
  if (manifest.kind) return manifest.kind;
  const fileName = manifest.path.split('/').pop()?.toLowerCase() ?? '';
  if (fileName === 'package-lock.json') return 'package-lock.json';
  if (fileName === 'pnpm-lock.yaml') return 'pnpm-lock.yaml';
  if (fileName === 'poetry.lock') return 'poetry.lock';
  if (fileName === 'requirements.txt') return 'requirements.txt';
  if (fileName === 'pom.xml') return 'pom.xml';
  return 'package.json';
}

export function parsePackageJson(
  content: string,
  manifestPath: string
): ParsedDependency[] {
  try {
    const parsed = JSON.parse(content) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    const merged = {
      ...(parsed.dependencies ?? {}),
      ...(parsed.devDependencies ?? {}),
    };

    const deps: ParsedDependency[] = [];
    for (const [name, rawVersion] of Object.entries(merged)) {
      if (typeof rawVersion !== 'string') continue;
      const version = cleanSemver(rawVersion);
      if (!version) continue;
      deps.push({
        name,
        version,
        ecosystem: 'npm',
        manifestPath,
      });
    }
    return deps;
  } catch {
    return [];
  }
}

/**
 * Parses npm package-lock.json (v2/v3 `packages` map + v1 `dependencies` tree)
 * to extract exact resolved transitive versions.
 */
export function parsePackageLockJson(
  content: string,
  manifestPath: string
): ParsedDependency[] {
  try {
    const parsed = JSON.parse(content) as {
      packages?: Record<
        string,
        { version?: string; link?: boolean; resolved?: string }
      >;
      dependencies?: Record<
        string,
        { version?: string; dependencies?: Record<string, unknown> }
      >;
    };

    const deps: ParsedDependency[] = [];

    if (parsed.packages && typeof parsed.packages === 'object') {
      for (const [pkgPath, meta] of Object.entries(parsed.packages)) {
        if (!pkgPath || !meta || meta.link || typeof meta.version !== 'string') {
          continue;
        }
        const marker = 'node_modules/';
        const lastIdx = pkgPath.lastIndexOf(marker);
        if (lastIdx === -1) continue;
        const name = pkgPath.slice(lastIdx + marker.length).trim();
        const version = cleanSemver(meta.version);
        if (!name || !version) continue;

        deps.push({
          name,
          version,
          ecosystem: 'npm',
          manifestPath,
          isTransitive: pkgPath.indexOf(marker) !== lastIdx,
        });
      }
      return deps;
    }

    const walkV1 = (
      tree: Record<string, { version?: string; dependencies?: Record<string, unknown> }>,
      depth: number
    ) => {
      if (depth > 8) return;
      for (const [name, meta] of Object.entries(tree)) {
        if (!meta || typeof meta !== 'object') continue;
        if (typeof meta.version === 'string') {
          const version = cleanSemver(meta.version);
          if (version) {
            deps.push({
              name,
              version,
              ecosystem: 'npm',
              manifestPath,
              isTransitive: depth > 0,
            });
          }
        }
        if (meta.dependencies && typeof meta.dependencies === 'object') {
          walkV1(
            meta.dependencies as Record<
              string,
              { version?: string; dependencies?: Record<string, unknown> }
            >,
            depth + 1
          );
        }
      }
    };

    if (parsed.dependencies && typeof parsed.dependencies === 'object') {
      walkV1(parsed.dependencies, 0);
    }

    return deps;
  } catch {
    return [];
  }
}

/**
 * Parses pnpm-lock.yaml (v6 and v9 `packages:` section) for resolved transitive versions.
 */
export function parsePnpmLockYaml(
  content: string,
  manifestPath: string
): ParsedDependency[] {
  const deps: ParsedDependency[] = [];
  const lines = content.split(/\r?\n/);
  let inPackages = false;

  for (const rawLine of lines) {
    if (/^packages:\s*$/.test(rawLine)) {
      inPackages = true;
      continue;
    }
    if (inPackages && /^[A-Za-z0-9_-]+:\s*/.test(rawLine)) {
      inPackages = false;
      continue;
    }
    if (!inPackages) continue;

    const entryMatch = rawLine.match(/^  ['"]?\/?([^'"\s:]+)['"]?:\s*$/);
    if (!entryMatch) continue;

    const rawKey = entryMatch[1].split('(')[0].split('_')[0];
    const atIdx = rawKey.lastIndexOf('@');
    if (atIdx <= 0) continue;

    const name = rawKey.slice(0, atIdx);
    const version = cleanSemver(rawKey.slice(atIdx + 1));
    if (!name || !version) continue;

    deps.push({
      name,
      version,
      ecosystem: 'npm',
      manifestPath,
      isTransitive: true,
    });
  }

  return deps;
}

/**
 * Parses Python poetry.lock `[[package]]` entries for exact resolved PyPI versions.
 */
export function parsePoetryLock(
  content: string,
  manifestPath: string
): ParsedDependency[] {
  const deps: ParsedDependency[] = [];
  const blocks = content.split(/^\[\[package\]\]\s*$/m).slice(1);

  for (const block of blocks) {
    const nameMatch = block.match(/^\s*name\s*=\s*["']([^"']+)["']/m);
    const versionMatch = block.match(/^\s*version\s*=\s*["']([^"']+)["']/m);
    if (!nameMatch || !versionMatch) continue;

    const version = cleanSemver(versionMatch[1]);
    if (!version) continue;

    deps.push({
      name: nameMatch[1],
      version,
      ecosystem: 'PyPI',
      manifestPath,
      isTransitive: true,
    });
  }

  return deps;
}

export function parseRequirementsTxt(
  content: string,
  manifestPath: string
): ParsedDependency[] {
  const deps: ParsedDependency[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    if (!line || line.startsWith('-')) continue;

    const match = line.match(
      /^([A-Za-z0-9_.-]+)(?:\[[^\]]+\])?\s*(?:===|==|~=|>=)\s*([0-9A-Za-z._-]+)/
    );
    if (!match) continue;

    const version = cleanSemver(match[2]);
    if (!version) continue;

    deps.push({
      name: match[1],
      version,
      ecosystem: 'PyPI',
      manifestPath,
    });
  }

  return deps;
}

export function parsePomXml(
  content: string,
  manifestPath: string
): ParsedDependency[] {
  const deps: ParsedDependency[] = [];
  const blockRegex = /<dependency\b[^>]*>([\s\S]*?)<\/dependency>/gi;

  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(content)) !== null) {
    const block = match[1];
    const groupMatch = block.match(/<groupId>\s*([^<\s]+)\s*<\/groupId>/i);
    const artifactMatch = block.match(
      /<artifactId>\s*([^<\s]+)\s*<\/artifactId>/i
    );
    const versionMatch = block.match(/<version>\s*([^<\s]+)\s*<\/version>/i);

    if (!groupMatch || !artifactMatch || !versionMatch) continue;
    const rawVersion = versionMatch[1];
    if (rawVersion.includes('${')) continue;

    const version = cleanSemver(rawVersion);
    if (!version) continue;

    deps.push({
      name: `${groupMatch[1]}:${artifactMatch[1]}`,
      version,
      ecosystem: 'Maven',
      manifestPath,
    });
  }

  return deps;
}

export function extractDependencies(
  manifests: ManifestFile[]
): ParsedDependency[] {
  const seen = new Set<string>();
  const all: ParsedDependency[] = [];

  const ordered = [...manifests].sort((a, b) => {
    const aLock = inferManifestKind(a).includes('lock') ? 1 : 0;
    const bLock = inferManifestKind(b).includes('lock') ? 1 : 0;
    return aLock - bLock;
  });

  for (const manifest of ordered) {
    const kind = inferManifestKind(manifest);
    let parsed: ParsedDependency[] = [];

    switch (kind) {
      case 'package.json':
        parsed = parsePackageJson(manifest.content, manifest.path);
        break;
      case 'package-lock.json':
        parsed = parsePackageLockJson(manifest.content, manifest.path);
        break;
      case 'pnpm-lock.yaml':
        parsed = parsePnpmLockYaml(manifest.content, manifest.path);
        break;
      case 'requirements.txt':
        parsed = parseRequirementsTxt(manifest.content, manifest.path);
        break;
      case 'poetry.lock':
        parsed = parsePoetryLock(manifest.content, manifest.path);
        break;
      case 'pom.xml':
        parsed = parsePomXml(manifest.content, manifest.path);
        break;
    }

    for (const dep of parsed) {
      const key = `${dep.ecosystem}:${dep.name.toLowerCase()}@${dep.version}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push(dep);
      if (all.length >= MAX_DEPS_PER_SCAN) return all;
    }
  }

  return all;
}

function mapOsvSeverity(detail: OsvVulnDetail): SecuritySeverity {
  const dbSev = detail.database_specific?.severity?.toUpperCase();
  if (dbSev === 'CRITICAL') return 'critical';
  if (dbSev === 'HIGH') return 'high';
  if (dbSev === 'MODERATE' || dbSev === 'MEDIUM' || dbSev === 'LOW') {
    return 'medium';
  }

  for (const s of detail.severity ?? []) {
    const numeric = Number.parseFloat(s.score ?? '');
    if (!Number.isNaN(numeric)) {
      if (numeric >= 9.0) return 'critical';
      if (numeric >= 7.0) return 'high';
      return 'medium';
    }
  }

  return 'high';
}

function extractFixedVersion(detail: OsvVulnDetail): string | null {
  for (const affected of detail.affected ?? []) {
    for (const range of affected.ranges ?? []) {
      for (const event of range.events ?? []) {
        if (event.fixed) return event.fixed;
      }
    }
  }
  return null;
}

async function fetchVulnDetail(id: string): Promise<OsvVulnDetail | null> {
  try {
    const res = await fetch(`${OSV_VULN_URL}/${encodeURIComponent(id)}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(OSV_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as OsvVulnDetail;
  } catch {
    return null;
  }
}

async function queryOsvChunk(
  chunk: ParsedDependency[]
): Promise<Array<{ dep: ParsedDependency; vulnId: string }>> {
  try {
    const res = await fetch(OSV_BATCH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        queries: chunk.map((dep) => ({
          package: { name: dep.name, ecosystem: dep.ecosystem },
          version: dep.version,
        })),
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(OSV_TIMEOUT_MS),
    });

    if (!res.ok) return [];
    const batchData = (await res.json()) as OsvBatchResponse;
    const hits: Array<{ dep: ParsedDependency; vulnId: string }> = [];

    (batchData.results ?? []).forEach((result, index) => {
      const dep = chunk[index];
      if (!dep || !result.vulns?.length) return;
      for (const vuln of result.vulns) {
        hits.push({ dep, vulnId: vuln.id });
      }
    });

    return hits;
  } catch {
    return [];
  }
}

/**
 * Batch-queries OSV.dev for known CVEs across direct manifests AND transitive lockfiles
 * (package.json, package-lock.json, pnpm-lock.yaml, requirements.txt, poetry.lock, pom.xml).
 */
export async function scanDependenciesWithOSV(
  manifests: ManifestFile[]
): Promise<DependencyCveFinding[]> {
  const deps = extractDependencies(manifests);
  if (deps.length === 0) return [];

  const chunks: ParsedDependency[][] = [];
  for (let i = 0; i < deps.length; i += OSV_BATCH_CHUNK_SIZE) {
    chunks.push(deps.slice(i, i + OSV_BATCH_CHUNK_SIZE));
  }

  const chunkResults = await Promise.all(chunks.map((c) => queryOsvChunk(c)));
  const hits: Array<{ dep: ParsedDependency; vulnId: string }> = [];
  const seenVulnKeys = new Set<string>();

  for (const list of chunkResults) {
    for (const hit of list) {
      const key = `${hit.dep.name}@${hit.dep.version}:${hit.vulnId}`;
      if (seenVulnKeys.has(key)) continue;
      seenVulnKeys.add(key);
      hits.push(hit);
    }
  }

  if (hits.length === 0) return [];

  const cappedHits = hits.slice(0, MAX_VULN_DETAILS);
  const uniqueIds = Array.from(new Set(cappedHits.map((h) => h.vulnId)));
  const detailEntries = await Promise.all(
    uniqueIds.map(async (id) => [id, await fetchVulnDetail(id)] as const)
  );
  const detailMap = new Map<string, OsvVulnDetail | null>(detailEntries);

  return cappedHits.map(({ dep, vulnId }, idx) => {
    const detail = detailMap.get(vulnId);
    const cveAlias = detail?.aliases?.find((a) => a.startsWith('CVE-'));
    const displayId = cveAlias ? `${cveAlias} (${vulnId})` : vulnId;
    const severity = detail ? mapOsvSeverity(detail) : 'high';
    const fixedVersion = detail ? extractFixedVersion(detail) : null;
    const summary = detail?.summary?.trim() || 'Known dependency vulnerability';
    const scopeTag = dep.isTransitive ? ' [transitive]' : '';

    return {
      id: `osv-${idx}-${vulnId}`,
      category: 'dependency_cves',
      severity,
      title: `${dep.name}@${dep.version}${scopeTag} — ${displayId}`,
      file: dep.manifestPath,
      evidence: `${dep.ecosystem}: ${dep.name}@${dep.version} — ${summary}`,
      fix: fixedVersion
        ? `Upgrade ${dep.name} to >= ${fixedVersion} (or add an override/resolution) in ${dep.manifestPath}.`
        : `Upgrade ${dep.name} to a patched release and review advisory ${vulnId}.`,
    };
  });
}
