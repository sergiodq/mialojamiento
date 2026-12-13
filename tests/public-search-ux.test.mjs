import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const [html, js] = await Promise.all([
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../js/public-home.js', import.meta.url), 'utf8')
]);

const buildDirectory = ({url = 'http://localhost/', fetchImpl, reserve} = {}) => {
  const dom = new JSDOM(html, {url});
  const importer = async () => {
    if (!reserve) throw Error('Unexpected Firebase call');
    return {db:{}, doc:() => ({}), serverTimestamp:() => 0, setDoc:reserve};
  };
  const preview = js.replace(/^import .*?;$/gm, '').replace("import('./firebase-config.js')", 'importFirebase()');
  const run = new Function('window', 'document', 'location', 'fetch', 'importFirebase', 'directoryPhotoId', 'findCommonsPhotos', 'verifiedLodgingDetails', preview);
  run(dom.window, dom.window.document, dom.window.location, fetchImpl, importer, () => 'node-1', async () => new Map(), new Map());
  const get = selector => dom.window.document.querySelector(selector);
  return {dom, get, async search(query) {
    get('#destination').value = query;
    get('.search').dispatchEvent(new dom.window.Event('submit', {cancelable: true}));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(get('.search button').disabled, false);
  }};
};

test('the public search makes coverage clear and focuses successful list results even when the map is unavailable', async t => {
  const fixture = {
    osm_type:'node', osm_id:1, name:'Hotel prueba', display_name:'Hotel prueba, Carlos Paz, Córdoba',
    type:'hotel', lat:'-31.42', lon:'-64.49'
  };
  const {get, search, dom} = buildDirectory({fetchImpl: async url => {
    assert.equal(new URL(url).searchParams.get('limit'), '15');
    return {ok:true, json:async () => [fixture]};
  }});
  t.after(() => dom.window.close());
  assert.match(get('#search-coverage')?.textContent ?? '', /hasta 15.*no es un padrón completo/i);
  await search('Villa Carlos Paz, Córdoba');
  assert.match(get('#map-status').textContent, /mapa no está disponible/i);
  assert.match(get('#search-status').textContent, /1 alojamiento encontrado/i);
  assert.match(get('#lodging-results').textContent, /Hotel prueba/);
  assert.equal(dom.window.document.activeElement.id, 'search-results-title');
});

test('empty results give actionable refinement instead of implying no lodgings exist', async t => {
  const {get, search, dom} = buildDirectory({fetchImpl:async () => ({ok:true, json:async () => []})});
  t.after(() => dom.window.close());
  await search('Localidad sin resultados');
  assert.match(get('#search-status').textContent, /localidad y provincia.*categoría.*nombre/i);
  assert.equal(get('#lodging-results').childElementCount, 0);
});

test('a search-service incident and an upstream OpenStreetMap incident get distinct descriptions', async t => {
  const blocked = buildDirectory({url:'https://www.dondeparar.com.ar/', reserve:async () => {
    throw Error('Firestore unavailable');
  },fetchImpl:async () => assert.fail('upstream called when the search service could not authorize a request')});
  const denied = buildDirectory({url:'https://www.dondeparar.com.ar/', reserve:async () => {
    throw Object.assign(Error('denied'), {code:'permission-denied'});
  },fetchImpl:async () => assert.fail('upstream called without a throttle slot')});
  const upstream = buildDirectory({fetchImpl:async () => ({ok:false})});
  t.after(() => [blocked, denied, upstream].forEach(({dom}) => dom.window.close()));
  await blocked.search('Villa Carlos Paz');
  await denied.search('Villa Carlos Paz');
  await upstream.search('Villa Carlos Paz');
  assert.match(blocked.get('#search-status').textContent, /servicio de búsqueda/i);
  assert.doesNotMatch(blocked.get('#search-status').textContent, /OpenStreetMap/i);
  assert.match(denied.get('#search-status').textContent, /no podemos iniciar.*unos segundos/i);
  assert.match(upstream.get('#search-status').textContent, /OpenStreetMap/i);
});
