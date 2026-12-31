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
import { db, doc, updateDoc } from './firebase-config.js';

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

function setupOwnerReservationFields() {
  const form = qs('#reservaForm');
  document.body.classList.add('owner-reservation');
  qs('label[for="fecha_inicio"]').textContent = 'Entrada';
  qs('label[for="fecha_fin"]').textContent = 'Salida';
  qs('label[for="unidad_id"]').textContent = 'Habitación';
  qs('label[for="total"]').textContent = 'Importe total';
  qs('label[for="observaciones"]').textContent = 'Nota';
  const amount = qs('#total').closest('.field');
  const notes = qs('#observaciones').closest('.field');
  const extra = document.createElement('details');
  extra.className = 'full owner-optional-fields';
  const heading = document.createElement('summary');
  heading.textContent = 'Datos opcionales';
  const fields = document.createElement('div');
  fields.className = 'form-grid';
  amount.before(extra);
  extra.append(heading, fields);
  fields.append(amount, notes);
  form.addEventListener('invalid', event => {
    const section = event.target.closest('details');
    if (section) section.open = true;
  }, true);
}

function setupOwnerBooking() {
  const form = qs('#reservaForm');
  const steps = [...form.querySelectorAll('[data-reservation-step]')];
  document.body.classList.add('owner-booking');
  form.dataset.ownerWizard = 'true';
  const names = ['Fechas', 'Habitación', 'Huésped'];
  for (const [index, heading] of ['¿Dónde y cuándo se aloja?', 'Elegí una habitación libre', '¿A nombre de quién?'].entries()) {
    steps[index].querySelector('[data-step-heading]').textContent = heading;
    qs(`[data-step-indicator="${index}"]`).textContent = `${index + 1} · ${names[index]}`;
  }
  const reviseDates = document.createElement('button');
  reviseDates.type = 'button';
  reviseDates.id = 'ownerReviseDates';
  reviseDates.className = 'btn-ghost owner-inline-action';
  reviseDates.hidden = true;
  reviseDates.textContent = 'Cambiar fechas';
  qs('#reservationAvailability').after(reviseDates);
  reviseDates.addEventListener('click', () => qs('#reservationWizardBack').click());
  const guest = qs('#cliente').closest('.field');
  const count = qs('#huespedes').closest('.field');
  steps[0].querySelector('.form-grid').append(count);
  steps[2].querySelector('.form-grid').prepend(guest);
  for (const [step, id] of [[1, 'ownerBookingDates'], [2, 'ownerBookingReview']]) {
    const summary = document.createElement('p');
    summary.id = id;
    summary.className = 'owner-booking-dates';
    steps[step].querySelector('h4').after(summary);
  }
  qs('.reservation-intro').textContent = 'Primero comprobá si hay lugar. Los datos del huésped van al final.';
  form.dispatchEvent(new window.Event('owner-booking-ready', {bubbles:true}));
}

let reservationSaved = false;
function guardReservation(form) {
  const snapshot = () => JSON.stringify([...form.elements]
    .filter(el => el.name && !el.disabled && !['button','submit'].includes(el.type))
    .map(el => [el.name, el.type === 'checkbox' ? el.checked : el.value]));
  const initial = snapshot();
  let touched = false;
  const dirty = () => touched && !reservationSaved && snapshot() !== initial;
  for (const type of ['input','change']) form.addEventListener(type, () => { touched = true; }, true);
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
    touched = false;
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
  const summary = qs('#ownerBookingDates');
  if (summary) {
    summary.textContent = input.arrival && input.departure && input.arrival < input.departure
      ? `Entrada: ${formatDate(input.arrival)} · Salida: ${formatDate(input.departure)}` : '';
    const room=units.find(unit=>unit.id===select.value);
    const roomName=manual?manualLabel:room?roomLabel(room):'';
    qs('#ownerBookingReview').textContent = [roomName, summary.textContent].filter(Boolean).join(' · ');
    hint.dataset.state = availability.state;
  }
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
    const reservationId = await saveReservationWithLocks(payload, editingReservation?.id || '');
    showToast(
      editingReservation ? 'Reserva actualizada correctamente.' : 'Reserva creada correctamente.',
      'success',
      'Hecho'
    );
    reservationSaved = true;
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
    if (!reservationId) setupOwnerBooking();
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
    const extra = qs('.owner-optional-fields');
    if (extra && (editingReservation.total || editingReservation.observaciones)) extra.open = true;
  } else {
    const link=new URLSearchParams(window.location.search);
    const property=qs('#propiedad_id').value;
    const preset=property===presetPropertyId && link.get('habitacion');
    if(preset){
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

  guardReservation(qs('#reservaForm'));
  qs('#reservaForm')?.addEventListener('submit', saveReservation);

  const params = new URLSearchParams(window.location.search);
  if (params.get('ok')) {
    showToast('La reserva quedó guardada.', 'success', 'Todo bien');
  }


}

init();
