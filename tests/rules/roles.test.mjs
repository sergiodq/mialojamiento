import { before, beforeEach, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import * as firestore from 'firebase/firestore';
import { doc, setDoc, updateDoc, getDoc, getDocs, collection, query, where, deleteDoc, writeBatch, setLogLevel } from 'firebase/firestore';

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
const dbFor = uid => env.authenticatedContext(uid,{email:`${uid}@example.com`}).firestore();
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
  await assertSucceeds(updateDoc(doc(db,'propiedades','pb'),{telefono:'123',email_contacto:'hotel@example.com',observaciones_internas:'Nota'}));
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
  await assertSucceeds(updateDoc(doc(db,'propiedades','pa','unidades','u1'),{activa:false}));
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
  await helpers.saveReservationWithLocks({...reservation(),fecha_inicio:middle,fecha_fin:end},id);
  if(await conflicts(start,middle) || !await conflicts(middle,end))
    throw new Error('La edición debe liberar las noches anteriores y ocupar las nuevas.');
  await helpers.deleteReservationWithLocks(id);
  if(await conflicts(middle,end)) throw new Error('La cancelación debe liberar las noches.');
  const saved=await getDoc(doc(db,'reservas',id));
  if(!saved.exists() || saved.data().estado !== 'cancelada') throw new Error('La cancelación debe conservar el documento.');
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
  const resolved=await helpers.resolveProfileFromAuthenticatedUser({uid:'legacy',email:'legacy@example.com'});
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

test('privileged server downgrade is atomic, scoped and audited; reciprocal changes preserve one superadmin',async()=>{
  const {initializeApp,deleteApp}=await import('firebase-admin/app');
  const {getFirestore,FieldValue}=await import('firebase-admin/firestore');
  const {changeSuperadminRole}=await import('../../server/superadmin-role-service.js');
  const app=initializeApp({projectId:'demo-mialojamiento'},'role-change-emulator');
  const db=getFirestore(app);
  const ref=(collection,id)=>db.collection(collection).doc(id);
  const invoke=(uid,userId,role='soporte',company='',properties=[])=>changeSuperadminRole({db,
    actor:{uid,email:uid+'@example.com'},input:{userId,rol:role,nombre:userId,empresa_id:company,propiedad_ids:properties},
    timestamp:()=>FieldValue.serverTimestamp()});
  const seed=async uid=>{
    const p=profile(uid,'superadmin','',{propiedad_id:'',propiedad_ids:[]});
    await ref('usuarios',uid).set(p);
    await ref('usuarios_auth',uid).set({...p,usuario_id:uid});
    await ref('email_index',p.email).set({...p,usuario_id:uid});
  };
  try{
    await seed('second');
    await assert.rejects(invoke('admin','second'),/permiso/);
    await assert.rejects(invoke('root','root'),/propio rol/);
    await assert.rejects(invoke('root','second','recepcion','a',['pb']),/alojamientos activos/);
    assert.equal((await ref('usuarios','second').get()).data().rol,'superadmin');
    const result=await invoke('root','second','recepcion','a',['pa']);
    assert.equal(result.ok,true);
    for(const [col,id] of [['usuarios','second'],['usuarios_auth','second'],['email_index','second@example.com']]){
      const data=(await ref(col,id).get()).data();
      assert.equal(data.rol,'recepcion');assert.equal(data.empresa_id,'a');assert.equal(data.uid,'second');
    }
    assert.deepEqual((await ref('usuarios_auth','second').get()).data().propiedad_ids,['pa']);
    const audit=(await ref('auditoria_roles',result.auditId).get()).data();
    assert.equal(audit.actor_uid,'root');assert.equal(audit.rol_anterior,'superadmin');assert.equal(audit.rol_nuevo,'recepcion');
    await assertFails(getDoc(doc(dbFor('root'),'auditoria_roles',result.auditId)));
    await assertFails(setDoc(doc(dbFor('root'),'auditoria_roles','injected'),{actor_uid:'root'}));
    await assertSucceeds(getDoc(doc(dbFor('second'),'propiedades','pa')));
    await assertFails(getDoc(doc(dbFor('second'),'propiedades','pb')));
    await assert.rejects(invoke('second','root'),/permiso/);
    await seed('second');
    const concurrent=await Promise.allSettled([invoke('root','second'),invoke('second','root')]);
    assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);
    const active=(await db.collection('usuarios').where('rol','==','superadmin').get()).docs.filter(d=>d.data().activo&&!d.data().eliminado);
    assert.equal(active.length,1);
  }finally{await db.terminate();await deleteApp(app);}
});
