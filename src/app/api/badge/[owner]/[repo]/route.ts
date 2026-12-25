import { AuditPipelineError, runRepoAudit } from '@/lib/auditRunner';
import { renderAuditBadgeSvg, renderBadgeSvg } from '@/lib/badgeSvg';

export async function GET(
  _request: Request,
  context: { params: Promise<{ owner: string; repo: string }> }
) {
  const { owner, repo } = await context.params;
  const cleanRepo = repo.replace(/\.svg$/i, '');

  try {
    const report = await runRepoAudit({
      repoUrl: `${owner}/${cleanRepo}`,
      includeAI: false,
    });

    const svg = renderAuditBadgeSvg(report.score, report.tier);
    return new Response(svg, {
      status: 200,
      headers: {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=300, s-maxage=600, stale-while-revalidate=600',
      },
    });
  } catch (err: unknown) {
    const statusText =
      err instanceof AuditPipelineError && err.status === 404
        ? 'not found'
        : 'unavailable';
    const svg = renderBadgeSvg('RepoJudge', statusText, '#6e7781');

    return new Response(svg, {
      status: 200,
      headers: {
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      },
    });
  }
}
