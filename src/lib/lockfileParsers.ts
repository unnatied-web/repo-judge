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

export function cleanSemver(raw: string): string | null {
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

function parseV2Packages(
  packages: Record<string, { version?: string; link?: boolean }>,
  manifestPath: string
): ParsedDependency[] {
  const deps: ParsedDependency[] = [];
  const marker = 'node_modules/';

  for (const [pkgPath, meta] of Object.entries(packages)) {
    if (!pkgPath || !meta || meta.link || typeof meta.version !== 'string') {
      continue;
    }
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

function walkV1Tree(
  tree: Record<
    string,
    { version?: string; dependencies?: Record<string, unknown> }
  >,
  manifestPath: string,
  depth: number,
  deps: ParsedDependency[]
): void {
  if (depth > 8) return;
  for (const [name, meta] of Object.entries(tree)) {
    if (!meta || typeof meta !== 'object') continue;
    const version =
      typeof meta.version === 'string' ? cleanSemver(meta.version) : null;
    if (version) {
      deps.push({
        name,
        version,
        ecosystem: 'npm',
        manifestPath,
        isTransitive: depth > 0,
      });
    }
    if (meta.dependencies && typeof meta.dependencies === 'object') {
      walkV1Tree(
        meta.dependencies as Record<
          string,
          { version?: string; dependencies?: Record<string, unknown> }
        >,
        manifestPath,
        depth + 1,
        deps
      );
    }
  }
}

export function parsePackageLockJson(
  content: string,
  manifestPath: string
): ParsedDependency[] {
  try {
    const parsed = JSON.parse(content) as {
      packages?: Record<string, { version?: string; link?: boolean }>;
      dependencies?: Record<
        string,
        { version?: string; dependencies?: Record<string, unknown> }
      >;
    };

    if (parsed.packages && typeof parsed.packages === 'object') {
      return parseV2Packages(parsed.packages, manifestPath);
    }

    const deps: ParsedDependency[] = [];
    if (parsed.dependencies && typeof parsed.dependencies === 'object') {
      walkV1Tree(parsed.dependencies, manifestPath, 0, deps);
    }
    return deps;
  } catch {
    return [];
  }
}

export function parsePnpmLockYaml(
  content: string,
  manifestPath: string
): ParsedDependency[] {
  const deps: ParsedDependency[] = [];
  let inPackages = false;

  for (const rawLine of content.split(/\r?\n/)) {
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
