import {
  db,
  collection,
  addDoc,
  doc,
  updateDoc,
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
  BED_OPTIONS,
  UNIT_TYPES,
  UNIT_AMENITIES,
  canAccessProperty,
  getPropertyById,
  listUnitsByProperty,
  buildUnitPayloadFromForm,
  generateInternalCode,
  deletePropertyUnit,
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

let currentProfile = null;
let currentProperty = null;
let units = [];
let editingUnit = null;

function assignGeneratedUnitCode() {
  const input = qs('[name="codigo"]');
  if (!input) return;
  if (editingUnit?.codigo) {
    input.value = editingUnit.codigo;
    return;
  }
  input.value = generateInternalCode('UNI');
}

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
    .map((type) => `<option value="${type}">${type}</option>`)
    .join('')}`;
}

function renderOptions(selectedBeds = [], selectedAmenities = []) {
  renderCheckboxChips(qs('#camasContainer'), BED_OPTIONS, selectedBeds, 'cama');
  renderCheckboxChips(qs('#comodidadesUnidad'), UNIT_AMENITIES, selectedAmenities, 'comodidad_unidad');
}

function fillForm() {
  const form = qs('#unidadForm');
  if (!form) return;

  qs('[name="codigo"]', form).value = editingUnit?.codigo || generateInternalCode('UNI');
  qs('[name="nombre"]', form).value = editingUnit?.nombre || '';
  const typeSelect = qs('[name="tipo_unidad"]', form);
  typeSelect.value = editingUnit?.tipo_unidad || '';
  typeSelect.dispatchEvent(new window.Event('input', { bubbles: true }));
  qs('[name="capacidad_max"]', form).value = editingUnit?.capacidad_max || '';
  qs('[name="capacidad_adultos"]', form).value = editingUnit?.capacidad_adultos || '';
  qs('[name="capacidad_ninos"]', form).value = editingUnit?.capacidad_ninos || '';
  qs('[name="activa"]', form).checked = editingUnit?.activa ?? true;

  renderOptions(editingUnit?.camas || [], editingUnit?.comodidades || []);

  qs('#unitFormTitle').textContent = editingUnit ? 'Editar habitación' : 'Nueva habitación';
  const context = qs('#unitEditorContext');
  if (context) context.textContent = editingUnit
    ? `Modificando ${editingUnit.nombre}. Los cambios se guardarán en esta habitación.`
    : 'Completá los datos de la nueva habitación.';
  const submit = qs('#unidadForm button[type="submit"]');
  if (submit) submit.textContent = editingUnit ? 'Guardar cambios' : 'Crear habitación';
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
  renderOptions();
  fillForm();
  setFeedback(qs('#formFeedback'), '');
  setEditorVisible(false);
}

function startNewUnit() {
  if (!canManageProperties(currentProfile,currentProperty)) return;
  resetForm();
  setEditorVisible(true);
  qs('[name="nombre"]')?.focus();
}

function renderUnits() {
  const tbody = qs('#unidadesBody');
  const owner = isAdmin(currentProfile);
  if (!tbody) return;

  if (!units.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="${owner ? 7 : 8}" class="table-empty">Todavía no hay habitaciones en este alojamiento.</td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = units
    .map((unit) => `
      <tr>
        ${owner ? '' : `<td data-label="Código"><strong>${escapeHtml(unit.codigo || '—')}</strong></td>`}
        <td data-label="Nombre"><strong>${escapeHtml(unit.nombre || '—')}</strong>
          <small class="mobile-inventory-meta">${escapeHtml([unit.tipo_unidad, unit.capacidad_max ? unit.capacidad_max + (unit.capacidad_max === 1 ? ' persona' : ' personas') : ''].filter(Boolean).join(' · '))}</small>
          ${!canManageProperties(currentProfile,currentProperty) ? `<details class="mobile-unit-readonly"><summary>Ver detalles</summary><span>Código: ${escapeHtml(unit.codigo || '—')} · Adultos: ${unit.capacidad_adultos || 0} · Niños: ${unit.capacidad_ninos || 0}</span></details>` : ''}</td>
        <td data-label="Tipo">${escapeHtml(unit.tipo_unidad || '—')}</td>
        <td data-label="Cap. máx">${unit.capacidad_max || 0}</td>
        <td data-label="Adultos">${unit.capacidad_adultos || 0}</td>
        <td data-label="Niños">${unit.capacidad_ninos || 0}</td>
        <td data-label="Estado">${unit.activa ? '<span class="badge green">Activa</span>' : '<span class="badge orange">Inactiva</span>'}</td>
        <td data-label="Acciones">
          <div class="table-actions unit-row-actions">
            ${canManageProperties(currentProfile,currentProperty) ? `
              <button type="button" class="btn-secondary btnEditUnit" data-id="${escapeHtml(unit.id)}" aria-label="Editar ${escapeHtml(unit.nombre || unit.codigo || 'habitación')}">Editar</button>
              ${unit.activa
                ? `<button type="button" class="btnDeleteUnit management-deactivate" data-id="${escapeHtml(unit.id)}" aria-label="Desactivar ${escapeHtml(unit.nombre || unit.codigo || 'habitación')}">Desactivar</button>`
                : `<button type="button" class="btnReactivateUnit management-reactivate" data-id="${escapeHtml(unit.id)}" aria-label="Reactivar ${escapeHtml(unit.nombre || unit.codigo || 'habitación')}">Reactivar</button>`}`
              : 'Solo consulta'}
          </div>
        </td>
      </tr>
    `)
    .join('');
}

async function loadUnits() {
  units = await listUnitsByProperty(currentProperty.id, { includeInactive: true });
  renderUnits();
  const count = qs('#unitListCount');
  if (count) count.textContent = `${units.length} habitación${units.length === 1 ? '' : 'es'} · ${units.filter(unit => unit.activa).length} activa${units.filter(unit => unit.activa).length === 1 ? '' : 's'}`;
}

async function saveUnit(event) {
  event.preventDefault();
  if (!canManageProperties(currentProfile,currentProperty)) return;
  const form = event.currentTarget;
  const feedback = qs('#formFeedback');
  const submit = qs('button[type="submit"]', form);
  setFeedback(feedback, '');

  try {
    setButtonLoading(submit, true, editingUnit ? 'Guardando...' : 'Creando...');
    const payload = buildUnitPayloadFromForm(form, currentProfile, editingUnit);

    if (!payload.codigo) throw new Error('Ingresá el código o número de la unidad.');
    if (!payload.nombre) throw new Error('Ingresá el nombre visible de la unidad.');
    if (!payload.tipo_unidad) throw new Error('Seleccioná el tipo de unidad.');
    if (![payload.capacidad_max, payload.capacidad_adultos, payload.capacidad_ninos].every(Number.isInteger) ||
        payload.capacidad_max < 1 || payload.capacidad_adultos < 0 || payload.capacidad_ninos < 0) {
      throw new Error('Las capacidades deben ser números enteros; máximo mayor a cero y adultos/niños no negativos.');
    }
    if (payload.capacidad_adultos + payload.capacidad_ninos > payload.capacidad_max) {
      throw new Error('La suma de adultos y niños no debería superar la capacidad máxima.');
    }

    const duplicated = units.find((item) => item.codigo === payload.codigo && item.id !== editingUnit?.id);
    if (duplicated) {
      throw new Error('Ya existe otra unidad con ese código dentro de esta propiedad.');
    }

    if (editingUnit) {
      if (editingUnit.activa && !payload.activa) {
        await assertUnitCanBeDeactivated(currentProfile, currentProperty.id, editingUnit);
      }
      await updateDoc(doc(db, 'propiedades', currentProperty.id, 'unidades', editingUnit.id), {
        ...payload,
        updated_at: serverTimestamp()
      });
      showToast('Unidad actualizada correctamente.', 'success', 'Hecho');
    } else {
      await addDoc(collection(db, 'propiedades', currentProperty.id, 'unidades'), payload);
      showToast('Unidad creada correctamente.', 'success', 'Hecho');
    }

    await loadUnits();
    resetForm();
  } catch (error) {
    setFeedback(feedback, error.message || 'No se pudo guardar la unidad.', 'error');
  } finally {
    setButtonLoading(submit, false);
  }
}

async function editUnit(unitId) {
  editingUnit = units.find((item) => item.id === unitId) || null;
  if (!editingUnit) {
    showToast('La unidad ya no existe.', 'warning', 'Atención');
    return;
  }
  fillForm();
  setEditorVisible(true);
  qs('[name="nombre"]')?.focus();

}

async function deleteUnit(unitId) {
  if (!canManageProperties(currentProfile,currentProperty)) return;
  const unit = units.find((item) => item.id === unitId);
  if (!unit || !unit.activa) return;
  if (!await confirmAppAction({title:'Desactivar habitación', message:`¿Desactivar “${unit.nombre || unit.codigo}”? Su historial se conserva.`, confirmLabel:'Desactivar', danger:true})) return;

  try {
    await deletePropertyUnit(currentProfile, currentProperty.id, unit);
    showToast('Unidad desactivada. Se conserva su historial.', 'success', 'Hecho');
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
    await updateDoc(doc(db,'propiedades',currentProperty.id,'unidades',unit.id), {
      activa: true, updated_at: serverTimestamp()
    });
    showToast('Habitación reactivada.', 'success', 'Hecho');
    await loadUnits();
  } catch (error) {
    showToast(error.message || 'No se pudo reactivar la habitación.', 'error', 'Error');
  }
}

function bindTableActions() {
  const tbody = qs('#unidadesBody');
  tbody?.addEventListener('click', async (event) => {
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
    const beds = qs('#camasContainer').closest('.field');
    const amenities = qs('#comodidadesUnidad').closest('.field');
    const extra = document.createElement('details');
    extra.className = 'full owner-optional-fields';
    const heading = document.createElement('summary');
    heading.textContent = 'Camas y comodidades (opcional)';
    beds.before(extra);
    extra.append(heading, beds, amenities);
    qs('#unitList .management-list-heading h3').textContent = 'Habitaciones';
    qs('#unitList .management-list-heading p').textContent = 'Cargá cada habitación, cabaña o departamento que reservás por separado.';
    qs('label[for="unit_nombre"]').textContent = 'Nombre o número de la habitación';
    qs('label[for="unit_tipo"]').textContent = 'Tipo de habitación';
    qs('label[for="capacidad_max"]').textContent = '¿Cuántas personas entran?';
    qs('label[for="capacidad_adultos"]').textContent = 'Adultos como máximo';
    qs('label[for="capacidad_ninos"]').textContent = 'Niños como máximo';
  }
  renderTopbar({
    title: `Habitaciones · ${currentProperty.nombre}`,
    subtitle: owner ? '' : 'Consultá, editá o cambiá el estado de las habitaciones.',
    actionsHtml: `
      <a class="btn-ghost owner-back-link" href="propiedades.html?volver=habitaciones">‹ Alojamientos</a>
      ${canCreateReservations(currentProfile) && currentProperty.activo ? `<a class="btn-secondary owner-room-booking-link" href="nueva_reserva.html?propiedad=${encodeURIComponent(currentProperty.id)}">${owner ? 'Anotar una reserva acá' : 'Reservar en esta propiedad'}</a>` : ''}
    `
  });

  const propertyContext = qs('#unitPropertyContext');
  if (propertyContext) propertyContext.textContent = `${currentProperty.nombre} · ${currentProperty.ciudad || (owner ? 'Alojamiento' : currentProperty.codigo || 'Alojamiento')}`;
  bindCommonActions();
  fillTypeOptions();
  resetForm();
  if (!canManageProperties(currentProfile,currentProperty)) {
    qs('#unidadForm').hidden = true;
    qs('#btnNuevaUnidad')?.setAttribute('hidden','hidden');
  }
  qs('#btnNuevaUnidad')?.addEventListener('click',startNewUnit);
  bindTableActions();

  qs('#unidadForm')?.addEventListener('submit', saveUnit);
  qs('#btnCancelarEdicionUnidad')?.addEventListener('click', resetForm);
  qs('#propertyResume').innerHTML = `
    <div class="stat-item"><span>Propiedad</span><strong>${escapeHtml(currentProperty.nombre)}</strong></div>
    <div class="stat-item"><span>Código</span><strong>${escapeHtml(currentProperty.codigo || '—')}</strong></div>
    <div class="stat-item"><span>Ciudad</span><strong>${escapeHtml(currentProperty.ciudad || '—')}</strong></div>
    <div class="stat-item"><span>Check-in / out</span><strong>${escapeHtml(currentProperty.check_in)} / ${escapeHtml(currentProperty.check_out)}</strong></div>
  `;

  try {
    await loadUnits();
    if (owner && new URLSearchParams(window.location.search).get('agregar') === '1') startNewUnit();
  } catch (error) {
    showToast(error.message || 'No se pudieron cargar las unidades.', 'error', 'Error');
  }
}

init();
