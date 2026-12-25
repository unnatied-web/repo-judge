import { NextResponse } from 'next/server';
import { AuditPipelineError, runRepoAudit } from '@/lib/auditRunner';
import { buildSarifReport } from '@/lib/sarifExport';

export async function GET(
  request: Request,
  context: { params: Promise<{ owner: string; repo: string }> }
) {
  const { owner, repo } = await context.params;
  const cleanRepo = repo.replace(/\.sarif$/i, '');

  try {
    const report = await runRepoAudit({
      repoUrl: `${owner}/${cleanRepo}`,
      includeAI: false,
    });

    const origin = new URL(request.url).origin;
    const sarif = buildSarifReport(report, origin);

    return new Response(JSON.stringify(sarif, null, 2), {
      status: 200,
      headers: {
        'Content-Type': 'application/sarif+json; charset=utf-8',
        'Cache-Control': 'public, max-age=120, s-maxage=300',
        'X-RepoJudge-Score': String(report.score),
        'X-RepoJudge-Tier': report.tier,
        'X-RepoJudge-Critical': String(report.security.criticalCount),
      },
    });
  } catch (err: unknown) {
    if (err instanceof AuditPipelineError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { error: 'Failed to generate SARIF report.' },
      { status: 500 }
    );
  }
}
