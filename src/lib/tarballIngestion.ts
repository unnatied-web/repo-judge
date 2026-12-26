import type {
  CommitSummary,
  IngestionMode,
  SourceFile,
  SupportedLanguage,
} from './types';
import type {
  ManifestEcosystem,
  ManifestFile,
  ManifestKind,
} from './lockfileParsers';
import type { WorkflowFile } from './cicdScanner';
import { extractTarGz } from './tarball';

const MAX_TARBALL_BYTES = 15 * 1024 * 1024;
const MAX_SINGLE_FILE_BYTES = 200_000;
const MAX_LOCKFILE_BYTES = 2_000_000;
const WORKFLOW_FILE_REGEX = /^\.github\/workflows\/[^/]+\.ya?ml$/i;

export interface RepoHeadInfo {
  owner: string;
  repo: string;
  defaultBranch: string;
  latestCommitSha: string;
  totalCommits: number;
  commits: CommitSummary[];
}

export interface RepoContentsResult {
  allRepoPaths: string[];
  files: SourceFile[];
  totalSourceFiles: number;
  readmeContent: string | null;
  manifests: ManifestFile[];
  workflows: WorkflowFile[];
  ingestionMode: IngestionMode;
}

interface RepoPathFilters {
  detectLanguage: (filePath: string) => SupportedLanguage | null;
  detectManifestInfo: (
    filePath: string
  ) => {
    ecosystem: ManifestEcosystem;
    kind: ManifestKind;
    isLockfile: boolean;
  } | null;
  hasIgnoredSegment: (filePath: string) => boolean;
  isIgnoredSourcePath: (filePath: string) => boolean;
  scoreFilePriority: (filePath: string) => number;
}

async function downloadBoundedBuffer(
  url: string,
  maxBytes: number
): Promise<Buffer | null> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'RepoJudge-Static-Auditor' },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok || !res.body) return null;

  const contentLength = Number.parseInt(
    res.headers.get('content-length') ?? '',
    10
  );
  if (!Number.isNaN(contentLength) && contentLength > maxBytes) {
    await res.body.cancel().catch(() => {});
    return null;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }

  return Buffer.concat(chunks, total);
}

export async function fetchRepoContentsViaTarball(
  head: RepoHeadInfo,
  maxFiles: number,
  filters: RepoPathFilters
): Promise<RepoContentsResult | null> {
  const url = `https://codeload.github.com/${encodeURIComponent(
    head.owner
  )}/${encodeURIComponent(head.repo)}/tar.gz/${encodeURIComponent(
    head.latestCommitSha
  )}`;

  try {
    const gzBuffer = await downloadBoundedBuffer(url, MAX_TARBALL_BYTES);
    if (!gzBuffer) return null;

    const entries = await extractTarGz(gzBuffer, {
      stripRootDir: true,
      maxFileCaptureBytes: MAX_LOCKFILE_BYTES,
    });
    if (entries.length === 0) return null;

    const allRepoPaths = entries.map((e) => e.path);
    const readmeEntry = entries.find(
      (e) => /^readme(\.md|\.txt)?$/i.test(e.path) && e.content !== null
    );

    const manifests: ManifestFile[] = entries
      .filter((e) => {
        if (e.content === null || filters.hasIgnoredSegment(e.path)) return false;
        const info = filters.detectManifestInfo(e.path);
        if (!info) return false;
        const cap = info.isLockfile ? MAX_LOCKFILE_BYTES : MAX_SINGLE_FILE_BYTES;
        return e.size <= cap;
      })
      .sort((a, b) => a.path.split('/').length - b.path.split('/').length)
      .slice(0, 8)
      .map((e) => {
        const info = filters.detectManifestInfo(e.path)!;
        return {
          path: e.path,
          content: e.content!.toString('utf8'),
          ecosystem: info.ecosystem,
          kind: info.kind,
        };
      });

    const workflows: WorkflowFile[] = entries
      .filter(
        (e) =>
          e.content !== null &&
          WORKFLOW_FILE_REGEX.test(e.path) &&
          e.size <= MAX_SINGLE_FILE_BYTES
      )
      .slice(0, 10)
      .map((e) => ({ path: e.path, content: e.content!.toString('utf8') }));

    const eligibleSources = entries.filter(
      (e) =>
        e.content !== null &&
        !filters.isIgnoredSourcePath(e.path) &&
        e.size <= MAX_SINGLE_FILE_BYTES &&
        filters.detectLanguage(e.path) !== null
    );

    const selectedEntries = [...eligibleSources]
      .sort(
        (a, b) =>
          filters.scoreFilePriority(b.path) - filters.scoreFilePriority(a.path)
      )
      .slice(0, maxFiles);

    const files: SourceFile[] = [];
    for (const entry of selectedEntries) {
      const language = filters.detectLanguage(entry.path);
      if (!language || !entry.content) continue;
      const content = entry.content.toString('utf8');
      files.push({
        path: entry.path,
        content,
        language,
        lineCount: content.split(/\r?\n/).length,
      });
    }

    return {
      allRepoPaths,
      files,
      totalSourceFiles: eligibleSources.length,
      readmeContent: readmeEntry?.content
        ? readmeEntry.content.toString('utf8')
        : null,
      manifests,
      workflows,
      ingestionMode: 'tarball',
    };
  } catch (err) {
    console.warn('[github] Tarball ingestion failed; falling back to API:', err);
    return null;
  }
}
