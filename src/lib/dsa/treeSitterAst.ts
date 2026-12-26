import fs from 'node:fs/promises';
import path from 'node:path';
import {
  walkJavaAst,
  walkPythonAst,
  type AstComplexityMetrics,
  type TsSyntaxNode,
} from './treeSitterWalkers';

type TreeSitterLangKey = 'py' | 'java';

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

async function initRuntime(): Promise<RuntimeState | null> {
  try {
    const mod = (await import('web-tree-sitter')) as unknown as {
      default?: TsParserClass;
      Parser?: TsParserClass;
    };

    const ParserClass =
      mod.default ?? mod.Parser ?? (mod as unknown as TsParserClass);
    if (!ParserClass || typeof ParserClass.init !== 'function') {
      return null;
    }

    const runtimeWasmPath = path.join(
      process.cwd(),
      'node_modules',
      'web-tree-sitter',
      'tree-sitter.wasm'
    );

    await ParserClass.init({ locateFile: () => runtimeWasmPath });
    return { ParserClass, languages: {} };
  } catch (err) {
    console.warn(
      '[tree-sitter] Failed to initialize WASM runtime; falling back to heuristics:',
      err
    );
    return null;
  }
}

function loadRuntime(): Promise<RuntimeState | null> {
  if (!runtimePromise) {
    runtimePromise = initRuntime();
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
    console.warn(
      `[tree-sitter] Failed to load ${lang} grammar; falling back to heuristics:`,
      err
    );
    return null;
  }
}

/**
 * Parses Python or Java source files using real Web Tree-sitter WASM ASTs.
 * Computes Cyclomatic Complexity, Sonar-style Cognitive Complexity, and Max Nesting Depth.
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
    console.warn(
      `[tree-sitter] Parse error for ${language}; falling back to heuristics:`,
      err
    );
    return null;
  } finally {
    tree?.delete();
    parser.delete();
  }
}
