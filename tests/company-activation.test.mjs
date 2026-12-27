import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const asUri = s => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const exports = ['auth','authReady','db','collection','doc','getDoc','getDocs','setDoc','addDoc','updateDoc','deleteDoc','query','where','orderBy','limit','serverTimestamp','writeBatch','runTransaction','onAuthStateChanged','signOut'];
const sdk = 'export const {' + exports.join(',') + '} = globalThis.__activationSdk;';
const source = (await readFile(new URL('../js/app-helpers.js', import.meta.url),'utf8')).replace("'./firebase-config.js'",JSON.stringify(asUri(sdk)));
const company = 'empresa-'+'a'.repeat(64), email='invite@example.com', uid='invite-uid', id='invite-profile';
let fixture = 0;
async function setup({enabled=true, verified=true, linkedUid=''}={}) {
  const docs = new Map([
    ['usuarios/'+id,{uid:linkedUid,email,email_normalizado:email,nombre:'Invitado',rol:'admin',empresa_id:company,propiedad_id:'',propiedad_ids:[],activo:true,eliminado:false,estado_registro:'pendiente_auth'}],
    ['email_index/'+email,{usuario_id:id,uid:linkedUid}],
    ['empresas/'+company,{activo:enabled,nombre:'Posada QA'}]
  ]);
  const events = [];
  const user = {uid,email,emailVerified:verified,getIdToken:async()=>{}};
  globalThis.__activationSdk = {
    auth:{currentUser:user}, authReady:Promise.resolve(), db:{},
    doc:(_, ...parts)=>parts.join('/'),
    getDoc:async path=>{
      const value=docs.get(path);
      if (path.startsWith('empresas/')) {
        events.push('read-company');
        if (docs.get('usuarios_auth/'+uid)?.usuario_id!==id)
          throw Object.assign(new Error('No linked identity'),{code:'permission-denied'});
      }
      return {exists:()=>!!value,data:()=>value,id:path.split('/').at(-1)};
    },
    serverTimestamp:()=>null,
    writeBatch:()=>{
      const writes=[];
      return {update:(path, data)=>writes.push([path,data]),set:(path,data)=>writes.push([path,data]),
        commit:async()=>{
          events.push('commit');
          if(!enabled || !verified || linkedUid) throw Object.assign(new Error('Rejected by rules'),{code:'permission-denied'});
          for(const [path,data] of writes) docs.set(path,{...docs.get(path),...data});
        }};
    }
  };
  const helpers = await import(asUri(source.replace(asUri(sdk),asUri(sdk+'\n// fixture '+ ++fixture))));
  return {helpers,docs,events,user};
}

test('verified invited administrator binds profile before reading its registered company',async()=>{
  const {helpers,docs,events,user}=await setup();
  const profile=await helpers.resolveProfileFromAuthenticatedUser(user);
  assert.equal(profile?.uid,uid);
  assert.equal(profile?.empresa_id,company);
  assert.equal(profile?.empresa_nombre,'Posada QA');
  assert.equal(helpers.sanitizeProfileForChrome(profile).empresa_nombre,'Posada QA');
  assert.deepEqual(events,['commit','read-company']);
  assert.equal(docs.get('usuarios/'+id).estado_registro,'activo');
  assert.equal(docs.get('usuarios_auth/'+uid).usuario_id,id);
  assert.equal(docs.get('email_index/'+email).uid,uid);
});
test('disabled company rejects atomic activation without linking identity',async()=>{
  const {helpers,docs,user}=await setup({enabled:false});
  await assert.rejects(helpers.resolveProfileFromAuthenticatedUser(user),{code:'permission-denied'});
  assert.equal(docs.get('usuarios/'+id).uid,'');
  assert.equal(docs.has('usuarios_auth/'+uid),false);
});
test('unverified or differently linked identities cannot activate',async()=>{
  for(const options of [{verified:false},{linkedUid:'other-uid'}]){
    const {helpers,events,user}=await setup(options);
    assert.equal(await helpers.resolveProfileFromAuthenticatedUser(user),null);
    assert.equal(events.includes('commit'),false);
  }
});
