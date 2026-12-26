import type { ParsedDependency } from './osvScanner';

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
      tree: Record<
        string,
        { version?: string; dependencies?: Record<string, unknown> }
      >,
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
  const blocks = content.split(/^[[package]]\s*$/m).slice(1);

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
