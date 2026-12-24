// How the app reads ONE published data file (SPEC D1-D3), shared by the
// station files, histories, meta.json, zone index and chargers.
// No import and no import.meta.env: the callers build the URLs.

/** What a read says. `absent` = the file does not exist; `cached` = last good copy, if any. */
export type DataRead<T> =
  | { status: 'ok'; data: T }
  | { status: 'absent' }
  | { status: 'error'; cached: T | null };

/** The data to show, whatever its age; null when there is none. */
export function dataOf<T>(r: DataRead<T>): T | null {
  return r.status === 'ok' ? r.data : r.status === 'error' ? r.cached : null;
}

/** Shape check of a body: a proxy or a maintenance page can answer valid JSON that is not our file. */
export type Shape = (body: unknown) => boolean;
export const isList: Shape = Array.isArray;
export const isRecord: Shape = (body) => typeof body === 'object' && body !== null && !Array.isArray(body);

type Found<T> = { found: true; data: T } | { found: false };

/**
 * Status first: an error page can carry any content type. Only a 404 — or the
 * HTML fallback page of a static host — means « this file does not exist ».
 * Everything else throws: a failure must never read « no station ».
 */
async function interpret<T>(res: Response, isValid: Shape): Promise<Found<T>> {
  if (res.status === 404) return { found: false };
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${res.url}`);
  const type = res.headers.get('content-type') ?? '';
  if (type.includes('text/html')) return { found: false };
  if (!type.includes('json')) throw new Error(`unexpected content type « ${type} » for ${res.url}`);
  const body: unknown = await res.json();
  if (!isValid(body)) throw new Error(`unexpected content for ${res.url}`);
  return { found: true, data: body as T };
}

/** Reads a data file from the network; throws on any failure. */
async function readDataFile<T>(url: string, isValid: Shape, init?: RequestInit): Promise<Found<T>> {
  return interpret<T>(await fetch(url, init), isValid);
}

/**
 * Copy left by the service worker, checked like a network answer. Its
 * NetworkFirst strategy only serves it when the network is down: an HTTP 503
 * goes through as is, so after a restart the page has to ask for the copy.
 * null = none, or no usable Cache API (http, private browsing).
 */
async function readBrowserCopy<T>(url: string, isValid: Shape): Promise<T | null> {
  try {
    const res = await caches.match(url, { ignoreVary: true });
    const copy = res ? await interpret<T>(res, isValid) : null;
    return copy?.found ? copy.data : null;
  } catch {
    return null;
  }
}

interface StoreOptions {
  url: (key: string) => string;
  isValid: Shape;
  init?: RequestInit;
  /** The file always exists: a 404 is then a failure too. */
  alwaysExists?: boolean;
}

export interface DataStore<T> {
  read: (key: string) => Promise<DataRead<T>>;
  /** Marks everything stale: the next reads go back to the network, copies are kept. */
  invalidate: () => void;
  /** Files in memory, whatever their age. */
  loaded: () => [string, T][];
}

interface Entry<T> {
  gen: number;
  /** null = the file is known not to exist. */
  data: T | null;
}

/** Generation of a copy taken from the browser: never current, so always read again. */
const BROWSER_COPY = -1;

/**
 * In-memory copies of a family of files. Entries carry a generation:
 * invalidating bumps it instead of clearing, so when the next read fails the
 * last good copy is still there. A failure is never kept: the next read asks
 * the network again.
 */
export function createDataStore<T>({ url, isValid, init, alwaysExists = false }: StoreOptions): DataStore<T> {
  let gen = 0;
  const entries = new Map<string, Entry<T>>();
  const inFlight = new Map<string, { gen: number; read: Promise<DataRead<T>> }>();

  /** Two reads of one file may overlap across a refresh: the older one never wins. */
  const keep = (key: string, entry: Entry<T>) => {
    const current = entries.get(key);
    if (!current || current.gen <= entry.gen) entries.set(key, entry);
  };

  const readNow = async (key: string, startedAt: number): Promise<DataRead<T>> => {
    try {
      const file = await readDataFile<T>(url(key), isValid, init);
      if (!file.found && alwaysExists) throw new Error(`${url(key)} is missing`);
      keep(key, { gen: startedAt, data: file.found ? file.data : null });
      return file.found ? { status: 'ok', data: file.data } : { status: 'absent' };
    } catch {
      if (!entries.has(key)) {
        const copy = await readBrowserCopy<T>(url(key), isValid);
        if (copy !== null) keep(key, { gen: BROWSER_COPY, data: copy });
      }
      return { status: 'error', cached: entries.get(key)?.data ?? null };
    }
  };

  return {
    async read(key) {
      const entry = entries.get(key);
      if (entry?.gen === gen) return entry.data === null ? { status: 'absent' } : { status: 'ok', data: entry.data };
      const pending = inFlight.get(key);
      if (pending?.gen === gen) return pending.read;
      const read = readNow(key, gen);
      inFlight.set(key, { gen, read });
      const result = await read;
      if (inFlight.get(key)?.read === read) inFlight.delete(key);
      return result;
    },
    invalidate() {
      gen += 1;
    },
    loaded() {
      const files: [string, T][] = [];
      for (const [key, { data }] of entries) if (data !== null) files.push([key, data]);
      return files;
    },
  };
}
