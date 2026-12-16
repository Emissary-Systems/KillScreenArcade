import { startControls } from './controls.js';

const $ = (selector) => document.querySelector(selector);
const list = $('#game-list');
const search = $('#search');
const settings = $('#settings');
const form = $('#setup-form');
const viewport = $('#viewport');
const video = $('#preview-video');
const gameTitle = $('#game-title');
const gameDescription = $('#game-description');
const filters = [...document.querySelectorAll('[data-filter]')];
const sprites = ['robot', 'rocket', 'cabinet', 'star'];
const hints = {
  libretro: 'Downloads screenshots, flyers and logos where available. MAME provides the game names.',
  arcadedb: 'Look up marquees, gameplay images and game history by ROM name. Contact Arcade Database before enabling its service.',
  thegamesdb: 'Look up descriptions and artwork by title. Set TGDB_API_KEY in the server environment first.',
  offline: 'Use MAME’s catalog and artwork from your local folder.',
};
const state = {
  games: [], config: {}, demo: true, token: '', filter: 'all', query: '', index: 0, selected: '',
  scan: {}, sync: {}, launch: {}, pendingLaunch: false, busy: false, connection: '',
};
let visible = [];
let artRequest = 0;
let enrichTimer;
let enrichSent = new Set();
let enrichInFlight = false;
let statusOutstanding = false;
let noticeTimer;
let loaded = false;
let setupError = '';
let videoEnabled = readPreference('video-previews', true);
let videoId = '';
let videoAttempt;
let textLayoutFrame;

function updateGameTextFocus() {
  for (const element of [gameTitle, gameDescription]) {
    element.tabIndex = element.scrollHeight > element.clientHeight ? 0 : -1;
  }
}

const gameTextObserver = new ResizeObserver(updateGameTextFocus);
gameTextObserver.observe(gameTitle);
gameTextObserver.observe(gameDescription);

function readPreference(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

function storePreference(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Use the current session. */ }
}

function announce(message, timeout = 5000) {
  clearTimeout(noticeTimer);
  $('#notice').textContent = message;
  if (message && timeout) noticeTimer = setTimeout(() => announce(''), timeout);
}

async function api(path, body, signal) {
  const response = await fetch('/api/' + path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cabinet-Token': state.token },
    body: JSON.stringify(body),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
  return result;
}

function syncVideo(game = visible[state.index]) {
  const canPlay = game && !game.demo && videoEnabled && !settings.open &&
    !state.pendingLaunch && !state.launch.active && document.visibilityState === 'visible';
  const id = canPlay ? game.id : '';
  if (id === videoId) return;
  videoId = id;
  videoAttempt?.abort();
  video.hidden = true;
  video.onplaying = video.onerror = null;
  if (video.hasAttribute('src')) {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
  if (!id) return;

  const attempt = new AbortController();
  videoAttempt = attempt;
  const timer = setTimeout(async () => {
    try {
      const { available } = await api('preview', { id }, attempt.signal);
      if (!available || attempt.signal.aborted) return;
      video.onplaying = () => { if (!attempt.signal.aborted) video.hidden = false; };
      video.onerror = () => { if (!attempt.signal.aborted) video.hidden = true; };
      video.src = '/api/preview/' + id;
      video.muted = true;
      await video.play();
    } catch { /* Keep the game's still artwork visible if playback fails. */ }
  }, 650);
  attempt.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
}

function updateVideoButton() {
  const button = $('#video-previews');
  button.setAttribute('aria-pressed', videoEnabled);
  button.textContent = videoEnabled ? 'Video previews on' : 'Video previews off';
}

function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function rowFor(game, index) {
  const row = make('button', 'game-row');
  row.type = 'button';
  row.dataset.index = index;
  row.tabIndex = -1;
  const icon = make('span', `game-icon sprite sprite-${sprites[(game.index ?? index) % sprites.length]}`);
  icon.setAttribute('aria-hidden', 'true');
  const label = make('span', 'row-label');
  label.append(make('span', 'row-name', game.displayTitle || game.title), make('span', 'row-info', game.genre || game.maker || game.id));
  const cursor = make('span', 'row-cursor');
  cursor.setAttribute('aria-hidden', 'true');
  row.append(cursor, icon, label,
    make('span', 'game-year', game.year), make('span', 'row-end', game.favorite ? '★' : '›'));
  return row;
}

function renderList(preferred = state.selected, startingIndex = state.index) {
  const query = state.query.toLowerCase().trim();
  visible = state.games.filter((game) => {
    if (state.filter === 'favorites' && !game.favorite) return false;
    if (state.filter === 'vertical' && game.orientation !== 'vertical') return false;
    if (state.filter === 'recent' && !game.lastPlayed) return false;
    return !query || `${game.displayTitle || ''} ${game.title} ${game.id} ${game.maker} ${game.genre || ''}`.toLowerCase().includes(query);
  });
  if (state.filter === 'recent') visible.sort((a, b) => b.lastPlayed - a.lastPlayed);
  const rows = document.createDocumentFragment();
  visible.forEach((game, index) => rows.append(rowFor(game, index)));
  list.replaceChildren(rows);
  const empty = $('#empty');
  empty.hidden = visible.length > 0;
  empty.textContent = state.scan.active && !state.games.length ? 'Scanning the ROM folder…' :
    state.query ? 'No games match your search.' :
    state.filter === 'favorites' ? 'Mark a game with ☆ to add it to Favorites.' :
    state.filter === 'recent' ? 'Launched games will appear here.' :
    'No matching games. Check the ROM folder in Cabinet setup.';
  $('#count').textContent = `${visible.length} ${visible.length === 1 ? 'GAME' : 'GAMES'}`;
  filters.forEach((button) => button.setAttribute('aria-pressed', button.dataset.filter === state.filter));
  const match = visible.findIndex((game) => game.id === preferred);
  select(match < 0 ? Math.min(startingIndex, visible.length - 1) : match, true);
}

function select(index, force = false, focus = false) {
  const previous = list.querySelector('.selected');
  if (previous) {
    previous.classList.remove('selected');
    previous.removeAttribute('aria-current');
    previous.tabIndex = -1;
  }
  state.index = Math.max(0, index);
  const game = visible[state.index];
  const row = game && list.children[state.index];
  if (row) {
    row.tabIndex = 0;
    row.classList.add('selected');
    row.setAttribute('aria-current', 'true');
    if (focus) row.focus({ preventScroll: true });
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop - 1;
    if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight + 1;
    }
  }
  if (force || state.selected !== (game?.id ?? '')) {
    state.selected = game?.id ?? '';
    if (game) storePreference('selected', game.id);
    showGame(game);
    scheduleEnrich(game);
  }
}

function loadArt(element, urls, request) {
  if (request !== artRequest) return;
  const [url, ...rest] = urls;
  if (!url) {
    element.hidden = true;
    element.removeAttribute('src');
    return;
  }
  const image = new Image();
  image.onload = () => {
    if (request !== artRequest) return;
    element.src = url;
    element.hidden = false;
  };
  image.onerror = () => loadArt(element, rest, request);
  image.src = url;
}

function showGame(game, refreshArt = true) {
  const title = game?.displayTitle || game?.title || 'Choose a game';
  if (gameTitle.textContent !== title) {
    gameTitle.textContent = title;
    gameTitle.scrollTop = 0;
  }
  const facts = [game?.year, game?.maker, game?.players ? `${game.players}P` : ''].filter(Boolean);
  $('#game-meta').replaceChildren(...facts.map((fact) => make('span', '', fact)));
  const text = game?.description || (game?.demo ? '' : game?.orientation ? `${game.orientation === 'vertical' ? 'Vertical' : 'Horizontal'} arcade game${game.driver === 'preliminary' ? ' · preliminary MAME support' : ''}.` : '');
  const description = [text, game?.credit || game?.source].filter(Boolean).join('\n');
  if (gameDescription.textContent !== description) {
    gameDescription.textContent = description;
    gameDescription.scrollTop = 0;
  }
  cancelAnimationFrame(textLayoutFrame);
  textLayoutFrame = requestAnimationFrame(updateGameTextFocus);
  const favorite = $('#favorite');
  favorite.setAttribute('aria-pressed', Boolean(game?.favorite));
  favorite.textContent = game?.favorite ? '★' : '☆';
  favorite.disabled = !game;
  $('#play').disabled = !game || state.pendingLaunch || state.launch.active || (!state.demo && state.scan.active);
  $('#play-label').textContent = state.launch.active ? 'MAME running' : state.demo ? 'Connect ROM library' : 'Play game';
  syncVideo(game);
  if (!refreshArt) return;
  const request = ++artRequest;
  const snap = $('#preview-image');
  const marquee = $('#marquee-image');
  snap.hidden = marquee.hidden = true;
  snap.classList.toggle('cover', Boolean(game?.demo));
  if (game?.demo) {
    if (game.id === 'starfall') loadArt(snap, ['/assets/starfall.png'], request);
  } else if (game) {
    const base = `/api/art/${game.id}/`;
    const revision = `?v=${request}`;
    loadArt(snap, ['snap', 'title', 'flyer'].map((kind) => base + kind + revision), request);
    loadArt(marquee, [base + 'marquee' + revision], request);
  }
}

function scheduleEnrich(game) {
  clearTimeout(enrichTimer);
  if (!game || game.demo || state.config.provider === 'offline' || state.scan.active || state.sync.active || enrichSent.has(game.id)) return;
  enrichTimer = setTimeout(async () => {
    if (enrichInFlight) return scheduleEnrich(game);
    enrichInFlight = true;
    enrichSent.add(game.id);
    try {
      const data = await api('enrich', { id: game.id });
      if (state.games.includes(game)) {
        Object.assign(game, data);
        if (state.selected === game.id) showGame(game);
        const row = visible.indexOf(game);
        if (row >= 0 && game.genre) list.children[row].querySelector('.row-info').textContent = game.genre;
      }
    } catch { /* Cached and local art remains available. */ }
    finally { enrichInFlight = false; }
  }, 500);
}

function changeFilter(filter) {
  if (filter === state.filter) return;
  state.filter = filter;
  renderList(state.selected, 0);
}

async function toggleFavorite() {
  const game = visible[state.index];
  if (!game || game.favoriting) return;
  game.favoriting = true;
  try {
    game.favorite = (await api('favorite', { id: game.id })).favorite;
    if (state.filter === 'favorites') renderList();
    else {
      const row = visible.indexOf(game);
      if (row >= 0) list.children[row].querySelector('.row-end').textContent = game.favorite ? '★' : '›';
      if (state.selected === game.id) showGame(game, false);
    }
    announce(game.favorite ? 'Added to Favorites.' : 'Removed from Favorites.');
  } catch (error) { announce(error.message); }
  finally { game.favoriting = false; }
}

function updateSettings() {
  $('#provider-hint').textContent = hints[form.elements.provider.value] || '';
  const sync = state.sync;
  const message = sync.active ? `Syncing artwork · ${sync.done} / ${sync.total}` : state.scan.active ?
    state.scan.message : sync.message || state.scan.message;
  $('#setup-status').textContent = setupError || message || '';
  const busy = state.busy || state.scan.active || sync.active || state.launch.active;
  form.querySelector('[type=submit]').disabled = busy;
  $('#rescan').disabled = busy || state.demo;
  $('#sync').disabled = busy || state.demo || state.config.provider === 'offline';
}

async function refreshLibrary() {
  const result = await api('library');
  const previousDemo = state.demo;
  const wasLoaded = loaded;
  Object.assign(state, result);
  loaded = true;
  const message = $('#demo');
  message.textContent = state.demo ? 'DEMO LIBRARY' : state.scan.active ? 'SCANNING' : 'MAME LIBRARY';
  renderList(!wasLoaded ? readPreference('selected', '') : previousDemo === state.demo ? state.selected : '', previousDemo === state.demo ? state.index : 0);
  updateSettings();
}

async function pollStatus() {
  if (!loaded || statusOutstanding) return;
  statusOutstanding = true;
  try {
    const next = await api('status');
    const rescanned = state.scan.revision !== next.scan.revision;
    const synced = state.sync.active && !next.sync.active;
    const returned = state.launch.active && !next.launch.active;
    const launchChanged = state.launch.revision !== next.launch.revision;
    const activityChanged = state.scan.active !== next.scan.active;
    Object.assign(state, next);
    if (rescanned || synced || returned) {
      if (rescanned) enrichSent = new Set();
      await refreshLibrary();
    } else if (launchChanged || activityChanged) {
      showGame(visible[state.index], false);
    }
    if (returned) announce(next.launch.message || 'Game ended.', next.launch.message ? 12000 : 3000);
    else if (synced) announce(next.sync.message, 8000);
    else if (rescanned) announce(next.scan.message);
    updateSettings();
  } catch { /* The cabinet may be restarting. */ }
  finally { statusOutstanding = false; }
}

function openSettings() {
  if (settings.open) return;
  setupError = '';
  for (const key of ['mamePath', 'romPath', 'artPath', 'provider', 'rotation']) {
    form.elements[key].value = state.config[key] || (key === 'provider' ? 'libretro' : key === 'rotation' ? 'mame' : '');
  }
  updateSettings();
  settings.showModal();
  syncVideo();
}

async function play() {
  const game = visible[state.index];
  if (!game || state.pendingLaunch || state.launch.active) return;
  if (game.demo) return openSettings();
  if (state.scan.active) return;
  state.pendingLaunch = true;
  showGame(game, false);
  try {
    const result = await api('launch', { id: game.id });
    state.launch = result.launch;
    announce(`Playing ${game.displayTitle || game.title}…`, 0);
  } catch (error) { announce(error.message, 10000); }
  finally {
    state.pendingLaunch = false;
    showGame(visible[state.index], false);
  }
}

async function doSetup(action, body = {}) {
  if (state.busy) return;
  setupError = '';
  state.busy = true;
  updateSettings();
  $('#setup-status').textContent = action === 'sync' ? 'Starting artwork sync…' : 'Reading the MAME catalog…';
  try {
    Object.assign(state, await api(action, body));
    if (action !== 'sync') {
      enrichSent = new Set();
      await refreshLibrary();
      announce(state.scan.message);
      if (action === 'setup') settings.close();
    }
  } catch (error) { setupError = error.message; }
  finally {
    state.busy = false;
    updateSettings();
  }
}

const initialRotation = readPreference('display-rotation', '0');
function displayRotation(value) {
  const rotation = ['90', '-90'].includes(value) ? value : '0';
  viewport.classList.toggle('rotate-right', rotation === '90');
  viewport.classList.toggle('rotate-left', rotation === '-90');
  $('#display-rotation').value = rotation;
  storePreference('display-rotation', rotation);
}
function flip() {
  const flipped = viewport.classList.toggle('flipped');
  viewport.scrollTop = 0;
  storePreference('flipped', flipped);
  $('#flip').setAttribute('aria-pressed', flipped);
}
if (readPreference('flipped', false)) flip();
displayRotation(initialRotation);

function toggleSearch(open = !search.parentElement.classList.contains('open')) {
  search.parentElement.classList.toggle('open', open);
  if (open) search.focus();
  else {
    search.value = '';
    state.query = '';
    search.blur();
    renderList();
  }
}

const movement = { up: -1, down: 1, pageUp: -10, pageDown: 10 };
function act(action, fromPad = false) {
  if (state.launch.active || state.pendingLaunch) return;
  if ($('#calibration').open) return;
  if (settings.open) {
    if (action === 'back' || action === 'menu') settings.close();
    if (!fromPad) return;
    if (action === 'play' && document.activeElement instanceof HTMLButtonElement) document.activeElement.click();
    if (['left', 'right'].includes(action) && document.activeElement instanceof HTMLSelectElement) {
      const select = document.activeElement;
      select.selectedIndex = (select.selectedIndex + (action === 'left' ? -1 : 1) + select.options.length) % select.options.length;
      select.dispatchEvent(new Event('change'));
    }
    if (['up', 'down'].includes(action)) {
      const controls = [...settings.querySelectorAll('input, select, button')].filter((node) => !node.disabled);
      const index = controls.indexOf(document.activeElement);
      controls[(index + movement[action] + controls.length) % controls.length]?.focus();
    }
    return;
  }
  if (action in movement && visible.length) {
    const next = state.index + movement[action];
    select(next < 0 && action === 'up' ? visible.length - 1 : next >= visible.length && action === 'down' ? 0 :
      Math.max(0, Math.min(visible.length - 1, next)), false, list.contains(document.activeElement));
  }
  if (action === 'left' || action === 'right') {
    const next = filters.findIndex((button) => button.dataset.filter === state.filter) + (action === 'left' ? -1 : 1);
    changeFilter(filters[(next + filters.length) % filters.length].dataset.filter);
  }
  if (action === 'play') void play();
  if (action === 'favorite') void toggleFavorite();
  if (action === 'flip') flip();
  if (action === 'menu') openSettings();
  if (action === 'back') {
    if (search.parentElement.classList.contains('open')) toggleSearch(false);
    else changeFilter('all');
  }
}

document.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || settings.open || $('#calibration').open) return;
  if ([gameTitle, gameDescription].includes(event.target) &&
    event.target.tabIndex === 0 && ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', ' '].includes(event.key)) return;
  if (event.target === search) {
    if (event.key === 'Escape') toggleSearch(false);
    if (event.key === 'ArrowDown') list.querySelector('.selected')?.focus();
    return;
  }
  const action = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    PageUp: 'pageUp', PageDown: 'pageDown', Enter: 'play', ' ': 'play',
    f: 'favorite', r: 'flip', s: 'menu', Escape: 'back' }[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (event.key === '/') { event.preventDefault(); return toggleSearch(true); }
  if (!action) return;
  if (action === 'play' && event.target instanceof HTMLButtonElement && !list.contains(event.target)) return;
  event.preventDefault();
  if (!event.repeat || action in movement) act(action);
});

list.addEventListener('click', (event) => {
  const row = event.target.closest('.game-row');
  if (row) select(Number(row.dataset.index));
});
list.addEventListener('dblclick', (event) => {
  if (event.target.closest('.game-row')) void play();
});
filters.forEach((button) => button.addEventListener('click', () => changeFilter(button.dataset.filter)));
$('#play').addEventListener('click', play);
$('#favorite').addEventListener('click', toggleFavorite);
$('#flip').addEventListener('click', flip);
$('#setup').addEventListener('click', openSettings);
$('#fullscreen').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { announce('Use F11 to toggle fullscreen.'); }
});
$('#search-open').addEventListener('click', () => toggleSearch());
search.addEventListener('input', () => { state.query = search.value; renderList('', 0); });
$('#display-rotation').addEventListener('change', (event) => displayRotation(event.target.value));
form.addEventListener('input', () => {
  if (state.busy) return;
  setupError = '';
  updateSettings();
});
form.addEventListener('submit', (event) => {
  event.preventDefault();
  void doSetup('setup', Object.fromEntries(new FormData(form)));
});
$('#rescan').addEventListener('click', () => doSetup('scan'));
$('#sync').addEventListener('click', () => doSetup('sync'));
$('#video-previews').addEventListener('click', () => {
  videoEnabled = !videoEnabled;
  storePreference('video-previews', videoEnabled);
  updateVideoButton();
  syncVideo();
});
settings.addEventListener('close', () => syncVideo());
document.addEventListener('visibilitychange', () => syncVideo());
document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => {
  document.getElementById(button.dataset.close).close();
}));

startControls({ act, readPreference, storePreference, announce });
updateVideoButton();
refreshLibrary().catch((error) => announce(error.message, 0));
setInterval(pollStatus, 1100);
window.addEventListener('focus', pollStatus);
