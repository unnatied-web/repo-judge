'use client';

import { useState } from 'react';
import { Check, Code2, Download, FileCode2, Link2 } from 'lucide-react';
import type { AuditReport } from '@/lib/types';
import {
  buildBadgeMarkdown,
  buildMarkdownReport,
  triggerFileDownload,
} from '@/lib/reportExport';

interface ReportActionsBarProps {
  report: AuditReport;
}

export default function ReportActionsBar({ report }: ReportActionsBarProps) {
  const [copiedKey, setCopiedKey] = useState<'link' | 'badge' | null>(null);

  function getOrigin(): string {
    if (typeof window !== 'undefined' && window.location.origin) {
      return window.location.origin;
    }
    return 'https://repo-judge.vercel.app';
  }

  async function copyText(text: string, key: 'link' | 'badge') {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  }

  function handleCopyShareLink() {
    const url = `${getOrigin()}/?repo=${encodeURIComponent(report.repo)}`;
    void copyText(url, 'link');
  }

  function handleCopyBadge() {
    const snippet = buildBadgeMarkdown(report.repo, getOrigin());
    void copyText(snippet, 'badge');
  }

  function handleDownloadMarkdown() {
    const safeName = report.repo.replace(/\//g, '__');
    const md = buildMarkdownReport(report, getOrigin());
    triggerFileDownload(
      `repojudge-${safeName}.md`,
      md,
      'text/markdown;charset=utf-8'
    );
  }

  function handleDownloadJson() {
    const safeName = report.repo.replace(/\//g, '__');
    triggerFileDownload(
      `repojudge-${safeName}.json`,
      JSON.stringify(report, null, 2),
      'application/json;charset=utf-8'
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3.5 py-2">
      <div className="flex items-center gap-2 text-xs text-[var(--fg-muted)]">
        <span className="font-mono font-semibold text-[var(--fg-default)]">
          Share &amp; Export
        </span>
        <span className="hidden text-[var(--fg-subtle)] sm:inline">
          Live badge: <code className="font-mono">/api/badge/{report.repo}</code>
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={handleCopyShareLink}
          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--fg-default)] transition hover:border-[var(--accent-emphasis)]"
        >
          {copiedKey === 'link' ? (
            <Check className="h-3.5 w-3.5 text-[var(--success-fg)]" />
          ) : (
            <Link2 className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
          )}
          {copiedKey === 'link' ? 'Link copied' : 'Copy Link'}
        </button>

        <button
          type="button"
          onClick={handleCopyBadge}
          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--fg-default)] transition hover:border-[var(--accent-emphasis)]"
        >
          {copiedKey === 'badge' ? (
            <Check className="h-3.5 w-3.5 text-[var(--success-fg)]" />
          ) : (
            <Code2 className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
          )}
          {copiedKey === 'badge' ? 'Badge MD copied' : 'README Badge'}
        </button>

        <button
          type="button"
          onClick={handleDownloadMarkdown}
          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--fg-default)] transition hover:border-[var(--accent-emphasis)]"
        >
          <Download className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
          .md
        </button>

        <button
          type="button"
          onClick={handleDownloadJson}
          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs font-medium text-[var(--fg-default)] transition hover:border-[var(--accent-emphasis)]"
        >
          <FileCode2 className="h-3.5 w-3.5 text-[var(--fg-muted)]" />
          .json
        </button>
      </div>
    </div>
  );
}
