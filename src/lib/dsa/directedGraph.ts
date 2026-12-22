import type {
  DependencyEdge,
  DependencyGraphResult,
  GraphNodeReport,
  SourceFile,
} from '../types';

const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.py', '.java'];

const INDEX_FILES = [
  '/index.ts',
  '/index.tsx',
  '/index.js',
  '/index.jsx',
  '/__init__.py',
];

const ENTRY_FILE_PATTERNS: RegExp[] = [
  /(^|\/)(page|layout|route|loading|error|not-found|middleware)\.(ts|tsx|js|jsx)$/,
  /(^|\/)(index|main|app)\.(ts|tsx|js|jsx|py)$/,
  /(^|\/)Main\.java$/,
  /(^|\/)(next|tailwind|postcss|eslint|vite)\.config\.(ts|js|mjs|cjs)$/,
  /\.(test|spec)\.(ts|tsx|js|jsx|py)$/,
];

function normalizePath(rawPath: string): string {
  const parts = rawPath.replace(/\\/g, '/').split('/');
  const resolved: string[] = [];

  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

function getDirname(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx === -1 ? '' : filePath.slice(0, idx);
}

function isEntryPoint(filePath: string): boolean {
  return ENTRY_FILE_PATTERNS.some((pattern) => pattern.test(filePath));
}

function extractRawImports(file: SourceFile): string[] {
  const imports = new Set<string>();
  const { content, language } = file;

  if (
    language === 'ts' ||
    language === 'tsx' ||
    language === 'js' ||
    language === 'jsx'
  ) {
    const fromRegex =
      /\b(?:import|export)\s+(?:type\s+)?(?:\{[^}]*\}|\*\s+as\s+\w+|\w+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+\w+))?)\s+from\s+['"]([^'"]+)['"]/g;
    const sideEffectRegex = /^\s*import\s+['"]([^'"]+)['"]/gm;
    const callRegex = /\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

    for (const regex of [fromRegex, sideEffectRegex, callRegex]) {
      let match: RegExpExecArray | null;
      while ((match = regex.exec(content)) !== null) {
        if (match[1]) imports.add(match[1]);
      }
    }
  } else if (language === 'py') {
    const fromPyRegex = /^\s*from\s+(\.+[\w.]*|[\w.]+)\s+import\b/gm;
    const importPyRegex = /^\s*import\s+([\w.]+)/gm;

    for (const regex of [fromPyRegex, importPyRegex]) {
      let match: RegExpExecArray | null;
      while ((match = regex.exec(content)) !== null) {
        if (match[1]) imports.add(`py:${match[1]}`);
      }
    }
  }

  return Array.from(imports);
}

function resolveImportPath(
  fromFile: string,
  specifier: string,
  fileSet: Set<string>
): string | null {
  let baseCandidate: string | null = null;

  if (specifier.startsWith('py:')) {
    const pyModule = specifier.slice(3);
    const leadingDots = pyModule.match(/^\.+/)?.[0].length ?? 0;
    const moduleBody = pyModule.slice(leadingDots).replace(/\./g, '/');

    if (leadingDots > 0) {
      let baseDir = getDirname(fromFile);
      for (let i = 1; i < leadingDots; i++) {
        baseDir = getDirname(baseDir);
      }
      baseCandidate = normalizePath(`${baseDir}/${moduleBody}`);
    } else {
      baseCandidate = normalizePath(moduleBody);
    }
  } else if (specifier.startsWith('./') || specifier.startsWith('../')) {
    const dir = getDirname(fromFile);
    baseCandidate = normalizePath(`${dir}/${specifier}`);
  } else if (specifier.startsWith('@/')) {
    baseCandidate = normalizePath(`src/${specifier.slice(2)}`);
  } else {
    // External package (e.g. react, lucide-react) — ignore for internal graph
    return null;
  }

  if (fileSet.has(baseCandidate)) return baseCandidate;

  for (const ext of RESOLVE_EXTENSIONS) {
    const withExt = `${baseCandidate}${ext}`;
    if (fileSet.has(withExt)) return withExt;
  }

  for (const idxSuffix of INDEX_FILES) {
    const withIndex = `${baseCandidate}${idxSuffix}`;
    if (fileSet.has(withIndex)) return withIndex;
  }

  return null;
}

function canonicalCycleKey(cycle: string[]): string {
  if (cycle.length === 0) return '';
  let minIdx = 0;
  for (let i = 1; i < cycle.length; i++) {
    if (cycle[i] < cycle[minIdx]) minIdx = i;
  }
  const rotated = [...cycle.slice(minIdx), ...cycle.slice(0, minIdx)];
  return rotated.join(' -> ');
}

/**
 * Builds an internal dependency graph in O(V + E), runs 3-color DFS
 * to find circular imports without diamond false-positives, and runs BFS
 * from entry points to detect unreferenced orphan files.
 */
export function analyzeDependencyGraph(
  files: SourceFile[]
): DependencyGraphResult {
  const normalizedFiles = files.map((file) => ({
    ...file,
    path: normalizePath(file.path),
  }));

  const fileSet = new Set(normalizedFiles.map((f) => f.path));
  const adjacency = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  const outDegree = new Map<string, number>();
  const rawEdges: Array<{ source: string; target: string }> = [];
  const seenEdges = new Set<string>();

  for (const file of normalizedFiles) {
    adjacency.set(file.path, []);
    inDegree.set(file.path, 0);
    outDegree.set(file.path, 0);
  }

  for (const file of normalizedFiles) {
    const rawImports = extractRawImports(file);
    for (const specifier of rawImports) {
      const target = resolveImportPath(file.path, specifier, fileSet);
      if (!target || target === file.path) continue;

      const edgeKey = `${file.path}->${target}`;
      if (seenEdges.has(edgeKey)) continue;
      seenEdges.add(edgeKey);

      adjacency.get(file.path)!.push(target);
      outDegree.set(file.path, (outDegree.get(file.path) ?? 0) + 1);
      inDegree.set(target, (inDegree.get(target) ?? 0) + 1);
      rawEdges.push({ source: file.path, target });
    }
  }

  // 1) 3-color DFS cycle detection: 0 = unvisited, 1 = visiting (on stack), 2 = finished
  const color = new Map<string, 0 | 1 | 2>();
  const pathStack: string[] = [];
  const stackIndex = new Map<string, number>();
  const cycleKeys = new Set<string>();
  const cycleEdgeKeys = new Set<string>();
  const cycleNodes = new Set<string>();
  const cycles: string[][] = [];

  const dfs = (node: string): void => {
    color.set(node, 1);
    stackIndex.set(node, pathStack.length);
    pathStack.push(node);

    const neighbors = adjacency.get(node) ?? [];
    for (const neighbor of neighbors) {
      const state = color.get(neighbor) ?? 0;

      if (state === 1) {
        const startIdx = stackIndex.get(neighbor)!;
        const cycle = pathStack.slice(startIdx);
        const key = canonicalCycleKey(cycle);

        if (!cycleKeys.has(key)) {
          cycleKeys.add(key);
          cycles.push(cycle);
        }

        for (let i = 0; i < cycle.length; i++) {
          const from = cycle[i];
          const to = cycle[(i + 1) % cycle.length];
          cycleNodes.add(from);
          cycleEdgeKeys.add(`${from}->${to}`);
        }
      } else if (state === 0) {
        dfs(neighbor);
      }
    }

    pathStack.pop();
    stackIndex.delete(node);
    color.set(node, 2);
  };

  for (const filePath of fileSet) {
    if ((color.get(filePath) ?? 0) === 0) {
      dfs(filePath);
    }
  }

  // 2) BFS reachability from entry points to detect unreferenced orphan files
  const entryPoints = Array.from(fileSet).filter(isEntryPoint);
  const entryPointSet = new Set(entryPoints);
  const reachable = new Set<string>();
  const queue: string[] = [];
  let head = 0; // Index pointer avoids O(V) Array.shift() cost

  for (const entry of entryPoints) {
    reachable.add(entry);
    queue.push(entry);
  }

  while (head < queue.length) {
    const current = queue[head++];
    const neighbors = adjacency.get(current) ?? [];
    for (const neighbor of neighbors) {
      if (!reachable.has(neighbor)) {
        reachable.add(neighbor);
        queue.push(neighbor);
      }
    }
  }

  // If no entry points were detected at all, avoid falsely marking the whole repo orphaned
  const canFlagOrphans = entryPoints.length > 0;
  const orphans = canFlagOrphans
    ? Array.from(fileSet).filter((path) => !reachable.has(path))
    : [];
  const orphanSet = new Set(orphans);

  const nodes: GraphNodeReport[] = Array.from(fileSet).map((path) => ({
    path,
    inDegree: inDegree.get(path) ?? 0,
    outDegree: outDegree.get(path) ?? 0,
    isEntryPoint: entryPointSet.has(path),
    isOrphan: orphanSet.has(path),
    inCycle: cycleNodes.has(path),
  }));

  const edges: DependencyEdge[] = rawEdges.map(({ source, target }) => ({
    source,
    target,
    isCycle: cycleEdgeKeys.has(`${source}->${target}`),
  }));

  return { nodes, edges, cycles, orphans };
}
