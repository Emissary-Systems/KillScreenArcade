import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { shortName } from './mame.js';

const maxImage = 5 * 1024 * 1024;
const week = 7 * 24 * 60 * 60 * 1000;
export const imageTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const formats = Object.entries(imageTypes);
const kinds = { snap: ['snap', 'snaps'], marquee: ['marquee', 'marquees'], flyer: ['flyer', 'flyers'], title: ['title', 'titles'] };
const libretro = 'https://raw.githubusercontent.com/libretro-thumbnails/MAME/master';
const stripVersion = (title) => title.replace(/(?:\s*\([^)]*\))+$/, '').trim();
const normalize = (title) => stripVersion(title).toLowerCase().replace(/[^a-z0-9]/g, '');
const plain = (value) => typeof value === 'string' ? value.replace(/<br\s*\/?\s*>/gi, ' ').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() : '';

async function request(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'error' });
  if (response.ok) return response;
  await response.body?.cancel();
  if (response.status === 404 || response.status === 410) return null;
  const error = new Error(`Metadata provider returned HTTP ${response.status}.`);
  error.status = response.status;
  throw error;
}

async function arcadeDatabase(game) {
  const params = new URLSearchParams({ ajax: 'query_mame', game_name: game.id, lang: 'en' });
  const response = await request(`https://adb.arcadeitalia.net/service_scraper.php?${params}`);
  const rows = (await response?.json())?.result;
  const row = Array.isArray(rows) ? rows.find((entry) => entry.game_name === game.id) : null;
  if (!row) return {};
  return {
    description: plain(String(row.history ?? '').split(/\s+-\s+(?:TECHNICAL|TRIVIA|UPDATES|TIPS AND TRICKS)\s+-/i)[0]).slice(0, 1200),
    credit: plain(row.history_copyright_short),
    genre: plain(row.genre),
    source: 'Arcade Database',
    images: { snap: row.url_image_ingame, marquee: row.url_image_marquee, flyer: row.url_image_flyer, title: row.url_image_title },
  };
}

async function gamesDatabase(game, apiKey) {
  if (!apiKey) throw new Error('Set TGDB_API_KEY on the server to use TheGamesDB.');
  const title = stripVersion(game.parentTitle || game.title);
  const params = new URLSearchParams({ apikey: apiKey, name: title, 'filter[platform]': '23', fields: 'overview,players' });
  const response = await request(`https://api.thegamesdb.net/v1/Games/ByGameName?${params}`);
  const data = await response?.json();
  const candidates = (data?.data?.games ?? []).filter((row) => Number(row.platform) === 23 && normalize(row.game_title ?? '') === normalize(title));
  const match = candidates.find((row) => row.release_date?.startsWith(game.year) && game.year) ?? candidates[0];
  if (!match) return {};
  const media = await request(`https://api.thegamesdb.net/v1/Games/Images?${new URLSearchParams({ apikey: apiKey, 'games_id': String(match.id) })}`);
  const images = (await media?.json())?.data;
  const base = images?.base_url?.medium ?? images?.base_url?.original;
  const items = images?.images?.[match.id] ?? [];
  const art = (types) => {
    const found = items.find((item) => types.includes(item.type) && item.side !== 'back');
    return base && found?.filename ? new URL(found.filename, base).href : '';
  };
  return {
    description: plain(match.overview).slice(0, 1200),
    source: 'TheGamesDB',
    images: { snap: art(['screenshot']), marquee: art(['banner', 'clearlogo']), flyer: art(['boxart']), title: art(['titlescreen']) },
  };
}

function allowedImage(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const url = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
    if (!['adb.arcadeitalia.net', 'cdn.thegamesdb.net', 'thegamesdb.net', 'raw.githubusercontent.com'].includes(url.hostname)) return null;
    if (!['https:', 'http:'].includes(url.protocol) || url.port || url.username || url.password) return null;
    url.protocol = 'https:';
    return url;
  } catch { return null; }
}

async function getImage(url) {
  const response = await request(url);
  if (!response) return null;
  const type = response.headers.get('content-type')?.split(';')[0];
  if (!formats.some(([, mime]) => mime === type) || Number(response.headers.get('content-length')) > maxImage) {
    await response.body?.cancel();
    return null;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxImage) return null;
    chunks.push(chunk);
  }
  return size ? { type, bytes: Buffer.concat(chunks, size) } : null;
}

async function localImage(directory, game, kind) {
  if (!directory) return null;
  for (const name of [game.id, game.parent].filter((id) => shortName.test(id))) {
    for (const folder of kinds[kind]) {
      for (const [ext, type] of formats) {
        const bytes = await readFile(path.join(directory, folder, name + ext)).catch(() => null);
        if (bytes?.length) return { type, bytes };
      }
    }
  }
  return null;
}

export function createMedia(db) {
  const meta = db.prepare('SELECT json, checked FROM metadata WHERE id=? AND provider=?');
  const saveMeta = db.prepare('INSERT OR REPLACE INTO metadata VALUES (?, ?, ?, ?)');
  const image = db.prepare('SELECT type, bytes FROM artwork WHERE id=? AND provider=? AND kind=?');
  const saveImage = db.prepare('INSERT OR REPLACE INTO artwork VALUES (?, ?, ?, ?, ?)');
  const pending = new Map();
  let queue = Promise.resolve();

  async function lookup(game, config) {
    const provider = config.provider;
    if (provider === 'offline') return;
    const saved = meta.get(game.id, provider);
    if (saved && Date.now() - saved.checked < week) return;
    let data = saved ? JSON.parse(saved.json) : {};
    let failure;
    try {
      if (!saved || !data.source) {
        if (provider === 'arcadedb') data = await arcadeDatabase(game);
        if (provider === 'thegamesdb') data = await gamesDatabase(game, process.env.TGDB_API_KEY);
      }
    } catch (error) {
      failure = error;
    }
    const title = (game.parentTitle || game.title).replace(/[&*\/:`<>?\\|"]/g, '_');
    const lookupKinds = {
      snap: 'Named_Snaps', marquee: 'Named_Logos', flyer: 'Named_Boxarts',
    };
    for (const [kind, folder] of Object.entries(lookupKinds)) {
      if (await localImage(config.artPath, game, kind) || image.get(game.id, provider, kind)) continue;
      const primary = allowedImage(data.images?.[kind]);
      const names = [...new Set([title, stripVersion(title)])];
      const fallback = names.map((name) => allowedImage(`${libretro}/${folder}/${encodeURIComponent(name)}.png`));
      for (const url of [primary, ...fallback].filter(Boolean)) {
        try {
          const art = await getImage(url);
          if (!art) continue;
          saveImage.run(game.id, provider, kind, art.type, art.bytes);
          break;
        } catch (error) {
          failure ??= error;
        }
      }
    }
    if (failure) {
      if (data.source) saveMeta.run(game.id, provider, JSON.stringify(data), 0);
      throw failure;
    }
    saveMeta.run(game.id, provider, JSON.stringify(data), Date.now());
  }

  return {
    metadata(game, config) {
      const row = meta.get(game.id, config.provider);
      const { description, credit, genre, source } = row ? JSON.parse(row.json) : {};
      return { description, credit, genre, source };
    },
    async artwork(game, config, kind) {
      return await localImage(config.artPath, game, kind) ?? image.get(game.id, config.provider, kind);
    },
    enrich(game, config) {
      const key = `${config.provider}:${game.id}`;
      if (!pending.has(key)) {
        const job = queue.then(() => lookup(game, config));
        pending.set(key, job);
        queue = job.catch(() => {}).then(async () => {
          pending.delete(key);
          await delay(200);
        });
      }
      return pending.get(key);
    },
  };
}
