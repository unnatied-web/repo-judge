import { Bot, Briefcase, Cpu, GitPullRequest, Wrench } from 'lucide-react';
import type { AIVerdict } from '@/lib/types';

interface AIVerdictCardProps {
  aiVerdict: AIVerdict | null;
  includeAI: boolean;
}

export default function AIVerdictCard({
  aiVerdict,
  includeAI,
}: AIVerdictCardProps) {
  if (!aiVerdict) {
    return (
      <section className="overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs">
            <Bot className="h-4 w-4 text-[var(--fg-muted)]" />
            <span className="font-mono font-semibold text-[var(--fg-default)]">
              repojudge-ai
            </span>
            <span className="rounded-full border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2 py-0.5 font-mono text-[10px] text-[var(--fg-muted)]">
              {includeAI ? 'Offline' : 'Skipped'}
            </span>
          </div>
          <span className="font-mono text-[11px] text-[var(--fg-subtle)]">
            PR Review Comment
          </span>
        </div>

        <div className="px-4 py-3 text-xs leading-relaxed text-[var(--fg-muted)]">
          {includeAI ? (
            <p>
              Local Ollama wasn&apos;t reachable at{' '}
              <code className="rounded border border-[var(--border-muted)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[var(--fg-default)]">
                http://localhost:11434
              </code>
              , so only the deterministic DSA &amp; hygiene report was returned.
              Start Ollama with{' '}
              <code className="rounded border border-[var(--border-muted)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[var(--fg-default)]">
                ollama serve
              </code>{' '}
              and re-run to include the AI review.
            </p>
          ) : (
            <p>
              AI review was toggled off for this run. Check{' '}
              <span className="font-semibold text-[var(--fg-default)]">
                Include local AI verdict (Ollama)
              </span>{' '}
              and re-run to generate recruiter feedback locally.
            </p>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]">
      {/* GitHub PR Review Comment Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <GitPullRequest
            className="h-4 w-4"
            style={{ color: 'var(--success-fg)' }}
          />
          <span className="font-mono font-semibold text-[var(--fg-default)]">
            repojudge-ai
          </span>
          <span className="text-[var(--fg-muted)]">
            left a recruiter review
          </span>
        </div>

        <span
          className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium"
          style={{
            backgroundColor: 'var(--success-subtle)',
            borderColor: 'var(--success-border)',
            color: 'var(--success-fg)',
          }}
        >
          <Cpu className="h-3 w-3" />
          {aiVerdict.modelUsed}
        </span>
      </div>

      {/* Review Body */}
      <div className="space-y-4 p-4">
        <p className="text-sm leading-relaxed text-[var(--fg-default)]">
          {aiVerdict.verdict}
        </p>

        {/* Markdown-style Blockquote for Recruiter Take */}
        <div
          className="flex items-start gap-2.5 rounded-r-md border-l-2 bg-[var(--bg-subtle)] px-3.5 py-3 text-xs"
          style={{ borderLeftColor: 'var(--accent-emphasis)' }}
        >
          <Briefcase
            className="mt-0.5 h-4 w-4 shrink-0"
            style={{ color: 'var(--accent-fg)' }}
          />
          <div>
            <p className="font-semibold text-[var(--fg-default)]">
              Recruiter Take
            </p>
            <p className="mt-0.5 leading-relaxed text-[var(--fg-muted)]">
              {aiVerdict.recruiterTake}
            </p>
          </div>
        </div>

        {/* File-Scoped Suggested Changes */}
        {aiVerdict.fixes.length > 0 && (
          <div className="space-y-2.5">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--fg-default)]">
              <Wrench className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
              Requested Changes ({aiVerdict.fixes.length})
            </h4>

            <ul className="space-y-2.5 text-xs">
              {aiVerdict.fixes.map((fix, idx) => (
                <li
                  key={`${fix.file}-${idx}`}
                  className="overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]"
                >
                  <div className="border-b border-[var(--border-muted)] bg-[var(--bg-subtle)] px-3 py-1.5 font-mono text-[11px] font-medium text-[var(--fg-default)] [overflow-wrap:anywhere]">
                    {fix.file}
                  </div>
                  <div className="space-y-1 px-3 py-2.5">
                    <p className="text-[var(--fg-muted)]">
                      <span
                        className="font-semibold"
                        style={{ color: 'var(--danger-fg)' }}
                      >
                        - Issue:
                      </span>{' '}
                      {fix.issue}
                    </p>
                    <p className="text-[var(--fg-default)]">
                      <span
                        className="font-semibold"
                        style={{ color: 'var(--success-fg)' }}
                      >
                        + Fix:
                      </span>{' '}
                      {fix.action}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
