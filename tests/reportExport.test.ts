import { describe, expect, it } from 'vitest';
import { renderAuditBadgeSvg, renderBadgeSvg } from '../src/lib/badgeSvg';
import { buildBadgeMarkdown, buildMarkdownReport } from '../src/lib/reportExport';
import type { AuditReport } from '../src/lib/types';

const mockReport: AuditReport = {
  repo: 'owner/demo',
  commitSha: 'abcdef1234567890',
  analyzedFilesCount: 10,
  totalSourceFiles: 10,
  cacheStatus: 'MISS',
  score: 88,
  tier: 'Market-Ready',
  calibrationProfile: 'solo',
  graph: { nodes: [], edges: [], cycles: [], orphans: [] },
  complexities: [
    {
      path: 'src/index.ts',
      language: 'ts',
      analysisMode: 'ast',
      cyclomaticComplexity: 4,
      maxNestingDepth: 2,
      lineCount: 40,
      fanIn: 0,
      fanOut: 1,
      offenderScore: 27.2,
    },
  ],
  worstFiles: [],
  duplicates: { duplicationPercent: 0, duplicateBlockCount: 0, samplePairs: [] },
  hygiene: {
    hasReadme: true,
    readmeWordCount: 320,
    hasLeakedSecrets: false,
    leakedSecretPaths: [],
    hasTests: true,
    testFileCount: 2,
    totalCommits: 12,
    isSingleCommitDump: false,
  },
  security: {
    status: 'safe',
    criticalCount: 0,
    highCount: 0,
    mediumCount: 0,
    checklist: [],
    findings: [],
  },
  aiVerdict: null,
  durationMs: 120,
};

describe('badgeSvg & reportExport', () => {
  it('renders a valid XML-escaped SVG badge', () => {
    const svg = renderAuditBadgeSvg(88, 'Market-Ready');
    expect(svg).toContain('<svg');
    expect(svg).toContain('88/100');
    expect(svg).toContain('#2da44e');

    const escaped = renderBadgeSvg('A&B', '<script>', '#000');
    expect(escaped).not.toContain('<script>');
    expect(escaped).toContain('&lt;script&gt;');
  });

  it('builds README badge and Markdown audit report', () => {
    const badgeMd = buildBadgeMarkdown('owner/demo', 'https://repo-judge.vercel.app');
    expect(badgeMd).toBe(
      '[![RepoJudge Score](https://repo-judge.vercel.app/api/badge/owner/demo)](https://repo-judge.vercel.app/?repo=owner%2Fdemo)'
    );

    const md = buildMarkdownReport(mockReport, 'https://repo-judge.vercel.app');
    expect(md).toContain('# RepoJudge Audit Report: `owner/demo`');
    expect(md).toContain('**88/100** (Market-Ready)');
  });
});
