import {
  requireAuth,
  confirmAppAction,
  canManageProperties,
  canAccessProperty,
  canAccessReservation,
  isAdmin,
  isRecepcion,
  canCreateReservations,
  canReadGlobally,
  isSoporte,
  isSuperadmin,
  listScopedProperties,
  listScopedReservations,
  listOwnerReservationsForRange,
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
import { mountOwnerHome } from './owner-home.js';
import { logoutUser } from './auth.js';
import { bindReservationPreview } from './reservation-preview.js';

let currentProfile = null;
let dashboardDataReady = false;
let dashboardView = 'inicio';
let properties = [];
let reservations = [];
let filteredReservations = [];
let plannerGroups = [];
let currentMonth = new Date();
let calendarView = 'month';
let plannerScope = 'property';
let reservationDetailTrigger = null;
let reservationDetailInert = [];
let dismissReservationPreview = () => {};
const unitsCache = new Map();
let plannerViewTouchedByUser = false;
let activePlannerPropertyId = null;
const compactPlannerMedia = window.matchMedia('(max-width: 839px)');
const compactPropertyMonthMedia = window.matchMedia('(min-width: 840px) and (max-width: 1439px)');

function isSmallMobile() {
  return compactPlannerMedia.matches;
}

function canUsePlannerOverview() {
  return canReadGlobally(currentProfile) ||
    (isAdmin(currentProfile) && properties.filter(item => item.activo).length > 1);
}

function showsGlobalPlanner() {
  return canUsePlannerOverview() && plannerScope === 'all';
}

function plannerOverviewTitle() {
  return isAdmin(currentProfile) ? 'Calendario de mis alojamientos'
    : isSoporte(currentProfile) ? 'Consulta general de reservas'
    : 'Calendario general de reservas';
}

function applyResponsiveDefaultView() {
  if (plannerViewTouchedByUser) return;
  if (showsGlobalPlanner()) { calendarView = 'month'; return; }
  if (isRecepcion(currentProfile)) { calendarView = 'day'; return; }
  calendarView = isSmallMobile() ? 'day' : 'month';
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

function updateViewButtons() {
  qs('#viewMonthBtn')?.classList.toggle('is-active', calendarView === 'month');
  qs('#viewWeekBtn')?.classList.toggle('is-active', calendarView === 'week');
  qs('#viewDayBtn')?.classList.toggle('is-active', calendarView === 'day');
  for (const [id, view] of [['#viewDayBtn','day'],['#viewWeekBtn','week'],['#viewMonthBtn','month']]) {
    qs(id)?.setAttribute('aria-pressed', String(calendarView === view));
  }
}

function reservationStatusClass(status = '') {
  return normalizeText(status || 'pendiente') || 'pendiente';
}

function reservationStatusBadge(status = '') {
  const labels = {
    confirmada: ['confirmada','Confirmada'],
    pendiente: ['pendiente','Pendiente'],
    'pendiente de pago': ['pendiente','Pendiente de pago'],
    bloqueada: ['bloqueada','Bloqueada'],
    mantenimiento: ['bloqueada','Mantenimiento'],
    cancelada: ['cancelada','Cancelada']
  };
  const [tone, label] = Object.hasOwn(labels, status) ? labels[status] : ['', status || 'Sin estado'];
  return `<span class="planner-legend-item ${tone}">${escapeHtml(label)}</span>`;
}

function bindCommonActions() {
  qs('#btnLogoutSidebar')?.addEventListener('click', logoutUser);
}

function configureDashboardMode() {
  dismissReservationPreview();
  const hash = window.location.hash;
  const canSeeActivity = isSuperadmin(currentProfile);
  const owner = isAdmin(currentProfile);
  const canBook = canCreateReservations(currentProfile);
  const homeCalendar = hash === '#planningBoard' || hash === '#calendario';
  const managing = canBook && (hash === '#reservas' || hash === '#reservas-calendario' || (owner && homeCalendar));
  const calendar = homeCalendar || managing;
  dashboardView = calendar ? 'calendario' : hash === '#actividad' && canSeeActivity ? 'actividad' : 'inicio';
  const views = qs('#dashboardViews');
  views.hidden = owner || managing;
  qs('#bookingViews').hidden = !managing;
  for (const tab of qs('#bookingViews').querySelectorAll('a')) {
    if ((tab.hash === '#reservas') === isBookingList()) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  const create = qs('#quickNuevaReserva');
  if(isBookingList())for(const link of document.querySelectorAll('#quickNuevaReserva,#quickNuevaReservaFab'))link.href='nueva_reserva.html';
  if (create) create.textContent = managing ? '+ Nueva reserva' : 'Nueva reserva';
  for (const link of views.querySelectorAll('[data-dashboard-view]')) {
    link.hidden = link.dataset.dashboardView === 'actividad' && !canSeeActivity;
    if (!canBook && link.dataset.dashboardView === 'calendario') link.textContent = 'Calendario';
    if (owner && link.dataset.dashboardView === 'inicio') link.textContent = 'Inicio';
    if (owner && link.dataset.dashboardView === 'calendario') {
      link.textContent = 'Reservas';
      link.href = '#reservas';
    }
    if (link.dataset.dashboardView === dashboardView) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  const title = qs('#topbar .title-block h2');
  if (title) title.textContent = calendar ? (managing ? 'Reservas' : 'Calendario') : dashboardView === 'actividad' ? 'Actividad' : 'Inicio';
  const activityShortcut = qs('#mobileDashboardActivity');
  if (dashboardView === 'actividad') activityShortcut?.setAttribute('aria-current', 'page');
  else activityShortcut?.removeAttribute('aria-current');
  if (canCreateReservations(currentProfile)) {
    const sidebarKey = managing ? 'reservas' : 'dashboard';
    for (const link of document.querySelectorAll('#sidebar :is([data-nav-key="dashboard"], [data-nav-key="reservas"])')) {
      const active = link.dataset.navKey === sidebarKey;
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  }
  qs('#dashboardOverview').hidden = dashboardView !== 'inicio';
  qs('#regularDashboardSection').hidden = dashboardView !== 'calendario';
  qs('#superadminSummarySection').hidden = dashboardView !== 'actividad' || !dashboardDataReady;
  updateDashboardContent();
}

function updateDashboardContent() {
  const hasActiveUnits = properties.some(property => property.activo &&
    unitsCache.get(property.id)?.some(unit => unit.activa));
  const owner = isAdmin(currentProfile);
  const hasCalendarData = reservations.length > 0 || hasActiveUnits || (owner && properties.length > 0);
  const showEmpty = dashboardDataReady && (dashboardView === 'inicio' && !hasActiveUnits ||
    dashboardView === 'calendario' && !isBookingList() && !hasCalendarData);
  qs('#dashboardOverviewContent').hidden = !dashboardDataReady || (!owner && !hasActiveUnits);
  if (owner) qs('#ownerOperations').hidden = !dashboardDataReady;
  else qs('#dashboardOverviewDetails').hidden = !dashboardDataReady || (!properties.some(property => property.activo) && !reservations.length);
  qs('#dashboardCalendarContent').hidden = isBookingList() || !dashboardDataReady || !hasCalendarData;
  qs('#bookingList').hidden = !isBookingList() || !dashboardDataReady;
  if (isBookingList() && dashboardDataReady) renderBookingList();
  if (!owner || dashboardView !== 'inicio') qs('#dashboardEmpty').hidden = !showEmpty;
  if (showEmpty && owner && dashboardView === 'calendario') {
    qs('#dashboardOverview').before(qs('#dashboardEmpty'));
    qs('#dashboardEmptyTitle').textContent = 'Todavía no hay alojamientos activos';
    qs('#dashboardEmptyText').textContent = 'Creá un alojamiento y agregale sus habitaciones para empezar a tomar reservas.';
    qs('#dashboardEmptyAction').hidden = false;
    qs('#dashboardEmptyAction').textContent = 'Cargar mi alojamiento';
    qs('#dashboardEmptyAction').href = 'propiedades.html?nuevo=1';
    qs('#ownerManual').hidden = true;
  } else if (showEmpty && !owner) {
    const hasProperty = properties.some(property => property.activo);
    qs('#dashboardEmptyTitle').textContent = hasProperty ? 'Todavía no hay habitaciones activas' : 'Todavía no hay alojamientos activos';
    qs('#dashboardEmptyText').textContent = canManageProperties(currentProfile)
      ? (hasProperty ? 'Agregá una habitación al alojamiento para empezar a tomar reservas.' :
          'Creá un alojamiento y agregale sus habitaciones para empezar a tomar reservas.')
      : 'Cuando haya alojamientos y habitaciones disponibles para tu cuenta, aparecerán acá.';
    const action = qs('#dashboardEmptyAction');
    action.hidden = !canManageProperties(currentProfile);
  }
  renderQuickActions();
}

function renderQuickActions() {
  const btnReservation = qs('#quickNuevaReserva');
  const btnReservationFab = qs('#quickNuevaReservaFab');
  const canBook = dashboardDataReady && canCreateReservations(currentProfile) &&
    properties.some(property => property.activo);
  const atOwnerHome = isAdmin(currentProfile) && dashboardView === 'inicio';
  btnReservation?.toggleAttribute('hidden', !canBook || atOwnerHome);
  btnReservationFab?.toggleAttribute('hidden', !canBook || atOwnerHome);
  qs('#quickNuevaReservaPlanning')?.toggleAttribute('hidden', !canBook);
}

function activeFiltersExist() {
  return Boolean((qs('#filtroTexto')?.value || '').trim() || qs('#filtroEstado')?.value);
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
      return unitKeys.has(item.unidad_key) ||
        [item.unidad, item.unidad_nombre, item.unidad_key].some(value => unitKeys.has(normalizeText(value)));
    })
    .sort((a, b) => `${a.fecha_inicio || ''}`.localeCompare(`${b.fecha_inicio || ''}`));

  return {
    propertyId: property.id,
    propertyName: property.nombre,
    unitId: unit?.id || '',
    unitKey: unit?.id || legacyKey,
    label: prettyName || legacyLabel || 'Unidad',
    displayName: unit?.nombre || legacyLabel || code || 'Habitación',
    code: unit?.codigo || '',
    subtitle: subtitleBits.join(' · ') || 'Sin detalle cargado',
    capacity: Number(unit?.capacidad_max || 0),
    isManual: !unit,
    isInactive: Boolean(unit && !unit.activa),
    reservations: rowReservations
  };
}

function buildPlannerGroups() {
  const filtersActive = activeFiltersExist();
  const range = getVisibleRange();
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
      if (row.isInactive ? row.reservations.some(item => reservationTouchesRange(item, range))
        : !filtersActive || row.reservations.length) rows.push(row);
      rowKeys.add(row.unitKey);
      rowKeys.add(normalizeText(unit.nombre || ''));
      rowKeys.add(normalizeText(unit.codigo || ''));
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

function summarizeProperties() {
  const today = dateToISO(new Date());
  const staysByProperty = new Map();
  for (const item of reservations) {
    if (!isActiveReservation(item) || !reservationTouchesDay(item, today)) continue;
    if (!staysByProperty.has(item.propiedad_id)) staysByProperty.set(item.propiedad_id, []);
    staysByProperty.get(item.propiedad_id).push(item);
  }
  return properties.filter(property => property.activo).map(property => {
    const catalog = unitsCache.get(property.id) || [];
    const units = catalog.filter(unit => unit.activa);
    const stays = staysByProperty.get(property.id) || [];
    const counts = {reserved:0, blocked:0, maintenance:0};
    // Cada habitación cuenta una vez, incluso con registros históricos superpuestos.
    for (const unit of units) {
      const matches = buildRoomRow({property,unit},stays).reservations;
      if (matches.some(item=>item.estado === 'mantenimiento')) counts.maintenance++;
      else if (matches.some(item=>item.estado === 'bloqueada')) counts.blocked++;
      else if (matches.length) counts.reserved++;
    }
    return {property, total:units.length, hasCatalog:catalog.length > 0, ...counts,
      occupied:counts.reserved + counts.blocked + counts.maintenance};
  });
}

function calculateKPIs(summary) {
  const total = summary.reduce((sum, item) => sum + item.total, 0);
  const occupied = summary.reduce((sum, item) => sum + item.occupied, 0);
  qs('#kpiUnidades').textContent = String(total);
  qs('#kpiOcupadasHoy').textContent = String(occupied);
  qs('#kpiDisponiblesHoy').textContent = String(total - occupied);
}

function propertySummaryCard({property, total, occupied}) {
  const free = total - occupied;
  const [tone, status] = !total ? ['no-rooms', 'Sin habitaciones activas']
    : !free ? ['full', 'Sin disponibilidad']
    : occupied ? ['partial', 'Disponibilidad parcial']
    : ['available', 'Todo disponible'];
  const rooms = total === 1 ? 'habitación libre' : 'habitaciones libres';
  return `<li class="property-summary-card" data-availability="${tone}">
    <strong>${escapeHtml(property.nombre || 'Alojamiento')}</strong>
    <div class="property-summary-status">${status}</div>
    ${total ? `<p>${free} de ${total} ${rooms}</p>` : ''}
  </li>`;
}

function renderOverviewDetails(summary) {
  const propertyList = qs('#dashboardProperties');
  const activity = qs('#dashboardRecentActivity');
  const showCards = isAdmin(currentProfile) || isSuperadmin(currentProfile);
  if (showCards) qs('#dashboardPropertiesTitle').textContent = 'Alojamientos para esta noche';
  propertyList.classList.toggle('property-summary-grid', showCards && summary.length > 0);
  propertyList.innerHTML = summary.length ? summary.map(item => {
    if (showCards) return propertySummaryCard(item);
    const {property, total} = item;
    const unitLabel = total === 1 ? '1 unidad activa' : total + ' unidades activas';
    return '<li><strong>' + escapeHtml(property.nombre) + '</strong><span>' + escapeHtml(unitLabel) + '</span></li>';
  }).join('') : '<li>No hay alojamientos activos.</li>';

  const changedAt = item => item.updated_at?.toMillis?.() || item.created_at?.toMillis?.() || 0;
  const recent = [...reservations].sort((a, b) => changedAt(b) - changedAt(a) ||
    (b.fecha_inicio || '').localeCompare(a.fecha_inicio || '')).slice(0, 3);
  if (!recent.length) {
    activity.innerHTML = isAdmin(currentProfile)
      ? '<p class="muted">No hay reservas en el período del resumen.</p>'
      : '<p class="muted">Todavía no hay reservas.</p>';
    return;
  }
  activity.innerHTML = '<ul class="dashboard-summary-list">' + recent.map(item => {
    const namedStatus = isAdmin(currentProfile) || isSuperadmin(currentProfile);
    const status = item.estado || '';
    const details = [!namedStatus && status ? status.charAt(0).toUpperCase() + status.slice(1) : '',
      item.propiedad_nombre, item.fecha_inicio ? 'Llegada ' + formatDate(item.fecha_inicio) : ''].filter(Boolean);
    return '<li><strong>' + escapeHtml(item.cliente || 'Reserva') + '</strong>' +
      (namedStatus ? '<div>' + reservationStatusBadge(status) + '</div>' : '') +
      '<span>' + escapeHtml(details.join(' · ')) + '</span></li>';
  }).join('') + '</ul>';
}

let ownerHome;
let refreshingHome = false;

function setupOwnerHome() {
  ownerHome = mountOwnerHome({
    escapeHtml, formatDate, dateToISO, reservationStatusBadge, guestLabelInList,
    onDetail(id, trigger) {
      reservationDetailTrigger = trigger;
      openPlannerReservationDetail(id);
    },
    onCalendar(id) {
      plannerScope = !id && canUsePlannerOverview() ? 'all' : 'property';
      activePlannerPropertyId = id || properties[0]?.id;
      currentMonth = new Date();
      calendarView = 'day';
      plannerViewTouchedByUser = true;
      qs('#filtroTexto').value = '';
      qs('#filtroEstado').value = '';
      qs('#filtroEstado').dispatchEvent(new window.Event('m3:sync'));
      syncFilterControls();
    },
    onRefresh: refreshOwnerHome
  });
  // La pestaña puede quedar abierta toda la noche o volver desde el historial.
  let midnight;
  const schedule = () => {
    window.clearTimeout(midnight);
    const now = new Date();
    const next = new Date(now.getFullYear(),now.getMonth(),now.getDate()+1,0,0,1);
    midnight = window.setTimeout(() => {
      if (document.visibilityState !== 'hidden') refreshOwnerHome();
      schedule();
    }, next - now);
  };
  schedule();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshOwnerHome();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) { schedule(); refreshOwnerHome(); }
  });
  window.addEventListener('pagehide', () => window.clearTimeout(midnight));
}

async function refreshOwnerHome() {
  if (dashboardView !== 'inicio' || refreshingHome || !ownerHome.day()) return;
  refreshingHome = true;
  const button = qs('#ownerRefresh');
  button.disabled = true;
  button.setAttribute('aria-busy','true');
  ownerInventoryPromise = ownerInventoryData = ownerFallback = null;
  ownerRangeCache.clear();
  try {
    await refreshPlanner('No pudimos actualizar el inicio. Reintentá.', {refreshHome:true});
  } finally {
    refreshingHome = false;
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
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
      <span class="dashboard-inline-stat-label">${isAdmin(currentProfile) ? 'Alojamientos' : 'Propiedades'}</span>
      <strong>${propertiesVisible}</strong>
    </div>
    <div class="dashboard-inline-stat success">
      <span class="dashboard-inline-stat-label">${isAdmin(currentProfile) ? 'Entradas' : 'Check-ins'}</span>
      <strong>${checkins}</strong>
    </div>
    <div class="dashboard-inline-stat">
      <span class="dashboard-inline-stat-label">${isAdmin(currentProfile) ? 'Salidas' : 'Check-outs'}</span>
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

function newStayLink(property,date,unit){
 const params=new URLSearchParams();
 if(property)params.set('propiedad',property);
 if(unit)params.set('habitacion',unit);
 if(date && date>=dateToISO(new Date())){
   params.set('fecha_inicio',date);params.set('fecha_fin',addDaysISO(date,1));
 }
 return 'nueva_reserva.html'+(params.toString()?'?'+params:'');
}
function roomAction(row,date){
 if(!row?.unitId||row.isInactive||activeFiltersExist()||date<dateToISO(new Date())||!canCreateReservations(currentProfile)||
 !properties.find(p=>p.id===row.propertyId)?.activo||row.reservations.some(r=>isActiveReservation(r)&&reservationTouchesDay(r,date)))return '';
 return `<a class="freeStay" href="${escapeHtml(newStayLink(row.propertyId,date,row.unitId))}" aria-label="Reservar ${escapeHtml(row.label)} el ${formatDate(date)}"><span>Libre · </span>+ <span>Reservar</span></a>`;
}
function buildEmptyCells(dates = [], inactive = false,row) {
  const state = inactive ? 'Habitación inactiva' : 'Disponible';
  return dates
    .map((date) => {
      const day = date.getDay();
      const dayISO = dateToISO(date);
      const classes = [
        'planning-day-cell',
        day === 0 || day === 6 ? 'is-weekend' : '',
        dayISO === dateToISO(new Date()) ? 'is-today' : ''
      ].filter(Boolean);
      return `<td class="${classes.join(' ')}" data-date="${dayISO}" title="${escapeHtml(new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }).format(date))} · ${state}">${roomAction(row,dayISO)||`<span class="planning-cell-free" aria-label="${state}">${inactive ? 'No disponible' : 'Libre'}</span>`}</td>`;
    })
    .join('');
}

function renderReservationCell(item, span) {
  const statusClass = reservationStatusClass(item.estado);
  const client = escapeHtml(item.cliente || 'Reserva');
  // El ancho de una celda de un solo día nunca alcanza para una ficha completa.
  // La barra solo indica ocupación; el detalle completo se abre al seleccionarla.
  return `
    <td colspan="${span}" class="planning-reservation-cell status-${statusClass}" data-booking-span="${span}">
      <div class="planning-reservation-bar planning-reservation-compact status-${statusClass}">
        <button type="button" class="planning-booking-open" data-reservation-detail="${escapeHtml(item.id)}"
          aria-label="Ver reserva de ${client}, ${escapeHtml(item.estado || 'pendiente')}, del ${escapeHtml(formatDate(item.fecha_inicio))} al ${escapeHtml(formatDate(item.fecha_fin))}">
          <span class="planning-booking-dot" aria-hidden="true"></span>
          <span class="planning-booking-label">${client}</span>
          ${span > 1 ? `<span class="planning-booking-state">${escapeHtml(item.estado || 'pendiente')}</span>` : ''}
        </button>
      </div>
    </td>
  `;
}

function renderUnitScheduleRow(row, visibleDates, range) {
  const dateIndexes = new Map(visibleDates.map((date, index) => [dateToISO(date), index]));
  const bookings = row.reservations
    .filter(item => reservationTouchesRange(item, range))
    .sort((a, b) => a.fecha_inicio.localeCompare(b.fecha_inicio))
    .map(item => ({
      item,
      start: dateIndexes.get(item.fecha_inicio) ?? 0,
      end: dateIndexes.get(item.fecha_fin) ?? visibleDates.length
    }))
    .filter(({start, end}) => end > start);

  // A cancelled or historical booking may overlap another booking in the same room.
  // Keep both in their actual dates instead of producing extra day columns.
  const lanes = [{ end: 0, bookings: [] }];
  for (const booking of bookings) {
    let lane = lanes.find(candidate => candidate.end <= booking.start);
    if (!lane) {
      lane = { end: 0, bookings: [] };
      lanes.push(lane);
    }
    lane.bookings.push(booking);
    lane.end = booking.end;
  }
  return lanes.map((lane, laneIndex) => {
    let cursor = 0;
    const cells = lane.bookings.map(({item,start,end}) => {
      const leading = buildEmptyCells(visibleDates.slice(cursor, start), row.isInactive,laneIndex?null:row);
      cursor = end;
      return leading + renderReservationCell(item, end - start);
    }).join('') + buildEmptyCells(visibleDates.slice(cursor), row.isInactive,laneIndex?null:row);
    return `
      <tr class="planning-unit-row ${row.isManual ? 'is-manual-row' : ''}${laneIndex ? ' is-continuation-lane' : ''}">
        ${laneIndex === 0 ? `<th scope="row${lanes.length > 1 ? 'group' : ''}" rowspan="${lanes.length}" class="planning-sticky planning-room-cell">
          ${row.code ? `<span class="planning-room-code" aria-hidden="true">${escapeHtml(row.code)}</span>` : ''}
          <div class="planning-room-main" title="${escapeHtml(row.label)}">${escapeHtml(row.label)}</div>
          <div class="planning-room-sub">${escapeHtml(row.subtitle)}</div>
        </th>` : ''}
        ${cells}
      </tr>`;
  }).join('');
}

function renderMobileMonth(group, dates) {
  const longDate = new Intl.DateTimeFormat('es-AR', { weekday:'long', day:'numeric', month:'long' });
  const today = dateToISO(new Date());
  const firstColumn = (dates[0].getDay() + 6) % 7;
  const filtered = activeFiltersExist();
  const days = dates.map(date => {
    const iso = dateToISO(date);
    const count = group.rows.filter(row => row.reservations.some(item => isActiveReservation(item) && reservationTouchesDay(item, iso))).length;
    const occupancy = count === 1 ? '1 habitación ocupada' : `${count} habitaciones ocupadas`;
    const countLabel = filtered ? occupancy + ' según los filtros' : occupancy;
    return `<button type="button" class="planning-mobile-month-day${count ? ' has-occupancy' : ''}"
      data-planner-day="${iso}" ${iso === today ? 'aria-current="date"' : ''}
      aria-label="${escapeHtml(longDate.format(date))}, ${countLabel}. Ver día">
      <span aria-hidden="true">${date.getDate()}</span>
      <small aria-hidden="true">${count || ''}</small>
    </button>`;
  }).join('');
  return `<div class="planning-mobile-month">
    <p class="planning-mobile-month-help">Tocá un día para ver las habitaciones y sus reservas.${filtered ? ' Los números reflejan los filtros activos.' : ''}</p>
    <div class="planning-mobile-weekdays" aria-hidden="true">
      ${['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'].map(day => `<span>${day}</span>`).join('')}
    </div>
    <div class="planning-mobile-month-grid">
      ${'<span aria-hidden="true"></span>'.repeat(firstColumn)}${days}
    </div>
  </div>`;
}


function guestLabelInList(item, propertyName) {
  const name = item.cliente || 'Reserva';
  const demoPrefix = 'DEMO · ';
  // La carga DEMO concatenó el alojamiento al huésped. Solo se abrevia esa etiqueta en listados.
  if (!name.startsWith(demoPrefix) || !propertyName?.startsWith(demoPrefix)) return name;
  const suffix = ' · ' + propertyName.slice(demoPrefix.length);
  return name.endsWith(suffix) && name.length > demoPrefix.length + suffix.length
    ? name.slice(0, -suffix.length)
    : name;
}

function renderPropertyMobileDay(group, date) {
  const iso = dateToISO(date);
  const filtered = activeFiltersExist();
  const rows = group.rows.map(row => {
    const stays = row.reservations.filter(item => reservationTouchesDay(item, iso));
    const availability = row.isInactive || !group.property.activo ? 'No se puede reservar' :
      row.isManual ? 'Sin ficha de habitación' :
      filtered || stays.some(isActiveReservation) ? '' : 'Libre';
    return `<li class="owner-day-room">
      <div class="owner-day-room-title">
        <strong>${escapeHtml(row.displayName)}</strong>
        ${availability ? roomAction(row,iso)||`<span class="owner-day-availability">${availability}</span>` : ''}
      </div>
      ${stays.map(item => `<button type="button" class="owner-day-booking" data-reservation-detail="${escapeHtml(item.id)}"
        aria-label="${escapeHtml(`Ver reserva de ${guestLabelInList(item, group.property.nombre)}, ${item.estado || 'pendiente'}`)}">
        <span>${escapeHtml(guestLabelInList(item, group.property.nombre))}</span>${reservationStatusBadge(item.estado)}
      </button>`).join('')}
    </li>`;
  }).join('');
  return `<section class="owner-day-agenda" aria-label="Habitaciones del día">
    ${filtered ? '<p class="muted">La lista muestra las reservas que coinciden con los filtros, no la disponibilidad total.</p>' : ''}
    ${rows ? `<ul>${rows}</ul>` : '<p>No hay habitaciones para mostrar.</p>'}
  </section>`;
}

function selectedPlannerGroup() {
  if (plannerScope === 'property' && activePlannerPropertyId && properties.some(property=>property.id === activePlannerPropertyId)) {
    return plannerGroups.find(group => group.property.id === activePlannerPropertyId) || null;
  }
  if (!plannerGroups.length) return null;
  if (!plannerGroups.some(group => group.property.id === activePlannerPropertyId)) {
    activePlannerPropertyId = plannerGroups[0].property.id;
  }
  return plannerGroups.find(group => group.property.id === activePlannerPropertyId) || plannerGroups[0];
}

function renderPlannerPropertyNavigation(group) {
  const host = qs('#plannerPropertyNavigation');
  const title = qs('#plannerPropertyTitle');
  const active = group?.property || properties.find(property => property.id === activePlannerPropertyId);
  if (title) title.textContent = active?.nombre || 'Calendario de reservas';
  if (!host) return;
  const available = selectablePlannerProperties();
  host.hidden = available.length < 2;
  const select = qs('#plannerPropertySelect', host);
  if (select) {
    const options = available.map(property => ({
      id: property.id, label: property.nombre || 'Alojamiento'
    }));
    if (select.options.length !== options.length || options.some(({id,label}, index) =>
      select.options[index]?.value !== id || select.options[index]?.textContent !== label)) {
      select.replaceChildren(...options.map(({id,label}) => {
        const option = document.createElement('option');
        option.value = id;
        option.textContent = label;
        return option;
      }));
    }
    select.value = active?.id || '';
    select.dispatchEvent(new select.ownerDocument.defaultView.Event('m3:sync'));
  }
  const index = available.findIndex(property => property.id === active?.id);
  qs('[data-planner-step="-1"]', host).disabled = index <= 0;
  qs('[data-planner-step="1"]', host).disabled = index >= available.length - 1;
}

function renderGlobalBooking(item) {
  const property = item.propiedad_nombre || properties.find(prop => prop.id === item.propiedad_id)?.nombre || 'Sin alojamiento identificado';
  const client = guestLabelInList(item, property);
  const status = item.estado || 'pendiente';
  return `<button type="button" class="planning-global-booking status-${reservationStatusClass(status)}"
      data-reservation-detail="${escapeHtml(item.id)}"
      aria-label="${escapeHtml(`${client} ${property} · ${status}. Ver reserva`)}">
    <span>${escapeHtml(client)}</span><small>${escapeHtml(property)} · ${escapeHtml(status)}</small>
  </button>`;
}

function renderGlobalPlanner(range) {
  const visible = filteredReservations.filter(item => reservationTouchesRange(item, range));
  visible.sort((a, b) => Number(a.estado === 'cancelada') - Number(b.estado === 'cancelada') ||
    a.fecha_inicio.localeCompare(b.fecha_inicio) || (a.cliente || '').localeCompare(b.cliente || '', 'es'));
  const today = dateToISO(new Date());
  const formatLong = new Intl.DateTimeFormat('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
  const perDay = date => visible.filter(item => reservationTouchesDay(item, dateToISO(date)));
  if (calendarView === 'day') {
    const date = range.visibleDates[0];
    const items = perDay(date);
    return `<section class="planning-global-calendar planning-global-day" aria-label="Reservas del día">
      <h4>${escapeHtml(formatLong.format(date))} · ${items.length} ${items.length === 1 ? 'reserva' : 'reservas'}</h4>
      ${items.length ? `<div class="planning-global-day-list">${items.map(renderGlobalBooking).join('')}</div>`
        : '<p>No hay reservas para esta fecha con los filtros actuales.</p>'}
    </section>`;
  }
  const firstColumn = (range.visibleDates[0].getDay() + 6) % 7;
  const days = range.visibleDates.map(date => {
    const iso = dateToISO(date);
    const items = perDay(date);
    const summary = `${items.length} ${items.length === 1 ? 'reserva' : 'reservas'}`;
    return `<div class="planning-global-date${items.length ? ' has-bookings' : ''}${iso === today ? ' is-today' : ''}">
      <button type="button" class="planning-global-day-link" data-planner-day="${iso}" ${iso === today ? 'aria-current="date"' : ''}
        aria-label="${escapeHtml([String(date.getDate()), items.length ? summary : '', formatLong.format(date), 'Ver día'].filter(Boolean).join(' '))}">
        <strong>${date.getDate()}</strong><small class="planning-global-count-long">${items.length ? summary : ''}</small><small class="planning-global-count-short">${items.length || ''}</small>
      </button>
      <div class="planning-global-booking-preview">${items.slice(0, 2).map(renderGlobalBooking).join('')}
        ${items.length > 2 ? `<button type="button" class="planning-global-more" data-planner-day="${iso}" aria-label="+${items.length - 2} más. Ver las ${items.length} reservas del ${escapeHtml(formatLong.format(date))}">+${items.length - 2} más</button>` : ''}
      </div>
    </div>`;
  }).join('');
  return `<section class="planning-global-calendar" aria-label="${plannerOverviewTitle()}">
    <p class="planning-global-hint"><strong>${visible.length} ${visible.length === 1 ? 'reserva en el período' : 'reservas en el período'}</strong> <span>· Tocá un día para ver sus reservas.</span></p>
    <div class="planning-global-weekdays" aria-hidden="true">
      ${['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map(day => `<span>${day}</span>`).join('')}
    </div>
    <div class="planning-global-days">${'<span aria-hidden="true"></span>'.repeat(firstColumn)}${days}</div>
  </section>`;
}

function renderPlanningBoard({ revealToday = false } = {}) {
  dismissReservationPreview();
  const container = qs('#planningBoard');
  if (!container) return;
  const group = selectedPlannerGroup();
  renderPlannerPropertyNavigation(group);
  const global = showsGlobalPlanner();
  for(const a of document.querySelectorAll('#quickNuevaReserva,#quickNuevaReservaFab,#quickNuevaReservaPlanning')){
    a.href=isBookingList()?'nueva_reserva.html':newStayLink(global?'':group?.property.id,calendarView==='day'?dateToISO(currentMonth):'');
  }
  const scope = qs('#plannerScope');
  const overview = qs('#viewAllProperties');
  if (scope) scope.hidden = !canUsePlannerOverview();
  if (overview) {
    overview.textContent = isAdmin(currentProfile) ? 'Mis alojamientos'
      : isSoporte(currentProfile) ? 'Consulta general' : 'Todos los alojamientos';
    overview.setAttribute('aria-pressed', String(global));
  }
  qs('#viewByProperty')?.setAttribute('aria-pressed', String(!global));
  const roleNote = qs('#plannerRoleNote');
  if (roleNote) {
    roleNote.textContent = isAdmin(currentProfile) ? 'Elegí una fecha y abrí una reserva para ver sus datos.'
      : isRecepcion(currentProfile) ? 'Solo los alojamientos que tenés asignados.'
      : isSoporte(currentProfile) ? 'Podés consultar reservas y editar observaciones, pero no crear ni cancelar reservas.' : '';
    roleNote.hidden = !roleNote.textContent;
  }
  if (global) {
    qs('#plannerPropertyTitle').textContent = plannerOverviewTitle();
    qs('#plannerPropertyNavigation').hidden = true;
  }

  const range = getVisibleRange();
  const visibleDates = range.visibleDates;

  const monthLabel = qs('#calendarMonthLabel');
  const prevButton = qs('#calendarPrev');
  const nextButton = qs('#calendarNext');

  if (calendarView === 'day') {
    const label = new Intl.DateTimeFormat('es-AR', { weekday:'short', day:'numeric', month:'short' }).format(visibleDates[0]);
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
  syncMobilePlannerCurrent(global);
  if (global) {
    container.innerHTML = renderGlobalPlanner(range);
    return;
  }
  if (!group) {
    renderEmptyState(container, 'No hay coincidencias', 'Probá con otro filtro.');
    return;
  }

  const iso=dateToISO(visibleDates[0]);
  const changes=calendarView==='day'?filteredReservations.filter(r=>r.propiedad_id===group.property.id && !blockedStay(r) && isActiveReservation(r) && (r.fecha_inicio===iso || r.fecha_fin===iso)):[];
  const transfers=changes.length?`<div class="dayTransfers" aria-label="Ingresos y salidas">${changes.map(r=>`<button type="button" class="${r.fecha_inicio===iso?'arrival':'departure'}" data-reservation-detail="${escapeHtml(r.id)}">${r.fecha_inicio===iso?'Ingreso':'Salida'} · ${escapeHtml(guestLabelInList(r,group.property.nombre))}</button>`).join('')}</div>`:'';
  const propertyLabel = escapeHtml(group.property.nombre || 'Alojamiento');
  if (isSmallMobile() && calendarView === 'day') {
    container.innerHTML = transfers + renderPropertyMobileDay(group, visibleDates[0]);
    return;
  }
  if (calendarView === 'month' && (isSmallMobile() || compactPropertyMonthMedia.matches) && group.rows.length) {
    container.innerHTML = `<section class="planning-property-section" aria-label="Disponibilidad de ${propertyLabel}">
      ${renderMobileMonth(group, visibleDates)}
    </section>`;
    return;
  }

  const dayHeaders = visibleDates
    .map((date) => {
      const dayISO = dateToISO(date);
      const isWeekend = [0, 6].includes(date.getDay());
      const isToday = dayISO === dateToISO(new Date());
      return `
        <th scope="col" aria-label="${escapeHtml(formatDate(dayISO))}" class="planning-day-header ${isWeekend ? 'is-weekend' : ''} ${isToday ? 'is-today' : ''}">
          <span class="planning-day-number">${date.getDate()}</span>
          <small>${new Intl.DateTimeFormat('es-AR', { weekday: 'short' }).format(date).replace('.', '').toUpperCase()}</small>
        </th>
      `;
    })
    .join('');



  const tableHeader = `<tr><th scope="col" class="planning-sticky planning-corner-header">Habitación</th>${dayHeaders}</tr>`;

  container.innerHTML = transfers + `
    <section class="planning-property-section" aria-label="Disponibilidad de ${propertyLabel}">
      ${group.rows.length ? `
        <div class="planning-property-grid-scroll" tabindex="0" aria-label="Desplazar calendario de ${propertyLabel}">
          <table class="planning-board-table is-${calendarView}-view" aria-label="Calendario de ${propertyLabel}">
            <colgroup>
              <col class="planning-room-column">
              ${visibleDates.map(() => '<col class="planning-date-column">').join('')}
            </colgroup>
            <thead>${tableHeader}</thead>
            ${group.rows.map((row) => `<tbody>${renderUnitScheduleRow(row, visibleDates, range)}</tbody>`).join('')}
          </table>
        </div>
      ` : '<p class="planning-property-no-units">Este alojamiento no tiene habitaciones cargadas.</p>'}
    </section>
  `;
  if (revealToday && calendarView === 'week' && isSmallMobile()) {
    const grid = qs('.planning-property-grid-scroll', container);
    const today = grid && qs('.planning-day-header.is-today', grid);
    const rooms = grid && qs('.planning-corner-header', grid);
    if (today && rooms) {
      const left = today.getBoundingClientRect().left - grid.getBoundingClientRect().left;
      grid.scrollLeft += Math.max(0, left - rooms.getBoundingClientRect().width);
    }
  }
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
        ${reservationStatusBadge(item.status)}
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
          <span>${escapeHtml(guestLabelInList(item, item.propiedad_nombre))} · ${escapeHtml(item.propiedad_nombre || '—')}</span>
          <strong>${reservationStatusBadge(item.estado)} <time>${formatDate(item.fecha_inicio)}</time></strong>
        </div>
      `).join('')
    : '<div class="muted">No hay reservas para resumir.</div>';
}

function bindPlannerPropertyNavigation() {
  const nav = qs('#plannerPropertyNavigation');
  if (!nav) return;
  qs('#plannerPropertySelect', nav)?.addEventListener('change', event => {
    const property = selectablePlannerProperties().find(item => item.id === event.target.value);
    if (!property || showsGlobalPlanner()) return;
    activePlannerPropertyId = property.id;
    renderPlanningBoard();
  });
  nav.addEventListener('click', event => {
    const stepButton = event.target.closest('[data-planner-step]');
    if (!stepButton || stepButton.disabled) return;
    const available = selectablePlannerProperties();
    const currentIndex = available.findIndex(property => property.id === activePlannerPropertyId);
    const next = available[currentIndex + Number(stepButton.dataset.plannerStep)];
    if (!next) return;
    activePlannerPropertyId = next.id;
    renderPlanningBoard();
  });
}

function applyFilters(options) {
  const text = qs('#filtroTexto')?.value || '';
  const status = qs('#filtroEstado')?.value || '';

  filteredReservations = reservations.filter((reservation) => {
    return reservationMatchesFilters(reservation, text, status);
  });

  buildPlannerGroups();

  if (isSuperadmin(currentProfile)) {
    renderSuperadminSummary();
  }

  renderPlannerResume();
  renderPlanningBoard(options);
}

let plannerLoadVersion = 0;
let ownerInventoryPromise = null;
let ownerInventoryData = null;
const ownerRangeCache = new Map();
const OWNER_CACHE_MS = 60_000;
let ownerFallback = null;

const PLANNER_READ_TIMEOUT_MS = 12_000;

async function withPlannerReadDeadline(read) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = window.setTimeout(() => {
      const error = new Error('La consulta del panel superó el tiempo de espera.');
      error.code = 'planner-read-timeout';
      reject(error);
    }, PLANNER_READ_TIMEOUT_MS);
  });
  try {
    return await Promise.race([read(), deadline]);
  } finally {
    window.clearTimeout(timer);
  }
}

function isBookingList() {
  return window.location.hash === '#reservas' && canCreateReservations(currentProfile);
}

const cash=value=>Number(value||0).toLocaleString('es-AR',{style:'currency',currency:'ARS',minimumFractionDigits:Number.isInteger(Number(value||0))?0:2});
const blockedStay=item=>['bloqueada','mantenimiento'].includes(item.estado);
const quantity=(n,one,many)=>n+' '+(n===1?one:many);
const party=item=>blockedStay(item)?(item.estado==='mantenimiento'?'Mantenimiento':'Bloqueo'):item.ninos==null?quantity(item.huespedes,'huésped','huéspedes'):[quantity(item.huespedes-item.ninos,'adulto','adultos'),item.ninos?quantity(item.ninos,'niño','niños'):''].filter(Boolean).join(' · ');
const balanceLabel=item=>item.pagado==null?'Sin registrar':cash(balance(item));
const balance=item=>Math.round(((item.total||0)-(item.pagado||0))*100)/100;
let order=2,direction=1;
let bookingLimit = 50;
let bookingPeriod = '';
let bookingReturn;
let bookingHistoryRequest;
let bookingHasHistory = false;
const bookingScope = () => JSON.stringify([currentProfile.uid || currentProfile.id, currentProfile.empresa_id, currentProfile.rol]);
function bindBookingReturn() {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem('bookingReturn'));
    window.sessionStorage.removeItem('bookingReturn');
    if (isBookingList() && stored?.scope === bookingScope() && stored.expires > Date.now()) bookingReturn = stored;
  } catch { /* Storage may be disabled */ }
  qs('#plannerReservationDetail').addEventListener('click', event => {
    if (!isBookingList() || !event.target.closest('a[href*="nueva_reserva"]')) return;
    const fields = ['Query','Status','From','To','Property'].map(key => qs('#booking'+key).value);
    const state = {scope:bookingScope(), expires:Date.now()+1800000, fields, bookingPeriod, bookingLimit,order,direction,
      expanded:!qs('#bookingAdvanced').hidden, id:qs('#plannerReservationDetail').dataset.returnTo,
      scroll:qs('#bookingList').scrollTop, y:window.scrollY};
    try { window.sessionStorage.setItem('bookingReturn', JSON.stringify(state)); } catch { /* Optional */ }
  });
}

async function loadBookingHistory() {
  const version = plannerLoadVersion;
  if (!bookingHistoryRequest) {
    bookingHistoryRequest = withPlannerReadDeadline(() => listScopedReservations(currentProfile));
  }
  const request = bookingHistoryRequest;
  try {
    const items = await request;
    if (version !== plannerLoadVersion || !isBookingList() || request !== bookingHistoryRequest) return;
    const allowed = new Set(properties.map(p => p.id));
    reservations = items.filter(item => item.empresa_id === currentProfile.empresa_id &&
      canAccessReservation(currentProfile,item) && allowed.has(item.propiedad_id));
    bookingHasHistory = true;
    renderBookingList();
  } catch {
    if (request !== bookingHistoryRequest) return;
    bookingHistoryRequest = null;
    qs('#bookingCount').textContent = 'No se pudo cargar el historial. Volvé a intentar.';
    qs('#bookingHistory').hidden = false;
  }
}

function renderBookingList() {
  const select = qs('#bookingProperty');
  const selected = select.value;
  const options = '<option value="">Todos</option>' + properties.map(p =>
    `<option value="${escapeHtml(p.id)}">${escapeHtml(p.nombre)}</option>`).join('');
  if (select.dataset.options !== options) {
    select.innerHTML = options;
    select.dataset.options = options;
    select.value = selected || '';
  }
  if (bookingReturn?.fields) {
    const state = bookingReturn;
    bookingPeriod = state.bookingPeriod;order=state.order??2;direction=state.direction??1;
    bookingLimit = state.bookingLimit;
    ['Query','Status','From','To','Property'].forEach((key,i) => {
      const el = qs('#booking'+key);
      el.value = state.fields[i];
      if (key !== 'Query') el.dispatchEvent(new window.Event(el.tagName === 'SELECT' ? 'm3:sync' : 'input'));
    });
    qs('#bookingAdvanced').hidden = !state.expanded;
    qs('#bookingFilters').setAttribute('aria-expanded', String(state.expanded));
    delete state.fields;
  }
  const status = qs('#bookingStatus').value;
  const words = normalizeText(qs('#bookingQuery').value).split('-').filter(Boolean);
  const from = qs('#bookingFrom').value, to = qs('#bookingTo').value;
  const today = dateToISO(new Date());
  const allDates = !bookingPeriod && !from && !to && Boolean(words.length || status === 'cancelada');
  const invalid = Boolean(from && to && from > to);
  qs('#bookingError').hidden = !invalid;
  const needsHistory = isAdmin(currentProfile) && !bookingHasHistory && !invalid &&
    (bookingPeriod==='departure' || allDates || (from ? from < today : Boolean(to)));
  qs('#bookingHistory').hidden = !words.length || !(from || to) || invalid;
  const start = from || (!to ? today : '');
  const propertyNames = new Map(properties.map(p => [p.id,p.nombre]));
  const rows = [];
  for (const item of invalid || needsHistory ? [] : reservations) {
    if (select.value && item.propiedad_id !== select.value) continue;
    if (status ? item.estado !== status : item.estado === 'cancelada') continue;
    if(['current','departure','arrival'].includes(bookingPeriod) && (blockedStay(item)||item.estado==='cancelada'))continue;
    if(bookingPeriod==='departure' || bookingPeriod==='arrival'){
      if(blockedStay(item) || item[bookingPeriod==='departure'?'fecha_fin':'fecha_inicio']!==today)continue;
    }else if(bookingPeriod==='future'){if(item.fecha_inicio<=today)continue}
    else if(bookingPeriod==='pending'){if(!item.estado.startsWith('pendiente')||item.fecha_fin<=today)continue}
    else if (!allDates && ((start && item.fecha_fin <= start) || (to && item.fecha_inicio > to))) continue;
    const property = item.propiedad_nombre || propertyNames.get(item.propiedad_id) || 'Sin alojamiento';
    const unit = unitsCache.get(item.propiedad_id)?.find(u => u.id === item.unidad_id);
    const room = item.unidad_nombre || item.unidad || unit?.nombre || unit?.codigo || '';
    const guest = guestLabelInList(item, property);
    if (words.length) {
      const text = normalizeText([guest,item.id,item.telefono,String(item.telefono||"").replace(/\D/g,""),item.correo,item.documento, property, propertyNames.get(item.propiedad_id),room,item.unidad,unit?.nombre,unit?.codigo].join(' '));
      if (!words.every(word => text.includes(word))) continue;
    }
    const nights=(Date.parse(item.fecha_fin)-Date.parse(item.fecha_inicio))/86400000;
    rows.push({item,property,room,guest,nights,keys:[guest,room,item.fecha_inicio,item.fecha_fin,nights,item.estado,balance(item)]});
  }
  rows.sort((a,b)=>direction*(typeof a.keys[order]==='number'?a.keys[order]-b.keys[order]:String(a.keys[order]).localeCompare(String(b.keys[order]),'es',{numeric:true})));
  for(const b of document.querySelectorAll('[data-order]')){
    b.dataset.dir=Number(b.dataset.order)===order?(direction===1?' ↑':' ↓'):'';
    b.setAttribute('aria-label',b.textContent+(Number(b.dataset.order)===order?(direction===1?', orden ascendente':', orden descendente'):''));
  }
  const sortSelect = qs('#bookingSort');
  if(sortSelect && sortSelect.value !== order+':'+direction){
    sortSelect.value=order+':'+direction;
    sortSelect.dispatchEvent(new window.Event('m3:sync'));
  }
  const scope = ({arrival:'Ingresos de hoy',departure:'Salidas de hoy',current:'En curso hoy',future:'Próximas',pending:'Pendientes'})[bookingPeriod] || (allDates ? 'Todas las fechas' : bookingPeriod === 'today' ? 'Hoy' :
    bookingPeriod === 'tomorrow' ? 'Mañana' : bookingPeriod === 'week' ? 'Esta semana' :
    from || to ? [from && 'Desde ' + formatDate(from),to && 'Hasta ' + formatDate(to)].filter(Boolean).join(' · ') : 'En curso y próximas');
  const count = rows.length ? rows.length + (rows.length === 1 ? ' reserva' : ' reservas') : 'Sin resultados';
  qs('#bookingCount').textContent = invalid ? 'Revisá el período' : needsHistory ? 'Buscando en el historial…' : scope + ' · ' + count;
  if (needsHistory) void loadBookingHistory();
  qs('#bookingClear').hidden = !(bookingPeriod || words.length || status || select.value || from || to);
  const filters = [select.value, status, !bookingPeriod && (from || to)].filter(Boolean).length;
  qs('#bookingFilters').textContent = filters ? 'Filtros (' + filters + ')' : 'Filtros';
  qs('#bookingEmpty').hidden = Boolean(rows.length || invalid || needsHistory);
  qs('#bookingEmptyHint').textContent = qs('#bookingClear').hidden ? 'No hay estadías en curso o próximas.' : 'Probá otro período o limpiá los filtros.';
  for (const button of document.querySelectorAll('[data-period]')) {
    button.setAttribute('aria-pressed', String(!allDates && bookingPeriod === button.dataset.period));
  }
  qs('#bookingMore').hidden = rows.length <= bookingLimit;
  qs('#bookingRows').innerHTML = rows.slice(0,bookingLimit).map(({item,property,room,guest}) => {
    const nights = (Date.parse(item.fecha_fin) - Date.parse(item.fecha_inicio)) / 86400000;
    const duration = nights > 0 ? ' · ' + nights + (nights === 1 ? ' noche' : ' noches') : '';
    return `<button type="button" data-reservation-detail="${escapeHtml(item.id)}">
      <span class="booking-person"><strong>${escapeHtml(guest)}</strong><span class="stayParty">${escapeHtml(party(item))}</span></span>
      <span class="booking-room"><strong>${escapeHtml(room || 'Sin habitación')}</strong><span class="booking-property">${escapeHtml(property)}</span></span>
      <span class="stayStart">${formatDate(item.fecha_inicio)}</span><span class="stayEnd">${formatDate(item.fecha_fin)}</span><span class="stayLength">${nights}</span>
      ${reservationStatusBadge(item.estado)}
      <span class="booking-dates">${formatDate(item.fecha_inicio)} → ${formatDate(item.fecha_fin)}${duration}</span>
      <span class="stayBalance" data-balance="${blockedStay(item)||item.pagado==null?'unknown':balance(item)>0?'due':'settled'}">${blockedStay(item)?'—':'<span>Saldo </span>'+escapeHtml(balanceLabel(item))}</span>
      <span class="booking-chevron" aria-hidden="true">›</span>
    </button>`;
  }).join('');
  if (bookingReturn && !needsHistory) {
    const state = bookingReturn;
    bookingReturn = null;
    window.requestAnimationFrame?.(() => {
      qs('#bookingList').scrollTop = state.scroll;
      if (state.y) window.scrollTo(0,state.y);
      const target = [...qs('#bookingRows').children].find(el => el.dataset.reservationDetail === state.id);
      (target || qs('#bookingQuery')).focus();
    });
  }
}

function bindBookingList() {
  for(const link of document.querySelectorAll('#bookingViews a'))link.addEventListener('click',()=>{
    const toCalendar=link.hash==='#reservas-calendario';
    for(const [a,b] of [['bookingQuery','filtroTexto'],['bookingStatus','filtroEstado']]){
      const target=qs('#'+(toCalendar?b:a));target.value=qs('#'+(toCalendar?a:b)).value;
      target.dispatchEvent(new window.Event('m3:sync'));
    }
    if(toCalendar){
      if(qs('#bookingProperty').value){activePlannerPropertyId=qs('#bookingProperty').value;plannerScope='property'}
      if(qs('#bookingFrom').value){currentMonth=new Date(qs('#bookingFrom').value+'T12:00:00');calendarView='day';plannerViewTouchedByUser=true}
    }else if(plannerScope==='property' && activePlannerPropertyId){
      qs('#bookingProperty').value=activePlannerPropertyId;qs('#bookingProperty').dispatchEvent(new window.Event('m3:sync'));
    }
  });
  const from = qs('#bookingFrom'), to = qs('#bookingTo');
  const query = qs('#bookingQuery');
  const status = qs('#bookingStatus');
  status.innerHTML = qs('#filtroEstado').innerHTML;
  status.options[0].textContent = 'Todas excepto canceladas';
  const refresh = () => { bookingLimit = 50; renderBookingList(); };
  const syncDates = () => {
    for (const input of [from,to]) input.dispatchEvent(new window.Event('input'));
  };
  qs('#bookingHeader').addEventListener('click',e=>{
    const btn=e.target.closest('[data-order]');if(!btn)return;
    const next=Number(btn.dataset.order);direction=order===next?-direction:1;order=next;refresh();
  });
  qs('#bookingSort').addEventListener('change',event=>{
    const parts=event.target.value.split(':').map(Number);
    if(Number.isInteger(parts[0])&&parts[0]>=0&&parts[0]<=6&&[1,-1].includes(parts[1])){[order,direction]=parts;refresh()}
  });
  query.addEventListener('input', () => {
    bookingReturn = null;
    refresh();
  });
  for (const button of document.querySelectorAll('[data-period]')) {
    button.addEventListener('click', () => {
      bookingPeriod = bookingPeriod === button.dataset.period ? '' : button.dataset.period;
      const today = dateToISO(new Date());
      from.value = !bookingPeriod ? '' : bookingPeriod === 'week' ? dateToISO(startOfWeek(new Date())) :
        bookingPeriod === 'tomorrow' ? addDaysISO(today,1) : today;
      to.value = bookingPeriod === 'week' ? addDaysISO(from.value,6) : from.value;
      if(['future','pending'].includes(bookingPeriod))from.value=to.value='';
      if(['departure','arrival','pending','current'].includes(bookingPeriod)){status.value='';status.dispatchEvent(new window.Event('m3:sync'))}
      syncDates();
      refresh();
    });
  }
  const toggle = qs('#bookingFilters'), advanced = qs('#bookingAdvanced');
  toggle.addEventListener('click', () => {
    advanced.hidden = !advanced.hidden;
    toggle.setAttribute('aria-expanded', String(!advanced.hidden));
  });
  for (const field of [from,to]) field.addEventListener('change', () => {
    bookingPeriod = '';

    syncDates();
    refresh();
  });
  for (const field of [status,qs('#bookingProperty')]) field.addEventListener('change', ()=>{if(field===status && bookingPeriod==='pending')bookingPeriod='';refresh()});
  qs('#bookingHistory').addEventListener('click', () => {
    from.value = to.value = bookingPeriod = '';
    syncDates();
    refresh();
    query.focus();
  });
  qs('#bookingClear').addEventListener('click', () => {
    order=2;direction=1;
    query.value = from.value = to.value = bookingPeriod = '';
    for (const field of [status,qs('#bookingProperty')]) {
      field.value = '';
      field.dispatchEvent(new window.Event('m3:sync'));
    }
    syncDates();
    refresh();
    query.focus();
  });
  qs('#bookingMore').addEventListener('click', () => {
    bookingLimit += 50;
    renderBookingList();
  });
  qs('#bookingRows').addEventListener('click', event => {
    const button = event.target.closest('[data-reservation-detail]');
    if (!button) return;
    reservationDetailTrigger = button;
    openPlannerReservationDetail(button.dataset.reservationDetail);
  });
}

function ownerReservationWindow() {
  if (dashboardView === 'calendario') {
    const { startISO, endISO } = getVisibleRange();
    return { startISO, endISO, includeDeparturesOnStart: calendarView==='day' };
  }
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate()+7);
  return { startISO:dateToISO(now), endISO:dateToISO(end), includeDeparturesOnStart:true };
}

function withinOwnerWindow(item, range) {
  return item.fecha_inicio && item.fecha_inicio < range.endISO &&
    (range.includeDeparturesOnStart ? item.fecha_fin >= range.startISO : item.fecha_fin > range.startISO);
}

function findOwnerReservationWindow(range, now = Date.now()) {
  for (const [id, entry] of ownerRangeCache) {
    if (entry.expires <= now) {
      ownerRangeCache.delete(id);
      continue;
    }
    const saved = entry.range;
    const covers = saved.endISO >= range.endISO &&
      (saved.startISO < range.startISO || (saved.startISO === range.startISO &&
        (saved.includeDeparturesOnStart || !range.includeDeparturesOnStart)));
    if (covers) return entry;
  }
}

async function getOwnerReservationWindow(range) {
  const now = Date.now();
  const cached = findOwnerReservationWindow(range, now);
  if (cached) return (await cached.promise).filter(item => withinOwnerWindow(item, range));
  const key = `${range.startISO}/${range.endISO}/${range.includeDeparturesOnStart}`;

  // During index build, keep the panel working. Reuse the full result briefly,
  // then retry the optimized query instead of reloading history on each click.
  const promise = (async () => {
    if (ownerFallback?.expires > now) return (await ownerFallback.promise).filter(item => withinOwnerWindow(item, range));
    try {
      return await withPlannerReadDeadline(() => listOwnerReservationsForRange(currentProfile, range));
    } catch (error) {
      if (error?.code !== 'failed-precondition' || !/index/i.test(error?.message || '')) throw error;
      if (!(ownerFallback?.expires > now)) {
        const fallback = withPlannerReadDeadline(() => listScopedReservations(currentProfile)).catch(error => {
          if (ownerFallback?.promise === fallback) ownerFallback = null;
          throw error;
        });
        ownerFallback = {expires:now + OWNER_CACHE_MS,promise:fallback};
      }
      return (await ownerFallback.promise).filter(item => withinOwnerWindow(item, range));
    }
  })();
  const entry = {range,promise,expires:now + OWNER_CACHE_MS,items:null};
  ownerRangeCache.set(key,entry);
  if (ownerRangeCache.size > 6) ownerRangeCache.delete(ownerRangeCache.keys().next().value);
  try {
    entry.items = await promise;
    return entry.items;
  } catch (error) {
    if (ownerRangeCache.get(key) === entry) ownerRangeCache.delete(key);
    throw error;
  }
}

async function loadData(version, options) {
  const globalConsultation = canReadGlobally(currentProfile);
  const owner = isAdmin(currentProfile);
  const inventory = () => withPlannerReadDeadline(async () => {
    const items = (await listScopedProperties(currentProfile, { includeInactive: globalConsultation }))
      .filter(item => canAccessProperty(currentProfile, item) &&
        (globalConsultation || item.empresa_id === currentProfile.empresa_id));
    const entries = await Promise.all(items.map(async property => [
      property.id, await listUnitsByProperty(property.id, { includeInactive: true })
    ]));
    return { items, entries };
  });
  if (owner && !ownerInventoryPromise) {
    const pending = inventory().then(data => {
      if (ownerInventoryPromise === pending) ownerInventoryData = data;
      return data;
    }).catch(error => {
      if (ownerInventoryPromise === pending) ownerInventoryPromise = null;
      throw error;
    });
    ownerInventoryPromise = pending;
  }
  const [allReservations, { items, entries: unitsEntries }] = await Promise.all([
    owner ? getOwnerReservationWindow(isBookingList()
      ? {startISO:dateToISO(new Date()), endISO:'9999-12-31'}
      : ownerReservationWindow()) : withPlannerReadDeadline(() => listScopedReservations(currentProfile)),
    owner ? ownerInventoryPromise : inventory()
  ]);
  if (version !== plannerLoadVersion) return;
  bookingHasHistory = !owner;
  bookingHistoryRequest = ownerFallback?.expires > Date.now() ? ownerFallback.promise : null;
  renderDashboardData(allReservations, { items, entries: unitsEntries }, options);
}

function renderDashboardData(allReservations, { items, entries: unitsEntries }, options) {
  const globalConsultation = canReadGlobally(currentProfile);
  const owner = isAdmin(currentProfile);
  properties = items;
  unitsCache.clear();
  unitsEntries.forEach(([propertyId, units]) => unitsCache.set(propertyId, units));

  const visiblePropertyIds = new Set(properties.map(item => item.id));
  reservations = globalConsultation ? allReservations : allReservations.filter(item =>
    item.empresa_id === currentProfile.empresa_id &&
    canAccessReservation(currentProfile, item) && visiblePropertyIds.has(item.propiedad_id));

  dashboardDataReady = true;
  if (owner && dashboardView === 'inicio') {
    ownerHome.update({
      summary:summarizeProperties(), reservations, units:unitsCache,
      now:new Date(), updatedAt:options?.updatedAt || new Date()
    });
  } else if (!owner) {
    const summary = summarizeProperties();
    calculateKPIs(summary);
    renderOverviewDetails(summary);
  }
  applyFilters(options);
  configureDashboardMode();
}

async function refreshPlanner(errorMessage = 'No pudimos cargar las reservas.', options = {}) {
  const version = ++plannerLoadVersion;
  const feedback = qs('#plannerLoadFeedback');
  const retry = qs('#plannerRetry');
  if (retry) retry.hidden = true;
  try {
    const owner = isAdmin(currentProfile);
    const range = owner && !isBookingList() && ownerReservationWindow();
    const cached = range && findOwnerReservationWindow(range);
    if (cached?.items && ownerInventoryData) {
      // Render the requested view from fresh local data without hiding it
      // or showing a loading message between two taps on the menu.
      renderDashboardData(cached.items.filter(item => withinOwnerWindow(item, range)), ownerInventoryData, {
        ...options, updatedAt:new Date(cached.expires - OWNER_CACHE_MS)
      });
    } else {
      if (owner && !(options.refreshHome && dashboardDataReady && ownerHome.day() === dateToISO(new Date()))) {
        dashboardDataReady = false;
        updateDashboardContent();
      }
      if (feedback) feedback.textContent = options.refreshHome ? 'Actualizando…' : 'Cargando reservas…';
      await loadData(version, options);
    }
    if (version !== plannerLoadVersion) return;
    if (feedback) feedback.textContent = '';
  } catch (error) {
    if (version !== plannerLoadVersion) return;
    console.error('[MiAlojamiento] Error al cargar el planning:', error);
    const timedOut = error?.code === 'planner-read-timeout';
    const initialError = errorMessage === 'No pudimos cargar las reservas.';
    if (feedback) feedback.textContent = timedOut && initialError
      ? 'Tardó demasiado en cargar las reservas. Probá de nuevo.'
      : errorMessage;
    if (retry) {
      retry.onclick = () => refreshPlanner(errorMessage, options);
      retry.hidden = false;
    }
  }
}

function updateCalendarPeriod(options) {
  if (isAdmin(currentProfile) && dashboardView === 'calendario') {
    return refreshPlanner(undefined, options);
  }
  applyFilters(options);
}

function handleDashboardNavigation() {
  closePlannerReservationDetail();
  const previous = dashboardView;
  configureDashboardMode();
  if (isAdmin(currentProfile) && (previous !== dashboardView || dashboardView === 'calendario')) void refreshPlanner();
}

async function handleDeleteReservation(reservationId, clientName = '', onCancelled) {
  if (!reservationId || !canCreateReservations(currentProfile)) return;

  if (!await confirmAppAction({title:'Cancelar reserva', message:`Se cancelará la reserva de ${clientName || 'este cliente'}, conservando su historial.`, confirmLabel:'Cancelar reserva', cancelLabel:'Conservar reserva', danger:true})) {
    return;
  }

  try {
    await deleteReservationWithLocks(reservationId,reservations.find(r=>r.id===reservationId),qs('#cancelNote')?.value.trim()||'',currentProfile.nombre||currentProfile.email);
  } catch (error) {
    showToast(error.message || 'No se pudo cancelar la reserva.', 'error', 'Error');
    return;
  }
  onCancelled?.();
  showToast('La reserva fue cancelada. Se conserva su historial.', 'success', 'Reserva cancelada');
  ownerRangeCache.clear();
  ownerFallback = null;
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
    applyFilters();
    syncFilterControls();
  });
}
function closePlannerReservationDetail() {
  const modal = qs('#plannerReservationDetail');
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  modal.innerHTML = '';
  for (const [element, previous] of reservationDetailInert) element.inert = previous;
  reservationDetailInert = [];
  document.body.classList.remove('planner-reservation-detail-open');
  const triggerId = modal.dataset.returnTo;
  if (!reservationDetailTrigger?.isConnected && dashboardView === 'inicio' && triggerId) {
    reservationDetailTrigger = [...document.querySelectorAll('[data-home-id]')]
      .find(link => link.dataset.homeId === triggerId && !link.closest('details:not([open])')) || qs('#ownerRefresh');
  }
  if (reservationDetailTrigger?.isConnected) {
    reservationDetailTrigger.focus();
  } else if (triggerId) {
    [...document.querySelectorAll('[data-reservation-detail]')]
      .find(button => button.dataset.reservationDetail === triggerId)?.focus();
  }
  dismissReservationPreview();
  delete modal.dataset.returnTo;
  reservationDetailTrigger = null;
}

function openPlannerReservationDetail(reservationId) {
  dismissReservationPreview();
  const item = reservations.find(reservation => reservation.id === reservationId);
  const modal = qs('#plannerReservationDetail');
  if (!item || !modal || !modal.hidden) return;
  const room = isAdmin(currentProfile) && unitsCache.get(item.propiedad_id)?.find(unit=>unit.id === item.unidad_id);
  const status = item.estado || 'pendiente';
  const statusLabel = escapeHtml(status.charAt(0).toLocaleUpperCase('es-AR') + status.slice(1));
  const client = escapeHtml(item.cliente || 'Reserva');
  const canCancel = canCreateReservations(currentProfile) && item.estado !== 'cancelada';
  const owner = isAdmin(currentProfile);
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
      <span class="planner-reservation-detail-status status-${reservationStatusClass(item.estado)}">${statusLabel}</span>
      <dl class="planner-reservation-detail-grid">
        <div><dt>Alojamiento</dt><dd>${escapeHtml(item.propiedad_nombre || properties.find(property => property.id === item.propiedad_id)?.nombre || '—')}</dd></div>
        <div><dt>Habitación</dt><dd>${escapeHtml(item.unidad_nombre || item.unidad || room?.nombre || room?.codigo || '—')}</dd></div>
        <div><dt>${isAdmin(currentProfile) ? 'Entrada' : 'Check-in'}</dt><dd>${escapeHtml(formatDate(item.fecha_inicio))}</dd></div>
        <div><dt>${isAdmin(currentProfile) ? 'Salida' : 'Check-out'}</dt><dd>${escapeHtml(formatDate(item.fecha_fin))}</dd></div>
        <div><dt>Noches</dt><dd>${(Date.parse(item.fecha_fin)-Date.parse(item.fecha_inicio))/86400000}</dd></div>
        <div><dt>Código</dt><dd>${escapeHtml(item.id)}</dd></div>
        ${blockedStay(item)?'':`<div><dt>Huéspedes</dt><dd>${escapeHtml(party(item))}</dd></div>
        <div><dt>Contacto</dt><dd>${escapeHtml([item.telefono,item.correo].filter(Boolean).join(' · ')||'—')}</dd></div>
        <div class="detail-payment"><dt>Total</dt><dd>${cash(item.total)}</dd></div><div class="detail-payment"><dt>Recibido</dt><dd>${item.pagado==null?'Sin registrar':cash(item.pagado)} ${escapeHtml(item.medio||'')}</dd></div>
        <div class="detail-payment detail-balance"><dt>Saldo</dt><dd>${balanceLabel(item)}</dd></div>`}
        ${[["Procedencia",item.origen],["Valor por noche",item.tarifa?cash(item.tarifa):""],["Notas",item.observaciones],["Motivo",item.motivo]].filter(([,v])=>v).map(([label,value])=>`<div class="full"><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}
      </dl>
       ${canCancel?'<details class="cancelNote"><summary>Motivo de cancelación (opcional)</summary><input id="cancelNote" aria-label="Motivo de cancelación" maxlength="240"></details>':''}
      <div class="planner-reservation-detail-actions">
        ${/^\+?[\d ()-]{7,24}$/.test(item.telefono||'')?`<a class="btn-ghost" target="_blank" rel="noopener noreferrer" href="https://wa.me/${item.telefono.replace(/\D/g,'')}">WhatsApp</a>`:''}
        <a class="btn" href="nueva_reserva.html?id=${encodeURIComponent(item.id)}">${owner ? 'Editar reserva' : isSoporte(currentProfile) ? 'Ver / notas' : 'Ver / editar'}</a>
        ${canCancel ? `<button type="button" class="btn-ghost planning-detail-cancel" data-cancel-detail-reservation="${escapeHtml(item.id)}" data-cliente="${client}">Cancelar reserva</button>` : ''}
      </div>
    </section>
  `;
  modal.hidden = false;
  reservationDetailInert = [...document.body.children]
    .filter(el => el !== modal && !el.matches('script, style, link, #toastWrap'))
    .map(el => [el, el.inert]);
  for (const [element] of reservationDetailInert) element.inert = true;
  document.body.classList.add('planner-reservation-detail-open');
  modal.querySelector('.planner-reservation-detail-close')?.focus();
}

function reservationPreviewMarkup(reservationId) {
  const item = reservations.find(reservation => reservation.id === reservationId);
  if (!item || !canAccessReservation(currentProfile, item) || !qs('#plannerReservationDetail')?.hidden) return '';
  const property = item.propiedad_nombre || properties.find(prop => prop.id === item.propiedad_id)?.nombre || '—';
  const unit = item.unidad_id ? unitsCache.get(item.propiedad_id)?.find(row => row.id === item.unidad_id) : null;
  const details = [
    ['Alojamiento', property],
    ['Habitación', item.unidad_nombre || item.unidad || unit?.nombre || unit?.codigo || '—'],
    [isAdmin(currentProfile) ? 'Entrada' : 'Check-in', formatDate(item.fecha_inicio)],
    [isAdmin(currentProfile) ? 'Salida' : 'Check-out', formatDate(item.fecha_fin)],
    ['Huéspedes', item.huespedes ?? '—'],
  ];
  return `
    <header class="planner-reservation-preview-heading">
      <span class="planner-reservation-detail-eyebrow">Vista rápida de reserva</span>
      <strong>${escapeHtml(item.cliente || 'Reserva')}</strong>
      <span class="planner-reservation-detail-status status-${reservationStatusClass(item.estado)}">${escapeHtml(item.estado || 'pendiente')}</span>
    </header>
    <dl class="planner-reservation-preview-grid">${details.map(([label, value]) =>
      `<div><dt>${label}</dt><dd>${escapeHtml(String(value))}</dd></div>`).join('')}</dl>
    <p class="planner-reservation-preview-hint">Seleccioná la reserva para abrir el detalle</p>
  `;
}

function bindPlannerReservationDetails() {
  const modal = qs('#plannerReservationDetail');
  const board = qs('#planningBoard');
  const card = qs('#plannerReservationPreview');
  if (board && card) dismissReservationPreview = bindReservationPreview({ board, card, render: reservationPreviewMarkup });
  board?.addEventListener('click', event => {
    const openButton = event.target.closest('[data-reservation-detail]');
    if (openButton) {
      reservationDetailTrigger = openButton;
      openPlannerReservationDetail(openButton.dataset.reservationDetail);
    }
  });
  board?.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const openButton = event.target.closest('[data-reservation-detail]');
    if (!openButton) return;
    event.preventDefault();
    reservationDetailTrigger = openButton;
    openPlannerReservationDetail(openButton.dataset.reservationDetail);
  });
  modal?.addEventListener('click', async event => {
    if (event.target.closest('[data-close-reservation-detail]')) {
      closePlannerReservationDetail();
      return;
    }
    const cancel = event.target.closest('[data-cancel-detail-reservation]');
    if (cancel && !cancel.disabled) {
      cancel.disabled = true;
      try {
        await handleDeleteReservation(cancel.dataset.cancelDetailReservation, cancel.dataset.cliente, () => {
          if (modal.contains(cancel)) closePlannerReservationDetail();
        });
      } finally {
        if (cancel.isConnected) {
          cancel.disabled = false;
          if (!modal.hidden && document.activeElement === document.body) cancel.focus();
        }
      }
    }
  });
  document.addEventListener('keydown', event => {
    if (!modal || modal.hidden || document.querySelector('#dpAppDialog[open]')) return;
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

const PLANNER_PERIOD_NAMES = {month:'Mes',week:'Semana',day:'Día'};

function selectablePlannerProperties() {
  // Los filtros de huéspedes/estados no pueden sacar alojamientos activos del selector.
  return properties.filter(property => property.activo || property.id === activePlannerPropertyId ||
    plannerGroups.some(group => group.property.id === property.id));
}

function mobilePlannerEnabled() {
  return isSmallMobile() && qs('#dashboardCalendarContent')?.dataset.mobileFlow === 'ready';
}

function plannerScopeName(global, id = activePlannerPropertyId) {
  if (global) return isAdmin(currentProfile) ? 'Mis alojamientos' : 'Todos los alojamientos';
  return properties.find(property => property.id === id)?.nombre || 'Por alojamiento';
}

function syncMobilePlannerCurrent(global) {
  const change = qs('#mobilePlannerChangeProperty');
  const summary = qs('#mobilePlannerCurrent');
  const scope = qs('#mobilePlannerScopeName');
  const parts = [plannerScopeName(global), PLANNER_PERIOD_NAMES[calendarView],
    activeFiltersExist() ? 'Filtros activos' : ''].filter(Boolean);
  const canChange = selectablePlannerProperties().length + Number(canUsePlannerOverview()) >= 2;
  change.hidden = !canChange;
  summary.hidden = canChange;
  summary.textContent = parts.join(' · ');
  scope.textContent = summary.textContent;
}

function mobilePlannerChoice(name, value, label, checked) {
  return `<label><input type="radio" name="${name}" value="${escapeHtml(value)}"${checked ? ' checked' : ''}><span>${escapeHtml(label)}</span></label>`;
}

function bindMobilePlannerCriteria() {
  const calendar = qs('#dashboardCalendarContent');
  const dialog = qs('#mobilePlannerCriteria');
  if (typeof dialog?.showModal !== 'function') return;
  calendar.dataset.mobileFlow = 'ready';
  const trigger = qs('#mobilePlannerOpen');
  const options = qs('#mobilePlannerOptions');
  const propertyStep = qs('#mobilePlannerPropertyStep');
  const title = qs('#mobilePlannerTitle');
  const propertyList = qs('#mobilePlannerProperties');
  const statusList = qs('#mobilePlannerStatuses');
  const search = qs('#mobilePlannerSearch');
  const change = qs('#mobilePlannerChangeProperty');
  let draftProperty = '';
  let draftGlobal = false;

  const checked = name => qs(`input[name="${name}"]:checked`, dialog);
  const showStep = (changingProperty, focus = true) => {
    options.hidden = changingProperty;
    propertyStep.hidden = !changingProperty;
    qs('#mobilePlannerNext').hidden = !changingProperty;
    qs('#mobilePlannerApply').hidden = changingProperty;
    title.textContent = changingProperty ? 'Cambiar alojamiento' : 'Vista y filtros';
    if (focus) {
      qs('.mobile-planner-dialog-content', dialog).scrollTop = 0;
      title.focus();
    }
  };
  const renderSelection = () => {
    qs('#mobilePlannerDraftName').textContent = plannerScopeName(draftGlobal,draftProperty);
  };
  const openDialog = (changingProperty) => {
    if (!mobilePlannerEnabled() || dialog.open) return;
    dismissReservationPreview();
    const available = selectablePlannerProperties();
    draftGlobal = showsGlobalPlanner();
    draftProperty = activePlannerPropertyId || available[0]?.id || '';

    if (changingProperty) {
      const name = 'mobilePlannerProperty';
      propertyList.innerHTML = (canUsePlannerOverview() ? mobilePlannerChoice(name,'',plannerScopeName(true),draftGlobal) : '') +
        available.map(property => mobilePlannerChoice(name,property.id,property.nombre || 'Alojamiento',
          !draftGlobal && property.id === draftProperty)).join('');
    } else {
      renderSelection();
      for (const radio of dialog.querySelectorAll('[name="mobilePlannerPeriod"]')) radio.checked = radio.value === calendarView;
      const status = qs('#filtroEstado');
      statusList.innerHTML = [...status.options].map(option => {
        const label = option.textContent.trim();
        return mobilePlannerChoice('mobilePlannerStatus',option.value,
          label.charAt(0).toLocaleUpperCase('es-AR') + label.slice(1),option.value === status.value);
      }).join('');
      search.value = qs('#filtroTexto').value;
      qs('#mobilePlannerFilterOptions').open = activeFiltersExist();
    }
    showStep(changingProperty,false);
    dialog.showModal();
    qs('.mobile-planner-dialog-content', dialog).scrollTop = 0;
    title.focus();
  };
  trigger.addEventListener('click', () => openDialog(false));
  change.addEventListener('click', () => openDialog(true));
  qs('#mobilePlannerNext').addEventListener('click', () => {
    const choice = checked('mobilePlannerProperty');
    if (!choice) return;
    plannerScope = !choice.value && canUsePlannerOverview() ? 'all' : 'property';
    if (choice.value && properties.some(property => property.id === choice.value)) activePlannerPropertyId = choice.value;
    dialog.close();
    applyFilters();
  });
  qs('#mobilePlannerCancel').addEventListener('click', () => dialog.close());
  qs('#mobilePlannerClear').addEventListener('click', () => {
    search.value = '';
    const all = qs('[name="mobilePlannerStatus"][value=""]',dialog);
    if (all) all.checked = true;
    qs('#mobilePlannerFilterOptions').open = false;
    qs('#mobilePlannerFilterOptions summary').focus();
  });
  qs('#mobilePlannerForm').addEventListener('submit', event => {
    event.preventDefault();
    if (!dialog.open || !propertyStep.hidden) return;
    const period = checked('mobilePlannerPeriod')?.value;
    if (!Object.hasOwn(PLANNER_PERIOD_NAMES, period)) return;
    const periodChanged = period !== calendarView;
    plannerViewTouchedByUser = true;
    calendarView = period;
    qs('#filtroTexto').value = search.value.trim();
    const status = qs('#filtroEstado');
    status.value = checked('mobilePlannerStatus')?.value || '';
    status.dispatchEvent(new status.ownerDocument.defaultView.Event('m3:sync'));
    syncFilterControls();
    dialog.close();
    if (periodChanged) {
      Promise.resolve(updateCalendarPeriod({revealToday:period === 'week'})).then(() => {
        if (mobilePlannerEnabled() && document.activeElement === document.body) trigger.focus();
      });
    } else {
      applyFilters();
      trigger.focus();
    }
  });
  dialog.addEventListener('close', () => {
    const restore = !propertyStep.hidden && !change.hidden ? change : trigger;
    if (mobilePlannerEnabled() && !dialog.open) restore.focus({preventScroll:true});
  });
}

function bindFilters() {
  setupPlannerFilterControls();
  const setPlannerScope = next => {
    if (!canUsePlannerOverview() || plannerScope === next) return;
    plannerScope = next;
    applyResponsiveDefaultView();
    applyFilters();
  };
  qs('#viewAllProperties')?.addEventListener('click', () => setPlannerScope('all'));
  qs('#viewByProperty')?.addEventListener('click', () => setPlannerScope('property'));
  let searchTimer;
  qs('#filtroTexto')?.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => { applyFilters(); syncFilterControls(); }, 150);
  });
  qs('#filtroEstado')?.addEventListener('change', () => { applyFilters(); syncFilterControls(); });
  qs('#calendarToday')?.addEventListener('click', () => {
    currentMonth = new Date();
    void updateCalendarPeriod({ revealToday: true });
  });

  qs('#calendarPrev')?.addEventListener('click', () => {
    currentMonth = calendarView === 'day'
      ? new Date(currentMonth.getFullYear(), currentMonth.getMonth(), currentMonth.getDate() - 1)
      : calendarView === 'week'
      ? new Date(currentMonth.getFullYear(), currentMonth.getMonth(), currentMonth.getDate() - 7)
      : new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1);
    void updateCalendarPeriod();
  });

  qs('#calendarNext')?.addEventListener('click', () => {
    currentMonth = calendarView === 'day'
      ? new Date(currentMonth.getFullYear(), currentMonth.getMonth(), currentMonth.getDate() + 1)
      : calendarView === 'week'
      ? new Date(currentMonth.getFullYear(), currentMonth.getMonth(), currentMonth.getDate() + 7)
      : new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1);
    void updateCalendarPeriod();
  });

  qs('#viewMonthBtn')?.addEventListener('click', () => {
    plannerViewTouchedByUser = true;
    calendarView = 'month';
    void updateCalendarPeriod();
  });

  qs('#viewWeekBtn')?.addEventListener('click', () => {
    plannerViewTouchedByUser = true;
    calendarView = 'week';
    void updateCalendarPeriod({ revealToday: true });
  });
  qs('#viewDayBtn')?.addEventListener('click', () => {
    plannerViewTouchedByUser = true;
    calendarView = 'day';
    void updateCalendarPeriod();
  });

  qs('#planningBoard')?.addEventListener('click', async (event) => {
    const dayButton = event.target.closest('[data-planner-day]');
    if (dayButton) {
      const [year, month, day] = dayButton.dataset.plannerDay.split('-').map(Number);
      currentMonth = new Date(year, month - 1, day);
      plannerViewTouchedByUser = true;
      calendarView = 'day';
      void updateCalendarPeriod();
      const focus = mobilePlannerEnabled() ? qs('#mobilePlannerOpen') : qs('#viewDayBtn');
      focus?.focus();
      return;
    }
  });
}

async function init() {
  primeSidebarFromCache('dashboard');
  currentProfile = await requireAuth({ pageKey: 'dashboard' });
  if (!currentProfile) return;
  plannerScope = canReadGlobally(currentProfile) ? 'all' : 'property';
  if (isAdmin(currentProfile)) {
    document.body.classList.add('owner-notebook');
    setupOwnerHome();
    qs('label[for="filtroTexto"]').textContent = 'Buscar por huésped o habitación';
    qs('#filtroTexto').placeholder = 'Ej.: Pérez o Habitación 2';
  }

  renderTopbar({
    title: 'Panel de reservas',
    subtitle: '',
    actionsHtml: `
      ${isSuperadmin(currentProfile) ? '<a class="btn-ghost dashboard-directory-photos" href="fotos_directorio.html">Fotos del directorio</a><a id="mobileDashboardActivity" class="btn-ghost" href="#actividad">Actividad</a>' : ''}
      <a id="quickNuevaReserva" hidden class="btn btn-compact topbar-dashboard-cta" href="nueva_reserva.html">Nueva reserva</a>
    `
  });

  bindBookingList();
  bindBookingReturn();
  configureDashboardMode();
  window.addEventListener('hashchange', handleDashboardNavigation);
  bindCommonActions();
  bindFilters();
  bindMobilePlannerCriteria();
  bindPlannerReservationDetails();
  bindPlannerPropertyNavigation();
  applyResponsiveDefaultView();

  let wasCompactPlanner = isSmallMobile();
  let wasCompactPropertyMonth = compactPropertyMonthMedia.matches;
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      const isCompactPlannerNow = isSmallMobile();
      const isCompactPropertyMonthNow = compactPropertyMonthMedia.matches;
      const crossedCompactBreakpoint = wasCompactPlanner !== isCompactPlannerNow || wasCompactPropertyMonth !== isCompactPropertyMonthNow;
      if (!isCompactPlannerNow && qs('#mobilePlannerCriteria')?.open) qs('#mobilePlannerCriteria').close();
      const previousView = calendarView;

      applyResponsiveDefaultView();
      wasCompactPlanner = isCompactPlannerNow;
      wasCompactPropertyMonth = isCompactPropertyMonthNow;

      if (crossedCompactBreakpoint || previousView !== calendarView) {
        void updateCalendarPeriod();
      }
    }, 120);
  });

  await refreshPlanner();
}

init();
