import { before, beforeEach, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import * as firestore from 'firebase/firestore';
import { doc, setDoc, updateDoc, getDoc, getDocs, collection, query, where, deleteDoc, writeBatch, setLogLevel, serverTimestamp } from 'firebase/firestore';

// Permission-denied is expected in negative cases; failed assertions still surface.
setLogLevel('silent');

let env;
const profile = (uid, rol, empresa_id = 'a', extra = {}) => ({
  uid, nombre:uid, email:`${uid}@example.com`, email_normalizado:`${uid}@example.com`,
  rol, empresa_id, propiedad_id:'pa', propiedad_ids:['pa'], activo:true, eliminado:false,
  estado_registro:'activo', ...extra
});
const property = empresa_id => ({empresa_id,nombre:'Hotel',codigo:'H',activo:true});
const reservation = (empresa_id = 'a', propiedad_id = 'pa') => ({
  empresa_id, propiedad_id, cliente:'Cliente', unidad_id:'u1', unidad:'101', unidad_key:'u1',
  fecha_inicio:'2026-11-22',fecha_fin:'2026-11-23',estado:'confirmada',huespedes:1,total:100,
  observaciones:'',capacidad_unidad:2
});
const dbFor = uid => env.authenticatedContext(uid,{email:`${uid}@example.com`,email_verified:true,auth_time:Math.floor(Date.now()/1000)}).firestore();
before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Ejecutar con npm run test:rules; nunca usar producción.');
  const [host,port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  env = await initializeTestEnvironment({projectId:'demo-mialojamiento',firestore:{host,port:Number(port),rules:await readFile('firestore.rules','utf8')}});
});
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    for (const p of [profile('root','superadmin',''),profile('admin','admin'),profile('support','soporte',''),profile('desk','recepcion'),profile('inactive','admin','a',{activo:false}),profile('deleted','recepcion','a',{eliminado:true})]) {
      await setDoc(doc(db,'usuarios',p.uid),p);
      await setDoc(doc(db,'usuarios_auth',p.uid),{...p,usuario_id:p.uid});
    }
    await setDoc(doc(db,'propiedades','pa'),property('a'));
    await setDoc(doc(db,'propiedades','pb'),property('b'));
    await setDoc(doc(db,'propiedades','pa','unidades','u1'),{codigo:'101',nombre:'101',capacidad_max:2,capacidad_adultos:2,capacidad_ninos:0,activa:true});
    await setDoc(doc(db,'propiedades','pb','unidades','u1'),{codigo:'101',nombre:'101',capacidad_max:2,capacidad_adultos:2,capacidad_ninos:0,activa:true});
    await setDoc(doc(db,'reservas','ra'),reservation());
    await setDoc(doc(db,'reservas','rb'),reservation('b','pb'));
    await setDoc(doc(db,'reserva_ocupacion','pa__u1__2026-11-22'),{reserva_id:'ra',propiedad_id:'pa',unidad_key:'u1',fecha:'2026-11-22',estado:'confirmada'});
  });
});
after(async () => { await env?.cleanup(); });

test('support can query business data globally but cannot enumerate identity mirrors',async()=>{
  const db=dbFor('support');
  for (const path of ['usuarios','propiedades','reservas']) await assertSucceeds(getDocs(collection(db,path)));
  await assertSucceeds(getDocs(collection(db,'propiedades','pa','unidades')));
  await assertFails(getDocs(collection(db,'usuarios_auth')));
});
test('support edits only allowlisted fields, rejecting mixed and destructive writes',async()=>{
  const db=dbFor('support');
  await assertSucceeds(updateDoc(doc(db,'reservas','rb'),{observaciones:'Revisado'}));
  await assertFails(updateDoc(doc(db,'propiedades','pb'),{telefono:'123',email_contacto:'hotel@example.com',observaciones_internas:'Nota'}));
  for (const patch of [{observaciones:'Nota',total:0},{estado:'cancelada'},{empresa_id:'a'},{fecha_fin:'2026-11-24'},{observaciones:123}]) await assertFails(updateDoc(doc(db,'reservas','rb'),patch));
  await assertFails(updateDoc(doc(db,'usuarios','desk'),{nombre:'Otro'}));
  await assertFails(setDoc(doc(db,'reservas','new'),reservation()));
  await assertFails(deleteDoc(doc(db,'reservas','ra')));
  await assertFails(deleteDoc(doc(db,'reserva_ocupacion','pa__u1__2026-11-22')));
});
test('admin cannot promote any identity or tamper with canonical or mirror global roles',async()=>{
  const db=dbFor('admin');
  for (const rol of ['superadmin','soporte']) {
    await assertFails(updateDoc(doc(db,'usuarios','admin'),{rol}));
    await assertFails(updateDoc(doc(db,'usuarios_auth','admin'),{rol}));
    await assertFails(setDoc(doc(db,'usuarios','new'),profile('new',rol)));
  }
  await assertFails(updateDoc(doc(db,'usuarios','root'),{nombre:'Ataque',empresa_id:'a'}));
  await assertFails(updateDoc(doc(db,'usuarios_auth','root'),{rol:'admin',empresa_id:'a'}));
});
test('admin remains scoped on both existing and resulting company and property',async()=>{
  const db=dbFor('admin');
  await assertSucceeds(getDocs(query(collection(db,'reservas'),where('empresa_id','==','a'))));
  await assertFails(getDocs(collection(db,'reservas')));
  await assertFails(setDoc(doc(db,'propiedades','foreign'),property('b')));
  await assertFails(setDoc(doc(db,'usuarios','foreign'),profile('foreign','admin','b')));
  await assertFails(updateDoc(doc(db,'propiedades','pa'),{empresa_id:'b'}));
  await assertFails(updateDoc(doc(db,'reservas','rb'),{empresa_id:'a',propiedad_id:'pa'}));
  await assertFails(updateDoc(doc(db,'reservas','ra'),{propiedad_id:'pb'}));
  await assertSucceeds(updateDoc(doc(db,'reservas','ra'),{observaciones:'OK'}));
});
test('disabled users cannot access business data even with stale active mirrors',async()=>{
  await env.withSecurityRulesDisabled(async context=>{
    await updateDoc(doc(context.firestore(),'usuarios_auth','inactive'),{activo:true});
    await updateDoc(doc(context.firestore(),'usuarios_auth','deleted'),{eliminado:false});
  });
  for (const uid of ['inactive','deleted']) {
    const db=dbFor(uid);
    await assertFails(getDoc(doc(db,'propiedades','pa')));
    await assertFails(updateDoc(doc(db,'usuarios',uid),{activo:true,eliminado:false}));
    await assertFails(updateDoc(doc(db,'usuarios_auth',uid),{activo:true,eliminado:false}));
  }
});
test('self repair cannot expand assigned properties, bind another UID or change identity email',async()=>{
  const db=dbFor('desk');
  await assertFails(updateDoc(doc(db,'usuarios','desk'),{propiedad_ids:['pa','pb']}));
  await assertFails(updateDoc(doc(db,'usuarios_auth','desk'),{propiedad_ids:['pa','pb']}));
  await assertFails(updateDoc(doc(db,'usuarios','desk'),{uid:'other'}));
  await assertFails(updateDoc(doc(db,'usuarios','desk'),{email_normalizado:'other@example.com'}));
  await assertSucceeds(updateDoc(doc(db,'usuarios','desk'),{estado_registro:'activo'}));
});
test('superadmin has global functional control but active superadmins cannot be demoted or disabled',async()=>{
  const db=dbFor('root');
  await assertSucceeds(getDocs(collection(db,'usuarios')));
  await assertSucceeds(setDoc(doc(db,'usuarios','new'),profile('new','soporte','')));
  await assertSucceeds(setDoc(doc(db,'reservas','new'),reservation('b','pb')));
  await assertFails(updateDoc(doc(db,'usuarios','root'),{rol:'admin'}));
  await assertFails(updateDoc(doc(db,'usuarios','root'),{activo:false}));
  await assertFails(updateDoc(doc(db,'usuarios','root'),{uid:'replacement'}));
});
test('business records are never physically deleted, including units and by superadmin',async()=>{
  const db=dbFor('root');
  for (const path of [['usuarios','desk'],['propiedades','pa'],['propiedades','pa','unidades','u1'],['reservas','ra']]) await assertFails(deleteDoc(doc(db,...path)));
  await assertFails(updateDoc(doc(db,'propiedades','pa','unidades','u1'),{activa:false}));
  await assertSucceeds(updateDoc(doc(dbFor('admin'),'propiedades','pa','unidades','u1'),{activa:false}));
});
test('occupancy locks cannot be deleted or stolen while reservation stays active',async()=>{
  const db=dbFor('desk');
  await assertFails(deleteDoc(doc(db,'reserva_ocupacion','pa__u1__2026-11-22')));
  await assertFails(updateDoc(doc(db,'reserva_ocupacion','pa__u1__2026-11-22'),{reserva_id:'rb'}));
  const batch=writeBatch(db);
  batch.update(doc(db,'reservas','ra'),{estado:'cancelada'});
  batch.delete(doc(db,'reserva_ocupacion','pa__u1__2026-11-22'));
  await assertSucceeds(batch.commit());
  await assertSucceeds(getDoc(doc(db,'reservas','ra')));
});
test('invited user can bind own UID and create matching identity docs without changing scope',async()=>{
  const pending=profile('invite','recepcion','a',{uid:'',estado_registro:'pendiente_auth'});
  await env.withSecurityRulesDisabled(context=>setDoc(doc(context.firestore(),'usuarios','invited'),pending));
  const db=dbFor('invite');
  await assertSucceeds(getDoc(doc(db,'usuarios','invited')));
  await assertSucceeds(updateDoc(doc(db,'usuarios','invited'),{uid:'invite',estado_registro:'activo',email_normalizado:'invite@example.com'}));
  const data={...pending,uid:'invite',estado_registro:'activo',usuario_id:'invited'};
  await assertSucceeds(setDoc(doc(db,'usuarios_auth','invite'),data));
  await assertFails(setDoc(doc(db,'usuarios_auth','invite'),{...data,rol:'superadmin'}));
});

test('admin can create and edit local users and synchronize matching identity documents',async()=>{
  const db=dbFor('admin');
  const p=profile('newdesk','recepcion');
  await assertSucceeds(setDoc(doc(db,'usuarios','newdesk'),p));
  await assertSucceeds(updateDoc(doc(db,'usuarios','desk'),{nombre:'Recepción actualizada'}));
  await assertSucceeds(setDoc(doc(db,'usuarios_auth','newdesk'),{...p,usuario_id:'newdesk'}));
  await assertSucceeds(setDoc(doc(db,'email_index',p.email),{...p,usuario_id:'newdesk'}));
  await assertSucceeds(updateDoc(doc(db,'usuarios','newdesk'),{activo:false,eliminado:true}));
  await assertSucceeds(updateDoc(doc(db,'usuarios_auth','newdesk'),{activo:false,eliminado:true}));
});
test('reception queries reservations within both its company and assigned property',async()=>{
  const db=dbFor('desk');
  await assertSucceeds(getDocs(query(collection(db,'reservas'),where('propiedad_id','==','pa'),where('empresa_id','==','a'))));
  await assertFails(getDoc(doc(db,'reservas','rb')));
});

async function realHelpers(db, uid) {
  globalThis.__rulesSdk = {...firestore,db,auth:{currentUser:{uid}},authReady:Promise.resolve(),onAuthStateChanged:()=>{},signOut:async()=>{}};
  const sdk = 'export const {' + ['auth','authReady','db','collection','doc','getDoc','getDocs','setDoc','addDoc','updateDoc','deleteDoc','query','where','orderBy','limit','serverTimestamp','writeBatch','runTransaction','onAuthStateChanged','signOut'].join(',') + '}=globalThis.__rulesSdk;';
  const uri = s => `data:text/javascript;base64,${Buffer.from(s).toString('base64')}`;
  const source = (await readFile('js/app-helpers.js','utf8')).replace("'./firebase-config.js'",JSON.stringify(uri(sdk+`\n// ${uid}`)));
  return import(uri(source));
}
test('real user onboarding creates the pending profile and matching email index in one batch',async()=>{
  const db=dbFor('admin');
  const helpers=await realHelpers(db,'admin');
  const pending=profile('invited-batch','recepcion','a',{uid:'',estado_registro:'pendiente_auth'});
  const id=await assertSucceeds(helpers.createUserWithSupportDocs(pending));
  const saved=(await getDoc(doc(db,'usuarios',id))).data();
  const index=(await getDoc(doc(db,'email_index',pending.email))).data();
  if (saved.uid !== '' || saved.estado_registro !== 'pendiente_auth' || index.usuario_id !== id || index.empresa_id !== 'a')
    throw new Error('El perfil y el índice de la cuenta pendiente tienen que coincidir.');
});
test('real reservation helpers create, reschedule and cancel atomically without deleting history',async()=>{
  const db=dbFor('desk');
  const helpers=await realHelpers(db,'desk');
  const start = helpers.addDaysISO(helpers.todayISO(), 2);
  const middle = helpers.addDaysISO(start, 1);
  const end = helpers.addDaysISO(middle, 1);
  const id=await helpers.saveReservationWithLocks({...reservation(),fecha_inicio:start,fecha_fin:middle});
  await assertSucceeds(getDoc(doc(db,'reserva_ocupacion','pa__u1__'+start)));
  const desk = profile('desk','recepcion');
  const unit = {id:'u1',codigo:'1'};
  const conflicts = async (arrival,departure,editingId) => helpers.hasReservationConflict({
    reservations:await helpers.listReservationsForAvailability(desk,'pa'), propertyId:'pa',
    unit, arrival, departure, editingId
  });
  if(!await conflicts(start,middle) || await conflicts(start,middle,id))
    throw new Error('Debe indicar ocupación, excepto al editar la misma reserva.');
  const opened=await helpers.getReservationById(id);
  await helpers.saveReservationWithLocks({...reservation(),fecha_inicio:middle,fecha_fin:end,total:143.50,pagado:40},id,opened);
  await assert.rejects(helpers.saveReservationWithLocks({...reservation(),fecha_inicio:start,fecha_fin:end},id,opened),/La reserva cambió/);
  await assert.rejects(helpers.deleteReservationWithLocks(id,opened),/La reserva cambió/);
  const edited=await helpers.getReservationById(id);
  assert.equal(edited.total,143.5);
  assert.equal(edited.historial.length,2);
  const yesterday=helpers.addDaysISO(helpers.todayISO(),-1);
  helpers.validateReservationData({...edited,fecha_inicio:yesterday,fecha_fin:middle},{existingReservation:{...edited,fecha_inicio:yesterday}});
  if(await conflicts(start,middle) || !await conflicts(middle,end))
    throw new Error('La edición debe liberar las noches anteriores y ocupar las nuevas.');
  await helpers.deleteReservationWithLocks(id);
  if(await conflicts(middle,end)) throw new Error('La cancelación debe liberar las noches.');
  const saved=await getDoc(doc(db,'reservas',id));
  if(!saved.exists() || saved.data().estado !== 'cancelada') throw new Error('La cancelación debe conservar el documento.');
});
test('pago parcial: acepta mapas reordenados, detecta datos distintos y conserva el bloqueo',async()=>{
  const db=dbFor('admin');
  const helpers=await realHelpers(db,'admin-payment');
  const start=helpers.addDaysISO(helpers.todayISO(), 3);
  const payload={...reservation(),fecha_inicio:start,fecha_fin:helpers.addDaysISO(start,1),
    estado:'pendiente de pago',tarifa:150,total:150,pagado:0};
  const id=await helpers.saveReservationWithLocks(payload);
  const original=await helpers.getReservationById(id);
  const reordered={...original,historial:original.historial.map(entry=>Object.fromEntries(Object.entries(entry).reverse()))};
  await helpers.saveReservationWithLocks({...payload,pagado:20,medio:'Efectivo'},id,reordered);
  const paid=await helpers.getReservationById(id);
  assert.equal(paid.total-paid.pagado,130);
  assert.equal(paid.medio,'Efectivo');
  assert.equal(paid.historial.length,2);
  const rejectSave=expected=>assert.rejects(helpers.saveReservationWithLocks(payload,id,expected),/La reserva cambió/);
  await rejectSave(original);
  await rejectSave({...paid,historial:paid.historial.map(entry=>({...entry,actor:'Cambio real'}))});
  await rejectSave({...paid,historial:[...paid.historial].reverse()});
  const changedTime=new firestore.Timestamp(paid.updated_at.seconds, (paid.updated_at.nanoseconds+1000)%1000000000);
  await rejectSave({...paid,updated_at:changedTime});
  await updateDoc(doc(db,'reservas',id),{pagado:50});
  await rejectSave(paid);
  await assert.rejects(helpers.deleteReservationWithLocks(id,paid),/La reserva cambió/);
  assert.equal((await helpers.getReservationById(id)).pagado,50);
  const lock=doc(db,'reserva_ocupacion','pa__u1__'+start);
  assert.equal((await getDoc(lock)).data().reserva_id,id);
  const latest=await helpers.getReservationById(id);
  latest.historial=latest.historial.map(entry=>Object.fromEntries(Object.entries(entry).reverse()));
  await helpers.deleteReservationWithLocks(id,latest);
  assert.equal((await helpers.getReservationById(id)).estado,'cancelada');
  assert.equal((await getDoc(lock)).exists(),false);
});
test('real discovery and repair preserve legacy property assignment without requiring an index',async()=>{
  const pending=profile('legacy','recepcion');
  delete pending.uid;
  delete pending.propiedad_ids;
  delete pending.email_normalizado;
  delete pending.eliminado;
  pending.estado_registro='pendiente_auth';
  await env.withSecurityRulesDisabled(context=>setDoc(doc(context.firestore(),'usuarios','legacy-id'),pending));
  const db=dbFor('legacy');
  const helpers=await realHelpers(db,'legacy');
  const candidate=await helpers.findUserCandidateByEmail('legacy@example.com');
  if(candidate?.id !== 'legacy-id') throw new Error('El invitado debe descubrir su perfil sin conocer el ID.');
  const resolved=await helpers.resolveProfileFromAuthenticatedUser({uid:'legacy',email:'legacy@example.com',emailVerified:true});
  if(resolved?.id !== 'legacy-id') throw new Error('El invitado legacy debe activar su perfil.');
  const p=(await getDoc(doc(db,'usuarios','legacy-id'))).data();
  if(p.uid !== 'legacy' || p.propiedad_id !== 'pa' || p.propiedad_ids !== undefined) throw new Error('La reparación no debe reescribir asignaciones.');
  await assertSucceeds(getDoc(doc(db,'propiedades','pa')));
});
test('existing UID and email mappings cannot be redirected to another canonical profile',async()=>{
  const db=dbFor('admin');
  const duplicate=profile('desk','admin');
  await assertSucceeds(setDoc(doc(db,'usuarios','duplicate'),duplicate));
  await assertFails(setDoc(doc(db,'usuarios_auth','desk'),{...duplicate,usuario_id:'duplicate'}));
});
test('twenty property assignments can be administered without exceeding rule evaluation limits',async()=>{
  const db=dbFor('admin');
  const propiedad_ids=['pa',...Array.from({length:19},(_,i)=>`p${i}`)];
  await assertSucceeds(updateDoc(doc(db,'usuarios','desk'),{propiedad_ids}));
  await assertSucceeds(updateDoc(doc(db,'usuarios_auth','desk'),{propiedad_ids}));
});
test('invited superadmin can activate its preassigned role without creating another account',async()=>{
  await env.withSecurityRulesDisabled(context=>setDoc(doc(context.firestore(),'usuarios','invited-root'),profile('newroot','superadmin','',{uid:'',estado_registro:'pendiente_auth'})));
  const db=dbFor('newroot');
  await assertSucceeds(updateDoc(doc(db,'usuarios','invited-root'),{uid:'newroot',estado_registro:'activo'}));
});
test('legacy empty property assignment does not block superadmin profile repair',async()=>{
  await env.withSecurityRulesDisabled(context=>updateDoc(doc(context.firestore(),'usuarios','root'),{propiedad_id:'',propiedad_ids:['']}));
  const db=dbFor('root');
  const helpers=await realHelpers(db,'root');
  const resolved=await helpers.resolveProfileFromAuthenticatedUser({uid:'root',email:'root@example.com'});
  if(resolved?.rol!=='superadmin') throw new Error('El superadmin debe conservar acceso con asignación legacy vacía.');
  await assertSucceeds(getDocs(collection(db,'propiedades')));
  const canonical=(await getDoc(doc(db,'usuarios','root'))).data();
  if(canonical.propiedad_ids.length!==1 || canonical.propiedad_ids[0]!=='') throw new Error('No se deben modificar asignaciones canónicas para reparar el espejo.');
});

test('las fotos aprobadas son públicas y la autorización queda privada', async () => {
  const root = dbFor('root');
  const publicDb = env.unauthenticatedContext().firestore();
  const path = ['fotos_directorio', 'node-123'];
  const image = {
    imagen: 'https://example.com/photo.jpg',
    fuente: 'https://example.com/license',
    credito: 'Autor de ejemplo',
    licencia: 'CC BY 4.0'
  };
  await assertFails(setDoc(doc(root, ...path), image));
  await assertFails(setDoc(doc(dbFor('admin'), ...path), image));
  const publish = writeBatch(root);
  publish.set(doc(root, ...path), image);
  publish.set(doc(root, ...path, 'editorial', 'permiso'), {referencia: 'Permiso de ejemplo'});
  await assertSucceeds(publish.commit());
  await assertSucceeds(getDoc(doc(publicDb, ...path)));
  await assertFails(getDocs(collection(publicDb, 'fotos_directorio')));
  await assertFails(getDoc(doc(publicDb, ...path, 'editorial', 'permiso')));
  await assertSucceeds(getDoc(doc(root, ...path, 'editorial', 'permiso')));
  await assertFails(updateDoc(doc(root, ...path), {referencia: 'dato privado'}));
  await assertFails(updateDoc(doc(root, ...path), {imagen: 'javascript:alert(1)'}));
  await assertFails(deleteDoc(doc(dbFor('admin'), ...path)));
  await assertSucceeds(deleteDoc(doc(root, ...path)));
});

test('el límite público admite un turno y rechaza otro inmediato', async () => {
  const db = env.unauthenticatedContext().firestore();
  const gate = doc(db, 'limite_busqueda_publica', 'nominatim');
  await assertFails(setDoc(gate, {ultimo: new Date(0)}));
  await assertSucceeds(setDoc(gate, {ultimo: firestore.serverTimestamp()}));
  await assertFails(setDoc(gate, {ultimo: firestore.serverTimestamp()}));
  await assertFails(getDoc(gate));
  await assertFails(setDoc(doc(db, 'limite_busqueda_publica', 'otro'), {ultimo: firestore.serverTimestamp()}));
});

test('app prevents unit deactivation with upcoming stays and rejects stale new bookings after deactivation', async () => {
  const db = dbFor('admin');
  const helpers = await realHelpers(db,'admin-unit');
  const unit = {id:'u1',nombre:'101',codigo:'101'};
  const actor = profile('admin','admin');
  const roomRef = doc(db,'propiedades','pa','unidades','u1');
  const start = helpers.addDaysISO(helpers.todayISO(), 2);
  const end = helpers.addDaysISO(start, 2);
  const next = {...reservation(),fecha_inicio:start,fecha_fin:end};
  const id = await helpers.saveReservationWithLocks(next);
  await assert.rejects(helpers.deletePropertyUnit(actor,'pa',unit), /reservas o bloqueos/);
  if (!(await getDoc(roomRef)).data().activa) throw new Error('La unidad no debía desactivarse.');
  await helpers.deleteReservationWithLocks(id);
  await helpers.deletePropertyUnit(actor,'pa',unit);
  if ((await getDoc(roomRef)).data().activa) throw new Error('La unidad podía desactivarse una vez cancelada la estancia.');
  let failure;
  try { await helpers.saveReservationWithLocks(next); } catch (error) { failure = error; }
  if (!/inactiva/.test(failure?.message || '')) throw new Error('Una pantalla de reservas desactualizada no debe permitir reservar esta unidad.');
});

test('owner date window reads only overlapping company reservations including checkout today for Inicio', async () => {
  const admin = profile('admin','admin');
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    for (const [id, company, first, last] of [
      ['cross', 'a', '2030-01-29', '2030-02-03'],
      ['checkout', 'a', '2030-01-30', '2030-02-01'],
      ['after', 'a', '2030-02-08', '2030-02-10'],
      ['before', 'a', '2029-01-01', '2029-01-02'],
      ['other', 'b', '2030-02-02', '2030-02-03'],
    ]) await setDoc(doc(db,'reservas',id),{...reservation(company, company==='a'?'pa':'pb'),fecha_inicio:first,fecha_fin:last});
  });
  const helpers = await realHelpers(dbFor('admin'),'admin-window');
  const range = {startISO:'2030-02-01',endISO:'2030-02-08'};
  const ids = async options => (await helpers.listOwnerReservationsForRange(admin,{...range,...options})).map(r=>r.id).sort();
  assert.deepEqual(await ids({}),['cross']);
  assert.deepEqual(await ids({includeDeparturesOnStart:true}),['checkout','cross']);
});

test('pending administrator cannot access any company until superadmin atomically assigns one', async () => {
  const pending = profile('pending-company','admin','',{activo:false,propiedad_id:'',propiedad_ids:[]});
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db,'usuarios',pending.uid),pending);
    await setDoc(doc(db,'usuarios_auth',pending.uid),{...pending,usuario_id:pending.uid});
    await setDoc(doc(db,'email_index',pending.email),{...pending,usuario_id:pending.uid});
  });
  const pendingDb = dbFor(pending.uid);
  await assertFails(getDoc(doc(pendingDb,'propiedades','pa')));
  await assertFails(getDoc(doc(pendingDb,'propiedades','pb')));
  await assertFails(updateDoc(doc(pendingDb,'usuarios',pending.uid),{activo:true,empresa_id:'a'}));
  const root = dbFor('root');
  await assertFails(updateDoc(doc(root,'usuarios',pending.uid),{activo:true}));
  await assertFails(updateDoc(doc(dbFor('admin'),'usuarios',pending.uid),{activo:true,empresa_id:'a'}));
  await assertFails(updateDoc(doc(root,'usuarios',pending.uid),{activo:true,empresa_id:'a'}));
  const helpers = await realHelpers(root,'root-assignment');
  await assert.rejects(helpers.assignCompanyAndActivatePendingAdmin({...profile('root','superadmin',''),id:'root'}, {...pending,id:pending.uid}, {id:'a',source:{collection:'propiedades',id:'pa'}}));
  await assertSucceeds(helpers.assignCompanyAndActivatePendingAdmin(
    {...profile('root','superadmin',''),id:'root'},
    {...pending,id:pending.uid},
    {nombre:'Nueva empresa pendiente'}
  ));
  const companyId=(await getDoc(doc(root,'usuarios',pending.uid))).data().empresa_id;
  assert.match(companyId,/^empresa-/);
  for (const path of [
    ['usuarios',pending.uid],['usuarios_auth',pending.uid],['email_index',pending.email]
  ]) {
    const record = (await getDoc(doc(root,...path))).data();
    assert.equal(record.activo,true);
    assert.equal(record.empresa_id,companyId);
    assert.equal(record.rol,'admin');
  }
  await assertFails(getDoc(doc(pendingDb,'propiedades','pa')));
  await assertFails(getDoc(doc(pendingDb,'propiedades','pb')));
  await assertFails(getDoc(doc(pendingDb,'reservas','ra')));
  await assertFails(getDoc(doc(pendingDb,'reservas','rb')));
});

test('a pending email must be verified before binding, and an expired auth session cannot access business data',async()=>{
  const pending=profile('unverified','admin','a',{uid:'',estado_registro:'pendiente_auth'});
  await env.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),'usuarios','not-yet-verified'),pending));
  const unverified=env.authenticatedContext('unverified',{email:pending.email,email_verified:false,auth_time:Math.floor(Date.now()/1000)}).firestore();
  await assertFails(getDoc(doc(unverified,'usuarios','not-yet-verified')));
  await assertFails(updateDoc(doc(unverified,'usuarios','not-yet-verified'),{uid:'unverified',estado_registro:'activo'}));
  const expired=env.authenticatedContext('root',{email:'root@example.com',email_verified:true,auth_time:Math.floor(Date.now()/1000)-28801}).firestore();
  await assertFails(getDoc(doc(expired,'propiedades','pa')));
});
test('new bookings reject a stale room capacity and disabled inventory',async()=>{
  const db=dbFor('admin');
  await assertFails(setDoc(doc(db,'reservas','overcapacity'),{...reservation(),huespedes:3}));
  await env.withSecurityRulesDisabled(ctx=>updateDoc(doc(ctx.firestore(),'propiedades','pa'),{activo:false}));
  await assertFails(setDoc(doc(db,'reservas','disabled'),reservation()));
});

test('company and first administrator are atomic; only superadmin can suspend company',async()=>{
  const root=dbFor('root');
  const helpers=await realHelpers(root,'company-root');
  const pending=profile('first-client','admin','placeholder',{uid:'',estado_registro:'pendiente_auth',creado_por:'root',propiedad_id:'',propiedad_ids:[]});
  const id=await helpers.createUserWithSupportDocs(pending,{nombre:'Hotel QA',telefono:''});
  const data=(await getDoc(doc(root,'usuarios',id))).data();
  const co=doc(root,'empresas',data.empresa_id);
  assert.equal((await getDoc(co)).data().nombre,'Hotel QA');
  assert.equal((await getDoc(co)).data().admin_inicial_id,id);
  await assertFails(setDoc(doc(root,'usuarios','extra-registered'),profile('extra-registered','admin',data.empresa_id,{propiedad_id:'',propiedad_ids:[]})));
  await assertFails(updateDoc(co,{admin_inicial_id:'extra-registered'}));
  assert.equal((await getDoc(doc(root,'email_index',pending.email))).data().empresa_id,data.empresa_id);
  await assert.rejects(helpers.createUserWithSupportDocs({...pending,email:'other@example.com',email_normalizado:'other@example.com'},{nombre:' hotel QA ',telefono:''}),/Ya existe/);
  await assertFails(updateDoc(doc(dbFor('admin'),'empresas',data.empresa_id),{activo:false}));
  await assertSucceeds(updateDoc(co,{activo:false}));
});


test('superadmin cannot add accounts to existing tenants, move identities or mutate their inventory',async()=>{
  const root=dbFor('root'), admin=dbFor('admin');
  await assertFails(setDoc(doc(root,'usuarios','extra-admin'),profile('extra-admin','admin','a')));
  await assertFails(setDoc(doc(root,'usuarios','extra-desk'),profile('extra-desk','recepcion','a')));
  await assertFails(updateDoc(doc(root,'usuarios','admin'),{empresa_id:'b'}));
  await assertFails(updateDoc(doc(root,'usuarios','support'),{rol:'admin',empresa_id:'a'}));
  await assertFails(updateDoc(doc(root,'usuarios','desk'),{rol:'admin'}));
  await assertFails(updateDoc(doc(root,'usuarios','desk'),{propiedad_ids:['pb'],propiedad_id:'pb'}));
  await assertFails(setDoc(doc(root,'propiedades','extra'),property('a')));
  await assertFails(updateDoc(doc(root,'propiedades','pa'),{empresa_id:'b'}));
  await assertFails(updateDoc(doc(root,'propiedades','pa'),{nombre:'Cambio externo'}));
  await assertSucceeds(setDoc(doc(admin,'usuarios','extra-admin'),profile('extra-admin','admin','a')));
  await assertSucceeds(setDoc(doc(admin,'usuarios','extra-desk'),profile('extra-desk','recepcion','a')));
  await assertSucceeds(setDoc(doc(admin,'propiedades','extra'),property('a')));
  await assertFails(updateDoc(doc(admin,'usuarios','extra-admin'),{empresa_id:'b'}));
});

test('suspensión y archivo independientes, sin bypass del administrador ni del superadmin',async()=>{
  const root=dbFor('root'),admin=dbFor('admin'),desk=dbFor('desk'),support=dbFor('support');
  const ref=db=>doc(db,'propiedades','pa');
  const patch=(role,state)=>({estado_administrativo:state,estado_administrativo_por:role,estado_administrativo_fecha:serverTimestamp()});
  await assertFails(updateDoc(ref(admin),patch('admin','suspendido')));
  await assertFails(updateDoc(ref(support),patch('support','suspendido')));
  await assertFails(updateDoc(ref(root),{...patch('root','suspendido'),activo:false}));
  await assertFails(updateDoc(ref(root),patch('admin','suspendido')));
  await assertSucceeds(updateDoc(ref(root),patch('root','suspendido')));
  assert.equal((await getDoc(ref(root))).data().activo,true);
  await assertFails(updateDoc(ref(admin),{activo:false}));
  await assertFails(updateDoc(ref(admin),patch('admin','normal')));
  await assertFails(updateDoc(doc(admin,'propiedades','pa','unidades','u1'),{activa:false}));
  for(const actor of [root,admin,desk]) await assertFails(setDoc(doc(actor,'reservas','blocked'),reservation()));
  await assertSucceeds(getDoc(doc(admin,'reservas','ra')));
  await assertSucceeds(updateDoc(ref(root),patch('root','normal')));
  assert.equal((await getDoc(ref(root))).data().activo,true);
  await assertSucceeds(updateDoc(ref(admin),{activo:false}));
  await assertSucceeds(updateDoc(ref(root),patch('root','suspendido')));
  await assertSucceeds(updateDoc(ref(root),patch('root','normal')));
  assert.equal((await getDoc(ref(root))).data().activo,false);
  await assertSucceeds(updateDoc(ref(admin),patch('admin','archivado')));
  await assertFails(updateDoc(ref(admin),{activo:true}));
  await assertFails(updateDoc(ref(root),patch('root','normal')));
  await assertFails(updateDoc(ref(admin),patch('admin','retirado')));
  await assertSucceeds(updateDoc(ref(root),patch('root','retirado')));
  await assertFails(updateDoc(ref(root),patch('root','normal')));
  await assertFails(deleteDoc(ref(root)));
  await assertSucceeds(getDoc(doc(root,'reservas','ra')));
  await assertFails(updateDoc(doc(admin,'propiedades','pb'),patch('admin','archivado')));
  await assertFails(setDoc(doc(admin,'propiedades','forged'),{...property('a'),estado_administrativo:'normal'}));
});

test('empresa suspendida impide reservas nuevas incluso al superadmin, sin alterar el estado del alojamiento',async()=>{
  const id='empresa-'+'a'.repeat(64);
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    await setDoc(doc(db,'empresas',id),{activo:false,nombre:'Empresa QA'});
    await updateDoc(doc(db,'propiedades','pa'),{empresa_id:id});
  });
  const root=dbFor('root');
  await assertFails(setDoc(doc(root,'reservas','company-blocked'),reservation(id)));
  assert.equal((await getDoc(doc(root,'propiedades','pa'))).data().activo,true);
  await assertSucceeds(updateDoc(doc(root,'empresas',id),{activo:true}));
  await assertSucceeds(setDoc(doc(root,'reservas','company-enabled'),reservation(id)));
});

test('verified first administrator atomically activates a newly registered tenant and cannot access other tenants',async()=>{
  const root=dbFor('root');
  const creator=await realHelpers(root,'activation-create');
  const pending=profile('activation-client','admin','placeholder',{uid:'',estado_registro:'pendiente_auth',creado_por:'root',propiedad_id:'',propiedad_ids:[]});
  const id=await creator.createUserWithSupportDocs(pending,{nombre:'Hotel Activation QA',telefono:''});
  const data=(await getDoc(doc(root,'usuarios',id))).data();
  const client=dbFor('activation-client');
  await assertFails(getDoc(doc(client,'empresas',data.empresa_id)));
  const helpers=await realHelpers(client,'activation-client');
  const resolved=await helpers.resolveProfileFromAuthenticatedUser({uid:'activation-client',email:pending.email,emailVerified:true});
  assert.equal(resolved?.id,id);
  assert.equal(resolved?.estado_registro,'activo');
  assert.equal(resolved?.empresa_id,data.empresa_id);
  assert.equal(resolved?.empresa_nombre,'Hotel Activation QA');
  const reread=await helpers.resolveProfileFromAuthenticatedUser({uid:'activation-client',email:pending.email,emailVerified:true});
  assert.equal(reread?.empresa_nombre,'Hotel Activation QA');
  assert.equal((await getDoc(doc(client,'empresas',data.empresa_id))).data().activo,true);
  assert.equal((await getDoc(doc(client,'usuarios_auth','activation-client'))).data().usuario_id,id);
  assert.equal((await getDoc(doc(client,'email_index',pending.email))).data().uid,'activation-client');
  await assertSucceeds(setDoc(doc(client,'propiedades','own-activation-property'),property(data.empresa_id)));
  await assertFails(getDoc(doc(client,'propiedades','pb')));
});

test('suspended registered tenant cannot activate its pending administrator',async()=>{
  const root=dbFor('root');
  const creator=await realHelpers(root,'suspended-activation-create');
  const pending=profile('suspended-invite','admin','placeholder',{uid:'',estado_registro:'pendiente_auth',creado_por:'root',propiedad_id:'',propiedad_ids:[]});
  const id=await creator.createUserWithSupportDocs(pending,{nombre:'Hotel Suspended QA',telefono:''});
  const data=(await getDoc(doc(root,'usuarios',id))).data();
  await updateDoc(doc(root,'empresas',data.empresa_id),{activo:false});
  const helpers=await realHelpers(dbFor('suspended-invite'),'suspended-invite');
  await assertFails(helpers.resolveProfileFromAuthenticatedUser({uid:'suspended-invite',email:pending.email,emailVerified:true}));
  assert.equal((await getDoc(doc(root,'usuarios',id))).data().uid,'');
  assert.equal((await getDoc(doc(root,'email_index',pending.email))).data().uid,'');
  assert.equal((await getDoc(doc(root,'usuarios_auth','suspended-invite'))).exists(),false);
});

test('owner can create a lodging with its gallery and edit it transactionally within the company',async()=>{
  const db=dbFor('admin');
  const ref=doc(collection(db,'propiedades'));
  const photos=Array.from({length:5},(_,i)=>'data:image/jpeg;base64,'+String(i).repeat(139900));
  await assertSucceeds(setDoc(ref,{...property('a'),revision:'initial',updated_at:serverTimestamp(),
    latitud:-41.13,longitud:-71.31,galeria:photos,whatsapp:'+5492944123456',mostrar_contacto:false}));
  await assertSucceeds(firestore.runTransaction(db,async tx=>{
    const snap=await tx.get(ref);
    assert.equal(snap.data().galeria.length,5);
    tx.update(ref,{revision:'updated',galeria:photos.reverse(),updated_at:serverTimestamp()});
  }));
  assert.equal((await getDoc(ref)).data().revision,'updated');
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),'propiedades',ref.id)));
  await assertFails(updateDoc(doc(dbFor('desk'),'propiedades',ref.id),{revision:'denied'}));
});

test('room inventory serializes duplicate numbers and checks independent guest limits',async()=>{
  const db=dbFor('admin'),helpers=await realHelpers(db,'admin');
  const parent=doc(db,'propiedades','pa');
  const create=async()=>{
    const ref=doc(collection(parent,'unidades'));
    await firestore.runTransaction(db,async tx=>{
      await tx.get(parent);
      const list=await helpers.listUnitsByProperty('pa',{includeInactive:true,requireFresh:true});
      if(list.some(u=>u.numero==='104'))throw Error('Duplicado');
      tx.update(parent,{inventario_revision:ref.id});
      tx.set(ref,{nombre:'Doble',numero:'104',codigo:ref.id,activa:true,capacidad_max:2,
        capacidad_adultos:2,capacidad_ninos:0,max_adultos:2,max_ninos:1,revision:ref.id});
    });
    return ref.id;
  };
  const results=await Promise.allSettled([create(),create()]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.match(results.find(r=>r.status==='rejected').reason.message,/Duplicado/);
  const id=results.find(r=>r.status==='fulfilled').value;
  const arrival=helpers.addDaysISO(helpers.todayISO(),10);
  const payload={...reservation(),unidad_id:id,unidad_key:id,huespedes:2,ninos:2,fecha_inicio:arrival,fecha_fin:helpers.addDaysISO(arrival,1)};
  await assert.rejects(helpers.saveReservationWithLocks(payload),/adultos o niños/);
  await helpers.saveReservationWithLocks({...payload,ninos:1});
  await assertFails(updateDoc(doc(dbFor('desk'),'propiedades','pa','unidades',id),{activa:false}));
});
