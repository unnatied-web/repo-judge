import type { AIFixItem, AIVerdict, AIVerdictInput } from './types';

interface OllamaChatResponse {
  message?: {
    content?: string;
  };
}

const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
const DEFAULT_OLLAMA_MODEL = 'granite4:3b';
const REQUEST_TIMEOUT_MS = 35_000;
const MAX_SNIPPET_CHARS = 2_500;

function stripCodeFences(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    return cleaned.slice(start, end + 1);
  }
  return cleaned;
}

function normalizeFixes(rawFixes: unknown): AIFixItem[] {
  if (!Array.isArray(rawFixes)) return [];

  const fixes: AIFixItem[] = [];
  for (const item of rawFixes) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const file = typeof record.file === 'string' ? record.file.trim() : '';
    const issue = typeof record.issue === 'string' ? record.issue.trim() : '';
    const action = typeof record.action === 'string' ? record.action.trim() : '';

    if (file && issue && action) {
      fixes.push({ file, issue, action });
    }
    if (fixes.length >= 5) break;
  }

  return fixes;
}

function buildUserPrompt(input: AIVerdictInput): string {
  const trimmedWorstFiles = input.worstFiles.slice(0, 3).map((file) => ({
    path: file.path,
    cyclomaticComplexity: file.cyclomaticComplexity,
    maxNestingDepth: file.maxNestingDepth,
    lineCount: file.lineCount,
    offenderScore: file.offenderScore,
    codeSnippet: file.codeSnippet.slice(0, MAX_SNIPPET_CHARS),
  }));

  const payload = {
    repo: input.repo,
    score: input.score,
    tier: input.tier,
    circularDependencyCount: input.cycles.length,
    cycles: input.cycles.slice(0, 5),
    orphanCount: input.orphanCount,
    duplicationPercent: input.duplicationPercent,
    hygiene: input.hygiene,
    worstFiles: trimmedWorstFiles,
  };

  return [
    'Audit this repository evidence and respond ONLY with a valid JSON object matching this exact schema:',
    '{',
    '  "verdict": "blunt 2-sentence engineering verdict grounded in the numbers",',
    '  "recruiterTake": "1-2 sentences explaining why a recruiter would shortlist or reject this repo",',
    '  "fixes": [',
    '    { "file": "exact file path", "issue": "specific problem", "action": "concrete fix" }',
    '  ]',
    '}',
    'Provide 3 to 5 fixes targeting the real worst files or hygiene failures. Do not invent file paths.',
    '',
    'EVIDENCE:',
    JSON.stringify(payload, null, 2),
  ].join('\n');
}

/**
 * Calls a local Ollama server (/api/chat) for a structured JSON recruiter verdict.
 * Returns null if Ollama is offline, times out, or produces invalid JSON.
 */
export async function generateAIVerdict(
  input: AIVerdictInput
): Promise<AIVerdict | null> {
  const baseUrl = (process.env.OLLAMA_URL?.trim() || DEFAULT_OLLAMA_URL).replace(
    /\/+$/,
    ''
  );
  const model = process.env.OLLAMA_MODEL?.trim() || DEFAULT_OLLAMA_MODEL;

  try {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        format: 'json',
        options: {
          num_ctx: 4096,
          temperature: 0.2,
        },
        messages: [
          {
            role: 'system',
            content:
              'You are a blunt senior software engineer reviewing a student GitHub repository. Base every claim strictly on the provided metrics and code snippets. Output valid JSON only.',
          },
          {
            role: 'user',
            content: buildUserPrompt(input),
          },
        ],
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) return null;

    const data = (await res.json()) as OllamaChatResponse;
    const rawContent = data.message?.content;
    if (!rawContent) return null;

    const parsed = JSON.parse(stripCodeFences(rawContent)) as Record<
      string,
      unknown
    >;

    const verdict =
      typeof parsed.verdict === 'string' ? parsed.verdict.trim() : '';
    const recruiterTake =
      typeof parsed.recruiterTake === 'string'
        ? parsed.recruiterTake.trim()
        : '';
    const fixes = normalizeFixes(parsed.fixes);

    if (!verdict || !recruiterTake) return null;

    return {
      verdict,
      recruiterTake,
      fixes,
      modelUsed: model,
    };
  } catch {
    // Graceful fallback: DSA report still returns cleanly when Ollama is off
    return null;
  }
}
