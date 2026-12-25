import type { AuditReport } from './types';

export function buildBadgeMarkdown(repo: string, siteOrigin: string): string {
  const cleanOrigin = siteOrigin.replace(/\/+$/, '');
  const badgeUrl = `${cleanOrigin}/api/badge/${repo}`;
  const reportUrl = `${cleanOrigin}/?repo=${encodeURIComponent(repo)}`;
  return `[![RepoJudge Score](${badgeUrl})](${reportUrl})`;
}

export function buildMarkdownReport(
  report: AuditReport,
  siteOrigin = 'https://repo-judge.vercel.app'
): string {
  const avgComplexity =
    report.complexities.length > 0
      ? Math.round(
          (report.complexities.reduce(
            (sum, f) => sum + f.cyclomaticComplexity,
            0
          ) /
            report.complexities.length) *
            10
        ) / 10
      : 0;

  const lines: string[] = [
    `# RepoJudge Audit Report: \`${report.repo}\``,
    '',
    buildBadgeMarkdown(report.repo, siteOrigin),
    '',
    `- **Score:** **${report.score}/100** (${report.tier})`,
    `- **Commit:** \`${report.commitSha.slice(0, 7)}\``,
    `- **Calibration:** ${report.calibrationProfile === 'team' ? 'Team' : 'Solo'}`,
    `- **Files Scanned:** ${report.analyzedFilesCount} / ${report.totalSourceFiles}`,
    '',
    '## Core Metrics',
    '',
    '| Metric | Value |',
    '| :--- | :--- |',
    `| Circular Imports | ${report.graph.cycles.length} |`,
    `| Orphan Files | ${report.graph.orphans.length} |`,
    `| Duplicate Code | ${report.duplicates.duplicationPercent}% (${report.duplicates.duplicateBlockCount} blocks) |`,
    `| Avg Cyclomatic Complexity | ${avgComplexity} |`,
    `| Security Gate | ${report.security.status.toUpperCase()} (${report.security.criticalCount} critical, ${report.security.highCount} high, ${report.security.mediumCount} medium) |`,
    `| Automated Tests | ${report.hygiene.hasTests ? `${report.hygiene.testFileCount} files` : 'None'} |`,
    `| README Words | ${report.hygiene.hasReadme ? report.hygiene.readmeWordCount : 'Missing'} |`,
  ];

  if (report.commitDiscipline) {
    lines.push(
      `| Commit Intelligence | ${report.commitDiscipline.disciplineScore}/100 (${report.commitDiscipline.flags.join(', ')}) |`
    );
  }

  if (report.worstFiles.length > 0) {
    lines.push(
      '',
      '## Top Offender Files',
      '',
      '| File | Mode | Complexity | Nesting | Lines | Score |',
      '| :--- | :--- | ---: | ---: | ---: | ---: |'
    );
    for (const wf of report.worstFiles) {
      lines.push(
        `| \`${wf.path}\` | ${wf.analysisMode} | ${wf.cyclomaticComplexity} | ${wf.maxNestingDepth} | ${wf.lineCount} | ${wf.offenderScore} |`
      );
    }
  }

  if (report.security.findings.length > 0) {
    lines.push('', '## Security & CVE Findings', '');
    for (const f of report.security.findings.slice(0, 12)) {
      const loc = f.line ? `${f.file}:${f.line}` : f.file;
      lines.push(`- **[${f.severity.toUpperCase()}] ${f.title}** (\`${loc}\`) — ${f.fix}`);
    }
  }

  if (report.aiVerdict) {
    lines.push(
      '',
      '## AI Engineering Verdict',
      '',
      `> ${report.aiVerdict.verdict}`,
      '',
      `**Recruiter Take:** ${report.aiVerdict.recruiterTake}`
    );
    if (report.aiVerdict.fixes.length > 0) {
      lines.push('', '### Priority Fixes', '');
      for (const fix of report.aiVerdict.fixes) {
        lines.push(`- **\`${fix.file}\`**: ${fix.issue} -> ${fix.action}`);
      }
    }
  }

  return lines.join('\n') + '\n';
}

export function triggerFileDownload(
  filename: string,
  content: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
