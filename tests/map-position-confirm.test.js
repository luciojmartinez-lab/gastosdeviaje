import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {runInNewContext} from 'node:vm';
import {JSDOM} from 'jsdom';

const source = fs.readFileSync(new URL('../app.bundle.js', import.meta.url), 'utf8');
function fixture(accepted, mode = 'normal') {
  const writes = [], prompts = [], scrolls = [];
  let renders = 0;
  const dom = new JSDOM('<div id="trip-map"></div><p id="trip-map-info"></p>');
  const {document, HTMLDialogElement} = dom.window;
  const container = document.querySelector('#trip-map');
  if (mode === 'fallback') container.classList.add('map-fullscreen-fallback');
  if (mode === 'native') Object.defineProperty(document, 'fullscreenElement', {value: container});
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
    assert.equal(this.parentElement, container);
    prompts.push(this.textContent);
    queueMicrotask(() => {
      if (accepted === 'escape') this.dispatchEvent(new dom.window.Event('cancel', {cancelable: true}));
      else this.querySelector(accepted ? '[data-position-accept]' : '[data-position-cancel]').click();
    });
  };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new dom.window.Event('close')); };
  const context = {
    document, window: {scrollX: 0, scrollY: 620, scrollTo: (...coords) => scrolls.push(coords)},
    tripVectorMap: {getCenter: () => ({lng: 24.7, lat: 64.9}), getZoom: () => 14.5},
    state: {gastos: [], lugares: [{id: 2, parentId: 1, nombre: 'Oulu', lat: 65, lng: 25}], viajes: [{id: 3}], blogEntries: [{id: 4, tipo: 'punto', descripcion: 'Mirador', viajeId: 3, ciudadId: 2, mapCityManual: true}]},
    tripMapState: {day: '2026-12-06', cityId: 2, panX: 100, panY: 50, zoomDelta: 2},
    confirm: () => {throw new Error('No debe abrir una confirmación del navegador');},
    $: selector => document.querySelector(selector), renderTripMap: () => {renders++;},
    blogPointCoordinate: Number, storedImageCoordinate: Number,
    updateLugar: async (id, patch) => writes.push({kind: 'city', id, patch}),
    updateBlogEntry: async (id, patch) => writes.push({kind: 'point', id, patch}),
    photoMapImageSignatures: () => [],
    putRecord: async (store, record) => writes.push({kind: 'photo', id: record.id, patch: record}),
    closeTripMapPhotoPopup() {}, loadAll: async () => {}, setTab() {}
  };
  runInNewContext(source.slice(source.indexOf('async function confirmMapPositionChange('), source.indexOf('function parseTimelineFileInWorker(')), context);
  runInNewContext(source.match(/function correctedMapPhotoImage\([^]*?\n\}/)[0], context);
  runInNewContext(source.match(/async function moveMapPhoto\([^]*?\n\}/)[0], context);
  const verifyView = () => {
    assert.equal(document.querySelector('#trip-map'), container);
    assert.equal(document.querySelector('dialog'), null);
    assert.equal(container.classList.contains('map-fullscreen-fallback'), mode === 'fallback');
    assert.equal(document.fullscreenElement === container, mode === 'native');
    assert.equal(context.tripMapState.day, '2026-12-06');
    assert.equal(context.tripMapState.cityId, 2);
    assert.equal(context.tripMapState.panX, 100);
    assert.equal(context.tripMapState.panY, 50);
    assert.equal(context.tripMapState.zoomDelta, 2);
    assert.deepEqual(Array.from(context.tripMapState.vectorCenter), [24.7, 64.9]);
    assert.equal(context.tripMapState.vectorZoom, 14.5);
    assert.deepEqual(scrolls, [[0, 620]]);
  };
  return {context, writes, prompts, info: document.querySelector('#trip-map-info'), renders: () => renders, verifyView};
}

for (const mode of ['normal', 'native', 'fallback']) {
  test(`cancelar un arrastre mantiene el mapa ${mode} abierto sin guardar cambios`, async () => {
    for (const kind of ['city', 'point', 'photo']) {
      const {context, writes, prompts, renders, info, verifyView} = fixture(false, mode);
      if (kind === 'city') await context.moveMapCity({cityId: 2}, 66, 26);
      else if (kind === 'point') await context.moveMapPoint({entryId: 4}, 66, 26);
      else await context.moveMapPhoto({image: {name: 'Foto de prueba'}}, 66, 26);
      assert.equal(writes.length, 0);
      assert.equal(prompts.length, 1);
      assert.match(prompts[0], /nueva ubicación.*\n.*66\.000000/s);
      assert.equal(renders(), 1);
      assert.match(info.textContent, /cancelado/);
      assert.equal(context.state.lugares[0].lat, 65);
      verifyView();
    }
  });
  test(`aceptar un arrastre guarda la ubicación y conserva el mapa ${mode}`, async () => {
    for (const kind of ['city', 'point', 'photo']) {
      const {context, writes, prompts, verifyView} = fixture(true, mode);
      if (kind === 'city') await context.moveMapCity({cityId: 2}, 66, 26);
      else if (kind === 'point') await context.moveMapPoint({entryId: 4}, 66, 26);
      else {
        context.state.blogEntries[0].galleryImages = [{name: 'Foto de prueba'}];
        await context.moveMapPhoto({source: 'blog', blogEntryId: 4, imageSlot: 'gallery', imageIndex: 0, image: {name: 'Foto de prueba'}}, 66, 26);
      }
      assert.equal(prompts.length, 1);
      assert.equal(writes.length, 1);
      assert.equal(kind === 'city' ? writes[0].patch.lat : kind === 'point' ? writes[0].patch.latitude : writes[0].patch.galleryImages[0].latitude, 66);
      if (kind === 'city') assert.match(prompts[0], /viajes que la utilizan/);
      verifyView();
    }
  });
}

test('Escape cancela solo el cambio de posición', async () => {
  const {context, writes, verifyView} = fixture('escape', 'native');
  await context.moveMapPoint({entryId: 4}, 66, 26);
  assert.equal(writes.length, 0);
  verifyView();
});
