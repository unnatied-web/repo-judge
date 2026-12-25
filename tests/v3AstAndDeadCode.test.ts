import { describe, expect, it } from 'vitest';
import { analyzeFilesComplexityAsync } from '../src/lib/dsa/astComplexity';
import { analyzeUnusedExports } from '../src/lib/dsa/unusedExports';
import type { SourceFile } from '../src/lib/types';

describe('v3 Cognitive Complexity across TS, Python WASM & Java WASM', () => {
  it('penalizes nested branches far higher than flat branches in TypeScript', async () => {
    const flatFile: SourceFile = {
      path: 'src/flat.ts',
      language: 'ts',
      lineCount: 10,
      content: [
        'export function flat(a: number, b: number, c: number) {',
        '  if (a > 0) return 1;',
        '  if (b > 0) return 2;',
        '  if (c > 0) return 3;',
        '  return 0;',
        '}',
      ].join('\n'),
    };

    const nestedFile: SourceFile = {
      path: 'src/nested.ts',
      language: 'ts',
      lineCount: 12,
      content: [
        'export function nested(a: number, b: number, c: number) {',
        '  if (a > 0) {',
        '    if (b > 0) {',
        '      if (c > 0) {',
        '        return 1;',
        '      }',
        '    }',
        '  }',
        '  return 0;',
        '}',
      ].join('\n'),
    };

    const [flat, nested] = await analyzeFilesComplexityAsync([
      flatFile,
      nestedFile,
    ]);
    // Both have identical cyclomatic complexity (4), but nested cognitive complexity is 1+2+3 = 6 vs 1+1+1 = 3
    expect(flat.cyclomaticComplexity).toBe(nested.cyclomaticComplexity);
    expect(flat.cognitiveComplexity).toBe(3);
    expect(nested.cognitiveComplexity).toBe(6);
  });

  it('computes cognitive complexity via real WASM AST for Python and Java', async () => {
    const pyFile: SourceFile = {
      path: 'engine/calc.py',
      language: 'py',
      lineCount: 10,
      content: [
        'def calc(nums):',
        '    for n in nums:',
        '        if n > 0:',
        '            if n % 2 == 0:',
        '                return n',
        '    return 0',
      ].join('\n'),
    };

    const javaFile: SourceFile = {
      path: 'src/Calc.java',
      language: 'java',
      lineCount: 14,
      content: [
        'public class Calc {',
        '  int run(int[] nums) {',
        '    for (int n : nums) {',
        '      if (n > 0) {',
        '        if (n % 2 == 0) {',
        '          return n;',
        '        }',
        '      }',
        '    }',
        '    return 0;',
        '  }',
        '}',
      ].join('\n'),
    };

    const [py, java] = await analyzeFilesComplexityAsync([pyFile, javaFile]);
    expect(py.analysisMode).toBe('ast');
    expect(java.analysisMode).toBe('ast');
    // for(+1) -> if(+2) -> if(+3) = 6
    expect(py.cognitiveComplexity).toBe(6);
    expect(java.cognitiveComplexity).toBe(6);
  });
});

describe('v3 Symbol-Level Unused Exports detector', () => {
  it('flags exported symbols never imported while keeping used, re-exported, and wildcard-imported symbols', () => {
    const files: SourceFile[] = [
      {
        path: 'src/lib/math.ts',
        language: 'ts',
        lineCount: 8,
        content: [
          'export function add(a: number, b: number) { return a + b; }',
          'export function deadHelper() { return 42; }',
          'export type DeadType = { id: string };',
          'export const LIVE_CONST = 10;',
        ].join('\n'),
      },
      {
        path: 'src/lib/wildcard.ts',
        language: 'ts',
        lineCount: 2,
        content: 'export const alpha = 1;\nexport const beta = 2;',
      },
      {
        path: 'src/app/page.tsx',
        language: 'tsx',
        lineCount: 6,
        content: [
          "import { add, LIVE_CONST } from '@/lib/math';",
          "import * as W from '@/lib/wildcard';",
          'export default function Page() { return add(LIVE_CONST, W.alpha); }',
        ].join('\n'),
      },
    ];

    const report = analyzeUnusedExports(files);
    const deadNames = report.unusedExports.map((u) => u.symbol);

    expect(report.unusedCount).toBe(2);
    expect(deadNames).toContain('deadHelper');
    expect(deadNames).toContain('DeadType');
    expect(deadNames).not.toContain('add');
    expect(deadNames).not.toContain('LIVE_CONST');
    expect(deadNames).not.toContain('alpha');
    expect(deadNames).not.toContain('beta');
  });
});
