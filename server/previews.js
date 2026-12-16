import { mkdir, open, rename, stat, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { shortName } from './mame.js';

const collection = 'mame-videos-snaps';
const videoTypes = { '.mp4': 'video/mp4', '.webm': 'video/webm' };
const maxClipBytes = 16 * 1024 * 1024;
const missingFor = 24 * 60 * 60 * 1000;

async function clipInfo(file) {
  const info = await stat(file).catch(() => null);
  if (!info?.isFile() || !info.size) return null;
  return { file, length: info.size, type: videoTypes[path.extname(file)] };
}

async function fetchClip(id) {
  // The collection exposes direct links to individual ZIP members.
  const folder = /^[a-z]/.test(id) ? id[0].toUpperCase() : '#';
  const zip = folder + '.zip';
  const member = `${folder}/${id}.mp4`;
  const suffix = `/${collection}/${encodeURIComponent(zip)}/${encodeURIComponent(member)}`;
  let url = new URL(`https://archive.org/download${suffix}`);
  const signal = AbortSignal.timeout(15000);
  for (let redirects = 0; redirects <= 4; redirects++) {
    const response = await fetch(url, { redirect: 'manual', signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location) break;
      url = new URL(location, url);
      const archiveHost = url.hostname === 'archive.org' || url.hostname.endsWith('.archive.org');
      const zipMember = url.pathname === '/view_archive.php' &&
        url.searchParams.get('archive')?.endsWith(`/items/${collection}/${zip}`) &&
        url.searchParams.get('file') === member;
      if (url.protocol !== 'https:' || !archiveHost || url.port || url.username || url.password ||
        (!zipMember && !url.pathname.endsWith(suffix))) break;
      continue;
    }
    if (response.status === 404 || response.status === 410) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'video/mp4' ||
      Number(response.headers.get('content-length')) > maxClipBytes) {
      await response.body?.cancel();
      throw new Error('Preview source did not return a playable clip.');
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > maxClipBytes) throw new Error('Preview clip exceeded the download limit.');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks, length);
    if (bytes.toString('ascii', 4, 8) !== 'ftyp') throw new Error('Preview source did not return an MP4 file.');
    return bytes;
  }
  throw new Error('Preview source redirected to an unexpected location.');
}

export function createPreviews(dataDir) {
  const cache = path.join(dataDir, 'videos');
  const pending = new Map();
  const missing = new Map();
  const names = (game) => [game.id, game.parent].filter((id) => id && shortName.test(id));

  async function find(game, config) {
    for (const id of names(game)) {
      if (config.artPath) {
        for (const folder of ['video', 'videos', 'snap', 'snaps']) {
          for (const ext of Object.keys(videoTypes)) {
            const local = await clipInfo(path.join(config.artPath, folder, id + ext));
            if (local) return local;
          }
        }
      }
      const saved = await clipInfo(path.join(cache, id + '.mp4'));
      if (saved) return saved;
    }
    return null;
  }

  function download(id) {
    if (Date.now() - (missing.get(id) ?? 0) < missingFor) return null;
    if (!pending.has(id)) {
      if (pending.size >= 3) return null;
      const job = (async () => {
        const bytes = await fetchClip(id);
        if (!bytes) {
          missing.set(id, Date.now());
          return null;
        }
        missing.delete(id);
        await mkdir(cache, { recursive: true });
        const file = path.join(cache, id + '.mp4');
        const temporary = `${file}.${process.pid}.part`;
        await writeFile(temporary, bytes);
        await rename(temporary, file);
        return file;
      })().finally(() => pending.delete(id));
      pending.set(id, job);
    }
    return pending.get(id);
  }

  return {
    find,
    async prepare(game, config) {
      if (await find(game, config)) return true;
      if (config.provider === 'offline') return false;
      for (const id of names(game)) {
        if (await download(id)) return true;
      }
      return false;
    },
  };
}

export async function serveClip(req, res, clip) {
  const { file, length, type } = clip;
  const handle = await open(file, 'r');
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
  let start = 0;
  let end = length - 1;
  try {
    if (req.headers.range) {
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (range?.[1]) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(end, Number(range[2]));
      } else if (range?.[2]) {
        start = Math.max(0, length - Number(range[2]));
      }
      if (!range || (!range[1] && !range[2]) || start > end) {
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${length}` });
        return res.end();
      }
      headers['Content-Range'] = `bytes ${start}-${end}/${length}`;
    }
    headers['Content-Length'] = end - start + 1;
    res.writeHead(req.headers.range ? 206 : 200, headers);
    if (req.method === 'HEAD') return res.end();
    await pipeline(handle.createReadStream({ start, end, autoClose: false }), res);
  } finally {
    await handle.close();
  }
}
