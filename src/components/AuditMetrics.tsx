import {
  BookMarked,
  Check,
  Clock,
  Copy,
  FileText,
  Flame,
  FlaskConical,
  GitBranch,
  GitCommitHorizontal,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type { AuditReport, AuditTier } from '@/lib/types';

interface AuditMetricsProps {
  report: AuditReport;
}

const TIER_STYLES: Record<
  AuditTier,
  { bg: string; border: string; text: string; ring: string }
> = {
  'Market-Ready': {
    bg: 'var(--success-subtle)',
    border: 'var(--success-border)',
    text: 'var(--success-fg)',
    ring: 'var(--success-fg)',
  },
  'Resume-Ready': {
    bg: 'var(--accent-subtle)',
    border: 'var(--accent-emphasis)',
    text: 'var(--accent-fg)',
    ring: 'var(--accent-fg)',
  },
  Lacking: {
    bg: 'var(--attention-subtle)',
    border: 'var(--attention-border)',
    text: 'var(--attention-fg)',
    ring: 'var(--attention-fg)',
  },
  'Total Trash': {
    bg: 'var(--danger-subtle)',
    border: 'var(--danger-border)',
    text: 'var(--danger-fg)',
    ring: 'var(--danger-fg)',
  },
};

function ScoreRing({ score, color }: { score: number; color: string }) {
  const size = 84;
  const strokeWidth = 7;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const offset = circumference * (1 - clamped / 100);

  return (
    <div className="relative h-[84px] w-[84px] shrink-0">
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--border-muted)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-mono text-xl font-bold leading-none text-[var(--fg-default)]">
          {clamped}
        </span>
        <span className="mt-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
          /100
        </span>
      </div>
    </div>
  );
}

function CheckStatusIcon({ status }: { status: 'pass' | 'warn' | 'fail' }) {
  if (status === 'pass') {
    return (
      <span
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
        style={{
          backgroundColor: 'var(--success-subtle)',
          color: 'var(--success-fg)',
        }}
      >
        <Check className="h-3.5 w-3.5" />
      </span>
    );
  }
  if (status === 'warn') {
    return (
      <span
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
        style={{
          backgroundColor: 'var(--attention-subtle)',
          color: 'var(--attention-fg)',
        }}
      >
        <TriangleAlert className="h-3.5 w-3.5" />
      </span>
    );
  }
  return (
    <span
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
      style={{
        backgroundColor: 'var(--danger-subtle)',
        color: 'var(--danger-fg)',
      }}
    >
      <X className="h-3.5 w-3.5" />
    </span>
  );
}

export default function AuditMetrics({ report }: AuditMetricsProps) {
  const {
    hygiene,
    duplicates,
    graph,
    complexities,
    worstFiles,
    commitDiscipline,
    calibrationProfile,
    unusedExports,
    ingestionMode,
  } = report;
  const tierStyle = TIER_STYLES[report.tier];

  const avgComplexity =
    complexities.length > 0
      ? Math.round(
          (complexities.reduce((sum, f) => sum + f.cyclomaticComplexity, 0) /
            complexities.length) *
            10
        ) / 10
      : 0;

  const avgCognitive =
    complexities.length > 0
      ? Math.round(
          (complexities.reduce(
            (sum, f) => sum + (f.cognitiveComplexity ?? 0),
            0
          ) /
            complexities.length) *
            10
        ) / 10
      : 0;

  const secretStatus: 'pass' | 'fail' = hygiene.hasLeakedSecrets
    ? 'fail'
    : 'pass';
  const readmeStatus: 'pass' | 'warn' | 'fail' = !hygiene.hasReadme
    ? 'fail'
    : hygiene.readmeWordCount < 200
      ? 'warn'
      : 'pass';
  const testStatus: 'pass' | 'fail' = hygiene.hasTests ? 'pass' : 'fail';
  const commitStatus: 'pass' | 'warn' | 'fail' =
    hygiene.isSingleCommitDump || commitDiscipline?.isSingleCommitDump
      ? 'fail'
      : commitDiscipline?.isBurstUpload ||
          (commitDiscipline && commitDiscipline.meaningfulMessagePercent < 50)
        ? 'warn'
        : 'pass';

  const passedChecks = [
    secretStatus,
    readmeStatus,
    testStatus,
    commitStatus,
  ].filter((s) => s === 'pass').length;

  const hasCycles = graph.cycles.length > 0;
  const hasDuplicates = duplicates.samplePairs.length > 0;
  const hasUnusedExports =
    Boolean(unusedExports) && (unusedExports?.unusedCount ?? 0) > 0;

  return (
    <div className="space-y-4">
      {/* Main Repository Audit Summary Box */}
      <section className="overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]">
        {/* Repo Header Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <BookMarked className="h-4 w-4 text-[var(--fg-muted)]" />
            <a
              href={`https://github.com/${report.repo}`}
              target="_blank"
              rel="noreferrer"
              className="font-mono font-semibold text-[var(--accent-fg)] hover:underline"
            >
              {report.repo}
            </a>
            <span
              className="rounded-full border px-2 py-0.5 text-xs font-medium"
              style={{
                backgroundColor: tierStyle.bg,
                borderColor: tierStyle.border,
                color: tierStyle.text,
              }}
            >
              {report.tier}
            </span>
            {calibrationProfile && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[11px] text-[var(--fg-muted)]">
                <Users className="h-3 w-3" />
                {calibrationProfile === 'team'
                  ? `Team (${commitDiscipline?.uniqueAuthors ?? 2}+)`
                  : 'Solo calibrated'}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2 py-1 text-[var(--fg-muted)]">
              <GitCommitHorizontal className="h-3.5 w-3.5" />
              {report.commitSha.slice(0, 7)}
            </span>
            <span
              className="inline-flex items-center gap-1 rounded-md border px-2 py-1 font-medium"
              style={
                report.cacheStatus === 'HIT'
                  ? {
                      backgroundColor: 'var(--success-subtle)',
                      borderColor: 'var(--success-border)',
                      color: 'var(--success-fg)',
                    }
                  : {
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-default)',
                      color: 'var(--fg-muted)',
                    }
              }
            >
              <Zap className="h-3.5 w-3.5" />
              LRU {report.cacheStatus}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2 py-1 text-[var(--fg-muted)]">
              <Clock className="h-3.5 w-3.5" />
              {report.durationMs} ms
            </span>
          </div>
        </div>

        {/* Score Ring + 4-Column Hairline Metrics Strip */}
        <div className="grid grid-cols-1 divide-y divide-[var(--border-muted)] lg:grid-cols-[240px_1fr] lg:divide-x lg:divide-y-0">
          <div className="flex items-center gap-4 px-5 py-4">
            <ScoreRing score={report.score} color={tierStyle.ring} />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[var(--fg-default)]">
                Audit Score
              </p>
              <p className="mt-1 text-xs text-[var(--fg-muted)]">
                {report.analyzedFilesCount} of {report.totalSourceFiles} source
                files scanned
              </p>
              {ingestionMode && (
                <p className="mt-1 font-mono text-[10px] text-[var(--fg-subtle)]">
                  {ingestionMode === 'tarball'
                    ? '1-shot tarball (up to 200)'
                    : 'Git Tree API fallback'}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 divide-x divide-y divide-[var(--border-muted)] sm:grid-cols-4 sm:divide-y-0">
            <div className="px-4 py-4">
              <p className="text-xs text-[var(--fg-muted)]">Circular Imports</p>
              <p
                className="mt-1 font-mono text-2xl font-semibold"
                style={{
                  color:
                    graph.cycles.length > 0
                      ? 'var(--danger-fg)'
                      : 'var(--success-fg)',
                }}
              >
                {graph.cycles.length}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-[var(--fg-subtle)]">
                3-color DFS
              </p>
            </div>

            <div className="px-4 py-4">
              <p className="text-xs text-[var(--fg-muted)]">Dead Code</p>
              <p
                className="mt-1 font-mono text-2xl font-semibold"
                style={{
                  color:
                    graph.orphans.length > 0 ||
                    (unusedExports?.unusedCount ?? 0) > 0
                      ? 'var(--attention-fg)'
                      : 'var(--success-fg)',
                }}
              >
                {graph.orphans.length}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-[var(--fg-subtle)]">
                orphans &middot; {unusedExports?.unusedCount ?? 0} unused exports
              </p>
            </div>

            <div className="px-4 py-4">
              <p className="text-xs text-[var(--fg-muted)]">Duplicate Code</p>
              <p
                className="mt-1 font-mono text-2xl font-semibold"
                style={{
                  color:
                    duplicates.duplicationPercent >= 10
                      ? 'var(--danger-fg)'
                      : duplicates.duplicationPercent > 0
                        ? 'var(--attention-fg)'
                        : 'var(--success-fg)',
                }}
              >
                {duplicates.duplicationPercent}%
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-[var(--fg-subtle)]">
                {duplicates.duplicateBlockCount} cloned blocks
              </p>
            </div>

            <div className="px-4 py-4">
              <p className="text-xs text-[var(--fg-muted)]">
                Avg Cyclo / Cognitive
              </p>
              <p
                className="mt-1 font-mono text-2xl font-semibold"
                style={{
                  color:
                    avgComplexity > 15 || avgCognitive > 20
                      ? 'var(--danger-fg)'
                      : avgComplexity > 10 || avgCognitive > 12
                        ? 'var(--attention-fg)'
                        : 'var(--fg-default)',
                }}
              >
                {avgComplexity}{' '}
                <span className="text-base font-normal text-[var(--fg-muted)]">
                  / {avgCognitive}
                </span>
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-[var(--fg-subtle)]">
                TS + WASM AST
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Checks & Top Offender Files Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Repo Hygiene & Commit Discipline Box */}
        <section className="overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2.5">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--fg-default)]">
              <ShieldCheck className="h-4 w-4 text-[var(--fg-muted)]" />
              Repository Checks
            </h3>
            <span className="rounded-full border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[11px] text-[var(--fg-muted)]">
              {passedChecks}/4 passed
            </span>
          </div>

          <ul className="divide-y divide-[var(--border-muted)] text-xs">
            <li className="flex items-start justify-between gap-3 px-4 py-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
                <div>
                  <p className="font-semibold text-[var(--fg-default)]">
                    Secret Scan
                  </p>
                  <p className="mt-0.5 text-[var(--fg-muted)]">
                    {hygiene.hasLeakedSecrets
                      ? `Flagged: ${hygiene.leakedSecretPaths.slice(0, 3).join(', ')}`
                      : 'No committed .env or API key patterns found'}
                  </p>
                </div>
              </div>
              <CheckStatusIcon status={secretStatus} />
            </li>

            <li className="flex items-start justify-between gap-3 px-4 py-3">
              <div className="flex items-start gap-2.5">
                <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
                <div>
                  <p className="font-semibold text-[var(--fg-default)]">
                    README Quality
                  </p>
                  <p className="mt-0.5 text-[var(--fg-muted)]">
                    {!hygiene.hasReadme
                      ? 'No README found at repository root'
                      : `${hygiene.readmeWordCount} words${
                          hygiene.readmeWordCount < 200
                            ? ' (under 200-word target)'
                            : ''
                        }`}
                  </p>
                </div>
              </div>
              <CheckStatusIcon status={readmeStatus} />
            </li>

            <li className="flex items-start justify-between gap-3 px-4 py-3">
              <div className="flex items-start gap-2.5">
                <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
                <div>
                  <p className="font-semibold text-[var(--fg-default)]">
                    Automated Tests
                  </p>
                  <p className="mt-0.5 text-[var(--fg-muted)]">
                    {hygiene.hasTests
                      ? `${hygiene.testFileCount} test file${
                          hygiene.testFileCount === 1 ? '' : 's'
                        } detected`
                      : 'No test files detected'}
                  </p>
                </div>
              </div>
              <CheckStatusIcon status={testStatus} />
            </li>

            <li className="flex items-start justify-between gap-3 px-4 py-3">
              <div className="flex items-start gap-2.5">
                <GitBranch className="mt-0.5 h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
                <div>
                  <p className="font-semibold text-[var(--fg-default)]">
                    Commit Intelligence
                    {commitDiscipline && (
                      <span className="ml-2 font-mono text-[11px] font-normal text-[var(--fg-muted)]">
                        ({commitDiscipline.disciplineScore}/100)
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-[var(--fg-muted)]">
                    {commitDiscipline
                      ? commitDiscipline.flags.join(' · ')
                      : hygiene.totalCommits >= 30
                        ? '30+ recent commits sampled'
                        : `${hygiene.totalCommits} commit${
                            hygiene.totalCommits === 1 ? '' : 's'
                          }${hygiene.isSingleCommitDump ? ' (single-commit dump)' : ''}`}
                  </p>
                </div>
              </div>
              <CheckStatusIcon status={commitStatus} />
            </li>
          </ul>
        </section>

        {/* Max-Heap Top 3 Worst Files Box */}
        <section className="overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2.5">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--fg-default)]">
              <Flame
                className="h-4 w-4"
                style={{ color: 'var(--danger-fg)' }}
              />
              Top Offender Files
            </h3>
            <span className="rounded-full border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[11px] text-[var(--fg-muted)]">
              Max-Heap Top 3
            </span>
          </div>

          {worstFiles.length === 0 ? (
            <p className="px-4 py-4 text-xs text-[var(--fg-muted)]">
              No files ranked.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-muted)] text-xs">
              {worstFiles.map((file, idx) => (
                <li key={file.path} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-mono font-semibold text-[var(--fg-default)]">
                        <span className="mr-1.5 text-[var(--fg-subtle)]">
                          #{idx + 1}
                        </span>
                        {file.path}
                      </p>
                      <span className="mt-1 inline-block rounded border border-[var(--border-default)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--fg-muted)]">
                        {file.language} &middot; {file.analysisMode}
                      </span>
                    </div>
                    <span
                      className="shrink-0 rounded-md border px-2 py-0.5 font-mono text-xs font-semibold"
                      style={{
                        backgroundColor: 'var(--danger-subtle)',
                        borderColor: 'var(--danger-border)',
                        color: 'var(--danger-fg)',
                      }}
                    >
                      {file.offenderScore}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[var(--fg-muted)]">
                    <span>cyclo: {file.cyclomaticComplexity}</span>
                    <span>cog: {file.cognitiveComplexity ?? 0}</span>
                    <span>depth: {file.maxNestingDepth}</span>
                    <span>lines: {file.lineCount}</span>
                    <span>
                      coupling: {file.fanIn} in / {file.fanOut} out
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Symbol-Level Unused Exports Box */}
      {hasUnusedExports && unusedExports && (
        <section className="overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2.5">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--fg-default)]">
              <Trash2
                className="h-4 w-4"
                style={{ color: 'var(--attention-fg)' }}
              />
              Unused Exported Symbols
            </h3>
            <span className="rounded-full border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[11px] text-[var(--fg-muted)]">
              {unusedExports.unusedCount} of {unusedExports.totalExports} exports
            </span>
          </div>
          <ul className="grid grid-cols-1 gap-2 p-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
            {unusedExports.unusedExports.slice(0, 12).map((item) => (
              <li
                key={`${item.file}:${item.symbol}:${item.line}`}
                className="min-w-0 rounded-md border border-[var(--border-muted)] bg-[var(--bg-subtle)] px-2.5 py-2 font-mono text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="truncate font-semibold"
                    style={{ color: 'var(--attention-fg)' }}
                  >
                    {item.symbol}
                  </span>
                  <span className="shrink-0 rounded border border-[var(--border-default)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">
                    {item.kind}
                  </span>
                </div>
                <p className="mt-1 truncate text-[10px] text-[var(--fg-muted)]">
                  {item.file}:{item.line}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Circular Chains & Duplicate Samples */}
      {(hasCycles || hasDuplicates) && (
        <div
          className={`grid grid-cols-1 gap-4 ${
            hasCycles && hasDuplicates ? 'lg:grid-cols-2' : ''
          }`}
        >
          {hasCycles && (
            <section
              className="overflow-hidden rounded-md border bg-[var(--bg-canvas)]"
              style={{ borderColor: 'var(--danger-border)' }}
            >
              <div
                className="flex items-center justify-between gap-2 border-b px-4 py-2.5"
                style={{
                  backgroundColor: 'var(--danger-subtle)',
                  borderColor: 'var(--danger-border)',
                }}
              >
                <h3
                  className="text-sm font-semibold"
                  style={{ color: 'var(--danger-fg)' }}
                >
                  Detected Import Cycles
                </h3>
                <span
                  className="font-mono text-xs"
                  style={{ color: 'var(--danger-fg)' }}
                >
                  {graph.cycles.length} found
                </span>
              </div>
              <ul className="divide-y divide-[var(--border-muted)] text-xs">
                {graph.cycles.slice(0, 5).map((cycle, idx) => (
                  <li
                    key={idx}
                    className="flex flex-wrap items-center gap-1 px-4 py-2.5 font-mono text-[11px] text-[var(--fg-default)]"
                  >
                    {[...cycle, cycle[0]].map((node, nodeIdx) => (
                      <span
                        key={`${node}-${nodeIdx}`}
                        className="inline-flex items-center gap-1"
                      >
                        {nodeIdx > 0 && (
                          <span style={{ color: 'var(--danger-fg)' }}>
                            &rarr;
                          </span>
                        )}
                        <span className="[overflow-wrap:anywhere]">{node}</span>
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {hasDuplicates && (
            <section className="overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2.5">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--fg-default)]">
                  <Copy
                    className="h-4 w-4"
                    style={{ color: 'var(--attention-fg)' }}
                  />
                  Sample Duplicate Blocks
                </h3>
                <span className="rounded-full border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[11px] text-[var(--fg-muted)]">
                  Rolling Hash
                </span>
              </div>
              <ul
                className={`grid grid-cols-1 gap-3 p-4 text-xs ${
                  !hasCycles ? 'lg:grid-cols-2' : ''
                }`}
              >
                {duplicates.samplePairs.map((pair, idx) => (
                  <li
                    key={idx}
                    className="min-w-0 rounded-md border border-[var(--border-muted)] bg-[var(--bg-subtle)] p-2.5"
                  >
                    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[11px] text-[var(--fg-default)]">
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {pair.fileA}
                        <span
                          className="whitespace-nowrap font-semibold"
                          style={{ color: 'var(--attention-fg)' }}
                        >
                          :{pair.startLineA}
                        </span>
                      </span>
                      <span className="text-[var(--fg-subtle)]">&harr;</span>
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {pair.fileB}
                        <span
                          className="whitespace-nowrap font-semibold"
                          style={{ color: 'var(--attention-fg)' }}
                        >
                          :{pair.startLineB}
                        </span>
                      </span>
                    </p>
                    <p className="mt-1 truncate font-mono text-[10px] text-[var(--fg-muted)]">
                      {pair.preview}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
