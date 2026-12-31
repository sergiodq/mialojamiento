// Synthetic test data only. The SDK fails closed if evaluated outside the local runner.
export const day=n=>new Date(Date.now()+n*86400000-10800000).toISOString().slice(0,10);
const profile={id:'qa',uid:'qa',nombre:'Propietario de prueba',email:'qa@example.invalid',email_normalizado:'qa@example.invalid',rol:'admin',empresa_id:'empresa-qa',empresa_nombre:'Posada QA Empresa',activo:true,eliminado:false,estado_registro:'activo',propiedad_ids:[]};
const property={nombre:'Posada de prueba',empresa_id:'empresa-qa',activo:true,codigo:'QA',tipo:'hotel'};
const seed={'usuarios/qa':profile,'usuarios_auth/qa':{...profile,usuario_id:'qa'},'propiedades/pa':property,'propiedades/pb':{...property,nombre:'Hotel otra empresa',empresa_id:'otra-empresa'},'propiedades/pa/unidades/existing':{nombre:'Habitación existente',codigo:'EX',tipo_unidad:'Habitación doble',capacidad_max:2,capacidad_adultos:2,capacidad_ninos:0,activa:true}};
seed['propiedades/pa/unidades/disponible']={...seed['propiedades/pa/unidades/existing'],nombre:'Habitación libre',codigo:'02'};
seed['reservas/qa-stay']={cliente:'Ana López (prueba)',propiedad_id:'pa',propiedad_nombre:'Posada de prueba',empresa_id:'empresa-qa',unidad_id:'existing',unidad_key:'existing',unidad_nombre:'Habitación existente',estado:'confirmada',fecha_inicio:day(0),fecha_fin:day(2),huespedes:1,total:100};
seed['reservas/qa-wait']={...seed['reservas/qa-stay'],cliente:'Martín Sosa (prueba)',estado:'pendiente de pago'};
const todayLocal = new Date(Date.now()-10800000);
const decStart = new Date(Date.UTC(todayLocal.getUTCFullYear(),todayLocal.getUTCMonth(),1));
const nextMonth = new Date(Date.UTC(todayLocal.getUTCFullYear(),todayLocal.getUTCMonth()+1,1));
const crossStart = new Date(nextMonth.valueOf()-86400000).toISOString().slice(0,10);
const crossEnd = new Date(nextMonth.valueOf()+86400000).toISOString().slice(0,10);
seed['reservas/qa-cross']={...seed['reservas/qa-stay'],cliente:'Cruce de mes QA',fecha_inicio:crossStart,fecha_fin:crossEnd};
seed['reservas/qa-old']={...seed['reservas/qa-stay'],cliente:'Historial antiguo QA',fecha_inicio:'2001-01-01',fecha_fin:'2001-01-02'};
seed['reservas/qa-other']={...seed['reservas/qa-stay'],cliente:'Fuera de empresa QA',propiedad_id:'pb',empresa_id:'otra-empresa'};
seed['usuarios/pending']={...profile,propiedad_ids:['pa'],id:'pending',uid:'',nombre:'Paula Varela (prueba)',email:'paula@example.invalid',email_normalizado:'paula@example.invalid',estado_registro:'pendiente_auth'};
seed['usuarios/deleted']={...profile,nombre:'Persona desactivada',activo:false,eliminado:true,uid:'removed',email:'removed@example.invalid'};
seed['usuarios/reader']={...profile,nombre:'Recepción de prueba',rol:'recepcion',uid:'reader',email:'reader@example.invalid',propiedad_ids:['pa']};
seed['usuarios/foreign']={...profile,nombre:'Propietario de otra empresa',uid:'foreign',email:'foreign@example.invalid',empresa_id:'otra-empresa'};
seed['usuarios/pending'].propiedad_ids = ['pa'];
seed['propiedades/long']={...property,nombre:'Cabañas del Valle y Apartamentos con Vista al Lago, Villa de Montaña',codigo:'LARGO',ciudad:'San Carlos de Bariloche'};
seed['propiedades/pa/unidades/long']={...seed['propiedades/pa/unidades/existing'],nombre:'Departamento familiar con terraza y vista panorámica al lago',codigo:'LARGA'};
seed['propiedades/pc']={...property,nombre:'Cabañas Sierra del Lago de prueba',codigo:'CSL',ciudad:'Villa Carlos Paz',tipo:'cabaña',check_in:'14:00',check_out:'10:00'};
seed['propiedades/pd']={...property,nombre:'DEMO · Cabañas del Bosque',ciudad:'San Carlos de Bariloche',tipo:'Cabaña',codigo:'04'};
seed['propiedades/pe']={...property,nombre:'DEMO · Posada del Sol',ciudad:'Mendoza',tipo:'Hostería',codigo:'05'};
seed['propiedades/pinactive']={...property,nombre:'Alojamiento inactivo',activo:false,codigo:'06'};

export const makeFixtureSdk = base => `
if (location.origin !== '${base}') throw Error('QA local only');
const profile=${JSON.stringify(profile)},seed=${JSON.stringify(seed)};
globalThis.qaActor={...profile,...JSON.parse(sessionStorage.getItem('actor')||'{}')};
const read=()=>JSON.parse(localStorage.getItem('qa-db')||JSON.stringify(seed));
const persist=data=>localStorage.setItem('qa-db',JSON.stringify(data));
globalThis.qaRead=read;globalThis.qaQueries=[];
let serial=Number(localStorage.getItem('qa-count')||0);
const part=x=>typeof x==='string'?x:x.path;
export const auth={currentUser:{uid:'qa',email:'qa@example.invalid'}},authReady=Promise.resolve(),db={};
const ref=(...p)=>({path:p.map(part).join('/'),id:p.map(part).join('/').split('/').at(-1)});
export const collection=(_, ...p)=>ref(...p);
const generated=c=>{localStorage.setItem('qa-count',String(++serial));return ref(c,'qa-'+serial)};
export const doc=(first,...p)=>p.length?ref(...p):generated(first);
export const where=(field,op,value)=>({field,op,value}),orderBy=()=>({}),limit=value=>({n:value}),collectionGroup=(_,s)=>({path:s,group:true});
export const query=(c,...filters)=>({...c,filters});
const snap=(r,value)=>({id:r.id,exists:()=>value!==undefined,data:()=>value});
export const getDoc=async r=>snap(r,read()[r.path]);
export const getDocs=async c=>{
 if(c.path.endsWith('/unidades') && window.failRoomRead && Object.values(read()).some(v=>v.nombre==='Habitación 104')){window.failRoomRead=false;throw Error('Sin conexión')}
 if(c.path==='propiedades' && window.failList){window.failList=false;throw Error('Sin conexión')}
 const matches=(v,o,x)=>o==='>'?v>x:o==='>='?v>=x:o==='<'?v<x:o==='in'?x.includes(v):v===x;
 const docs=Object.entries(read()).filter(([k,v])=>(c.group?k.split('/').at(-2)===c.path:k.split('/').slice(0,-1).join('/')===c.path)
   &&(c.filters||[]).every(f=>!f.field||matches(v[f.field],f.op,f.value))).map(([k,v])=>snap(ref(k),v));
 if(c.path==='reservas')globalThis.qaQueries.push({filters:c.filters||[],ids:docs.map(d=>d.id)});
 return {docs,empty:!docs.length,size:docs.length};
};
const put=(state,r,v,merge=false)=>state[r.path]=merge?{...state[r.path],...v}:v;
export const setDoc=async(r,v,o)=>{const s=read();put(s,r,v,o?.merge);persist(s)};
export const addDoc=async(c,v)=>{const r=generated(c);await setDoc(r,v);return r};
export const updateDoc=async(r,v)=>setDoc(r,v,{merge:true});
export const deleteDoc=async r=>{const s=read();delete s[r.path];persist(s)};
export const serverTimestamp=()=>null;
function writer(s){return {get:async r=>snap(r,s[r.path]),set:(r,v,o)=>put(s,r,v,o?.merge),update:(r,v)=>put(s,r,v,true),delete:r=>delete s[r.path],commit:async()=>persist(s)}}
export const writeBatch=()=>writer(read());
export const runTransaction=async(_,fn)=>{const w=writer(read());await fn(w);await w.commit()};
export const onAuthStateChanged=()=>()=>{},signOut=async()=>{},signInWithEmailAndPassword=()=>{},createUserWithEmailAndPassword=()=>{},sendPasswordResetEmail=()=>{},sendSignInLinkToEmail=async()=>{},isSignInWithEmailLink=()=>false,signInWithEmailLink=()=>{},EmailAuthProvider={credential:(email,password)=>({email,password})},reauthenticateWithCredential=async(user,cred)=>{
 if(user!==auth.currentUser||cred.email!==user.email||cred.password!=='actual-qa')throw {code:'auth/invalid-credential'};
 window.qaVerified=true;
},updatePassword=async(user,password)=>{window.qaUpdated=window.qaVerified&&user===auth.currentUser&&password==='nueva-qa'},deleteUser=()=>{},onSnapshot=()=>()=>{},Timestamp={};
`;
