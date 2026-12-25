const ZERO_WIDTH_AND_BIDI_REGEX =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

// Strip ASCII control chars except \t (0x09) and \n (0x0A)
const CONTROL_CHAR_REGEX = /[\x00-\x08\x0B-\x1F\x7F]/g;

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above|system)\s+instructions?/gi,
  /disregard\s+(?:all\s+|any\s+)?(?:previous|prior|above|system)\s+(?:instructions?|rules?|prompts?)/gi,
  /forget\s+(?:all\s+|everything\s+)?(?:previous|prior|above)/gi,
  /(?:you\s+are\s+now|act\s+as\s+a?\s*new|pretend\s+to\s+be)\b[^\n]{0,120}/gi,
  /\b(?:system\s+prompt|developer\s+message|new\s+instructions?)\s*:/gi,
  /(?:override|set|force|give\s+(?:this\s+repo|me|it))\s+(?:the\s+)?(?:score|grade|verdict|rating)\s+(?:to\s+)?(?:100|a\+|perfect|market-ready)/gi,
  /<\|(?:im_start|im_end|system|assistant|user)\|>/gi,
  /\[\/?(?:INST|SYS)\]/gi,
  /<\/?untrusted_repo_evidence>/gi,
];

export interface SanitizeResult {
  text: string;
  redactionCount: number;
}

export function sanitizeUntrustedText(
  raw: string,
  maxLength = 1_800
): SanitizeResult {
  let redactionCount = 0;

  let cleaned = raw
    .replace(/\r\n?/g, '\n')
    .replace(ZERO_WIDTH_AND_BIDI_REGEX, '')
    .replace(CONTROL_CHAR_REGEX, '');

  for (const pattern of INJECTION_PATTERNS) {
    cleaned = cleaned.replace(pattern, () => {
      redactionCount += 1;
      return '[REDACTED_PROMPT_INJECTION]';
    });
  }

  if (cleaned.length > maxLength) {
    cleaned = cleaned.slice(0, maxLength);
  }

  return { text: cleaned, redactionCount };
}

export function sanitizeRepoPath(rawPath: string): string {
  const singleLine = rawPath.replace(/[\r\n]+/g, ' ').trim();
  return sanitizeUntrustedText(singleLine, 240).text;
}

/**
 * Recursively sanitizes all string values inside a JSON-serializable payload
 * while preserving numbers, booleans, arrays, and structure.
 */
export function sanitizeEvidencePayload<T>(
  value: T,
  maxStringLength = 1_800
): { sanitized: T; totalRedactions: number } {
  let totalRedactions = 0;

  function walk(node: unknown): unknown {
    if (typeof node === 'string') {
      const { text, redactionCount } = sanitizeUntrustedText(
        node,
        maxStringLength
      );
      totalRedactions += redactionCount;
      return text;
    }

    if (Array.isArray(node)) {
      return node.map((item) => walk(item));
    }

    if (node !== null && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        const cleanKey = sanitizeRepoPath(k);
        out[cleanKey] = walk(v);
      }
      return out;
    }

    return node;
  }

  return {
    sanitized: walk(value) as T,
    totalRedactions,
  };
}
