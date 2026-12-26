export interface ComplexityMetrics {
  cyclomaticComplexity: number;
  cognitiveComplexity: number;
  maxNestingDepth: number;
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
export function analyzePythonHeuristic(content: string): ComplexityMetrics {
  const lines = content.split(/\r?\n/);
  let cyclomaticComplexity = 1;
  let cognitiveComplexity = 0;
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

    if (/^(if|for|while|except|match)\b/.test(trimmed)) {
      cognitiveComplexity += 1 + indentStack.length;
    } else if (/^(elif|else)\b/.test(trimmed)) {
      cognitiveComplexity += 1;
    }

    const logicalCount = trimmed.match(/\b(and|or)\b/g)?.length ?? 0;
    cyclomaticComplexity += logicalCount;
    if (logicalCount > 0) cognitiveComplexity += 1;

    if (/^(if|for|while|try|with|match)\b/.test(trimmed) && trimmed.endsWith(':')) {
      indentStack.push(indent);
      maxNestingDepth = Math.max(maxNestingDepth, indentStack.length);
    }
  }

  return { cyclomaticComplexity, cognitiveComplexity, maxNestingDepth };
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
export function analyzeBraceHeuristic(content: string): ComplexityMetrics {
  const stripped = content
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');

  let cyclomaticComplexity = 1;
  let cognitiveComplexity = 0;
  const braceState = { braceDepth: 0, maxNestingDepth: 0 };

  for (const rawLine of stripped.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const nesting = Math.max(0, braceState.braceDepth - 2);
    const branchMatches = line.match(
      /\b(if|for|while|case|catch)\b|&&|\|\||\?/g
    );
    cyclomaticComplexity += branchMatches?.length ?? 0;

    if (/\belse\s+if\b/.test(line)) {
      cognitiveComplexity += 1;
    } else if (/\b(if|for|while|switch|catch)\b/.test(line)) {
      cognitiveComplexity += 1 + nesting;
    } else if (/\belse\b/.test(line)) {
      cognitiveComplexity += 1;
    }

    if (/&&|\|\|/.test(line)) {
      cognitiveComplexity += 1;
    }

    updateBraceDepth(line, braceState);
  }

  return {
    cyclomaticComplexity,
    cognitiveComplexity,
    maxNestingDepth: braceState.maxNestingDepth,
  };
}
