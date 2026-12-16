import { spawn } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

export const shortName = /^[a-z0-9_]{1,40}$/;
const timeLimit = 180_000;
const trailingQualifier = /\s+(?:\(([^()]*(?:\([^()]*\)[^()]*)*)\)|\[([^\[\]]*)\])$/;
const regionQualifier = /^(?:world|international|export|overseas|us(?:a)?|u\.s\.a?\.?|north america|europe|euro|japan(?:ese)?|korea(?:n)?|asia|china|chinese|hong kong|taiwan|singapore|oceania|australia|canada|brazil|latin america|mexico|uk|united kingdom|germany|german|france|french|italy|italian|spain|spanish|english|portuguese|ntsc|pal)(?=$|[,;/+&]|\s+\(?(?:\d|and\b|set\b|rev\b|revision\b|ver\b|version\b|v\d|prototype\b|bootleg\b|newer\b|older\b))/i;
const buildQualifiers = [
  /^(?:set\s+#?(?:\d+|[a-z])\b|(?:rev(?:ision)?|ver(?:sion)?)\.?\s*(?:-?\d|[a-z]\b|[a-z]\d)|v\d)/i,
  /^(?:\d+(?:\.\d+)+[a-z]?(?:$|\s)|\d{6,8}(?:$|\s)|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b)/i,
  /^(?:fd10(?:89|94)\s+317-|ng[mh](?:\/ng[mh])?[- ]\d|\d+\s+players?(?:$|\s))/i,
  /^(?:prototype|bootleg|hack|location test|unreleased)\b/i,
];

export function displayTitle(title, manufacturer = '') {
  let display = title.trim();
  const maker = manufacturer.toLowerCase();
  let suffix;
  while ((suffix = trailingQualifier.exec(display))) {
    const label = (suffix[1] ?? suffix[2]).trim();
    const name = label.toLowerCase();
    const licensedRelease = name && (maker === name || maker.includes(`(${name} license)`) || /\blicen[cs]e$/.test(name));
    const hasBuild = label.split(',').some((part) => buildQualifiers.some((rule) => rule.test(part.trim())));
    if (!regionQualifier.test(label) && !hasBuild && !licensedRelease) break;
    display = display.slice(0, suffix.index).trimEnd();
  }
  return display || title;
}

export function mameProcess(config, args, options = {}) {
  return spawn(config.mamePath, args, {
    cwd: path.dirname(config.mamePath),
    windowsHide: true,
    ...options,
  });
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(value = '') {
  return value.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (match, key) => {
    if (key.startsWith('#')) {
      const number = key.startsWith('#x') ? parseInt(key.slice(2), 16) : Number(key.slice(1));
      if (number <= 0x10ffff) return String.fromCodePoint(number);
    }
    return entities[key] ?? match;
  });
}

function attributes(tag = '') {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, key, value]) => [key, decode(value)]));
}

function machine(xml) {
  const header = attributes(xml.match(/^<(?:machine|game)\b[^>]*>/)?.[0]);
  if (!shortName.test(header.name ?? '')) return null;
  const value = (key) => decode(xml.match(new RegExp(`<${key}>([^<]*)</${key}>`))?.[1]);
  const rotation = attributes(xml.match(/<display\b[^>]*>/)?.[0]).rotate;
  return {
    id: header.name,
    title: value('description') || header.name,
    year: value('year'),
    maker: value('manufacturer'),
    parent: header.cloneof ?? '',
    players: Number(attributes(xml.match(/<input\b[^>]*>/)?.[0]).players) || 0,
    orientation: rotation == null ? '' : ['90', '270'].includes(rotation) ? 'vertical' : 'horizontal',
    driver: attributes(xml.match(/<driver\b[^>]*>/)?.[0]).status ?? '',
    playable: header.isbios !== 'yes' && header.isdevice !== 'yes' && header.runnable !== 'no' && !/<softwarelist\b/.test(xml),
  };
}

async function readMachines(config) {
  const child = mameProcess(config, ['-listxml'], { stdio: ['ignore', 'pipe', 'pipe'], timeout: timeLimit });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
  const result = new Promise((resolve) => {
    child.once('error', resolve);
    child.once('close', (code) => resolve(code === 0 ? null : new Error(stderr.trim() || 'MAME could not finish reading its catalog.')));
  });
  const machines = new Map();
  let buffer = '';
  for await (const chunk of child.stdout.setEncoding('utf8')) {
    buffer += chunk;
    let start = buffer.search(/<(?:machine|game) /);
    while (start >= 0) {
      const close = buffer.startsWith('<game ', start) ? '</game>' : '</machine>';
      const end = buffer.indexOf(close, start);
      if (end < 0) break;
      const entry = machine(buffer.slice(start, end));
      if (entry) machines.set(entry.id, entry);
      buffer = buffer.slice(end + close.length);
      start = buffer.search(/<(?:machine|game) /);
    }
    buffer = start < 0 ? buffer.slice(-16) : buffer.slice(start);
    if (buffer.length > 16_000_000) {
      child.kill();
      throw new Error('MAME returned an oversized catalog record.');
    }
  }
  const error = await result;
  if (error) throw error;
  if (!machines.size) throw new Error('MAME returned an empty catalog. Check the executable path.');
  return machines;
}

export async function scanRoms(config) {
  const names = new Set();
  for (const entry of await readdir(config.romPath, { withFileTypes: true })) {
    const archive = entry.name.match(/^(.+)\.(?:zip|7z)$/i);
    const name = (entry.isDirectory() ? entry.name : archive?.[1] ?? '').toLowerCase();
    if (shortName.test(name) && (entry.isDirectory() || entry.isFile())) names.add(name);
  }
  if (!names.size) return { games: [], unknown: 0, excluded: 0 };
  const catalog = await readMachines(config);
  const games = [];
  let unknown = 0;
  let excluded = 0;
  for (const name of names) {
    const game = catalog.get(name);
    if (!game) { unknown++; continue; }
    if (!game.playable) { excluded++; continue; }
    games.push({ ...game, parentTitle: catalog.get(game.parent)?.title ?? '' });
  }
  return { games, unknown, excluded };
}

export async function validatePaths(config) {
  if (!config.mamePath || !config.romPath) throw new Error('Enter both the MAME executable and ROM folder.');
  if (process.platform === 'win32' && path.extname(config.mamePath).toLowerCase() !== '.exe') {
    throw new Error('Choose the MAME .exe file.');
  }
  if (!(await stat(config.mamePath).catch(() => null))?.isFile()) throw new Error('The MAME executable could not be found.');
  if (!(await stat(config.romPath).catch(() => null))?.isDirectory()) throw new Error('The ROM folder could not be found.');
  if (config.artPath && !(await stat(config.artPath).catch(() => null))?.isDirectory()) {
    throw new Error('The artwork folder could not be found.');
  }
}
