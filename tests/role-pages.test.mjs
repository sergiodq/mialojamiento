import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
Error.stackTraceLimit = 0;

const uri = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const support = {id:'support',uid:'support',nombre:'<img src=x onerror=alert(1)>Soporte',email:'support@example.com',email_normalizado:'support@example.com',rol:'soporte',empresa_id:'',propiedad_ids:[],activo:true,eliminado:false,estado_registro:'activo'};
const property = {id:'pa',nombre:'<img src=x onerror=alert(1)>Hotel',codigo:'H',empresa_id:'a',activo:true};
const unit = {id:'u1',nombre:'<img src=x onerror=alert(1)>101',codigo:'101',capacidad_max:2,activa:true};
const isoLocal = date => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
const today = new Date();
const nextDay = new Date(today.getFullYear(), today.getMonth(), today.getDate()+1);
const reservation = {id:'ra',cliente:'Cliente',propiedad_id:'pa',empresa_id:'a',fecha_inicio:isoLocal(today),fecha_fin:isoLocal(nextDay),unidad_id:'u1',estado:'confirmada',huespedes:1,total:100,observaciones:'Nota'};

let pageCounter = 0;
async function openPage(htmlName, scriptName, search='', actor=support, {inactive=false,mobile=false,emptyInventory=false,emptyReservations=false,missingEmailIndex=false,extraReservations=[],extraUsers=[],extraProperties=[],extraUnits={},stallFirstPath,plannerTimeout,onTimer,cachedPaths=[],restoreSession={},companyRecord}={}) {
  const dom = new JSDOM(await readFile(new URL(`../${htmlName}`,import.meta.url),'utf8'),{url:`https://example.test/${htmlName}${search}`});
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,sessionStorage:dom.window.sessionStorage});
  dom.window.scrollTo=()=>{};
  Object.entries(restoreSession).forEach(([key,value])=>dom.window.sessionStorage.setItem(key,value));
  dom.window.matchMedia=()=>({matches:mobile,addEventListener(){}});
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
  dom.window.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new dom.window.Event('close'));};
  if (plannerTimeout || onTimer) {
    const set = dom.window.setTimeout.bind(dom.window);
    dom.window.setTimeout = (fn, delay, ...args) => {
      onTimer?.(fn, delay);
      return set(fn, plannerTimeout && delay === 12000 ? plannerTimeout : delay, ...args);
    };
  }
  const pageProperty = {...property,activo:!inactive};
  const pageUnit = {...unit,activa:!inactive};
  const reads = {};
  globalThis.__rolePage={actor,writes:[],batchCommits:0,reads,cachedPaths,get(path){
    if(path===`usuarios_auth/${actor.uid}`) return {...actor,usuario_id:actor.id};
    if(!missingEmailIndex && path===`email_index/${actor.email}`) return {...actor,usuario_id:actor.id};
    if(path===`usuarios/${actor.id}`) return actor;
    if(companyRecord && path===`empresas/${actor.empresa_id}`) return companyRecord;
    return {'propiedades/pa':pageProperty,'propiedades/pa/unidades/u1':pageUnit,'reservas/ra':reservation}[path];
  },list(path){
    reads[path] = (reads[path] || 0) + 1;
    if (path === stallFirstPath && reads[path] === 1) return new Promise(resolve => { this.finishStalledRead = resolve; });
    if (emptyInventory && path !== 'usuarios') return [];
    return {'usuarios':[support,...extraUsers],propiedades:[pageProperty,...extraProperties],reservas:emptyReservations ? [] : [reservation,...extraReservations],'propiedades/pa/unidades':[pageUnit],...extraUnits}[path] || [];
  }};
  const sdk=uri(`
    // Unique module boundary per page avoids sharing captured state between sessions: ${pageCounter++}
    export const auth={currentUser:{uid:globalThis.__rolePage.actor.uid,email:globalThis.__rolePage.actor.email,metadata:{lastSignInTime:new Date().toISOString()},emailVerified:true}},authReady=Promise.resolve(),db={};
    export const collection=(_, ...parts)=>parts.join('/'),doc=collection,query=(p)=>p,where=()=>{},orderBy=()=>{},limit=()=>{};
    export const getDoc=async p=>({id:p.split('/').at(-1),exists:()=>!!globalThis.__rolePage.get(p),data:()=>globalThis.__rolePage.get(p)});
    export const getDocs=async p=>({metadata:{fromCache:globalThis.__rolePage.cachedPaths.includes(p)},docs:(await globalThis.__rolePage.list(p)).map(d=>({id:d.id,data:()=>d}))});
    export const updateDoc=async (p,data)=>globalThis.__rolePage.writes.push({path:p,data});
    export const setDoc=()=>{},addDoc=()=>{},deleteDoc=()=>{},serverTimestamp=()=>null,writeBatch=()=>({set(){},delete(){},commit:async()=>{globalThis.__rolePage.batchCommits++;}}),runTransaction=async(_,fn)=>fn({get:getDoc,update:updateDoc}),onAuthStateChanged=()=>{},signOut=async()=>{};
  `);
  const helpers=uri((await readFile(new URL('../js/app-helpers.js',import.meta.url),'utf8')).replace("'./firebase-config.js'",JSON.stringify(sdk)).replace("'./session-policy.js'",JSON.stringify(new URL("../js/session-policy.js",import.meta.url).href)));
  const source=(await readFile(new URL(`../js/${scriptName}`,import.meta.url),'utf8'))
    .replace("'./firebase-config.js'",JSON.stringify(sdk))
    .replace("'./app-helpers.js'",JSON.stringify(helpers))
    .replace("'./auth.js'",JSON.stringify(uri('export const logoutUser=()=>{}; export const sendReset=async email=>{globalThis.__resetMockEmails?.push(email)};')))
    .replace("'./owner-home.js'",JSON.stringify(new URL("../js/owner-home.js", import.meta.url).href))
    .replace("'./reservation-preview.js'",JSON.stringify(new URL("../js/reservation-preview.js", import.meta.url).href))
    .replace("'./property-draft-guard.js'",JSON.stringify(new URL("../js/property-draft-guard.js", import.meta.url).href))
    .replace("'./property-draft-dialog.js'",JSON.stringify(new URL("../js/property-draft-dialog.js", import.meta.url).href))
    .replace("'./property-media.js'",JSON.stringify(new URL("../js/property-media.js", import.meta.url).href))
    .replace("'./property-location.js'",JSON.stringify(new URL("../js/property-location.js", import.meta.url).href));
  await import(uri(source));
  await new Promise(resolve=>setTimeout(resolve,40));
  return dom;
}
function answerAppDialog(doc, accepted) {
  const modal = doc.querySelector('#dpAppDialog[open]');
  assert.ok(modal, 'La confirmación debe mostrarse dentro de la aplicación');
  assert.equal(globalThis.__rolePage.writes.length, 0, 'No se escribe antes de confirmar');
  modal.querySelector(accepted ? '#dpAppDialogConfirm' : '#dpAppDialogCancel').click();
}

test('support can consult users without any account management actions',async()=>{
  const dom=await openPage('usuarios.html','usuarios.js');
  try {
    assert.match(document.querySelector('#usuariosBody').textContent,/Soporte/);
    assert.equal(document.querySelector('#usuariosBody img'),null);
    assert.equal(document.querySelector('a[href="nuevo_usuario.html"]'),null);
    assert.equal(document.querySelector('#usuariosBody a,#usuariosBody button'),null);
  } finally {dom.window.close();}
});
test('support can consult but never write property data',async()=>{
  const dom=await openPage('propiedades.html','propiedades.js');
  try {
    assert.match(document.querySelector('#propiedadesBody').textContent,/Hotel/);
    assert.equal(document.querySelector('#propiedadesBody img'),null);
    assert.equal(document.querySelector('#propiedadForm button[type=submit]').disabled,true);
    document.querySelector('.btnEditProperty').click();
    await new Promise(resolve=>setTimeout(resolve,10));
    const form=document.querySelector('#propiedadForm');
    assert.equal(form.querySelector('[name=nombre]').disabled,true);
    assert.equal(form.querySelector('[name=telefono]').disabled,true);
    form.querySelector('[name=telefono]').value='456';
    form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
    await new Promise(resolve=>setTimeout(resolve,10));
    assert.deepEqual(globalThis.__rolePage.writes,[]);
  } finally {dom.window.close();}
});
test('support can consult units but cannot create, edit or deactivate them',async()=>{
  const dom=await openPage('unidades.html','unidades.js','?propiedad=pa');
  try {
    assert.match(document.querySelector('#unidadesBody').textContent,/101/);
    assert.equal(document.querySelector('#unidadesBody img'),null);
    assert.equal(document.querySelector('.btnEditUnit,.btnDeleteUnit'),null);
    assert.equal(document.querySelector('#unidadForm').hidden,true);
  } finally {dom.window.close();}
});
test('support edits reservation notes without submitting operational fields or touching locks',async()=>{
  const dom=await openPage('nueva_reserva.html','nueva-reserva.js','?id=ra');
  try {
    const form=document.querySelector('#reservaForm');
    assert.equal(form.querySelector('[name=cliente]').disabled,true);
    assert.equal(form.querySelector('[name=observaciones]').disabled,false);
    form.querySelector('[name=observaciones]').value='Revisado';
    form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
    await new Promise(resolve=>setTimeout(resolve,10));
    assert.deepEqual(globalThis.__rolePage.writes,[{path:'reservas/ra',data:{observaciones:'Revisado',updated_at:null,actualizado_por:'support'}}]);
  } finally {dom.window.close();}
});
test('support dashboard offers consultation without creation or cancellation actions',async()=>{
  const dom=await openPage('dashboard.html','dashboard.js','#planningBoard');
  try {
    assert.equal(document.querySelector('#regularDashboardSection').hidden,false);
    assert.equal(document.querySelector('#quickNuevaReserva').hidden,true);
    assert.equal(document.querySelector('.btnDeleteReservation'),null);
    assert.match(document.querySelector('#planningBoard').textContent,/Cliente/);
  } finally {dom.window.close();}
});
test('superadmin dashboard includes the planner and reservation creation',async()=>{
  const dom=await openPage('dashboard.html','dashboard.js','',{...support,rol:'superadmin'});
  try {
    const {document, HashChangeEvent} = dom.window;
    assert.equal(document.querySelector('#dashboardOverview').hidden,false);
    assert.equal(document.querySelector('#regularDashboardSection').hidden,true);
    assert.equal(document.querySelector('#superadminSummarySection').hidden,true);
    dom.window.location.hash = '#planningBoard';
    dom.window.dispatchEvent(new HashChangeEvent('hashchange'));
    assert.equal(document.querySelector('#dashboardOverview').hidden,true);
    assert.equal(document.querySelector('#regularDashboardSection').hidden,false);
    assert.equal(document.querySelector('#quickNuevaReserva').hidden,false);
    assert.match(document.querySelector('#planningBoard').textContent,/Cliente/);
    const filters = document.querySelector('#plannerFilters');
    const toggle = document.querySelector('#plannerFiltersToggle');
    assert.equal(filters.hidden, true);
    toggle.click();
    assert.equal(filters.hidden, false);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    toggle.click();
    assert.equal(filters.hidden, true);
    assert.equal(document.querySelector('.calendar-reference').open, false);
    document.querySelector('#viewByProperty').click();
    const roomBooking = document.querySelector('.planning-booking-open');
    assert.ok(roomBooking);
    roomBooking.click();
    assert.ok(document.querySelector('[data-cancel-detail-reservation]'));
  } finally {dom.window.close();}
});
test('global support consultation includes reservations from inactive inventory',async()=>{
  const dom=await openPage('dashboard.html','dashboard.js','',support,{inactive:true});
  try {
    assert.match(document.querySelector('#planningBoard').textContent,/Cliente/);
  } finally {dom.window.close();}
});


test('property management starts with list and opens creation or selected editing explicitly',async()=>{
  const dom=await openPage('propiedades.html','propiedades.js','',{...support,rol:'admin',empresa_id:'a'});
  try{
    const doc=dom.window.document;
    assert.equal(doc.querySelector('#propertyEditor').hidden,true);
    assert.equal(doc.querySelector('#propertyList').hidden,false);
    doc.querySelector('#btnNuevaPropiedad').click();
    assert.equal(doc.querySelector('#propertyEditor').hidden,false);
    assert.equal(doc.querySelector('#propertyList').hidden,true);
    assert.match(doc.querySelector('#propertyFormTitle').textContent,/Nuevo alojamiento/);
    doc.querySelector('#btnCancelarEdicionPropiedad').click();
    assert.equal(doc.querySelector('#propertyEditor').hidden,true);
    doc.querySelector('.btnEditProperty').click();
    await new Promise(resolve=>setTimeout(resolve,15));
    assert.match(doc.querySelector('#propertyFormTitle').textContent,/Editar alojamiento/);
    assert.match(doc.querySelector('#propertyEditorContext').textContent,/Hotel/);
  }finally{dom.window.close();}
});

test('deactivating a property without a current or future stay only changes active state',async()=>{
  const dom=await openPage('propiedades.html','propiedades.js','',{...support,rol:'admin',empresa_id:'a'},{emptyReservations:true});
  try{
    document.querySelector('#propiedadesBody .propertyMore').click();
    document.querySelector('#propertyOptionsSheet .btnPropertyState').click();
    answerAppDialog(document,true);
    await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(globalThis.__rolePage.writes.length,1);
    assert.equal(globalThis.__rolePage.writes[0].path,'propiedades/pa');
    assert.equal(globalThis.__rolePage.writes[0].data.activo,false);
  }finally{dom.window.close();}
});

test('unit management opens the form only when requested and labels deactivation clearly',async()=>{
  const dom=await openPage('unidades.html','unidades.js','?propiedad=pa',{...support,rol:'admin',empresa_id:'a'});
  try{
    const doc=dom.window.document;
    assert.equal(doc.querySelector('#unitEditor').hidden,true);
    assert.equal(doc.querySelector('#unitList').hidden,false);
    assert.match(doc.querySelector('#unitPropertyContext').textContent,/Hotel/);
    assert.match(doc.querySelector('.btnDeleteUnit').textContent,/Desactivar/);
    doc.querySelector('#btnNuevaUnidad').click();
    assert.equal(doc.querySelector('#unitEditor').hidden,false);
    assert.match(doc.querySelector('#unitFormTitle').textContent,/Nueva habitación/);
    doc.querySelector('#btnCancelarEdicionUnidad').click();
    assert.equal(doc.querySelector('#unitEditor').hidden,true);
    doc.querySelector('.btnEditUnit').click();
    await new Promise(resolve=>setTimeout(resolve,10));
    assert.match(doc.querySelector('#unitFormTitle').textContent,/Editar habitación/);
  }finally{dom.window.close();}
});

test('support cannot create, deactivate or reactivate properties or units',async()=>{
  const p=await openPage('propiedades.html','propiedades.js');
  try{
    assert.equal(document.querySelector('#btnNuevaPropiedad').hidden,true);
    assert.equal(document.querySelector('.btnPropertyState'),null);
  }finally{p.window.close();}
  const u=await openPage('unidades.html','unidades.js','?propiedad=pa');
  try{
    assert.equal(document.querySelector('#btnNuevaUnidad').hidden,true);
    assert.equal(document.querySelector('.btnDeleteUnit,.btnReactivateUnit'),null);
  }finally{u.window.close();}
});

test('one-day calendar reservations open readable details and close with Escape',async()=>{
  const dom=await openPage('dashboard.html','dashboard.js','',{...support,rol:'superadmin'});
  try{
    const doc=dom.window.document;
    doc.querySelector('#viewByProperty').click();
    const open=doc.querySelector('.planning-booking-open');
    assert.ok(open,'missing reservation detail button');
    assert.equal(open.textContent.includes('Cliente'),true);
    assert.equal(doc.querySelector('.planning-reservation-meta-grid'),null,'full details should not overflow the calendar cell');
    open.click();
    const modal=doc.querySelector('#plannerReservationDetail');
    assert.equal(modal.hidden,false);
    assert.match(modal.textContent,/Cliente/);
    assert.match(modal.textContent,/Check-in/);
    assert.match(modal.textContent,/Check-out/);
    assert.ok(modal.querySelector('[data-cancel-detail-reservation]'));
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    assert.equal(modal.hidden,true);
    assert.equal(doc.activeElement,open);
  }finally{dom.window.close()}
});
test('support reservation detail is read-only and does not expose cancellation',async()=>{
  const dom=await openPage('dashboard.html','dashboard.js');
  try{
    dom.window.document.querySelector('#viewByProperty').click();
    const doc=dom.window.document;
    doc.querySelector('.planning-booking-open').click();
    const modal=doc.querySelector('#plannerReservationDetail');
    assert.equal(modal.hidden,false);
    assert.equal(modal.querySelector('[data-cancel-detail-reservation]'),null);
    assert.equal(modal.querySelector('a[href="nueva_reserva.html?id=ra"]').textContent,'Ver / notas');
    assert.equal(modal.querySelector('img'),null);
    modal.querySelector('[data-close-reservation-detail]').click();
    assert.equal(modal.hidden,true);
  }finally{dom.window.close()}
});

test('iPhone-sized dashboard shows one property and tappable reservation details',async()=>{
  const dom=await openPage('dashboard.html','dashboard.js','',{...support,rol:'superadmin'},{mobile:true});
  try{
    const doc=dom.window.document;
    doc.querySelector('#viewByProperty').click();
    assert.equal(doc.querySelectorAll('.owner-day-agenda').length,1);
    assert.equal(doc.querySelector('#plannerPropertyNavigation').hidden,true);
    assert.equal(doc.querySelectorAll('.owner-day-room').length,1);
    const action=doc.querySelector('.owner-day-booking[data-reservation-detail="ra"]');
    assert.ok(action,'reservation should be a tappable detail button on phones');
    assert.equal(action.getAttribute('aria-label').includes('Cliente'),true);
    action.click();
    assert.equal(doc.querySelector('#plannerReservationDetail').hidden,false);
    assert.match(doc.querySelector('#plannerReservationDetail').textContent,/Check-in/);
    doc.querySelector('.planner-reservation-detail-close').click();
    assert.equal(doc.querySelector('#plannerReservationDetail').hidden,true);
  }finally{dom.window.close()}
});
test('mobile support keeps reservation consultation without cancellation',async()=>{
  const dom=await openPage('dashboard.html','dashboard.js','',support,{mobile:true});
  try{
    dom.window.document.querySelector('#viewByProperty').click();
    const doc=dom.window.document;
    const action=doc.querySelector('.owner-day-booking');
    assert.ok(action);
    action.click();
    assert.equal(doc.querySelector('#plannerReservationDetail').hidden,false);
    assert.equal(doc.querySelector('#plannerReservationDetail [data-cancel-detail-reservation]'),null);
    assert.equal(doc.querySelector('#plannerReservationDetail a[href="nueva_reserva.html?id=ra"]').textContent,'Ver / notas');
  }finally{dom.window.close()}
});

test('reservation units follow the most recently selected accommodation', async () => {
  const dom = await openPage('nueva_reserva.html', 'nueva-reserva.js', '', {...support, rol:'superadmin'});
  try {
    const form = document.querySelector('#reservaForm');
    const accommodation = form.elements.propiedad_id;
    const room = form.elements.unidad_id;
    accommodation.add(new dom.window.Option('Otro hotel', 'pb'));
    const requests = new Map();
    globalThis.__rolePage.list = path => new Promise((resolve, reject) => {
      requests.set(path, {resolve, reject});
    });
    const selectAccommodation = id => {
      accommodation.value = id;
      accommodation.dispatchEvent(new dom.window.Event('change', {bubbles:true}));
    };
    const settle = () => new Promise(resolve => setImmediate(resolve));

    selectAccommodation('pa');
    selectAccommodation('pb');
    const blockedWhileLoading = room.disabled && form.querySelector('[type=submit]').disabled;
    requests.get('propiedades/pb/unidades').resolve([{...unit, id:'pb-201', nombre:'201'}]);
    await settle();
    room.value = 'pb-201';
    requests.get('propiedades/pa/unidades').resolve([{...unit, id:'pa-101'}]);
    await settle();

    assert.equal(room.value, 'pb-201');
    assert.equal(blockedWhileLoading, true);
    assert.equal(room.disabled, false);
    assert.equal(form.querySelector('[type=submit]').disabled, false);

    selectAccommodation('pa');
    requests.get('propiedades/pa/unidades').reject(new Error('offline'));
    await settle();
    assert.match(document.querySelector('#unitHint').textContent, /No se pudieron cargar/);
    assert.equal(form.querySelector('[type=submit]').disabled, true);
    document.querySelector('#retryUnits').click();
    requests.get('propiedades/pa/unidades').resolve([{...unit, id:'pa-101'}]);
    await settle();
    assert.equal(room.options[1].value, 'pa-101');
    assert.equal(form.querySelector('[type=submit]').disabled, false);
  } finally {
    dom.window.close();
  }
});

test('property editor keeps reception hours when toggling round-the-clock service and saving', async () => {
  const dom = await openPage('propiedades.html', 'propiedades.js', '', {...support, rol:'admin',empresa_id:'a'});
  try {
    const {document, Event} = dom.window;
    document.querySelector('.btnEditProperty').click();
    await new Promise(resolve => setImmediate(resolve));
    const form = document.querySelector('#propiedadForm');
    const {recepcion_24h, horario_recepcion_desde, horario_recepcion_hasta} = form.elements;
    const schedule = document.querySelector('#horarioRecepcionDesdeField');
    const amenities = document.querySelector('#propiedadForm');
    assert.ok(amenities.contains(recepcion_24h));
    assert.ok(amenities.contains(form.elements.incluye_desayuno));
    assert.ok(amenities.contains(form.elements.admite_mascotas));
    assert.equal(schedule.hidden, false);

    horario_recepcion_desde.value = '09:30';
    horario_recepcion_hasta.value = '21:45';
    recepcion_24h.click();
    assert.equal(schedule.hidden, true);
    recepcion_24h.click();
    assert.equal(schedule.hidden, false);
    assert.equal(horario_recepcion_desde.value, '09:30');
    recepcion_24h.click();

    Object.assign(form.elements.tipo, {value:'hotel'});
    form.elements.provincia.value = 'Buenos Aires';
    form.elements.provincia.dispatchEvent(new Event('change',{bubbles:true}));
    form.elements.ciudad.value = 'La Plata';
    form.elements.ciudad.dispatchEvent(new Event('change',{bubbles:true}));
    form.elements.telefono.value = '1144445555';
    form.elements.email_contacto.value = 'hotel@example.test';
    form.dispatchEvent(new Event('submit', {bubbles:true, cancelable:true}));
    await new Promise(resolve => setImmediate(resolve));
    const [saved] = globalThis.__rolePage.writes;
    assert.equal(saved.path, 'propiedades/pa');
    assert.equal(saved.data.recepcion_24h, true);
    assert.equal(saved.data.horario_recepcion_desde, '09:30');
    assert.equal(saved.data.horario_recepcion_hasta, '21:45');
  } finally {
    dom.window.close();
  }
});

test('an empty dashboard offers inventory setup only to users who can manage it', async () => {
  for (const role of ['soporte', 'superadmin']) {
    const dom = await openPage('dashboard.html', 'dashboard.js', '', {...support, rol:role}, {emptyInventory:true});
    try {
      const {document, HashChangeEvent} = dom.window;
      assert.equal(document.querySelector('#dashboardOverviewContent').hidden, true);
      assert.equal(document.querySelector('#dashboardEmpty').hidden, false);
      assert.equal(document.querySelector('#dashboardEmptyAction').hidden, true);
      assert.equal(document.querySelector('#quickNuevaReserva').hidden, true);
      dom.window.location.hash = '#calendario';
      dom.window.dispatchEvent(new HashChangeEvent('hashchange'));
      assert.equal(document.querySelector('#dashboardCalendarContent').hidden, true);
      assert.equal(document.querySelector('#dashboardEmpty').hidden, false);
      dom.window.location.hash = '#actividad';
      dom.window.dispatchEvent(new HashChangeEvent('hashchange'));
      assert.equal(document.querySelector('#superadminSummarySection').hidden, role === 'soporte');
    } finally {dom.window.close();}
  }
});

test('overview shows inventory and recent reservations without duplicating the calendar link', async () => {
  for (const emptyReservations of [false, true]) {
    const dom = await openPage('dashboard.html', 'dashboard.js', '', {...support, rol:'superadmin'}, {emptyReservations});
    try {
      const {document} = dom.window;
      assert.equal(document.querySelector('#dashboardOverviewDetails').hidden, false);
      assert.equal(document.querySelector('#dashboardProperties .property-summary-card').dataset.availability, emptyReservations ? 'available' : 'full');
      assert.match(document.querySelector('#dashboardRecentActivity').textContent, emptyReservations ? /Todavía no hay reservas/ : /Cliente.*Confirmada/);
      assert.equal(document.querySelector('#dashboardOverview a[href="#calendario"]'), null);
      assert.equal(document.querySelector('#summaryStatusReference'),null);
      assert.equal(document.querySelectorAll('.calendar-reference .planner-legend-item').length,4);
      if (!emptyReservations) assert.equal(document.querySelector('#dashboardRecentActivity .planner-legend-item.confirmada').textContent,'Confirmada');
    } finally { dom.window.close(); }
  }
});

test('property cards show nightly availability without counting cancellations, checkouts or inactive rooms', async () => {
  const dom = await openPage('dashboard.html','dashboard.js','',{...support,rol:'admin',empresa_id:'a'},{
    extraProperties:[
      {...property,id:'p2',nombre:'Cabañas del Lago'},
      {...property,id:'p3',nombre:'Posada sin habitaciones'},
      {...property,id:'p4',nombre:'Alojamiento ajeno',empresa_id:'b'},
    ],
    extraUnits:{
      'propiedades/pa/unidades':[unit,{...unit,id:'u2'},{...unit,id:'u3',activa:false}],
      'propiedades/p2/unidades':[{...unit,id:'u4'}],
    },
    extraReservations:[
      {...reservation,id:'blocked',propiedad_id:'p2',unidad_id:'u4',estado:'mantenimiento'},
      {...reservation,id:'cancelled',unidad_id:'u2',estado:'cancelada'},
      {...reservation,id:'leaving',unidad_id:'u2',fecha_inicio:isoLocal(new Date(today.getFullYear(),today.getMonth(),today.getDate()-1)),fecha_fin:isoLocal(today)},
    ],
  });
  try {
    const list = document.querySelector('#dashboardProperties');
    assert.deepEqual([...list.querySelectorAll('.property-summary-card')].map(card=>card.dataset.availability),['partial','full','no-rooms']);
    assert.match(list.querySelector('[data-availability=partial]').textContent,/1 de 2 habitaciones libres/);
    assert.match(list.querySelector('[data-availability=full]').textContent,/Sin disponibilidad/);
    assert.match(list.querySelector('[data-availability=no-rooms]').textContent,/Sin habitaciones activas/);
    assert.doesNotMatch(list.textContent,/Alojamiento ajeno/);
    assert.equal(list.querySelector('img'),null);
    assert.equal(document.querySelector('#kpiDisponiblesHoy').textContent,'1');
  } finally { dom.window.close(); }
});

test('dashboard verifies an active linked profile without rewriting healthy identity records', async () => {
  for (const missingEmailIndex of [false, true]) {
    const dom = await openPage('dashboard.html', 'dashboard.js', '', {...support, rol:'superadmin'}, {missingEmailIndex});
    try {
      assert.equal(dom.window.document.querySelector('#dashboardOverviewContent').hidden, false);
      assert.equal(globalThis.__rolePage.batchCommits, missingEmailIndex ? 1 : 0);
    } finally { dom.window.close(); }
  }
});

test('desktop opens the complete month and overlapping bookings stay within its columns',async()=>{
  const overlap={...reservation,id:'rb',cliente:'Otra reserva',estado:'cancelada'};
  const dom=await openPage('dashboard.html','dashboard.js','#calendario',support,{extraReservations:[overlap]});
  try{
    dom.window.document.querySelector('#viewByProperty').click();
    const doc=dom.window.document;
    const days=new Date(today.getFullYear(),today.getMonth()+1,0).getDate();
    const table=doc.querySelector('#planningBoard .is-month-view');
    assert.ok(table);
    assert.equal(table.querySelectorAll('thead .planning-day-header').length,days);
    assert.equal(table.querySelector('thead .planning-day-header:last-child .planning-day-number').textContent,String(days));
    assert.equal(table.querySelectorAll('[data-reservation-detail]').length,2);
    for(const [index,row] of [...table.tBodies[0].rows].entries()){
      assert.equal([...row.cells].reduce((count,cell)=>count+cell.colSpan,0),days+(index===0?1:0));
    }
  }finally{dom.window.close();}
});

test('phone month offers a seven-column overview, opens the touched day, and exposes reservation details',async()=>{
  const dom=await openPage('dashboard.html','dashboard.js','#calendario',support,{mobile:true});
  try{
    dom.window.document.querySelector('#viewByProperty').click();
    const doc=dom.window.document;
    assert.ok(doc.querySelector('.owner-day-agenda'));
    doc.querySelector('#viewMonthBtn').click();
    assert.equal(doc.querySelector('.planning-board-table'),null);
    assert.equal(doc.querySelectorAll('.planning-mobile-weekdays span').length,7);
    assert.equal(doc.querySelectorAll('[data-planner-day]').length,new Date(today.getFullYear(),today.getMonth()+1,0).getDate());
    const booked=doc.querySelector('[data-planner-day="'+isoLocal(today)+'"]');
    assert.match(booked.getAttribute('aria-label'),/1 habitación ocupada/);
    booked.click();
    assert.ok(doc.querySelector('.owner-day-agenda'));
    assert.equal(doc.querySelector('#viewDayBtn').getAttribute('aria-pressed'),'true');
    doc.querySelector('[data-reservation-detail="ra"]').click();
    assert.match(doc.querySelector('[role="dialog"]').textContent,/Cliente/);
  }finally{dom.window.close();}
});

test('superadmin month aggregates bookings across properties, and the day opens every booking',async()=>{
  const other={...reservation,id:'other',propiedad_id:'pb',unidad_id:'x',cliente:'Otra huésped',propiedad_nombre:'Hotel Dos'};
  const unknown={...other,id:'legacy',propiedad_id:'noncatalog',propiedad_nombre:'Posada histórica',unidad_id:'',cliente:'Reserva sin unidad'};
  const dom=await openPage('dashboard.html','dashboard.js','#calendario',{...support,rol:'superadmin'},{
    extraReservations:[other,unknown], extraProperties:[{...property,id:'pb',nombre:'Hotel Dos'}]
  });
  try{
    const doc=dom.window.document;
    assert.equal(doc.querySelector('#plannerScope').hidden,false);
    assert.equal(doc.querySelector('#viewAllProperties').getAttribute('aria-pressed'),'true');
    assert.equal(doc.querySelector('#plannerPropertyNavigation').hidden,true);
    const day=doc.querySelector('[data-planner-day="'+isoLocal(today)+'"]');
    assert.match(day.getAttribute('aria-label'),/3 reservas/);
    day.click();
    assert.equal(doc.querySelectorAll('[data-reservation-detail]').length,3);
    doc.querySelector('[data-reservation-detail="other"]').click();
    assert.match(doc.querySelector('[role="dialog"]').textContent,/Hotel Dos/);
    doc.querySelector('[data-close-reservation-detail].planner-reservation-detail-close').click();
    doc.querySelector('#viewByProperty').click();
    assert.ok(doc.querySelector('.planning-board-table'));
  }finally{dom.window.close();}
});

test('local roles cannot activate the global calendar',async()=>{
 const dom=await openPage('dashboard.html','dashboard.js','#calendario',{...support,rol:'admin',empresa_id:'a'});
 try{
   const doc=dom.window.document;
   assert.equal(doc.querySelector('#plannerScope').hidden,true);
   doc.querySelector('#viewAllProperties').click();
   assert.equal(doc.querySelector('.planning-global-calendar'),null);
   assert.ok(doc.querySelector('.planning-board-table'));
 }finally{dom.window.close();}
});

test('company admin starts by accommodation and can summarize only their own active accommodations',async()=>{
  const other={...property,id:'pb',nombre:'Hotel Dos'};
  const foreign={...property,id:'px',nombre:'Hotel Externo',empresa_id:'b'};
  const booking={...reservation,id:'rb',propiedad_id:'pb',cliente:'Cliente propio dos'};
  const outside={...reservation,id:'rx',propiedad_id:'px',cliente:'Cliente externo',empresa_id:'b'};
  const dom=await openPage('dashboard.html','dashboard.js','#calendario',{...support,rol:'admin',empresa_id:'a'},{
    extraProperties:[other,foreign],extraReservations:[booking,outside],
    extraUnits:{'propiedades/pb/unidades':[unit],'propiedades/px/unidades':[unit]}
  });
  try{
    const doc=dom.window.document;
    assert.ok(doc.querySelector('.planning-board-table'));
    assert.equal(doc.querySelector('#plannerScope').hidden,false);
    assert.equal(doc.querySelector('#viewAllProperties').textContent,'Mis alojamientos');
    const select=doc.querySelector('#plannerPropertySelect');
    assert.deepEqual([...select.options].map(item=>item.value).sort(),['pa','pb']);
    select.value='pb'; select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
    assert.equal(doc.querySelector('#plannerPropertyTitle').textContent,'Hotel Dos');
    doc.querySelector('#viewAllProperties').click();
    doc.querySelector('[data-planner-day="'+isoLocal(today)+'"]').click();
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(doc.querySelectorAll('.planning-global-day [data-reservation-detail]').length,2);
    assert.equal(doc.querySelector('[data-reservation-detail="rx"]'),null);
  }finally{dom.window.close();}
});

test('reception starts on Today and only receives assigned accommodations and their reservations',async()=>{
  const other={...property,id:'pb',nombre:'Hotel no asignado'};
  const booking={...reservation,id:'rb',propiedad_id:'pb',cliente:'No asignada'};
  const dom=await openPage('dashboard.html','dashboard.js','#calendario',{...support,rol:'recepcion',empresa_id:'a',propiedad_id:'pa',propiedad_ids:['pa']},{
    extraProperties:[other],extraReservations:[booking],extraUnits:{'propiedades/pb/unidades':[unit]}
  });
  try{
    const doc=dom.window.document;
    assert.ok(doc.querySelector('.planning-board-table.is-day-view'));
    assert.equal(doc.querySelector('#plannerScope').hidden,true);
    assert.deepEqual([...doc.querySelector('#plannerPropertySelect').options].map(item=>item.value),['pa']);
    assert.equal(doc.querySelector('#filtroPropiedad'),null);
    assert.doesNotMatch(doc.querySelector('#planningBoard').textContent,/No asignada/);
  }finally{dom.window.close();}
});

test('support starts on global month and only opens consultation and notes',async()=>{
  const dom=await openPage('dashboard.html','dashboard.js','#calendario',support);
  try{
    const doc=dom.window.document;
    assert.equal(doc.querySelector('#viewMonthBtn').getAttribute('aria-pressed'),'true');
    assert.ok(doc.querySelector('.planning-global-calendar'));
    doc.querySelector('[data-planner-day="'+isoLocal(today)+'"]').click();
    doc.querySelector('[data-reservation-detail="ra"]').click();
    assert.equal(doc.querySelector('[data-cancel-detail-reservation]'),null);
    assert.match(doc.querySelector('[role="dialog"]').textContent,/Ver \/ notas/);
    assert.equal(doc.querySelector('#quickNuevaReserva').hidden,true);
  }finally{dom.window.close();}
});

test('room deactivation and editing the active checkbox both protect current and future stays', async () => {
  const actor = {...support,rol:'admin',empresa_id:'a'};
  const dom = await openPage('unidades.html','unidades.js','?propiedad=pa',actor);
  try {
    document.querySelector('.btnDeleteUnit').click();
    answerAppDialog(document,true);
    await new Promise(resolve=>setTimeout(resolve,15));
    assert.equal(globalThis.__rolePage.writes.length,0);
    assert.match(document.querySelector('#toastWrap').textContent,/reservas o bloqueos/);
    document.querySelector('.btnEditUnit').click();
    const form = document.querySelector('#unidadForm');
    const type = form.querySelector('[name=tipo_unidad]');
    type.value = type.options[1].value;
    form.querySelector('[name=activa]').checked = false;
    form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
    await new Promise(resolve=>setTimeout(resolve,15));
    assert.equal(globalThis.__rolePage.writes.length,0);
    assert.match(form.querySelector('#formFeedback').textContent,/reservas o bloqueos/);
  } finally {dom.window.close();}
});

test('local roles retain previously booked inactive rooms without counting them as available inventory', async () => {
  for (const rol of ['admin','recepcion']) {
    const dom = await openPage('dashboard.html','dashboard.js','#calendario',
      {...support,rol,empresa_id:'a',propiedad_ids:['pa']},
      {extraUnits:{'propiedades/pa/unidades':[{...unit,activa:false}]}});
    try {
      assert.equal(document.querySelector('#dashboardCalendarContent').hidden,false);
      assert.ok(document.querySelector('[data-reservation-detail=ra]'),rol);
      assert.match(document.querySelector('.planning-room-sub').textContent,/unidad inactiva/);
      assert.equal(document.querySelector('#kpiUnidades').textContent,'0');
    } finally {dom.window.close();}
  }
});

test('a room can be deactivated once its stays are cancelled or have checked out', async () => {
  const actor = {...support,rol:'admin',empresa_id:'a'};
  const dom = await openPage('unidades.html','unidades.js','?propiedad=pa',actor,
    {emptyReservations:true,extraReservations:[
      {...reservation,id:'cancelled',estado:'cancelada'},
      {...reservation,id:'checkout',fecha_inicio:isoLocal(new Date(today.getFullYear(),today.getMonth(),today.getDate()-1)),fecha_fin:isoLocal(today)},
    ]});
  try {
    document.querySelector('.btnDeleteUnit').click();
    answerAppDialog(document,true);
    await new Promise(resolve=>setTimeout(resolve,15));
    assert.deepEqual(globalThis.__rolePage.writes.map(({path,data})=>[path,data.activa]),[['propiedades/pa/unidades/u1',false]]);
  } finally {dom.window.close();}
});
test('owner Inicio summarizes only company stays; Reservas opens the operational calendar', async () => {
  const actor = {...support,rol:'admin',empresa_id:'a'};
  const due = {...reservation,id:'pay',cliente:'Huésped pendiente',estado:'pendiente de pago'};
  const cancelled = {...reservation,id:'cancel',cliente:'Huésped cancelado',estado:'cancelada'};
  const maintenance = {...reservation,id:'repair',cliente:'Pintura',estado:'mantenimiento'};
  const other = {...reservation,id:'other',cliente:'Otra empresa',empresa_id:'b',propiedad_id:'pb'};
  const dom = await openPage('dashboard.html','dashboard.js','',actor,{extraReservations:[due,cancelled,maintenance,other]});
  try {
    const {document} = dom.window;
    const overview=document.querySelector('#dashboardOverview');
    const calendar=document.querySelector('#regularDashboardSection');
    const ownerHome=document.querySelector('#ownerOperations');
    const sidebarReservations=document.querySelector('#sidebar a[href="dashboard.html#reservas"]');
    assert.ok(sidebarReservations);
    assert.equal(overview.hidden,false);
    assert.equal(calendar.hidden,true);
    assert.equal(ownerHome.hidden,false);
    assert.equal(overview.firstElementChild, ownerHome);
    assert.equal(document.querySelector('#summaryStatusReference'),null);
    assert.match(document.querySelector('#ownerTodayMovements .planner-legend-item.pendiente').textContent,/Pendiente de pago/i);
    assert.equal(document.querySelector('#ownerNewReservation').hidden,false);
    assert.equal(document.querySelector('#ownerNewReservation').getAttribute('href'),'nueva_reserva.html');
    assert.match(document.querySelector('#ownerTodayMovements').textContent,/Huésped pendiente/);
    assert.equal(document.querySelector('#ownerTodayMovements a[href="nueva_reserva.html?id=ra"]').textContent.includes('Cliente'),true);
    assert.equal(document.querySelector('#topbar h2').textContent,'Inicio');
    assert.equal(document.querySelector('#ownerArrivals').textContent,'2');
    assert.equal(document.querySelector('#ownerDepartures').textContent,'0');
    assert.equal(document.querySelector('#ownerPending').textContent,'1');
    assert.match(document.querySelector('#ownerMovements').textContent,/Huésped pendiente/);
    assert.doesNotMatch(document.querySelector('#ownerMovements').textContent,/cancelado|Pintura|Otra empresa/i);

    const waitHash = () => new Promise(resolve=>setTimeout(resolve,20));
    dom.window.location.hash='#reservas'; await waitHash();
    assert.equal(overview.hidden,true);
    assert.equal(calendar.hidden,false);
    assert.equal(sidebarReservations.getAttribute('aria-current'),'page');
    assert.equal(document.querySelector('#topbar h2').textContent,'Reservas');
    assert.ok(document.querySelector('#planningBoard [data-reservation-detail=ra]'));
    dom.window.location.hash='#calendario'; await waitHash();
    assert.equal(calendar.hidden,false);
    dom.window.location.hash='#inicio'; await waitHash();
    assert.equal(overview.hidden,false);
  } finally {dom.window.close();}
});

test('owner Inicio keeps its summary and onboarding link even when inventory is empty',async()=>{
  const actor={...support,rol:'admin',empresa_id:'a'};
  const dom=await openPage('dashboard.html','dashboard.js','',actor,{emptyInventory:true});
  try {
    assert.equal(document.querySelector('#ownerOperations').hidden,false);
    assert.equal(document.querySelector('#dashboardEmpty').hidden,false);
    assert.equal(document.querySelector('#ownerPending').textContent,'0');
    assert.equal(document.querySelector('#dashboardEmptyAction').getAttribute('href'),'propiedades.html?nuevo=1');
  } finally {dom.window.close();}
});

test('owner can go from alojamientos straight to the rooms and sees plain setup labels', async () => {
  const actor = {...support,rol:'admin',empresa_id:'a'};
  const propertiesPage = await openPage('propiedades.html','propiedades.js','',actor);
  try {
    const doc = propertiesPage.window.document;
    assert.equal(doc.querySelector('#btnNuevaPropiedad').textContent,'+ Agregar alojamiento');
    assert.equal(doc.querySelector('#propiedadesBody a[href="unidades.html?propiedad=pa"]').textContent,'Ver habitaciones');
    assert.equal(doc.querySelector('#propiedadesBody td[data-label="Ámbito"]'),null);
    assert.equal(doc.querySelector('#propiedadesBody tr .table-actions a').textContent,'Ver habitaciones');
    doc.querySelector('#btnNuevaPropiedad').click();
    assert.equal(doc.querySelector('#prop_codigo').closest('.field').hidden,true);
  } finally { propertiesPage.window.close(); }
  const roomsPage = await openPage('unidades.html','unidades.js','?propiedad=pa',actor);
  try {
    const doc = roomsPage.window.document;
    assert.equal(doc.querySelector('#btnNuevaUnidad').textContent,'+ Agregar habitación');
    assert.equal(doc.querySelector('label[for="capacidad_max"]').textContent,'Personas en total *');
    doc.querySelector('#btnNuevaUnidad').click();
    assert.equal(doc.querySelector('#camasContainer').closest('details').open,false);
    assert.equal(doc.querySelector('#unit_codigo').closest('.field').hidden,true);
  } finally { roomsPage.window.close(); }
});

test('owner opens the phone day as a room list and can open the booking detail', async () => {
  const actor = {...support, rol:'admin', empresa_id:'a'};
  const dom = await openPage('dashboard.html','dashboard.js','#reservas',actor,{
    mobile:true,
    extraUnits:{'propiedades/pa/unidades':[unit,{...unit,id:'u2',codigo:'102',nombre:'Habitación libre'}]}
  });
  try {
    const doc = dom.window.document;
    assert.equal(doc.querySelectorAll('.owner-day-room').length,2);
    assert.match(doc.querySelector('.owner-day-room:last-child').textContent,/Libre/);
    doc.querySelector('.owner-day-booking[data-reservation-detail="ra"]').click();
    assert.equal(doc.querySelector('#plannerReservationDetail').hidden,false);
    assert.equal(doc.querySelector('.planner-reservation-detail-actions a.btn').textContent,'Editar reserva');
  } finally {dom.window.close();}
});

test('owner user list uses concise access columns without company internals', async () => {
  const actor = {...support, rol:'admin', empresa_id:'a'};
  const dom = await openPage('usuarios.html','usuarios.js','',actor);
  try {
    const doc = dom.window.document;
    const rows = doc.querySelector('#usuariosBody');
    assert.ok(doc.querySelector('#topbar a[href="nuevo_usuario.html"]'));
    assert.equal(doc.querySelector('#userScopeField').hidden,true);
    assert.equal(doc.querySelector('#userScopeHeader'),null);
    assert.equal(doc.querySelectorAll('table thead th').length,5);
    assert.equal(doc.querySelector('th[hidden]'),null);
    assert.doesNotMatch(rows.textContent,/Ámbito|Cuenta activada/);
  } finally {dom.window.close();}
});

test('user lodging list resolves company administrators and assigned reception without leaking foreign properties', async () => {
  const actor = {...support, rol:'admin', empresa_id:'a'};
  const users = [
    {...actor,id:'owner',nombre:'Dueño',propiedad_ids:[]},
    {...actor,id:'reception',nombre:'Recepción',rol:'recepcion',propiedad_ids:['pa','foreign']},
    {...actor,id:'empty',nombre:'Sin asignación',rol:'recepcion',propiedad_ids:[]},
    {...actor,id:'pending',nombre:'Pendiente',empresa_id:'',propiedad_ids:[]}
  ];
  const dom = await openPage('usuarios.html','usuarios.js','',actor,{mobile:true,extraUsers:users,extraProperties:[
    {...property,id:'pb',nombre:'Cabaña Sur',activo:false},
    {...property,id:'foreign',nombre:'Hotel ajeno',empresa_id:'b'}
  ]});
  try {
    const doc = dom.window.document;
    const row = name => [...doc.querySelectorAll('#usuariosBody tr')].find(row => row.querySelector('strong')?.textContent === name);
    const cell = name => row(name).querySelector('[data-label="Propiedades"]');
    assert.match(cell('Dueño').textContent,/Hotel/);
    assert.match(cell('Dueño').textContent,/Cabaña Sur \(inactivo\)/);
    assert.doesNotMatch(cell('Dueño').textContent,/Hotel ajeno/);
    assert.equal(cell('Dueño').querySelector('img'),null);
    assert.match(cell('Recepción').textContent,/Hotel/);
    assert.match(cell('Recepción').textContent,/1 asignación no disponible/);
    assert.doesNotMatch(cell('Recepción').textContent,/Cabaña Sur|Hotel ajeno/);
    assert.equal(cell('Sin asignación').textContent,'Sin asignaciones');
    assert.equal(cell('Pendiente').textContent,'Sin empresa');
    const mobile = doc.querySelector('[data-user-detail="owner"]');
    assert.match(mobile.textContent,/2 alojamientos/);
    mobile.click();
    assert.match(doc.querySelector('#mobileUserProperties').textContent,/Cabaña Sur/);
    assert.doesNotMatch(doc.querySelector('#mobileUserProperties').textContent,/Hotel ajeno/);
    assert.equal(globalThis.__rolePage.writes.length,0);
  } finally {dom.window.close();}
});

test('superadmin mobile day by property renders clean room cards and opens the same reservation detail',async()=>{
  const dom=await openPage('dashboard.html','dashboard.js','#calendario',{...support,rol:'superadmin'},{mobile:true});
  try{
    const doc=dom.window.document;
    doc.querySelector('#viewByProperty').click();
    doc.querySelector('#viewDayBtn').click();
    assert.equal(doc.querySelector('.planning-board-table'),null);
    assert.ok(doc.querySelector('.owner-day-room'));
    doc.querySelector('.owner-day-booking[data-reservation-detail="ra"]').click();
    assert.match(doc.querySelector('[role=dialog]').textContent,/Cliente/);
  }finally{dom.window.close();}
});

test('day cards omit duplicate DEMO accommodation names without altering full records or occupancy',async()=>{
  const dom=await openPage('dashboard.html','dashboard.js','#calendario',{...support,rol:'superadmin'},{mobile:true,
    extraProperties:[{...property,id:'demo',nombre:'DEMO · Cabañas del Bosque'}],
    extraUnits:{'propiedades/demo/unidades':[{...unit,id:'b1',nombre:'Cabaña 101'},{...unit,id:'b2',nombre:'Cabaña 102'}]},
    extraReservations:[
      {...reservation,id:'demo-active',propiedad_id:'demo',unidad_id:'b1',cliente:'DEMO · Ana · Cabañas del Bosque'},
      {...reservation,id:'demo-cancel',propiedad_id:'demo',unidad_id:'b2',cliente:'Demo Ana · Apellido',estado:'cancelada'},
    ],
  });
  try{
    const doc=dom.window.document;
    doc.querySelector('#viewByProperty').click();
    const picker=doc.querySelector('#plannerPropertySelect');
    picker.value='demo'; picker.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
    doc.querySelector('#viewDayBtn').click();
    const active=doc.querySelector('.owner-day-booking[data-reservation-detail="demo-active"]');
    assert.match(active.textContent,/DEMO · Ana/);
    assert.doesNotMatch(active.textContent,/Cabañas del Bosque/);
    assert.doesNotMatch(active.closest('.owner-day-room').textContent,/No disponible|Libre/);
    const cancelled=doc.querySelector('[data-reservation-detail="demo-cancel"]');
    assert.match(cancelled.textContent,/Demo Ana · Apellido/);
    assert.match(cancelled.closest('.owner-day-room').textContent,/Libre/);
    active.click();
    assert.equal(doc.querySelector('#plannerReservationDetailTitle').textContent,'DEMO · Ana · Cabañas del Bosque');
    assert.equal(doc.querySelector('#plannerReservationDetail .planner-reservation-detail-status').textContent,'Confirmada');
    assert.ok(![...doc.querySelectorAll('#plannerReservationDetail dt')].some(label=>label.textContent==='Estado'));
    assert.equal(globalThis.__rolePage.writes.length,0);
  }finally{dom.window.close();}
});

test('mobile filters preserve the chosen property and apply only when confirmed', async()=>{
  const actor={...support,rol:'superadmin'};
  const dom=await openPage('dashboard.html','dashboard.js','#calendario',actor,{mobile:true,
    extraProperties:[{...property,id:'pb',nombre:'Cabañas del Lago'}],
    extraUnits:{'propiedades/pb/unidades':[unit]},
    extraReservations:[{...reservation,id:'pb-stay',propiedad_id:'pb',cliente:'Nombre de prueba'}],
  });
  try {
    const doc=dom.window.document;
    const dialog=doc.querySelector('#mobilePlannerCriteria');
    assert.equal(doc.querySelector('#dashboardCalendarContent').dataset.mobileFlow,'ready');
    assert.ok(doc.querySelector('.planning-global-calendar'));
    doc.querySelector('#mobilePlannerChangeProperty').click();
    doc.querySelector('input[name="mobilePlannerProperty"][value="pb"]').click();
    doc.querySelector('#mobilePlannerNext').click();
    assert.equal(dialog.open,false);
    assert.equal(doc.querySelector('#filtroPropiedad'),null);
    doc.querySelector('#mobilePlannerOpen').click();
    assert.equal(dialog.open,true);
    assert.equal(doc.querySelector('#mobilePlannerPropertyStep').hidden,true);
    doc.querySelector('input[name="mobilePlannerPeriod"][value="day"]').click();
    doc.querySelector('#mobilePlannerCancel').click();
    assert.equal(dialog.open,false);
    assert.ok(doc.querySelector('.planning-mobile-month'));
    doc.querySelector('#mobilePlannerOpen').click();
    doc.querySelector('input[name="mobilePlannerPeriod"][value="day"]').click();
    doc.querySelector('#mobilePlannerSearch').value='Nombre de prueba';
    doc.querySelector('#mobilePlannerApply').click();
    assert.equal(dialog.open,false);
    assert.ok(doc.querySelector('.owner-day-booking[data-reservation-detail="pb-stay"]'));
    assert.equal(doc.querySelector('.owner-day-booking[data-reservation-detail="ra"]'),null);
    assert.match(doc.querySelector('#mobilePlannerScopeName').textContent,/Cabañas del Lago/);
  } finally { dom.window.close(); }
});

test('mobile users list separates scannable rows from the read-only support detail', async () => {
  const dom = await openPage('usuarios.html', 'usuarios.js', '', support, {mobile:true});
  try {
    const doc = dom.window.document;
    const opener = doc.querySelector('#mobileUsersList button');
    assert.ok(opener);
    assert.match(opener.textContent, /Soporte/);
    assert.doesNotMatch(opener.textContent, /support@example.com|Desactivar/);
    assert.equal(opener.querySelector('img'), null);
    opener.click();
    const dialog = doc.querySelector('#mobileUserDetail');
    assert.equal(dialog.open, true);
    assert.match(dialog.textContent, /support@example.com/);
    assert.equal(dialog.querySelector('a[href],.btnDeleteUser,.btnReactivateUser'), null);
    doc.querySelector('#mobileUserBack').click();
    assert.equal(dialog.open, false);
    assert.equal(doc.activeElement, opener);
    const filters = doc.querySelector('#mobileUserFilters');
    filters.click();
    assert.equal(filters.getAttribute('aria-expanded'), 'true');
    assert.equal(doc.querySelector('#verBajas').checked, false);
    const roleFilter = doc.querySelector('#userRoleFilter');
    roleFilter.value = 'soporte';
    roleFilter.dispatchEvent(new dom.window.Event('change', {bubbles:true}));
    assert.equal(doc.querySelector('#userListStatus').textContent, '1 usuario');
    const stateFilter = doc.querySelector('#userStateFilter');
    stateFilter.value = 'disabled';
    stateFilter.dispatchEvent(new dom.window.Event('change', {bubbles:true}));
    assert.equal(doc.querySelector('#userListStatus').textContent, '0 usuarios');
    doc.querySelector('#clearUserFilters').click();
    assert.equal(doc.querySelector('#userListStatus').textContent, '1 usuario');
    filters.click();
    assert.equal(filters.getAttribute('aria-expanded'), 'false');
  } finally { dom.window.close(); }
});

test('mobile inventory rows summarize the lodging and room without exposing raw IDs in the summary', async () => {
  const dom = await openPage('propiedades.html','propiedades.js','',support,{mobile:true});
  try {
    const doc = dom.window.document;
    const summary = doc.querySelector('#propiedadesBody .mobile-inventory-meta');
    assert.ok(summary);
    assert.doesNotMatch(summary.textContent,/pa|—/);
    assert.equal(doc.querySelector('#propertyFilterOptions').querySelector('#verInactivas').checked,false);
    const toggle = doc.querySelector('#mobilePropertyFilters');
    toggle.click();
    assert.equal(toggle.getAttribute('aria-expanded'),'true');
    assert.ok(doc.querySelector('#propiedadesBody a[href="unidades.html?propiedad=pa"]'));
  } finally {dom.window.close();}
  const unitDom = await openPage('unidades.html','unidades.js','?propiedad=pa',support,{mobile:true});
  try {
    assert.match(unitDom.window.document.querySelector('#unidadesBody .mobile-inventory-meta').textContent,/2 personas/);
    assert.equal(unitDom.window.document.querySelector('#unidadesBody .btnEditUnit'),null);
  } finally {unitDom.window.close();}
});

test('global mobile calendar reflects the current screen in its title and keeps activity within reach', async () => {
  const dom = await openPage('dashboard.html','dashboard.js','#calendario',{...support,rol:'superadmin'},{mobile:true});
  try {
    const doc = dom.window.document;
    assert.equal(doc.querySelector('#topbar h2').textContent,'Calendario');
    assert.equal(doc.querySelector('#mobileDashboardActivity').getAttribute('href'),'#actividad');
    assert.ok(doc.querySelector('.planning-global-day-link'));
  } finally {dom.window.close();}
});

test('superadmin mobile has direct room and edit actions, and a separate options sheet', async () => {
  const dom = await openPage('propiedades.html','propiedades.js','',{...support,rol:'superadmin'},{
    mobile:true,extraProperties:[{...property,id:'inactive',nombre:'Cabaña inactiva',activo:false}]
  });
  try {
    const doc = dom.window.document;
    const list = doc.querySelector('#mobilePropertyList');
    const link = list.querySelector('a[href="unidades.html?propiedad=pa"]');
    assert.ok(link);
    assert.match(list.querySelector('.sa-state').textContent,/Activa/);
    assert.equal(list.querySelector('img'),null);
    const trigger = link.parentElement.querySelector('button[aria-haspopup="dialog"]');
    assert.match(trigger.getAttribute('aria-label'),/Opciones de/);
    trigger.click();
    const sheet = doc.querySelector('#propertyOptionsSheet');
    assert.equal(sheet.open,true);
    assert.match(sheet.textContent,/Hotel/);
    doc.querySelector('#propertyOptionsClose').click();
    assert.equal(sheet.open,false);
    assert.equal(doc.activeElement,trigger);
    assert.equal(link.parentElement.querySelector('.btnEditProperty'),null);
    assert.equal(doc.querySelector('#mobileNewProperty'),null);
    assert.equal(doc.querySelector('#btnNuevaPropiedad').hidden,true);
    const inactive = doc.querySelector('#verInactivas');
    inactive.checked = true;
    inactive.dispatchEvent(new dom.window.Event('change'));
    assert.match(list.querySelector('a[href="unidades.html?propiedad=inactive"]').closest('li').textContent,/Inactiva/);
  } finally {dom.window.close();}
});

test('a pending dashboard read times out and the retry fetches fresh data for each role', async () => {
  for (const [role, stallFirstPath] of [['superadmin','reservas'],['admin','propiedades/pa/unidades'],['admin','reservas']]) {
    const dom = await openPage('dashboard.html','dashboard.js','#inicio',{...support,rol:role,empresa_id:'a'},{
      mobile:true, stallFirstPath, plannerTimeout:20
    });
    try {
      const doc = dom.window.document;
      const feedback = doc.querySelector('#plannerLoadFeedback');
      const retry = doc.querySelector('#plannerRetry');
      for (let i = 0; retry.hidden && i < 30; i++) await new Promise(resolve=>setTimeout(resolve,10));
      assert.match(feedback.textContent,/Tardó demasiado/,role + ': ' + stallFirstPath);
      assert.equal(retry.hidden,false);
      assert.equal(doc.querySelector('#dashboardOverviewContent').hidden,true);
      retry.click();
      await new Promise(resolve=>setTimeout(resolve,40));
      assert.equal(doc.querySelector('#dashboardOverviewContent').hidden,false);
      assert.equal(retry.hidden,true);
      assert.equal(feedback.textContent,'');
      assert.equal(globalThis.__rolePage.reads[stallFirstPath],2);
      globalThis.__rolePage.finishStalledRead([]);
      await new Promise(resolve=>setTimeout(resolve,10));
      assert.equal(doc.querySelector('#kpiUnidades').textContent,'1');
    } finally {dom.window.close();}
  }
});

test('Habitaciones links to the same property editor for owners, without adding an edit link for support', async () => {
  const actor = {...support,rol:'admin',empresa_id:'a'};
  const rooms = await openPage('unidades.html','unidades.js','?propiedad=pa',actor,{mobile:true});
  let href;
  try {
    href = rooms.window.document.querySelector('#editLodgingFromRooms').getAttribute('href');
    assert.equal(href,'propiedades.html?editar=pa');
  } finally {rooms.window.close();}
  const properties = await openPage('propiedades.html','propiedades.js','?editar=pa',actor,{mobile:true});
  try {
    const doc = properties.window.document;
    assert.equal(doc.querySelector('#propertyEditor').hidden,false);
    assert.equal(doc.querySelector('#prop_nombre').value,property.nombre);
  } finally {properties.window.close();}
  const supportRooms = await openPage('unidades.html','unidades.js','?propiedad=pa',support,{mobile:true});
  try {
    assert.equal(supportRooms.window.document.querySelector('#editLodgingFromRooms').hidden,true);
  } finally {supportRooms.window.close();}
});

test('room edit and status actions are direct and deactivation still requires a confirmation', async () => {
  const actor = {...support,rol:'admin',empresa_id:'a'};
  const dom = await openPage('unidades.html','unidades.js','?propiedad=pa',actor,{
    mobile:true,extraUnits:{'propiedades/pa/unidades':[unit,{...unit,id:'u2',nombre:'Cabaña cerrada',activa:false}]}
  });
  try {
    const doc = dom.window.document;
    const active = doc.querySelector('#unidadesBody .btnDeleteUnit');
    const inactive = doc.querySelector('#unidadesBody .btnReactivateUnit');
    for (const action of [active,inactive]) {
      assert.ok(action);
      assert.equal(action.closest('details'),null);
      assert.ok(action.closest('tr').querySelector('.btnEditUnit'));
    }
    active.click();
    answerAppDialog(doc,false);
    await Promise.resolve();
    assert.equal(globalThis.__rolePage.writes.length,0);
  } finally { dom.window.close(); }
});

test('active lodging with a current stay cannot be deactivated from the list or the editor', async () => {
  const actor = {...support,rol:'admin',empresa_id:'a'};
  const dom = await openPage('propiedades.html','propiedades.js','',actor);
  try {
    const doc = dom.window.document;
    doc.querySelector('#propiedadesBody .propertyMore').click();
    doc.querySelector('#propertyOptionsSheet .btnPropertyState').click();
    answerAppDialog(doc,true);
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(globalThis.__rolePage.writes.length,0);
    assert.match(doc.querySelector('#toastWrap').textContent,/reservas o bloqueos/);
    doc.querySelector('#propiedadesBody .btnEditProperty').click();
    await new Promise(resolve=>setTimeout(resolve,20));
    const form=doc.querySelector('#propiedadForm');
    for (const [name,value] of Object.entries({tipo:'hotel',pais:'Argentina',provincia:'Córdoba',telefono:'3515555555',email_contacto:'qa@example.invalid'})) {
      form.querySelector('[name="'+name+'"]').value=value;
    }
    form.elements.provincia.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
    form.elements.ciudad.value='Córdoba';
    form.elements.ciudad.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
    form.querySelector('[name=activo]').checked=false;
    form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(globalThis.__rolePage.writes.length,0);
    assert.match(form.querySelector('#formFeedback').textContent,/reservas o bloqueos/);
  } finally {dom.window.close();}
});

test('declining a reservation cancellation keeps the detail open and makes no changes',async()=>{
  const dom = await openPage('dashboard.html','dashboard.js','#calendario',{...support,rol:'superadmin'},{mobile:true});
  try {
    const doc=dom.window.document;
    doc.querySelector('[data-planner-day="'+isoLocal(today)+'"]').click();
    doc.querySelector('[data-reservation-detail="ra"]').click();
    doc.querySelector('[data-cancel-detail-reservation="ra"]').click();
    answerAppDialog(doc,false);
    await Promise.resolve();
    assert.equal(doc.querySelector('#plannerReservationDetail').hidden,false);
    assert.equal(globalThis.__rolePage.writes.length,0);
  } finally {dom.window.close();}
});

test('lodging with no scheduled stays can be deactivated, but not on cached availability data', async () => {
  const actor={...support,rol:'admin',empresa_id:'a'};
  for(const cachedPaths of [[],['reservas']]){
    const dom=await openPage('propiedades.html','propiedades.js','',actor,{emptyReservations:true,cachedPaths});
    try {
      dom.window.document.querySelector('#propiedadesBody .propertyMore').click();
    dom.window.document.querySelector('#propertyOptionsSheet .btnPropertyState').click();
      answerAppDialog(dom.window.document,true);
      await new Promise(resolve=>setTimeout(resolve,20));
      if(cachedPaths.length){
        assert.equal(globalThis.__rolePage.writes.length,0);
        assert.match(dom.window.document.querySelector('#toastWrap').textContent,/No pudimos comprobar/);
      } else {
        assert.deepEqual(globalThis.__rolePage.writes.map(x=>[x.path,x.data.activo]),[['propiedades/pa',false]]);
      }
    } finally {dom.window.close();}
  }
});

test('return from rooms applies the search and filters from the same signed-in account', async () => {
  const actor={...support,rol:'admin',empresa_id:'a'};
  const key='dp:property-list-return:'+actor.uid+':'+actor.empresa_id;
  const saved={key,text:'Hotel',inactive:true,filtersOpen:true,y:0};
  const dom=await openPage('propiedades.html','propiedades.js','?volver=habitaciones',actor,{
    mobile:true,restoreSession:{[key]:JSON.stringify(saved)}
  });
  try {
    const doc=dom.window.document;
    assert.equal(doc.querySelector('#filtroPropiedad').value,'Hotel');
    assert.equal(doc.querySelector('#verInactivas').checked,true);
    assert.equal(doc.querySelector('#mobilePropertyFilters').getAttribute('aria-expanded'),'true');
    assert.equal(dom.window.sessionStorage.getItem(key),null);
  } finally {dom.window.close();}
});

test('Reservas abre listado filtrable, detalle y acciones del superadmin', async () => {
  const dom = await openPage('dashboard.html','dashboard.js','#reservas',{...support,rol:'superadmin'});
  try {
    const q = selector => dom.window.document.querySelector(selector);
    assert.equal(q('#sidebar [data-nav-key="reservas"]').textContent.trim().endsWith('Reservas'),true);
    assert.equal(q('#sidebar [data-nav-key="nueva-reserva"]'),null);
    assert.equal(q('#bookingList').hidden,false);
    assert.equal(q('#dashboardCalendarContent').hidden,true);
    assert.match(q('#bookingRows').textContent,/Cliente/);
    for (const [id,value] of [['bookingStatus','cancelada'],['bookingStatus','confirmada'],['bookingProperty','pa']]) {
      q('#'+id).value=value;
      q('#'+id).dispatchEvent(new dom.window.Event('change'));
      assert.equal(Boolean(q('#bookingRows button')),value!=='cancelada');
    }
    q('#bookingRows button').click();
    assert.equal(q('#plannerReservationDetail').hidden,false);
    assert.ok(q('#plannerReservationDetail a[href="nueva_reserva.html?id=ra"]'));
    assert.ok(q('[data-cancel-detail-reservation="ra"]'));
  } finally {dom.window.close();}
});

test('Habitación y capacidad se validan antes de guardar y conservan el huésped', async () => {
  const dom=await openPage('nueva_reserva.html','nueva-reserva.js','',{...support,rol:'superadmin'});
  try {
    const q = selector => dom.window.document.querySelector(selector);
    q('#cliente').value='Ana';
    q('#propiedad_id').value='pa';
    q('#propiedad_id').dispatchEvent(new dom.window.Event('change'));
    await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(q('#unidad_id').required,true);
    q('#unidad_id').value='u1';
    q('#unidad_id').dispatchEvent(new dom.window.Event('change'));
    q('#huespedes').value='3';
    q('#huespedes').dispatchEvent(new dom.window.Event('input'));
    assert.equal(q('#capacityError').hidden,false);
    assert.equal(q('#huespedes').validity.rangeOverflow,true);
    assert.equal(q('#cliente').value,'Ana');
  } finally {dom.window.close();}
});

test('Reservas respeta fechas y carga el historial autorizado una sola vez',async()=>{
  const actor={...support,rol:'admin',empresa_id:'a'};
  const past={...reservation,id:'past',cliente:'María Núñez',fecha_inicio:'2020-02-28',fecha_fin:'2020-03-01',unidad_nombre:'Suite Azul'};
  const future={...reservation,id:'future',cliente:'Futuro',fecha_inicio:'2099-01-01',fecha_fin:'2099-01-02'};
  const dom=await openPage('dashboard.html','dashboard.js','#reservas',actor,{mobile:true,extraReservations:[
    past,future,{...past,id:'foreign',empresa_id:'b',cliente:'María ajena'},
    {...past,id:'closed',cliente:'Cancelada anterior',estado:'cancelada'}
  ]});
  try {
    const q=s=>dom.window.document.querySelector(s),rows=()=>q('#bookingRows').textContent;
    const search=value=>{q('#bookingQuery').value=value;q('#bookingQuery').dispatchEvent(new dom.window.Event('input'));};
    const reads=globalThis.__rolePage.reads.reservas;
    assert.ok(q('#bookingAdvanced').hidden);
    assert.match(rows(),/Cliente.*Futuro/s);
    assert.doesNotMatch(rows(),/María|Cancelada anterior/);
    q('[data-period=today]').click();
    assert.doesNotMatch(rows(),/Futuro/);
    search('maria');
    assert.doesNotMatch(rows(),/Núñez/);
    assert.equal(q('#bookingHistory').hidden,false);
    q('#bookingHistory').click();
    await new Promise(resolve=>setTimeout(resolve,30));
    assert.match(rows(),/Núñez.*2 noches/s);
    assert.doesNotMatch(rows(),/ajena/);
    search('suite azul');
    assert.match(rows(),/Núñez/);
    assert.doesNotMatch(rows(),/Cancelada anterior/);
    search('');
    assert.match(rows(),/Cliente/);
    q('[data-period=tomorrow]').click();
    assert.doesNotMatch(rows(),/Cliente/);
    q('#bookingClear').click();
    q('#bookingFilters').click();
    assert.equal(q('#bookingAdvanced').hidden,false);
    q('#bookingStatus').value='cancelada';
    q('#bookingStatus').dispatchEvent(new dom.window.Event('change'));
    assert.match(rows(),/Cancelada anterior/);
    assert.doesNotMatch(rows(),/Futuro/);
    assert.equal(globalThis.__rolePage.reads.reservas,reads+1);
    q('#bookingClear').click();
    const change=(field,date)=>{
      q(field).value=date;
      q(field).dispatchEvent(new dom.window.Event('change'));
    };
    change('#bookingFrom','2030-01-01');
    change('#bookingTo','2029-11-01');
    assert.equal(q('#bookingFrom').value,'2030-01-01');
    assert.equal(q('#bookingError').hidden,false);
    assert.equal(rows(),'');
    change('#bookingTo','2030-01-01');
    assert.equal(q('#bookingError').hidden,true);
    search('maria');
    assert.doesNotMatch(rows(),/Núñez/);
    q('#bookingClear').click();
    search('maria');
    q('[data-period=today]').click();
    assert.doesNotMatch(rows(),/Núñez/);
  }finally{dom.window.close();}
});

const ownerProfile = {...support,rol:'admin',empresa_id:'a'};
test('Inicio conserva cobros del día de salida y separa pendientes de los próximos siete días',async()=>{
  const relative=n=>isoLocal(new Date(today.getFullYear(),today.getMonth(),today.getDate()+n));
  const dom=await openPage('dashboard.html','dashboard.js','#inicio',ownerProfile,{mobile:true,extraReservations:[
    {...reservation,id:'out',cliente:'Sale hoy',fecha_inicio:relative(-2),fecha_fin:relative(0),estado:'pendiente de pago'},
    {...reservation,id:'new',cliente:'Futura',fecha_inicio:relative(6),fecha_fin:relative(8),estado:'pendiente'},
    {...reservation,id:'later',cliente:'Después',fecha_inicio:relative(7),fecha_fin:relative(8),estado:'pendiente'},
    {...reservation,id:'void',cliente:'Anulada',estado:'cancelada'}
  ]});
  try {
    const q=s=>dom.window.document.querySelector(s);
    assert.equal(q('#ownerPending').textContent,'2');
    assert.equal(q('#ownerDepartures').textContent,'1');
    assert.equal(q('#ownerPropertyField').hidden,true);
    assert.match(q('#ownerPayments').textContent,/Sale hoy/);
    assert.match(q('#ownerConfirmations').textContent,/Futura/);
    assert.doesNotMatch(q('#ownerOperations').textContent,/Después|Anulada/);
    q('[data-jump="ownerAttention"]').click();
    assert.equal(q('#ownerPayments').open,true);
    q('[data-jump="ownerOut"]').click();
    assert.ok(q('#ownerOut').contains(dom.window.document.activeElement));
    q('#ownerOut a').click();
    assert.match(q('#plannerReservationDetail').textContent,/Sale hoy/);
    q('[data-close-reservation-detail]').click();
    assert.equal(q('#plannerReservationDetail').hidden,true);
  }finally{dom.window.close();}
});

test('Inicio filtra sin lecturas extra, distingue bloqueos y no altera el alcance del propietario',async()=>{
  const dom=await openPage('dashboard.html','dashboard.js','#inicio',ownerProfile,{
    extraProperties:[{...property,id:'p2',nombre:'Sur'},{...property,id:'p3',empresa_id:'b',nombre:'Ajeno'}],
    extraUnits:{'propiedades/p2/unidades':[unit,{...unit,id:'u2'},{...unit,id:'u3'}]},
    extraReservations:[{...reservation,id:'maint',propiedad_id:'p2',estado:'mantenimiento'},
      {...reservation,id:'blk',propiedad_id:'p2',unidad_id:'u2',estado:'bloqueada'}]
  });
  try{
    const q=s=>dom.window.document.querySelector(s), reads=globalThis.__rolePage.reads;
    const before=reads.reservas;
    assert.doesNotMatch(q('#ownerProperty').textContent,/Ajeno/);
    assert.equal(q('#ownerReserved').textContent,'1');
    q('#ownerProperty').value='p2';
    q('#ownerProperty').dispatchEvent(new dom.window.Event('change'));
    assert.equal(q('#ownerArrivals').textContent,'0');
    assert.equal(q('#ownerReserved').textContent,'0');
    assert.equal(q('#ownerBlocked').textContent,'1');
    assert.equal(q('#ownerMaintenance').textContent,'1');
    assert.equal(q('#kpiDisponiblesHoy').textContent,'1');
    assert.equal(q('#kpiUnidades').textContent,'3');
    assert.equal(q('#ownerNewReservation').getAttribute('href'),'nueva_reserva.html?propiedad=p2');
    assert.equal(reads.reservas,before);
    q('#ownerRefresh').click();
    await new Promise(resolve=>setTimeout(resolve,30));
    assert.equal(reads.reservas,before+1);
    assert.equal(reads.propiedades,2);
    assert.equal(q('#ownerProperty').value,'p2');
    assert.match(q('#ownerUpdated').textContent,/\d\d:\d\d/);
    assert.deepEqual(globalThis.__rolePage.writes,[]);
  }finally{dom.window.close();}
});

test('Inicio prioriza configurar habitaciones y ofrece alta manual sólo sin catálogo',async()=>{
  for(const units of [[],[{...unit,activa:false}]]){
    const dom=await openPage('dashboard.html','dashboard.js','#inicio',ownerProfile,{emptyReservations:true,extraUnits:{'propiedades/pa/unidades':units}});
    try{
      assert.equal(document.querySelector('#ownerNewReservation').hidden,true);
      assert.equal(document.querySelector('#ownerManual').hidden,units.length>0);
      assert.equal(document.querySelector('#dashboardEmpty').hidden,false);
    }finally{dom.window.close();}
  }
});

test('Inicio actualiza inventario y agenda al volver y al cambiar el día local',async t=>{
  const noon=new Date(today.getFullYear(),today.getMonth(),today.getDate(),12);
  t.mock.timers.enable({apis:['Date'],now:noon.getTime()});
  let midnight;
  const dom=await openPage('dashboard.html','dashboard.js','#inicio',ownerProfile,{
    onTimer(fn,delay){if(delay===12*3600000+1000)midnight=fn;}
  });
  try{
    const doc=dom.window.document;
    Object.defineProperty(doc,'visibilityState',{value:'visible',configurable:true});
    const reads=globalThis.__rolePage.reads;
    assert.equal(doc.querySelector('#ownerArrivals').textContent,'1');
    doc.dispatchEvent(new dom.window.Event('visibilitychange'));
    await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(reads.reservas,2);
    assert.equal(reads.propiedades,2);
    assert.equal(typeof midnight,'function');
    t.mock.timers.setTime(new Date(noon.getFullYear(),noon.getMonth(),noon.getDate()+1,0,0,1).getTime());
    midnight();
    await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(reads.reservas,3);
    assert.equal(doc.querySelector('#ownerArrivals').textContent,'0');
    assert.equal(doc.querySelector('#ownerDepartures').textContent,'1');
    assert.equal(doc.querySelector('#kpiDisponiblesHoy').textContent,'1');
  }finally{dom.window.close();}
});

test('Alojamientos de superadmin concentra los datos técnicos en opciones y mantiene la búsqueda y el estado',async()=>{
  const dom=await openPage('propiedades.html','propiedades.js','',{...support,rol:'superadmin'},{
    extraProperties:[{...property,id:'otra-id',nombre:'Sur',empresa_id:'otra-empresa',codigo:'PRO-984',activo:false}]
  });
  try{
    const {document:doc,Event}=dom.window;
    const q=selector=>doc.querySelector(selector);
    assert.equal(q('#topbar h2').textContent,'Alojamientos');
    assert.equal(q('#topbar .inventory-home-link, #propertyList h3, #propertyList table'),null);
    assert.equal(q('#mobilePropertyList li .btnEditProperty'),null);
    assert.match(q('#mobilePropertyList').textContent,/14:00.*10:00/s);
    q('#verInactivas').click();
    assert.equal(q('#propertyListCount').textContent,'2 alojamientos');
    q('#filtroPropiedad').value='PRO-984';
    q('#filtroPropiedad').dispatchEvent(new Event('input'));
    assert.equal(q('#propertyListCount').textContent,'1 alojamiento');
    assert.doesNotMatch(q('#mobilePropertyList').textContent,/PRO-984|otra-id|otra-empresa/);
    const opener=q('[data-property-options="otra-id"]');
    opener.click();
    const sheet=q('#propertyOptionsSheet');
    assert.equal(sheet.open,true);
    for(const value of ['PRO-984','otra-empresa','otra-id']) assert.ok(sheet.textContent.includes(value));
    assert.equal(sheet.querySelector('.btnPropertyState'),null);
    q('#propertyOptionsClose').click();
    await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(sheet.open,false);
    assert.equal(doc.activeElement,opener);
    assert.deepEqual(globalThis.__rolePage.writes,[]);
    q('#filtroPropiedad').value='no-existe';
    q('#filtroPropiedad').dispatchEvent(new Event('input'));
    assert.match(q('#mobilePropertyList').textContent,/No hay alojamientos/);
  }finally{dom.window.close();}
});

test('superadmin conserva las tres vistas de Inicio y separa el calendario de Reservas', async()=>{
  for (const mobile of [false,true]) {
    const dom=await openPage('dashboard.html','dashboard.js','#inicio',{...support,rol:'superadmin'},{mobile});
    try {
      const q=selector=>dom.window.document.querySelector(selector);
      for (const [hash,section,tab,view] of [
        ['#calendario','dashboardCalendarContent','dashboard','calendario'],
        ['#actividad','superadminSummarySection','dashboard','actividad'],
        ['#inicio','dashboardOverview','dashboard','inicio'],
        ['#reservas','bookingList','reservas',null],
        ['#reservas-calendario','dashboardCalendarContent','reservas',null],
        ['#calendario','dashboardCalendarContent','dashboard','calendario']
      ]) {
        dom.window.location.hash=hash;
        dom.window.dispatchEvent(new dom.window.HashChangeEvent('hashchange'));
        assert.equal(q('#'+section).hidden,false);
        assert.equal(q('#dashboardViews').hidden,!view);
        assert.equal(q('#bookingViews').hidden,Boolean(view));
        assert.equal(q('#sidebar [data-nav-key="'+tab+'"]').getAttribute('aria-current'),'page');
        if (view) {
          assert.equal(q('#dashboardViews [aria-current="page"]').dataset.dashboardView,view);
          assert.equal(q('#dashboardViews').querySelectorAll('a:not([hidden])').length,3);
        } else {
          assert.equal(q('#bookingViews [aria-current="page"]').hash,hash);
        }
      }
    } finally {dom.window.close();}
  }
});

test('opciones administrativas por rol y estado en escritorio y móvil',async()=>{
  for(const mobile of [false,true]) {
    for(const [role,expected] of [['superadmin',['suspendido','archivado']],['admin',[]],['soporte',[]]]) {
      const dom=await openPage('propiedades.html','propiedades.js','',{...support,rol:role,empresa_id:role==='admin'?'a':''},{mobile});
      try {
        const d=dom.window.document;
        if(role==='superadmin') d.querySelector('[data-property-options="pa"]').click();
        const container=role==='superadmin'?d.querySelector('#propertyOptionsSheet'):d.querySelector('#propiedadesBody');
        assert.deepEqual([...container.querySelectorAll('.btnPropertyAdministrative')].map(x=>x.dataset.next),expected);
        if(role==='superadmin') assert.equal(container.querySelector('.btnEditProperty'),null);
      }finally{dom.window.close();}
    }
    const dom=await openPage('propiedades.html','propiedades.js','',{...support,rol:'superadmin'},{mobile,extraProperties:[
      {...property,id:'suspended',estado_administrativo:'suspendido',activo:true},
      {...property,id:'archived',estado_administrativo:'archivado',activo:true},
      {...property,id:'retired',estado_administrativo:'retirado',activo:true}
    ]});
    try{
      const d=dom.window.document;d.querySelector('#verInactivas').click();
      for(const [id,expected] of [['suspended',['normal','archivado']],['archived',['retirado']],['retired',[]]]) {
        d.querySelector('[data-property-options="'+id+'"]').click();
        assert.deepEqual([...d.querySelectorAll('#propertyOptionsSheet .btnPropertyAdministrative')].map(x=>x.dataset.next),expected);
        d.querySelector('#propertyOptionsClose').click();
      }
    }finally{dom.window.close();}
  }
});

test('company identity is shown in desktop and mobile headers without displaying technical IDs', async()=>{
  const companyId='empresa-'+'a'.repeat(64);
  const companyName='Posada <del Lago> & Spa';
  for (const mobile of [false,true]) {
    for (const rol of ['admin','recepcion','superadmin','soporte']) {
      const local=['admin','recepcion'].includes(rol);
      const actor={...support,rol,empresa_id:local?companyId:''};
      const dom=await openPage('dashboard.html','dashboard.js','#inicio',actor,{mobile,emptyInventory:true,companyRecord:{activo:true,nombre:companyName}});
      try {
        const doc=dom.window.document;
        assert.equal(doc.querySelector('.company-context-label')?.textContent,local?companyName:undefined);
        assert.equal(doc.querySelector('.sidebar-user-company')?.textContent,local?'Empresa: '+companyName:undefined);
        assert.ok(!doc.querySelector('.sidebar-user').textContent.includes(companyId));
        assert.equal(globalThis.__rolePage.writes.length,0);
      } finally {dom.window.close();}
    }
  }
});

test('direct accommodation onboarding opens a blank form only for administrators on desktop and mobile',async()=>{
  for(const mobile of [false,true]){
    for(const rol of ['admin','superadmin','soporte']){
      const actor={...support,rol,empresa_id:rol==='admin'?'a':''};
      const dom=await openPage('propiedades.html','propiedades.js','?nuevo=1',actor,{mobile,emptyInventory:true});
      try{
        const doc=dom.window.document;
        assert.equal(doc.querySelector('#propertyEditor').hidden,rol!=='admin');
        assert.equal(doc.querySelector('#propertyList').hidden,rol==='admin');
        if(rol==='admin'){
          assert.equal(doc.querySelector('[name="nombre"]').value,'');
          assert.equal(dom.window.location.search,'');
          doc.querySelector('#btnCancelarEdicionPropiedad').click();
          assert.equal(doc.querySelector('#propertyList').hidden,false);
        }
        assert.equal(globalThis.__rolePage.writes.length,0);
      }finally{dom.window.close();}
    }
  }
});
