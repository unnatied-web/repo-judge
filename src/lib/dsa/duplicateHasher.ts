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

interface CloneScanState {
  hashBuckets: Map<number, WindowOccurrence[]>;
  duplicatedLineKeys: Set<string>;
  samplePairs: DuplicateSample[];
  totalNormalizedLines: number;
  duplicateBlockCount: number;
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

function isSkippableLine(line: string): boolean {
  return (
    line.length < 4 ||
    /^[\{\}\[\]\(\);,]+$/.test(line) ||
    /^import\s+/.test(line)
  );
}

function normalizeFileLines(file: SourceFile): NormalizedLine[] {
  const withoutBlocks =
    file.language === 'py'
      ? file.content
      : stripBlockCommentsPreserveLines(file.content);

  const commentRegex = file.language === 'py' ? /#.*$/ : /\/\/.*$/;
  const rawLines = withoutBlocks.split(/\r?\n/);
  const normalized: NormalizedLine[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const cleaned = rawLines[i]
      .replace(commentRegex, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (isSkippableLine(cleaned)) continue;

    normalized.push({
      text: cleaned,
      originalLine: i + 1,
      hash: hashLine(cleaned),
    });
  }

  return normalized;
}

function windowsMatchExactly(
  a: string[],
  b: NormalizedLine[],
  startB: number
): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[startB + i].text) return false;
  }
  return true;
}

function computeHighestPower(windowSize: number): number {
  let highestPower = 1;
  for (let i = 1; i < windowSize; i++) {
    highestPower = (highestPower * WINDOW_BASE) % MOD;
  }
  return highestPower;
}

function computeInitialHash(
  normLines: NormalizedLine[],
  windowSize: number
): number {
  let rollingHash = 0;
  for (let i = 0; i < windowSize; i++) {
    rollingHash = (rollingHash * WINDOW_BASE + normLines[i].hash) % MOD;
  }
  return rollingHash;
}

function slideRollingHash(
  currentHash: number,
  outgoingHash: number,
  incomingHash: number,
  highestPower: number
): number {
  const outTerm = (outgoingHash * highestPower) % MOD;
  const withoutOutgoing = (currentHash - outTerm + MOD) % MOD;
  return (withoutOutgoing * WINDOW_BASE + incomingHash) % MOD;
}

function findMatchingOccurrence(
  bucket: WindowOccurrence[] | undefined,
  filePath: string,
  startIdx: number,
  normLines: NormalizedLine[],
  windowSize: number
): WindowOccurrence | null {
  if (!bucket) return null;

  for (const candidate of bucket) {
    const isOverlappingSameFile =
      candidate.filePath === filePath &&
      Math.abs(candidate.normStartIdx - startIdx) < windowSize;

    if (isOverlappingSameFile) continue;

    // Exact verification eliminates hash-collision false positives
    if (windowsMatchExactly(candidate.lines, normLines, startIdx)) {
      return candidate;
    }
  }

  return null;
}

function markDuplicatedLines(
  duplicatedLineKeys: Set<string>,
  filePath: string,
  startIdx: number,
  matched: WindowOccurrence,
  windowSize: number
): void {
  for (let offset = 0; offset < windowSize; offset++) {
    duplicatedLineKeys.add(`${filePath}:${startIdx + offset}`);
    duplicatedLineKeys.add(
      `${matched.filePath}:${matched.normStartIdx + offset}`
    );
  }
}

function maybeRecordSamplePair(
  samplePairs: DuplicateSample[],
  matched: WindowOccurrence,
  filePath: string,
  normLines: NormalizedLine[],
  startIdx: number,
  windowSize: number
): void {
  if (samplePairs.length >= 5) return;

  const originalStartLine = normLines[startIdx].originalLine;
  const alreadyNearSaved = samplePairs.some(
    (pair) =>
      pair.fileA === matched.filePath &&
      pair.fileB === filePath &&
      Math.abs(pair.startLineB - originalStartLine) <= windowSize
  );
  if (alreadyNearSaved) return;

  samplePairs.push({
    fileA: matched.filePath,
    fileB: filePath,
    startLineA: matched.originalStartLine,
    startLineB: originalStartLine,
    preview: normLines
      .slice(startIdx, startIdx + 3)
      .map((l) => l.text)
      .join(' | ')
      .slice(0, 140),
  });
}

function recordWindowOccurrence(
  hashBuckets: Map<number, WindowOccurrence[]>,
  rollingHash: number,
  entry: WindowOccurrence
): void {
  const bucket = hashBuckets.get(rollingHash);
  if (bucket) {
    bucket.push(entry);
  } else {
    hashBuckets.set(rollingHash, [entry]);
  }
}

function processWindow(
  filePath: string,
  normLines: NormalizedLine[],
  startIdx: number,
  rollingHash: number,
  windowSize: number,
  state: CloneScanState
): void {
  const bucket = state.hashBuckets.get(rollingHash);
  const matched = findMatchingOccurrence(
    bucket,
    filePath,
    startIdx,
    normLines,
    windowSize
  );

  if (matched) {
    state.duplicateBlockCount++;
    markDuplicatedLines(
      state.duplicatedLineKeys,
      filePath,
      startIdx,
      matched,
      windowSize
    );
    maybeRecordSamplePair(
      state.samplePairs,
      matched,
      filePath,
      normLines,
      startIdx,
      windowSize
    );
    return;
  }

  recordWindowOccurrence(state.hashBuckets, rollingHash, {
    filePath,
    normStartIdx: startIdx,
    originalStartLine: normLines[startIdx].originalLine,
    lines: normLines.slice(startIdx, startIdx + windowSize).map((l) => l.text),
  });
}

function scanFileForClones(
  file: SourceFile,
  windowSize: number,
  highestPower: number,
  state: CloneScanState
): void {
  const normLines = normalizeFileLines(file);
  state.totalNormalizedLines += normLines.length;
  if (normLines.length < windowSize) return;

  // 1) Initial hash for lines [0 .. windowSize - 1]
  let rollingHash = computeInitialHash(normLines, windowSize);
  processWindow(file.path, normLines, 0, rollingHash, windowSize, state);

  // 2) O(1) slide across remaining windows
  const totalWindows = normLines.length - windowSize + 1;
  for (let i = 1; i < totalWindows; i++) {
    rollingHash = slideRollingHash(
      rollingHash,
      normLines[i - 1].hash,
      normLines[i + windowSize - 1].hash,
      highestPower
    );
    processWindow(file.path, normLines, i, rollingHash, windowSize, state);
  }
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

  const highestPower = computeHighestPower(windowSize);
  const state: CloneScanState = {
    hashBuckets: new Map(),
    duplicatedLineKeys: new Set(),
    samplePairs: [],
    totalNormalizedLines: 0,
    duplicateBlockCount: 0,
  };

  files.forEach((file) =>
    scanFileForClones(file, windowSize, highestPower, state)
  );

  const rawPercent =
    state.totalNormalizedLines > 0
      ? (state.duplicatedLineKeys.size / state.totalNormalizedLines) * 100
      : 0;

  return {
    duplicationPercent: Math.min(100, Math.round(rawPercent * 10) / 10),
    duplicateBlockCount: state.duplicateBlockCount,
    samplePairs: state.samplePairs,
  };
}
