import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
const uri=s=>`data:text/javascript;base64,${Buffer.from(s).toString('base64')}`;
let n=0;
const person=(id,rol,empresa_id,activo=true)=>({id,uid:id,email:id+'@example.invalid',email_normalizado:id+'@example.invalid',nombre:id,rol,empresa_id,activo,eliminado:false,estado_registro:'activo',propiedad_id:'',propiedad_ids:[]});
const actor=person('root','superadmin','');
const pending=person('pending','admin','',false);
const other=person('other','admin','Hotel B');
const witness={id:'p',nombre:'Hotel A alojamiento',empresa_id:'Hotel A',activo:true};
const keyed=(collection,id)=>collection+'/'+id;
async function fixture({session=actor, mobile=false, render=false}={}) {
  const records=new Map();
  for(const u of [actor,pending,other,session]) {
    records.set(keyed('usuarios',u.id),{...u});
    records.set(keyed('usuarios_auth',u.uid),{...u,usuario_id:u.id});
    records.set(keyed('email_index',u.email),{...u,usuario_id:u.id});
  }
  records.set('propiedades/p',{...witness});
  const state={records,session,commits:[]};
  globalThis.__assignTest=state;
  const sdk=uri(`// ${n++}
    export const auth={currentUser:{uid:globalThis.__assignTest.session.uid,email:globalThis.__assignTest.session.email,metadata:{lastSignInTime:new Date().toISOString()},emailVerified:true}},authReady=Promise.resolve(),db={};
    export const collection=(_, ...parts)=>parts.join('/'),doc=collection,query=p=>p,where=()=>{},orderBy=()=>{},limit=()=>{};
    const snap=p=>({id:p.split('/').at(-1),exists:()=>globalThis.__assignTest.records.has(p),data:()=>globalThis.__assignTest.records.get(p)});
    export const getDoc=async p=>snap(p),getDocs=async p=>({docs:[...globalThis.__assignTest.records.keys()].filter(key=>key.startsWith(p+'/')&&key.split('/').length===2).map(snap)});
    export const updateDoc=async()=>{throw Error('Not atomic')},setDoc=()=>{},addDoc=()=>{},deleteDoc=()=>{},serverTimestamp=()=>null,writeBatch=()=>{},onAuthStateChanged=()=>{},signOut=async()=>{};
    export const runTransaction=async (_,fn)=>{const staged=[];await fn({get:async p=>snap(p),update:(p,d)=>staged.push([p,d]),set:(p,d)=>staged.push([p,d])});globalThis.__assignTest.commits.push(staged);for(const [p,d] of staged)globalThis.__assignTest.records.set(p,{...globalThis.__assignTest.records.get(p),...d});};
  `);
  const helper=uri((await readFile(new URL('../js/app-helpers.js',import.meta.url),'utf8')).replace("'./firebase-config.js'",JSON.stringify(sdk)).replace("'./session-policy.js'",JSON.stringify(new URL("../js/session-policy.js",import.meta.url).href)));
  const h=await import(helper);
  if (!render) return {...state,h};
  const dom=new JSDOM(await readFile(new URL('../usuarios.html',import.meta.url),'utf8'),{url:'https://example.test/usuarios.html'});
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,sessionStorage:dom.window.sessionStorage});
  dom.window.matchMedia=()=>({matches:mobile,addEventListener(){}});
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
  dom.window.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new dom.window.Event('close'));};
  const source=(await readFile(new URL('../js/usuarios.js',import.meta.url),'utf8')).replace("'./app-helpers.js'",JSON.stringify(helper)).replace("'./auth.js'",JSON.stringify(uri('export const logoutUser=()=>{},sendReset=()=>{};')));
  await import(uri(source));await new Promise(r=>setTimeout(r,40));
  return {...state,h,dom};
}
const company={nombre:'Hotel Nuevo'};
const companyId='empresa-'+Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('hotel-nuevo'))).toString('hex');
test('assignment is atomic, verifies identity and preserves credential linkage',async()=>{const f=await fixture();await f.h.assignCompanyAndActivatePendingAdmin(actor,pending,company);assert.equal(f.commits.length,1);assert.equal(f.commits[0].length,4);for(const p of ['usuarios/pending','usuarios_auth/pending','email_index/pending@example.invalid']){const d=f.records.get(p);assert.equal(d.activo,true);assert.equal(d.empresa_id,companyId);assert.equal(d.rol,'admin');assert.equal(d.uid,pending.uid);assert.equal(d.eliminado,false);}});
test('rejects unauthorized actor, stale actor, stale target, stale company and stale linked index',async()=>{for(const kind of ['actor','stale-actor','target','company','mirror','index']){const f=await fixture();let caller=actor; if(kind==='actor')caller=other;if(kind==='stale-actor')f.records.get('usuarios/root').rol='admin';if(kind==='target')f.records.get('usuarios/pending').activo=true;if(kind==='company')f.records.set('empresas/'+companyId,{activo:true});if(kind==='mirror')f.records.get('usuarios_auth/pending').activo=true;if(kind==='index')f.records.get('email_index/pending@example.invalid').uid='different';await assert.rejects(f.h.assignCompanyAndActivatePendingAdmin(caller,pending,company));assert.equal(f.commits.length,0);}});
test('ordinary reactivation cannot enable unassigned admin',async()=>{const f=await fixture();await assert.rejects(f.h.reactivateUser(actor,pending),/empresa/);assert.equal(f.commits.length,0);});
test('cannot assign an existing property or company directly',async()=>{const f=await fixture();await assert.rejects(f.h.assignCompanyAndActivatePendingAdmin(actor,pending,{id:'Hotel A',source:{collection:'propiedades',id:'p'}}));assert.equal(f.commits.length,0);});
for(const mobile of [false,true])test(`assignment modal ${mobile?'mobile':'desktop'} cancel and confirm`,async()=>{const f=await fixture({render:true,mobile});try{const d=f.dom.window.document;const button=d.querySelector(mobile?'#mobileUsersList .btnAssignCompany':'#usuariosBody .btnAssignCompany');assert.ok(button);assert.match(d.querySelector('#usuariosBody').textContent,/Empresa pendiente/);button.click();await new Promise(r=>setTimeout(r,20));assert.ok(d.querySelector('#assignCompanyDialog[open]'));assert.ok(d.querySelector('#assignCompanySubmit').disabled);assert.ok(d.querySelector('#assignCompanyName'));assert.equal(d.querySelectorAll('#assignCompanyForm input[type=radio]').length,0);d.getElementById('assignCompanyCancel').click();assert.equal(f.commits.length,0);button.click();await new Promise(r=>setTimeout(r,20));d.querySelector('#assignCompanyName').value='Hotel Nuevo';d.querySelector('#assignCompanyName').dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));assert.equal(d.querySelector('#assignCompanySubmit').disabled,false);d.getElementById('assignCompanyForm').dispatchEvent(new f.dom.window.Event('submit',{bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,50));assert.equal(f.commits.length,1);assert.equal(d.querySelector('#assignCompanyDialog[open]'),null);assert.equal(d.querySelector('#usuariosBody .btnAssignCompany'),null);assert.equal(f.records.get('usuarios/pending').empresa_id,companyId);}finally{f.dom.window.close();}});
test('support is not shown an assignment action',async()=>{const f=await fixture({session:person('support','soporte',''),render:true});try{assert.equal(f.dom.window.document.querySelector('.btnAssignCompany'),null);}finally{f.dom.window.close();}});
