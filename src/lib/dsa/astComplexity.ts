import * as ts from 'typescript';
import type {
  DependencyGraphResult,
  FileComplexity,
  SourceFile,
  SupportedLanguage,
} from '../types';
import {
  analyzeBraceHeuristic,
  analyzePythonHeuristic,
  type ComplexityMetrics,
} from './heuristicComplexity';
import { analyzeWithTreeSitterAST } from './treeSitterAst';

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

const COG_STRUCTURAL_KINDS = new Set<ts.SyntaxKind>([
  ...LOOP_KINDS,
  ts.SyntaxKind.SwitchStatement,
  ts.SyntaxKind.CatchClause,
  ts.SyntaxKind.ConditionalExpression,
]);

const LOGICAL_OP_KINDS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

const FUNCTION_KINDS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.FunctionDeclaration,
  ts.SyntaxKind.FunctionExpression,
  ts.SyntaxKind.ArrowFunction,
  ts.SyntaxKind.MethodDeclaration,
]);

function isElseIfNode(node: ts.Node): boolean {
  const parent = node.parent;
  return Boolean(
    parent && ts.isIfStatement(parent) && parent.elseStatement === node
  );
}

function getLogicalOperatorKind(node: ts.Node): ts.SyntaxKind | null {
  if (node.kind !== ts.SyntaxKind.BinaryExpression) return null;
  const op = (node as ts.BinaryExpression).operatorToken.kind;
  return LOGICAL_OP_KINDS.has(op) ? op : null;
}

function stepNonIfCognitive(
  node: ts.Node,
  logicalOp: ts.SyntaxKind | null,
  cogDepth: number,
  inFunction: boolean
): { delta: number; nextCogDepth: number; nextInFunction: boolean } {
  if (COG_STRUCTURAL_KINDS.has(node.kind)) {
    return {
      delta: 1 + cogDepth,
      nextCogDepth: cogDepth + 1,
      nextInFunction: inFunction,
    };
  }

  if (logicalOp !== null) {
    const parentOp = node.parent ? getLogicalOperatorKind(node.parent) : null;
    return {
      delta: parentOp !== logicalOp ? 1 : 0,
      nextCogDepth: cogDepth,
      nextInFunction: inFunction,
    };
  }

  if (FUNCTION_KINDS.has(node.kind)) {
    return {
      delta: 0,
      nextCogDepth: inFunction ? cogDepth + 1 : cogDepth,
      nextInFunction: true,
    };
  }

  return { delta: 0, nextCogDepth: cogDepth, nextInFunction: inFunction };
}

/**
 * Walks the real JS/TS Abstract Syntax Tree (AST) via recursive DFS in O(N) nodes.
 * Computes Cyclomatic Complexity, Sonar-style Cognitive Complexity, and Max Nesting Depth.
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
  let cognitiveComplexity = 0;
  let maxNestingDepth = 0;

  const visit = (
    node: ts.Node,
    currentDepth: number,
    cogDepth: number,
    inFunction: boolean
  ): void => {
    const isIf = node.kind === ts.SyntaxKind.IfStatement;
    const isLoop = LOOP_KINDS.has(node.kind);
    const logicalOp = getLogicalOperatorKind(node);

    if (isIf || isLoop || BRANCH_ONLY_KINDS.has(node.kind) || logicalOp !== null) {
      cyclomaticComplexity++;
    }

    const addsNesting =
      isLoop || NESTING_ONLY_KINDS.has(node.kind) || (isIf && !isElseIfNode(node));
    const nextDepth = addsNesting ? currentDepth + 1 : currentDepth;
    maxNestingDepth = Math.max(maxNestingDepth, nextDepth);

    if (ts.isIfStatement(node)) {
      cognitiveComplexity += isElseIfNode(node) ? 1 : 1 + cogDepth;
      visit(node.expression, nextDepth, cogDepth, inFunction);
      visit(node.thenStatement, nextDepth, cogDepth + 1, inFunction);

      const elseStmt = node.elseStatement;
      if (!elseStmt) return;
      if (ts.isIfStatement(elseStmt)) {
        visit(elseStmt, nextDepth, cogDepth, inFunction);
      } else {
        cognitiveComplexity += 1;
        visit(elseStmt, nextDepth, cogDepth + 1, inFunction);
      }
      return;
    }

    const step = stepNonIfCognitive(node, logicalOp, cogDepth, inFunction);
    cognitiveComplexity += step.delta;

    ts.forEachChild(node, (child) =>
      visit(child, nextDepth, step.nextCogDepth, step.nextInFunction)
    );
  };

  visit(sourceFile, 0, 0, false);
  return { cyclomaticComplexity, cognitiveComplexity, maxNestingDepth };
}

function computeOffenderScore(metrics: {
  cyclomaticComplexity: number;
  cognitiveComplexity: number;
  maxNestingDepth: number;
  lineCount: number;
  fanIn: number;
  fanOut: number;
}): number {
  const raw =
    metrics.cyclomaticComplexity * 2.0 +
    metrics.cognitiveComplexity * 1.2 +
    metrics.maxNestingDepth * 5 +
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
    return { analysisMode: 'heuristic', metrics: analyzePythonHeuristic(file.content) };
  }
  return { analysisMode: 'heuristic', metrics: analyzeBraceHeuristic(file.content) };
}

async function measureFileAsync(file: SourceFile): Promise<{
  analysisMode: 'ast' | 'heuristic';
  metrics: ComplexityMetrics;
}> {
  if (AST_LANGUAGES.has(file.language)) {
    return { analysisMode: 'ast', metrics: analyzeWithTypeScriptAST(file) };
  }

  if (file.language === 'py' || file.language === 'java') {
    const astMetrics = await analyzeWithTreeSitterAST(file.language, file.content);
    if (astMetrics) return { analysisMode: 'ast', metrics: astMetrics };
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
    cognitiveComplexity: metrics.cognitiveComplexity,
    maxNestingDepth: metrics.maxNestingDepth,
    lineCount: file.lineCount,
    fanIn: degrees.fanIn,
    fanOut: degrees.fanOut,
    offenderScore: computeOffenderScore({
      cyclomaticComplexity: metrics.cyclomaticComplexity,
      cognitiveComplexity: metrics.cognitiveComplexity,
      maxNestingDepth: metrics.maxNestingDepth,
      lineCount: file.lineCount,
      fanIn: degrees.fanIn,
      fanOut: degrees.fanOut,
    }),
  };
}

function buildDegreeMap(
  graph?: DependencyGraphResult
): Map<string, { fanIn: number; fanOut: number }> {
  return new Map(
    (graph?.nodes ?? []).map((node) => [
      node.path,
      { fanIn: node.inDegree, fanOut: node.outDegree },
    ])
  );
}

export function analyzeFilesComplexity(
  files: SourceFile[],
  graph?: DependencyGraphResult
): FileComplexity[] {
  const degreeMap = buildDegreeMap(graph);
  return files.map((file) => {
    const { analysisMode, metrics } = measureFileSync(file);
    const degrees = degreeMap.get(file.path) ?? { fanIn: 0, fanOut: 0 };
    return buildFileComplexity(file, analysisMode, metrics, degrees);
  });
}

export async function analyzeFilesComplexityAsync(
  files: SourceFile[],
  graph?: DependencyGraphResult
): Promise<FileComplexity[]> {
  const degreeMap = buildDegreeMap(graph);
  return Promise.all(
    files.map(async (file) => {
      const { analysisMode, metrics } = await measureFileAsync(file);
      const degrees = degreeMap.get(file.path) ?? { fanIn: 0, fanOut: 0 };
      return buildFileComplexity(file, analysisMode, metrics, degrees);
    })
  );
}
