import type { CommitSummary, SourceFile, SupportedLanguage } from './types';
import type {
  ManifestEcosystem,
  ManifestFile,
  ManifestKind,
} from './osvScanner';
import type { WorkflowFile } from './cicdScanner';
import {
  fetchRepoContentsViaTarball,
  type RepoContentsResult,
  type RepoHeadInfo,
} from './tarballIngestion';

export type { RepoContentsResult, RepoHeadInfo };

export class GitHubError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

interface GitHubTreeItem {
  path: string;
  type: 'blob' | 'tree' | 'commit';
  size?: number;
}

interface GitHubCommitApiItem {
  sha: string;
  commit?: {
    message?: string;
    author?: { name?: string; email?: string; date?: string };
  };
  author?: { login?: string } | null;
}

const IGNORED_PATH_SEGMENTS = new Set([
  'node_modules', '.next', 'dist', 'build', 'out', '.git', 'coverage',
  'vendor', '__pycache__', '.venv', 'venv', 'target', '.idea', '.vscode', '.turbo',
]);

const IGNORED_FILE_PATTERNS: RegExp[] = [
  /\.min\.(js|css)$/i,
  /\.d\.ts$/i,
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb)$/i,
];

const WORKFLOW_FILE_REGEX = /^\.github\/workflows\/[^/]+\.ya?ml$/i;
const MAX_SINGLE_FILE_BYTES = 200_000;
const MAX_LOCKFILE_BYTES = 2_000_000;
const API_FALLBACK_MAX_FILES = 45;

const MANIFEST_MAP: Record<
  string,
  { ecosystem: ManifestEcosystem; kind: ManifestKind; isLockfile: boolean }
> = {
  'package.json': { ecosystem: 'npm', kind: 'package.json', isLockfile: false },
  'package-lock.json': {
    ecosystem: 'npm',
    kind: 'package-lock.json',
    isLockfile: true,
  },
  'pnpm-lock.yaml': {
    ecosystem: 'npm',
    kind: 'pnpm-lock.yaml',
    isLockfile: true,
  },
  'requirements.txt': {
    ecosystem: 'PyPI',
    kind: 'requirements.txt',
    isLockfile: false,
  },
  'poetry.lock': { ecosystem: 'PyPI', kind: 'poetry.lock', isLockfile: true },
  'pom.xml': { ecosystem: 'Maven', kind: 'pom.xml', isLockfile: false },
};

function getGitHubHeaders(): HeadersInit {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'RepoJudge-Static-Auditor',
  };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export function parseGitHubUrl(rawInput: string): {
  owner: string;
  repo: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new GitHubError('Please paste a public GitHub repository URL.', 400);
  }

  const shorthandMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (shorthandMatch) {
    return {
      owner: shorthandMatch[1],
      repo: shorthandMatch[2].replace(/\.git$/i, ''),
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(
      /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    );
  } catch {
    throw new GitHubError('Invalid GitHub URL format.', 400);
  }

  if (parsed.hostname.replace(/^www\./i, '').toLowerCase() !== 'github.com') {
    throw new GitHubError(
      'Only public github.com repositories are supported.',
      400
    );
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) {
    throw new GitHubError(
      'URL must include both owner and repository name.',
      400
    );
  }

  return { owner: segments[0], repo: segments[1].replace(/\.git$/i, '') };
}

function detectLanguage(filePath: string): SupportedLanguage | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts')) return 'ts';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (
    lower.endsWith('.js') ||
    lower.endsWith('.mjs') ||
    lower.endsWith('.cjs')
  ) {
    return 'js';
  }
  if (lower.endsWith('.py')) return 'py';
  if (lower.endsWith('.java')) return 'java';
  return null;
}

function detectManifestInfo(
  filePath: string
): { ecosystem: ManifestEcosystem; kind: ManifestKind; isLockfile: boolean } | null {
  const fileName = filePath.split('/').pop()?.toLowerCase() ?? '';
  return MANIFEST_MAP[fileName] ?? null;
}

function hasIgnoredSegment(filePath: string): boolean {
  return filePath.split('/').some((part) => IGNORED_PATH_SEGMENTS.has(part));
}

function isIgnoredSourcePath(filePath: string): boolean {
  return (
    hasIgnoredSegment(filePath) ||
    IGNORED_FILE_PATTERNS.some((p) => p.test(filePath))
  );
}

function scoreFilePriority(filePath: string): number {
  let priority = 0;
  if (/^(src|app|lib|server|api|backend|core)\//i.test(filePath)) priority += 30;
  if (
    /(^|\/)(page|layout|route|index|main|app)\.(ts|tsx|js|jsx|py)$/i.test(
      filePath
    )
  ) {
    priority += 20;
  }
  if (/\.(test|spec)\./i.test(filePath)) priority -= 15;
  return priority - filePath.split('/').length;
}

async function fetchGitHubJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    headers: getGitHubHeaders(),
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 404) {
    throw new GitHubError('Repository not found (must be Public).', 404);
  }
  if (res.status === 403 || res.status === 429) {
    const remaining = res.headers.get('x-ratelimit-remaining');
    throw new GitHubError(
      remaining === '0'
        ? 'GitHub API rate limit reached. Add GITHUB_TOKEN for 5,000/hr.'
        : 'GitHub temporarily blocked the request.',
      res.status
    );
  }
  if (!res.ok) {
    throw new GitHubError(`GitHub API error (${res.status}).`, res.status);
  }
  return (await res.json()) as T;
}

export async function fetchRepoHead(
  owner: string,
  repo: string
): Promise<RepoHeadInfo> {
  const repoMeta = await fetchGitHubJson<{ default_branch: string }>(
    `https://api.github.com/repos/${owner}/${repo}`
  );
  const defaultBranch = repoMeta.default_branch || 'main';
  const rawCommits = await fetchGitHubJson<GitHubCommitApiItem[]>(
    `https://api.github.com/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(
      defaultBranch
    )}&per_page=30`
  );
  if (!Array.isArray(rawCommits) || rawCommits.length === 0) {
    throw new GitHubError('This repository has no commits to analyze.', 400);
  }

  const commits: CommitSummary[] = rawCommits.map((item) => ({
    sha: item.sha,
    message: item.commit?.message ?? '',
    author: item.author?.login || item.commit?.author?.name || 'unknown',
    date: item.commit?.author?.date ?? '',
  }));

  return {
    owner,
    repo,
    defaultBranch,
    latestCommitSha: commits[0].sha,
    totalCommits: commits.length,
    commits,
  };
}

async function fetchRawText(
  owner: string,
  repo: string,
  commitSha: string,
  filePath: string
): Promise<string | null> {
  const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
  try {
    const res = await fetch(
      `https://raw.githubusercontent.com/${owner}/${repo}/${commitSha}/${encodedPath}`,
      { cache: 'no-store', signal: AbortSignal.timeout(12_000) }
    );
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

async function fetchSourceBatches(
  head: RepoHeadInfo,
  items: GitHubTreeItem[]
): Promise<SourceFile[]> {
  const files: SourceFile[] = [];
  for (let i = 0; i < items.length; i += 8) {
    const batch = items.slice(i, i + 8);
    const results = await Promise.all(
      batch.map(async (item): Promise<SourceFile | null> => {
        const language = detectLanguage(item.path);
        if (!language) return null;
        const content = await fetchRawText(
          head.owner,
          head.repo,
          head.latestCommitSha,
          item.path
        );
        if (content === null) return null;
        return {
          path: item.path,
          content,
          language,
          lineCount: content.split(/\r?\n/).length,
        };
      })
    );
    for (const file of results) {
      if (file) files.push(file);
    }
  }
  return files;
}

async function fetchRepoContentsViaApi(
  head: RepoHeadInfo,
  maxFiles: number
): Promise<RepoContentsResult> {
  const treeData = await fetchGitHubJson<{ tree: GitHubTreeItem[] }>(
    `https://api.github.com/repos/${head.owner}/${head.repo}/git/trees/${head.latestCommitSha}?recursive=1`
  );
  const blobs = (treeData.tree ?? []).filter((item) => item.type === 'blob');
  const readmeItem = blobs.find((item) =>
    /^readme(\.md|\.txt)?$/i.test(item.path)
  );

  const manifestItems = blobs
    .filter((item) => {
      if (hasIgnoredSegment(item.path)) return false;
      const info = detectManifestInfo(item.path);
      if (!info) return false;
      const cap = info.isLockfile ? MAX_LOCKFILE_BYTES : MAX_SINGLE_FILE_BYTES;
      return (item.size ?? 0) <= cap;
    })
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length)
    .slice(0, 6);

  const workflowItems = blobs
    .filter(
      (item) =>
        WORKFLOW_FILE_REGEX.test(item.path) &&
        (item.size ?? 0) <= MAX_SINGLE_FILE_BYTES
    )
    .slice(0, 8);

  const eligibleSources = blobs.filter(
    (item) =>
      !isIgnoredSourcePath(item.path) &&
      (item.size ?? 0) <= MAX_SINGLE_FILE_BYTES &&
      detectLanguage(item.path) !== null
  );

  const selectedItems = [...eligibleSources]
    .sort((a, b) => scoreFilePriority(b.path) - scoreFilePriority(a.path))
    .slice(0, Math.min(maxFiles, API_FALLBACK_MAX_FILES));

  const [files, readmeContent, manifests, workflows] = await Promise.all([
    fetchSourceBatches(head, selectedItems),
    readmeItem
      ? fetchRawText(head.owner, head.repo, head.latestCommitSha, readmeItem.path)
      : Promise.resolve(null),
    Promise.all(
      manifestItems.map(async (item): Promise<ManifestFile | null> => {
        const info = detectManifestInfo(item.path);
        if (!info) return null;
        const content = await fetchRawText(
          head.owner,
          head.repo,
          head.latestCommitSha,
          item.path
        );
        return content === null
          ? null
          : {
              path: item.path,
              content,
              ecosystem: info.ecosystem,
              kind: info.kind,
            };
      })
    ).then((list) => list.filter((m): m is ManifestFile => m !== null)),
    Promise.all(
      workflowItems.map(async (item): Promise<WorkflowFile | null> => {
        const content = await fetchRawText(
          head.owner,
          head.repo,
          head.latestCommitSha,
          item.path
        );
        return content === null ? null : { path: item.path, content };
      })
    ).then((list) => list.filter((w): w is WorkflowFile => w !== null)),
  ]);

  return {
    allRepoPaths: blobs.map((item) => item.path),
    files,
    totalSourceFiles: eligibleSources.length,
    readmeContent,
    manifests,
    workflows,
    ingestionMode: 'api',
  };
}

export async function fetchRepoContents(
  head: RepoHeadInfo,
  maxFiles = 200
): Promise<RepoContentsResult> {
  const fromTarball = await fetchRepoContentsViaTarball(head, maxFiles, {
    detectLanguage,
    detectManifestInfo,
    hasIgnoredSegment,
    isIgnoredSourcePath,
    scoreFilePriority,
  });
  return fromTarball ?? fetchRepoContentsViaApi(head, maxFiles);
}
