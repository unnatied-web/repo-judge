import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractTarGz } from '../src/lib/tarball';

function makeTarHeader(name: string, size: number, typeFlag = '0'): Buffer {
  const header = Buffer.alloc(512, 0);
  header.write(name.slice(0, 100), 0, 'utf8');
  header.write('0000644\0', 100, 'ascii');
  header.write('0000000\0', 108, 'ascii');
  header.write('0000000\0', 116, 'ascii');
  header.write(size.toString(8).padStart(11, '0') + '\0', 124, 'ascii');
  header.write('00000000000\0', 136, 'ascii');
  header.write('        ', 148, 'ascii');
  header.write(typeFlag, 156, 'ascii');
  header.write('ustar\0', 257, 'ascii');
  header.write('00', 263, 'ascii');

  let checksum = 0;
  for (let i = 0; i < 512; i++) checksum += header[i];
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii');
  return header;
}

function makeTarEntry(name: string, data: Buffer, typeFlag = '0'): Buffer {
  const header = makeTarHeader(name, data.length, typeFlag);
  const padLen = (512 - (data.length % 512)) % 512;
  return Buffer.concat([header, data, Buffer.alloc(padLen, 0)]);
}

function makePaxRecord(key: string, value: string): Buffer {
  const body = ` ${key}=${value}\n`;
  let len = Buffer.byteLength(body, 'utf8') + 1;
  while (Buffer.byteLength(`${len}${body}`, 'utf8') !== len) {
    len = Buffer.byteLength(`${len}${body}`, 'utf8');
  }
  return Buffer.from(`${len}${body}`, 'utf8');
}

describe('v3 1-shot tarball ingestion parser', () => {
  it('extracts files from a tar.gz archive and strips the GitHub root folder', async () => {
    const tar = Buffer.concat([
      makeTarEntry('owner-repo-abc123/', Buffer.alloc(0), '5'),
      makeTarEntry('owner-repo-abc123/src/index.ts', Buffer.from('export const ok = true;\n')),
      makeTarEntry('owner-repo-abc123/README.md', Buffer.from('# Demo Repo\n')),
      Buffer.alloc(1024, 0),
    ]);

    const entries = await extractTarGz(gzipSync(tar));
    expect(entries).toHaveLength(2);
    expect(entries[0].path).toBe('src/index.ts');
    expect(entries[0].content?.toString('utf8')).toBe('export const ok = true;\n');
    expect(entries[1].path).toBe('README.md');
  });

  it('resolves PAX extended headers for paths longer than 100 chars', async () => {
    const longPath =
      'owner-repo-sha/' +
      'src/features/extremely/deeply/nested/enterprise/architecture/modules/components/security/validator.ts';
    const paxData = makePaxRecord('path', longPath);

    const tar = Buffer.concat([
      makeTarEntry('PaxHeader/validator.ts', paxData, 'x'),
      makeTarEntry('truncated-name.ts', Buffer.from('export const deep = 1;'), '0'),
      Buffer.alloc(1024, 0),
    ]);

    const entries = await extractTarGz(gzipSync(tar));
    expect(entries).toHaveLength(1);
    expect(entries[0].path).toBe(longPath.replace('owner-repo-sha/', ''));
    expect(entries[0].content?.toString('utf8')).toBe('export const deep = 1;');
  });

  it('tracks oversized binary file paths without capturing their bytes in memory', async () => {
    const bigBlob = Buffer.alloc(4096, 65);
    const tar = Buffer.concat([
      makeTarEntry('repo-sha/local.sqlite', bigBlob, '0'),
      Buffer.alloc(1024, 0),
    ]);

    const entries = await extractTarGz(gzipSync(tar), {
      maxFileCaptureBytes: 1024,
    });
    expect(entries).toHaveLength(1);
    expect(entries[0].path).toBe('local.sqlite');
    expect(entries[0].size).toBe(4096);
    expect(entries[0].content).toBeNull();
  });
});
