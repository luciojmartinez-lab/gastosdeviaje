import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [html, app, help, sw, version, pkg, ticketOcr, ticketWorker] = await Promise.all([
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../app.bundle.js', import.meta.url), 'utf8'),
  readFile(new URL('../ayuda.html', import.meta.url), 'utf8'),
  readFile(new URL('../sw.js', import.meta.url), 'utf8'),
  readFile(new URL('../version.txt', import.meta.url), 'utf8'),
  readFile(new URL('../package.json', import.meta.url), 'utf8'),
  readFile(new URL('../ticket-ocr.js', import.meta.url), 'utf8'),
  readFile(new URL('../ticket-image-worker.js', import.meta.url), 'utf8')
]);

test('la versiÃ³n 800v101 estÃ¡ alineada en app, cache y paquete', () => {
  assert.equal(version.trim(), '800v101');
  assert.match(pkg, /"version": "800\.101\.0"/);
  assert.match(html, /styles\.css\?v=800v101/);
  assert.match(html, /app\.bundle\.js\?v=800v101/);
  assert.match(html, /map-model\.js\?v=800v101/);
  assert.match(html, /sw\.js\?v=800v101/);
  assert.match(app, /const APP_VERSION = '800v101'/);
  assert.match(app, /image-location\.js\?v=800v101/);
  assert.match(app, /ticket-ocr\.js\?v=800v101/);
  assert.match(app, /share-pdf\.js\?v=800v101/);
  assert.match(ticketOcr, /DOCUMENT_PREPROCESSOR_VERSION = '800v101'/);
  assert.match(ticketWorker, /ticket-image-processing\.js\?v=800v101/);
  assert.match(sw, /gastosdeviaje-800v101/);
  assert.doesNotMatch(html + app + sw, /700v136|700v135|700v134|700v133|700v132|700v131|700v128/);
});

test('las imÃ¡genes nuevas se guardan con objetivo mÃ¡s ligero', () => {
  assert.match(app, /const BLOG_IMAGE_TARGET_BYTES = 650 \* 1024;/);
  assert.match(app, /const BLOG_IMAGE_MAX_DIMENSION = 1600;/);
  assert.match(app, /const BLOG_IMAGE_OUTPUT_LIMIT = 1_100_000;/);
  assert.match(app, /compressBlogImage\(file, \{ skipMetadata: true \}\)/);
  assert.match(help, /objetivo aproximado de 650 KB/);
});

test('los tipos de fotos forman parte de backups e importaciones', () => {
  assert.match(app, /photoTypes: state\.photoTypes/);
  assert.match(app, /items: normalizePhotoTypes\(Array\.isArray\(data\.photoTypes\) \? data\.photoTypes : DEFAULT_PHOTO_TYPES\)/);
  assert.match(app, /getOne\('appSettings', PHOTO_TYPES_SETTING_KEY\)/);
  assert.match(app, /items: normalizePhotoTypes\(mergedTypes\)/);
});

test('los nombres recordados de alojamientos forman parte del viaje y sus copias', () => {
  assert.match(app, /function tripLodgingLocations\(viaje\)/);
  assert.match(app, /lodgingLocations: tripLodgingLocations\(v\)/);
  assert.match(app, /tripPatch\.lodgingLocations = tripLodgingLocations\(sourceTrip\)/);
});

test('el tipo manual de cuenta se conserva en copias e importaciones', () => {
  assert.match(app, /accountType: normalizeAccountType\(accountType\)/);
  assert.match(app, /accountType: normalizeAccountType\(c\.accountType\)/);
  assert.match(app, /accountType: normalizeAccountType\(source\.accountType\)/);
});

test('los tipos de fotos se normalizan siempre en orden alfabético', () => {
  const start = app.indexOf('function normalizePhotoTypes');
  const end = app.indexOf('function photoTypeById', start);
  const normalizer = app.slice(start, end);
  assert.match(normalizer, /\.sort\(\(a, b\) =>/);
  assert.match(normalizer, /normalizePlaceName\(a\.nombre\)\.localeCompare\(normalizePlaceName\(b\.nombre\), 'es'\)/);
});

test('Avanzado permite reducir el espacio ocupado de imÃ¡genes ya guardadas', () => {
  assert.match(html, /id="btn-compact-storage"/);
  assert.match(html, /id="msg-compact-storage"/);
  assert.match(html, /Reducir espacio ocupado/);
  assert.match(app, /async function compactStoredImages\(\)/);
  assert.match(app, /compactStoredImagePayload/);
  assert.match(app, /PDF y otros documentos no se tocar/);
  assert.ok(app.includes("if ($('#btn-compact-storage')) $('#btn-compact-storage').onclick = compactStoragePrompt;"));
  assert.match(help, /Reducir espacio ocupado recomprime las im.genes ya guardadas/);
});
