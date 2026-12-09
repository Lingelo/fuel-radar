/**
 * Minimal RFC 4180 CSV reader (no dependency): comma separator, `"` quoting
 * with `""` escapes, quoted fields may contain commas and line breaks, CRLF
 * or LF line endings, UTF-8 BOM stripped. Fed chunk by chunk so the 130 MB
 * IRVE file is never held in memory as a single string.
 */

import { createReadStream } from 'node:fs';

const QUOTE = 34;
const COMMA = 44;
const LF = 10;
const CR = 13;

/**
 * @param {(fields: string[]) => void} onRecord
 * @returns {{ push(chunk: string): void, end(): void }}
 */
export function createCsvParser(onRecord) {
  let field = '';
  let record = [];
  let inQuotes = false;
  let quotePending = false; // saw `"` inside quotes: either `""` or the closing quote
  let started = false; // current record has content (to skip blank lines)
  let first = true;

  function endField() {
    record.push(field);
    field = '';
  }
  function endRecord() {
    endField();
    if (started || record.length > 1 || record[0] !== '') onRecord(record);
    record = [];
    started = false;
  }

  return {
    push(chunk) {
      let s = chunk;
      if (first) {
        first = false;
        if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
      }
      let start = 0; // start of the pending plain run inside `s`
      const n = s.length;
      for (let i = 0; i < n; i++) {
        const c = s.charCodeAt(i);
        if (quotePending) {
          quotePending = false;
          if (c === QUOTE) {
            field += '"';
            start = i + 1;
            continue;
          }
          inQuotes = false; // the previous quote closed the field
        }
        if (inQuotes) {
          if (c === QUOTE) {
            field += s.slice(start, i);
            quotePending = true;
            start = i + 1;
          }
          continue;
        }
        if (c === QUOTE) {
          field += s.slice(start, i);
          inQuotes = true;
          started = true;
          start = i + 1;
        } else if (c === COMMA) {
          field += s.slice(start, i);
          endField();
          started = true;
          start = i + 1;
        } else if (c === LF || c === CR) {
          field += s.slice(start, i);
          if (c === CR && s.charCodeAt(i + 1) === LF) i++;
          endRecord();
          start = i + 1;
        } else {
          started = true;
        }
      }
      // A CR at the very end of a chunk followed by LF in the next chunk
      // would yield one blank record, which endRecord() skips.
      if (start < n) field += s.slice(start, n);
    },
    end() {
      if (quotePending) {
        quotePending = false;
        inQuotes = false;
      }
      if (inQuotes) throw new Error('CSV ends inside a quoted field (truncated file?)');
      if (started || field !== '' || record.length > 0) endRecord();
    },
  };
}

/** Whole-string convenience (tests, small files). */
export function parseCsv(text) {
  const out = [];
  const p = createCsvParser((r) => out.push(r));
  p.push(text);
  p.end();
  return out;
}

/** Header-keyed objects from a parsed CSV string. */
export function csvObjects(text) {
  const [header, ...rows] = parseCsv(text);
  if (!header) return [];
  return rows.map((r) => toObject(header, r));
}

function toObject(header, r) {
  const o = {};
  for (let i = 0; i < header.length; i++) o[header[i].trim()] = r[i] ?? '';
  return o;
}

/**
 * Stream a CSV file, calling `onObject(row)` for each data row keyed by the
 * header. Resolves with the header and the row count.
 */
export async function readCsvFile(path, onObject, { signal } = {}) {
  let header = null;
  let rows = 0;
  const parser = createCsvParser((r) => {
    if (!header) {
      header = r.map((h) => h.trim());
      return;
    }
    rows++;
    onObject(toObject(header, r));
  });
  const stream = createReadStream(path, { encoding: 'utf8', highWaterMark: 1 << 20 });
  for await (const chunk of stream) {
    if (signal?.aborted) {
      stream.destroy();
      throw signal.reason;
    }
    parser.push(chunk);
  }
  parser.end();
  return { header: header ?? [], rows };
}
