export interface AstComplexityMetrics {
  cyclomaticComplexity: number;
  cognitiveComplexity: number;
  maxNestingDepth: number;
}

export interface TsSyntaxNode {
  type: string;
  text: string;
  children: TsSyntaxNode[];
  previousSibling: TsSyntaxNode | null;
}

const PYTHON_BRANCH_TYPES = new Set([
  'if_statement',
  'elif_clause',
  'for_statement',
  'while_statement',
  'except_clause',
  'except_group_clause',
  'case_clause',
  'conditional_expression',
  'for_in_clause',
  'if_clause',
  'boolean_operator',
]);

const PYTHON_NESTING_TYPES = new Set([
  'if_statement',
  'for_statement',
  'while_statement',
  'try_statement',
  'with_statement',
  'match_statement',
]);

const PYTHON_COG_STRUCTURAL_TYPES = new Set([
  'if_statement',
  'for_statement',
  'while_statement',
  'except_clause',
  'except_group_clause',
  'match_statement',
  'conditional_expression',
]);

const JAVA_BRANCH_TYPES = new Set([
  'if_statement',
  'for_statement',
  'enhanced_for_statement',
  'while_statement',
  'do_statement',
  'catch_clause',
  'ternary_expression',
]);

const JAVA_NESTING_TYPES = new Set([
  'for_statement',
  'enhanced_for_statement',
  'while_statement',
  'do_statement',
  'switch_expression',
  'switch_statement',
  'try_statement',
  'try_with_resources_statement',
]);

const JAVA_COG_STRUCTURAL_TYPES = new Set([
  'for_statement',
  'enhanced_for_statement',
  'while_statement',
  'do_statement',
  'switch_expression',
  'switch_statement',
  'catch_clause',
  'ternary_expression',
]);

function getLogicalOpToken(node: TsSyntaxNode, tokens: string[]): string | null {
  return node.children.find((child) => tokens.includes(child.type))?.type ?? null;
}

function stepPythonCognitive(
  node: TsSyntaxNode,
  parent: TsSyntaxNode | null,
  cogDepth: number,
  inFunction: boolean
): { delta: number; nextCogDepth: number; nextInFunction: boolean } {
  if (PYTHON_COG_STRUCTURAL_TYPES.has(node.type)) {
    return { delta: 1 + cogDepth, nextCogDepth: cogDepth + 1, nextInFunction: inFunction };
  }

  if (node.type === 'elif_clause' || node.type === 'else_clause') {
    return { delta: 1, nextCogDepth: cogDepth + 1, nextInFunction: inFunction };
  }

  if (node.type === 'boolean_operator') {
    const op = getLogicalOpToken(node, ['and', 'or']);
    const parentOp =
      parent?.type === 'boolean_operator'
        ? getLogicalOpToken(parent, ['and', 'or'])
        : null;
    return {
      delta: !parentOp || parentOp !== op ? 1 : 0,
      nextCogDepth: cogDepth,
      nextInFunction: inFunction,
    };
  }

  if (node.type === 'function_definition' || node.type === 'lambda') {
    return {
      delta: 0,
      nextCogDepth: inFunction ? cogDepth + 1 : cogDepth,
      nextInFunction: true,
    };
  }

  return { delta: 0, nextCogDepth: cogDepth, nextInFunction: inFunction };
}

export function walkPythonAst(root: TsSyntaxNode): AstComplexityMetrics {
  let cyclomaticComplexity = 1;
  let cognitiveComplexity = 0;
  let maxNestingDepth = 0;

  const visit = (
    node: TsSyntaxNode,
    parent: TsSyntaxNode | null,
    depth: number,
    cogDepth: number,
    inFunction: boolean
  ): void => {
    if (PYTHON_BRANCH_TYPES.has(node.type)) cyclomaticComplexity++;

    const nextDepth = PYTHON_NESTING_TYPES.has(node.type) ? depth + 1 : depth;
    maxNestingDepth = Math.max(maxNestingDepth, nextDepth);

    const step = stepPythonCognitive(node, parent, cogDepth, inFunction);
    cognitiveComplexity += step.delta;

    for (const child of node.children) {
      const isSiblingBranch =
        node.type === 'if_statement' &&
        (child.type === 'elif_clause' || child.type === 'else_clause');
      visit(
        child,
        node,
        nextDepth,
        isSiblingBranch ? cogDepth : step.nextCogDepth,
        step.nextInFunction
      );
    }
  };

  visit(root, null, 0, 0, false);
  return { cyclomaticComplexity, cognitiveComplexity, maxNestingDepth };
}

function stepJavaCognitive(
  node: TsSyntaxNode,
  parent: TsSyntaxNode | null,
  isElseIf: boolean,
  logicalOp: string | null,
  cogDepth: number
): { delta: number; nextCogDepth: number } {
  if (node.type === 'if_statement') {
    return { delta: isElseIf ? 1 : 1 + cogDepth, nextCogDepth: cogDepth + 1 };
  }

  if (JAVA_COG_STRUCTURAL_TYPES.has(node.type)) {
    return { delta: 1 + cogDepth, nextCogDepth: cogDepth + 1 };
  }

  if (node.type === 'lambda_expression') {
    return { delta: 0, nextCogDepth: cogDepth + 1 };
  }

  if (logicalOp !== null) {
    const parentOp =
      parent?.type === 'binary_expression'
        ? getLogicalOpToken(parent, ['&&', '||'])
        : null;
    return { delta: !parentOp || parentOp !== logicalOp ? 1 : 0, nextCogDepth: cogDepth };
  }

  return { delta: 0, nextCogDepth: cogDepth };
}

export function walkJavaAst(root: TsSyntaxNode): AstComplexityMetrics {
  let cyclomaticComplexity = 1;
  let cognitiveComplexity = 0;
  let maxNestingDepth = 0;

  const visit = (
    node: TsSyntaxNode,
    parent: TsSyntaxNode | null,
    depth: number,
    cogDepth: number
  ): void => {
    const logicalOp =
      node.type === 'binary_expression'
        ? getLogicalOpToken(node, ['&&', '||'])
        : null;
    const isCaseLabel =
      node.type === 'switch_label' && !node.text.trim().startsWith('default');

    if (JAVA_BRANCH_TYPES.has(node.type) || logicalOp !== null || isCaseLabel) {
      cyclomaticComplexity++;
    }

    const isElseIf =
      node.type === 'if_statement' &&
      parent?.type === 'if_statement' &&
      node.previousSibling?.type === 'else';
    const addsNesting =
      JAVA_NESTING_TYPES.has(node.type) || (node.type === 'if_statement' && !isElseIf);
    const nextDepth = addsNesting ? depth + 1 : depth;
    maxNestingDepth = Math.max(maxNestingDepth, nextDepth);

    const step = stepJavaCognitive(node, parent, isElseIf, logicalOp, cogDepth);
    cognitiveComplexity += step.delta;

    for (const child of node.children) {
      const followsElse =
        node.type === 'if_statement' && child.previousSibling?.type === 'else';
      const isChildElseIf = followsElse && child.type === 'if_statement';
      if (followsElse && !isChildElseIf) cognitiveComplexity += 1;

      visit(child, node, nextDepth, isChildElseIf ? cogDepth : step.nextCogDepth);
    }
  };

  visit(root, null, 0, 0);
  return { cyclomaticComplexity, cognitiveComplexity, maxNestingDepth };
}
