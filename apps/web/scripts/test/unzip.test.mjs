import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { openFirstEntryStream, readFirstEntry } from '../lib/unzip.mjs';

test('unzip en flux : entrée deflate d’une archive mono-fichier', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fuel-zip-'));
  try {
    const content = Buffer.from('<pdv_liste>\n  <pdv id="1">\n</pdv_liste>\n', 'latin1');
    const data = deflateRawSync(content);
    const name = Buffer.from('PrixCarburants_annuel_2026.xml');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(content.length, 22); local.writeUInt16LE(name.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(8, 10); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(content.length, 24); cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(0, 42);
    const cenOffset = local.length + name.length + data.length;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(cen.length + name.length, 12); eocd.writeUInt32LE(cenOffset, 16);
    const zip = join(dir, 'a.zip');
    writeFileSync(zip, Buffer.concat([local, name, data, cen, name, eocd]));

    assert.equal((await readFirstEntry(zip)).name, 'PrixCarburants_annuel_2026.xml');
    const chunks = [];
    for await (const c of await openFirstEntryStream(zip)) chunks.push(c);
    assert.deepEqual(Buffer.concat(chunks), content);

    writeFileSync(join(dir, 'bad.zip'), 'not a zip at all');
    await assert.rejects(readFirstEntry(join(dir, 'bad.zip')), /not a ZIP/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
