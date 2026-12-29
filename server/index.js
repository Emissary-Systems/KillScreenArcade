import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { isSea, getAsset, getAssetKeys } from 'node:sea';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { displayTitle, mameProcess, scanRoms, validatePaths } from './mame.js';
import { createMedia, imageTypes } from './media.js';
import { previewGames } from './preview.js';
import { createPreviews, serveClip } from './previews.js';

const packaged = isSea();
const assets = packaged ? new Set(getAssetKeys()) : null;
const root = packaged ? path.dirname(process.execPath) : path.dirname(fileURLToPath(new URL('../package.json', import.meta.url)));
const storage = packaged ? path.join(process.env.LOCALAPPDATA || homedir(), 'KillScreenArcade') : root;
const dataDir = path.resolve(process.env.ARCADE_DATA_DIR || path.join(storage, 'data'));
const configFile = path.resolve(process.env.ARCADE_CONFIG || path.join(storage, 'config.local.json'));
const port = Number(process.env.PORT || 17380);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Choose a PORT from 1024 to 65535.');
const token = randomBytes(24).toString('hex');
const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
const providers = ['libretro', 'arcadedb', 'thegamesdb', 'offline'];
const rotations = ['mame', 'clockwise', 'counterclockwise'];
const mime = {
  ...imageTypes,
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};
if (packaged) await mkdir(storage, { recursive: true });
await mkdir(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'arcade.sqlite'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 3000;
  CREATE TABLE IF NOT EXISTS roms (id TEXT PRIMARY KEY, title TEXT, json TEXT, present INTEGER DEFAULT 1);
  CREATE TABLE IF NOT EXISTS play (id TEXT PRIMARY KEY, favorite INTEGER DEFAULT 0, launches INTEGER DEFAULT 0, last_played INTEGER);
  CREATE TABLE IF NOT EXISTS metadata (id TEXT, provider TEXT, json TEXT, checked INTEGER, PRIMARY KEY(id, provider));
  CREATE TABLE IF NOT EXISTS artwork (id TEXT, provider TEXT, kind TEXT, type TEXT, bytes BLOB, PRIMARY KEY(id, provider, kind));
`);
const media = createMedia(db);
const previews = createPreviews(dataDir);
const list = db.prepare(`SELECT roms.json, play.favorite, play.last_played FROM roms LEFT JOIN play USING (id)
  WHERE present=1 ORDER BY title COLLATE NOCASE, id`);
const find = db.prepare('SELECT json FROM roms WHERE id=? AND present=1');
const storeGame = db.prepare('INSERT OR REPLACE INTO roms VALUES (?, ?, ?, 1)');
const favorite = db.prepare(`INSERT INTO play (id, favorite) VALUES (?, 1)
  ON CONFLICT(id) DO UPDATE SET favorite=1-favorite RETURNING favorite`);
const played = db.prepare(`INSERT INTO play (id, launches, last_played) VALUES (?, 1, ?)
  ON CONFLICT(id) DO UPDATE SET launches=launches+1, last_played=excluded.last_played`);
const previewFavorites = new Set();

function resolvePath(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value.trim().replace(/^"(.*)"$/, '$1');
  return cleaned ? path.resolve(root, cleaned) : '';
}

function normalizeConfig(input) {
  return {
    mamePath: resolvePath(input.mamePath),
    romPath: resolvePath(input.romPath),
    artPath: resolvePath(input.artPath),
    provider: providers.includes(input.provider) ? input.provider : 'libretro',
    rotation: rotations.includes(input.rotation) ? input.rotation : 'mame',
  };
}

let savedConfig = {};
let configError = '';
try {
  savedConfig = JSON.parse(await readFile(configFile, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') configError = 'Could not read config.local.json. Save the cabinet setup to repair it.';
}
let config = normalizeConfig(savedConfig ?? {});
const isDemo = () => !config.mamePath || !config.romPath;
let scanState = { active: false, message: configError, revision: 0 };
let syncState = { active: false, total: 0, done: 0, failed: 0, message: '' };
let launchState = { active: false, id: '', message: '', revision: 0 };
let launching = false;

function replaceLibrary(games) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('UPDATE roms SET present=0');
    for (const game of games) storeGame.run(game.id, game.title, JSON.stringify(game));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

async function scan(next = config, save = false) {
  scanState = { ...scanState, active: true, message: 'Reading the MAME catalog…' };
  try {
    await validatePaths(next);
    const { games, excluded, unknown } = await scanRoms(next);
    if (save) {
      const temporary = `${configFile}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(next, null, 2) + '\n');
      await rename(temporary, configFile);
    }
    replaceLibrary(games);
    config = next;
    scanState.message = `${games.length} games found${excluded ? ` · ${excluded} support sets skipped` : ''}${unknown ? ` · ${unknown} unrecognized entries` : ''}.`;
    return true;
  } catch (error) {
    scanState.message = error.message;
    return false;
  } finally {
    scanState.active = false;
    scanState.revision++;
  }
}

function games() {
  if (isDemo()) return previewGames.map((game) => ({ ...game, favorite: previewFavorites.has(game.id) }));
  return list.all().map(({ json, favorite: keep, last_played: lastPlayed }) => {
    const game = JSON.parse(json);
    return { ...game, ...media.metadata(game, config), displayTitle: displayTitle(game.title, game.maker), favorite: Boolean(keep), lastPlayed };
  });
}

function getGame(id) {
  if (typeof id !== 'string') return null;
  if (isDemo()) return previewGames.find((game) => game.id === id);
  const row = find.get(id);
  return row ? JSON.parse(row.json) : null;
}

async function syncLibrary() {
  const entries = list.all();
  syncState = { active: true, total: entries.length, done: 0, failed: 0, message: '' };
  for (const { json } of entries) {
    try {
      await media.enrich(JSON.parse(json), config);
    } catch (error) {
      syncState.failed++;
      syncState.message = error.status ? error.message : 'The metadata source could not be reached. Existing cached results remain available.';
      if ([401, 403, 429, 503].includes(error.status) || error.message.includes('TGDB_API_KEY') || syncState.failed >= 3) {
        syncState.message = `Sync paused. ${error.message.includes('TGDB_API_KEY') ? error.message : syncState.message}`;
        syncState.done++;
        break;
      }
    }
    syncState.done++;
  }
  syncState.active = false;
  if (!syncState.message) syncState.message = 'Artwork sync complete.';
}

async function launch(game) {
  if (launching || launchState.active) return 'A game is already running.';
  launching = true;
  try {
    const rotate = { clockwise: ['-ror'], counterclockwise: ['-rol'], mame: [] }[config.rotation];
    const child = mameProcess(config, [game.id, '-rompath', config.romPath, ...rotate], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr = (stderr + chunk).slice(-3000); });
    child.once('close', (code, signal) => {
      launchState = {
        active: false, id: game.id, revision: launchState.revision + 1,
        message: code === 0 || signal ? '' : stderr.trim().split('\n').filter(Boolean).slice(-5).join('\n') || `MAME exited with code ${code}.`,
      };
    });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    launchState = { active: true, id: game.id, message: '', revision: launchState.revision + 1 };
    played.run(game.id, Date.now());
    return '';
  } catch (error) {
    return `MAME could not start. ${error.message}`;
  } finally {
    launching = false;
  }
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; img-src 'self'; style-src 'self'; frame-ancestors 'none'; form-action 'self'" });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

async function input(req) {
  let body = '';
  for await (const chunk of req.setEncoding('utf8')) {
    body += chunk;
    if (body.length > 12_000) throw new Error('Request is too large.');
  }
  const value = JSON.parse(body || '{}');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object.');
  return value;
}

const status = () => ({ scan: scanState, sync: syncState, launch: launchState });

async function serve(req, res) {
  const error = (code, message) => send(res, code, { error: message });
  if (!hosts.has(req.headers.host)) return error(403, 'Use the cabinet address on localhost.');
  const origin = `http://${req.headers.host}`;
  const url = new URL(req.url, origin);
  if (url.origin !== origin) return error(403, 'Unexpected request origin.');
  if (req.method === 'POST') {
    if (req.headers['x-cabinet-token'] !== token || (req.headers.origin && req.headers.origin !== origin)) {
      return error(403, 'Open the launcher directly on this computer.');
    }
    const busy = scanState.active || syncState.active;
    const body = await input(req);
    if (url.pathname === '/api/setup' || url.pathname === '/api/scan') {
      if (busy || launching || launchState.active) return error(409, 'Wait for the current cabinet activity to finish.');
      const setup = url.pathname === '/api/setup';
      if (!setup && isDemo()) return error(400, 'Set your MAME and ROM paths first.');
      const next = setup ? normalizeConfig(body) : config;
      const ok = await scan(next, setup);
      return ok ? send(res, 200, status()) : error(400, scanState.message);
    }
    if (url.pathname === '/api/sync') {
      if (busy) return error(409, 'The library is already busy.');
      if (isDemo() || config.provider === 'offline') return error(400, 'Set up a ROM library and choose an online artwork source first.');
      if (config.provider === 'thegamesdb' && !process.env.TGDB_API_KEY) return error(400, 'Set TGDB_API_KEY on the server to use TheGamesDB.');
      void syncLibrary();
      return send(res, 202, status());
    }
    const game = getGame(body.id);
    if (!game) return error(404, 'This game is no longer in the library.');
    if (url.pathname === '/api/favorite') {
      if (!game.demo) return send(res, 200, { favorite: Boolean(favorite.get(game.id).favorite) });
      if (!previewFavorites.delete(game.id)) previewFavorites.add(game.id);
      return send(res, 200, { favorite: previewFavorites.has(game.id) });
    }
    if (url.pathname === '/api/launch') {
      if (game.demo) return error(400, 'Connect your ROM folder in Cabinet setup to play your games.');
      if (scanState.active) return error(409, 'Wait for the ROM scan to finish.');
      const problem = await launch(game);
      return problem ? error(409, problem) : send(res, 200, status());
    }
    if (url.pathname === '/api/enrich') {
      if (game.demo || scanState.active || syncState.active) return send(res, 200, {});
      try { await media.enrich(game, config); } catch { /* Cached results can still be shown. */ }
      return send(res, 200, media.metadata(game, config));
    }
    if (url.pathname === '/api/preview') {
      if (game.demo || launching || launchState.active) return send(res, 200, { available: false });
      const available = await previews.prepare(game, config).catch(() => false);
      return send(res, 200, { available });
    }
    return error(404, 'Unknown action.');
  }
  const video = url.pathname.match(/^\/api\/preview\/([a-z0-9_]{1,40})$/);
  if (video && ['GET', 'HEAD'].includes(req.method)) {
    const game = getGame(video[1]);
    const clip = game && !game.demo ? await previews.find(game, config) : null;
    return clip ? serveClip(req, res, clip) : error(404, 'Video preview unavailable.');
  }
  if (req.method !== 'GET') return error(405, 'Method not allowed.');
  if (url.pathname === '/api/status') return send(res, 200, status());
  if (url.pathname === '/api/library') return send(res, 200, { token, config, demo: isDemo(), games: games(), ...status() });
  const art = url.pathname.match(/^\/api\/art\/([a-z0-9_]{1,40})\/(snap|marquee|flyer|title)$/);
  if (art) {
    const game = getGame(art[1]);
    const result = game && !game.demo ? await media.artwork(game, config, art[2]) : null;
    return result ? send(res, 200, result.bytes, result.type) : error(404, 'Artwork unavailable.');
  }
  const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  if (!/^(?:assets\/)?[a-zA-Z0-9_.-]+$/.test(file) || !mime[path.extname(file)]) return error(404, 'File not found.');
  const bytes = packaged
    ? (assets.has(file) ? Buffer.from(getAsset(file)) : null)
    : await readFile(path.join(root, 'public', file)).catch(() => null);
  return bytes ? send(res, 200, bytes, mime[path.extname(file)]) : error(404, 'File not found.');
}

const server = createServer((req, res) => {
  serve(req, res).catch((error) => {
    if (res.headersSent) return res.destroy();
    send(res, 400, { error: error.message });
  });
});
server.requestTimeout = 210_000;
server.listen(port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${port}`;
  console.log(`Kill Screen Arcade is open at ${url}`);
  if (packaged) console.log('Keep this window open while playing. Press Ctrl+C to stop.\nLicenses: ' + url + '/licenses.txt');
  if (process.platform === 'win32' && (packaged || process.argv.includes('--open')) && !process.argv.includes('--no-open')) {
    const browser = spawn(path.join(process.env.SystemRoot, 'explorer.exe'), [url], { detached: true, stdio: 'ignore' });
    browser.once('error', () => console.log(`Open ${url} in your browser.`));
    browser.unref();
  }
  if (!isDemo()) void scan();
});
