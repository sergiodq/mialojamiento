// Privileged role downgrade. All reads and writes run in one Firestore
// transaction, including the acting superadmin, so concurrent reciprocal
// downgrades cannot remove the last superadmin.
export class RoleChangeError extends Error {
  constructor(status,message){super(message);this.status=status;}
}
const fail=(status,message)=>{throw new RoleChangeError(status,message);};
const isId=value=>typeof value==='string' && value.length>0 && value.length<=500 && !/[\/\x00-\x1f\x7f]/.test(value) && value!=='.' && value!=='..' && !/^__.*__$/.test(value);
const isEnabled=user=>user?.activo===true && user?.eliminado===false;
const isActiveSuper=user=>isEnabled(user)&&user.rol==='superadmin'&&user.estado_registro==='activo';
const emailKey=email=>typeof email==='string'?email.trim().toLowerCase():'';
const roleLabels={admin:'Administrador',recepcion:'Recepción',soporte:'Soporte'};

export function validateRoleChange(input) {
  if(!input || typeof input!=='object' || Array.isArray(input))fail(400,'Datos de cambio de rol inválidos.');
  const {userId,rol,nombre,empresa_id='',propiedad_ids=[]}=input;
  if(!isId(userId) || !Object.hasOwn(roleLabels,rol))fail(400,'Elegí un usuario y un rol de destino válido.');
  if(typeof nombre!=='string'||!nombre.trim()||nombre.trim().length>320)fail(400,'Ingresá un nombre válido.');
  if(typeof empresa_id!=='string'||empresa_id.length>100||/[\x00-\x1f\x7f]/.test(empresa_id))fail(400,'La empresa no es válida.');
  if(!Array.isArray(propiedad_ids)||propiedad_ids.length>20||propiedad_ids.some(id=>!isId(id)))fail(400,'Asignación de alojamientos inválida.');
  const company=rol==='soporte'?'':empresa_id.trim();
  const properties=rol==='recepcion'?[...new Set(propiedad_ids)]:[];
  if(rol!=='soporte'&&!company)fail(400,'Elegí una empresa para el rol de destino.');
  if(rol==='recepcion'&&!properties.length)fail(400,'Asigná uno o más alojamientos activos.');
  if(rol!=='recepcion'&&propiedad_ids.length)fail(400,'El rol elegido no permite asignar alojamientos individuales.');
  return {userId,rol,nombre:nombre.trim(),empresa_id:company,propiedad_ids:properties,propiedad_id:properties[0]||''};
}

export async function changeSuperadminRole({db,actor,input,timestamp}) {
  if(!actor||!isId(actor.uid)||!emailKey(actor.email))fail(401,'Volvé a iniciar sesión.');
  const next=validateRoleChange(input);
  const ref=(collection,id)=>db.collection(collection).doc(id);
  const auditRef=db.collection('auditoria_roles').doc();
  return db.runTransaction(async tx=>{
    const actorMirrorSnap=await tx.get(ref('usuarios_auth',actor.uid));
    const actorMirror=actorMirrorSnap.data();
    if(!actorMirrorSnap.exists||!isId(actorMirror.usuario_id)||actorMirror.uid!==actor.uid)fail(403,'No tenés permiso para cambiar roles de superadmin.');
    const actorId=actorMirror.usuario_id;
    const actorSnap=await tx.get(ref('usuarios',actorId));
    const caller=actorSnap.data();
    if(!actorSnap.exists||!isActiveSuper(caller)||caller.uid!==actor.uid||emailKey(caller.email)!==emailKey(actor.email)||
       !isActiveSuper(actorMirror)||emailKey(actorMirror.email)!==emailKey(actor.email))fail(403,'No tenés permiso para cambiar roles de superadmin.');
    if(next.userId===actorId)fail(403,'No podés cambiar tu propio rol de superadmin.');
    const targetRef=ref('usuarios',next.userId);
    const targetSnap=await tx.get(targetRef);
    if(!targetSnap.exists)fail(404,'No encontramos el usuario.');
    const target=targetSnap.data();
    if(target.uid===actor.uid)fail(403,'No podés cambiar tu propio rol de superadmin.');
    if(target.rol!=='superadmin')fail(409,'El usuario ya no es superadmin. Actualizá la pantalla.');
    if(!isEnabled(target))fail(409,'El usuario no está habilitado.');
    if(!['activo','pendiente_auth','requiere_reset'].includes(target.estado_registro))fail(409,'El estado de registro requiere revisión.');
    if(typeof target.uid!=='string'||(target.uid&&!isId(target.uid)))fail(409,'La identidad del usuario requiere revisión.');
    const email=emailKey(target.email);
    if(!email||!isId(email)||target.email_normalizado!==email)fail(409,'La identidad del usuario requiere revisión.');
    const indexRef=ref('email_index',email);
    const indexSnap=await tx.get(indexRef);
    const authRef=target.uid?ref('usuarios_auth',target.uid):null;
    const targetMirrorSnap=authRef?await tx.get(authRef):null;
    // Refuse conflicting identity links rather than overwriting another user's index.
    for(const snap of [indexSnap,targetMirrorSnap]){
      if(snap?.exists){
        const linked=snap.data();
        if(linked.usuario_id!==next.userId||linked.uid!==target.uid||emailKey(linked.email)!==email)
          fail(409,'Los registros vinculados no coinciden. Revisá la identidad en Firebase.');
      }
    }
    const selected=await Promise.all(next.propiedad_ids.map(id=>tx.get(ref('propiedades',id))));
    if(selected.some(p=>!p.exists||p.data().activo!==true||p.data().empresa_id!==next.empresa_id))
      fail(400,'Seleccioná únicamente alojamientos activos de la empresa.');
    const {rol,empresa_id,propiedad_id,propiedad_ids,nombre}=next;
    const updated_at=timestamp();
    const scope={rol,empresa_id,propiedad_id,propiedad_ids};
    const identity={usuario_id:next.userId,uid:target.uid,email:target.email,email_normalizado:email,
      rol,empresa_id,activo:target.activo,eliminado:target.eliminado,estado_registro:target.estado_registro,updated_at};
    tx.update(targetRef,{...scope,nombre,updated_at,actualizado_por:actor.uid});
    tx.set(indexRef,identity,{merge:true});
    if(authRef)tx.set(authRef,{...identity,propiedad_id,propiedad_ids},{merge:true});
    tx.create(auditRef,{accion:'cambio_rol_superadmin',actor_uid:actor.uid,actor_usuario_id:actorId,
      usuario_id:next.userId,usuario_uid:target.uid,rol_anterior:target.rol,rol_nuevo:rol,
      empresa_anterior:target.empresa_id||'',empresa_nueva:empresa_id,propiedad_ids_nuevas:propiedad_ids,fecha:updated_at});
    return {ok:true,role:rol,auditId:auditRef.id};
  });
}
