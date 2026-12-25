import { describe, expect, it } from 'vitest';
import { analyzeCommitHistory } from '../src/lib/commitAnalyzer';

describe('commitAnalyzer', () => {
  it('flags single-commit dumps harshly', () => {
    const res = analyzeCommitHistory([
      {
        sha: 'abc123',
        message: 'Add files via upload',
        author: 'alice',
        date: '2026-12-20T10:00:00Z',
      },
    ]);

    expect(res.isSingleCommitDump).toBe(true);
    expect(res.isSoloProject).toBe(true);
    expect(res.disciplineScore).toBe(20);
  });

  it('flags burst uploads pushed inside 2 hours', () => {
    const res = analyzeCommitHistory([
      { sha: '1', message: 'update', author: 'bob', date: '2026-12-20T10:00:00Z' },
      { sha: '2', message: 'fix', author: 'bob', date: '2026-12-20T10:20:00Z' },
      { sha: '3', message: 'wip', author: 'bob', date: '2026-12-20T10:45:00Z' },
      { sha: '4', message: 'final', author: 'bob', date: '2026-12-20T11:10:00Z' },
    ]);

    expect(res.isBurstUpload).toBe(true);
    expect(res.meaningfulMessagePercent).toBe(0);
    expect(res.disciplineScore).toBeLessThan(60);
  });

  it('rewards multi-day team repositories with conventional commits', () => {
    const res = analyzeCommitHistory([
      { sha: '1', message: 'feat(api): add audit route', author: 'alice', date: '2026-12-01T10:00:00Z' },
      { sha: '2', message: 'fix(graph): handle cycle dedupe', author: 'bob', date: '2026-12-04T12:00:00Z' },
      { sha: '3', message: 'test(scorer): cover hard security caps', author: 'alice', date: '2026-12-10T15:00:00Z' },
      { sha: '4', message: 'docs: add architecture diagram', author: 'carol', date: '2026-12-15T09:00:00Z' },
    ]);

    expect(res.isSoloProject).toBe(false);
    expect(res.uniqueAuthors).toBe(3);
    expect(res.isBurstUpload).toBe(false);
    expect(res.conventionalCommitPercent).toBe(100);
    expect(res.spanDays).toBeGreaterThanOrEqual(13);
    expect(res.disciplineScore).toBe(100);
  });
});
