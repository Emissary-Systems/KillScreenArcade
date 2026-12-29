import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

if (process.platform !== 'win32' || process.arch !== 'x64' || !process.version.startsWith('v26.')) {
  throw new Error('Build on Windows with Node.js 26 x64.');
}
await mkdir('dist', { recursive: true });
const main = 'dist/server.mjs';
const output = 'dist/KillScreenArcade.exe';
await build({ entryPoints: ['server/index.js'], outfile: main, bundle: true, platform: 'node', format: 'esm', target: 'node26' });

// Only ship the named UI files. Never include a cabinet's configuration, cache or ROMs.
const files = ['index.html', 'app.js', 'controls.js', 'style.css', 'assets/arcade-parade.png',
  'assets/arcade-sprites.png', 'assets/kill-screen-logo.png', 'assets/starfall.png',
  'assets/PressStart2P-Regular.ttf', 'assets/PressStart2P-OFL.txt'];
const assets = Object.fromEntries(files.map(file => [file, 'public/' + file]));
const response = await fetch('https://raw.githubusercontent.com/nodejs/node/' + process.version + '/LICENSE');
if (!response.ok) throw new Error('Cannot retrieve Node.js license: ' + response.status);
const notices = [await readFile('LICENSE', 'utf8'), await readFile(assets['assets/PressStart2P-OFL.txt'], 'utf8'), await response.text()];
assets['licenses.txt'] = 'dist/licenses.txt';
await writeFile(assets['licenses.txt'], notices.join('\n\n'));
await writeFile('dist/sea.json', JSON.stringify({
  main, mainFormat: 'module', output, assets, disableExperimentalSEAWarning: true, execArgvExtension: 'none'
}));
execFileSync(process.execPath, ['--build-sea=dist/sea.json'], { stdio: 'inherit' });
const sha = createHash('sha256').update(await readFile(output)).digest('hex');
await writeFile(output + '.sha256', sha + '  KillScreenArcade.exe\n');
console.log(output, sha);
