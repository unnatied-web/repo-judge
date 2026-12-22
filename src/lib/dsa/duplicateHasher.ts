import type { DuplicateReport, DuplicateSample, SourceFile } from '../types';

// Prime chosen so MOD * MOD (~1.12e15) stays safely below Number.MAX_SAFE_INTEGER (~9e15)
const MOD = 33_554_393;
const CHAR_BASE = 131;
const WINDOW_BASE = 257;

interface NormalizedLine {
  text: string;
  originalLine: number;
  hash: number;
}

interface WindowOccurrence {
  filePath: string;
  normStartIdx: number;
  originalStartLine: number;
  lines: string[];
}

function hashLine(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) {
    h = (h * CHAR_BASE + text.charCodeAt(i)) % MOD;
  }
  return h;
}

function stripBlockCommentsPreserveLines(content: string): string {
  // Replace non-newline characters inside /* ... */ so original line numbers stay accurate
  return content.replace(/\/\*[\s\S]*?\*\//g, (match) =>
    match.replace(/[^\n]/g, '')
  );
}

function normalizeFileLines(file: SourceFile): NormalizedLine[] {
  const withoutBlocks =
    file.language === 'py'
      ? file.content
      : stripBlockCommentsPreserveLines(file.content);

  const rawLines = withoutBlocks.split(/\r?\n/);
  const normalized: NormalizedLine[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    let line = rawLines[i];

    // Strip single-line comments
    if (file.language === 'py') {
      line = line.replace(/#.*$/, '');
    } else {
      line = line.replace(/\/\/.*$/, '');
    }

    // Collapse whitespace and trim
    line = line.replace(/\s+/g, ' ').trim();

    // Skip empty lines and pure structural noise (single braces/brackets/imports)
    if (
      line.length < 4 ||
      /^[\{\}\[\]\(\);,]+$/.test(line) ||
      /^import\s+/.test(line)
    ) {
      continue;
    }

    normalized.push({
      text: line,
      originalLine: i + 1,
      hash: hashLine(line),
    });
  }

  return normalized;
}

function windowsMatchExactly(a: string[], b: NormalizedLine[], startB: number): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[startB + i].text) return false;
  }
  return true;
}

/**
 * Rabin-Karp style Rolling Hash clone detector.
 * Runs in O(N) expected time across all normalized lines.
 */
export function detectDuplicateCode(
  files: SourceFile[],
  windowSize = 5
): DuplicateReport {
  if (files.length === 0 || windowSize < 2) {
    return { duplicationPercent: 0, duplicateBlockCount: 0, samplePairs: [] };
  }

  // Precompute WINDOW_BASE^(windowSize - 1) % MOD for O(1) outgoing-line removal
  let highestPower = 1;
  for (let i = 1; i < windowSize; i++) {
    highestPower = (highestPower * WINDOW_BASE) % MOD;
  }

  const hashBuckets = new Map<number, WindowOccurrence[]>();
  const duplicatedLineKeys = new Set<string>();
  const samplePairs: DuplicateSample[] = [];
  let totalNormalizedLines = 0;
  let duplicateBlockCount = 0;

  for (const file of files) {
    const normLines = normalizeFileLines(file);
    totalNormalizedLines += normLines.length;

    if (normLines.length < windowSize) continue;

    // 1) Compute initial hash for lines [0 .. windowSize - 1]
    let rollingHash = 0;
    for (let i = 0; i < windowSize; i++) {
      rollingHash = (rollingHash * WINDOW_BASE + normLines[i].hash) % MOD;
    }

    const totalWindows = normLines.length - windowSize + 1;

    for (let i = 0; i < totalWindows; i++) {
      if (i > 0) {
        // 2) O(1) slide: drop outgoing line at (i - 1), append incoming line at (i + windowSize - 1)
        const outTerm = (normLines[i - 1].hash * highestPower) % MOD;
        rollingHash = (rollingHash - outTerm + MOD) % MOD;
        rollingHash =
          (rollingHash * WINDOW_BASE + normLines[i + windowSize - 1].hash) % MOD;
      }

      const bucket = hashBuckets.get(rollingHash);
      let matchedOccurrence: WindowOccurrence | null = null;

      if (bucket) {
        for (const candidate of bucket) {
          // Ignore overlapping windows inside the same file
          if (
            candidate.filePath === file.path &&
            Math.abs(candidate.normStartIdx - i) < windowSize
          ) {
            continue;
          }

          // Exact verification eliminates hash-collision false positives
          if (windowsMatchExactly(candidate.lines, normLines, i)) {
            matchedOccurrence = candidate;
            break;
          }
        }
      }

      if (matchedOccurrence) {
        duplicateBlockCount++;

        for (let offset = 0; offset < windowSize; offset++) {
          duplicatedLineKeys.add(`${file.path}:${i + offset}`);
          duplicatedLineKeys.add(
            `${matchedOccurrence.filePath}:${matchedOccurrence.normStartIdx + offset}`
          );
        }

        // Keep up to 5 distinct sample clone pairs for the dashboard
        if (samplePairs.length < 5) {
          const alreadyNearSaved = samplePairs.some(
            (pair) =>
              pair.fileA === matchedOccurrence!.filePath &&
              pair.fileB === file.path &&
              Math.abs(pair.startLineB - normLines[i].originalLine) <= windowSize
          );

          if (!alreadyNearSaved) {
            samplePairs.push({
              fileA: matchedOccurrence.filePath,
              fileB: file.path,
              startLineA: matchedOccurrence.originalStartLine,
              startLineB: normLines[i].originalLine,
              preview: normLines
                .slice(i, i + 3)
                .map((l) => l.text)
                .join(' | ')
                .slice(0, 140),
            });
          }
        }
      } else {
        const entry: WindowOccurrence = {
          filePath: file.path,
          normStartIdx: i,
          originalStartLine: normLines[i].originalLine,
          lines: normLines.slice(i, i + windowSize).map((l) => l.text),
        };
        if (bucket) {
          bucket.push(entry);
        } else {
          hashBuckets.set(rollingHash, [entry]);
        }
      }
    }
  }

  const rawPercent =
    totalNormalizedLines > 0
      ? (duplicatedLineKeys.size / totalNormalizedLines) * 100
      : 0;

  return {
    duplicationPercent: Math.min(100, Math.round(rawPercent * 10) / 10),
    duplicateBlockCount,
    samplePairs,
  };
}
