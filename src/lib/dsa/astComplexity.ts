import * as ts from 'typescript';
import type {
  DependencyGraphResult,
  FileComplexity,
  SourceFile,
  SupportedLanguage,
} from '../types';

function getScriptKind(language: SupportedLanguage): ts.ScriptKind {
  switch (language) {
    case 'tsx':
      return ts.ScriptKind.TSX;
    case 'js':
      return ts.ScriptKind.JS;
    case 'jsx':
      return ts.ScriptKind.JSX;
    default:
      return ts.ScriptKind.TS;
  }
}

function isAstSupported(language: SupportedLanguage): boolean {
  return (
    language === 'ts' ||
    language === 'tsx' ||
    language === 'js' ||
    language === 'jsx'
  );
}

/**
 * Walks the real JS/TS Abstract Syntax Tree (AST) via recursive DFS in O(N) nodes.
 */
function analyzeWithTypeScriptAST(file: SourceFile): {
  cyclomaticComplexity: number;
  maxNestingDepth: number;
} {
  const sourceFile = ts.createSourceFile(
    file.path,
    file.content,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(file.language)
  );

  let cyclomaticComplexity = 1; // Base path through the file
  let maxNestingDepth = 0;

  const visit = (node: ts.Node, currentDepth: number): void => {
    let addsBranch = false;
    let addsNesting = false;

    switch (node.kind) {
      case ts.SyntaxKind.IfStatement: {
        addsBranch = true;
        // Don't double-count nesting for "else if" chains
        const parent = node.parent;
        const isElseIf =
          parent &&
          ts.isIfStatement(parent) &&
          parent.elseStatement === node;
        addsNesting = !isElseIf;
        break;
      }
      case ts.SyntaxKind.ForStatement:
      case ts.SyntaxKind.ForInStatement:
      case ts.SyntaxKind.ForOfStatement:
      case ts.SyntaxKind.WhileStatement:
      case ts.SyntaxKind.DoStatement:
        addsBranch = true;
        addsNesting = true;
        break;
      case ts.SyntaxKind.SwitchStatement:
      case ts.SyntaxKind.TryStatement:
        addsNesting = true;
        break;
      case ts.SyntaxKind.CaseClause:
      case ts.SyntaxKind.CatchClause:
      case ts.SyntaxKind.ConditionalExpression:
        addsBranch = true;
        break;
      case ts.SyntaxKind.BinaryExpression: {
        const binary = node as ts.BinaryExpression;
        const op = binary.operatorToken.kind;
        if (
          op === ts.SyntaxKind.AmpersandAmpersandToken ||
          op === ts.SyntaxKind.BarBarToken ||
          op === ts.SyntaxKind.QuestionQuestionToken
        ) {
          addsBranch = true;
        }
        break;
      }
      default:
        break;
    }

    if (addsBranch) {
      cyclomaticComplexity++;
    }

    const nextDepth = addsNesting ? currentDepth + 1 : currentDepth;
    if (nextDepth > maxNestingDepth) {
      maxNestingDepth = nextDepth;
    }

    ts.forEachChild(node, (child) => visit(child, nextDepth));
  };

  visit(sourceFile, 0);
  return { cyclomaticComplexity, maxNestingDepth };
}

/**
 * Indentation-stack heuristic parser for Python files in O(N) lines.
 */
function analyzePythonHeuristic(content: string): {
  cyclomaticComplexity: number;
  maxNestingDepth: number;
} {
  const lines = content.split(/\r?\n/);
  let cyclomaticComplexity = 1;
  let maxNestingDepth = 0;

  // Monotonic stack of active control-flow indentation levels
  const indentStack: number[] = [];

  for (const rawLine of lines) {
    const withoutComment = rawLine.replace(/#.*$/, '');
    if (withoutComment.trim().length === 0) continue;

    const expanded = withoutComment.replace(/\t/g, '    ');
    const indent = expanded.length - expanded.trimStart().length;
    const trimmed = expanded.trim();

    // Pop finished blocks whose indentation is >= current line's indentation
    while (
      indentStack.length > 0 &&
      indentStack[indentStack.length - 1] >= indent
    ) {
      indentStack.pop();
    }

    const isControlBlock =
      /^(if|for|while|try|with|match)\b/.test(trimmed) && trimmed.endsWith(':');
    const isBranchKeyword = /^(if|elif|for|while|except|case)\b/.test(trimmed);

    if (isBranchKeyword) {
      cyclomaticComplexity++;
    }

    const logicalOps = trimmed.match(/\b(and|or)\b/g);
    if (logicalOps) {
      cyclomaticComplexity += logicalOps.length;
    }

    if (isControlBlock) {
      indentStack.push(indent);
      if (indentStack.length > maxNestingDepth) {
        maxNestingDepth = indentStack.length;
      }
    }
  }

  return { cyclomaticComplexity, maxNestingDepth };
}

/**
 * Brace-depth heuristic parser for Java and other C-style files in O(N) lines.
 */
function analyzeBraceHeuristic(content: string): {
  cyclomaticComplexity: number;
  maxNestingDepth: number;
} {
  const stripped = content
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');
  const lines = stripped.split(/\r?\n/);

  let cyclomaticComplexity = 1;
  let maxNestingDepth = 0;
  let braceDepth = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const branchMatches = line.match(
      /\b(if|for|while|case|catch)\b|&&|\|\||\?/g
    );
    if (branchMatches) {
      cyclomaticComplexity += branchMatches.length;
    }

    for (let i = 0; i < line.length; i++) {
      if (line[i] === '{') {
        braceDepth++;
        // Subtract 2 typical outer levels (class + method) to approximate control nesting
        const controlNesting = Math.max(0, braceDepth - 2);
        if (controlNesting > maxNestingDepth) {
          maxNestingDepth = controlNesting;
        }
      } else if (line[i] === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
      }
    }
  }

  return { cyclomaticComplexity, maxNestingDepth };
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

/**
 * Analyzes complexity and computes offender scores for all source files.
 */
export function analyzeFilesComplexity(
  files: SourceFile[],
  graph?: DependencyGraphResult
): FileComplexity[] {
  const degreeMap = new Map<string, { fanIn: number; fanOut: number }>();
  if (graph) {
    for (const node of graph.nodes) {
      degreeMap.set(node.path, {
        fanIn: node.inDegree,
        fanOut: node.outDegree,
      });
    }
  }

  return files.map((file) => {
    let analysisMode: 'ast' | 'heuristic' = 'heuristic';
    let cyclomaticComplexity = 1;
    let maxNestingDepth = 0;

    if (isAstSupported(file.language)) {
      analysisMode = 'ast';
      ({ cyclomaticComplexity, maxNestingDepth } =
        analyzeWithTypeScriptAST(file));
    } else if (file.language === 'py') {
      ({ cyclomaticComplexity, maxNestingDepth } = analyzePythonHeuristic(
        file.content
      ));
    } else {
      ({ cyclomaticComplexity, maxNestingDepth } = analyzeBraceHeuristic(
        file.content
      ));
    }

    const degrees = degreeMap.get(file.path) ?? { fanIn: 0, fanOut: 0 };
    const offenderScore = computeOffenderScore({
      cyclomaticComplexity,
      maxNestingDepth,
      lineCount: file.lineCount,
      fanIn: degrees.fanIn,
      fanOut: degrees.fanOut,
    });

    return {
      path: file.path,
      language: file.language,
      analysisMode,
      cyclomaticComplexity,
      maxNestingDepth,
      lineCount: file.lineCount,
      fanIn: degrees.fanIn,
      fanOut: degrees.fanOut,
      offenderScore,
    };
  });
}
