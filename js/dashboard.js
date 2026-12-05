import {
  requireAuth,
  canManageProperties,
  canCreateReservations,
  canReadGlobally,
  isSoporte,
  isSuperadmin,
  listScopedProperties,
  listScopedReservations,
  listUnitsByProperty,
  renderTopbar,
  primeSidebarFromCache,
  renderEmptyState,
  reservationMatchesFilters,
  deleteReservationWithLocks,
  formatDate,
  dateToISO,
  addDaysISO,
  normalizeText,
  ACTIVE_RESERVATION_STATUSES,
  qs,
  showToast,
  escapeHtml
} from './app-helpers.js';
import { logoutUser } from './auth.js';

let currentProfile = null;
let dashboardDataReady = false;
let dashboardView = 'inicio';
let properties = [];
let reservations = [];
let filteredReservations = [];
let plannerGroups = [];
let currentMonth = new Date();
let calendarView = 'week';
const unitsCache = new Map();
let plannerViewTouchedByUser = false;
let activePlannerPropertyId = null;
const compactPlannerMedia = window.matchMedia('(max-width: 839px)');

function isSmallMobile() {
  return compactPlannerMedia.matches;
}

function applyResponsiveDefaultView() {
  if (plannerViewTouchedByUser) return;
  calendarView = isSmallMobile() ? 'day' : 'week';
}

function startOfWeek(date) {
  const base = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = base.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  base.setDate(base.getDate() + diff);
  return base;
}

function buildWeekDays(date) {
  const start = startOfWeek(date);
  return Array.from({ length: 7 }, (_, index) => {
    const current = new Date(start);
    current.setDate(start.getDate() + index);
    return current;
  });
}

function buildMonthDays(date) {
  const total = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  return Array.from({ length: total }, (_, index) => new Date(date.getFullYear(), date.getMonth(), index + 1));
}

function getVisibleDates() {
  return calendarView === 'day' ? [new Date(currentMonth.getFullYear(), currentMonth.getMonth(), currentMonth.getDate())] : calendarView === 'week' ? buildWeekDays(currentMonth) : buildMonthDays(currentMonth);
}

function getVisibleRange() {
  const visibleDates = getVisibleDates();
  const startISO = dateToISO(visibleDates[0]);
  const endISO = addDaysISO(dateToISO(visibleDates[visibleDates.length - 1]), 1);
  return { startISO, endISO, visibleDates };
}

function isActiveReservation(item) {
  return ACTIVE_RESERVATION_STATUSES.has(item?.estado || '');
}

function reservationTouchesRange(item, range = getVisibleRange()) {
  if (!item?.fecha_inicio || !item?.fecha_fin) return false;
  return item.fecha_inicio < range.endISO && item.fecha_fin > range.startISO;
}

function reservationTouchesDay(item, dayISO) {
  if (!item?.fecha_inicio || !item?.fecha_fin) return false;
  return item.fecha_inicio <= dayISO && item.fecha_fin > dayISO;
}

function reservationBelongsToActiveInventory(item) {
  if (!item?.propiedad_id) return false;

  const propertyIsVisible = properties.some((property) => property.id === item.propiedad_id && property.activo);
  if (!propertyIsVisible) return false;

  const activeUnits = unitsCache.get(item.propiedad_id) || [];
  if (!activeUnits.length) return false;

  if (item.unidad_id) {
    return activeUnits.some((unit) => unit.id === item.unidad_id);
  }

  const reservationUnitKeys = new Set([
    normalizeText(item.unidad || ''),
    normalizeText(item.unidad_nombre || ''),
    item.unidad_key || ''
  ].filter(Boolean));

  return activeUnits.some((unit) => {
    const unitKeys = [
      unit.id,
      normalizeText(unit.nombre || ''),
      normalizeText(unit.codigo || '')
    ].filter(Boolean);

    return unitKeys.some((key) => reservationUnitKeys.has(key));
  });
}

function updateViewButtons() {
  qs('#viewMonthBtn')?.classList.toggle('is-active', calendarView === 'month');
  qs('#viewWeekBtn')?.classList.toggle('is-active', calendarView === 'week');
  qs('#viewDayBtn')?.classList.toggle('is-active', calendarView === 'day');
  for (const [id, view] of [['#viewDayBtn','day'],['#viewWeekBtn','week'],['#viewMonthBtn','month']]) {
    qs(id)?.setAttribute('aria-pressed', String(calendarView === view));
  }
}

function buildReservationTooltip(item) {
  return [
    `Cliente: ${item.cliente || '—'}`,
    `Propiedad: ${item.propiedad_nombre || '—'}`,
    `Unidad: ${item.unidad_nombre || item.unidad || '—'}`,
    `Ingreso: ${formatDate(item.fecha_inicio)}`,
    `Salida: ${formatDate(item.fecha_fin)}`,
    `Huéspedes: ${item.huespedes ?? '—'}`,
    `Estado: ${item.estado || '—'}`
  ].join('\n');
}

function reservationStatusClass(status = '') {
  return normalizeText(status || 'pendiente') || 'pendiente';
}

function bindCommonActions() {
  qs('#btnLogoutSidebar')?.addEventListener('click', logoutUser);
}

function configureDashboardMode() {
  const hash = window.location.hash;
  const canSeeActivity = isSuperadmin(currentProfile);
  const calendar = hash === '#planningBoard' || hash === '#calendario';
  dashboardView = calendar ? 'calendario' : hash === '#actividad' && canSeeActivity ? 'actividad' : 'inicio';
  const views = qs('#dashboardViews');
  views.hidden = false;
  for (const link of views.querySelectorAll('[data-dashboard-view]')) {
    link.hidden = link.dataset.dashboardView === 'actividad' && !canSeeActivity;
    if (link.dataset.dashboardView === dashboardView) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  qs('#dashboardOverview').hidden = dashboardView !== 'inicio';
  qs('#regularDashboardSection').hidden = dashboardView !== 'calendario';
  qs('#superadminSummarySection').hidden = dashboardView !== 'actividad' || !dashboardDataReady;
  updateDashboardContent();
}

function updateDashboardContent() {
  const hasActiveUnits = properties.some(property => property.activo &&
    unitsCache.get(property.id)?.some(unit => unit.activa));
  const hasCalendarData = reservations.length > 0 || [...unitsCache.values()].some(units => units.length > 0);
  const showEmpty = dashboardDataReady && (dashboardView === 'inicio' && !hasActiveUnits ||
    dashboardView === 'calendario' && !hasCalendarData);
  qs('#dashboardOverviewContent').hidden = !dashboardDataReady || !hasActiveUnits;
  qs('#dashboardOverviewDetails').hidden = !dashboardDataReady || (!properties.some(property => property.activo) && !reservations.length);
  qs('#dashboardCalendarContent').hidden = !dashboardDataReady || !hasCalendarData;
  qs('#dashboardEmpty').hidden = !showEmpty;
  if (showEmpty) {
    const hasProperty = properties.some(property => property.activo);
    qs('#dashboardEmptyTitle').textContent = hasProperty ? 'Todavía no hay habitaciones activas' : 'Todavía no hay alojamientos activos';
    qs('#dashboardEmptyText').textContent = canManageProperties(currentProfile)
      ? (hasProperty ? 'Agregá una habitación al alojamiento para empezar a tomar reservas.' :
          'Creá un alojamiento y agregale sus habitaciones para empezar a tomar reservas.')
      : 'Cuando haya alojamientos y habitaciones disponibles para tu cuenta, aparecerán acá.';
    qs('#dashboardEmptyAction').hidden = !canManageProperties(currentProfile);
  }
  renderQuickActions();
}

function renderQuickActions() {
  const btnReservation = qs('#quickNuevaReserva');
  const btnReservationFab = qs('#quickNuevaReservaFab');
  const canBook = dashboardDataReady && canCreateReservations(currentProfile) &&
    properties.some(property => property.activo);
  btnReservation?.toggleAttribute('hidden', !canBook);
  btnReservationFab?.toggleAttribute('hidden', !canBook);
  qs('#quickNuevaReservaPlanning')?.toggleAttribute('hidden', !canBook);
}

function getSelectedPropertyId() {
  return qs('#filtroPropiedad')?.value || '';
}

function activeFiltersExist() {
  return Boolean((qs('#filtroTexto')?.value || '').trim() || qs('#filtroEstado')?.value || getSelectedPropertyId());
}

function sortUnits(left, right) {
  const a = `${left.codigo || ''} ${left.nombre || ''}`.trim();
  const b = `${right.codigo || ''} ${right.nombre || ''}`.trim();
  return a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });
}

function buildRoomRow({ property, unit = null, legacyLabel = '' }, scopedReservations = []) {
  const code = unit?.codigo || '';
  const name = unit?.nombre || legacyLabel || 'Unidad';
  const prettyName = [code, code && name && code !== name ? name : !code ? name : ''].filter(Boolean).join(' · ');
  const subtitleBits = [];

  if (unit?.tipo_unidad) subtitleBits.push(unit.tipo_unidad);
  if (unit?.capacidad_max) subtitleBits.push(`${unit.capacidad_max} pax`);
  if (!unit && legacyLabel) subtitleBits.push('unidad manual');
  if (unit && !unit.activa) subtitleBits.push('unidad inactiva');

  const legacyKey = normalizeText(legacyLabel || unit?.nombre || unit?.codigo || 'unidad-manual');
  const unitKeys = new Set([
    unit?.id || '',
    legacyKey,
    normalizeText(unit?.nombre || ''),
    normalizeText(unit?.codigo || '')
  ].filter(Boolean));

  const rowReservations = scopedReservations
    .filter((item) => {
      if (item.propiedad_id !== property.id) return false;
      if (item.unidad_id && unit?.id) return item.unidad_id === unit.id;
      return unitKeys.has(item.unidad_key) || unitKeys.has(normalizeText(item.unidad || item.unidad_nombre || ''));
    })
    .sort((a, b) => `${a.fecha_inicio || ''}`.localeCompare(`${b.fecha_inicio || ''}`));

  return {
    propertyId: property.id,
    propertyName: property.nombre,
    unitId: unit?.id || '',
    unitKey: unit?.id || legacyKey,
    label: prettyName || legacyLabel || 'Unidad',
    subtitle: subtitleBits.join(' · ') || 'Sin detalle cargado',
    capacity: Number(unit?.capacidad_max || 0),
    isManual: !unit,
    reservations: rowReservations
  };
}

function buildPlannerGroups() {
  const filtersActive = activeFiltersExist();
  const groups = [];

  const reservationsByProperty = new Map();
  for (const reservation of filteredReservations) {
    const group = reservationsByProperty.get(reservation.propiedad_id) || [];
    group.push(reservation);
    reservationsByProperty.set(reservation.propiedad_id, group);
  }
  properties.forEach((property) => {
    const propertyUnits = [...(unitsCache.get(property.id) || [])].sort(sortUnits);
    const propertyReservations = reservationsByProperty.get(property.id) || [];
    const rows = [];
    const rowKeys = new Set();

    propertyUnits.forEach((unit) => {
      const row = buildRoomRow({ property, unit }, propertyReservations);
      if (!filtersActive || row.reservations.length) {
        rows.push(row);
        rowKeys.add(row.unitKey);
        rowKeys.add(normalizeText(unit.nombre || ''));
        rowKeys.add(normalizeText(unit.codigo || ''));
      }
    });

    const manualUnitLabels = [...new Set(
      propertyReservations
        .map((item) => item.unidad || item.unidad_nombre || '')
        .filter(Boolean)
    )];

    manualUnitLabels.forEach((label) => {
      const row = buildRoomRow({ property, legacyLabel: label }, propertyReservations);
      if (!rowKeys.has(row.unitKey) && row.reservations.length) {
        rows.push(row);
        rowKeys.add(row.unitKey);
      }
    });

    rows.sort((a, b) => a.label.localeCompare(b.label, 'es', { numeric: true, sensitivity: 'base' }));

    if (rows.length) {
      groups.push({
        property,
        rows,
        visibleReservations: propertyReservations.filter((item) => reservationTouchesRange(item)).length
      });
    }
  });

  plannerGroups = groups;
}

function updatePropertyFilterOptions() {
  const select = qs('#filtroPropiedad');
  if (!select) return;
  const selected = select.value;
  select.innerHTML = `
    <option value="">Todas</option>
    ${properties.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.nombre)}</option>`).join('')}
  `;
  select.value = properties.some((item) => item.id === selected) ? selected : '';
}

function calculateKPIs() {
  const today = dateToISO(new Date());
  const activeReservations = reservations.filter(item => isActiveReservation(item) && reservationTouchesDay(item, today));
  let total = 0;
  let occupied = 0;
  for (const property of properties.filter(item => item.activo)) {
    const units = (unitsCache.get(property.id) || []).filter(unit => unit.activa);
    const stays = activeReservations.filter(item => item.propiedad_id === property.id);
    total += units.length;
    occupied += units.filter(unit => buildRoomRow({ property, unit }, stays).reservations.length).length;
  }
  qs('#kpiUnidades').textContent = String(total);
  qs('#kpiOcupadasHoy').textContent = String(occupied);
  qs('#kpiDisponiblesHoy').textContent = String(total - occupied);
}

function renderOverviewDetails() {
  const propertyList = qs('#dashboardProperties');
  const activity = qs('#dashboardRecentActivity');
  const activeProperties = properties.filter(property => property.activo);
  propertyList.innerHTML = activeProperties.length ? activeProperties.map(property => {
    const total = (unitsCache.get(property.id) || []).filter(unit => unit.activa).length;
    const unitLabel = total === 1 ? '1 unidad activa' : total + ' unidades activas';
    return '<li><strong>' + escapeHtml(property.nombre) + '</strong><span>' + escapeHtml(unitLabel) + '</span></li>';
  }).join('') : '<li>No hay alojamientos activos.</li>';

  const changedAt = item => item.updated_at?.toMillis?.() || item.created_at?.toMillis?.() || 0;
  const recent = [...reservations].sort((a, b) => changedAt(b) - changedAt(a) ||
    (b.fecha_inicio || '').localeCompare(a.fecha_inicio || '')).slice(0, 3);
  if (!recent.length) {
    activity.innerHTML = '<p class="muted">Todavía no hay reservas.</p>';
    return;
  }
  activity.innerHTML = '<ul class="dashboard-summary-list">' + recent.map(item => {
    const status = item.estado.charAt(0).toUpperCase() + item.estado.slice(1);
    const details = [status, item.propiedad_nombre, item.fecha_inicio ? 'Llegada ' + formatDate(item.fecha_inicio) : ''].filter(Boolean);
    return '<li><strong>' + escapeHtml(item.cliente || 'Reserva') + '</strong><span>' + escapeHtml(details.join(' · ')) + '</span></li>';
  }).join('') + '</ul>';
}

function renderPlannerResume() {
  const resume = qs('#plannerResume');
  if (!resume) return;

  const range = getVisibleRange();
  const visibleReservations = filteredReservations.filter((item) => reservationTouchesRange(item, range));
  const propertiesVisible = plannerGroups.length;
  const checkins = visibleReservations.filter((item) => item.fecha_inicio >= range.startISO && item.fecha_inicio < range.endISO).length;
  const checkouts = visibleReservations.filter((item) => item.fecha_fin > range.startISO && item.fecha_fin <= range.endISO).length;
  const pendientes = visibleReservations.filter((item) => ['pendiente', 'pendiente de pago'].includes(item.estado)).length;
  const bloqueos = visibleReservations.filter((item) => ['bloqueada', 'mantenimiento'].includes(item.estado)).length;

  resume.innerHTML = `
    <div class="dashboard-inline-stat">
      <span class="dashboard-inline-stat-label">Rango visible</span>
      <strong>${calendarView === 'week' ? '7 días' : `${range.visibleDates.length} días`}</strong>
    </div>
    <div class="dashboard-inline-stat soft">
      <span class="dashboard-inline-stat-label">Propiedades</span>
      <strong>${propertiesVisible}</strong>
    </div>
    <div class="dashboard-inline-stat success">
      <span class="dashboard-inline-stat-label">Check-ins</span>
      <strong>${checkins}</strong>
    </div>
    <div class="dashboard-inline-stat">
      <span class="dashboard-inline-stat-label">Check-outs</span>
      <strong>${checkouts}</strong>
    </div>
    <div class="dashboard-inline-stat warning">
      <span class="dashboard-inline-stat-label">Pendientes</span>
      <strong>${pendientes}</strong>
    </div>
    <div class="dashboard-inline-stat soft">
      <span class="dashboard-inline-stat-label">Bloqueos</span>
      <strong>${bloqueos}</strong>
    </div>
  `;
}

function buildMonthSegments(visibleDates = []) {
  const segments = [];
  visibleDates.forEach((date) => {
    const key = `${date.getFullYear()}-${date.getMonth()}`;
    const current = segments[segments.length - 1];
    if (!current || current.key !== key) {
      segments.push({
        key,
        month: date.getMonth(),
        year: date.getFullYear(),
        days: [date]
      });
      return;
    }
    current.days.push(date);
  });
  return segments;
}

function buildEmptyCells(dates = []) {
  return dates
    .map((date) => {
      const day = date.getDay();
      const dayISO = dateToISO(date);
      const classes = [
        'planning-day-cell',
        day === 0 || day === 6 ? 'is-weekend' : '',
        dayISO === new Date().toISOString().slice(0, 10) ? 'is-today' : ''
      ].filter(Boolean);
      return `<td class="${classes.join(' ')}" data-date="${dayISO}" title="${escapeHtml(new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }).format(date))} · Sin reserva"><span class="planning-cell-free" aria-label="Sin reserva">Libre</span></td>`;
    })
    .join('');
}

function renderReservationCell(item, span) {
  const statusClass = reservationStatusClass(item.estado);
  const tooltip = escapeHtml(buildReservationTooltip(item));
  const editLabel = isSoporte(currentProfile) ? 'Ver / notas' : 'Editar';
  const client = escapeHtml(item.cliente || 'Reserva');
  // El ancho de una celda de un solo día nunca alcanza para una ficha completa.
  // La barra solo indica ocupación; el detalle completo se abre al seleccionarla.
  return `
    <td colspan="${span}" class="planning-reservation-cell status-${statusClass}" data-booking-span="${span}">
      <div class="planning-reservation-bar planning-reservation-compact status-${statusClass}">
        <button type="button" class="planning-booking-open" data-reservation-detail="${escapeHtml(item.id)}"
          title="${tooltip}" aria-label="Ver reserva de ${client}, ${escapeHtml(item.estado || 'pendiente')}, del ${escapeHtml(formatDate(item.fecha_inicio))} al ${escapeHtml(formatDate(item.fecha_fin))}">
          <span class="planning-booking-dot" aria-hidden="true"></span>
          <span class="planning-booking-label">${client}</span>
          ${span > 1 ? `<span class="planning-booking-state">${escapeHtml(item.estado || 'pendiente')}</span>` : ''}
        </button>
        ${canCreateReservations(currentProfile) && item.estado !== 'cancelada' ? `
          <button type="button" class="planning-booking-quick-cancel btnDeleteReservation" data-id="${escapeHtml(item.id)}"
            data-cliente="${client}" title="Cancelar reserva" aria-label="Cancelar reserva de ${client}">×</button>
        ` : ''}
      </div>
    </td>
  `;
}

function renderUnitScheduleRow(row, visibleDates, range) {
  const visibleStart = range.startISO;
  const totalDays = visibleDates.length;
  const rowReservations = row.reservations
    .filter((item) => reservationTouchesRange(item, range))
    .sort((a, b) => `${a.fecha_inicio || ''}`.localeCompare(`${b.fecha_inicio || ''}`));

  let cursor = 0;
  let cells = '';

  rowReservations.forEach((item) => {
    const startISO = item.fecha_inicio > visibleStart ? item.fecha_inicio : visibleStart;
    const endISO = item.fecha_fin < range.endISO ? item.fecha_fin : range.endISO;
    let startIndex = visibleDates.findIndex((date) => dateToISO(date) === startISO);

    if (startIndex < 0) startIndex = 0;

    let endIndex = visibleDates.findIndex((date) => dateToISO(date) === endISO);
    if (endIndex < 0) endIndex = totalDays;

    if (startIndex > cursor) {
      cells += buildEmptyCells(visibleDates.slice(cursor, startIndex));
    }

    const span = Math.max(endIndex - Math.max(startIndex, cursor), 1);
    cells += renderReservationCell(item, span);
    cursor = Math.max(cursor, startIndex + span);
  });

  if (cursor < totalDays) {
    cells += buildEmptyCells(visibleDates.slice(cursor));
  }

  return `
    <tr class="planning-unit-row ${row.isManual ? 'is-manual-row' : ''}">
      <th scope="row" class="planning-sticky planning-room-cell">
        <div class="planning-room-main">${escapeHtml(row.label)}</div>
        <div class="planning-room-sub">${escapeHtml(row.subtitle)}</div>
      </th>
      ${cells}
    </tr>
  `;
}


function selectedPlannerGroup() {
  if (!plannerGroups.length) { activePlannerPropertyId = null; return null; }
  if (!plannerGroups.some(group => group.property.id === activePlannerPropertyId)) {
    activePlannerPropertyId = plannerGroups[0].property.id;
  }
  return plannerGroups.find(group => group.property.id === activePlannerPropertyId) || plannerGroups[0];
}

function renderPlannerPropertyNavigation() {
  const host = qs('#plannerPropertyNavigation');
  if (!host) return;
  const group = selectedPlannerGroup();
  if (!group) { host.hidden = true; host.innerHTML = ''; return; }
  host.hidden = false;
  const currentIndex = plannerGroups.findIndex(item => item.property.id === group.property.id);
  host.innerHTML = `
    <div class="planner-screen-top">
      <div class="planner-screen-heading">
        <span class="planner-screen-overline">Alojamiento ${currentIndex + 1} de ${plannerGroups.length}</span>
        <strong>${escapeHtml(group.property.nombre || 'Alojamiento')}</strong>
        <span>${group.rows.length} ${group.rows.length === 1 ? 'habitación' : 'habitaciones'} · ${group.visibleReservations} reservas visibles</span>
      </div>
      <div class="planner-screen-pager" aria-label="Cambiar de alojamiento">
        <button type="button" class="planner-screen-arrow" data-planner-step="-1" aria-label="Alojamiento anterior" ${currentIndex === 0 ? 'disabled' : ''}>‹</button>
        <span class="planner-screen-counter" aria-live="polite">${currentIndex + 1} / ${plannerGroups.length}</span>
        <button type="button" class="planner-screen-arrow" data-planner-step="1" aria-label="Siguiente alojamiento" ${currentIndex === plannerGroups.length - 1 ? 'disabled' : ''}>›</button>
      </div>
    </div>
    <div class="planner-screen-tabs" role="group" aria-label="Elegir alojamiento">
      ${plannerGroups.map(item => `
        <button type="button" class="planner-screen-tab ${item.property.id === group.property.id ? 'is-active' : ''}"
          data-planner-property="${escapeHtml(item.property.id)}"
          aria-pressed="${item.property.id === group.property.id}">${escapeHtml(item.property.nombre || 'Alojamiento')}</button>
      `).join('')}
    </div>
  `;
}

function renderMobilePlanningBoard() {
  const container = qs('#planningBoard');
  if (!container) return;

  const range = getVisibleRange();
  renderPlannerPropertyNavigation();

  if (!plannerGroups.length) {
    renderEmptyState(container, 'No hay coincidencias', 'Probá con otra búsqueda o limpiá los filtros.');
    return;
  }

  const monthLabel = qs('#calendarMonthLabel');
  const prevButton = qs('#calendarPrev');
  const nextButton = qs('#calendarNext');
  const visibleDates = range.visibleDates;

  if (calendarView === 'day') {
    const label = new Intl.DateTimeFormat('es-AR', { weekday: 'short', day: 'numeric', month: 'short' }).format(visibleDates[0]);
    if (monthLabel) monthLabel.textContent = label;
    if (prevButton) { prevButton.textContent = '‹'; prevButton.setAttribute('aria-label','Día anterior'); }
    if (nextButton) { nextButton.textContent = '›'; nextButton.setAttribute('aria-label','Día siguiente'); }
  } else if (calendarView === 'week') {
    const firstDay = visibleDates[0];
    const lastDay = visibleDates[visibleDates.length - 1];
    const firstLabel = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short' }).format(firstDay);
    const lastLabel = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short' }).format(lastDay);
    if (monthLabel) monthLabel.textContent = `${firstLabel} → ${lastLabel}`;
    if (prevButton) { prevButton.textContent = '‹'; prevButton.setAttribute('aria-label','Semana anterior'); }
    if (nextButton) { nextButton.textContent = '›'; nextButton.setAttribute('aria-label','Semana siguiente'); }
  } else {
    if (monthLabel) {
      monthLabel.textContent = new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric' }).format(currentMonth);
    }
    if (prevButton) { prevButton.textContent = '‹'; prevButton.setAttribute('aria-label','Mes anterior'); }
    if (nextButton) { nextButton.textContent = '›'; nextButton.setAttribute('aria-label','Mes siguiente'); }
  }

  updateViewButtons();

  container.innerHTML = `
    <div class="mobile-planner-stack">
      ${[selectedPlannerGroup()].filter(Boolean).map((group) => {
        const rowsToRender = group.rows;
        return `
          <article class="mobile-property-card">
            <div class="mobile-property-head">
              <div>
                <h4>${escapeHtml(group.property.nombre)}</h4>
                <div class="mobile-property-type">${escapeHtml(group.property.tipo || 'alojamiento')}</div>
              </div>
              <div class="mobile-property-badges">
                <span>${group.rows.length} unidades</span>
                <span>${group.visibleReservations} reservas</span>
              </div>
            </div>

            <div class="mobile-units-list">
              ${rowsToRender.map((row) => {
                const visibleReservations = row.reservations
                  .filter((item) => reservationTouchesRange(item, range))
                  .sort((a, b) => `${a.fecha_inicio || ''}`.localeCompare(`${b.fecha_inicio || ''}`));

                return `
                  <section class="mobile-unit-card ${row.isManual ? 'is-manual' : ''}">
                    <div class="mobile-unit-head">
                      <div class="mobile-unit-title">${escapeHtml(row.label)}</div>
                      <div class="mobile-unit-subtitle">${escapeHtml(row.subtitle)}</div>
                    </div>

                    ${visibleReservations.length ? `
                      <div class="mobile-reservations-list">
                        ${visibleReservations.map((item) => {
                          const statusClass = reservationStatusClass(item.estado);
                          return `
                            <article class="mobile-reservation-card status-${statusClass}">
                              <button type="button" class="mobile-reservation-top mobile-reservation-open" data-reservation-detail="${escapeHtml(item.id)}"
                                aria-label="Ver detalle de la reserva de ${escapeHtml(item.cliente || 'Reserva')}">
                                <strong>${escapeHtml(item.cliente || 'Reserva')}</strong>
                                <span class="mobile-reservation-status">${escapeHtml(item.estado || 'pendiente')}</span>
                                <span class="mobile-reservation-detail-icon" aria-hidden="true">›</span>
                              </button>
                              <div class="mobile-reservation-meta">
                                <span><strong>Unidad:</strong> ${escapeHtml(item.unidad || item.unidad_nombre || 'Unidad')}</span>
                                <span><strong>Huésp.:</strong> ${item.huespedes || 0}</span>
                                <span><strong>Ingreso:</strong> ${formatDate(item.fecha_inicio)}</span>
                                <span><strong>Salida:</strong> ${formatDate(item.fecha_fin)}</span>
                              </div>
                              <div class="mobile-reservation-actions">
                                <a class="planning-action-btn" href="nueva_reserva.html?id=${encodeURIComponent(item.id)}">${isSoporte(currentProfile) ? 'Ver / notas' : 'Editar'}</a>
                                ${canCreateReservations(currentProfile) && item.estado !== 'cancelada' ? `<button type="button" class="planning-action-btn danger btnDeleteReservation" data-id="${escapeHtml(item.id)}" data-cliente="${escapeHtml(item.cliente || '')}" aria-label="Cancelar reserva">Cancelar</button>` : ''}
                              </div>
                            </article>
                          `;
                        }).join('')}
                      </div>
                    ` : `
                      <div class="mobile-unit-empty"><span class="mobile-available-dot" aria-hidden="true"></span> Disponible en este período</div>
                    `}
                  </section>
                `;
              }).join('')}
            </div>
          </article>
        `;
      }).join('')}
    </div>
  `;
}

function renderPlanningBoard() {
  const container = qs('#planningBoard');
  if (!container) return;
  renderPlannerPropertyNavigation();

  if (isSmallMobile()) {
    renderMobilePlanningBoard();
    return;
  }

  const range = getVisibleRange();
  const visibleDates = range.visibleDates;

  if (!plannerGroups.length) {
    renderEmptyState(container, 'No hay coincidencias', 'Probá con otra búsqueda o limpiá los filtros.');
    return;
  }

  const monthLabel = qs('#calendarMonthLabel');
  const prevButton = qs('#calendarPrev');
  const nextButton = qs('#calendarNext');

  if (calendarView === 'day') {
    const label = new Intl.DateTimeFormat('es-AR',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(visibleDates[0]);
    if (monthLabel) monthLabel.textContent = label;
    if (prevButton) { prevButton.textContent = '‹'; prevButton.setAttribute('aria-label','Día anterior'); }
    if (nextButton) { nextButton.textContent = '›'; nextButton.setAttribute('aria-label','Día siguiente'); }
  } else if (calendarView === 'week') {
    const firstDay = visibleDates[0];
    const lastDay = visibleDates[visibleDates.length - 1];
    const firstLabel = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short' }).format(firstDay);
    const lastLabel = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short', year: 'numeric' }).format(lastDay);
    if (monthLabel) monthLabel.textContent = `${firstLabel} → ${lastLabel}`;
    if (prevButton) { prevButton.textContent = '‹'; prevButton.setAttribute('aria-label','Semana anterior'); }
    if (nextButton) { nextButton.textContent = '›'; nextButton.setAttribute('aria-label','Semana siguiente'); }
  } else {
    if (monthLabel) {
      monthLabel.textContent = new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric' }).format(currentMonth);
    }
    if (prevButton) { prevButton.textContent = '‹'; prevButton.setAttribute('aria-label','Mes anterior'); }
    if (nextButton) { nextButton.textContent = '›'; nextButton.setAttribute('aria-label','Mes siguiente'); }
  }

  updateViewButtons();
  const calendarHint = qs('#plannerCalendarHint');
  if (calendarHint) {
    const selectedGroup = selectedPlannerGroup();
    const count = selectedGroup?.rows.reduce((total, row) => total + row.reservations.filter(item => reservationTouchesRange(item, range)).length, 0) || 0;
    calendarHint.hidden = count !== 0;
    if (!count) calendarHint.textContent = 'Sin reservas registradas en estas fechas. Los casilleros vacíos indican disponibilidad; podés cambiar de semana o mes.';
  }

  const monthSegments = buildMonthSegments(visibleDates);
  const monthHeaders = monthSegments
    .map((segment) => {
      const label = new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric' }).format(new Date(segment.year, segment.month, 1));
      return `<th colspan="${segment.days.length}" class="planning-month-header">${escapeHtml(label)}</th>`;
    })
    .join('');

  const dayHeaders = visibleDates
    .map((date) => {
      const dayISO = dateToISO(date);
      const isWeekend = [0, 6].includes(date.getDay());
      const isToday = dayISO === new Date().toISOString().slice(0, 10);
      return `
        <th class="planning-day-header ${isWeekend ? 'is-weekend' : ''} ${isToday ? 'is-today' : ''}">
          <span class="planning-day-number">${date.getDate()}</span>
          <small>${new Intl.DateTimeFormat('es-AR', { weekday: 'short' }).format(date).replace('.', '').toUpperCase()}</small>
        </th>
      `;
    })
    .join('');



  // La vista Mes muestra el nombre del mes; Semana y Día utilizan una única
  // fila de fechas para ganar espacio vertical y evitar encabezados vacíos.
  const tableHeader = calendarView === 'month'
    ? `<tr><th rowspan="2" class="planning-sticky planning-corner-header">Habitaciones / unidades</th>${monthHeaders}</tr><tr>${dayHeaders}</tr>`
    : `<tr><th class="planning-sticky planning-corner-header">Habitaciones / unidades</th>${dayHeaders}</tr>`;

  // Cada propiedad conserva su propio calendario: no intercalar filas de
  // alojamientos distintos dentro de una sola tabla gigante.
  container.innerHTML = `
    <div class="planning-property-collection">
      ${[selectedPlannerGroup()].filter(Boolean).map((group) => {
        const visibleCount = group.rows.reduce(
          (sum, row) => sum + row.reservations.filter((item) => reservationTouchesRange(item, range)).length, 0
        );
        const totalUnits = group.rows.length;
        const disabled = group.property.activo === false;
        const propertyLabel = escapeHtml(group.property.nombre || 'Alojamiento');
        return `
          <section class="planning-property-section" aria-label="Disponibilidad de ${propertyLabel}">
            <div class="planning-property-card-heading">
              <div class="planning-property-card-title">
                <span class="planning-property-card-mark" aria-hidden="true">⌂</span>
                <div class="planning-property-card-names">
                  <h4>${propertyLabel}</h4>
                  <p>${escapeHtml(group.property.tipo || 'Alojamiento')} · ${totalUnits} ${totalUnits === 1 ? 'unidad' : 'unidades'}</p>
                </div>
              </div>
              <div class="planning-property-card-meta">
                <span class="planning-property-count">${visibleCount} ${visibleCount === 1 ? 'reserva' : 'reservas'} en el período</span>
                <span class="planning-property-state ${disabled ? 'is-inactive' : 'is-active'}">${disabled ? 'Inactiva' : 'Activa'}</span>
              </div>
            </div>
            ${group.rows.length ? `
              <div class="planning-property-grid-scroll" tabindex="0" aria-label="Desplazar calendario de ${propertyLabel}">
                <table class="planning-board-table is-${calendarView}-view" aria-label="Calendario de ${propertyLabel}">
                  <colgroup>
                    <col class="planning-room-column">
                    ${visibleDates.map(() => '<col class="planning-date-column">').join('')}
                  </colgroup>
                  <thead>${tableHeader}</thead>
                  <tbody>${group.rows.map((row) => renderUnitScheduleRow(row, visibleDates, range)).join('')}</tbody>
                </table>
              </div>
            ` : '<p class="planning-property-no-units">Este alojamiento no tiene habitaciones cargadas.</p>'}
          </section>
        `;
      }).join('')}
    </div>
  `;
}

function renderSuperadminSummary() {
  const stateBox = qs('#superadminStateSummary');
  const recentBox = qs('#superadminRecentReservations');
  if (!stateBox || !recentBox) return;

  if (!reservations.length) {
    stateBox.textContent = 'Todavía no hay reservas.';
    recentBox.textContent = 'Las reservas que cargues aparecerán acá.';
    return;
  }

  const orderedStates = [
    'confirmada',
    'pendiente',
    'pendiente de pago',
    'bloqueada',
    'mantenimiento',
    'cancelada'
  ];

  const counts = orderedStates.map((status) => ({
    status,
    total: reservations.filter((item) => item.estado === status).length
  }));

  stateBox.innerHTML = counts.filter(item => item.total > 0)
    .map((item) => `
      <div class="stat-item">
        <span>${escapeHtml(item.status)}</span>
        <strong>${item.total}</strong>
      </div>
    `)
    .join('');

  const recent = [...reservations]
    .sort((a, b) => `${b.fecha_inicio || ''}`.localeCompare(`${a.fecha_inicio || ''}`))
    .slice(0, 8);

  recentBox.innerHTML = recent.length
    ? recent.map((item) => `
        <div class="stat-item">
          <span>${escapeHtml(item.cliente || 'Reserva')} · ${escapeHtml(item.propiedad_nombre || '—')}</span>
          <strong>${escapeHtml(item.estado || 'pendiente')} · ${formatDate(item.fecha_inicio)}</strong>
        </div>
      `).join('')
    : '<div class="muted">No hay reservas para resumir.</div>';
}

function bindPlannerPropertyNavigation() {
  const nav = qs('#plannerPropertyNavigation');
  if (!nav) return;
  nav.addEventListener('click', event => {
    const stepButton = event.target.closest('[data-planner-step]');
    const propertyButton = event.target.closest('[data-planner-property]');
    if (!stepButton && !propertyButton) return;
    if (stepButton) {
      const currentIndex = plannerGroups.findIndex(group => group.property.id === activePlannerPropertyId);
      const nextIndex = Math.max(0, Math.min(plannerGroups.length - 1, currentIndex + Number(stepButton.dataset.plannerStep)));
      activePlannerPropertyId = plannerGroups[nextIndex]?.property.id || activePlannerPropertyId;
    } else {
      activePlannerPropertyId = propertyButton.dataset.plannerProperty;
    }
    renderPlanningBoard();
  });
}

function applyFilters() {
  const text = qs('#filtroTexto')?.value || '';
  const status = qs('#filtroEstado')?.value || '';
  const propertyId = getSelectedPropertyId();

  filteredReservations = reservations.filter((reservation) => {
    if (propertyId && reservation.propiedad_id !== propertyId) return false;
    return reservationMatchesFilters(reservation, text, status);
  });

  buildPlannerGroups();

  if (isSuperadmin(currentProfile)) {
    renderSuperadminSummary();
  }

  renderPlannerResume();
  renderPlanningBoard();
}

let plannerLoadVersion = 0;

async function loadData(version) {
  const globalConsultation = canReadGlobally(currentProfile);
  const inventory = async () => {
    const items = await listScopedProperties(currentProfile, { includeInactive: globalConsultation });
    const entries = await Promise.all(items.map(async property => [
      property.id, await listUnitsByProperty(property.id, { includeInactive: globalConsultation })
    ]));
    return { items, entries };
  };
  const [allReservations, { items, entries: unitsEntries }] = await Promise.all([
    listScopedReservations(currentProfile), inventory()
  ]);
  if (version !== plannerLoadVersion) return;
  properties = items;
  unitsCache.clear();
  unitsEntries.forEach(([propertyId, units]) => unitsCache.set(propertyId, units));

  reservations = globalConsultation ? allReservations : allReservations.filter(reservationBelongsToActiveInventory);

  dashboardDataReady = true;
  updatePropertyFilterOptions();
  calculateKPIs();
  renderOverviewDetails();
  applyFilters();
  configureDashboardMode();
}

async function refreshPlanner(errorMessage = 'No pudimos cargar el planning.') {
  const version = ++plannerLoadVersion;
  const feedback = qs('#plannerLoadFeedback');
  const retry = qs('#plannerRetry');
  if (retry) retry.hidden = true;
  if (feedback) feedback.textContent = 'Cargando planning…';
  try {
    await loadData(version);
    if (version !== plannerLoadVersion) return;
    if (feedback) feedback.textContent = '';
  } catch (error) {
    if (version !== plannerLoadVersion) return;
    console.error('[MiAlojamiento] Error al cargar el planning:', error);
    if (feedback) feedback.textContent = errorMessage;
    if (retry) {
      retry.onclick = () => refreshPlanner(errorMessage);
      retry.hidden = false;
    }
  }
}

async function handleDeleteReservation(reservationId, clientName = '') {
  if (!reservationId || !canCreateReservations(currentProfile)) return;

  if (!window.confirm(`Se cancelará la reserva de ${clientName || 'este cliente'}, conservando su historial. ¿Continuar?`)) {
    return;
  }

  try {
    await deleteReservationWithLocks(reservationId);
  } catch (error) {
    showToast(error.message || 'No se pudo cancelar la reserva.', 'error', 'Error');
    return;
  }
  showToast('La reserva fue cancelada. Se conserva su historial.', 'success', 'Reserva cancelada');
  await refreshPlanner('La reserva se canceló, pero el planning no se pudo actualizar.');
}

function syncFilterControls() {
  const active = activeFiltersExist();
  const badge = qs('#plannerFiltersBadge');
  const reset = qs('#plannerFiltersReset');
  if (badge) badge.hidden = !active;
  if (reset) reset.hidden = !active;
}
function setupPlannerFilterControls() {
  const toggle = qs('#plannerFiltersToggle');
  const filters = qs('#plannerFilters');
  if (!toggle || !filters) return;
  toggle.addEventListener('click', () => {
    filters.hidden = !filters.hidden;
    filters.classList.toggle('is-collapsed', filters.hidden);
    toggle.setAttribute('aria-expanded', String(!filters.hidden));
  });
  qs('#plannerFiltersReset')?.addEventListener('click', () => {
    if (qs('#filtroTexto')) qs('#filtroTexto').value = '';
    if (qs('#filtroEstado')) qs('#filtroEstado').value = '';
    if (qs('#filtroPropiedad')) qs('#filtroPropiedad').value = '';
    applyFilters();
    syncFilterControls();
  });
}
function closePlannerReservationDetail() {
  const modal = qs('#plannerReservationDetail');
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  modal.innerHTML = '';
  document.body.classList.remove('planner-reservation-detail-open');
  const triggerId = modal.dataset.returnTo;
  if (triggerId) {
    [...document.querySelectorAll('[data-reservation-detail]')]
      .find(button => button.dataset.reservationDetail === triggerId)?.focus();
  }
  delete modal.dataset.returnTo;
}

function openPlannerReservationDetail(reservationId) {
  const item = reservations.find(reservation => reservation.id === reservationId);
  const modal = qs('#plannerReservationDetail');
  if (!item || !modal) return;
  const status = escapeHtml(item.estado || 'pendiente');
  const client = escapeHtml(item.cliente || 'Reserva');
  const canCancel = canCreateReservations(currentProfile) && item.estado !== 'cancelada';
  modal.dataset.returnTo = reservationId;
  modal.innerHTML = `
    <div class="planner-reservation-detail-backdrop" data-close-reservation-detail></div>
    <section class="planner-reservation-detail-card" role="dialog" aria-modal="true"
      aria-labelledby="plannerReservationDetailTitle">
      <div class="planner-reservation-detail-heading">
        <div>
          <span class="planner-reservation-detail-eyebrow">Detalle de reserva</span>
          <h3 id="plannerReservationDetailTitle">${client}</h3>
        </div>
        <button type="button" class="planner-reservation-detail-close" data-close-reservation-detail aria-label="Cerrar detalle">×</button>
      </div>
      <span class="planner-reservation-detail-status status-${reservationStatusClass(item.estado)}">${status}</span>
      <dl class="planner-reservation-detail-grid">
        <div><dt>Alojamiento</dt><dd>${escapeHtml(item.propiedad_nombre || properties.find(property => property.id === item.propiedad_id)?.nombre || '—')}</dd></div>
        <div><dt>Habitación</dt><dd>${escapeHtml(item.unidad_nombre || item.unidad || '—')}</dd></div>
        <div><dt>Check-in</dt><dd>${escapeHtml(formatDate(item.fecha_inicio))}</dd></div>
        <div><dt>Check-out</dt><dd>${escapeHtml(formatDate(item.fecha_fin))}</dd></div>
        <div><dt>Huéspedes</dt><dd>${Number(item.huespedes || 0)}</dd></div>
        <div><dt>Estado</dt><dd>${status}</dd></div>
      </dl>
      <div class="planner-reservation-detail-actions">
        <button type="button" class="btn-ghost" data-close-reservation-detail>Cerrar</button>
        <a class="btn" href="nueva_reserva.html?id=${encodeURIComponent(item.id)}">${isSoporte(currentProfile) ? 'Ver / notas' : 'Ver / editar'}</a>
        ${canCancel ? `<button type="button" class="btn-ghost planning-detail-cancel" data-cancel-detail-reservation="${escapeHtml(item.id)}" data-cliente="${client}">Cancelar reserva</button>` : ''}
      </div>
    </section>
  `;
  modal.hidden = false;
  document.body.classList.add('planner-reservation-detail-open');
  modal.querySelector('.planner-reservation-detail-close')?.focus();
}

function bindPlannerReservationDetails() {
  const modal = qs('#plannerReservationDetail');
  const board = qs('#planningBoard');
  board?.addEventListener('click', event => {
    const openButton = event.target.closest('[data-reservation-detail]');
    if (openButton) openPlannerReservationDetail(openButton.dataset.reservationDetail);
  });
  board?.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const openButton = event.target.closest('[data-reservation-detail]');
    if (!openButton) return;
    event.preventDefault();
    openPlannerReservationDetail(openButton.dataset.reservationDetail);
  });
  modal?.addEventListener('click', async event => {
    if (event.target.closest('[data-close-reservation-detail]')) {
      closePlannerReservationDetail();
      return;
    }
    const cancel = event.target.closest('[data-cancel-detail-reservation]');
    if (cancel) {
      closePlannerReservationDetail();
      await handleDeleteReservation(cancel.dataset.cancelDetailReservation, cancel.dataset.cliente);
    }
  });
  document.addEventListener('keydown', event => {
    if (!modal || modal.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closePlannerReservationDetail();
      return;
    }
    if (event.key === 'Tab') {
      const dialog = modal.querySelector('[role="dialog"]');
      const controls = [...(dialog?.querySelectorAll('button:not([disabled]),a[href],input:not([disabled])') || [])]
        .filter(control => !control.hidden && control.getClientRects?.().length !== 0);
      if (!controls.length) return;
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();first.focus();
      }
    }
  });
}

function bindFilters() {
  setupPlannerFilterControls();
  let searchTimer;
  qs('#filtroTexto')?.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => { applyFilters(); syncFilterControls(); }, 150);
  });
  qs('#filtroEstado')?.addEventListener('change', () => { applyFilters(); syncFilterControls(); });
  qs('#filtroPropiedad')?.addEventListener('change', () => { applyFilters(); syncFilterControls(); });
  qs('#calendarToday')?.addEventListener('click', () => {
    currentMonth = new Date();
    applyFilters();
  });

  qs('#calendarPrev')?.addEventListener('click', () => {
    currentMonth = calendarView === 'day'
      ? new Date(currentMonth.getFullYear(), currentMonth.getMonth(), currentMonth.getDate() - 1)
      : calendarView === 'week'
      ? new Date(currentMonth.getFullYear(), currentMonth.getMonth(), currentMonth.getDate() - 7)
      : new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1);
    applyFilters();
  });

  qs('#calendarNext')?.addEventListener('click', () => {
    currentMonth = calendarView === 'day'
      ? new Date(currentMonth.getFullYear(), currentMonth.getMonth(), currentMonth.getDate() + 1)
      : calendarView === 'week'
      ? new Date(currentMonth.getFullYear(), currentMonth.getMonth(), currentMonth.getDate() + 7)
      : new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1);
    applyFilters();
  });

  qs('#viewMonthBtn')?.addEventListener('click', () => {
    plannerViewTouchedByUser = true;
    calendarView = 'month';
    currentMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1);
    applyFilters();
  });

  qs('#viewWeekBtn')?.addEventListener('click', () => {
    plannerViewTouchedByUser = true;
    calendarView = 'week';
    applyFilters();
  });
  qs('#viewDayBtn')?.addEventListener('click', () => {
    plannerViewTouchedByUser = true;
    calendarView = 'day';
    applyFilters();
  });

  qs('#planningBoard')?.addEventListener('click', async (event) => {
    const deleteButton = event.target.closest('.btnDeleteReservation');
    if (!deleteButton) return;
    event.preventDefault();
    event.stopPropagation();
    await handleDeleteReservation(deleteButton.dataset.id, deleteButton.dataset.cliente);
  });
}

async function init() {
  primeSidebarFromCache('dashboard');
  currentProfile = await requireAuth({ pageKey: 'dashboard' });
  if (!currentProfile) return;

  renderTopbar({
    title: 'Panel de reservas',
    subtitle: '',
    actionsHtml: `
      <a id="quickNuevaReserva" hidden class="btn btn-compact topbar-dashboard-cta" href="nueva_reserva.html">Nueva reserva</a>
    `
  });

  configureDashboardMode();
  window.addEventListener('hashchange', configureDashboardMode);
  bindCommonActions();
  bindFilters();
  bindPlannerReservationDetails();
  bindPlannerPropertyNavigation();
  applyResponsiveDefaultView();

  let wasCompactPlanner = isSmallMobile();
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      const isCompactPlannerNow = isSmallMobile();
      const crossedCompactBreakpoint = wasCompactPlanner !== isCompactPlannerNow;
      const previousView = calendarView;

      applyResponsiveDefaultView();
      wasCompactPlanner = isCompactPlannerNow;

      if (crossedCompactBreakpoint || previousView !== calendarView) {
        applyFilters();
      }
    }, 120);
  });

  await refreshPlanner();
}

init();
