import * as ts from 'typescript';
import type {
  SourceFile,
  SupportedLanguage,
  UnusedExportItem,
  UnusedExportReport,
} from '../types';

const TS_JS_LANGUAGES = new Set<SupportedLanguage>(['ts', 'tsx', 'js', 'jsx']);

const SCRIPT_KIND_MAP: Partial<Record<SupportedLanguage, ts.ScriptKind>> = {
  tsx: ts.ScriptKind.TSX,
  js: ts.ScriptKind.JS,
  jsx: ts.ScriptKind.JSX,
};

const ENTRY_POINT_BASENAMES = new Set([
  'page',
  'layout',
  'loading',
  'error',
  'global-error',
  'not-found',
  'template',
  'default',
  'route',
  'middleware',
  'proxy',
  'instrumentation',
  'robots',
  'sitemap',
  'manifest',
  'opengraph-image',
  'twitter-image',
  'icon',
  'apple-icon',
  '_app',
  '_document',
  '_error',
  'index',
  'main',
  'server',
  'app',
]);

const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const MAX_REPORTED_UNUSED = 25;

interface DeclaredExport {
  file: string;
  symbol: string;
  kind: UnusedExportItem['kind'];
  line: number;
}

function isIgnoredForUnusedExports(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  if (
    /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/.test(lower) ||
    /(^|\/)__tests__\//.test(lower) ||
    /^tests?\//.test(lower) ||
    /\.config\.(ts|js|mjs|cjs)$/.test(lower) ||
    /\.d\.ts$/.test(lower) ||
    /(^|\/)pages\/api\//.test(lower) ||
    /(^|\/)app\/api\//.test(lower)
  ) {
    return true;
  }

  const fileName = lower.split('/').pop() ?? '';
  const baseName = fileName.replace(/\.(tsx?|jsx?|mjs|cjs)$/, '');
  return ENTRY_POINT_BASENAMES.has(baseName);
}

function normalizePosix(parts: string[]): string {
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

function resolveCandidate(
  candidateBase: string,
  fileSet: Set<string>
): string | null {
  if (fileSet.has(candidateBase)) return candidateBase;

  // Handle TypeScript ESM imports written with .js/.jsx pointing to .ts/.tsx
  const strippedJs = candidateBase.replace(/\.(mjs|cjs|jsx?)$/i, '');
  for (const ext of EXTENSIONS) {
    if (fileSet.has(strippedJs + ext)) return strippedJs + ext;
  }

  for (const ext of EXTENSIONS) {
    if (fileSet.has(`${candidateBase}/index${ext}`)) {
      return `${candidateBase}/index${ext}`;
    }
  }

  return null;
}

function resolveImportTarget(
  fromFile: string,
  specifier: string,
  fileSet: Set<string>
): string | null {
  if (specifier.startsWith('.')) {
    const dirParts = fromFile.split('/').slice(0, -1);
    const joined = normalizePosix([...dirParts, ...specifier.split('/')]);
    return resolveCandidate(joined, fileSet);
  }

  if (specifier.startsWith('@/')) {
    const rest = specifier.slice(2);
    return (
      resolveCandidate(normalizePosix(['src', ...rest.split('/')]), fileSet) ??
      resolveCandidate(normalizePosix(rest.split('/')), fileSet)
    );
  }

  if (specifier.startsWith('~/')) {
    const rest = specifier.slice(2);
    return (
      resolveCandidate(normalizePosix(['src', ...rest.split('/')]), fileSet) ??
      resolveCandidate(normalizePosix(rest.split('/')), fileSet)
    );
  }

  return null;
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const modifiers = ts.getModifiers(node);
  return Boolean(
    modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  );
}

function hasDefaultModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const modifiers = ts.getModifiers(node);
  return Boolean(
    modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
  );
}

function getLineNumber(sourceFile: ts.SourceFile, node: ts.Node): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function extractExportsFromAst(
  file: SourceFile,
  sourceFile: ts.SourceFile
): DeclaredExport[] {
  const exportsList: DeclaredExport[] = [];

  for (const stmt of sourceFile.statements) {
    if (hasExportModifier(stmt) && !hasDefaultModifier(stmt)) {
      if (ts.isFunctionDeclaration(stmt) && stmt.name) {
        exportsList.push({
          file: file.path,
          symbol: stmt.name.text,
          kind: 'function',
          line: getLineNumber(sourceFile, stmt),
        });
      } else if (ts.isClassDeclaration(stmt) && stmt.name) {
        exportsList.push({
          file: file.path,
          symbol: stmt.name.text,
          kind: 'class',
          line: getLineNumber(sourceFile, stmt),
        });
      } else if (ts.isInterfaceDeclaration(stmt)) {
        exportsList.push({
          file: file.path,
          symbol: stmt.name.text,
          kind: 'type',
          line: getLineNumber(sourceFile, stmt),
        });
      } else if (ts.isTypeAliasDeclaration(stmt)) {
        exportsList.push({
          file: file.path,
          symbol: stmt.name.text,
          kind: 'type',
          line: getLineNumber(sourceFile, stmt),
        });
      } else if (ts.isEnumDeclaration(stmt)) {
        exportsList.push({
          file: file.path,
          symbol: stmt.name.text,
          kind: 'enum',
          line: getLineNumber(sourceFile, stmt),
        });
      } else if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) {
            exportsList.push({
              file: file.path,
              symbol: decl.name.text,
              kind: 'variable',
              line: getLineNumber(sourceFile, decl),
            });
          }
        }
      }
    }

    // Named local export list: `export { foo, bar as baz }` (without `from`)
    if (
      ts.isExportDeclaration(stmt) &&
      !stmt.moduleSpecifier &&
      stmt.exportClause &&
      ts.isNamedExports(stmt.exportClause)
    ) {
      for (const spec of stmt.exportClause.elements) {
        exportsList.push({
          file: file.path,
          symbol: spec.name.text,
          kind: 'variable',
          line: getLineNumber(sourceFile, spec),
        });
      }
    }
  }

  return exportsList;
}

function collectUsedImportsFromAst(
  file: SourceFile,
  sourceFile: ts.SourceFile,
  fileSet: Set<string>,
  usedSymbolsByFile: Map<string, Set<string>>,
  wildcardUsedFiles: Set<string>
): void {
  const markSymbol = (targetFile: string, symbol: string) => {
    let set = usedSymbolsByFile.get(targetFile);
    if (!set) {
      set = new Set<string>();
      usedSymbolsByFile.set(targetFile, set);
    }
    set.add(symbol);
  };

  for (const stmt of sourceFile.statements) {
    // `import ... from './target'`
    if (
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier)
    ) {
      const target = resolveImportTarget(
        file.path,
        stmt.moduleSpecifier.text,
        fileSet
      );
      if (!target || !stmt.importClause) continue;

      const bindings = stmt.importClause.namedBindings;
      if (bindings) {
        if (ts.isNamespaceImport(bindings)) {
          wildcardUsedFiles.add(target);
        } else if (ts.isNamedImports(bindings)) {
          for (const el of bindings.elements) {
            const exportedName = el.propertyName?.text ?? el.name.text;
            markSymbol(target, exportedName);
          }
        }
      }
    }

    // Re-exports: `export { a } from './target'` or `export * from './target'`
    if (
      ts.isExportDeclaration(stmt) &&
      stmt.moduleSpecifier &&
      ts.isStringLiteral(stmt.moduleSpecifier)
    ) {
      const target = resolveImportTarget(
        file.path,
        stmt.moduleSpecifier.text,
        fileSet
      );
      if (!target) continue;

      if (!stmt.exportClause || ts.isNamespaceExport(stmt.exportClause)) {
        wildcardUsedFiles.add(target);
      } else if (ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) {
          const exportedName = el.propertyName?.text ?? el.name.text;
          markSymbol(target, exportedName);
        }
      }
    }
  }

  // Catch dynamic `import('./target')` or `require('./target')`
  const visitDynamic = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const firstArg = node.arguments[0];
      if (ts.isStringLiteral(firstArg)) {
        const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
        const isRequire =
          ts.isIdentifier(node.expression) && node.expression.text === 'require';
        if (isDynamicImport || isRequire) {
          const target = resolveImportTarget(file.path, firstArg.text, fileSet);
          if (target) wildcardUsedFiles.add(target);
        }
      }
    }
    ts.forEachChild(node, visitDynamic);
  };

  visitDynamic(sourceFile);
}

/**
 * Symbol-level dead-code analyzer for JS/TS using the TypeScript Compiler AST.
 * Finds named exports in non-entry modules that are never imported or re-exported
 * anywhere in the analyzed repository.
 */
export function analyzeUnusedExports(files: SourceFile[]): UnusedExportReport {
  const tsJsFiles = files.filter((f) => TS_JS_LANGUAGES.has(f.language));
  if (tsJsFiles.length === 0) {
    return { totalExports: 0, unusedCount: 0, unusedExports: [] };
  }

  const fileSet = new Set(tsJsFiles.map((f) => f.path));
  const parsedFiles = tsJsFiles.map((file) => ({
    file,
    ast: ts.createSourceFile(
      file.path,
      file.content,
      ts.ScriptTarget.Latest,
      true,
      SCRIPT_KIND_MAP[file.language] ?? ts.ScriptKind.TS
    ),
  }));

  const declaredExports: DeclaredExport[] = [];
  const usedSymbolsByFile = new Map<string, Set<string>>();
  const wildcardUsedFiles = new Set<string>();

  for (const { file, ast } of parsedFiles) {
    collectUsedImportsFromAst(
      file,
      ast,
      fileSet,
      usedSymbolsByFile,
      wildcardUsedFiles
    );

    if (!isIgnoredForUnusedExports(file.path)) {
      declaredExports.push(...extractExportsFromAst(file, ast));
    }
  }

  const unused: UnusedExportItem[] = [];
  for (const exp of declaredExports) {
    if (wildcardUsedFiles.has(exp.file)) continue;
    const usedInFile = usedSymbolsByFile.get(exp.file);
    if (usedInFile?.has(exp.symbol)) continue;

    unused.push({
      file: exp.file,
      symbol: exp.symbol,
      kind: exp.kind,
      line: exp.line,
    });
  }

  return {
    totalExports: declaredExports.length,
    unusedCount: unused.length,
    unusedExports: unused.slice(0, MAX_REPORTED_UNUSED),
  };
}
