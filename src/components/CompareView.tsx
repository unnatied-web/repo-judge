'use client';

import { ArrowUpRight, Check, Scale, Trophy } from 'lucide-react';
import type { AuditReport } from '@/lib/types';

interface CompareViewProps {
  left: AuditReport;
  right: AuditReport;
  onInspectSingle: (report: AuditReport) => void;
}

function getAvgComplexity(report: AuditReport): number {
  if (report.complexities.length === 0) return 0;
  return (
    Math.round(
      (report.complexities.reduce((s, f) => s + f.cyclomaticComplexity, 0) /
        report.complexities.length) *
        10
    ) / 10
  );
}

function getAvgCognitive(report: AuditReport): number {
  if (report.complexities.length === 0) return 0;
  return (
    Math.round(
      (report.complexities.reduce(
        (s, f) => s + (f.cognitiveComplexity ?? 0),
        0
      ) /
        report.complexities.length) *
        10
    ) / 10
  );
}

function getCveCount(report: AuditReport): number {
  return (
    report.security.checklist.find((item) => item.id === 'dependency_cves')
      ?.count ?? 0
  );
}

function getCicdCount(report: AuditReport): number {
  return (
    report.security.checklist.find((item) => item.id === 'cicd_supply_chain')
      ?.count ?? 0
  );
}

interface CompareRow {
  label: string;
  leftDisplay: string;
  rightDisplay: string;
  winner: 'left' | 'right' | 'tie';
}

function compareHigherBetter(a: number, b: number): 'left' | 'right' | 'tie' {
  if (a === b) return 'tie';
  return a > b ? 'left' : 'right';
}

function compareLowerBetter(a: number, b: number): 'left' | 'right' | 'tie' {
  if (a === b) return 'tie';
  return a < b ? 'left' : 'right';
}

export default function CompareView({
  left,
  right,
  onInspectSingle,
}: CompareViewProps) {
  const leftAvgCx = getAvgComplexity(left);
  const rightAvgCx = getAvgComplexity(right);
  const leftAvgCog = getAvgCognitive(left);
  const rightAvgCog = getAvgCognitive(right);
  const leftCves = getCveCount(left);
  const rightCves = getCveCount(right);
  const leftCicd = getCicdCount(left);
  const rightCicd = getCicdCount(right);
  const leftUnused = left.unusedExports?.unusedCount ?? 0;
  const rightUnused = right.unusedExports?.unusedCount ?? 0;
  const leftSecIssues =
    left.security.criticalCount +
    left.security.highCount +
    left.security.mediumCount;
  const rightSecIssues =
    right.security.criticalCount +
    right.security.highCount +
    right.security.mediumCount;
  const leftCommitScore = left.commitDiscipline?.disciplineScore ?? 0;
  const rightCommitScore = right.commitDiscipline?.disciplineScore ?? 0;

  const overallWinner =
    left.score > right.score
      ? left
      : right.score > left.score
        ? right
        : null;

  const rows: CompareRow[] = [
    {
      label: 'Overall Audit Score',
      leftDisplay: `${left.score}/100 (${left.tier})`,
      rightDisplay: `${right.score}/100 (${right.tier})`,
      winner: compareHigherBetter(left.score, right.score),
    },
    {
      label: 'Security Findings (Total)',
      leftDisplay: `${leftSecIssues} (${left.security.criticalCount} crit)`,
      rightDisplay: `${rightSecIssues} (${right.security.criticalCount} crit)`,
      winner: compareLowerBetter(
        left.security.criticalCount * 100 + leftSecIssues,
        right.security.criticalCount * 100 + rightSecIssues
      ),
    },
    {
      label: 'Dependency CVEs (Direct + Lockfile)',
      leftDisplay: String(leftCves),
      rightDisplay: String(rightCves),
      winner: compareLowerBetter(leftCves, rightCves),
    },
    {
      label: 'CI/CD Supply-Chain Findings',
      leftDisplay: String(leftCicd),
      rightDisplay: String(rightCicd),
      winner: compareLowerBetter(leftCicd, rightCicd),
    },
    {
      label: 'Circular Imports',
      leftDisplay: String(left.graph.cycles.length),
      rightDisplay: String(right.graph.cycles.length),
      winner: compareLowerBetter(
        left.graph.cycles.length,
        right.graph.cycles.length
      ),
    },
    {
      label: 'Orphans / Unused Exports',
      leftDisplay: `${left.graph.orphans.length} / ${leftUnused}`,
      rightDisplay: `${right.graph.orphans.length} / ${rightUnused}`,
      winner: compareLowerBetter(
        left.graph.orphans.length + leftUnused,
        right.graph.orphans.length + rightUnused
      ),
    },
    {
      label: 'Duplicate Code',
      leftDisplay: `${left.duplicates.duplicationPercent}%`,
      rightDisplay: `${right.duplicates.duplicationPercent}%`,
      winner: compareLowerBetter(
        left.duplicates.duplicationPercent,
        right.duplicates.duplicationPercent
      ),
    },
    {
      label: 'Avg Cyclomatic / Cognitive',
      leftDisplay: `${leftAvgCx} / ${leftAvgCog}`,
      rightDisplay: `${rightAvgCx} / ${rightAvgCog}`,
      winner: compareLowerBetter(
        leftAvgCx + leftAvgCog,
        rightAvgCx + rightAvgCog
      ),
    },
    {
      label: 'Commit Intelligence',
      leftDisplay: `${leftCommitScore}/100 (${left.calibrationProfile ?? 'solo'})`,
      rightDisplay: `${rightCommitScore}/100 (${right.calibrationProfile ?? 'solo'})`,
      winner: compareHigherBetter(leftCommitScore, rightCommitScore),
    },
    {
      label: 'Automated Tests',
      leftDisplay: left.hygiene.hasTests
        ? `${left.hygiene.testFileCount} files`
        : 'None',
      rightDisplay: right.hygiene.hasTests
        ? `${right.hygiene.testFileCount} files`
        : 'None',
      winner: compareHigherBetter(
        left.hygiene.testFileCount,
        right.hygiene.testFileCount
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <section
        className="flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-3"
        style={{
          backgroundColor: 'var(--success-subtle)',
          borderColor: 'var(--success-border)',
        }}
      >
        <div className="flex items-center gap-2.5">
          {overallWinner ? (
            <Trophy
              className="h-5 w-5 shrink-0"
              style={{ color: 'var(--success-fg)' }}
            />
          ) : (
            <Scale
              className="h-5 w-5 shrink-0"
              style={{ color: 'var(--success-fg)' }}
            />
          )}
          <div className="text-sm">
            {overallWinner ? (
              <p className="font-semibold text-[var(--fg-default)]">
                Winner:{' '}
                <span className="font-mono">{overallWinner.repo}</span>{' '}
                <span className="font-mono text-xs font-normal text-[var(--fg-muted)]">
                  (+{Math.abs(left.score - right.score)} pts)
                </span>
              </p>
            ) : (
              <p className="font-semibold text-[var(--fg-default)]">
                Exact tie at {left.score}/100
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onInspectSingle(left)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-xs text-[var(--fg-default)] hover:border-[var(--accent-emphasis)]"
          >
            Inspect {left.repo.split('/')[1]}
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onInspectSingle(right)}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-xs text-[var(--fg-default)] hover:border-[var(--accent-emphasis)]"
          >
            Inspect {right.repo.split('/')[1]}
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </section>

      <section className="overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-default)] bg-[var(--bg-subtle)]">
                <th className="px-4 py-2.5 font-semibold text-[var(--fg-muted)]">
                  Metric
                </th>
                <th className="px-4 py-2.5 font-mono font-semibold text-[var(--fg-default)]">
                  {left.repo}
                </th>
                <th className="px-4 py-2.5 font-mono font-semibold text-[var(--fg-default)]">
                  {right.repo}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-muted)]">
              {rows.map((row) => (
                <tr key={row.label}>
                  <td className="px-4 py-2.5 font-medium text-[var(--fg-muted)]">
                    {row.label}
                  </td>
                  <td
                    className="px-4 py-2.5 font-mono"
                    style={
                      row.winner === 'left'
                        ? {
                            backgroundColor: 'var(--success-subtle)',
                            color: 'var(--success-fg)',
                            fontWeight: 600,
                          }
                        : { color: 'var(--fg-default)' }
                    }
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {row.leftDisplay}
                      {row.winner === 'left' && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </td>
                  <td
                    className="px-4 py-2.5 font-mono"
                    style={
                      row.winner === 'right'
                        ? {
                            backgroundColor: 'var(--success-subtle)',
                            color: 'var(--success-fg)',
                            fontWeight: 600,
                          }
                        : { color: 'var(--fg-default)' }
                    }
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {row.rightDisplay}
                      {row.winner === 'right' && (
                        <Check className="h-3.5 w-3.5" />
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
