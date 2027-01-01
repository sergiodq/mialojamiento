import {
  APP_NAME,
  confirmAppAction,
  requireAuth,
  canCreateReservations,
  escapeHtml,
  isSoporte,
  isAdmin,
  buildSupportPatch,
  RESERVATION_STATUSES,
  renderTopbar,
  primeSidebarFromCache,
  listScopedProperties,
  listUnitsByProperty,
  listReservationsForAvailability,
  hasReservationConflict,
  canKeepManualReservationUnit,
  ACTIVE_RESERVATION_STATUSES,
  normalizeText,
  getReservationById,
  getPropertyById,
  canAccessReservation,
  buildReservationPayload,
  saveReservationWithLocks,
  formatDate,
  todayISO,
  addDaysISO,
  qs,
  fillSelectOptions,
  showToast,
  setFeedback,
  setButtonLoading
} from './app-helpers.js';
import { logoutUser } from './auth.js';
import { db, doc, runTransaction } from './firebase-config.js';

let currentProfile = null;
let properties = [];
let units = [];
let catalogUnits = [];
let availabilityRequest = 0;
let availability = { state: 'idle', reservations: [] };
let unitRequest = 0;
let unitsUnavailable = false;
let savingReservation = false;
let manualUnitPreferred = false;
let editingReservation = null;

function updateReservationPageChrome() {
  const isEditing = Boolean(editingReservation);
  const pageTitle = isEditing ? 'Editar reserva' : 'Nueva reserva';
  const pageSubtitle = isEditing
    ? 'Actualizá los datos de la reserva.'
    : 'Elegí alojamiento, fechas y habitación para comenzar.';

  document.title = `${APP_NAME} · ${pageTitle}`;
  const owner = isAdmin(currentProfile);
  const backHref = canCreateReservations(currentProfile) ? 'dashboard.html#reservas' : 'dashboard.html';
  const cancel = qs('#reservationCancel');
  if (cancel) cancel.href = backHref;

  renderTopbar({
    title: pageTitle,
    subtitle: pageSubtitle,
    actionsHtml: `<a class="btn-ghost ${owner ? 'owner-back-link' : ''}" href="${backHref}">${owner ? '‹ Reservas' : 'Volver'}</a>`
  });

  const title = qs('#reservationPageTitle');
  if (title) title.textContent = 'Datos de la reserva';

  const submit = qs('#reservaForm button[type="submit"]');
  if (submit) submit.textContent = isEditing ? 'Guardar cambios' : 'Guardar reserva';
}

function setupOwnerReservationFields(){
  const f=qs('#reservaForm'), edit=!!getUrlParams().reservationId;
  const steps=[...f.querySelectorAll('[data-reservation-step]')];
  const [first,guest,last]=steps.map(s=>s.querySelector('.form-grid'));
  document.body.classList.add('owner-reservation');
  if(!edit){document.body.classList.add('owner-booking');f.dataset.ownerWizard='true'}
  else document.body.classList.add('owner-editing');
  const names=['Disponibilidad','Huésped','Confirmación'];
  steps.forEach((step,i)=>{
    const title=step.querySelector('h4');
    title.textContent=['Fechas y habitación','Datos del huésped','Confirmación y pago'][i];
    qs(`[data-step-indicator="${i}"]`).textContent=names[i];
    if(edit){
      const toggle=document.createElement('button');
      toggle.type='button';toggle.className='sectionSwitch';toggle.textContent=title.textContent;
      title.replaceChildren(toggle);
      const grid=step.querySelector('.form-grid');
      grid.id='bookingEditSection'+i;toggle.setAttribute('aria-controls',grid.id);
      const expand=open=>{grid.hidden=!open;toggle.setAttribute('aria-expanded',String(open))};
      toggle.onclick=()=>expand(grid.hidden);expand(true);
      grid.addEventListener('invalid',()=>expand(true),true);
    }
  });
  qs('.reservation-intro').textContent=edit?'Revisá los datos antes de guardar los cambios.':'Elegí fechas y habitación para continuar.';
  for(const [id,label] of Object.entries({fecha_inicio:'Entrada',fecha_fin:'Salida',unidad_id:'Habitación',total:'Importe total ($)',observaciones:'Notas internas'}))qs(`label[for="${id}"]`).textContent=label;
  const field=id=>qs('#'+id).closest('.field');
  const input=(name,title,type='text',attrs='')=>`<div class="field"><label for="${name}">${title}</label><input id="${name}" name="${name}" type="${type}" ${attrs} maxlength="180"></div>`;
  first.insertAdjacentHTML('afterbegin','<div class="field full"><label for="operacion">Tipo de operación</label><select id="operacion" name="operacion"><option value="">Reserva</option><option value="bloqueada">Bloqueo</option><option value="mantenimiento">Mantenimiento</option></select></div>');
  first.append(field('huespedes'),field('unidad_id'),qs('[name=usar_unidad_manual]').closest('.field'),qs('#unidadManualWrap'));
  field('unidad_id').insertAdjacentHTML('beforebegin','<p id="ownerBookingDates" class="full owner-booking-dates"></p>');
  field('unidad_id').insertAdjacentHTML('beforeend','<div id="roomChoice"></div><button type="button" class="btn-ghost" id="ownerReviseDates" hidden>Cambiar fechas</button>');
  qs('#ownerReviseDates').onclick=()=>{const el=qs('#fecha_inicio');(el.nextElementSibling?.querySelector('button')||el).focus()};
  guest.insertAdjacentHTML('beforeend',input('telefono','Teléfono / WhatsApp','tel','autocomplete="tel" placeholder="+54 …"')+input('correo','Correo electrónico','email','autocomplete="email" placeholder="nombre@correo.com"')+input('documento','Documento','text','placeholder="DNI o pasaporte"')+input('origen','Procedencia','text','placeholder="Ciudad o provincia"'));
  const money='step="0.01" min="0" inputmode="decimal"';
  const notes=field('observaciones');
  field('total').insertAdjacentHTML('beforebegin',input('tarifa','Valor por noche ($)','number',money));
  notes.insertAdjacentHTML('beforebegin',input('pagado','Importe recibido ($)','number',money)+`<div class="field"><label for="medio">Medio de pago</label><select id="medio" name="medio"><option value="">Sin indicar</option>${['Transferencia','Efectivo','Tarjeta','Otro'].map(v=>`<option>${v}</option>`).join('')}</select></div><div class="field full"><label for="motivo">Motivo de cancelación</label><input id="motivo" name="motivo" maxlength="240"></div>`);
  if(edit){
    const editor=document.createElement('div');
    editor.className='reservation-editor-fields';
    f.insertBefore(editor,steps[0]);
    editor.append(...steps);
  }
  {
    qs('#formFeedback').insertAdjacentHTML('beforebegin',`<aside id="ownerBookingReview" class="reservation-summary" aria-labelledby="bookingSummaryTitle">
      <h4 id="bookingSummaryTitle">Resumen de la estadía</h4>
      <dl class="reservation-summary-list">
        <div><dt>Alojamiento</dt><dd id="reviewProperty">Sin seleccionar</dd></div>
        <div><dt>Habitación</dt><dd id="reviewRoom">Sin seleccionar</dd></div>
        <div><dt>Fechas</dt><dd id="reviewDates">Sin seleccionar</dd><dd id="reviewNights" class="review-nights" hidden></dd></div>
        <div id="reviewGuestGroup"><dt>Huéspedes</dt><dd id="reviewParty"></dd><dd id="reviewGuest" class="review-guest" hidden></dd></div>
        <div id="reviewOperationGroup" hidden><dt>Operación</dt><dd id="reviewOperation"></dd></div>
      </dl>
      <div id="reviewPayment" class="reservation-summary-payment" hidden>
        <dl><div><dt>Estado</dt><dd id="reviewStatus"></dd></div><div><dt>Total</dt><dd id="reviewTotal"></dd></div><div><dt>Recibido</dt><dd id="reviewPaid"></dd></div><div class="review-balance"><dt>Saldo</dt><dd id="reviewBalance"></dd></div></dl>
      </div>
    </aside>`);
  }
  if(edit){
    const summary=qs('#ownerBookingReview');
    summary.insertAdjacentHTML('afterbegin','<button type="button" id="editReviewToggle" aria-expanded="false" aria-controls="editReviewContent">Resumen de la estadía</button><p id="editReviewCompact"></p>');
    const content=document.createElement('div');content.id='editReviewContent';
    summary.append(content);content.append(summary.querySelector('.reservation-summary-list'),summary.querySelector('.reservation-summary-payment'));
    const toggle=qs('#editReviewToggle');
    toggle.onclick=()=>toggle.setAttribute('aria-expanded',String(toggle.getAttribute('aria-expanded')!=='true'));
  }
  f.dispatchEvent(new window.Event('owner-booking-ready',{bubbles:true}));
}

function bookingEnhancements(record){
 const f=qs('#reservaForm'),get=id=>qs('#'+id),v=id=>get(id).value, type=get('operacion');
 const blocked=['bloqueada','mantenimiento'];
 const extra=['tarifa','pagado','medio','telefono','correo','documento','origen','motivo'];
 const sync=el=>el.dispatchEvent(new window.Event('m3:sync'));
 for(const k of extra)if(record?.[k]!=null)get(k).value=record[k]|| (k==='pagado'?'0':'');
 if(blocked.includes(record?.estado))type.value=record.estado;
 sync(type);sync(get('medio'));
 const status=get('estado');
 for(const option of status.options)option.hidden=blocked.includes(option.value);
 function mode(){
   const b=!!type.value;
   f.dataset.block=String(b);
   if(b)status.value=type.value;
   else if(blocked.includes(status.value))status.value='pendiente';
   sync(status);
   for(const id of ['total','tarifa','pagado','medio','cliente','telefono','correo','documento','origen','huespedes','guestChildren','estado']){
     const el=get(id);el.closest('.field').hidden=b;el.disabled=b;
   }
   if(b){get('huespedes').value=1;get('guestChildren').value=0}
   updateCapacityHint();
   get('cliente').required=!b;
   qs('[data-reservation-step="1"]').classList.toggle('skipGuest',b);
   qs('[data-step-indicator="1"]').hidden=b;
   f.dispatchEvent(new window.Event('owner-booking-ready'));
   void refreshAvailability();
 }
 type.addEventListener('change',mode);
 if(!record){
   const suggestions=document.createElement('div');
   suggestions.className='guestMatches';get('cliente').after(suggestions);
   get('cliente').addEventListener('input',()=>{
     suggestions.replaceChildren();
     const q=normalizeText(v('cliente'));
     if(q.length<3||availability.state!=='ready')return;
     const seen=new Set();
     for(const item of availability.reservations){
       if(item.propiedad_id!==v('propiedad_id') || ['bloqueada','mantenimiento'].includes(item.estado) || !normalizeText(item.cliente).includes(q))continue;
       const key=[item.cliente,item.telefono,item.correo].join('|');
       if(seen.has(key))continue;
       seen.add(key);
       const btn=document.createElement('button');btn.type='button';btn.className='btn-ghost';
       btn.textContent='Reutilizar datos de '+item.cliente+(item.telefono?' · …'+String(item.telefono).slice(-4):'');
       btn.onclick=()=>{
         for(const k of ['cliente','telefono','correo','documento','origen'])if(k==='cliente'||!v(k))get(k).value=item[k]||'';
         suggestions.replaceChildren();get('telefono').dispatchEvent(new window.Event('input',{bubbles:true}));get('telefono').focus();
       };
       suggestions.append(btn);
       if(seen.size===3)break;
     }
   });
   get('propiedad_id').addEventListener('change',()=>suggestions.replaceChildren());
 }
 function summary(e){
   const n=(Date.parse(v('fecha_fin'))-Date.parse(v('fecha_inicio')))/86400000;
   const nights=n>0?n+(n===1?' noche':' noches'):'';
   get('ownerBookingDates').textContent=nights;
   if(n>0 && v('tarifa') && ['tarifa','fecha_inicio','fecha_fin'].includes(e?.target?.id))get('total').value=(n*Number(v('tarifa'))).toFixed(2);
   const total=Number(v('total')),paid=Number(v('pagado'));
   get('pagado').setCustomValidity(!type.value && paid>total?'El pago supera el importe total.':'');
   const cash=x=>x.toLocaleString('es-AR',{style:'currency',currency:'ARS'});
   const label=id=>get(id).selectedOptions[0]?.textContent;
   const room=qs('[name=usar_unidad_manual]').checked?v('unidad_manual'):label('unidad_id');
   const line=[label('propiedad_id'),room].filter(Boolean).join(' · ');
   const dates=nights?formatDate(v('fecha_inicio'))+' → '+formatDate(v('fecha_fin'))+' · '+nights:'';
   const adults=Number(v('huespedes'))-Number(v('guestChildren'));
   const party=[adults+(adults===1?' adulto':' adultos'),Number(v('guestChildren'))?v('guestChildren')+(v('guestChildren')==='1'?' niño':' niños'):''].filter(Boolean).join(' · ');
   if(get('reviewProperty')){
     const set=(id,value)=>{get(id).textContent=value};
     set('reviewProperty',v('propiedad_id')?label('propiedad_id'):'Sin seleccionar');
     set('reviewRoom',(qs('[name=usar_unidad_manual]').checked?v('unidad_manual'):v('unidad_id')?room:'')||'Sin seleccionar');
     set('reviewDates',nights?formatDate(v('fecha_inicio'))+' – '+formatDate(v('fecha_fin')):'Sin seleccionar');
     set('reviewNights',nights);get('reviewNights').hidden=!nights;
     set('reviewParty',party);set('reviewGuest',v('cliente').trim());get('reviewGuest').hidden=!v('cliente').trim();
     get('reviewGuestGroup').hidden=!!type.value;get('reviewOperationGroup').hidden=!type.value;
     set('reviewOperation',label('operacion'));get('reviewPayment').hidden=!!type.value;
     set('reviewStatus',label('estado'));set('reviewTotal',cash(total));
     const paymentUnknown=record && record.pagado==null && !v('pagado');
     set('reviewPaid',paymentUnknown?'Sin registrar':cash(paid));set('reviewBalance',paymentUnknown?'Sin registrar':cash(total-paid));
     if(get('editReviewCompact'))set('editReviewCompact',[type.value?label('operacion'):v('cliente').trim(),nights,room].filter(Boolean).join(' · '));
   }else{
   get('ownerBookingReview').textContent=[line,dates,type.value?label('operacion'):[v('cliente'),Number(v('huespedes'))-Number(v('guestChildren'))+(Number(v('huespedes'))-Number(v('guestChildren'))===1?' adulto':' adultos'), Number(v('guestChildren'))?v('guestChildren')+(v('guestChildren')==='1'?' niño':' niños'):'',label('estado')].filter(Boolean).join(' · '),
    type.value?'':record && record.pagado==null && !v('pagado')?'Total '+cash(total)+' · Pago sin registrar':`Total ${cash(total)} · Recibido ${cash(paid)}\nSaldo ${cash(total-paid)}`].filter(Boolean).join('\n');
   }
   get('motivo').closest('.field').hidden=status.value!=='cancelada';
 }
 for(const event of ['input','change'])f.addEventListener(event,summary);
 f.addEventListener('room-refresh',summary);
 mode();summary();
 if(record){
   const log=document.createElement('details');
   log.className='full bookingLog';
   log.innerHTML='<summary>Historial de la reserva</summary>';
   const entry=(date,actor,text)=>{
     const p=document.createElement('p'),time=date?.toDate?.()||new Date(date?.seconds?date.seconds*1000:date);
     p.textContent=[date && !isNaN(time)?time.toLocaleString('es-AR'):'',actor,text].filter(Boolean).join(' · ');log.append(p);
   };
   entry(record.created_at,record.creado_por_nombre,'Creación');
   entry(record.updated_at,record.actualizado_por_nombre,'Última actualización');
   for(const item of [...(record.historial||[])].reverse())entry(item.fecha,item.actor,[item.accion,item.motivo].filter(Boolean).join(' · '));
   qs('.reservation-form-actions').before(log);
 }
}
function showRooms(select,visible){
 const host=qs('#roomChoice');if(!host)return;
 host.hidden=!visible;
 host.replaceChildren();
 if(visible)for(const option of select.options){
   const u=units.find(x=>x.id===option.value);if(!u)continue;
   const btn=document.createElement('button');
   btn.type='button';btn.disabled=option.dataset.occupied==='true';
   btn.setAttribute('aria-pressed',String(option.selected));
   const title=document.createElement('strong');title.textContent=roomLabel(u);
   const desc=document.createElement('span');
   desc.textContent=`${u.capacidad_max} plazas${u.limites?' · Hasta '+u.capacidad_adultos+' adultos y '+u.capacidad_ninos+' niños':''} · ${!groupFits(u)?'Capacidad insuficiente':btn.disabled?'Ocupada':'Disponible'}`;
   btn.append(title,desc);
   btn.onclick=()=>{select.value=u.id;select.dispatchEvent(new window.Event('change',{bubbles:true}));select.dispatchEvent(new window.Event('m3:sync'));host.querySelector('[aria-pressed=true]')?.focus({preventScroll:true})};
   host.append(btn);
 }
 qs('#reservaForm').dispatchEvent(new window.Event('room-refresh'));
}

let clearDraft=()=>{};

async function restoreBooking(f){
 const key='dp-stay:'+(currentProfile.uid||currentProfile.id)+':'+currentProfile.empresa_id+':'+(editingReservation?.id||window.location.search);
 let saved;
 try{saved=JSON.parse(window.sessionStorage.getItem(key))}catch{return}
 const clear=()=>{try{window.sessionStorage.removeItem(key)}catch{}};
 clearDraft=clear;
 if(saved && Date.now()-saved.at<86400000 && saved.version===JSON.stringify(editingReservation?.updated_at??null) && properties.some(p=>p.id===saved.data.propiedad_id) && await confirmAppAction({title:'Reserva sin terminar',message:'¿Querés recuperar el borrador de esta sesión?',confirmLabel:'Recuperar',cancelLabel:'Descartar'})){
   const data=saved.data;
   qs('#propiedad_id').value=data.propiedad_id;
   await loadUnits(data.propiedad_id,data.unidad_id);
   for(const [name,value] of Object.entries(data)){
     const el=f.elements.namedItem(name);if(!el||!el.name)continue;
     if(el.type==='checkbox')el.checked=value;else el.value=value;
     el.dispatchEvent(new window.Event(el.tagName==='SELECT'?'m3:sync':'input'));
   }
   manualUnitPreferred=qs('[name=usar_unidad_manual]').checked;
   updateManualMode();updateDateLimits();updateCapacityHint();
   qs('#operacion').dispatchEvent(new window.Event('change',{bubbles:true}));
   qs('#total').value=data.total||'';
   await refreshAvailability();
 }else clear();
 const save=()=>{
  if(reservationSaved)return;
  const data=Object.fromEntries([...f.elements].filter(el=>el.name).map(el=>[el.name,el.type==='checkbox'?el.checked:el.value]));
  try{window.sessionStorage.setItem(key,JSON.stringify({at:Date.now(),version:JSON.stringify(editingReservation?.updated_at??null),data}))}catch{}
 };
 for(const event of ['input','change'])f.addEventListener(event,save);
}

let reservationSaved = false;
function guardReservation(form) {
  const snapshot = () => JSON.stringify([...form.elements]
    .filter(el => el.name && !el.disabled && !['button','submit'].includes(el.type))
    .map(el => [el.name, el.type === 'checkbox' ? el.checked : el.value]));
  const initial = snapshot();
  let touched = false;
  const dirty = () => touched && !reservationSaved && snapshot() !== initial;
  for (const type of ['input','change']) form.addEventListener(type, () => { touched = true; if(isSoporte(currentProfile))reservationSaved=false; }, true);
  window.addEventListener('beforeunload', event => {
    if (!dirty()) return;
    event.preventDefault();
    event.returnValue = true;
  });
  document.addEventListener('click', async event => {
    const link = event.target.closest('a[href], #btnLogoutSidebar');
    if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey ||
        link.target === '_blank' || link.getAttribute('href')?.startsWith('#') || !dirty()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!await confirmAppAction({title:'Cambios sin guardar', message:'Si salís ahora, vas a perder los cambios de esta reserva.',
      confirmLabel:'Descartar cambios', cancelLabel:'Seguir editando', danger:true})) return;
    clearDraft(); touched = false;
    if (link.id === 'btnLogoutSidebar') await logoutUser();
    else window.location.assign(link.href);
  }, true);
}

function bindCommonActions() {
  qs('#btnLogoutSidebar')?.addEventListener('click', logoutUser);
}

function getUrlParams() {
  const params = new URLSearchParams(window.location.search);
  return {
    reservationId: params.get('id') || '',
    presetPropertyId: params.get('propiedad') || ''
  };
}

function fillStatuses() {
  const select = qs('[name="estado"]');
  if (!select) return;
  select.innerHTML = RESERVATION_STATUSES
    .filter((status) => getUrlParams().reservationId || status !== 'cancelada')
    .map((status) => `<option value="${status}">${status}</option>`)
    .join('');
}

function updateManualMode() {
  if (unitsUnavailable) return;
  const manualCheckbox = qs('[name="usar_unidad_manual"]');
  const manualWrap = qs('#unidadManualWrap');
  const unitSelect = qs('[name="unidad_id"]');
  const hint = qs('#unitHint');

  const propertyId = qs('[name="propiedad_id"]').value;
  const legacyLabel = editingReservation?.unidad || editingReservation?.unidad_nombre || '';
  const hasCatalog = catalogUnits.length > 0;
  const canUseManual = Boolean(propertyId) && canKeepManualReservationUnit({
    catalogUnits, propertyId, manualLabel: legacyLabel, existingReservation: editingReservation
  });
  const manual = canUseManual && (!hasCatalog || manualUnitPreferred);

  unitSelect.required = !manual && !isSoporte(currentProfile);
  qs('#unidad_manual').required = manual && !hasCatalog && !isSoporte(currentProfile);
  manualCheckbox.checked = manual;
  manualCheckbox.disabled = !canUseManual || !hasCatalog;
  manualCheckbox.closest('label').hidden = !canUseManual;
  qs('[name="unidad_manual"]').readOnly = hasCatalog;
  if (!propertyId) {
    hint.textContent = 'Seleccioná un alojamiento para ver sus habitaciones.';
  } else if (!hasCatalog) {
    hint.textContent = 'No hay habitaciones cargadas. Ingresá una manualmente.';
  } else if (!units.length && !manual) {
    hint.textContent = 'No hay habitaciones activas en el catálogo.';
  } else if (manual) {
    hint.textContent = 'Podés conservar la habitación manual original o elegir una del catálogo.';
  } else {
    hint.textContent = qs('#reservaForm').dataset.ownerWizard === 'true' ? '' : 'Elegí una habitación del catálogo.';
  }

  if (manual) {
    manualWrap?.removeAttribute('hidden');
    unitSelect?.setAttribute('disabled', 'disabled');
  } else {
    manualWrap?.setAttribute('hidden', 'hidden');
    unitSelect?.removeAttribute('disabled');
  }

  if (isSoporte(currentProfile)) {
    manualCheckbox.disabled = true;
    unitSelect.disabled = true;
  }
  updateCapacityHint();
}

function updateCapacityHint() {
  const manual = qs('[name="usar_unidad_manual"]')?.checked;
  const unitId = qs('[name="unidad_id"]')?.value || '';
  const manualCapacity = qs('[name="capacidad_manual"]')?.value || '';
  const hint = qs('#capacityHint');
  const guests = qs('#huespedes');
  const limit = Number(manual ? manualCapacity : units.find(item => item.id === unitId)?.capacidad_max);
  if (limit > 0) guests.max = String(limit);
  else guests.removeAttribute('max');
  const error = qs('#capacityError');
  error.hidden = !(limit > 0 && Number(guests.value) > limit);
  error.textContent = error.hidden ? '' : 'La capacidad máxima es de ' + limit + '. Corregí la cantidad o elegí otra habitación.';

  if (manual) {
    hint.textContent = manualCapacity
      ? `Capacidad: ${manualCapacity} huésped(es).`
      : 'Podés indicar la capacidad para controlar la cantidad de huéspedes.';
    return;
  }

  const unit = units.find((item) => item.id === unitId);
  if(unit && !groupFits(unit) && error.hidden){
    error.hidden=false;
    error.textContent='El grupo supera los límites de adultos o niños. Cambiá las cantidades o elegí otra habitación.';
  }
  hint.textContent = unit
    ? `Capacidad máxima: ${unit.capacidad_max}. Adultos: ${unit.capacidad_adultos}. Niños: ${unit.capacidad_ninos}.`
    : qs('#reservaForm').dataset.ownerWizard === 'true'
      ? 'Elegí una habitación para ver cuántas personas entran.'
      : 'Seleccioná una unidad para ver su capacidad.';
}

async function loadProperties() {
  properties = await listScopedProperties(currentProfile, { includeInactive: Boolean(getUrlParams().reservationId) });
  const select = qs('[name="propiedad_id"]');

  fillSelectOptions(select, properties, {
    valueKey: 'id',
    labelBuilder: (property) => `${property.nombre} · ${property.codigo || property.ciudad || property.id}`
  });
}

async function loadUnits(propertyId, preserveSelection = '') {
  const request = ++unitRequest;
  const select = qs('[name="unidad_id"]');
  const hint = qs('#unitHint');
  const retry = qs('#retryUnits');
  const manualCheckbox = qs('[name="usar_unidad_manual"]');
  const actions = [
    qs('#reservationWizardNext'),
    qs('#reservaForm button[type="submit"]')
  ];

  retry.hidden = true;
  ++availabilityRequest;
  availability = { state: 'idle', reservations: [] };
  qs('#reservationAvailability').textContent = '';
  qs('#retryAvailability').hidden = true;
  units = [];
  catalogUnits = [];
  unitsUnavailable = Boolean(propertyId);
  if (propertyId) {
    select.disabled = true;
    select.replaceChildren();
    manualCheckbox.disabled = true;
    qs('#unidadManualWrap').hidden = true;
    hint.textContent = 'Cargando habitaciones…';
    qs('#capacityHint').textContent = '';
    if (!isSoporte(currentProfile)) {
      actions.forEach(button => { button.disabled = button.type === 'submit' || qs('#reservaForm').dataset.ownerWizard !== 'true'; });
    }
  }

  try {
    const loadedUnits = propertyId
      ? await listUnitsByProperty(propertyId, { includeInactive: true })
      : [];
    if (request !== unitRequest) return;
    catalogUnits = loadedUnits;
    units = loadedUnits.filter(unit => unit.activa !== false ||
      (editingReservation?.propiedad_id === propertyId && editingReservation.unidad_id === unit.id));
  } catch {
    if (request !== unitRequest) return;
    hint.textContent = 'No se pudieron cargar las habitaciones.';
    retry.onclick = () => loadUnits(propertyId, preserveSelection);
    retry.hidden = false;
    return;
  }

  unitsUnavailable = false;
  actions.forEach(button => { button.disabled = savingReservation; });

  select.innerHTML = units.length
    ? `<option value="">${qs('#reservaForm').dataset.ownerWizard === 'true' ? 'Elegí una habitación' : 'Seleccionar unidad...'}</option>${units
        .map((unit) => `<option value="${escapeHtml(unit.id)}">${escapeHtml(roomLabel(unit))}</option>`)
        .join('')}`
    : '<option value="">Sin unidades activas</option>';

  if (preserveSelection && units.some((item) => item.id === preserveSelection)) {
    select.value = preserveSelection;
  }

  updateManualMode();
  void refreshAvailability();
}

async function fillEditData() {
  if (!editingReservation) return;

  qs('[name="cliente"]').value = editingReservation.cliente || '';
  qs('[name="fecha_inicio"]').value = editingReservation.fecha_inicio || '';
  qs('[name="fecha_fin"]').value = editingReservation.fecha_fin || '';
  // Mantener sincronizado el calendario Material 3 al abrir una reserva existente.
  for (const fieldName of ['fecha_inicio','fecha_fin']) {
    qs(`[name="${fieldName}"]`)?.dispatchEvent(new window.Event('input'));
  }
  qs('[name="estado"]').value = editingReservation.estado || 'pendiente';
  qs('[name="huespedes"]').value = editingReservation.huespedes || 1;
  qs('#guestChildren').value=editingReservation.ninos??0;
  qs('[name="total"]').value = editingReservation.total || '';
  qs('[name="observaciones"]').value = editingReservation.observaciones || '';
  qs('[name="propiedad_id"]').value = editingReservation.propiedad_id || '';

  await loadUnits(editingReservation.propiedad_id, editingReservation.unidad_id || '');

  const isManual = !editingReservation.unidad_id;
  manualUnitPreferred = isManual;
  qs('[name="unidad_manual"]').value = isManual ? (editingReservation.unidad || editingReservation.unidad_nombre || '') : '';
  qs('[name="capacidad_manual"]').value = isManual ? (editingReservation.capacidad_unidad || '') : '';
  updateManualMode();
  updateCapacityHint();

  updateReservationPageChrome();
  updateDateLimits();
  renderAvailability();
}

function updateDateLimits() {
  const arrival = qs('[name="fecha_inicio"]');
  const departure = qs('[name="fecha_fin"]');
  if (!arrival || !departure) return;
  if (!editingReservation) {
    arrival.min = todayISO();
    departure.min = addDaysISO(arrival.value && arrival.value >= arrival.min ? arrival.value : arrival.min, 1);
  } else {
    // Ediciones históricas: mostrar las fechas existentes sin ocultarlas.
    arrival.removeAttribute('min');
    departure.removeAttribute('min');
  }
  if (departure.value && arrival.value && departure.value <= arrival.value) {
    departure.setCustomValidity('La salida debe ser posterior al ingreso.');
  } else {
    departure.setCustomValidity('');
  }
}

function availabilityInput() {
  return {
    propertyId: qs('[name="propiedad_id"]').value,
    arrival: qs('[name="fecha_inicio"]').value,
    departure: qs('[name="fecha_fin"]').value,
    editingId: editingReservation?.id || ''
  };
}

function conflictsForManual(reservations, input, manualLabel, catalog) {
  const canonicalUnits = catalog.filter(unit => [unit.codigo, unit.nombre]
    .some(alias => alias && normalizeText(alias) === normalizeText(manualLabel)));
  return hasReservationConflict({ reservations, ...input, manualLabel }) ||
    canonicalUnits.some(unit => hasReservationConflict({ reservations, ...input, unit, manualLabel }));
}

function roomLabel(unit){
  const id=unit.numero || (!unit.codigo?.startsWith('UNI-') && unit.codigo);
  return id && !normalizeText(unit.nombre).split('-').includes(normalizeText(id))?id+' · '+unit.nombre:unit.nombre;
}
function groupFits(unit){
  if(qs('#reservaForm')?.dataset.block==='true')return true;
  const total=Number(qs('#huespedes').value||1), children=Number(qs('#guestChildren').value);
  if(children<0 || children>total || !Number.isInteger(children))return false;
  if(!unit)return true;
  return total<=unit.capacidad_max && (!unit.limites || (children<=unit.capacidad_ninos && total-children<=unit.capacidad_adultos));
}
function renderAvailability() {
  const hint = qs('#reservationAvailability');
  const retry = qs('#retryAvailability');
  const select = qs('[name="unidad_id"]');
  const active = ACTIVE_RESERVATION_STATUSES.has(qs('[name="estado"]').value);
  const manual = qs('[name="usar_unidad_manual"]').checked;
  const input = availabilityInput();
  const manualInput = qs('[name="unidad_manual"]');
  const manualLabel = manualInput.value.trim();
  hint.dataset.state=availability.state;
  const ready = availability.state === 'ready' && active;
  const manualOccupied = ready && manual && manualLabel &&
    conflictsForManual(availability.reservations, input, manualLabel, catalogUnits);
  const selectedRoom=units.find(u=>u.id===select.value);
  const children=qs('#guestChildren');
  children.max=qs('#huespedes').value||'1';
  const occupiedMessage = !manual && selectedRoom && !groupFits(selectedRoom)
    ? 'Revisá el total de huéspedes y los límites de adultos y niños.'
    : 'La habitación elegida está ocupada. Cambiá la habitación o las fechas.';

  retry.hidden = availability.state !== 'error' || !active;
  let availableCount = 0;
  let selectedOccupied = false;
  const reviseDates = qs('#ownerReviseDates');
  for (const option of select.options) {
    const unit = units.find(item => item.id === option.value);
    if (!unit) continue;
    const incompatible = !groupFits(unit);
    const occupied = (ready && hasReservationConflict({ reservations: availability.reservations, ...input, unit })) || incompatible;
    if (!occupied) availableCount++;
    if (occupied && option.value === select.value) selectedOccupied = true;
    // Keep the selected room selected when dates change, so the user sees why it needs attention.
    option.disabled = occupied && option.value !== select.value;
    option.dataset.occupied = String(Boolean(occupied));
    const label = `${roomLabel(unit)}${incompatible ? ' (capacidad insuficiente)' : occupied ? ' (ocupada)' : ''}`;
    if (option.textContent !== label) option.textContent = label;
  }
  // The native selector and its Material wrapper reflect the same ordering.
  if (reviseDates) {
    reviseDates.hidden = !(ready && (manualOccupied || selectedOccupied || (!manual && units.length && !availableCount)));
    const ordered = [...select.options].sort((a,b) => Number(a.dataset.occupied === 'true') - Number(b.dataset.occupied === 'true'));
    const selected = select.value;
    if (ordered.some((option,index) => option !== select.options[index])) {
      select.append(...ordered);
      select.value = selected;
    }
  }
  manualInput.setCustomValidity(manualOccupied ? occupiedMessage : '');
  select.setCustomValidity(!manual && selectedOccupied ? occupiedMessage : '');
  if (isSoporte(currentProfile) || unitsUnavailable || !input.propertyId || !active) {
    hint.textContent = '';
  } else if (!input.arrival || !input.departure || input.departure <= input.arrival) {
    hint.textContent = 'Elegí las fechas de ingreso y salida para ver la disponibilidad.';
  } else if (availability.state === 'loading') {
    hint.textContent = 'Comprobando disponibilidad…';
  } else if (availability.state === 'error') {
    hint.textContent = 'No se pudo consultar la disponibilidad. Reintentá antes de guardar.';
  } else if (ready && manual) {
    hint.textContent = manualLabel
      ? (manualOccupied ? occupiedMessage : 'Sin cruces para la habitación ingresada.')
      : 'Ingresá un nombre o código para comprobar las fechas.';
  } else if (ready && selectedOccupied) {
    hint.textContent = occupiedMessage;
  } else if (ready && units.length) {
    hint.textContent = availableCount === 0 ? 'No hay habitaciones libres para esas fechas.'
      : qs('#reservaForm').dataset.ownerWizard === 'true'
        ? `Habitaciones libres para esas fechas: ${availableCount} de ${units.length}.`
        : `${availableCount} de ${units.length} habitaciones sin cruces para esas fechas.`;
  } else {
    hint.textContent = '';
  }
  showRooms(select,ready && !manual && !unitsUnavailable);
}

async function refreshAvailability() {
  const request = ++availabilityRequest;
  const input = availabilityInput();
  const active = ACTIVE_RESERVATION_STATUSES.has(qs('[name="estado"]').value);
  availability = { state: 'idle', reservations: [] };
  if (unitsUnavailable || isSoporte(currentProfile) || !active ||
      !input.propertyId || !input.arrival || !input.departure || input.departure <= input.arrival) {
    renderAvailability();
    return;
  }
  availability.state = 'loading';
  renderAvailability();
  try {
    const reservations = await listReservationsForAvailability(currentProfile, input.propertyId);
    if (request === availabilityRequest) availability = { state: 'ready', reservations };
  } catch {
    if (request === availabilityRequest) availability.state = 'error';
  }
  if (request === availabilityRequest) renderAvailability();
}

function bindFormInteractions() {
  qs('#guestChildren').addEventListener('input',()=>{updateCapacityHint();renderAvailability();});
  qs('#huespedes').addEventListener('input', () => { updateCapacityHint(); renderAvailability(); });
  qs('#requiredGuide').hidden = isSoporte(currentProfile);
  const datesChanged = () => {
    updateDateLimits();
    void refreshAvailability();
  };
  qs('[name="fecha_inicio"]')?.addEventListener('change', datesChanged);
  qs('[name="fecha_fin"]')?.addEventListener('change', datesChanged);
  qs('[name="estado"]')?.addEventListener('change', refreshAvailability);
  qs('#retryAvailability')?.addEventListener('click', refreshAvailability);
  qs('[name="propiedad_id"]')?.addEventListener('change', async (event) => {
    await loadUnits(event.target.value);
  });

  qs('[name="usar_unidad_manual"]')?.addEventListener('change', (event) => {
    manualUnitPreferred = event.target.checked;
    updateManualMode();
    renderAvailability();
  });
  qs('[name="unidad_manual"]')?.addEventListener('input', renderAvailability);
  qs('[name="unidad_id"]')?.addEventListener('change', () => {
    updateCapacityHint();
    renderAvailability();
  });
  qs('[name="capacidad_manual"]')?.addEventListener('input', updateCapacityHint);
}

async function saveReservation(event) {
  event.preventDefault();
  if (savingReservation || (unitsUnavailable && !isSoporte(currentProfile))) return;
  const form = event.currentTarget;
  const feedback = qs('#formFeedback');
  const submit = qs('button[type="submit"]', form);
  setFeedback(feedback, '');

  try {
    if (isSoporte(currentProfile)) {
      if (!editingReservation) throw new Error('Soporte no puede crear reservas.');
      const patch = buildSupportPatch(currentProfile, 'reservas', {
        observaciones: qs('[name="observaciones"]', form)?.value.trim() || ''
      });
      savingReservation=true;
      const ref=doc(db,'reservas',editingReservation.id);
      await runTransaction(db,async tx=>{
        const snap=await tx.get(ref);
        if(!snap.exists() || (snap.data().observaciones||'')!==(editingReservation.observaciones||''))throw Error('Las notas cambiaron. Recargá antes de editar.');
        tx.update(ref,patch);
      });
      editingReservation.observaciones=patch.observaciones;
      reservationSaved=true;
      showToast('Observaciones actualizadas.', 'success', 'Hecho');
      return;
    }
    savingReservation = true;
    setButtonLoading(submit, true, editingReservation ? 'Guardando...' : 'Creando...');

    const propertyId = qs('[name="propiedad_id"]', form)?.value || '';
    const selectedProperty = properties.find((item) => item.id === propertyId);
    if (!selectedProperty) {
      throw new Error('Seleccioná una propiedad válida.');
    }

    const manual = qs('[name="usar_unidad_manual"]', form)?.checked;
    const manualLabel = qs('[name="unidad_manual"]', form)?.value.trim() || '';
    const catalog = catalogUnits;
    if (manual && !canKeepManualReservationUnit({
      catalogUnits: catalog, propertyId, manualLabel, existingReservation: editingReservation
    })) {
      throw new Error('Elegí una habitación del catálogo para evitar duplicados.');
    }
    const selectedUnit = manual ? null : units.find((item) => item.id === (qs('[name="unidad_id"]', form)?.value || ''));

    if(!groupFits(selectedUnit))throw Error('Revisá la cantidad de huéspedes, adultos y niños.');
    if (!manual && !selectedUnit) {
      throw new Error('Seleccioná una unidad real para la reserva.');
    }
    if (manual && !qs('[name="unidad_manual"]', form)?.value.trim()) {
      throw new Error('Ingresá el nombre o código de la unidad manual.');
    }

    if (!editingReservation && selectedProperty.activo === false) {
      throw new Error('Este alojamiento está inactivo y no admite nuevas reservas.');
    }
    if (!manual && !editingReservation && selectedUnit.activa === false) {
      throw new Error('La habitación está inactiva y no admite nuevas reservas.');
    }
    if (!form.reportValidity()) return;
    const payload = buildReservationPayload({
      form,
      actorProfile: currentProfile,
      selectedProperty,
      selectedUnit,
      existingReservation: editingReservation
    });

    if (ACTIVE_RESERVATION_STATUSES.has(payload.estado)) {
      const input = {
        propertyId, arrival: payload.fecha_inicio, departure: payload.fecha_fin,
        editingId: editingReservation?.id || ''
      };
      let reservations;
      try {
        reservations = await listReservationsForAvailability(currentProfile, propertyId, { requireFresh: true });
      } catch {
        throw new Error('No se pudo comprobar la disponibilidad. Reintentá antes de guardar.');
      }
      if (manual ? conflictsForManual(reservations, input, manualLabel, catalog)
        : hasReservationConflict({ reservations, ...input, unit: selectedUnit })) {
        throw new Error('Esa habitación está ocupada en las fechas elegidas.');
      }
    }
    for(const id of ['telefono','correo','origen','documento','medio','motivo','tarifa','pagado']){
      const el=qs('#'+id);
      payload[id]=el.type==='number'?Number(el.disabled?0:el.value):el.disabled?'':el.value.trim();
    }
    if(editingReservation && editingReservation.pagado==null && !qs('#pagado').value)payload.pagado=null;
    if(payload.estado!=='cancelada')payload.motivo='';
    if(form.dataset.block==='true'){
      if(editingReservation && !['bloqueada','mantenimiento'].includes(editingReservation.estado) &&
          !await confirmAppAction({title:'Convertir la reserva',message:'Esta acción reemplaza el huésped y borra los datos de contacto y pago. ¿Continuar?',confirmLabel:'Convertir',cancelLabel:'Volver',danger:true}))return;
      payload.cliente=payload.estado==='bloqueada'?'Bloqueo':'Mantenimiento';
      payload.total=0;payload.pagado=0;payload.huespedes=1;payload.ninos=0;
    }
    if(payload.estado==='cancelada' && editingReservation?.estado!=='cancelada' && !await confirmAppAction({title:'Cancelar reserva',message:'Se liberarán las noches reservadas.',confirmLabel:'Cancelar reserva',cancelLabel:'Volver',danger:true}))return;
    const reservationId = await saveReservationWithLocks(payload, editingReservation?.id || '',editingReservation);
    showToast(
      editingReservation ? 'Reserva actualizada correctamente.' : 'Reserva creada correctamente.',
      'success',
      'Hecho'
    );
    reservationSaved = true;clearDraft();
    window.location.href = `nueva_reserva.html?id=${reservationId}&ok=1`;
  } catch (error) {
    setFeedback(feedback, error.message || 'No se pudo guardar la reserva.', 'error');
  } finally {
    savingReservation = false;
    setButtonLoading(submit, false);
    if (unitsUnavailable && !isSoporte(currentProfile)) submit.disabled = true;
  }
}

async function init() {
  primeSidebarFromCache('nueva-reserva');
  currentProfile = await requireAuth({ pageKey: 'nueva-reserva' });
  if (!currentProfile || (!canCreateReservations(currentProfile) && !isSoporte(currentProfile))) return;

  const { reservationId, presetPropertyId } = getUrlParams();
  if (isSoporte(currentProfile) && !reservationId) {
    qs('#reservaForm').hidden = true;
    const notice = qs('#reservationPermissionNotice');
    if (notice) {
      notice.hidden = false;
      notice.textContent = 'Soporte puede consultar reservas existentes y editar sus observaciones.';
    }
    return;
  }

  if (canCreateReservations(currentProfile)) {
    setupOwnerReservationFields();

  }
  updateReservationPageChrome();

  bindCommonActions();
  fillStatuses();
  bindFormInteractions();
  await loadProperties();

  if (presetPropertyId && properties.some((item) => item.id === presetPropertyId)) {
    qs('[name="propiedad_id"]').value = presetPropertyId;
    qs('#propiedad_id').dispatchEvent(new window.Event('m3:sync'));
  }

  if (reservationId) {
    editingReservation = await getReservationById(reservationId);
    if (!editingReservation || !canAccessReservation(currentProfile, editingReservation)) {
      setFeedback(qs('#formFeedback'), 'No existe la reserva o no tenés permisos para editarla.', 'error');
      return;
    }
    await fillEditData();

  } else {
    const link=new URLSearchParams(window.location.search);
    const property=qs('#propiedad_id').value;
    const preset=property===presetPropertyId && link.get('habitacion');
    if(preset || link.has('fecha_inicio')){
      for(const id of ['fecha_inicio','fecha_fin','huespedes']){
        const value=link.get(id);
        if(value && (id==='huespedes'?/^[1-9]\d{0,2}$/:/^\d{4}-\d{2}-\d{2}$/).test(value)){
          qs('#'+id).value=value;
          qs('#'+id).dispatchEvent(new window.Event('input'));
        }
      }
    }
    await loadUnits(property,preset||'');
    if(preset)qs('#unidad_id').dispatchEvent(new window.Event('change',{bubbles:true}));
  }
  updateDateLimits();
  if (isSoporte(currentProfile)) {
    for (const input of qs('#reservaForm').querySelectorAll('input,select,textarea')) {
      input.disabled = input.name !== 'observaciones';
    }
    renderTopbar({ title: 'Consultar reserva', subtitle: 'Soporte solo puede editar las observaciones.', actionsHtml: '<a class="btn-ghost" href="dashboard.html">Volver al dashboard</a>' });
  }

  if(!isSoporte(currentProfile)){
    bookingEnhancements(editingReservation);
    await restoreBooking(qs('#reservaForm'));
  }
  guardReservation(qs('#reservaForm'));
  qs('#reservaForm')?.addEventListener('submit', saveReservation);

  const params = new URLSearchParams(window.location.search);
  if (params.get('ok')) {
    showToast('La reserva quedó guardada.', 'success', 'Todo bien');
  }


}

init();
