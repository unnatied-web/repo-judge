import * as ts from 'typescript';
import type {
  DependencyGraphResult,
  FileComplexity,
  SourceFile,
  SupportedLanguage,
} from '../types';
import { analyzeWithTreeSitterAST } from './treeSitterAst';

interface ComplexityMetrics {
  cyclomaticComplexity: number;
  maxNestingDepth: number;
}

const AST_LANGUAGES = new Set<SupportedLanguage>(['ts', 'tsx', 'js', 'jsx']);

const SCRIPT_KIND_MAP: Partial<Record<SupportedLanguage, ts.ScriptKind>> = {
  tsx: ts.ScriptKind.TSX,
  js: ts.ScriptKind.JS,
  jsx: ts.ScriptKind.JSX,
};

const LOOP_KINDS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
]);

const NESTING_ONLY_KINDS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.SwitchStatement,
  ts.SyntaxKind.TryStatement,
]);

const BRANCH_ONLY_KINDS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.CaseClause,
  ts.SyntaxKind.CatchClause,
  ts.SyntaxKind.ConditionalExpression,
]);

const LOGICAL_OP_KINDS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

function isElseIfNode(node: ts.Node): boolean {
  const parent = node.parent;
  return Boolean(
    parent && ts.isIfStatement(parent) && parent.elseStatement === node
  );
}

function isLogicalBinary(node: ts.Node): boolean {
  if (node.kind !== ts.SyntaxKind.BinaryExpression) return false;
  return LOGICAL_OP_KINDS.has((node as ts.BinaryExpression).operatorToken.kind);
}

/**
 * Walks the real JS/TS Abstract Syntax Tree (AST) via recursive DFS in O(N) nodes.
 */
function analyzeWithTypeScriptAST(file: SourceFile): ComplexityMetrics {
  const sourceFile = ts.createSourceFile(
    file.path,
    file.content,
    ts.ScriptTarget.Latest,
    true,
    SCRIPT_KIND_MAP[file.language] ?? ts.ScriptKind.TS
  );

  let cyclomaticComplexity = 1;
  let maxNestingDepth = 0;

  const visit = (node: ts.Node, currentDepth: number): void => {
    const isIf = node.kind === ts.SyntaxKind.IfStatement;
    const isLoop = LOOP_KINDS.has(node.kind);

    const addsBranch =
      isIf ||
      isLoop ||
      BRANCH_ONLY_KINDS.has(node.kind) ||
      isLogicalBinary(node);

    const addsNesting =
      isLoop ||
      NESTING_ONLY_KINDS.has(node.kind) ||
      (isIf && !isElseIfNode(node));

    if (addsBranch) cyclomaticComplexity++;

    const nextDepth = addsNesting ? currentDepth + 1 : currentDepth;
    maxNestingDepth = Math.max(maxNestingDepth, nextDepth);

    ts.forEachChild(node, (child) => visit(child, nextDepth));
  };

  visit(sourceFile, 0);
  return { cyclomaticComplexity, maxNestingDepth };
}

function popFinishedIndentBlocks(indentStack: number[], indent: number): void {
  while (
    indentStack.length > 0 &&
    indentStack[indentStack.length - 1] >= indent
  ) {
    indentStack.pop();
  }
}

/**
 * Fallback indentation-stack heuristic parser for Python files in O(N) lines.
 */
function analyzePythonHeuristic(content: string): ComplexityMetrics {
  const lines = content.split(/\r?\n/);
  let cyclomaticComplexity = 1;
  let maxNestingDepth = 0;
  const indentStack: number[] = [];

  for (const rawLine of lines) {
    const withoutComment = rawLine.replace(/#.*$/, '');
    if (withoutComment.trim().length === 0) continue;

    const expanded = withoutComment.replace(/\t/g, '    ');
    const indent = expanded.length - expanded.trimStart().length;
    const trimmed = expanded.trim();

    popFinishedIndentBlocks(indentStack, indent);

    if (/^(if|elif|for|while|except|case)\b/.test(trimmed)) {
      cyclomaticComplexity++;
    }

    const logicalOps = trimmed.match(/\b(and|or)\b/g);
    cyclomaticComplexity += logicalOps?.length ?? 0;

    const isControlBlock =
      /^(if|for|while|try|with|match)\b/.test(trimmed) && trimmed.endsWith(':');

    if (isControlBlock) {
      indentStack.push(indent);
      maxNestingDepth = Math.max(maxNestingDepth, indentStack.length);
    }
  }

  return { cyclomaticComplexity, maxNestingDepth };
}

function updateBraceDepth(
  line: string,
  state: { braceDepth: number; maxNestingDepth: number }
): void {
  for (const ch of line) {
    if (ch === '{') {
      state.braceDepth++;
      state.maxNestingDepth = Math.max(
        state.maxNestingDepth,
        state.braceDepth - 2
      );
    } else if (ch === '}') {
      state.braceDepth = Math.max(0, state.braceDepth - 1);
    }
  }
}

/**
 * Fallback brace-depth heuristic parser for Java and other C-style files.
 */
function analyzeBraceHeuristic(content: string): ComplexityMetrics {
  const stripped = content
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');

  let cyclomaticComplexity = 1;
  const braceState = { braceDepth: 0, maxNestingDepth: 0 };

  for (const rawLine of stripped.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const branchMatches = line.match(
      /\b(if|for|while|case|catch)\b|&&|\|\||\?/g
    );
    cyclomaticComplexity += branchMatches?.length ?? 0;
    updateBraceDepth(line, braceState);
  }

  return { cyclomaticComplexity, maxNestingDepth: braceState.maxNestingDepth };
}

function computeOffenderScore(metrics: {
  cyclomaticComplexity: number;
  maxNestingDepth: number;
  lineCount: number;
  fanIn: number;
  fanOut: number;
}): number {
  const raw =
    metrics.cyclomaticComplexity * 2.5 +
    metrics.maxNestingDepth * 6 +
    metrics.lineCount * 0.08 +
    (metrics.fanIn + metrics.fanOut) * 2;
  return Math.round(raw * 10) / 10;
}

function measureFileSync(file: SourceFile): {
  analysisMode: 'ast' | 'heuristic';
  metrics: ComplexityMetrics;
} {
  if (AST_LANGUAGES.has(file.language)) {
    return { analysisMode: 'ast', metrics: analyzeWithTypeScriptAST(file) };
  }
  if (file.language === 'py') {
    return {
      analysisMode: 'heuristic',
      metrics: analyzePythonHeuristic(file.content),
    };
  }
  return {
    analysisMode: 'heuristic',
    metrics: analyzeBraceHeuristic(file.content),
  };
}

async function measureFileAsync(file: SourceFile): Promise<{
  analysisMode: 'ast' | 'heuristic';
  metrics: ComplexityMetrics;
}> {
  if (AST_LANGUAGES.has(file.language)) {
    return { analysisMode: 'ast', metrics: analyzeWithTypeScriptAST(file) };
  }

  if (file.language === 'py' || file.language === 'java') {
    const astMetrics = await analyzeWithTreeSitterAST(
      file.language,
      file.content
    );
    if (astMetrics) {
      return { analysisMode: 'ast', metrics: astMetrics };
    }
  }

  return measureFileSync(file);
}

function buildFileComplexity(
  file: SourceFile,
  analysisMode: 'ast' | 'heuristic',
  metrics: ComplexityMetrics,
  degrees: { fanIn: number; fanOut: number }
): FileComplexity {
  return {
    path: file.path,
    language: file.language,
    analysisMode,
    cyclomaticComplexity: metrics.cyclomaticComplexity,
    maxNestingDepth: metrics.maxNestingDepth,
    lineCount: file.lineCount,
    fanIn: degrees.fanIn,
    fanOut: degrees.fanOut,
    offenderScore: computeOffenderScore({
      cyclomaticComplexity: metrics.cyclomaticComplexity,
      maxNestingDepth: metrics.maxNestingDepth,
      lineCount: file.lineCount,
      fanIn: degrees.fanIn,
      fanOut: degrees.fanOut,
    }),
  };
}

/**
 * Synchronous complexity analyzer (TS/JS AST + heuristic fallback for non-JS).
 */
export function analyzeFilesComplexity(
  files: SourceFile[],
  graph?: DependencyGraphResult
): FileComplexity[] {
  const degreeMap = new Map(
    (graph?.nodes ?? []).map((node) => [
      node.path,
      { fanIn: node.inDegree, fanOut: node.outDegree },
    ])
  );

  return files.map((file) => {
    const { analysisMode, metrics } = measureFileSync(file);
    const degrees = degreeMap.get(file.path) ?? { fanIn: 0, fanOut: 0 };
    return buildFileComplexity(file, analysisMode, metrics, degrees);
  });
}

/**
 * Full multi-language AST complexity analyzer:
 * TypeScript Compiler AST for JS/TS + Web Tree-sitter WASM AST for Python & Java.
 */
export async function analyzeFilesComplexityAsync(
  files: SourceFile[],
  graph?: DependencyGraphResult
): Promise<FileComplexity[]> {
  const degreeMap = new Map(
    (graph?.nodes ?? []).map((node) => [
      node.path,
      { fanIn: node.inDegree, fanOut: node.outDegree },
    ])
  );

  return Promise.all(
    files.map(async (file) => {
      const { analysisMode, metrics } = await measureFileAsync(file);
      const degrees = degreeMap.get(file.path) ?? { fanIn: 0, fanOut: 0 };
      return buildFileComplexity(file, analysisMode, metrics, degrees);
    })
  );
}
