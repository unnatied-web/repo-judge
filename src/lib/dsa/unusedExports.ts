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
  'page', 'layout', 'loading', 'error', 'global-error', 'not-found',
  'template', 'default', 'route', 'middleware', 'proxy', 'instrumentation',
  'robots', 'sitemap', 'manifest', 'opengraph-image', 'twitter-image',
  'icon', 'apple-icon', '_app', '_document', '_error', 'index',
  'main', 'server', 'app',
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
  const isSpecialPath =
    /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/.test(lower) ||
    /(^|\/)__tests__\//.test(lower) ||
    /^tests?\//.test(lower) ||
    /\.config\.(ts|js|mjs|cjs)$/.test(lower) ||
    /\.d\.ts$/.test(lower) ||
    /(^|\/)(pages|app)\/api\//.test(lower);

  if (isSpecialPath) return true;

  const fileName = lower.split('/').pop() ?? '';
  const baseName = fileName.replace(/\.(tsx?|jsx?|mjs|cjs)$/, '');
  return ENTRY_POINT_BASENAMES.has(baseName);
}

function normalizePosix(parts: string[]): string {
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

function resolveCandidate(
  candidateBase: string,
  fileSet: Set<string>
): string | null {
  if (fileSet.has(candidateBase)) return candidateBase;

  const strippedJs = candidateBase.replace(/\.(mjs|cjs|jsx?)$/i, '');
  const directHit = EXTENSIONS.map((ext) => strippedJs + ext).find((p) =>
    fileSet.has(p)
  );
  if (directHit) return directHit;

  return (
    EXTENSIONS.map((ext) => `${candidateBase}/index${ext}`).find((p) =>
      fileSet.has(p)
    ) ?? null
  );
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

  if (specifier.startsWith('@/') || specifier.startsWith('~/')) {
    const rest = specifier.slice(2).split('/');
    return (
      resolveCandidate(normalizePosix(['src', ...rest]), fileSet) ??
      resolveCandidate(normalizePosix(rest), fileSet)
    );
  }

  return null;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  return Boolean(ts.getModifiers(node)?.some((m) => m.kind === kind));
}

function getLineNumber(sourceFile: ts.SourceFile, node: ts.Node): number {
  return (
    sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
  );
}

function extractModifierExports(
  filePath: string,
  sourceFile: ts.SourceFile,
  stmt: ts.Statement
): DeclaredExport[] {
  if (
    !hasModifier(stmt, ts.SyntaxKind.ExportKeyword) ||
    hasModifier(stmt, ts.SyntaxKind.DefaultKeyword)
  ) {
    return [];
  }

  const line = getLineNumber(sourceFile, stmt);
  if (ts.isFunctionDeclaration(stmt) && stmt.name) {
    return [{ file: filePath, symbol: stmt.name.text, kind: 'function', line }];
  }
  if (ts.isClassDeclaration(stmt) && stmt.name) {
    return [{ file: filePath, symbol: stmt.name.text, kind: 'class', line }];
  }
  if (ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt)) {
    return [{ file: filePath, symbol: stmt.name.text, kind: 'type', line }];
  }
  if (ts.isEnumDeclaration(stmt)) {
    return [{ file: filePath, symbol: stmt.name.text, kind: 'enum', line }];
  }
  if (!ts.isVariableStatement(stmt)) return [];

  return stmt.declarationList.declarations
    .filter((decl): decl is ts.VariableDeclaration & { name: ts.Identifier } =>
      ts.isIdentifier(decl.name)
    )
    .map((decl) => ({
      file: filePath,
      symbol: decl.name.text,
      kind: 'variable' as const,
      line: getLineNumber(sourceFile, decl),
    }));
}

function extractNamedExportList(
  filePath: string,
  sourceFile: ts.SourceFile,
  stmt: ts.Statement
): DeclaredExport[] {
  if (
    !ts.isExportDeclaration(stmt) ||
    stmt.moduleSpecifier ||
    !stmt.exportClause ||
    !ts.isNamedExports(stmt.exportClause)
  ) {
    return [];
  }

  return stmt.exportClause.elements.map((spec) => ({
    file: filePath,
    symbol: spec.name.text,
    kind: 'variable' as const,
    line: getLineNumber(sourceFile, spec),
  }));
}

function extractExportsFromAst(
  file: SourceFile,
  sourceFile: ts.SourceFile
): DeclaredExport[] {
  return sourceFile.statements.flatMap((stmt) => [
    ...extractModifierExports(file.path, sourceFile, stmt),
    ...extractNamedExportList(file.path, sourceFile, stmt),
  ]);
}

function markSymbolUsed(
  usedSymbolsByFile: Map<string, Set<string>>,
  targetFile: string,
  symbol: string
): void {
  let set = usedSymbolsByFile.get(targetFile);
  if (!set) {
    set = new Set<string>();
    usedSymbolsByFile.set(targetFile, set);
  }
  set.add(symbol);
}

function collectImportStmt(
  fromPath: string,
  stmt: ts.Statement,
  fileSet: Set<string>,
  usedSymbolsByFile: Map<string, Set<string>>,
  wildcardUsedFiles: Set<string>
): void {
  if (
    !ts.isImportDeclaration(stmt) ||
    !ts.isStringLiteral(stmt.moduleSpecifier) ||
    !stmt.importClause?.namedBindings
  ) {
    return;
  }

  const target = resolveImportTarget(fromPath, stmt.moduleSpecifier.text, fileSet);
  if (!target) return;

  const bindings = stmt.importClause.namedBindings;
  if (ts.isNamespaceImport(bindings)) {
    wildcardUsedFiles.add(target);
    return;
  }

  for (const el of bindings.elements) {
    markSymbolUsed(usedSymbolsByFile, target, el.propertyName?.text ?? el.name.text);
  }
}

function collectReExportStmt(
  fromPath: string,
  stmt: ts.Statement,
  fileSet: Set<string>,
  usedSymbolsByFile: Map<string, Set<string>>,
  wildcardUsedFiles: Set<string>
): void {
  if (
    !ts.isExportDeclaration(stmt) ||
    !stmt.moduleSpecifier ||
    !ts.isStringLiteral(stmt.moduleSpecifier)
  ) {
    return;
  }

  const target = resolveImportTarget(fromPath, stmt.moduleSpecifier.text, fileSet);
  if (!target) return;

  if (!stmt.exportClause || ts.isNamespaceExport(stmt.exportClause)) {
    wildcardUsedFiles.add(target);
    return;
  }

  for (const el of stmt.exportClause.elements) {
    markSymbolUsed(usedSymbolsByFile, target, el.propertyName?.text ?? el.name.text);
  }
}

function collectDynamicImports(
  fromPath: string,
  sourceFile: ts.SourceFile,
  fileSet: Set<string>,
  wildcardUsedFiles: Set<string>
): void {
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      node.arguments.length >= 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      const isDyn = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isReq =
        ts.isIdentifier(node.expression) && node.expression.text === 'require';
      if (isDyn || isReq) {
        const target = resolveImportTarget(
          fromPath,
          node.arguments[0].text,
          fileSet
        );
        if (target) wildcardUsedFiles.add(target);
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
}

/**
 * Symbol-level dead-code analyzer for JS/TS using the TypeScript Compiler AST.
 */
export function analyzeUnusedExports(files: SourceFile[]): UnusedExportReport {
  const tsJsFiles = files.filter((f) => TS_JS_LANGUAGES.has(f.language));
  if (tsJsFiles.length === 0) {
    return { totalExports: 0, unusedCount: 0, unusedExports: [] };
  }

  const fileSet = new Set(tsJsFiles.map((f) => f.path));
  const declaredExports: DeclaredExport[] = [];
  const usedSymbolsByFile = new Map<string, Set<string>>();
  const wildcardUsedFiles = new Set<string>();

  for (const file of tsJsFiles) {
    const ast = ts.createSourceFile(
      file.path,
      file.content,
      ts.ScriptTarget.Latest,
      true,
      SCRIPT_KIND_MAP[file.language] ?? ts.ScriptKind.TS
    );

    for (const stmt of ast.statements) {
      collectImportStmt(file.path, stmt, fileSet, usedSymbolsByFile, wildcardUsedFiles);
      collectReExportStmt(file.path, stmt, fileSet, usedSymbolsByFile, wildcardUsedFiles);
    }
    collectDynamicImports(file.path, ast, fileSet, wildcardUsedFiles);

    if (!isIgnoredForUnusedExports(file.path)) {
      declaredExports.push(...extractExportsFromAst(file, ast));
    }
  }

  const unused: UnusedExportItem[] = declaredExports
    .filter(
      (exp) =>
        !wildcardUsedFiles.has(exp.file) &&
        !usedSymbolsByFile.get(exp.file)?.has(exp.symbol)
    )
    .map(({ file, symbol, kind, line }) => ({ file, symbol, kind, line }));

  return {
    totalExports: declaredExports.length,
    unusedCount: unused.length,
    unusedExports: unused.slice(0, MAX_REPORTED_UNUSED),
  };
}
