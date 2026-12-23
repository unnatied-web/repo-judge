import { describe, expect, it } from 'vitest';
import { analyzeDependencyGraph } from '../src/lib/dsa/directedGraph';
import { analyzeFilesComplexity } from '../src/lib/dsa/astComplexity';
import { getTopWorstFiles } from '../src/lib/dsa/maxHeap';
import { detectDuplicateCode } from '../src/lib/dsa/duplicateHasher';
import { analyzeRepoHygiene } from '../src/lib/hygiene';
import { calculateAuditScore, getTierForScore } from '../src/lib/scorer';
import type { FileComplexity, SourceFile } from '../src/lib/types';

function makeFile(path: string, content: string): SourceFile {
  return {
    path,
    content,
    language: 'ts',
    lineCount: content.split('\n').length,
  };
}

describe('Static DSA Engines & Scorer', () => {
  it('detects circular dependencies in the import graph', () => {
    const files: SourceFile[] = [
      makeFile('src/a.ts', `import { b } from './b';\nexport const a = () => b;`),
      makeFile('src/b.ts', `import { a } from './a';\nexport const b = () => a;`),
    ];

    const graph = analyzeDependencyGraph(files);
    expect(graph.nodes).toHaveLength(2);
    expect(graph.cycles.length).toBeGreaterThanOrEqual(1);
    expect(graph.edges.some((e) => e.isCycle)).toBe(true);
  });

  it('scores branching/nested code higher in cyclomatic complexity and ranks top-K via max-heap', () => {
    const simple = makeFile('src/simple.ts', 'export const add = (a: number, b: number) => a + b;');
    const complex = makeFile(
      'src/complex.ts',
      [
        'export function classify(x: number, y: number): string {',
        '  if (x > 0) {',
        '    if (y > 0) {',
        '      for (let i = 0; i < x; i++) {',
        '        if (i % 2 === 0 && y > 1) return "even";',
        '      }',
        '    } else if (y < 0) {',
        '      return "neg-y";',
        '    }',
        '  }',
        '  return x === 0 || y === 0 ? "zero" : "other";',
        '}',
      ].join('\n')
    );

    const graph = analyzeDependencyGraph([simple, complex]);
    const complexities = analyzeFilesComplexity([simple, complex], graph);

    const simpleStats = complexities.find((f) => f.path === 'src/simple.ts')!;
    const complexStats = complexities.find((f) => f.path === 'src/complex.ts')!;
    expect(complexStats.cyclomaticComplexity).toBeGreaterThan(
      simpleStats.cyclomaticComplexity
    );
    expect(complexStats.maxNestingDepth).toBeGreaterThanOrEqual(3);

    const top1 = getTopWorstFiles(complexities, 1);
    expect(top1).toHaveLength(1);
    expect(top1[0].path).toBe('src/complex.ts');
  });

  it('detects duplicated 5-line code blocks across files', () => {
    const sharedBlock = [
      'export function computeTotals(items: number[]) {',
      '  let sum = 0;',
      '  for (const item of items) {',
      '    sum += item * 1.18;',
      '  }',
      '  return Math.round(sum * 100) / 100;',
      '}',
    ].join('\n');

    const dupes = detectDuplicateCode(
      [makeFile('src/billing.ts', sharedBlock), makeFile('src/invoice.ts', sharedBlock)],
      5
    );

    expect(dupes.duplicateBlockCount).toBeGreaterThan(0);
    expect(dupes.duplicationPercent).toBeGreaterThan(0);
  });

  it('recognizes tests, README word count, and multi-commit history in hygiene check', () => {
    const readme = Array.from({ length: 220 }, () => 'architecture').join(' ');
    const hygiene = analyzeRepoHygiene({
      allRepoPaths: ['README.md', 'tests/dsaPipeline.test.ts', 'src/index.ts'],
      files: [makeFile('src/index.ts', 'export const ok = true;')],
      readmeContent: readme,
      totalCommits: 8,
    });

    expect(hygiene.hasReadme).toBe(true);
    expect(hygiene.readmeWordCount).toBeGreaterThanOrEqual(200);
    expect(hygiene.hasTests).toBe(true);
    expect(hygiene.isSingleCommitDump).toBe(false);
  });

  it('awards Market-Ready for clean code and hard-caps score <= 39 on critical secret leaks', () => {
    const cleanComplexities: FileComplexity[] = [
      {
        path: 'src/index.ts',
        language: 'ts',
        analysisMode: 'ast',
        cyclomaticComplexity: 4,
        maxNestingDepth: 2,
        lineCount: 40,
        fanIn: 0,
        fanOut: 1,
        offenderScore: 10,
      },
    ];

    const baseInput = {
      graph: { nodes: [], edges: [], cycles: [], orphans: [] },
      complexities: cleanComplexities,
      duplicates: { duplicationPercent: 0, duplicateBlockCount: 0, samplePairs: [] },
      hygiene: {
        hasReadme: true,
        readmeWordCount: 300,
        hasLeakedSecrets: false,
        leakedSecretPaths: [],
        hasTests: true,
        testFileCount: 2,
        totalCommits: 10,
        isSingleCommitDump: false,
      },
    };

    const cleanScore = calculateAuditScore({
      ...baseInput,
      security: {
        status: 'safe',
        criticalCount: 0,
        highCount: 0,
        mediumCount: 0,
        checklist: [],
        findings: [],
      },
    });
    expect(cleanScore.score).toBe(100);
    expect(cleanScore.tier).toBe('Market-Ready');

    const leakedScore = calculateAuditScore({
      ...baseInput,
      security: {
        status: 'critical',
        criticalCount: 1,
        highCount: 0,
        mediumCount: 0,
        checklist: [],
        findings: [
          {
            id: 'secret-aws',
            category: 'leaked_secrets',
            severity: 'critical',
            title: 'Hardcoded AWS Key',
            file: 'src/config.ts',
            evidence: 'AKIA****MPLE',
            fix: 'Rotate key',
          },
        ],
      },
    });
    expect(leakedScore.score).toBeLessThanOrEqual(39);
    expect(leakedScore.tier).toBe('Total Trash');
    expect(getTierForScore(85)).toBe('Market-Ready');
  });
});
