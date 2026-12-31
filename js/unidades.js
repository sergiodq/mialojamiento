import {
  db,
  collection,
  runTransaction,
  doc,
  serverTimestamp
} from './firebase-config.js';
import {
  requireAuth,
  confirmAppAction,
  escapeHtml,
  canManageProperties,
  canReadProperties,
  isAdmin,
  canCreateReservations,
  normalizeText, todayISO, hasReservationConflict, listReservationsForAvailability,
  UNIT_TYPES,
  UNIT_AMENITIES,
  canAccessProperty,
  getPropertyById,
  listUnitsByProperty,
  buildUnitPayloadFromForm,
  generateInternalCode,
  assertUnitCanBeDeactivated,
  renderTopbar,
  primeSidebarFromCache,
  renderCheckboxChips,
  qs,
  showToast,
  setFeedback,
  setButtonLoading
} from './app-helpers.js';
import { logoutUser } from './auth.js';

import { compress } from './property-media.js';
import { createPropertyDraftGuard } from './property-draft-guard.js';
import { createPropertyDraftDialog } from './property-draft-dialog.js';
let currentProfile = null;
let currentProperty = null;
let units = [];
let editingUnit = null;

function bindCommonActions() {
  qs('#btnLogoutSidebar')?.addEventListener('click', logoutUser);
}

function getPropertyIdFromUrl() {
  return new URLSearchParams(window.location.search).get('propiedad') || '';
}

function fillTypeOptions() {
  const select = qs('[name="tipo_unidad"]');
  if (!select) return;
  select.innerHTML = `<option value="">Seleccionar...</option>${UNIT_TYPES
    .map((type) => `<option value="${type}">${typeName(type)}</option>`)
    .join('')}`;
}

function typeName(type){return type==='single'?'Individual':type.charAt(0).toUpperCase()+type.slice(1);}
const bedTypes=['Individual','Matrimonial','Queen','King','Sofá cama','Cucheta'];
const bedSeats=[1,2,2,2,1,2];
const numberKey=value=>normalizeText(value).replace(/^(habitacion|hab|nro|numero)-(?=\d)/,'').replace(/^0+(?=\d)/,'');
const roomId=unit=>numberKey(unit.numero||unit.nombre);
const roomName=unit=>unit.numero && !normalizeText(unit.nombre).split('-').includes(normalizeText(unit.numero)) ? unit.numero+' · '+unit.nombre:unit.nombre;
const fields=()=>qs('#unidadForm').elements;
let guard,ask,saving=false,processing=false,epoch=0;
let range=null,rangeVersion=0;
function oldBeds(unit){
  if(unit?.distribucion)return unit.distribucion;
  const counts=bedTypes.map(()=>0);
  for(const text of unit?.camas||[]){
    const i=['single','matrimonial','queen','king','sofa','cucheta'].findIndex(t=>normalizeText(text).includes(t));
    if(i>=0)counts[i]+=parseInt(text,10)||1;
  }
  return counts;
}
function renderOptions(unit){
  const counts=oldBeds(unit);
  qs('#camasContainer').innerHTML=bedTypes.map((label,i)=>`<div class="field"><label for="bed${i}">${label}</label><div class="bedStep"><button type="button" data-step="-1" aria-label="Quitar cama ${label}">−</button><input id="bed${i}" name="bed${i}" type="number" inputmode="numeric" min="0" max="99" value="${Number(counts[i])||0}"><button type="button" data-step="1" aria-label="Agregar cama ${label}">+</button></div></div>`).join('');
  const options=[...new Set([...UNIT_AMENITIES,...(unit?.comodidades||[])])];
  renderCheckboxChips(qs('#comodidadesUnidad'),options,unit?.comodidades||[],'comodidad_unidad');
  const labels={wifi:'Wi-Fi',tv:'TV',aire:'Aire acondicionado','smart tv':'Smart TV',blackout:'Cortinas blackout'};
  for(const el of document.querySelectorAll('#comodidadesUnidad span'))el.textContent=labels[el.textContent]||el.textContent[0].toUpperCase()+el.textContent.slice(1);
}
const beds=()=>bedTypes.map((_,i)=>Number(fields()['bed'+i].value));
const bedLabels=()=>beds().flatMap((count,i)=>count?[count+' × '+bedTypes[i]]:[]);
function updateGuide(){
  const f=fields();
  const count=['nombre','tipo_unidad','capacidad_max','capacidad_adultos','capacidad_ninos'].filter(k=>f[k].value.trim()&&f[k].validity.valid).length;
  qs('#roomProgress').textContent=count+' de 5 completos';
  qs('.room-progress progress').value=count;
  const seats=beds().reduce((n,x,i)=>n+x*bedSeats[i],0);
  qs('#bedHint').textContent=seats?seats+' plazas estimadas en camas.'+(seats!==Number(f.capacidad_max.value)?' Revisá la diferencia con la capacidad total.':''):'Indicá las cantidades por tipo de cama.';
  const batch=!editingUnit&&f.serie.checked;
  qs('#seriesPanel').hidden=!batch;
  qs('#roomNumber').closest('.field').hidden=batch;
  qs('#seriesResult').textContent=batch&&f.desde.value&&f.hasta.value?'Cantidad a crear: '+Math.max(0,+f.hasta.value-f.desde.value+1):'';
  if(!saving)qs('#unidadForm button[type=submit]').textContent=editingUnit?'Guardar cambios':batch?'Crear habitaciones':'Crear habitación';
}
function photos(){
  const list=JSON.parse(fields().galeria.value||'[]');
  if(!Array.isArray(list)||list.length>5||!list.every(x=>typeof x==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(x)))throw Error('Revisá las fotografías.');
  return list;
}
function showPhotos(){
  qs('#roomPhotos').innerHTML=photos().map((url,i)=>`<div><img alt="Foto ${i+1}" src="${url}">${i?'<button type="button" class="btn-ghost" data-cover="'+i+'">Usar de portada</button>':'<strong>Portada</strong>'}<button type="button" class="btn-ghost" data-remove="${i}">Quitar</button></div>`).join('');
}
function changePhotos(list){
  fields().galeria.value=JSON.stringify(list);
  fields().galeria.dispatchEvent(new window.Event('input',{bubbles:true}));showPhotos();
}
function fillForm(unit=editingUnit,copy=false){
  const f=fields();
  epoch++;processing=false;qs('#unitPhotos').disabled=false;
  qs('#photoMessage').textContent='';
  f.codigo.value=editingUnit?.codigo||generateInternalCode('UNI');
  for(const key of ['nombre','numero','descripcion','superficie','sector','notas'])f[key].value=copy&&['nombre','numero','notas'].includes(key)?'':unit?.[key]??'';
  renderOptions(unit);
  const type=unit?.tipo_unidad||'';
  if(type&&![...f.tipo_unidad.options].some(o=>o.value===type)){
    const option=document.createElement('option');option.value=option.textContent=type;f.tipo_unidad.add(option);
  }
  f.tipo_unidad.value=type;
  f.tipo_unidad.dispatchEvent(new window.Event('m3:sync'));
  const total=unit?.capacidad_max||2;
  f.capacidad_max.value=total;
  f.capacidad_adultos.value=unit&&(unit.capacidad_adultos||unit.capacidad_ninos)?unit.capacidad_adultos:total;
  f.capacidad_ninos.value=unit?.capacidad_ninos??0;
  f.activa.checked=unit?.activa??true;
  f.galeria.value=JSON.stringify(unit?.galeria||[]);
  f.serie.checked=false;qs('#roomSeries').hidden=!!editingUnit;
  showPhotos();updateGuide();
  qs('#unitFormTitle').textContent=editingUnit?'Editar habitación':copy?'Duplicar habitación':'Nueva habitación';
  qs('#unitEditorContext').textContent=copy?'Copia de '+unit.nombre+'. Elegí un nombre o número nuevo.':'Completá la ficha para gestionar sus reservas.';
}
let editorOpener = null;

function setEditorVisible(visible) {
  const editor = qs('#unitEditor');
  const list = qs('#unitList');
  const wasVisible = editor && !editor.hidden;
  if (visible && !wasVisible) editorOpener = document.activeElement;
  if (editor) editor.hidden = !visible;
  if (list) list.hidden = visible;
  if (visible) {
    qs('#unitFormTitle')?.focus({ preventScroll: true });
    editor?.scrollIntoView?.({ block: 'start' });
  } else if (wasVisible) {
    const fallback = qs('#btnNuevaUnidad');
    if (editorOpener?.isConnected && list?.contains(editorOpener)) editorOpener.focus();
    else if (fallback && !fallback.hidden) fallback.focus();
    else list?.focus();
    editorOpener = null;
  }
}

function resetForm() {
  editingUnit = null;
  qs('#unidadForm')?.reset();
  guard?.close();
  clearIssue();
  fillForm();
  setFeedback(qs('#formFeedback'), '');
  setEditorVisible(false);
}

function startNewUnit(copy=null) {
  if(saving)return;
  if (!canManageProperties(currentProfile,currentProperty)) return;
  resetForm();
  if(copy)fillForm(copy,true);
  setEditorVisible(true);
  void guard.open('new');
  qs('[name="nombre"]')?.focus();
}

function filterRooms(){
  const search=normalizeText(qs('#roomSearch').value),state=qs('#roomState').value,type=qs('#roomType').value,guests=+qs('#roomGuests').value;
  qs('#clearRooms').hidden=!(search||state||type||guests||range||qs('#roomStart').value||qs('#roomEnd').value);
  return units.filter(u=>(!search||normalizeText([u.numero,u.nombre,u.codigo,u.sector].join(' ')).includes(search))&&(!state||u.activa===(state==='on'))&&(!type||u.tipo_unidad===type)&&(!guests||u.capacidad_max>=guests));
}
function roomLink(unit){
  const params=new URLSearchParams({propiedad:currentProperty.id,habitacion:unit.id});
  if(range){params.set('fecha_inicio',range.arrival);params.set('fecha_fin',range.departure);}
  if(+qs('#roomGuests').value>0)params.set('huespedes',qs('#roomGuests').value);
  return 'nueva_reserva.html?'+params;
}
function isBusy(unit){
  return range && hasReservationConflict({...range,unit,propertyId:currentProperty.id});
}
function renderUnits(){
  const rows=filterRooms(), tbody=qs('#unidadesBody'), owner=isAdmin(currentProfile),manage=canManageProperties(currentProfile,currentProperty);
  const n=rows.length,a=rows.filter(u=>u.activa).length;
  qs('#unitListCount').textContent=n+(n===1?' habitación':' habitaciones')+' · '+a+(a===1?' activa':' activas');
  if(range)qs('#dateResult').textContent=rows.filter(u=>u.activa&&!isBusy(u)).length+' disponibles para las fechas elegidas.';
  if(!n){tbody.innerHTML='<tr><td colspan="'+(owner?7:8)+'" class="table-empty">'+(units.length?'No hay coincidencias.':'Todavía no hay habitaciones en este alojamiento.')+'</td></tr>';return;}
  tbody.innerHTML=rows.map(unit=>{
    const id=escapeHtml(unit.id),name=escapeHtml(roomName(unit)),busy=isBusy(unit);
    const canBook=canCreateReservations(currentProfile)&&currentProperty.activo&&unit.activa&&!busy;
    const status=!unit.activa?'Inactiva':!currentProperty.activo?'Sin reservas nuevas':!range?'Activa':busy?'Ocupada':'Disponible';
    const data=[unit.sector,unit.camas.join(' · ')].filter(Boolean).join(' · ');
    return `<tr>
      ${owner?'':'<td data-label="Código">'+escapeHtml(unit.codigo)+'</td>'}
      <td data-label="Nombre"><strong>${name}</strong>
      <small class="mobile-inventory-meta">${escapeHtml(typeName(unit.tipo_unidad))} · ${unit.capacidad_max} ${unit.capacidad_max===1?'persona':'personas'}</small>
      <small class="room-sub">${unit.capacidad_adultos} ${unit.capacidad_adultos===1?'adulto':'adultos'} · ${unit.capacidad_ninos} ${unit.capacidad_ninos===1?'niño':'niños'}</small>
      ${data?'<small class="bed-line">'+escapeHtml(data)+'</small>':''}
      ${manage?'':'<details class="mobile-unit-readonly"><summary>Ver detalles</summary>Código: '+escapeHtml(unit.codigo)+' · Adultos: '+unit.capacidad_adultos+' · Niños: '+unit.capacidad_ninos+'</details>'}</td>
      <td data-label="Tipo">${escapeHtml(typeName(unit.tipo_unidad))}</td><td data-label="Cap. máx">${unit.capacidad_max}</td><td data-label="Adultos">${unit.capacidad_adultos}</td><td data-label="Niños">${unit.capacidad_ninos}</td>
      <td data-label="Estado"><span class="badge ${unit.activa&&currentProperty.activo&&!busy?'green':'orange'}">${status}</span></td>
      <td data-label="Acciones"><div class="table-actions unit-row-actions">
      ${manage?'<button type="button" class="btn-secondary btnEditUnit" data-id="'+id+'" aria-label="Editar '+name+'">Editar</button>':''}
      ${canBook?'<a class="btn-ghost" href="'+escapeHtml(roomLink(unit))+'">Reservar</a>':''}
      ${manage?'<button type="button" class="copyUnit" data-id="'+id+'">Duplicar</button><button type="button" class="'+(unit.activa?'btnDeleteUnit management-deactivate':'btnReactivateUnit management-reactivate')+'" data-id="'+id+'">'+(unit.activa?'Desactivar':'Reactivar')+'</button>':canBook?'':'Solo consulta'}
      </div></td></tr>`;
  }).join('');
}
async function loadUnits(){
  units=await listUnitsByProperty(currentProperty.id,{includeInactive:true});
  units.sort((a,b)=>roomName(a).localeCompare(roomName(b),'es',{numeric:true}));
  const types=qs('#roomType'), selected=types.value;
  types.innerHTML='<option value="">Todos</option>'+[...new Set(units.map(u=>u.tipo_unidad).filter(Boolean))].map(type=>'<option value="'+escapeHtml(type)+'">'+escapeHtml(typeName(type))+'</option>').join('');
  types.value=selected;types.dispatchEvent(new window.Event('m3:sync'));
  renderUnits();
}
function clearFilters(){
  for(const id of ['roomSearch','roomType','roomState','roomGuests','roomStart','roomEnd']){
    const el=qs('#'+id);el.value='';el.dispatchEvent(new window.Event(el.tagName==='SELECT'?'m3:sync':'input'));
  }
  range=null;rangeVersion++;qs('#dateResult').textContent='';renderUnits();
}
function bindSearch(){
  for(const key of ['roomSearch','roomGuests','roomType','roomState','roomStart','roomEnd']){
    const el=qs('#'+key);
    for(const event of ['change','input'])el.addEventListener(event,()=>{
      if(el.type==='date'){range=null;rangeVersion++;qs('#dateResult').textContent='';}
      renderUnits();
    });
  }
  qs('#clearRooms').onclick=clearFilters;
  qs('#roomDates').hidden=!canCreateReservations(currentProfile)||!currentProperty.activo;
  qs('#checkDates').onclick=async()=>{
    const arrival=qs('#roomStart').value,departure=qs('#roomEnd').value;
    const result=qs('#dateResult'),version=++rangeVersion;
    range=null;renderUnits();
    if(!arrival||!departure||departure<=arrival){result.textContent='Elegí una salida posterior a la entrada.';return;}
    result.textContent='Consultando disponibilidad…';
    try{
      const reservations=await listReservationsForAvailability(currentProfile,currentProperty.id,{requireFresh:true});
      if(version!==rangeVersion)return;
      range={arrival,departure,reservations};renderUnits();
    }catch{if(version===rangeVersion)result.textContent='No pudimos comprobar las fechas. Reintentá.';}
  };
}
function issue(field,message){
  const group=field.closest('details');
  if(group)group.open=true;
  const focus=field.closest('.field')?.querySelector('.m3-select-trigger')||field;
  const hint=document.createElement('small');hint.id='unitIssue';hint.textContent=message;
  field.parentElement.append(hint);
  focus.setAttribute('aria-invalid','true');focus.setAttribute('aria-describedby','unitIssue');
  focus.scrollIntoView?.({block:'center'});focus.focus({preventScroll:true});
  throw Error(message);
}
function clearIssue(){
  const focus=qs('#unidadForm [aria-describedby=unitIssue]');
  focus?.removeAttribute('aria-invalid');focus?.removeAttribute('aria-describedby');qs('#unitIssue')?.remove();
  setFeedback(qs('#formFeedback'),'');
}
function validateRoom(payload){
  const f=fields();
  if(!numberKey(payload.nombre))issue(f.nombre,'Ingresá un nombre o número de habitación.');
  if(!payload.tipo_unidad)issue(f.tipo_unidad,'Elegí el tipo de habitación.');
  if(f.superficie.value&&!f.superficie.validity.valid)issue(f.superficie,'Indicá una superficie positiva con hasta un decimal.');
  for(const k of ['capacidad_max','capacidad_adultos','capacidad_ninos']){
    if(!f[k].value||!Number.isInteger(payload[k])||!f[k].validity.valid)issue(f[k],'Ingresá una cantidad entera válida.');
  }
  if(payload.capacidad_adultos < 0 || payload.capacidad_adultos>payload.capacidad_max)issue(f.capacidad_adultos,'El máximo de adultos no puede superar las plazas.');
  if(payload.capacidad_ninos>payload.capacidad_max)issue(f.capacidad_ninos,'El máximo de niños no puede superar las plazas.');
  if(payload.capacidad_ninos+payload.capacidad_adultos<payload.capacidad_max)issue(f.capacidad_max,'Los límites de adultos y niños no alcanzan para completar esas plazas.');
  beds().forEach((v,i)=>{if(!Number.isInteger(v)||v<0||v>99)issue(f['bed'+i],'Usá una cantidad entera de 0 a 99.');});
}
function roomPayloads(){
  const f=fields(),base=buildUnitPayloadFromForm(qs('#unidadForm'),currentProfile,editingUnit);
  validateRoom(base);
  // Legacy fields represent a feasible occupancy. Independent limits are authoritative.
  Object.assign(base,{max_adultos:base.capacidad_adultos,max_ninos:base.capacidad_ninos,
    capacidad_ninos:base.capacidad_max-base.capacidad_adultos,
    numero:f.numero.value.trim(),sector:f.sector.value.trim(),superficie:f.superficie.value?Number(f.superficie.value):null,
    descripcion:f.descripcion.value.trim(),notas:f.notas.value.trim(),galeria:photos(),camas:bedLabels(),distribucion:beds(),revision:window.crypto.randomUUID()});
  if(!editingUnit&&f.serie.checked){
    const from=+f.desde.value,to=+f.hasta.value;
    if(!from||!f.desde.validity.valid)issue(f.desde,'Elegí el primer número.');
    if(!to||!f.hasta.validity.valid||to<from||to-from>=10)issue(f.hasta,'Indicá un intervalo de 1 a 10 habitaciones.');
    return Array.from({length:to-from+1},(_,i)=>({...base,nombre:base.nombre+' '+(from+i),numero:String(from+i),codigo:generateInternalCode('UNI')}));
  }
  if(!roomId(base))issue(f.numero,'Ingresá un identificador con letras o números.');
  return [base];
}
async function checkStays(old,next){
  if(old.activa&&!next.activa)await assertUnitCanBeDeactivated(currentProfile,currentProperty.id,old);
  if(next.capacidad_max>=old.capacidad_max && next.max_adultos>=old.capacidad_adultos && next.max_ninos>=old.capacidad_ninos)return;
  const rows=await listReservationsForAvailability(currentProfile,currentProperty.id,{requireFresh:true});
  const today=todayISO();
  for(const row of rows){
    if(!hasReservationConflict({reservations:[row],propertyId:currentProperty.id,unit:old,arrival:today,departure:'9999-12-31'}))continue;
    if(row.huespedes>next.capacidad_max || (row.ninos!=null && (row.ninos>next.max_ninos || row.huespedes-row.ninos>next.max_adultos)))
      throw Error('La nueva capacidad no alcanza para una reserva vigente o futura. Reasignala antes de reducir las plazas.');
  }
}
async function commitRooms(items,previous){
  const pid=currentProperty.id, parent=doc(db,'propiedades',pid);
  const refs=items.map(()=>previous?doc(db,'propiedades',pid,'unidades',previous.id):doc(collection(db,'propiedades',pid,'unidades')));
  await runTransaction(db,async tx=>{
    // Serialize concurrent inventory changes on the same lodging.
    const property=await tx.get(parent);
    if(!property.exists()||property.data().empresa_id!==currentProfile.empresa_id)throw Error('No se pudo verificar el alojamiento.');
    if(previous){
      const latest=(await tx.get(refs[0])).data();
      if(!latest||(latest.revision||'')!==previous.revision||JSON.stringify(latest.updated_at||null)!==JSON.stringify(previous.updated_at)||(latest.activa!==false)!==previous.activa)
        throw Error('La habitación cambió desde que se abrió. Revisá la versión actual antes de guardar.');
      await checkStays(previous,items[0]);
    }
    const inventory=await listUnitsByProperty(pid,{includeInactive:true,requireFresh:true});
    const used=new Set(inventory.filter(x=>x.id!==previous?.id).map(roomId));
    for(const item of items){
      if(used.has(roomId(item)))throw Error('Ya existe '+roomName(item)+' en este alojamiento. Revisá también las habitaciones inactivas.');
      used.add(roomId(item));
    }
    tx.update(parent,{inventario_revision:window.crypto.randomUUID()});
    items.forEach((item,i)=>previous?tx.update(refs[i],item):tx.set(refs[i],item));
  });
}
async function saveUnit(event){
  event.preventDefault();
  if(saving||!canManageProperties(currentProfile,currentProperty))return;
  const form=event.currentTarget,submit=qs('button[type=submit]',form);
  clearIssue();
  try{
    if(processing)throw Error('Esperá a que se procesen las fotos.');
    const items=roomPayloads();
    if(new Blob([JSON.stringify(items)]).size>8000000)throw Error('Reducí las fotos o la cantidad de habitaciones.');
    saving=true;form.inert=true;setButtonLoading(submit,true,'Guardando…');
    await commitRooms(items,editingUnit);
    const message=editingUnit?'Habitación actualizada.':items.length===1?'Habitación creada.':items.length+' habitaciones creadas.';
    guard.clear();resetForm();clearFilters();showToast(message,'success','Hecho');
    try{await loadUnits();}catch{qs('#unitWarning').hidden=false;qs('#unitWarning').textContent=message+' No se pudo actualizar el listado. Recargá la página para verlo.';}
  }catch(error){
    setFeedback(qs('#formFeedback'),error.message||'No se pudo guardar la habitación.','error');
    if(!qs('#unitIssue'))qs('#formFeedback').scrollIntoView?.({block:'center'});
  }finally{
    saving=false;form.inert=false;setButtonLoading(submit,false);updateGuide();
  }
}
function bindEditor(){
  const form=qs('#unidadForm');
  const dialog=createPropertyDraftDialog(qs('#propertyDraftDialog'));
  ask=dialog;
  guard=createPropertyDraftGuard({form,keyPrefix:'room:'+currentProfile.uid+':'+currentProperty.id,storage:window.sessionStorage,confirmAsync:dialog,onRestore:()=>{updateGuide();showPhotos();}});
  const leave=async()=>{
    if(saving)return;
    if(guard.dirty()&&!await ask({mode:'leave',discard:true}))return;
    guard.clear();resetForm();
  };
  qs('#unitBack').onclick=leave;
  qs('#btnCancelarEdicionUnidad').onclick=leave;
  window.addEventListener('beforeunload',event=>{
    if(!guard.dirty())return;
    guard.persist();event.preventDefault();event.returnValue='';
  });
  document.addEventListener('click',async event=>{
    const link=event.target.closest('a[href]');
    if(!link||!guard.dirty()||event.ctrlKey||event.metaKey||link.target==='_blank')return;
    event.preventDefault();event.stopImmediatePropagation();
    if(saving||!await ask({mode:'leave'}))return;
    guard.persist();guard.close();window.location.assign(link.href);
  },true);
  for(const type of ['input','change'])form.addEventListener(type,()=>{clearIssue();updateGuide();});
  qs('#camasContainer').onclick=event=>{
    const button=event.target.closest('[data-step]');
    if(!button)return;
    const field=button.parentElement.querySelector('input');
    field.value=Math.min(99,Math.max(0,+field.value+Number(button.dataset.step)));
    field.dispatchEvent(new window.Event('input',{bubbles:true}));
  };
  qs('#unitPhotos').onchange=async event=>{
    const input=event.target,files=[...input.files],list=photos(),token=epoch;
    input.value='';
    const status=qs('#photoMessage');
    if(files.length+list.length>5){status.textContent='Hasta 5 fotografías por habitación.';return;}
    processing=input.disabled=true;status.textContent='Procesando…';
    try{
      for(const file of files)list.push(await compress(file));
      if(token!==epoch)return;
      changePhotos(list);status.textContent='Fotos listas para guardar.';
    }catch{if(token===epoch)status.textContent='No pudimos procesar las fotos. Revisá el formato y el tamaño.';}
    finally{if(token===epoch)processing=input.disabled=false;}
  };
  qs('#roomPhotos').onclick=event=>{
    const button=event.target.closest('button');
    if(!button||processing)return;
    const list=photos();
    const [url]=list.splice(Number(button.dataset.cover??button.dataset.remove),1);
    if(button.hasAttribute('data-cover'))list.unshift(url);
    changePhotos(list);
  };
  qs('#previewRoom').onclick=()=>{
    const f=fields(),host=qs('#roomPublic');
    const lines=[roomName({nombre:f.nombre.value,numero:f.numero.value}),f.tipo_unidad.value,f.descripcion.value,
      [f.sector.value,f.superficie.value&&f.superficie.value+' m²'].filter(Boolean).join(' · '),
      f.capacidad_max.value+' plazas · hasta '+f.capacidad_adultos.value+' adultos y '+f.capacidad_ninos.value+' niños',
      bedLabels().join(' · '),[...form.querySelectorAll('#comodidadesUnidad input:checked')].map(i=>i.closest('label').textContent.trim()).join(' · ')];
    host.innerHTML=photos().map((url,i)=>'<img src="'+url+'" alt="Foto '+(i+1)+'">').join('')+lines.filter(Boolean).map(line=>'<p>'+escapeHtml(line)+'</p>').join('');
    qs('#roomPreview').showModal();
  };
}
async function editUnit(unitId) {
  editingUnit = units.find((item) => item.id === unitId) || null;
  if (!editingUnit) {
    showToast('La habitación ya no existe.', 'warning', 'Atención');
    return;
  }
  fillForm();
  setEditorVisible(true);
  await guard.open('edit:'+editingUnit.id+':'+(editingUnit.revision||editingUnit.updated_at?.seconds||'legacy'));
  qs('[name="nombre"]')?.focus();

}

async function changeRoomState(unit,active){
  const ref=doc(db,'propiedades',currentProperty.id,'unidades',unit.id);
  await runTransaction(db,async tx=>{
    const record=(await tx.get(ref)).data();
    if(!record || (record.revision||'')!==unit.revision || (record.activa!==false)!==unit.activa ||
      JSON.stringify(record.updated_at||null)!==JSON.stringify(unit.updated_at))
      throw Error('Esta habitación cambió. Actualizá la página para revisar su estado.');
    if(!active)await assertUnitCanBeDeactivated(currentProfile,currentProperty.id,unit);
    tx.update(ref,{activa:active,revision:window.crypto.randomUUID(),updated_at:serverTimestamp(),actualizado_por:currentProfile.uid});
  });
}
async function deleteUnit(unitId) {
  if (!canManageProperties(currentProfile,currentProperty)) return;
  const unit = units.find((item) => item.id === unitId);
  if (!unit || !unit.activa) return;
  if (!await confirmAppAction({title:'Desactivar habitación', message:`¿Desactivar “${unit.nombre || unit.codigo}”? Su historial se conserva.`, confirmLabel:'Desactivar', danger:true})) return;

  try {
    await changeRoomState(unit,false);
    showToast('Habitación desactivada. Se conserva su historial.', 'success', 'Hecho');
    await loadUnits();
  } catch (error) {
    showToast(error.message || 'No se pudo desactivar la habitación.', 'error', 'Error');
  }
}

async function reactivateUnit(unitId) {
  if (!canManageProperties(currentProfile,currentProperty)) return;
  const unit = units.find(item => item.id === unitId);
  if (!unit || unit.activa) return;
  if (!await confirmAppAction({title:'Reactivar habitación', message:`¿Reactivar “${unit.nombre}”? Volverá a estar disponible para nuevas reservas si el alojamiento también está activo.`, confirmLabel:'Reactivar'})) return;
  try {
    await changeRoomState(unit,true);
    showToast('Habitación reactivada.', 'success', 'Hecho');
    await loadUnits();
  } catch (error) {
    showToast(error.message || 'No se pudo reactivar la habitación.', 'error', 'Error');
  }
}

function bindTableActions() {
  const tbody = qs('#unidadesBody');
  tbody?.addEventListener('click', async (event) => {
    const copy=event.target.closest('.copyUnit');
    if(copy){startNewUnit(units.find(u=>u.id===copy.dataset.id));return;}
    const editBtn = event.target.closest('.btnEditUnit');
    if (editBtn) {
      editBtn.focus({preventScroll: true});
      await editUnit(editBtn.dataset.id);
      return;
    }
    const statusBtn = event.target.closest('.btnDeleteUnit,.btnReactivateUnit');
    if (!statusBtn || statusBtn.disabled) return;
    const id = statusBtn.dataset.id;
    statusBtn.disabled = true;
    try {
      if (statusBtn.classList.contains('btnDeleteUnit')) await deleteUnit(id);
      else await reactivateUnit(id);
    } finally {
      if (statusBtn.isConnected) {
        statusBtn.disabled = false;
        if (document.activeElement === document.body) statusBtn.focus({preventScroll: true});
      } else if (document.activeElement === document.body) {
        const replacement = [...tbody.querySelectorAll('.btnDeleteUnit,.btnReactivateUnit')]
          .find(button => button.dataset.id === id);
        replacement?.focus({preventScroll: true});
      }
    }
  });
}

async function init() {
  primeSidebarFromCache('propiedades');
  currentProfile = await requireAuth({ roles: ['superadmin', 'admin', 'soporte'], pageKey: 'propiedades' });
  if (!currentProfile || !canReadProperties(currentProfile)) return;

  const propertyId = getPropertyIdFromUrl();
  if (!propertyId) {
    qs('#unidadesRoot').innerHTML = `<div class="callout error">Falta el parámetro de propiedad.</div>`;
    return;
  }

  currentProperty = await getPropertyById(propertyId);
  if (!currentProperty || !canAccessProperty(currentProfile, currentProperty)) {
    qs('#unidadesRoot').innerHTML = `<div class="callout error">No tenés acceso a esta propiedad.</div>`;
    return;
  }

  const editLodging = qs('#editLodgingFromRooms');
  if (editLodging && canManageProperties(currentProfile,currentProperty)) {
    editLodging.href = `propiedades.html?editar=${encodeURIComponent(currentProperty.id)}`;
    editLodging.hidden = false;
  }
  const owner = isAdmin(currentProfile);
  if (owner) {
    document.body.classList.add('owner-setup');
    qs('#btnNuevaUnidad').textContent = '+ Agregar habitación';
    qs('#unitList thead th').remove();
    qs('#unit_codigo').closest('.field').hidden = true;
    qs('#unitList .management-list-heading h3').textContent = 'Habitaciones';
    qs('#unitList .management-list-heading p').textContent = 'Cargá cada habitación, cabaña o departamento que reservás por separado.';
  }
  renderTopbar({
    title: `Habitaciones · ${currentProperty.nombre}`,
    subtitle: owner ? '' : 'Consultá, editá o cambiá el estado de las habitaciones.',
    actionsHtml: `
      <a class="btn-ghost owner-back-link" href="propiedades.html?volver=habitaciones">‹ Alojamientos</a>
      ${canCreateReservations(currentProfile) && currentProperty.activo ? `<a class="btn-secondary owner-room-booking-link" href="nueva_reserva.html?propiedad=${encodeURIComponent(currentProperty.id)}">${owner ? 'Nueva reserva' : 'Nueva reserva'}</a>` : ''}
    `
  });

  const propertyContext = qs('#unitPropertyContext');
  if (propertyContext) propertyContext.textContent = `${currentProperty.nombre} · ${currentProperty.ciudad || (owner ? 'Alojamiento' : currentProperty.codigo || 'Alojamiento')}`;
  bindCommonActions();
  fillTypeOptions();
  bindSearch();bindEditor();
  if(!currentProperty.activo){
    qs('#unitWarning').hidden=false;
    qs('#unitWarning').textContent='Alojamiento inactivo. Podés consultar las habitaciones, pero no recibir nuevas reservas.';
  }
  resetForm();
  if (!canManageProperties(currentProfile,currentProperty)) {
    qs('#unidadForm').hidden = true;
    qs('#btnNuevaUnidad')?.setAttribute('hidden','hidden');
  }
  qs('#btnNuevaUnidad')?.addEventListener('click',()=>startNewUnit());
  bindTableActions();

  qs('#unidadForm')?.addEventListener('submit', saveUnit);

  qs('#propertyResume').innerHTML = `
    <div class="stat-item"><span>Propiedad</span><strong>${escapeHtml(currentProperty.nombre)}</strong></div>
    <div class="stat-item"><span>Código</span><strong>${escapeHtml(currentProperty.codigo || '—')}</strong></div>
    <div class="stat-item"><span>Ciudad</span><strong>${escapeHtml(currentProperty.ciudad || '—')}</strong></div>
    <div class="stat-item"><span>Check-in / out</span><strong>${escapeHtml(currentProperty.check_in)} / ${escapeHtml(currentProperty.check_out)}</strong></div>
  `;

  try {
    await loadUnits();
    if(owner && new URLSearchParams(window.location.search).get('agregar')==='1'){
      window.history.replaceState(null,'','unidades.html?propiedad='+encodeURIComponent(currentProperty.id));
      startNewUnit();
    }
  } catch (error) {
    showToast(error.message || 'No se pudieron cargar las unidades.', 'error', 'Error');
  }
}

init();
