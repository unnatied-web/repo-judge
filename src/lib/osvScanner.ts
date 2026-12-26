import type { SecuritySeverity } from './types';
import {
  cleanSemver,
  parsePackageLockJson,
  parsePnpmLockYaml,
  parsePoetryLock,
  type ManifestEcosystem,
  type ManifestFile,
  type ManifestKind,
  type ParsedDependency,
} from './lockfileParsers';

export { parsePackageLockJson, parsePnpmLockYaml, parsePoetryLock };
export type { ManifestEcosystem, ManifestFile, ManifestKind, ParsedDependency };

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
  database_specific?: { severity?: string };
  severity?: Array<{ type?: string; score?: string }>;
  affected?: Array<{
    ranges?: Array<{ events?: Array<{ introduced?: string; fixed?: string }> }>;
  }>;
}

const OSV_BATCH_URL = 'https://api.osv.dev/v1/querybatch';
const OSV_VULN_URL = 'https://api.osv.dev/v1/vulns';
const OSV_TIMEOUT_MS = 8_000;
const MAX_DEPS_PER_SCAN = 400;
const OSV_BATCH_CHUNK_SIZE = 200;
const MAX_VULN_DETAILS = 15;

const KIND_BY_FILENAME: Record<string, ManifestKind> = {
  'package.json': 'package.json',
  'package-lock.json': 'package-lock.json',
  'pnpm-lock.yaml': 'pnpm-lock.yaml',
  'requirements.txt': 'requirements.txt',
  'poetry.lock': 'poetry.lock',
  'pom.xml': 'pom.xml',
};

function inferManifestKind(manifest: ManifestFile): ManifestKind {
  if (manifest.kind) return manifest.kind;
  const fileName = manifest.path.split('/').pop()?.toLowerCase() ?? '';
  return KIND_BY_FILENAME[fileName] ?? 'package.json';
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
      deps.push({ name, version, ecosystem: 'npm', manifestPath });
    }
    return deps;
  } catch {
    return [];
  }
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
    deps.push({ name: match[1], version, ecosystem: 'PyPI', manifestPath });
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
    const group = block.match(/<groupId>\s*([^<\s]+)\s*<\/groupId>/i)?.[1];
    const artifact = block.match(
      /<artifactId>\s*([^<\s]+)\s*<\/artifactId>/i
    )?.[1];
    const rawVersion = block.match(/<version>\s*([^<\s]+)\s*<\/version>/i)?.[1];
    if (!group || !artifact || !rawVersion || rawVersion.includes('${')) {
      continue;
    }
    const version = cleanSemver(rawVersion);
    if (!version) continue;
    deps.push({
      name: `${group}:${artifact}`,
      version,
      ecosystem: 'Maven',
      manifestPath,
    });
  }
  return deps;
}

const MANIFEST_PARSERS: Record<
  ManifestKind,
  (content: string, manifestPath: string) => ParsedDependency[]
> = {
  'package.json': parsePackageJson,
  'package-lock.json': parsePackageLockJson,
  'pnpm-lock.yaml': parsePnpmLockYaml,
  'requirements.txt': parseRequirementsTxt,
  'poetry.lock': parsePoetryLock,
  'pom.xml': parsePomXml,
};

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
    const parser = MANIFEST_PARSERS[inferManifestKind(manifest)];
    for (const dep of parser(manifest.content, manifest.path)) {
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
  const numeric = (detail.severity ?? [])
    .map((s) => Number.parseFloat(s.score ?? ''))
    .find((n) => !Number.isNaN(n));
  if (numeric === undefined) return 'high';
  if (numeric >= 9.0) return 'critical';
  return numeric >= 7.0 ? 'high' : 'medium';
}

function extractFixedVersion(detail: OsvVulnDetail): string | null {
  const events = (detail.affected ?? [])
    .flatMap((a) => a.ranges ?? [])
    .flatMap((r) => r.events ?? []);
  return events.find((e) => Boolean(e.fixed))?.fixed ?? null;
}

async function fetchVulnDetail(id: string): Promise<OsvVulnDetail | null> {
  try {
    const res = await fetch(`${OSV_VULN_URL}/${encodeURIComponent(id)}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(OSV_TIMEOUT_MS),
    });
    return res.ok ? ((await res.json()) as OsvVulnDetail) : null;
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
    return (batchData.results ?? []).flatMap((result, index) => {
      const dep = chunk[index];
      if (!dep || !result.vulns?.length) return [];
      return result.vulns.map((vuln) => ({ dep, vulnId: vuln.id }));
    });
  } catch {
    return [];
  }
}

export async function scanDependenciesWithOSV(
  manifests: ManifestFile[]
): Promise<DependencyCveFinding[]> {
  const deps = extractDependencies(manifests);
  if (deps.length === 0) return [];

  const chunks: ParsedDependency[][] = [];
  for (let i = 0; i < deps.length; i += OSV_BATCH_CHUNK_SIZE) {
    chunks.push(deps.slice(i, i + OSV_BATCH_CHUNK_SIZE));
  }

  const rawHits = (await Promise.all(chunks.map(queryOsvChunk))).flat();
  const seenVulnKeys = new Set<string>();
  const hits = rawHits.filter((hit) => {
    const key = `${hit.dep.name}@${hit.dep.version}:${hit.vulnId}`;
    if (seenVulnKeys.has(key)) return false;
    seenVulnKeys.add(key);
    return true;
  });
  if (hits.length === 0) return [];

  const cappedHits = hits.slice(0, MAX_VULN_DETAILS);
  const uniqueIds = Array.from(new Set(cappedHits.map((h) => h.vulnId)));
  const detailMap = new Map<string, OsvVulnDetail | null>(
    await Promise.all(
      uniqueIds.map(async (id) => [id, await fetchVulnDetail(id)] as const)
    )
  );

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
        ? `Upgrade ${dep.name} to >= ${fixedVersion} in ${dep.manifestPath}.`
        : `Upgrade ${dep.name} to a patched release and review advisory ${vulnId}.`,
    };
  });
}
