import { describe, expect, it } from 'vitest';
import {
  buildGitHubActionGateYaml,
  buildSarifReport,
} from '../src/lib/sarifExport';
import type { AuditReport } from '../src/lib/types';

const sampleReport: AuditReport = {
  repo: 'owner/demo',
  commitSha: '1234567890abcdef',
  analyzedFilesCount: 25,
  totalSourceFiles: 25,
  ingestionMode: 'tarball',
  cacheStatus: 'MISS',
  score: 58,
  tier: 'Lacking',
  calibrationProfile: 'solo',
  unusedExports: {
    totalExports: 5,
    unusedCount: 1,
    unusedExports: [
      { file: 'src/lib/util.ts', symbol: 'orphanFn', kind: 'function', line: 12 },
    ],
  },
  graph: {
    nodes: [],
    edges: [],
    cycles: [['src/a.ts', 'src/b.ts']],
    orphans: [],
  },
  complexities: [],
  worstFiles: [],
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
  security: {
    status: 'critical',
    criticalCount: 1,
    highCount: 0,
    mediumCount: 0,
    checklist: [],
    findings: [
      {
        id: 'cicd-pwn-request',
        category: 'cicd_supply_chain',
        severity: 'critical',
        title: 'Pwn Request RCE',
        file: '.github/workflows/ci.yml',
        line: 9,
        evidence: 'ref: ${{ github.event.pull_request.head.sha }}',
        fix: 'Use pull_request trigger instead.',
      },
    ],
  },
  aiVerdict: null,
  durationMs: 210,
};

describe('v3 SARIF 2.1.0 & GitHub Action PR Gate', () => {
  it('builds a valid SARIF 2.1.0 payload with security, cycle, and unused-export results', () => {
    const sarif = buildSarifReport(sampleReport, 'https://repo-judge.vercel.app');

    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs).toHaveLength(1);

    const run = sarif.runs[0];
    expect(run.tool.driver.name).toBe('RepoJudge');
    expect(run.properties.score).toBe(58);
    expect(run.results).toHaveLength(3);

    expect(run.results[0].level).toBe('error');
    expect(run.results[0].locations[0].physicalLocation.artifactLocation.uri).toBe(
      '.github/workflows/ci.yml'
    );
    expect(run.results[1].level).toBe('warning');
    expect(run.results[2].level).toBe('note');
  });

  it('generates a least-privilege GitHub Actions PR gate workflow', () => {
    const yaml = buildGitHubActionGateYaml('https://repo-judge.vercel.app', 70);
    expect(yaml).toContain('permissions:');
    expect(yaml).toContain('security-events: write');
    expect(yaml).toContain('MIN_SCORE: "70"');
    expect(yaml).toContain('github/codeql-action/upload-sarif@v3');
  });
});
