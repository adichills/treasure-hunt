// Builds deploy/docklets/out: static screens for /hunt/ and the worker for /hunt-api/.
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const out = new URL('deploy/docklets/out/', root);
const write = (path, text) => {
  const file = new URL(path, out);
  mkdirSync(new URL('.', file), { recursive: true });
  writeFileSync(file, text);
};
// Fails the build if the source no longer contains what the rewrite expects.
const swap = (text, from, to) => {
  if (!text.includes(from)) throw new Error(`Build rewrite not found: ${from}`);
  return text.replaceAll(from, to);
};

// The live organizer key stays on this machine; only its hash is uploaded.
const keyFile = new URL('data/admin-key-live', root);
if (!existsSync(keyFile)) {
  mkdirSync(new URL('data/', root), { recursive: true });
  writeFileSync(keyFile, randomBytes(24).toString('base64url'), { mode: 0o600 });
}
const adminKeyHash = createHash('sha256').update(readFileSync(keyFile, 'utf8').trim()).digest('hex');

rmSync(out, { recursive: true, force: true });

// Leaflet comes from a CDN, pinned to the exact bytes of the installed version.
const cdn = (name, path) => {
  const { version } = JSON.parse(read(`node_modules/${name}/package.json`));
  const hash = createHash('sha256').update(read(`node_modules/${name}/${path}`)).digest('base64');
  return `"https://unpkg.com/${name}@${version}/${path}" integrity="sha256-${hash}" crossorigin=""`;
};
// Local vendor paths and the pinned CDN file that replaces each one.
const VENDOR = [
  ['"/vendor/leaflet/leaflet.css"', 'leaflet', 'dist/leaflet.css'],
  ['"/vendor/leaflet/leaflet.js"', 'leaflet', 'dist/leaflet.js'],
  ['"/vendor/maplibre/maplibre-gl.css"', 'maplibre-gl', 'dist/maplibre-gl.css'],
  ['"/vendor/maplibre/maplibre-gl.js"', 'maplibre-gl', 'dist/maplibre-gl.js'],
  ['"/vendor/maplibre-leaflet/leaflet-maplibre-gl.js"', '@maplibre/maplibre-gl-leaflet', 'leaflet-maplibre-gl.js'],
];
const page = (name) => {
  let html = read(`public/${name}`);
  for (const [local, pkg, path] of VENDOR) if (html.includes(local)) html = swap(html, local, cdn(pkg, path));
  if (html.includes('"/vendor/')) throw new Error(`${name}: a vendor file has no CDN replacement.`);
  return html.replaceAll('href="/', 'href="').replaceAll('src="/', 'src="');
};
write('hunt/index.html', page('index.html'));
write('hunt/admin.html', page('admin.html'));
write('hunt/ui.js', swap(read('public/ui.js'), 'fetch(`/api/${path}`', 'fetch(`../hunt-api/${path}`'));
write('hunt/play.js', swap(read('public/play.js'), "href: '/admin'", "href: 'admin.html'"));
let admin = swap(read('public/admin.js'), "href: '/' }", "href: './' }");
admin = swap(admin, 'Set ADMIN_KEY, or read the generated key in data/admin-key.', 'Enter the organizer key for this site.');
write('hunt/admin.js', admin);
for (const file of ['map.js', 'location.js', 'styles.css']) write(`hunt/${file}`, read(`public/${file}`));
for (const file of ['geo.js', 'answers.js', 'codes.js', 'coords.js', 'templates.js', 'mapstyle.js']) {
  cpSync(new URL(`public/shared/${file}`, root), new URL(`hunt/shared/${file}`, out));
}

const flatten = (text) => text.replaceAll("'../public/shared/", "'./");
for (const file of ['worker-handler.js', 'routes.js', 'progression.js', 'huntSchema.js', 'sample.js']) {
  write(`hunt-api/${file}`, flatten(read(`src/${file}`)));
}
for (const file of ['geo.js', 'answers.js', 'codes.js']) write(`hunt-api/${file}`, read(`public/shared/${file}`));
write('hunt-api/worker.js', `import { createWorker } from './worker-handler.js';\n\nexport default createWorker({ adminKeyHash: '${adminKeyHash}' });\n`);
write('hunt-api/app.json', '{ "runtime": "worker", "entry": "worker.js" }\n');
console.log('Built deploy/docklets/out');
