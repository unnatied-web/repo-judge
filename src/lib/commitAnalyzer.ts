import type { CommitDisciplineReport, CommitSummary } from './types';

const CONVENTIONAL_COMMIT_REGEX =
  /^(?:feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(?:\([a-z0-9_./-]+\))?!?:\s+.+/i;

const LOW_EFFORT_MESSAGE_REGEX =
  /^(?:update|updated|fix|fixed|bugfix|test|testing|wip|init|initial commit|first commit|add files via upload|upload|changes|minor|stuff|asdf|final|done|commit|push|save|idk|temp|tmp|update\s+\S+|\.+)$/i;

const BOT_AUTHOR_REGEX = /\[bot\]$|^dependabot|^github-actions|^vercel/i;

function getFirstLine(message: string): string {
  return message.split(/\r?\n/)[0]?.trim() ?? '';
}

function isMeaningfulMessage(firstLine: string): boolean {
  if (firstLine.length < 8) return false;
  if (LOW_EFFORT_MESSAGE_REGEX.test(firstLine)) return false;
  return true;
}

/**
 * Deterministic commit-history analyzer:
 * detects single-commit dumps, burst uploads, solo vs. team author count,
 * development span, conventional commit adoption, and message quality.
 */
export function analyzeCommitHistory(
  commits: CommitSummary[]
): CommitDisciplineReport {
  const sampledCommits = commits.length;

  if (sampledCommits === 0) {
    return {
      sampledCommits: 0,
      uniqueAuthors: 0,
      isSoloProject: true,
      isSingleCommitDump: true,
      isBurstUpload: false,
      spanDays: 0,
      conventionalCommitPercent: 0,
      meaningfulMessagePercent: 0,
      disciplineScore: 0,
      flags: ['No commits found'],
    };
  }

  // Unique human authors (fallback to all authors if only bots exist)
  const humanAuthors = new Set<string>();
  const allAuthors = new Set<string>();
  for (const c of commits) {
    const normalized = c.author.trim().toLowerCase() || 'unknown';
    allAuthors.add(normalized);
    if (!BOT_AUTHOR_REGEX.test(normalized)) {
      humanAuthors.add(normalized);
    }
  }
  const uniqueAuthors =
    humanAuthors.size > 0 ? humanAuthors.size : allAuthors.size;
  const isSoloProject = uniqueAuthors <= 1;
  const isSingleCommitDump = sampledCommits <= 1;

  // Timestamps & temporal spread
  const timestamps = commits
    .map((c) => Date.parse(c.date))
    .filter((t) => !Number.isNaN(t))
    .sort((a, b) => a - b);

  let spanHours = 0;
  if (timestamps.length >= 2) {
    spanHours =
      (timestamps[timestamps.length - 1] - timestamps[0]) / (1000 * 60 * 60);
  }
  const spanDays = Math.round((spanHours / 24) * 10) / 10;

  // Detect burst uploads: >= 3 commits all crammed within 2 hours,
  // or >= 5 commits where >= 85% landed inside a single 60-minute window under 1 day
  let isBurstUpload = false;
  if (!isSingleCommitDump && timestamps.length >= 3) {
    if (spanHours <= 2) {
      isBurstUpload = true;
    } else if (timestamps.length >= 5 && spanDays < 1) {
      let maxInOneHour = 1;
      let left = 0;
      for (let right = 0; right < timestamps.length; right++) {
        while (timestamps[right] - timestamps[left] > 60 * 60 * 1000) {
          left++;
        }
        maxInOneHour = Math.max(maxInOneHour, right - left + 1);
      }
      if (maxInOneHour / timestamps.length >= 0.85) {
        isBurstUpload = true;
      }
    }
  }

  // Commit message quality & conventional commit ratio
  let conventionalCount = 0;
  let meaningfulCount = 0;

  for (const c of commits) {
    const firstLine = getFirstLine(c.message);
    if (CONVENTIONAL_COMMIT_REGEX.test(firstLine)) {
      conventionalCount++;
    }
    if (isMeaningfulMessage(firstLine)) {
      meaningfulCount++;
    }
  }

  const conventionalCommitPercent = Math.round(
    (conventionalCount / sampledCommits) * 100
  );
  const meaningfulMessagePercent = Math.round(
    (meaningfulCount / sampledCommits) * 100
  );

  // Compute 0-100 commit discipline score
  let disciplineScore = 100;
  if (isSingleCommitDump) {
    disciplineScore = 20;
  } else {
    if (isBurstUpload) {
      disciplineScore -= 28;
    } else if (sampledCommits <= 3 && spanHours < 4) {
      disciplineScore -= 18;
    }

    if (meaningfulMessagePercent < 50) {
      disciplineScore -= 22;
    } else if (meaningfulMessagePercent < 75) {
      disciplineScore -= 10;
    }

    if (conventionalCommitPercent >= 50) {
      disciplineScore += 5;
    } else if (conventionalCommitPercent === 0 && sampledCommits >= 5) {
      disciplineScore -= 6;
    }
  }

  disciplineScore = Math.max(0, Math.min(100, Math.round(disciplineScore)));

  // Human-readable diagnostic flags
  const flags: string[] = [];
  if (isSingleCommitDump) {
    flags.push('Single-commit dump');
  } else if (isBurstUpload) {
    flags.push(`Burst upload (${sampledCommits} commits in < 2h)`);
  } else if (spanDays >= 1) {
    flags.push(`Multi-day history (${spanDays}d span)`);
  }

  if (conventionalCommitPercent >= 50) {
    flags.push(`Conventional commits (${conventionalCommitPercent}%)`);
  }

  if (!isSingleCommitDump && meaningfulMessagePercent < 50) {
    flags.push(`Low-effort commit messages (${meaningfulMessagePercent}% clear)`);
  }

  flags.push(
    isSoloProject
      ? 'Solo author'
      : `Team repo (${uniqueAuthors} contributors)`
  );

  return {
    sampledCommits,
    uniqueAuthors,
    isSoloProject,
    isSingleCommitDump,
    isBurstUpload,
    spanDays,
    conventionalCommitPercent,
    meaningfulMessagePercent,
    disciplineScore,
    flags,
  };
}
