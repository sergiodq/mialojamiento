import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const read = name => readFile(new URL('../' + name, import.meta.url), 'utf8');
const uri = text => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
let counter = 0;

async function mount() {
  const dom = new JSDOM(await read('fotos_directorio.html'), { url: 'https://demo.example.test' });
  const { window } = dom;
  const { document } = window;
  globalThis.window = window;
  globalThis.document = document;
  const timers = new Map();
  let id = 0;
  window.setTimeout = fn => { timers.set(++id, fn); return id; };
  window.clearTimeout = timer => timers.delete(timer);
  const sdk = 'export const db = {}, doc = (_, ...segments) => segments, getDoc = () => {}, writeBatch = () => {throw Error("Unexpected write");};';
  const file = (await read('js/directory-photo-editor.js'))
    .replace("'./app-helpers.js'", JSON.stringify(uri('export const requireAuth = () => ({rol:"superadmin"}); export const confirmAppAction = async () => false;')))
    .replace("'./firebase-config.js'", JSON.stringify(uri(sdk)))
    .replace("'./directory-photos.js'", JSON.stringify(new URL('../js/directory-photos.js', import.meta.url).href));
  await import(uri(file + '\n// mount ' + (++counter)));
  return {
    get: id => document.getElementById(id),
    event: (el, name) => el.dispatchEvent(new window.Event(name, { bubbles: true })),
    expire() { for (const run of [...timers.values()]) run(); },
    close() { window.close(); delete globalThis.window; delete globalThis.document; },
  };
}

test('editor requires fresh consent after the photo or public/private approval fields change', async () => {
  const view = await mount();
  try {
    for (const name of ['place', 'image', 'source', 'credit', 'license', 'evidence']) {
      view.get('editor-approved').checked = true;
      view.event(view.get('editor-' + name), name === 'license' ? 'change' : 'input');
      assert.equal(view.get('editor-approved').checked, false, 'fresh approval after changing ' + name);
    }
  } finally { view.close(); }
});

test('a photo that fails or stalls has a retryable message and never becomes ready after expiry', async () => {
  const view = await mount();
  try {
    const img = view.get('editor-photo');
    const feedback = view.get('photo-editor-status');
    view.get('editor-image').value = 'https://photo.example.test/file.png';
    view.get('editor-preview').click();
    assert.match(feedback.textContent, /Cargando/);
    view.event(img, 'error');
    assert.match(feedback.textContent, /No pudimos mostrar/);
    view.get('editor-preview').click();
    view.expire();
    assert.match(feedback.textContent, /tardó demasiado/);
    assert.equal(img.hidden, true);
    assert.equal(img.getAttribute('src'), null);
    view.event(img, 'load');
    assert.match(feedback.textContent, /tardó demasiado/);
    view.get('editor-preview').click();
    view.event(img, 'load');
    assert.match(feedback.textContent, /lista para revisar/);
    assert.equal(img.hidden, false);
  } finally { view.close(); }
});
