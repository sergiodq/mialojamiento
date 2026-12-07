import {
  APP_NAME,
  requireAuth,
  canCreateReservations,
  escapeHtml,
  isSoporte,
  buildSupportPatch,
  RESERVATION_STATUSES,
  renderTopbar,
  primeSidebarFromCache,
  listScopedProperties,
  listUnitsByProperty,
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
import { db, doc, updateDoc } from './firebase-config.js';

let currentProfile = null;
let properties = [];
let units = [];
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

  renderTopbar({
    title: pageTitle,
    subtitle: pageSubtitle,
    actionsHtml: `<a class="btn-ghost" href="dashboard.html">Volver</a>`
  });

  const title = qs('#reservationPageTitle');
  if (title) title.textContent = 'Datos de la reserva';

  const submit = qs('#reservaForm button[type="submit"]');
  if (submit) submit.textContent = isEditing ? 'Guardar cambios' : 'Guardar reserva';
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

  const noUnits = units.length === 0;
  const manual = manualUnitPreferred || noUnits;

  manualCheckbox.checked = manual;
  if (noUnits) {
    manualCheckbox.disabled = true;
    hint.textContent = 'No hay habitaciones cargadas. Ingresá una manualmente.';
  } else {
    manualCheckbox.disabled = false;
    hint.textContent = 'Elegí una habitación disponible o ingresala manualmente.';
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
  const manual = qs('[name="usar_unidad_manual"]')?.checked || units.length === 0;
  const unitId = qs('[name="unidad_id"]')?.value || '';
  const manualCapacity = qs('[name="capacidad_manual"]')?.value || '';
  const hint = qs('#capacityHint');

  if (manual) {
    hint.textContent = manualCapacity
      ? `Capacidad: ${manualCapacity} huésped(es).`
      : 'Podés indicar la capacidad para controlar la cantidad de huéspedes.';
    return;
  }

  const unit = units.find((item) => item.id === unitId);
  hint.textContent = unit
    ? `Capacidad máxima: ${unit.capacidad_max}. Adultos: ${unit.capacidad_adultos}. Niños: ${unit.capacidad_ninos}.`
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
  units = [];
  unitsUnavailable = Boolean(propertyId);
  if (propertyId) {
    select.disabled = true;
    select.replaceChildren();
    manualCheckbox.disabled = true;
    qs('#unidadManualWrap').hidden = true;
    hint.textContent = 'Cargando habitaciones…';
    qs('#capacityHint').textContent = '';
    if (!isSoporte(currentProfile)) actions.forEach(button => { button.disabled = true; });
  }

  try {
    const loadedUnits = propertyId
      ? await listUnitsByProperty(propertyId, { includeInactive: Boolean(editingReservation) })
      : [];
    if (request !== unitRequest) return;
    units = loadedUnits;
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
    ? `<option value="">Seleccionar unidad...</option>${units
        .map((unit) => `<option value="${escapeHtml(unit.id)}">${escapeHtml(unit.codigo || unit.nombre)} · ${escapeHtml(unit.nombre)}</option>`)
        .join('')}`
    : '<option value="">Sin unidades activas</option>';

  if (preserveSelection && units.some((item) => item.id === preserveSelection)) {
    select.value = preserveSelection;
  }

  updateManualMode();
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

function bindFormInteractions() {
  qs('[name="fecha_inicio"]')?.addEventListener('change', updateDateLimits);
  qs('[name="fecha_fin"]')?.addEventListener('change', updateDateLimits);
  qs('[name="propiedad_id"]')?.addEventListener('change', async (event) => {
    await loadUnits(event.target.value);
  });

  qs('[name="usar_unidad_manual"]')?.addEventListener('change', (event) => {
    manualUnitPreferred = event.target.checked;
    updateManualMode();
  });
  qs('[name="unidad_id"]')?.addEventListener('change', updateCapacityHint);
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
      await updateDoc(doc(db, 'reservas', editingReservation.id), patch);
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

    const manual = qs('[name="usar_unidad_manual"]', form)?.checked || units.length === 0;
    const selectedUnit = manual ? null : units.find((item) => item.id === (qs('[name="unidad_id"]', form)?.value || ''));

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

    const reservationId = await saveReservationWithLocks(payload, editingReservation?.id || '');
    showToast(
      editingReservation ? 'Reserva actualizada correctamente.' : 'Reserva creada correctamente.',
      'success',
      'Hecho'
    );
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

  updateReservationPageChrome();

  bindCommonActions();
  fillStatuses();
  bindFormInteractions();
  await loadProperties();

  if (presetPropertyId && properties.some((item) => item.id === presetPropertyId)) {
    qs('[name="propiedad_id"]').value = presetPropertyId;
    await loadUnits(presetPropertyId);
  }

  if (reservationId) {
    editingReservation = await getReservationById(reservationId);
    if (!editingReservation || !canAccessReservation(currentProfile, editingReservation)) {
      setFeedback(qs('#formFeedback'), 'No existe la reserva o no tenés permisos para editarla.', 'error');
      return;
    }
    await fillEditData();
  } else {
    await loadUnits(qs('[name="propiedad_id"]')?.value || '');
  }
  updateDateLimits();
  if (isSoporte(currentProfile)) {
    for (const input of qs('#reservaForm').querySelectorAll('input,select,textarea')) {
      input.disabled = input.name !== 'observaciones';
    }
    renderTopbar({ title: 'Consultar reserva', subtitle: 'Soporte solo puede editar las observaciones.', actionsHtml: '<a class="btn-ghost" href="dashboard.html">Volver al dashboard</a>' });
  }

  qs('#reservaForm')?.addEventListener('submit', saveReservation);

  const params = new URLSearchParams(window.location.search);
  if (params.get('ok')) {
    showToast('La reserva quedó guardada.', 'success', 'Todo bien');
  }


}

init();
