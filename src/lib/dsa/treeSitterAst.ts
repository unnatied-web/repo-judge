import fs from 'node:fs/promises';
import path from 'node:path';

export interface AstComplexityMetrics {
  cyclomaticComplexity: number;
  maxNestingDepth: number;
}

type TreeSitterLangKey = 'py' | 'java';

interface TsSyntaxNode {
  type: string;
  text: string;
  children: TsSyntaxNode[];
  previousSibling: TsSyntaxNode | null;
}

interface TsTree {
  rootNode: TsSyntaxNode;
  delete(): void;
}

interface TsLanguage {
  readonly version?: number;
}

interface TsParserInstance {
  setLanguage(language: TsLanguage): void;
  parse(input: string): TsTree;
  delete(): void;
}

interface TsParserClass {
  new (): TsParserInstance;
  init(options?: { locateFile?: (scriptName: string) => string }): Promise<void>;
  Language: {
    load(input: string | Uint8Array): Promise<TsLanguage>;
  };
}

interface RuntimeState {
  ParserClass: TsParserClass;
  languages: Partial<Record<TreeSitterLangKey, TsLanguage>>;
}

let runtimePromise: Promise<RuntimeState | null> | null = null;

const GRAMMAR_FILES: Record<TreeSitterLangKey, string> = {
  py: 'tree-sitter-python.wasm',
  java: 'tree-sitter-java.wasm',
};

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

async function loadRuntime(): Promise<RuntimeState | null> {
  if (!runtimePromise) {
    runtimePromise = (async (): Promise<RuntimeState | null> => {
      try {
        const mod = (await import('web-tree-sitter')) as unknown as {
          default?: TsParserClass;
          Parser?: TsParserClass;
          Language?: TsParserClass['Language'];
        };

        const ParserClass = mod.default ?? mod.Parser ?? (mod as unknown as TsParserClass);
        if (!ParserClass || typeof ParserClass.init !== 'function') {
          return null;
        }

        const runtimeWasmPath = path.join(
          process.cwd(),
          'node_modules',
          'web-tree-sitter',
          'tree-sitter.wasm'
        );

        await ParserClass.init({
          locateFile: () => runtimeWasmPath,
        });

        return {
          ParserClass,
          languages: {},
        };
      } catch (err) {
        console.warn('[tree-sitter] Failed to initialize WASM runtime; falling back to heuristics:', err);
        return null;
      }
    })();
  }

  return runtimePromise;
}

async function getLanguage(
  state: RuntimeState,
  lang: TreeSitterLangKey
): Promise<TsLanguage | null> {
  const cached = state.languages[lang];
  if (cached) return cached;

  try {
    const grammarPath = path.join(
      process.cwd(),
      'node_modules',
      'tree-sitter-wasms',
      'out',
      GRAMMAR_FILES[lang]
    );
    const wasmBytes = await fs.readFile(grammarPath);
    const loaded = await state.ParserClass.Language.load(wasmBytes);
    state.languages[lang] = loaded;
    return loaded;
  } catch (err) {
    console.warn(`[tree-sitter] Failed to load ${lang} grammar; falling back to heuristics:`, err);
    return null;
  }
}

function walkPythonAst(root: TsSyntaxNode): AstComplexityMetrics {
  let cyclomaticComplexity = 1;
  let maxNestingDepth = 0;

  const visit = (node: TsSyntaxNode, depth: number): void => {
    if (PYTHON_BRANCH_TYPES.has(node.type)) {
      cyclomaticComplexity++;
    }

    const nextDepth = PYTHON_NESTING_TYPES.has(node.type) ? depth + 1 : depth;
    if (nextDepth > maxNestingDepth) {
      maxNestingDepth = nextDepth;
    }

    for (const child of node.children) {
      visit(child, nextDepth);
    }
  };

  visit(root, 0);
  return { cyclomaticComplexity, maxNestingDepth };
}

function walkJavaAst(root: TsSyntaxNode): AstComplexityMetrics {
  let cyclomaticComplexity = 1;
  let maxNestingDepth = 0;

  const visit = (
    node: TsSyntaxNode,
    parent: TsSyntaxNode | null,
    depth: number
  ): void => {
    const isLogicalBinary =
      node.type === 'binary_expression' &&
      node.children.some((c) => c.type === '&&' || c.type === '||');

    const isCaseLabel =
      node.type === 'switch_label' && !node.text.trim().startsWith('default');

    if (JAVA_BRANCH_TYPES.has(node.type) || isLogicalBinary || isCaseLabel) {
      cyclomaticComplexity++;
    }

    const isElseIf =
      node.type === 'if_statement' &&
      parent?.type === 'if_statement' &&
      node.previousSibling?.type === 'else';

    const addsNesting =
      JAVA_NESTING_TYPES.has(node.type) ||
      (node.type === 'if_statement' && !isElseIf);

    const nextDepth = addsNesting ? depth + 1 : depth;
    if (nextDepth > maxNestingDepth) {
      maxNestingDepth = nextDepth;
    }

    for (const child of node.children) {
      visit(child, node, nextDepth);
    }
  };

  visit(root, null, 0);
  return { cyclomaticComplexity, maxNestingDepth };
}

/**
 * Parses Python or Java source files using real Web Tree-sitter WASM ASTs.
 * Returns null if WASM initialization fails so callers can gracefully fall back.
 */
export async function analyzeWithTreeSitterAST(
  language: TreeSitterLangKey,
  content: string
): Promise<AstComplexityMetrics | null> {
  const state = await loadRuntime();
  if (!state) return null;

  const loadedLang = await getLanguage(state, language);
  if (!loadedLang) return null;

  const parser = new state.ParserClass();
  let tree: TsTree | null = null;
  try {
    parser.setLanguage(loadedLang);
    tree = parser.parse(content);
    return language === 'py'
      ? walkPythonAst(tree.rootNode)
      : walkJavaAst(tree.rootNode);
  } catch (err) {
    console.warn(`[tree-sitter] Parse error for ${language}; falling back to heuristics:`, err);
    return null;
  } finally {
    tree?.delete();
    parser.delete();
  }
}
