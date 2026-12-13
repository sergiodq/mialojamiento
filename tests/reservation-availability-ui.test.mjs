import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const data = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const change = (window, control, value) => {
  control.value = value;
  control.dispatchEvent(new window.Event('change', { bubbles: true }));
};

test('asistente de propietario en PC muestra disponibilidad antes de cargar al huésped', async () => {
  const [html, page, helper, wizard] = await Promise.all([
    read('../nueva_reserva.html'), read('../js/nueva-reserva.js'),
    read('../js/app-helpers.js'), read('../js/reservation-wizard.js')
  ]);
  const dom = new JSDOM(html, {url:'https://example.test/nueva_reserva.html', runScripts:'outside-only'});
  const {window} = dom;
  const {document} = window;
  window.matchMedia = () => ({matches:false});
  const room = id => ({id, codigo:id, nombre:'Habitación ' + id, activa:true, capacidad_max:2});
  const room12 = room('12');
  const room13 = room('13');
  let failAvailability = false;
  let noCatalog = false;
  const getDocs = async ({path}) => {
    if(path==='propiedades') return {docs:[{id:'pa',data:()=>({nombre:'Hotel de prueba',empresa_id:'a',activo:true})}]};
    if(path==='propiedades/pa/unidades') return {docs:(noCatalog ? [] : [room12,room13]).map(r=>({id:r.id,data:()=>r}))};
    if(failAvailability) throw new Error('Sin conexión');
    return {docs:[{id:'r1',data:()=>({
      propiedad_id:'pa', empresa_id:'a', estado:'confirmada',
      unidad:'Habitación 12', fecha_inicio:'2030-01-01', fecha_fin:'2030-01-03'
    })}]};
  };
  globalThis.window = window;
  globalThis.document = document;
  globalThis.__bookingSdk = {getDocs, collection:(_,...path)=>path.join('/'), query:path=>({path})};
  try {
    const sdk = data(`
      export const {getDocs,collection,query} = globalThis.__bookingSdk;
      export const auth={},authReady=Promise.resolve(),db={},where=()=>{},orderBy=()=>{},limit=()=>{};
      export const doc=()=>{},getDoc=()=>{},setDoc=()=>{},addDoc=()=>{},updateDoc=()=>{},deleteDoc=()=>{};
      export const serverTimestamp=()=>{},writeBatch=()=>{},runTransaction=()=>{},onAuthStateChanged=()=>{},signOut=()=>{};
    `);
    const helperUri = data(helper.replace("'./firebase-config.js'", JSON.stringify(sdk)));
    const adapter = data(`
      export * from '${helperUri}';
      export const requireAuth=async()=>({rol:'admin',empresa_id:'a'});
      export const primeSidebarFromCache=()=>{},renderTopbar=()=>{},todayISO=()=> '2029-12-31';
    `);
    await import(data(page.replace("'./app-helpers.js'",JSON.stringify(adapter))
      .replace("'./firebase-config.js'",JSON.stringify(sdk))
      .replace("'./auth.js'",JSON.stringify(data('export const logoutUser=()=>{};')))
      .replace(/\ninit\(\);\s*$/, '\nawait init();')));
    window.eval(wizard);
    const get = id => document.getElementById(id);
    assert.equal(document.querySelector('[data-reservation-step="1"]').hidden,true);
    assert.equal(document.querySelector('label[for="fecha_inicio"]').textContent,'Entrada');
    assert.equal(document.querySelector('label[for="fecha_fin"]').textContent,'Salida');
    const flush = () => new Promise(resolve=>setImmediate(resolve));
    change(window,get('fecha_inicio'),'2030-01-02');
    change(window,get('fecha_fin'),'2030-01-03');
    await flush();
    get('reservationWizardNext').click();
    assert.equal(document.querySelector('[data-reservation-step="1"]').hidden,false);
    const occupied = get('unidad_id').querySelector('option[value="12"]');
    assert.equal(occupied.disabled,true);
    assert.match(occupied.textContent,/ocupada/);
    assert.match(get('reservationAvailability').textContent,/1 de 2/);
    assert.equal(get('cliente').closest('[data-reservation-step]').hidden,true);
    change(window,get('unidad_id'),'13');
    get('reservationWizardNext').click();
    assert.equal(get('cliente').closest('[data-reservation-step]').hidden,false);
    get('reservationWizardBack').click();
    assert.equal(get('unidad_id').value,'13');
    assert.equal(document.querySelector('[name="usar_unidad_manual"]').closest('label').hidden,true);

    change(window,get('fecha_fin'),'2030-01-04');
    change(window,get('fecha_inicio'),'2030-01-03');
    await flush();
    assert.equal(occupied.disabled,false);
    assert.match(get('reservationAvailability').textContent,/2 de 2/);

    failAvailability = true;
    change(window,get('fecha_fin'),'2030-01-05');
    await flush();
    assert.equal(get('retryAvailability').hidden,false);
    assert.match(get('reservationAvailability').textContent,/No se pudo/);
    failAvailability = false;
    get('retryAvailability').click();
    await flush();
    assert.equal(get('retryAvailability').hidden,true);
    assert.match(get('reservationAvailability').textContent,/2 de 2/);

    noCatalog = true;
    const globalErrors=[];
    window.addEventListener('error', event=>globalErrors.push(event.message));
    change(window,get('propiedad_id'),'pa');
    await flush();
    assert.equal(get('unidadManualWrap').hidden,false);
    get('unidad_manual').value='Cabaña nueva';
    get('unidad_manual').dispatchEvent(new window.Event('input', {bubbles:true}));
    assert.deepEqual(globalErrors,[]);
    assert.match(get('reservationAvailability').textContent,/Sin cruces/);
    get('reservationWizardNext').click();
    assert.match(get('ownerBookingReview').textContent,/Cabaña nueva/);
    assert.equal(get('observaciones').closest('details').open,false);
  } finally {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.__bookingSdk;
    dom.window.close();
  }
});
