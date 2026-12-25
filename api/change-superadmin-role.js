import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { changeSuperadminRole, RoleChangeError } from '../server/superadmin-role-service.js';

const PROJECT_ID='mialojamiento';
function adminApp(){
  const existing=getApps().find(app=>app.name==='dondeparar-role-admin');
  if(existing)return existing;
  const raw=process.env.FIREBASE_ADMIN_SERVICE_ACCOUNT;
  if(!raw)throw new RoleChangeError(503,'La operación de cambio de rol todavía no está habilitada en el servidor.');
  let serviceAccount;
  try{serviceAccount=JSON.parse(raw);}catch{throw new RoleChangeError(503,'La operación de cambio de rol no está disponible.');}
  if(serviceAccount.project_id!==PROJECT_ID||!serviceAccount.client_email||!serviceAccount.private_key)
    throw new RoleChangeError(503,'La operación de cambio de rol no está disponible.');
  return initializeApp({credential:cert(serviceAccount),projectId:PROJECT_ID},'dondeparar-role-admin');
}

export function makeRoleHandler({getServices}){
  return async function handler(req,res){
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({error:'Método no permitido.'});}
    const token=String(req.headers.authorization||'').match(/^Bearer ([^\s]+)$/i)?.[1];
    if(!token||token.length>12000)return res.status(401).json({error:'Volvé a iniciar sesión.'});
    if(!String(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))return res.status(415).json({error:'Formato no permitido.'});
    try{
      const {auth,db,timestamp}=getServices();
      let actor;
      try{actor=await auth.verifyIdToken(token,true);}catch{return res.status(401).json({error:'La sesión no es válida. Volvé a ingresar.'});}
      let body=req.body;
      if(typeof body==='string'){try{body=JSON.parse(body);}catch{return res.status(400).json({error:'Datos inválidos.'});}}
      if(!body||JSON.stringify(body).length>16000)return res.status(400).json({error:'Datos inválidos.'});
      const result=await changeSuperadminRole({db,actor,input:body,timestamp});
      return res.status(200).json(result);
    }catch(error){
      if(error instanceof RoleChangeError)return res.status(error.status).json({error:error.message});
      // Never expose credentials, token or Firestore details in HTTP responses.
      console.error('[role-change] request failed',typeof error?.code==='string' ? error.code : 'internal');
      return res.status(500).json({error:'No pudimos modificar el rol. No se guardaron cambios parciales.'});
    }
  };
}
export default makeRoleHandler({getServices:()=>{
  const app=adminApp();
  return {auth:getAuth(app),db:getFirestore(app),timestamp:()=>FieldValue.serverTimestamp()};
}});
