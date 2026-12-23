import type {
  DependencyEdge,
  DependencyGraphResult,
  GraphNodeReport,
  SourceFile,
  SupportedLanguage,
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
  /(^|\/)(next|tailwind|postcss|eslint|vite|vitest)\.config\.(ts|js|mjs|cjs)$/,
  /\.(test|spec)\.(ts|tsx|js|jsx|py)$/,
];


const JS_LANGUAGES = new Set<SupportedLanguage>(['ts', 'tsx', 'js', 'jsx']);

const JS_IMPORT_REGEXES: RegExp[] = [
  /\b(?:import|export)\s+(?:type\s+)?(?:\{[^}]*\}|\*\s+as\s+\w+|\w+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+\w+))?)\s+from\s+['"]([^'"]+)['"]/g,
  /^\s*import\s+['"]([^'"]+)['"]/gm,
  /\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

const PY_IMPORT_REGEXES: RegExp[] = [
  /^\s*from\s+(\.+[\w.]*|[\w.]+)\s+import\b/gm,
  /^\s*import\s+([\w.]+)/gm,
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

function collectMatches(
  content: string,
  regex: RegExp,
  prefix: string,
  out: Set<string>
): void {
  for (const match of content.matchAll(regex)) {
    if (match[1]) out.add(`${prefix}${match[1]}`);
  }
}

function extractRawImports(file: SourceFile): string[] {
  const imports = new Set<string>();

  if (JS_LANGUAGES.has(file.language)) {
    JS_IMPORT_REGEXES.forEach((regex) =>
      collectMatches(file.content, regex, '', imports)
    );
  } else if (file.language === 'py') {
    PY_IMPORT_REGEXES.forEach((regex) =>
      collectMatches(file.content, regex, 'py:', imports)
    );
  }

  return Array.from(imports);
}

function resolvePythonBase(fromFile: string, pyModule: string): string {
  const leadingDots = pyModule.match(/^\.+/)?.[0].length ?? 0;
  const moduleBody = pyModule.slice(leadingDots).replace(/\./g, '/');

  if (leadingDots === 0) return normalizePath(moduleBody);

  let baseDir = getDirname(fromFile);
  for (let i = 1; i < leadingDots; i++) {
    baseDir = getDirname(baseDir);
  }
  return normalizePath(`${baseDir}/${moduleBody}`);
}

function resolveBaseCandidate(fromFile: string, specifier: string): string | null {
  if (specifier.startsWith('py:')) {
    return resolvePythonBase(fromFile, specifier.slice(3));
  }
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    return normalizePath(`${getDirname(fromFile)}/${specifier}`);
  }
  if (specifier.startsWith('@/')) {
    return normalizePath(`src/${specifier.slice(2)}`);
  }
  // External package (e.g. react, lucide-react) — ignore for internal graph
  return null;
}

function resolveImportPath(
  fromFile: string,
  specifier: string,
  fileSet: Set<string>
): string | null {
  const baseCandidate = resolveBaseCandidate(fromFile, specifier);
  if (!baseCandidate) return null;

  const candidates = [
    baseCandidate,
    ...RESOLVE_EXTENSIONS.map((ext) => `${baseCandidate}${ext}`),
    ...INDEX_FILES.map((suffix) => `${baseCandidate}${suffix}`),
  ];

  return candidates.find((candidate) => fileSet.has(candidate)) ?? null;
}

function canonicalCycleKey(cycle: string[]): string {
  if (cycle.length === 0) return '';
  const minNode = cycle.reduce((min, cur) => (cur < min ? cur : min), cycle[0]);
  const minIdx = cycle.indexOf(minNode);
  return [...cycle.slice(minIdx), ...cycle.slice(0, minIdx)].join(' -> ');
}

interface EdgeGraphState {
  adjacency: Map<string, string[]>;
  inDegree: Map<string, number>;
  outDegree: Map<string, number>;
  rawEdges: Array<{ source: string; target: string }>;
  seenEdges: Set<string>;
}

function addEdgesForFile(
  file: SourceFile,
  fileSet: Set<string>,
  state: EdgeGraphState
): void {
  for (const specifier of extractRawImports(file)) {
    const target = resolveImportPath(file.path, specifier, fileSet);
    if (!target || target === file.path) continue;

    const edgeKey = `${file.path}->${target}`;
    if (state.seenEdges.has(edgeKey)) continue;
    state.seenEdges.add(edgeKey);

    state.adjacency.get(file.path)!.push(target);
    state.outDegree.set(file.path, (state.outDegree.get(file.path) ?? 0) + 1);
    state.inDegree.set(target, (state.inDegree.get(target) ?? 0) + 1);
    state.rawEdges.push({ source: file.path, target });
  }
}

interface CycleState {
  color: Map<string, 0 | 1 | 2>;
  pathStack: string[];
  stackIndex: Map<string, number>;
  cycleKeys: Set<string>;
  cycleEdgeKeys: Set<string>;
  cycleNodes: Set<string>;
  cycles: string[][];
}

function recordCycle(cycle: string[], state: CycleState): void {
  const key = canonicalCycleKey(cycle);
  if (!state.cycleKeys.has(key)) {
    state.cycleKeys.add(key);
    state.cycles.push(cycle);
  }

  cycle.forEach((from, idx) => {
    const to = cycle[(idx + 1) % cycle.length];
    state.cycleNodes.add(from);
    state.cycleEdgeKeys.add(`${from}->${to}`);
  });
}

function visitDfs(
  node: string,
  adjacency: Map<string, string[]>,
  state: CycleState
): void {
  state.color.set(node, 1);
  state.stackIndex.set(node, state.pathStack.length);
  state.pathStack.push(node);

  for (const neighbor of adjacency.get(node) ?? []) {
    const neighborColor = state.color.get(neighbor) ?? 0;
    if (neighborColor === 1) {
      const startIdx = state.stackIndex.get(neighbor)!;
      recordCycle(state.pathStack.slice(startIdx), state);
    } else if (neighborColor === 0) {
      visitDfs(neighbor, adjacency, state);
    }
  }

  state.pathStack.pop();
  state.stackIndex.delete(node);
  state.color.set(node, 2);
}

function enqueueUnvisited(
  neighbors: string[],
  reachable: Set<string>,
  queue: string[]
): void {
  for (const neighbor of neighbors) {
    if (!reachable.has(neighbor)) {
      reachable.add(neighbor);
      queue.push(neighbor);
    }
  }
}

function findReachableNodes(
  entryPoints: string[],
  adjacency: Map<string, string[]>
): Set<string> {
  const reachable = new Set<string>(entryPoints);
  const queue = [...entryPoints];
  let head = 0; // Index pointer avoids O(V) Array.shift() cost

  while (head < queue.length) {
    const current = queue[head++];
    enqueueUnvisited(adjacency.get(current) ?? [], reachable, queue);
  }

  return reachable;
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
  const graphState: EdgeGraphState = {
    adjacency: new Map(normalizedFiles.map((f) => [f.path, []])),
    inDegree: new Map(normalizedFiles.map((f) => [f.path, 0])),
    outDegree: new Map(normalizedFiles.map((f) => [f.path, 0])),
    rawEdges: [],
    seenEdges: new Set<string>(),
  };

  normalizedFiles.forEach((file) => addEdgesForFile(file, fileSet, graphState));

  // 1) 3-color DFS cycle detection: 0 = unvisited, 1 = visiting, 2 = finished
  const cycleState: CycleState = {
    color: new Map(),
    pathStack: [],
    stackIndex: new Map(),
    cycleKeys: new Set(),
    cycleEdgeKeys: new Set(),
    cycleNodes: new Set(),
    cycles: [],
  };

  for (const filePath of fileSet) {
    if ((cycleState.color.get(filePath) ?? 0) === 0) {
      visitDfs(filePath, graphState.adjacency, cycleState);
    }
  }

  // 2) BFS reachability from entry points to detect unreferenced orphan files
  const entryPoints = Array.from(fileSet).filter(isEntryPoint);
  const entryPointSet = new Set(entryPoints);
  const reachable = findReachableNodes(entryPoints, graphState.adjacency);

  // If no entry points were detected at all, avoid falsely marking the whole repo orphaned
  const orphans =
    entryPoints.length > 0
      ? Array.from(fileSet).filter((path) => !reachable.has(path))
      : [];
  const orphanSet = new Set(orphans);

  const nodes: GraphNodeReport[] = Array.from(fileSet).map((path) => ({
    path,
    inDegree: graphState.inDegree.get(path) ?? 0,
    outDegree: graphState.outDegree.get(path) ?? 0,
    isEntryPoint: entryPointSet.has(path),
    isOrphan: orphanSet.has(path),
    inCycle: cycleState.cycleNodes.has(path),
  }));

  const edges: DependencyEdge[] = graphState.rawEdges.map(({ source, target }) => ({
    source,
    target,
    isCycle: cycleState.cycleEdgeKeys.has(`${source}->${target}`),
  }));

  return { nodes, edges, cycles: cycleState.cycles, orphans };
}
