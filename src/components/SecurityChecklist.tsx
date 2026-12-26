import {
  AlertTriangle,
  CheckCircle2,
  FileWarning,
  Lock,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  XCircle,
} from 'lucide-react';
import type { SecurityReport, SecuritySeverity } from '@/lib/types';

interface SecurityChecklistProps {
  security?: SecurityReport;
}

function SeverityPill({ severity }: { severity: SecuritySeverity }) {
  if (severity === 'critical') {
    return (
      <span
        className="rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase"
        style={{
          backgroundColor: 'var(--danger-subtle)',
          borderColor: 'var(--danger-border)',
          color: 'var(--danger-fg)',
        }}
      >
        Critical
      </span>
    );
  }

  if (severity === 'high') {
    return (
      <span className="rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-400 uppercase">
        High
      </span>
    );
  }

  return (
    <span className="rounded-full border border-[var(--border-default)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--fg-muted)] uppercase">
      Medium
    </span>
  );
}

export default function SecurityChecklist({
  security,
}: SecurityChecklistProps) {
  if (!security) return null;

  const isCritical = security.status === 'critical';
  const isWarning = security.status === 'warning';

  return (
    <section className="overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2.5">
        <div className="flex items-center gap-2 text-xs">
          {isCritical ? (
            <ShieldX className="h-4 w-4" style={{ color: 'var(--danger-fg)' }} />
          ) : isWarning ? (
            <ShieldAlert className="h-4 w-4 text-amber-400" />
          ) : (
            <ShieldCheck
              className="h-4 w-4"
              style={{ color: 'var(--success-fg)' }}
            />
          )}
          <span className="font-mono font-semibold text-[var(--fg-default)]">
            Security &amp; Exposure Gate
          </span>
          <span className="hidden text-[var(--fg-muted)] sm:inline">
            · Secrets, Open Files &amp; SAST Checklist
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
          {security.status === 'safe' ? (
            <span
              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium"
              style={{
                backgroundColor: 'var(--success-subtle)',
                borderColor: 'var(--success-border)',
                color: 'var(--success-fg)',
              }}
            >
              <Lock className="h-3 w-3" />
              All 7 Checks Passed
            </span>
          ) : (
            <>
              {security.criticalCount > 0 && (
                <span
                  className="rounded-full border px-2 py-0.5 font-semibold"
                  style={{
                    backgroundColor: 'var(--danger-subtle)',
                    borderColor: 'var(--danger-border)',
                    color: 'var(--danger-fg)',
                  }}
                >
                  {security.criticalCount} Critical
                </span>
              )}
              {security.highCount > 0 && (
                <span className="rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-semibold text-amber-400">
                  {security.highCount} High
                </span>
              )}
              {security.mediumCount > 0 && (
                <span className="rounded-full border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2 py-0.5 text-[var(--fg-muted)]">
                  {security.mediumCount} Medium
                </span>
              )}
            </>
          )}
        </div>
      </div>

      {/* 5-Point Security Checklist */}
      <div className="divide-y divide-[var(--border-muted)]">
        {security.checklist.map((item) => (
          <div
            key={item.id}
            className="flex items-start justify-between gap-3 px-4 py-2.5 text-xs"
          >
            <div className="flex items-start gap-2.5">
              {item.status === 'pass' ? (
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0"
                  style={{ color: 'var(--success-fg)' }}
                />
              ) : item.status === 'fail' ? (
                <XCircle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  style={{ color: 'var(--danger-fg)' }}
                />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              )}

              <div>
                <p className="font-semibold text-[var(--fg-default)]">
                  {item.label}
                </p>
                <p className="mt-0.5 text-[var(--fg-muted)]">
                  {item.description}
                </p>
              </div>
            </div>

            <span
              className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                item.status === 'warn'
                  ? 'border-amber-500/35 bg-amber-500/10 text-amber-400'
                  : ''
              }`}
              style={
                item.status === 'pass'
                  ? {
                      backgroundColor: 'var(--success-subtle)',
                      borderColor: 'var(--success-border)',
                      color: 'var(--success-fg)',
                    }
                  : item.status === 'fail'
                    ? {
                        backgroundColor: 'var(--danger-subtle)',
                        borderColor: 'var(--danger-border)',
                        color: 'var(--danger-fg)',
                      }
                    : undefined
              }
            >
              {item.status === 'pass'
                ? 'Pass'
                : `${item.count} ${item.count === 1 ? 'issue' : 'issues'}`}
            </span>
          </div>
        ))}
      </div>

      {/* Detailed Flagged Findings (if any) */}
      {security.findings.length > 0 && (
        <div className="border-t border-[var(--border-default)] bg-[var(--bg-inset)] p-4">
          <h4 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--fg-default)]">
            <FileWarning
              className="h-3.5 w-3.5"
              style={{ color: 'var(--danger-fg)' }}
            />
            Flagged Exposures &amp; Open Zones ({security.findings.length})
          </h4>

          <ul className="space-y-2.5 text-xs">
            {security.findings.map((finding, idx) => (
              <li
                key={`${finding.id}-${finding.file}-${idx}`}
                className="overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-muted)] bg-[var(--bg-subtle)] px-3 py-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <SeverityPill severity={finding.severity} />
                    <span className="font-semibold text-[var(--fg-default)]">
                      {finding.title}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-[var(--fg-muted)] [overflow-wrap:anywhere]">
                    {finding.file}
                    {finding.line ? `:${finding.line}` : ''}
                  </span>
                </div>

                <div className="space-y-1.5 px-3 py-2.5">
                  <p className="font-mono text-[11px] text-[var(--fg-muted)] [overflow-wrap:anywhere]">
                    <span className="text-[var(--fg-subtle)]">Trace: </span>
                    {finding.evidence}
                  </p>
                  <p className="text-[var(--fg-default)]">
                    <span
                      className="font-semibold"
                      style={{ color: 'var(--success-fg)' }}
                    >
                      + Fix:
                    </span>{' '}
                    {finding.fix}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Honest Scope Footnote */}
      <div className="border-t border-[var(--border-muted)] bg-[var(--bg-subtle)] px-4 py-2 font-mono text-[10px] text-[var(--fg-subtle)]">
        Static pre-deployment scan (sensitive files, secret signatures, Shannon
        entropy, and SAST sinks). Pair with server-side auth &amp; cloud
        firewall rules.
      </div>
    </section>
  );
}
