/**
 * Minimal streaming reader for the single-file ZIP archives published by
 * donnees.roulez-eco.fr (one XML entry, deflate or stored).
 *
 * Why not `unzip -p`: it needs a system binary, went through a shell string,
 * and the yearly archive inflates to several GB on disk. Streaming the entry
 * straight into the line parser keeps the runner's disk out of the picture.
 *
 * Only what those archives use is supported: the first entry of the central
 * directory, methods 0 (stored) and 8 (deflate), no ZIP64, no encryption.
 */

import { open } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createInflateRaw } from 'node:zlib';

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

/** Locate the first entry; returns { name, method, dataOffset, compressedSize }. */
export async function readFirstEntry(zipPath) {
  const fh = await open(zipPath, 'r');
  try {
    const { size } = await fh.stat();
    // End-of-central-directory record: 22 bytes + up to 64 KB of comment.
    const tailLen = Math.min(size, 22 + 0xffff);
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('not a ZIP archive (no end-of-central-directory record)');
    const entries = tail.readUInt16LE(eocd + 10);
    const cenOffset = tail.readUInt32LE(eocd + 16);
    if (entries === 0) throw new Error('ZIP archive is empty');
    if (cenOffset === 0xffffffff) throw new Error('ZIP64 archives are not supported');

    const cen = Buffer.alloc(46);
    await fh.read(cen, 0, 46, cenOffset);
    if (cen.readUInt32LE(0) !== CEN_SIG) throw new Error('corrupt ZIP central directory');
    const flags = cen.readUInt16LE(8);
    if (flags & 0x1) throw new Error('encrypted ZIP entries are not supported');
    const method = cen.readUInt16LE(10);
    const compressedSize = cen.readUInt32LE(20);
    const nameLen = cen.readUInt16LE(28);
    const localOffset = cen.readUInt32LE(42);
    const nameBuf = Buffer.alloc(nameLen);
    await fh.read(nameBuf, 0, nameLen, cenOffset + 46);

    const loc = Buffer.alloc(30);
    await fh.read(loc, 0, 30, localOffset);
    if (loc.readUInt32LE(0) !== LOC_SIG) throw new Error('corrupt ZIP local header');
    const dataOffset = localOffset + 30 + loc.readUInt16LE(26) + loc.readUInt16LE(28);

    if (method !== 0 && method !== 8) throw new Error(`unsupported ZIP compression method ${method}`);
    return { name: nameBuf.toString('utf8'), method, dataOffset, compressedSize };
  } finally {
    await fh.close();
  }
}

/** Readable stream of the first entry's uncompressed bytes. */
export async function openFirstEntryStream(zipPath) {
  const entry = await readFirstEntry(zipPath);
  const raw = createReadStream(zipPath, {
    start: entry.dataOffset,
    end: entry.dataOffset + Math.max(entry.compressedSize, 1) - 1,
  });
  if (entry.method === 0) return raw;
  const inflate = createInflateRaw();
  raw.on('error', (err) => inflate.destroy(err));
  return raw.pipe(inflate);
}
