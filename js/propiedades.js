import {
  db,
  collection,
  setDoc,
  runTransaction,
  doc,
  updateDoc,
  serverTimestamp
} from './firebase-config.js';
import {
  requireAuth,
  confirmAppAction,
  escapeHtml,
  normalizeText,
  canManageProperties,
  canReadProperties,
  canAccessProperty,
  assertPropertyCanBeDeactivated,
  isSoporte,
  propertyStatusLabel,
  propertyAdministrativeActions,
  changePropertyAdministrativeState,
  isSuperadmin,
  isAdmin,
  PROPERTY_TYPES,
  GENERAL_AMENITIES,
  renderTopbar,
  primeSidebarFromCache,
  renderCheckboxChips,
  listScopedProperties,
  listUnitsByProperty,
  propertyMatchesFilter,
  getPropertyById,
  buildPropertyPayloadFromForm,
  generateInternalCode,
  qs,
  showToast,
  setFeedback,
  setButtonLoading
} from './app-helpers.js';
import { logoutUser } from './auth.js';
import { createPropertyDraftGuard } from './property-draft-guard.js';
import { createPropertyDraftDialog } from './property-draft-dialog.js';
import { bindPropertyLocation } from './property-location.js';

import { bindPropertyMedia } from './property-media.js';
let media,creationRef,savingProperty=false;
let currentProfile = null;
let properties = [];
let editingProperty = null;
let propertyRoomCounts = new Map();
let draftGuard = null;
let allowPageLeave = false;
let askPropertyDraft = null;
let propertyLocation = null;

function assignGeneratedPropertyCode() {
  const input = qs('[name="codigo"]');
  if (!input) return;
  if (editingProperty?.codigo) {
    input.value = editingProperty.codigo;
    return;
  }
  input.value = generateInternalCode('PRO');
}

function toggleReceptionHours() {
  const is24h = qs('[name="recepcion_24h"]')?.checked;
  for(const id of ['horario_recepcion_desde','horario_recepcion_hasta'])qs('#'+id).required=!is24h;
  qs('#horarioRecepcionDesdeField')?.toggleAttribute('hidden', Boolean(is24h));
  qs('#horarioRecepcionHastaField')?.toggleAttribute('hidden', Boolean(is24h));
}

function bindCommonActions() {
  qs('#btnLogoutSidebar')?.addEventListener('click', logoutUser);
}

function fillTypeOptions() {
  const select = qs('[name="tipo"]');
  if (!select) return;
  select.innerHTML = `<option value="">Seleccionar...</option>${PROPERTY_TYPES
    .map((type) => `<option value="${type}">${type}</option>`)
    .join('')}`;
}

function renderAmenities() {
  renderCheckboxChips(qs('#comodidadesGenerales'), GENERAL_AMENITIES, [], 'comodidad_general');
}

function renderTable(filtered = properties) {
  const tbody = qs('#propiedadesBody');
  if (!tbody) return;

  const owner = isAdmin(currentProfile);
  if (!filtered.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="${owner ? 7 : 8}" class="table-empty">${qs('#filtroPropiedad')?.value.trim() ? 'No hay alojamientos que coincidan con tu búsqueda.' : 'No hay alojamientos para mostrar.'}</td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered
    .map((property) => `
      <tr>
        <td data-label="Alojamiento">
          <div class="table-cell-content">
            <strong>${escapeHtml(property.nombre)}</strong>
            <small class="mobile-inventory-meta">${escapeHtml([property.ciudad, property.tipo].filter(Boolean).join(' · ') || 'Alojamiento')}</small>
            <small class="muted inventory-internal-id" ${isAdmin(currentProfile) ? 'hidden' : ''}>${escapeHtml(property.id)}</small>
          </div>
        </td>
        <td data-label="${owner ? 'Habitaciones' : 'Código'}" ${owner && property.activo ? `data-room-count="${escapeHtml(property.id)}"` : ''}>${owner ? (property.activo ? propertyRoomCounts.get(property.id) ?? '—' : 'No admite reservas') : escapeHtml(property.codigo || '—')}</td>
        <td data-label="Tipo">${escapeHtml(property.tipo || '—')}</td>
        <td data-label="Ciudad">${escapeHtml(property.ciudad || '—')}</td>
        ${owner ? '' : `<td data-label="Ámbito">${escapeHtml(property.empresa_id || '—')}</td>`}
        <td data-label="Horarios">${escapeHtml(property.check_in || '—')} / ${escapeHtml(property.check_out || '—')}</td>
        <td data-label="Estado">${propertyBadge(property)}</td>
        <td data-label="Acciones">
          <div class="table-actions">
            ${owner ? `<a class="btn-secondary" href="unidades.html?propiedad=${encodeURIComponent(property.id)}">Ver habitaciones</a>` : ''}
            <button type="button" class="btn-secondary btnEditProperty" data-id="${escapeHtml(property.id)}">${canManageProperties(currentProfile,property) ? 'Editar' : 'Ver datos'}</button>
            ${owner ? '' : `<a class="btn-ghost" href="unidades.html?propiedad=${encodeURIComponent(property.id)}">Habitaciones</a>`}
            ${(canManageProperties(currentProfile,property) || propertyAdministrativeActions(currentProfile,property).length) ? typeof qs('#propertyOptionsSheet')?.showModal==='function' ? `<button class="btn-ghost propertyMore" type="button" aria-label="Más opciones de ${escapeHtml(property.nombre)}" aria-controls="propertyOptionsSheet" aria-haspopup="dialog" data-property-options="${escapeHtml(property.id)}">⋮</button>` : `<details class="owner-row-more inventory-row-more"><summary>Más opciones</summary>
              ${canManageProperties(currentProfile,property) ? `<button type="button" class="btnPropertyState ${property.activo ? 'management-deactivate' : 'management-reactivate'}" data-id="${escapeHtml(property.id)}">${property.activo ? 'Desactivar' : 'Reactivar'}</button>` : ''}${administrativeButtons(property)}</details>` : ''}
          </div>
        </td>
      </tr>
    `)
    .join('');
}

function roomLabel(count){
  return 'Ver habitaciones · '+(count==null?'—':count+(count===1?' activa':' activas'));
}
function renderMobileProperties(filtered, searching) {
  const list = qs('#mobilePropertyList');
  if (!list) return;
  const editable = canManageProperties(currentProfile);
  
  list.innerHTML = filtered.map(property => {
    const name = property.nombre || 'Alojamiento';
    const label = [property.ciudad, property.tipo].filter(Boolean).join(' · ');
    const id = escapeHtml(property.id);
    return `<li class="compact-property-item ${editable?"owner-list-row":""}">
      <a class="compact-property-link" href="unidades.html?propiedad=${encodeURIComponent(property.id)}" aria-label="${escapeHtml(['Ver habitaciones de ' + name, label, property.activo ? '' : 'Inactiva'].filter(Boolean).join(' · '))}">
        <span class="compact-property-text"><strong>${escapeHtml(name)}</strong>
          ${label ? `<small>${escapeHtml(label)}</small>` : ''}
          ${property.activo ? '' : propertyBadge(property)}
        ${editable && property.activo ? `<small data-room-count="${id}">${roomLabel(propertyRoomCounts.get(property.id))}</small>` : ''}</span>
        <span aria-hidden="true" class="compact-property-arrow">›</span>
      </a>
      ${canManageProperties(currentProfile,property)?`<button type="button" class="btnEditProperty direct-edit" data-id="${id}">Editar</button>`:''}
      ${typeof qs('#propertyOptionsSheet')?.showModal === 'function'
        ? `<button type="button" class="compact-property-trigger" data-property-options="${id}" aria-haspopup="dialog" aria-controls="propertyOptionsSheet" aria-label="${escapeHtml('Opciones de ' + name)}"><span aria-hidden="true">⋮</span></button>`
        : `<details class="compact-property-options" name="lodging-actions">
        <summary aria-label="${escapeHtml('Opciones de ' + name)}"><span aria-hidden="true">⋮</span></summary>
        <div class="compact-property-menu">
          <button type="button" class="btn-secondary btnEditProperty" data-id="${id}">${canManageProperties(currentProfile,property) ? 'Editar alojamiento' : 'Ver datos'}</button>
          ${canManageProperties(currentProfile,property) ? `<button type="button" class="btnPropertyState ${property.activo ? 'management-deactivate' : 'management-reactivate'}" data-id="${id}">${property.activo ? 'Desactivar' : 'Reactivar'}</button>` : ''}${administrativeButtons(property)}
        </div>
      </details>`}
    </li>`;
  }).join('') || `<li class="compact-property-empty">${searching ? 'No hay alojamientos que coincidan con tu búsqueda.' : 'No hay alojamientos para mostrar.'}</li>`;
}

function setupSuperProperties() {
  document.body.classList.add('super-properties');
  qs('#topbar .inventory-home-link')?.remove();
  qs('#topbar .topbar-actions').prepend(qs('#btnNuevaPropiedad'));
  const list = qs('#propertyList');
  list.className = 'sa-list';
  list.querySelector('.management-list-heading').remove();
  list.querySelector('.table-wrap').remove();
  const filters = list.querySelector('.toolbar');
  filters.className = 'sa-filters';
  filters.after(qs('#propertyListCount'));
  qs('#filtroPropiedad').placeholder = 'Nombre, ciudad o código';
}

const administrativeLabels = {suspendido:'Suspender alojamiento',normal:'Levantar suspensión',archivado:'Archivar alojamiento',retirado:'Retirar definitivamente'};
function propertyBadge(property) {
  return `<span class="badge ${property.activo ? 'green' : 'orange'}">${escapeHtml(propertyStatusLabel(property))}</span>`;
}
function administrativeButtons(property, sheet = false) {
  return propertyAdministrativeActions(currentProfile,property).map(next => `<button type="button" class="btnPropertyAdministrative ${sheet ? 'property-sheet-action' : 'btn-ghost'}${next === 'normal' ? '' : ' is-destructive'}" data-id="${escapeHtml(property.id)}" data-next="${next}">${administrativeLabels[next]}</button>`).join('');
}
async function setAdministrativeState(id,next) {
  const property=properties.find(item=>item.id===id);
  if (!property || !propertyAdministrativeActions(currentProfile,property).includes(next)) return;
  const messages={
    suspendido:'Se impedirán nuevas reservas y cambios de inventario. El estado operativo anterior y las reservas existentes se conservan.',
    normal:'Se levantará la suspensión. Solo quedará operativo si antes estaba activo.',
    archivado:'El alojamiento quedará fuera de operación de forma permanente. Se conservarán sus datos e historial.',
    retirado:'El alojamiento quedará retirado definitivamente del listado habitual. No se borrarán físicamente las reservas ni los datos vinculados.'
  };
  if (!await confirmAppAction({title:administrativeLabels[next],message:property.nombre+' · '+messages[next],confirmLabel:administrativeLabels[next],danger:next!=='normal'})) return;
  try {
    await changePropertyAdministrativeState(currentProfile,property,next);
    qs('#verInactivas').checked=true;
    await loadProperties();
    showToast('Estado administrativo actualizado.','success','Hecho');
  } catch(error) {showToast(error.message || 'No se pudo cambiar el estado.','error','Error');}
}

function propertyDetails(property) {
  return `<dl class="sa-details">
    <div><dt>Código interno</dt><dd>${escapeHtml(property.codigo || '—')}</dd></div>
    <div><dt>Ámbito</dt><dd>${escapeHtml(property.empresa_id || '—')}</dd></div>
    <div><dt>ID de Firebase</dt><dd>${escapeHtml(property.id)}</dd></div>
  </dl>`;
}

function renderSuperProperties(filtered, searching) {
  const hasDialog = typeof qs('#propertyOptionsSheet')?.showModal === 'function';
  qs('#mobilePropertyList').innerHTML = filtered.map(property => {
    const id = escapeHtml(property.id);
    const name = escapeHtml(property.nombre || 'Alojamiento');
    const location = [property.tipo, property.ciudad].filter(Boolean).join(' · ');
    const dots = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="currentColor"><circle cx="10" cy="3.5" r="1.8"/><circle cx="10" cy="10" r="1.8"/><circle cx="10" cy="16.5" r="1.8"/></svg>';
    return `<li class="sa-property">
      <div class="sa-heading">
        <strong>${name}</strong>
        <span class="sa-state${property.activo ? ' is-active' : ''}">${escapeHtml(propertyStatusLabel(property))}</span>
      </div>
      ${location ? `<div class="sa-location">${escapeHtml(location)}</div>` : ''}
      <div class="sa-times">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
        <span>Entrada <b>${escapeHtml(property.check_in || '—')}</b></span>
        <span>Salida <b>${escapeHtml(property.check_out || '—')}</b></span>
      </div>
      <div class="sa-actions">
        
        <a href="unidades.html?propiedad=${encodeURIComponent(property.id)}" aria-label="Habitaciones de ${name}">Habitaciones</a>
        ${hasDialog
          ? `<button type="button" data-property-options="${id}" aria-haspopup="dialog" aria-controls="propertyOptionsSheet" aria-label="Opciones de ${name}">${dots}</button>`
          : `<details class="sa-fallback"><summary aria-label="Opciones de ${name}">${dots}</summary>
              <div>${propertyDetails(property)}${administrativeButtons(property)}</div>
            </details>`}
      </div>
    </li>`;
  }).join('') || `<li class="sa-empty">${searching ? 'No hay alojamientos que coincidan con tu búsqueda.' : 'No hay alojamientos para mostrar.'}</li>`;
}

function applyFilters() {
  const text = qs('#filtroPropiedad')?.value || '';
  const includeInactive = qs('#verInactivas')?.checked || false;
  const filtered = properties.filter((item) => propertyMatchesFilter(item, text) && (includeInactive ? true : item.activo));
  const searching = Boolean(text.trim());
  if (isSuperadmin(currentProfile)) {
    renderSuperProperties(filtered, searching);
  } else {
    renderTable(filtered);
    renderMobileProperties(filtered, searching);
  }
  const count = qs('#propertyListCount');
  if (count) count.textContent = `${filtered.length} alojamiento${filtered.length === 1 ? '' : 's'}`;
  const toggle = qs('#mobilePropertyFilters');
  if (toggle) toggle.textContent = includeInactive ? 'Filtros (1)' : 'Filtros';
}

function propertyListReturnKey() {
  return `dp:property-list-return:${currentProfile?.uid || currentProfile?.id || ''}:${currentProfile?.empresa_id || ''}`;
}

function rememberPropertyList(event) {
  const link = event.target.closest('a[href^="unidades.html?propiedad="]');
  if (!link || !qs('#propertyList')?.contains(link)) return;
  const snapshot = {
    key: propertyListReturnKey(),
    text: qs('#filtroPropiedad').value,
    inactive: qs('#verInactivas').checked,
    filtersOpen: qs('#mobilePropertyFilters').getAttribute('aria-expanded') === 'true',
    y: window.scrollY
  };
  try { sessionStorage.setItem(snapshot.key, JSON.stringify(snapshot)); } catch { /* storage unavailable */ }
  try { window.history.replaceState({...window.history.state, propertyList: snapshot}, ''); } catch { /* navigation still works */ }
}

function restorePropertyList() {
  const key = propertyListReturnKey();
  const url = new URL(window.location.href);
  let state = window.history.state?.propertyList;
  if (url.searchParams.get('volver') === 'habitaciones') {
    try {
      const saved = sessionStorage.getItem(key);
      if (saved) state = JSON.parse(saved);
      sessionStorage.removeItem(key);
    } catch { /* no saved filters */ }
    url.searchParams.delete('volver');
    try { window.history.replaceState({...window.history.state, propertyList: state}, '', url); } catch { /* no history access */ }
  }
  if (state?.key !== key) return 0;
  if (typeof state.text === 'string') qs('#filtroPropiedad').value = state.text;
  qs('#verInactivas').checked = state.inactive === true;
  qs('#mobilePropertyFilters').setAttribute('aria-expanded', String(state.filtersOpen === true));
  return Number.isFinite(state.y) ? Math.max(0,state.y) : 0;
}

function fillForm() {
  const form = qs('#propiedadForm');
  if (!form) return;
  if (canManageProperties(currentProfile,editingProperty)) for (const input of form.querySelectorAll('input,select,textarea')) input.disabled=false;

  qs('[name="nombre"]', form).value = editingProperty?.nombre || '';
  qs('[name="codigo"]', form).value = editingProperty?.codigo || generateInternalCode('PRO');
  clearProblem();
  for (const name of ['whatsapp','latitud','longitud'])form.elements[name].value=editingProperty?.[name]??'';
  form.elements.mostrar_contacto.checked=editingProperty?.mostrar_contacto||false;
  form.elements.galeria.value=JSON.stringify(editingProperty?.galeria||[]);
  const typeSelect = qs('[name="tipo"]', form);
  typeSelect.value = editingProperty?.tipo || '';
  typeSelect.dispatchEvent(new window.Event('input', { bubbles: true }));
  propertyLocation.setValues(editingProperty || {}, {readonly:!canManageProperties(currentProfile,editingProperty)});
  qs('[name="direccion"]', form).value = editingProperty?.direccion || '';
  qs('[name="descripcion"]', form).value = editingProperty?.descripcion || '';
  qs('[name="check_in"]', form).value = editingProperty?.check_in || '14:00';
  qs('[name="check_out"]', form).value = editingProperty?.check_out || '10:00';
  qs('[name="recepcion_24h"]', form).checked = editingProperty?.recepcion_24h ?? false;
  qs('[name="horario_recepcion_desde"]', form).value = editingProperty?.horario_recepcion_desde || '08:00';
  qs('[name="horario_recepcion_hasta"]', form).value = editingProperty?.horario_recepcion_hasta || '22:00';
  // La vista Material 3 debe reflejar los horarios guardados, también al editar.
  for (const fieldName of ['check_in','check_out','horario_recepcion_desde','horario_recepcion_hasta']) {
    qs(`[name="${fieldName}"]`, form)?.dispatchEvent(new window.Event('input'));
  }
  qs('[name="incluye_desayuno"]', form).checked = editingProperty?.incluye_desayuno ?? false;
  qs('[name="admite_mascotas"]', form).checked = editingProperty?.admite_mascotas ?? false;
  qs('[name="politica_cancelacion"]', form).value = editingProperty?.politica_cancelacion || '';
  qs('[name="telefono"]', form).value = editingProperty?.telefono || '';
  qs('[name="email_contacto"]', form).value = editingProperty?.email_contacto || '';
  qs('[name="observaciones_internas"]', form).value = editingProperty?.observaciones_internas || '';
  qs('[name="activo"]', form).checked = editingProperty?.activo ?? true;
  qs('[name="empresa_id"]', form).value = editingProperty?.empresa_id || currentProfile.empresa_id || '';

  renderCheckboxChips(qs('#comodidadesGenerales'), GENERAL_AMENITIES, editingProperty?.comodidades_generales || [], 'comodidad_general');
  toggleReceptionHours();

  const title = qs('#propertyFormTitle');
  if (title) {
    title.textContent = editingProperty ? 'Editar alojamiento' : 'Nuevo alojamiento';
  }
  const context = qs('#propertyEditorContext');
  form.querySelectorAll('.property-section').forEach((section,i) => { section.open = i<3 || isSoporte(currentProfile); });
  if (context) context.textContent = editingProperty
    ? `${editingProperty.nombre}`
    : 'Completá los datos para crear un alojamiento.';
  const submit = qs('#propiedadForm button[type="submit"]');
  if (submit) submit.textContent = editingProperty ? 'Guardar cambios' : 'Crear alojamiento';

  const readOnly = !canManageProperties(currentProfile,editingProperty);
  if (readOnly) {
    for (const input of form.querySelectorAll('input,select,textarea')) input.disabled = true;
    if (submit) {submit.disabled=true; submit.hidden=true;}
    if (title) title.textContent = 'Datos del alojamiento · Solo lectura';
  } else {
    if (submit) {submit.disabled=false; submit.hidden=false;}
  }
  media.reset();progress();
  for(const el of form.querySelectorAll('#comodidadesGenerales span'))el.textContent=el.textContent==='wifi'?'Wi-Fi':el.textContent[0].toUpperCase()+el.textContent.slice(1);
}

let editorOpener = null;

function setEditorVisible(visible) {
  const editor = qs('#propertyEditor');
  const list = qs('#propertyList');
  const wasVisible = editor && !editor.hidden;
  if (visible && !wasVisible) editorOpener = document.activeElement;
  if (editor) editor.hidden = !visible;
  if (list) list.hidden = visible;
  if (visible) {
    qs('#propertyFormTitle')?.focus({ preventScroll: true });
    editor?.scrollIntoView?.({ block: 'start' });
  } else if (wasVisible) {
    const fallback = isSuperadmin(currentProfile) && window.matchMedia('(max-width: 839px)').matches
      ? qs('#mobileNewProperty') : qs('#btnNuevaPropiedad');
    if (editorOpener?.isConnected && (list?.contains(editorOpener) || editorOpener.id === 'mobileNewProperty')) editorOpener.focus();
    else if (fallback && !fallback.hidden) fallback.focus();
    else list?.focus();
    editorOpener = null;
  }
}

function resetForm({ discardDraft = false } = {}) {
  draftGuard?.close({discard: discardDraft});
  creationRef=null;
  editingProperty = null;
  qs('#propiedadForm')?.reset();
  renderAmenities();
  if (!isSuperadmin(currentProfile)) {
    qs('[name="empresa_id"]')?.closest('.field')?.setAttribute('hidden', 'hidden');
    const empresa = qs('[name="empresa_id"]');
    if (empresa) empresa.value = currentProfile.empresa_id || '';
  } else {
    qs('[name="empresa_id"]')?.closest('.field')?.removeAttribute('hidden');
  }
  fillForm();
  setFeedback(qs('#formFeedback'), '');
  setEditorVisible(false);
}

async function startNewProperty() {
  if (!canManageProperties(currentProfile)||savingProperty) return;
  resetForm();
  qs('#ownerFirstRoom').hidden = true;
  setEditorVisible(true);
  await draftGuard?.open('new');
  qs('[name="nombre"]')?.focus();
}

async function setPropertyActiveState(propertyId) {
  const property = properties.find(item => item.id === propertyId);
  if (!property || !canManageProperties(currentProfile,property)) return;
  const activate = !property.activo;
  const message = activate
    ? `¿Reactivar "${property.nombre}"? Volverá a aparecer entre los alojamientos activos.`
    : `¿Desactivar "${property.nombre}"? No se borrarán sus datos ni sus reservas. Dejará de figurar como alojamiento activo.`;
  if (!await confirmAppAction({title:activate ? 'Reactivar alojamiento' : 'Desactivar alojamiento', message, confirmLabel:activate ? 'Reactivar' : 'Desactivar', danger:!activate})) return;
  try {
    if (!activate) await assertPropertyCanBeDeactivated(currentProfile, property);
    await updateDoc(doc(db, 'propiedades', property.id), {
      activo: activate,
      updated_at: serverTimestamp()
    });
    showToast(activate ? 'Alojamiento reactivado.' : 'Alojamiento desactivado. Conservamos su historial.', 'success', 'Hecho');
    if (!activate) {
      const toggle = qs('#verInactivas');
      if (toggle) toggle.checked = true;
    }
    await loadProperties();
  } catch (error) {
    showToast(error.message || 'No se pudo cambiar el estado del alojamiento.', 'error', 'Error');
  }
}

function validateUniqueCode(payload) {
  const duplicated = properties.find((item) =>
    item.codigo_normalizado === payload.codigo_normalizado &&
    item.empresa_id === payload.empresa_id &&
    item.id !== editingProperty?.id
  );

  if (duplicated) {
    throw new Error('Ya existe un alojamiento con ese código en esta empresa.');
  }
}

const requiredNames=['nombre','tipo','pais','provincia','ciudad','telefono','email_contacto'];
function validPhone(value){
  return /^\+?[0-9 ().-]+$/.test(value) && /^\d{7,15}$/.test(value.replace(/\D/g,''));
}
function progress() {
  const fields=qs('#propiedadForm').elements;
  const count=requiredNames.filter(name=>{
    const field=fields[name], value=field.value.trim();
    if(name==='telefono')return validPhone(value);
    if(name==='email_contacto')return field.validity.valid && /@[^@]+\.[^@]+$/.test(value);
    return value && field.validity.valid;
  }).length;
  qs('#setupCount').textContent=count+' de 7 completos';
  qs('#setupGuide progress').value=count;
}
function showProblem(field,message){
  const feedback=qs('#formFeedback');
  setFeedback(feedback,message,'error');
  const group=field.closest('details');
  if(group)group.open=true;
  const focus=field.closest('.field')?.querySelector('.m3-select-trigger,.m3-datetime-trigger')||field;
  focus.setAttribute('aria-invalid','true');
  focus.setAttribute('aria-describedby','fieldIssue');
  const hint=document.createElement('small');
  hint.id='fieldIssue';hint.textContent=message;
  (field.closest('.field')||field.parentElement).append(hint);
  focus.scrollIntoView?.({block:'center'});
  focus.focus({preventScroll:true});
}
function clearProblem(){
  const prior=qs('#propiedadForm [aria-describedby="fieldIssue"]');
  if(prior){prior.removeAttribute('aria-invalid');prior.removeAttribute('aria-describedby');}
  qs('#fieldIssue')?.remove();
  setFeedback(qs('#formFeedback'),'');
}
function validateProperty(form){
  const f=form.elements;
  const messages={nombre:'Ingresá el nombre del alojamiento.',tipo:'Elegí el tipo de alojamiento.',pais:'Elegí un país.',provincia:'Elegí una provincia.',ciudad:'Elegí la localidad.',telefono:'Ingresá un teléfono.',email_contacto:'Ingresá el correo de contacto.'};
  const fail=(field,message)=>{showProblem(field,message);return false;};
  for(const name of requiredNames){
    if(!f[name].value.trim()) return fail(f[name],messages[name]);
  }
  try{propertyLocation.validate(editingProperty);}catch(error){
    return fail(/CPA|postal/i.test(error.message)?f.codigo_postal:f.ciudad,error.message);
  }
  for(const key of ['telefono','whatsapp']){
    const value=f[key].value.trim();
    if(!value && key==='whatsapp')continue;
    if(!validPhone(value)|| (key==='whatsapp' && !/^\+[1-9]/.test(value)))
      return fail(f[key],key==='telefono'?'Ingresá un teléfono de 7 a 15 dígitos.':'Incluí el prefijo internacional, por ejemplo +54 9 294 123 4567.');
  }
  if(!f.email_contacto.validity.valid||!/^\S+@[^\s@]+\.[^\s@]+$/.test(f.email_contacto.value))return fail(f.email_contacto,'Revisá el correo de contacto.');
  for(const name of ['check_in','check_out',...f.recepcion_24h.checked?[]:['horario_recepcion_desde','horario_recepcion_hasta']]){
    if(!f[name].value)return fail(f[name],'Elegí un horario.');
  }
  if(!f.recepcion_24h.checked && f.horario_recepcion_desde.value===f.horario_recepcion_hasta.value)
    return fail(f.horario_recepcion_hasta,'Elegí otra hora de cierre o marcá Recepción 24 horas.');
  if(Boolean(f.latitud.value)!==Boolean(f.longitud.value)||!f.latitud.validity.valid||!f.longitud.validity.valid){
    if(qs('#pinPanel').hidden)qs('#openPin').click();
    return fail(!f.latitud.value||!f.latitud.validity.valid?f.latitud:f.longitud,'Revisá ambas coordenadas del mapa.');
  }
  return true;
}

async function saveProperty(event) {
  event.preventDefault();
  const form=event.currentTarget, submit=qs('button[type="submit"]',form);
  if(savingProperty || !canManageProperties(currentProfile,editingProperty))return;
  clearProblem();
  if(!validateProperty(form))return;
  const feedback=qs('#formFeedback');
  if(media.busy()){setFeedback(feedback,'Esperá a que terminen de procesarse las fotos.','info');return;}
  const editing=editingProperty;
  savingProperty=true;
  setButtonLoading(submit,true,'Guardando…');
  try{
    const payload=buildPropertyPayloadFromForm(form,currentProfile,editing);
    const f=form.elements;
    Object.assign(payload,{
      whatsapp:f.whatsapp.value.trim(),mostrar_contacto:f.mostrar_contacto.checked,
      latitud:f.latitud.value?Number(f.latitud.value):null,longitud:f.longitud.value?Number(f.longitud.value):null,
      galeria:media.photos(),revision:window.crypto.randomUUID()
    });
    if(!payload.empresa_id || !payload.codigo)throw Error('Revisá la empresa y el código del alojamiento.');
    if(new Blob([JSON.stringify(payload)]).size>900000)throw Error('La ficha es demasiado grande. Quitá una foto o acortá los textos.');
    validateUniqueCode(payload);
    const duplicate=properties.find(p=>p.id!==editing?.id && p.empresa_id===payload.empresa_id &&
      ['nombre','ciudad','provincia'].every(k=>normalizeText(p[k])===normalizeText(payload[k])));
    if(duplicate && (!editing || ['nombre','ciudad','provincia'].some(k=>payload[k]!==editing[k])) &&
      !await confirmAppAction({title:'Posible duplicado',message:'Ya existe un alojamiento con ese nombre en la misma localidad. ¿Querés guardar otro?',confirmLabel:'Guardar igualmente',cancelLabel:'Revisar'}))return;
    form.inert=true;
    if(editing){
      if(editing.activo && !payload.activo)await assertPropertyCanBeDeactivated(currentProfile,editing);
      const ref=doc(db,'propiedades',editing.id);
      await runTransaction(db,async tx=>{
        const current=await tx.get(ref);
        const latest=current.data();
        if(!current.exists() || (latest.revision||'')!==editing.revision ||
          JSON.stringify(latest.updated_at||null)!==JSON.stringify(editing.updated_at) ||
          latest.activo!==editing.activo) throw Error('Otra persona modificó este alojamiento. Tus cambios siguen en pantalla. Revisá la versión actual antes de volver a editar.');
        tx.update(ref,payload);
      });
    }else{
      creationRef ||= doc(collection(db,'propiedades'));
      await setDoc(creationRef,payload);
    }
    const id=editing?.id||creationRef.id;
    draftGuard?.clear();
    resetForm();
    qs('#propertyList').scrollIntoView?.({block:'start'});
    qs('#filtroPropiedad').value='';
    if(!payload.activo){qs('#verInactivas').checked=true;qs('#mobilePropertyFilters').setAttribute('aria-expanded','true');}
    qs('#ownerFirstRoom').hidden=true;
    const success=!payload.activo?'Alojamiento guardado como inactivo.':editing?'Cambios guardados.':'Alojamiento creado.';
    showToast(success,'success','Hecho');
    if(!editing && payload.activo){
      qs('#ownerFirstRoomTitle').textContent=payload.nombre+' ya está disponible para cargar habitaciones.';
      const next=qs('#ownerFirstRoomAction');
      next.href='unidades.html?propiedad='+encodeURIComponent(id)+'&agregar=1';
      qs('#ownerFirstRoom').hidden=false;next.focus();
    }
    try{await loadProperties();}
    catch{
      qs('#listWarning').hidden=false;
      qs('#listWarning').textContent=success+' No se pudo actualizar el listado. Recargá la página para verlo.';
    }
  }catch(error){
    setFeedback(feedback,error.message||'No se pudo guardar el alojamiento.','error');
    feedback.scrollIntoView?.({block:'center'});
  }finally{
    form.inert=false;
    savingProperty=false;
    setButtonLoading(submit,false);
  }
}
async function editProperty(propertyId) {
  const target = await getPropertyById(propertyId);
  if (!target || !canAccessProperty(currentProfile, target)) {
    showToast('No encontramos ese alojamiento en tu lista.', 'warning', 'Alojamiento no disponible');
    return false;
  }
  editingProperty = target;
  fillForm();
  setEditorVisible(true);
  if (canManageProperties(currentProfile,target)) await draftGuard?.open('edit:' + target.id);
  qs('[name="nombre"]')?.focus();
  return true;
}

async function openPropertyEditor(id) {
  try {
    await editProperty(id);
  } catch {
    showToast('No pudimos abrir ese alojamiento. Probá de nuevo.', 'error', 'No se pudo abrir');
  }
}

function bindListActions(container) {
  container?.addEventListener('click', async (event) => {
    const adminBtn=event.target.closest('.btnPropertyAdministrative');
    if (adminBtn) {await setAdministrativeState(adminBtn.dataset.id,adminBtn.dataset.next);return;}
    const editBtn = event.target.closest('.btnEditProperty');
    if (editBtn) {
      const disclosure = editBtn.closest('.compact-property-options');
      if (disclosure) {
        disclosure.open = false;
        qs('summary', disclosure)?.focus();
      }
      if (isSuperadmin(currentProfile)) editBtn.focus({preventScroll: true});
      await openPropertyEditor(editBtn.dataset.id);
      return;
    }
    const stateBtn = event.target.closest('.btnPropertyState');
    if (stateBtn) {
      const disclosure = stateBtn.closest('.compact-property-options');
      const id = stateBtn.dataset.id;
      await setPropertyActiveState(id);
      if (disclosure && !disclosure.isConnected) {
        const replacement = [...container.querySelectorAll('.btnPropertyState')].find(button => button.dataset.id === id);
        (replacement?.closest('details')?.querySelector('summary') || qs('#filtroPropiedad'))?.focus({preventScroll: true});
      }
    }
  });
}

function bindPropertyOptionsSheet() {
  const dialog = qs('#propertyOptionsSheet');
  const list = qs('#mobilePropertyList');
  if (!list || typeof dialog?.showModal !== 'function') return;
  const superadmin = isSuperadmin(currentProfile);
  let trigger = null;
  const mobile = window.matchMedia('(max-width: 839px)');

  function restoreFocus(origin) {
    const target = origin?.isConnected && (superadmin || mobile.matches===!!origin.closest("#mobilePropertyList")) ? origin : qs('#filtroPropiedad');
    target?.focus({preventScroll: true});
  }

  function closeSheet() {
    const origin = trigger;
    trigger = null;
    if (dialog.open) dialog.close();
    restoreFocus(origin);
    return origin;
  }

  document.addEventListener('click', event => {
    const opener = event.target.closest('[data-property-options]');
    const property = properties.find(item => item.id === opener?.dataset.propertyOptions);
    if (!property || dialog.open) return;
    trigger = opener;
    qs('#propertyOptionsTitle').textContent = property.nombre || 'Alojamiento';
    const id = escapeHtml(property.id);
    const editLabel = canManageProperties(currentProfile,property) ? 'Editar datos' : 'Ver datos';
    qs('#propertyOptionsActions').innerHTML = `
      ${superadmin ? propertyDetails(property)
        : `<button type="button" class="btnEditProperty property-sheet-action" data-id="${id}">${editLabel}</button>`}
      ${canManageProperties(currentProfile,property)
        ? `<button type="button" class="btnPropertyState property-sheet-action${property.activo ? ' is-destructive' : ''}" data-id="${id}">${property.activo ? 'Desactivar alojamiento' : 'Reactivar alojamiento'}</button>` : ''}
      ${administrativeButtons(property,true)}
    `;
    dialog.showModal();
    qs('#propertyOptionsClose').focus();
  });

  qs('#propertyOptionsClose').addEventListener('click', closeSheet);
  dialog.addEventListener('close', () => { if (trigger && !dialog.open) closeSheet(); });
  mobile.addEventListener?.('change', event => { if (!superadmin && dialog.open) closeSheet(); });
  dialog.addEventListener('click', async event => {
    if (event.target === dialog) { closeSheet(); return; }
    const edit = event.target.closest('.btnEditProperty');
    const state = event.target.closest('.btnPropertyState');
    const administrative=event.target.closest('.btnPropertyAdministrative');
    if (!edit && !state && !administrative) return;
    closeSheet();
    if (administrative) {await setAdministrativeState(administrative.dataset.id,administrative.dataset.next);return;}
    if (edit) {
      await openPropertyEditor(edit.dataset.id);
    } else {
      const id = state.dataset.id;
      await setPropertyActiveState(id);
      if (!list.contains(document.activeElement)) {
        const updated = [...document.querySelectorAll('[data-property-options]')].find(item => item.dataset.propertyOptions === id && item.getClientRects().length);
        restoreFocus(updated);
      }
    }
  });
}

async function loadProperties() {
  properties = await listScopedProperties(currentProfile, { includeInactive: true });
  qs('#listWarning').hidden=true;
  applyFilters();
  if (isAdmin(currentProfile)) {
    const active = properties.filter(property => property.activo && !propertyRoomCounts.has(property.id));
    await Promise.all(active.map(async property => {
      try { propertyRoomCounts.set(property.id, (await listUnitsByProperty(property.id)).length); } catch { /* unavailable, not zero */ }
    }));
    for (const cell of qs('#propertyList').querySelectorAll('[data-room-count]')) {
      const count=propertyRoomCounts.get(cell.dataset.roomCount)??'—';
      cell.textContent=cell.tagName==='TD'?count:roomLabel(propertyRoomCounts.get(cell.dataset.roomCount));
    }
  }
}

async function init() {
  primeSidebarFromCache('propiedades');
  currentProfile = await requireAuth({ roles: ['superadmin', 'admin', 'soporte'], pageKey: 'propiedades' });
  if (!currentProfile || !canReadProperties(currentProfile)) return;

  qs('#propiedadForm').addEventListener('invalid', event => {
    const section = event.target.closest('.property-section');
    if (section) section.open = true;
  }, true);

  const owner = isAdmin(currentProfile);
  if (owner) {
    document.body.classList.add('owner-setup');
    qs('#btnNuevaPropiedad').textContent = '+ Agregar alojamiento';
    qs('#propertyList .management-list-heading p').textContent = 'Agregá tu alojamiento y después cargá sus habitaciones.';
    qs('#propertyList thead th:nth-child(2)').textContent = 'Habitaciones';
    qs('#propertyList thead th:nth-child(5)').remove();
    qs('#prop_codigo').closest('.field').hidden = true;
    qs('#filtroPropiedad').placeholder = 'Nombre o ciudad';
    for (const id of ['prop_tipo','prop_pais','prop_provincia','prop_telefono','prop_email']) qs('#'+id).required = true;
    qs('label[for="prop_nombre"]').textContent = 'Nombre del alojamiento';
    qs('label[for="check_in"]').textContent = 'Horario de entrada';
    qs('label[for="check_out"]').textContent = 'Horario de salida';
  }
  renderTopbar({
    title: 'Alojamientos',
    subtitle: owner || isSuperadmin(currentProfile) ? '' : 'Consultá los datos y habitaciones de los alojamientos.',
    actionsHtml: `<a class="btn-ghost inventory-home-link ${owner ? 'owner-back-link' : ''}" href="dashboard.html">‹ Inicio</a>${canManageProperties(currentProfile) ? '<button id="mobileNewProperty" type="button" class="btn" aria-label="Nuevo alojamiento">+ Nuevo</button>' : ''}`
  });

  if (isSuperadmin(currentProfile)) setupSuperProperties();
  bindCommonActions();
  fillTypeOptions();
  renderAmenities();
  const form = qs('#propiedadForm');
  media=bindPropertyMedia(form);
  qs('#propertyBack').onclick=()=>qs('#btnCancelarEdicionPropiedad').click();
  for(const key of [...requiredNames,'check_in','check_out','horario_recepcion_desde','horario_recepcion_hasta']){
    const field=form.elements[key];
    field.required=true;
    const label=form.querySelector('label[for="'+field.id+'"]');
    if(label)label.textContent+=' *';
  }
  for(const type of ['input','change'])form.addEventListener(type,()=>{clearProblem();progress();});
  propertyLocation = bindPropertyLocation(form, {fetcher:window.fetch?.bind(window) || null});
  resetForm();
  askPropertyDraft = createPropertyDraftDialog(qs('#propertyDraftDialog'));
  const identity = String(currentProfile.uid || currentProfile.id || '');
  draftGuard = createPropertyDraftGuard({
    form,
    keyPrefix: 'dp:property-draft:v1:' + identity + ':' + String(currentProfile.empresa_id || 'global'),
    storage: window.sessionStorage,
    confirmAsync: askPropertyDraft,
    beforeRestore: values => propertyLocation.setValues(values, {readonly:!canManageProperties(currentProfile,editingProperty)}),
    onRestore: () => {
      media.reset();progress();toggleReceptionHours();
      showToast('Recuperamos lo que habías cargado. Recordá guardar el alojamiento.', 'success', 'Borrador recuperado');
    }
  });
  // Los enlaces del panel requieren una confirmación; el cierre o recarga del
  // navegador usan el aviso nativo para evitar perder el formulario.
  document.addEventListener('click', async event => {
    if (!draftGuard?.dirty() || allowPageLeave || event.defaultPrevented) return;
    const link = event.target.closest('a[href]');
    if (!link || link.target === '_blank' || link.hasAttribute('download') ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    const url = new URL(link.href, window.location.href);
    if (url.href === window.location.href) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    draftGuard.persist();
    const approved = askPropertyDraft
      ? await askPropertyDraft({mode:'leave'})
      : draftGuard.confirmLeave();
    if (!approved) return;
    allowPageLeave = true;
    window.location.assign(url.href);
  }, true);
  window.addEventListener('beforeunload', event => {
    if (allowPageLeave || !draftGuard?.dirty()) return;
    draftGuard.persist();
    event.preventDefault();
    event.returnValue = '';
  });
  window.addEventListener('pagehide', () => draftGuard?.persist());
  if (!canManageProperties(currentProfile)) qs('#btnNuevaPropiedad')?.setAttribute('hidden','hidden');
  bindListActions(qs('#propiedadesBody'));
  bindListActions(qs('#mobilePropertyList'));
  bindPropertyOptionsSheet();
  qs('#propertyList')?.addEventListener('click', rememberPropertyList);
  qs('#mobileNewProperty')?.addEventListener('click', event => {
    event.currentTarget.focus({preventScroll: true});
    startNewProperty();
  });
  qs('#btnNuevaPropiedad')?.addEventListener('click', startNewProperty);

  qs('#propiedadForm')?.addEventListener('submit', saveProperty);
  qs('#btnCancelarEdicionPropiedad')?.addEventListener('click', async () => {
    if (savingProperty) return;
    if (draftGuard?.dirty()) {
      const approved = await askPropertyDraft({mode:'leave',discard:true});
      if (!approved) return;
    }
    resetForm({discardDraft: true});
  });
  qs('[name="recepcion_24h"]')?.addEventListener('change', toggleReceptionHours);
  qs('#filtroPropiedad')?.addEventListener('input', applyFilters);
  qs('#verInactivas')?.addEventListener('change', applyFilters);
  qs('#mobilePropertyFilters')?.addEventListener('click', event => {
    const button = event.currentTarget;
    button.setAttribute('aria-expanded', String(button.getAttribute('aria-expanded') !== 'true'));
  });

  try {
    const previousScroll = restorePropertyList();
    await loadProperties();
    if (previousScroll) window.scrollTo(0, previousScroll);
    const params = new URLSearchParams(window.location.search);
    const editId = params.get('editar');
    if (editId && canManageProperties(currentProfile)) {
      if (properties.some(property => property.id === editId && canAccessProperty(currentProfile, property))) {
        if (await editProperty(editId)) window.history.replaceState(null, '', 'propiedades.html');
      } else {
        showToast('No encontramos ese alojamiento en tu lista.', 'warning', 'Alojamiento no disponible');
      }
    } else if (!editId && params.get('nuevo') === '1' && canManageProperties(currentProfile)) {
      await startNewProperty();
      window.history.replaceState(null, '', 'propiedades.html');
    }
  } catch (error) {
    showToast(error.message || 'No se pudieron cargar los alojamientos.', 'error', 'Error');
  }
}

init();
