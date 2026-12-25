import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';

const gunzipAsync = promisify(gunzip);

const BLOCK_SIZE = 512;
const DEFAULT_MAX_DECOMPRESSED_BYTES = 64 * 1024 * 1024; // 64 MB gzip-bomb guard
const DEFAULT_MAX_FILE_CAPTURE_BYTES = 2 * 1024 * 1024; // 2 MB max per file in memory

export interface TarFileEntry {
  path: string;
  size: number;
  /** File bytes if <= maxFileCaptureBytes, otherwise null (path still tracked for security checks) */
  content: Buffer | null;
}

function readNullTerminatedUtf8(
  buf: Buffer,
  start: number,
  length: number
): string {
  const end = Math.min(buf.length, start + length);
  let zeroIdx = start;
  while (zeroIdx < end && buf[zeroIdx] !== 0) {
    zeroIdx++;
  }
  return buf.subarray(start, zeroIdx).toString('utf8');
}

function parseTarSize(buf: Buffer, offset: number): number {
  const firstByte = buf[offset];
  // GNU base-256 binary encoding (for very large files)
  if ((firstByte & 0x80) !== 0) {
    let value = 0;
    for (let i = 1; i < 12; i++) {
      value = value * 256 + buf[offset + i];
    }
    return value;
  }

  const raw = readNullTerminatedUtf8(buf, offset, 12).trim();
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 8);
  return Number.isNaN(parsed) || parsed < 0 ? 0 : parsed;
}

function isZeroBlock(buf: Buffer, offset: number): boolean {
  const end = Math.min(buf.length, offset + BLOCK_SIZE);
  for (let i = offset; i < end; i++) {
    if (buf[i] !== 0) return false;
  }
  return true;
}

/**
 * Parses PAX extended header records (`<len> <key>=<value>\n`) using UTF-8 byte lengths.
 */
function parsePaxHeaders(data: Buffer): Record<string, string> {
  const headers: Record<string, string> = {};
  let pos = 0;

  while (pos < data.length) {
    const spaceIdx = data.indexOf(0x20, pos); // ' '
    if (spaceIdx === -1) break;

    const lenStr = data.subarray(pos, spaceIdx).toString('ascii');
    const recordLen = Number.parseInt(lenStr, 10);
    if (Number.isNaN(recordLen) || recordLen <= 0 || pos + recordLen > data.length) {
      break;
    }

    const recordBody = data
      .subarray(spaceIdx + 1, pos + recordLen)
      .toString('utf8')
      .replace(/\n$/, '');

    const eqIdx = recordBody.indexOf('=');
    if (eqIdx > 0) {
      const key = recordBody.slice(0, eqIdx);
      const val = recordBody.slice(eqIdx + 1);
      headers[key] = val;
    }

    pos += recordLen;
  }

  return headers;
}

function stripTopLevelDir(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const slashIdx = normalized.indexOf('/');
  if (slashIdx === -1) return '';
  return normalized.slice(slashIdx + 1);
}

/**
 * Zero-dependency POSIX USTAR + PAX + GNU LongLink tar buffer parser.
 * Strips GitHub's leading `<repo>-<sha>/` directory wrapper automatically.
 */
export function parseTarBuffer(
  tarBuffer: Buffer,
  options?: {
    stripRootDir?: boolean;
    maxFileCaptureBytes?: number;
  }
): TarFileEntry[] {
  const stripRoot = options?.stripRootDir !== false;
  const maxCapture =
    options?.maxFileCaptureBytes ?? DEFAULT_MAX_FILE_CAPTURE_BYTES;

  const entries: TarFileEntry[] = [];
  let offset = 0;
  let pendingPaxPath: string | null = null;
  let pendingGnuLongPath: string | null = null;

  while (offset + BLOCK_SIZE <= tarBuffer.length) {
    if (isZeroBlock(tarBuffer, offset)) {
      offset += BLOCK_SIZE;
      continue;
    }

    const name = readNullTerminatedUtf8(tarBuffer, offset, 100);
    const size = parseTarSize(tarBuffer, offset + 124);
    const typeFlagByte = tarBuffer[offset + 156];
    const typeFlag = typeFlagByte === 0 ? '0' : String.fromCharCode(typeFlagByte);
    const prefix = readNullTerminatedUtf8(tarBuffer, offset + 345, 155);

    const dataStart = offset + BLOCK_SIZE;
    const dataEnd = Math.min(tarBuffer.length, dataStart + size);
    const paddedSize = Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE;
    offset = dataStart + paddedSize;

    // PAX extended header for the next entry
    if (typeFlag === 'x') {
      const pax = parsePaxHeaders(tarBuffer.subarray(dataStart, dataEnd));
      if (pax.path) pendingPaxPath = pax.path;
      continue;
    }

    // PAX global header (e.g. GitHub writes `pax_global_header` with commit comment)
    if (typeFlag === 'g') {
      continue;
    }

    // GNU LongLink path for the next entry
    if (typeFlag === 'L') {
      pendingGnuLongPath = readNullTerminatedUtf8(tarBuffer, dataStart, size);
      continue;
    }

    // Regular file (`'0'` or NUL byte)
    const fullRawPath =
      pendingPaxPath ??
      pendingGnuLongPath ??
      (prefix ? `${prefix}/${name}` : name);

    pendingPaxPath = null;
    pendingGnuLongPath = null;

    if (typeFlag !== '0') {
      continue;
    }

    const cleanPath = stripRoot ? stripTopLevelDir(fullRawPath) : fullRawPath.replace(/^\.\//, '');
    if (!cleanPath || cleanPath.endsWith('/')) continue;

    // Guard against path traversal entries
    if (cleanPath.split('/').some((seg) => seg === '..')) continue;

    const content =
      size <= maxCapture
        ? Buffer.from(tarBuffer.subarray(dataStart, dataEnd))
        : null;

    entries.push({
      path: cleanPath,
      size,
      content,
    });
  }

  return entries;
}

/**
 * Inflates a `.tar.gz` buffer with a hard memory cap and extracts its file entries.
 */
export async function extractTarGz(
  gzipBuffer: Buffer,
  options?: {
    stripRootDir?: boolean;
    maxDecompressedBytes?: number;
    maxFileCaptureBytes?: number;
  }
): Promise<TarFileEntry[]> {
  const maxOutputLength =
    options?.maxDecompressedBytes ?? DEFAULT_MAX_DECOMPRESSED_BYTES;
  const tarBuffer = await gunzipAsync(gzipBuffer, { maxOutputLength });
  return parseTarBuffer(tarBuffer, {
    stripRootDir: options?.stripRootDir,
    maxFileCaptureBytes: options?.maxFileCaptureBytes,
  });
}
