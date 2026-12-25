import { NextResponse } from 'next/server';
import type { AuditRequestBody } from '@/lib/types';
import { AuditPipelineError, runRepoAudit } from '@/lib/auditRunner';

// Lightweight per-IP sliding-window rate limiter to protect GitHub & AI free quotas
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = process.env.NODE_ENV === 'production' ? 20 : 100;
const ipRequestLog = new Map<string, number[]>();

function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return request.headers.get('x-real-ip')?.trim() || 'local';
}

function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;

  if (ipRequestLog.size > 500) {
    for (const [key, timestamps] of ipRequestLog.entries()) {
      if (timestamps.every((t) => t <= windowStart)) {
        ipRequestLog.delete(key);
      }
    }
  }

  const recent = (ipRequestLog.get(ip) ?? []).filter((t) => t > windowStart);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldestInWindow = recent[0];
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldestInWindow + RATE_LIMIT_WINDOW_MS - now) / 1000)
    );
    ipRequestLog.set(ip, recent);
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  ipRequestLog.set(ip, recent);
  return { allowed: true, retryAfterSec: 0 };
}

export async function POST(request: Request) {
  const clientIp = getClientIp(request);
  const limit = checkRateLimit(clientIp);
  if (!limit.allowed) {
    return NextResponse.json(
      {
        error: `Too many audit requests. Please wait ${limit.retryAfterSec}s before trying again.`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(limit.retryAfterSec) },
      }
    );
  }

  let body: AuditRequestBody;
  try {
    const raw = (await request.json()) as unknown;
    if (!raw || typeof raw !== 'object') {
      return NextResponse.json(
        { error: 'Request body must be a JSON object.' },
        { status: 400 }
      );
    }
    body = raw as AuditRequestBody;
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body.' },
      { status: 400 }
    );
  }

  if (typeof body.repoUrl !== 'string' || !body.repoUrl.trim()) {
    return NextResponse.json(
      { error: 'Please provide a public GitHub repository URL.' },
      { status: 400 }
    );
  }

  try {
    const report = await runRepoAudit({
      repoUrl: body.repoUrl,
      includeAI: body.includeAI !== false,
    });
    return NextResponse.json(report);
  } catch (err: unknown) {
    if (err instanceof AuditPipelineError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[api/audit] Unexpected error:', err);
    return NextResponse.json(
      { error: 'Audit failed unexpectedly. Check the server terminal.' },
      { status: 500 }
    );
  }
}
