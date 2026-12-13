import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { JSDOM } from 'jsdom';

const [html, js] = await Promise.all([
  readFile(new URL('../index.html', import.meta.url), 'utf8'),
  readFile(new URL('../js/public-home.js', import.meta.url), 'utf8')
]);

const buildDirectory = ({url = 'http://localhost/', fetchImpl, reserve, maplibre} = {}) => {
  const dom = new JSDOM(html, {url});
  dom.window.maplibregl = maplibre;
  const frames = [];
  dom.window.requestAnimationFrame = callback => frames.push(callback);
  const originalPrepend = dom.window.document.head.prepend.bind(dom.window.document.head);
  dom.window.document.head.prepend = node => {
    originalPrepend(node);
    queueMicrotask(() => node.dispatchEvent(new dom.window.Event('error')));
  };
  const importer = async () => {
    if (!reserve) throw Error('Unexpected Firebase call');
    return {db:{}, doc:() => ({}), serverTimestamp:() => 0, setDoc:reserve};
  };
  const preview = js.replace(/^import .*?;$/gm, '').replace("import('./firebase-config.js')", 'importFirebase()');
  const run = new Function('window', 'document', 'location', 'fetch', 'importFirebase', 'directoryPhotoId', 'findCommonsPhotos', 'verifiedLodgingDetails', preview);
  run(dom.window, dom.window.document, dom.window.location, fetchImpl, importer, () => 'node-1', async () => new Map(), new Map());
  const get = selector => dom.window.document.querySelector(selector);
  return {dom, get, runFrame() {frames.shift()?.();}, async search(query) {
    get('#destination').value = query;
    get('.search').dispatchEvent(new dom.window.Event('submit', {cancelable: true}));
    const deadline = Date.now() + 2500;
    while (get('.search button').disabled && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.equal(get('.search button').disabled, false);
  }};
};

test('the public search makes coverage clear and focuses successful list results even when the map is unavailable', async t => {
  const fixture = {
    osm_type:'node', osm_id:1, name:'Hotel prueba', display_name:'Hotel prueba, Carlos Paz, Córdoba',
    type:'hotel', lat:'-31.42', lon:'-64.49'
  };
  const {get, search, dom, runFrame} = buildDirectory({fetchImpl: async url => {
    assert.equal(new URL(url).searchParams.get('limit'), '15');
    return {ok:true, json:async () => [fixture]};
  }});
  t.after(() => dom.window.close());
  assert.match(get('#search-coverage')?.textContent ?? '', /hasta 15.*no es un padrón completo/i);
  await search('Villa Carlos Paz, Córdoba');
  assert.match(get('#map-status').textContent, /cargando mapa/i);
  runFrame();
  assert.equal(get('script[src*="maplibre"]'), null);
  runFrame();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(get('#map-status').textContent, /mapa no está disponible/i);
  assert.equal(get('#lodging-map').hidden, true);
  assert.equal(get('#results-to-map').hidden, true);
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

test('map/list links are available only when both the map and results are ready', async t => {
  let startMap;
  let searches = 0;
  let pinCount = 0;
  class MapView {
    addControl() {}
    on() {}
    once(name, handler) { if (name === 'load') startMap = handler; }
    resize() {}
    fitBounds() {}
  }
  class Marker {
    setLngLat() { return this; }
    addTo() { pinCount += 1; return this; }
    remove() { pinCount -= 1; }
  }
  class Bounds { extend() {} }
  let returnsResults = true;
  const {get, search, dom, runFrame} = buildDirectory({
    maplibre:{Map:MapView,Marker,LngLatBounds:Bounds,NavigationControl:class {}},
    fetchImpl:async () => {
      searches += 1;
      return {ok:true, json:async () => returnsResults ? [{
        osm_type:'node', osm_id:1, name:'Hotel prueba', display_name:'Hotel prueba, Córdoba',
        type:'hotel', lat:'-31.42', lon:'-64.49'
      }] : []};
    }
  });
  t.after(() => dom.window.close());
  await search('Villa Carlos Paz');
  assert.equal(get('#results-to-map').hidden, true);
  assert.equal(get('#lodging-results').childElementCount, 1);
  assert.equal(pinCount, 0);
  runFrame();
  assert.equal(startMap, undefined);
  runFrame();
  startMap();
  assert.equal(searches, 1);
  assert.equal(pinCount, 1);
  assert.equal(get('#lodging-map').hidden, false);
  assert.equal(get('#results-to-map').hidden, false);
  assert.equal(get('#results-to-map').getAttribute('href'), '#map-title');
  assert.equal(get('#map-back-to-results').hidden, false);
  assert.equal(get('#map-back-to-results').getAttribute('href'), '#search-results-title');
  returnsResults = false;
  await search('Localidad sin resultados');
  assert.equal(pinCount, 0);
  assert.equal(get('#results-to-map').hidden, true);
  assert.equal(get('#map-back-to-results').hidden, true);
});

test('index does not make the CDN part of the page’s initial critical path', () => {
  assert.doesNotMatch(html, /<(?:link|script)\b[^>]*maplibre-gl/);
  const dom = new JSDOM(html);
  assert.equal(dom.window.document.querySelector('#lodging-map').getAttribute('role'), 'group');
  dom.window.close();
  assert.match(html, /Datos de OpenStreetMap/);
});

test('a mounted map rendering error does not clear successful list results', async t => {
  class MapView {
    addControl() {}
    once(_event, callback) { queueMicrotask(callback); }
    resize() {}
    fitBounds() { throw new Error('map camera unavailable'); }
    remove() {}
  }
  class Marker {
    setLngLat() { return this; }
    addTo() { return this; }
  }
  class Bounds { extend() {} }
  const {get, search, dom, runFrame} = buildDirectory({
    maplibre:{Map:MapView,Marker,LngLatBounds:Bounds,NavigationControl:class {}},
    fetchImpl:async () => ({ok:true, json:async () => [{
      osm_type:'node', osm_id:1, name:'Hotel prueba', display_name:'Hotel prueba, Córdoba',
      type:'hotel', lat:'-31.42', lon:'-64.49'
    }]})
  });
  t.after(() => dom.window.close());
  runFrame();
  runFrame();
  await search('Villa Carlos Paz');
  assert.match(get('#search-status').textContent, /1 alojamiento encontrado/i);
  assert.match(get('#lodging-results').textContent, /Hotel prueba/);
  assert.equal(get('#lodging-map').hidden, true);
  assert.equal(get('#results-to-map').hidden, true);
});
