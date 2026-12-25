import type { SecuritySeverity } from './types';

export type ManifestEcosystem = 'npm' | 'PyPI' | 'Maven';

export interface ManifestFile {
  path: string;
  content: string;
  ecosystem: ManifestEcosystem;
}

export interface ParsedDependency {
  name: string;
  version: string;
  ecosystem: ManifestEcosystem;
  manifestPath: string;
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
const MAX_DEPS_PER_SCAN = 120;
const MAX_VULN_DETAILS = 12;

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

  // Extract first concrete numeric version like 1.2.3 or 4.18.2-beta.1
  const match = trimmed.match(/(\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?)/);
  return match ? match[1] : null;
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

export function parseRequirementsTxt(
  content: string,
  manifestPath: string
): ParsedDependency[] {
  const deps: ParsedDependency[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    if (!line || line.startsWith('-')) continue;

    // Match package==1.2.3, package[extra]>=1.2.3, package~=1.2.3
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
    if (rawVersion.includes('${')) continue; // Skip unresolved Maven property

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

  for (const manifest of manifests) {
    let parsed: ParsedDependency[] = [];
    if (manifest.ecosystem === 'npm') {
      parsed = parsePackageJson(manifest.content, manifest.path);
    } else if (manifest.ecosystem === 'PyPI') {
      parsed = parseRequirementsTxt(manifest.content, manifest.path);
    } else if (manifest.ecosystem === 'Maven') {
      parsed = parsePomXml(manifest.content, manifest.path);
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

  // Fallback to CVSS numeric score if present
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

/**
 * Batch-queries OSV.dev for known CVEs across package.json, requirements.txt, and pom.xml.
 * Fails gracefully (returns []) if OSV.dev is unreachable so audits never crash.
 */
export async function scanDependenciesWithOSV(
  manifests: ManifestFile[]
): Promise<DependencyCveFinding[]> {
  const deps = extractDependencies(manifests);
  if (deps.length === 0) return [];

  let batchData: OsvBatchResponse;
  try {
    const res = await fetch(OSV_BATCH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        queries: deps.map((dep) => ({
          package: { name: dep.name, ecosystem: dep.ecosystem },
          version: dep.version,
        })),
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(OSV_TIMEOUT_MS),
    });

    if (!res.ok) return [];
    batchData = (await res.json()) as OsvBatchResponse;
  } catch {
    return [];
  }

  const hits: Array<{ dep: ParsedDependency; vulnId: string }> = [];
  const seenVulnKeys = new Set<string>();

  (batchData.results ?? []).forEach((result, index) => {
    const dep = deps[index];
    if (!dep || !result.vulns?.length) return;

    for (const vuln of result.vulns) {
      const key = `${dep.name}@${dep.version}:${vuln.id}`;
      if (seenVulnKeys.has(key)) continue;
      seenVulnKeys.add(key);
      hits.push({ dep, vulnId: vuln.id });
    }
  });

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

    return {
      id: `osv-${idx}-${vulnId}`,
      category: 'dependency_cves',
      severity,
      title: `${dep.name}@${dep.version} — ${displayId}`,
      file: dep.manifestPath,
      evidence: `${dep.ecosystem}: ${dep.name}@${dep.version} — ${summary}`,
      fix: fixedVersion
        ? `Upgrade ${dep.name} to >= ${fixedVersion} in ${dep.manifestPath}.`
        : `Upgrade ${dep.name} to a patched release and review advisory ${vulnId}.`,
    };
  });
}
