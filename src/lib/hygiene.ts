import type { HygieneFlags, SourceFile } from './types';

export interface HygieneInput {
  allRepoPaths: string[];
  files: SourceFile[];
  readmeContent: string | null;
  totalCommits: number;
}

const COMMITTED_ENV_REGEX = /(^|\/)\.env(\.[^/]+)?$/i;
const SAFE_ENV_TEMPLATE_REGEX = /\.(example|sample|template|dist)$/i;

const TEST_FILE_PATTERNS: RegExp[] = [
  /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/i,
  /(^|\/)__tests__\//i,
  /(^|\/)test_[^/]+\.py$/i,
  /_test\.(py|go)$/i,
  /Test\.java$/,
];

const SECRET_PATTERNS: RegExp[] = [
  /\bghp_[A-Za-z0-9]{36}\b/, // GitHub classic PAT
  /\bgithub_pat_[A-Za-z0-9_]{22,}\b/, // GitHub fine-grained PAT
  /\bAIza[0-9A-Za-z\-_]{35}\b/, // Google / Gemini API key
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key ID
  /\bsk-(?:proj-|live-)?[A-Za-z0-9]{20,}\b/, // OpenAI / Stripe style secret key
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, // Private key block
];

function countWords(text: string): number {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, ' ') // ignore raw code blocks
    .replace(/[#>*_`~[\]()!-]/g, ' ')
    .trim();

  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter((word) => word.length > 0).length;
}

/**
 * Deterministic Stage 3 repo hygiene checker:
 * leaked secrets, README quality, test presence, and single-commit dumps.
 */
export function analyzeRepoHygiene(input: HygieneInput): HygieneFlags {
  const { allRepoPaths, files, readmeContent, totalCommits } = input;

  // 1) README presence & word count
  const hasReadmePath = allRepoPaths.some((p) =>
    /(^|\/)readme(\.md|\.txt)?$/i.test(p)
  );
  const hasReadme = readmeContent !== null || hasReadmePath;
  const readmeWordCount = readmeContent ? countWords(readmeContent) : 0;

  // 2) Leaked secrets: committed .env files + API key regex scan in source files
  const leakedPaths = new Set<string>();

  for (const path of allRepoPaths) {
    if (COMMITTED_ENV_REGEX.test(path) && !SAFE_ENV_TEMPLATE_REGEX.test(path)) {
      leakedPaths.add(path);
    }
  }

  for (const file of files) {
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.test(file.content)) {
        leakedPaths.add(file.path);
        break;
      }
    }
  }

  // 3) Test files check
  const testFiles = allRepoPaths.filter((path) =>
    TEST_FILE_PATTERNS.some((pattern) => pattern.test(path))
  );

  // 4) Single-commit dump check
  const isSingleCommitDump = totalCommits <= 1;

  return {
    hasReadme,
    readmeWordCount,
    hasLeakedSecrets: leakedPaths.size > 0,
    leakedSecretPaths: Array.from(leakedPaths),
    hasTests: testFiles.length > 0,
    testFileCount: testFiles.length,
    totalCommits,
    isSingleCommitDump,
  };
}
