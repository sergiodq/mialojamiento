import {
  auth,
  authReady,
  db,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  writeBatch,
  runTransaction,
  onAuthStateChanged,
  signOut
} from './firebase-config.js';

export const APP_NAME = 'DondeParar';

export const ROLES = Object.freeze({
  SUPERADMIN: 'superadmin',
  SOPORTE: 'soporte',
  ADMIN: 'admin',
  RECEPCION: 'recepcion'
});

export const REGISTRATION_STATES = Object.freeze({
  PENDIENTE_AUTH: 'pendiente_auth',
  REQUIERE_RESET: 'requiere_reset',
  ACTIVO: 'activo'
});

export const RESERVATION_STATUSES = [
  'pendiente',
  'pendiente de pago',
  'confirmada',
  'bloqueada',
  'mantenimiento',
  'cancelada'
];

export const ACTIVE_RESERVATION_STATUSES = new Set([
  'pendiente',
  'pendiente de pago',
  'confirmada',
  'bloqueada',
  'mantenimiento'
]);

export const PROPERTY_TYPES = [
  'hotel',
  'apart hotel',
  'hostería',
  'cabaña',
  'departamento',
  'complejo'
];

export const UNIT_TYPES = [
  'single',
  'doble',
  'triple',
  'cuádruple',
  'suite',
  'departamento',
  'cabaña',
  'loft',
  'familiar'
];

export const GENERAL_AMENITIES = [
  'wifi',
  'estacionamiento',
  'pileta',
  'spa',
  'gimnasio',
  'aire acondicionado',
  'restaurante',
  'traslado',
  'lavandería'
];

export const UNIT_AMENITIES = [
  'wifi',
  'tv',
  'frigobar',
  'aire',
  'cocina',
  'microondas',
  'smart tv',
  'escritorio',
  'balcón',
  'baño privado',
  'caja fuerte',
  'blackout'
];

export const BED_OPTIONS = [
  '1 cama single',
  '2 camas single',
  '1 cama matrimonial',
  '1 cama queen',
  '1 cama king',
  '1 sofá cama',
  '1 cama cucheta',
  '2 camas matrimoniales'
];


const PROFILE_CACHE_KEY = 'mialojamiento_cached_profile';

function safeSessionGet(key) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSessionSet(key, value) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // no-op
  }
}

function safeSessionRemove(key) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // no-op
  }
}

export function sanitizeProfileForChrome(profile = {}) {
  if (!profile?.rol) return null;
  return {
    id: profile.id || '',
    uid: profile.uid || '',
    nombre: profile.nombre || 'Usuario',
    email: profile.email || '',
    rol: profile.rol || '',
    empresa_id: profile.empresa_id || '',
    empresa_nombre: (isAdmin(profile) || isRecepcion(profile)) && profile.empresa_id ? profile.empresa_nombre || '' : '',
    propiedad_id: profile.propiedad_id || '',
    propiedad_ids: Array.isArray(profile.propiedad_ids) ? profile.propiedad_ids : []
  };
}

export function cacheChromeProfile(profile) {
  const safeProfile = sanitizeProfileForChrome(profile);
  if (!safeProfile) return;
  safeSessionSet(PROFILE_CACHE_KEY, JSON.stringify(safeProfile));
}

export function readCachedChromeProfile() {
  const raw = safeSessionGet(PROFILE_CACHE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    safeSessionRemove(PROFILE_CACHE_KEY);
    return null;
  }
}

export function clearCachedChromeProfile() {
  safeSessionRemove(PROFILE_CACHE_KEY);
}

export function primeSidebarFromCache(pageKey = 'dashboard') {
  const cached = readCachedChromeProfile();
  if (!cached) return null;
  try {
    const session=JSON.parse(safeSessionGet('dp.session.v1'));
    const now=Date.now();
    if (!session || session.uid !== cached.uid || now >= session.started+28800000 || now >= session.activity+1800000) {
      clearCachedChromeProfile(); return null;
    }
  } catch { clearCachedChromeProfile(); return null; }
  renderSidebar(cached, pageKey);
  return cached;
}

export function qs(selector, root = document) {
  return root.querySelector(selector);
}

export function qsa(selector, root = document) {
  return [...root.querySelectorAll(selector)];
}

export function escapeHtml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function normalizeEmail(value = '') {
  return String(value || '').trim().toLowerCase();
}

export function normalizeText(value = '') {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replaceAll(/[\u0300-\u036f]/g, '')
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
}

export function uniqueStrings(values = []) {
  return [...new Set(values.filter(Boolean).map(v => String(v).trim()))];
}

export function generateInternalCode(prefix = 'ID') {
  const safePrefix = String(prefix || 'ID').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'ID';
  const timePart = Date.now().toString(36).slice(-5).toUpperCase();
  const randomPart = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${safePrefix}-${timePart}${randomPart}`;
}

export function toNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function formatCurrencyARS(value) {
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'ARS',
    maximumFractionDigits: 0
  }).format(toNumber(value, 0));
}

export function formatDate(value) {
  if (!value) return '—';
  const [year, month, day] = String(value).split('-');
  if (!year || !month || !day) return String(value);
  return `${day}/${month}/${year}`;
}

export function formatDateTime(value) {
  if (!value) return '—';
  try {
    const date = value.toDate ? value.toDate() : new Date(value);
    return new Intl.DateTimeFormat('es-AR', {
      dateStyle: 'short',
      timeStyle: 'short'
    }).format(date);
  } catch {
    return String(value);
  }
}

export function todayISO() {
  const now = new Date();
  const year = now.getFullYear();
  const month = `${now.getMonth() + 1}`.padStart(2, '0');
  const day = `${now.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysISO(isoDate, amount) {
  const date = new Date(`${isoDate}T00:00:00`);
  date.setDate(date.getDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function dateRangeNights(startISO, endISO) {
  const dates = [];
  if (!startISO || !endISO) return dates;
  let cursor = startISO;
  while (cursor < endISO) {
    dates.push(cursor);
    cursor = addDaysISO(cursor, 1);
  }
  return dates;
}

export function overlaps(startA, endA, startB, endB) {
  return startA < endB && startB < endA;
}

export function ensureToastWrap() {
  let wrap = qs('#toastWrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'toastWrap';
    wrap.className = 'toast-wrap';
    document.body.appendChild(wrap);
  }
  return wrap;
}

export function showToast(message, type = 'success', title = '') {
  const wrap = ensureToastWrap();
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.innerHTML = `
    ${title ? `<div class="toast-title">${escapeHtml(title)}</div>` : ''}
    <div>${escapeHtml(message)}</div>
  `;
  wrap.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(8px)';
    toast.style.transition = '0.25s ease';
    setTimeout(() => toast.remove(), 260);
  }, 3600);
}

export function setFeedback(container, message = '', type = 'info') {
  if (!container) return;
  if (!message) {
    container.innerHTML = '';
    return;
  }
  container.innerHTML = `<div class="callout ${escapeHtml(type)}">${escapeHtml(message)}</div>`;
}

export function setButtonLoading(button, isLoading, loadingText = 'Guardando...') {
  if (!button) return;
  if (isLoading) {
    button.dataset.originalText = button.innerHTML;
    button.disabled = true;
    button.innerHTML = loadingText;
  } else {
    button.disabled = false;
    if (button.dataset.originalText) button.innerHTML = button.dataset.originalText;
  }
}

export function renderCheckboxChips(container, values, selectedValues = [], inputName = 'items') {
  if (!container) return;
  const selectedSet = new Set((selectedValues || []).map(v => String(v).trim()));
  container.innerHTML = values
    .map(
      (value) => `
        <label class="checkbox-chip">
          <input type="checkbox" name="${escapeHtml(inputName)}" value="${escapeHtml(value)}" ${selectedSet.has(value) ? 'checked' : ''}>
          <span>${escapeHtml(value)}</span>
        </label>
      `
    )
    .join('');
}

export function getCheckedValues(container) {
  return uniqueStrings(qsa('input[type="checkbox"]:checked', container).map((input) => input.value));
}

export function getMultiSelectValues(select) {
  if (!select) return [];
  return [...select.selectedOptions].map(option => option.value).filter(Boolean);
}

export function fillMultiSelect(select, values = []) {
  const valueSet = new Set(values);
  [...select.options].forEach((option) => {
    option.selected = valueSet.has(option.value);
  });
}

export function renderStatusBadge(status = '') {
  const normalized = normalizeText(status);
  return `<span class="status-badge status-${normalized}">${escapeHtml(status || '—')}</span>`;
}

export function ensureArray(value) {
  if (Array.isArray(value)) return value;
  if (value == null || value === '') return [];
  return [value];
}

export function normalizeUserDoc(raw = {}, id = '') {
  const email = normalizeEmail(raw.email);
  const propiedadIds = uniqueStrings([
    ...ensureArray(raw.propiedad_ids),
    raw.propiedad_id || ''
  ]);

  return {
    id,
    nombre: raw.nombre || '',
    email,
    email_normalizado: raw.email_normalizado || email,
    rol: raw.rol || ROLES.RECEPCION,
    activo: raw.activo !== false,
    eliminado: raw.eliminado === true,
    uid: raw.uid || '',
    estado_registro: raw.estado_registro || (raw.uid ? REGISTRATION_STATES.ACTIVO : REGISTRATION_STATES.PENDIENTE_AUTH),
    empresa_id: raw.empresa_id || '',
    propiedad_id: raw.propiedad_id || '',
    propiedad_ids: propiedadIds,
    created_at: raw.created_at || null,
    updated_at: raw.updated_at || null,
    creado_por: raw.creado_por || '',
    actualizado_por: raw.actualizado_por || '',
    eliminado_at: raw.eliminado_at || null,
    eliminado_por: raw.eliminado_por || ''
  };
}

export function normalizePropertyDoc(raw = {}, id = '') {
  // Older records could store the same service only in the checklist.
  const amenities = uniqueStrings(raw.comodidades_generales || []);
  const legacy = new Set(amenities.map(normalizeText));
  const separate = ['recepcion-24h','recepcion-24-horas','desayuno','incluye-desayuno','pet-friendly','admite-mascotas'];
  return {
    id,
    nombre: raw.nombre || '',
    codigo: raw.codigo || '',
    codigo_normalizado: raw.codigo_normalizado || normalizeText(raw.codigo || ''),
    tipo: raw.tipo || '',
    pais: raw.pais || 'Argentina',
    provincia: raw.provincia || '',
    ciudad: raw.ciudad || '',
    codigo_postal: raw.codigo_postal || '',
    direccion: raw.direccion || '',
    descripcion: raw.descripcion || '',
    activo_operativo: raw.activo !== false,
    estado_administrativo: raw.estado_administrativo || 'normal',
    activo: raw.activo !== false && (!raw.estado_administrativo || raw.estado_administrativo === 'normal'),
    empresa_id: raw.empresa_id || '',
    check_in: raw.check_in || '14:00',
    check_out: raw.check_out || '10:00',
    recepcion_24h: raw.recepcion_24h === true || legacy.has('recepcion-24h') || legacy.has('recepcion-24-horas'),
    horario_recepcion_desde: raw.horario_recepcion_desde || '08:00',
    horario_recepcion_hasta: raw.horario_recepcion_hasta || '22:00',
    telefono: raw.telefono || '',
    email_contacto: raw.email_contacto || '',
    incluye_desayuno: raw.incluye_desayuno === true || legacy.has('desayuno') || legacy.has('incluye-desayuno'),
    admite_mascotas: raw.admite_mascotas === true || legacy.has('pet-friendly') || legacy.has('admite-mascotas'),
    politica_cancelacion: raw.politica_cancelacion || '',
    observaciones_internas: raw.observaciones_internas || '',
    whatsapp: raw.whatsapp || '',
    mostrar_contacto: raw.mostrar_contacto === true,
    latitud: raw.latitud ?? '', longitud: raw.longitud ?? '',
    galeria: Array.isArray(raw.galeria) ? raw.galeria : [],
    revision: raw.revision || '',
    comodidades_generales: amenities.filter(value => !separate.includes(normalizeText(value))),
    created_at: raw.created_at || null,
    updated_at: raw.updated_at || null,
    creado_por: raw.creado_por || '',
    actualizado_por: raw.actualizado_por || ''
  };
}

export function normalizeUnitDoc(raw = {}, id = '') {
  return {
    id,
    codigo: raw.codigo || '',
    nombre: raw.nombre || '',
    tipo_unidad: raw.tipo_unidad || '',
    capacidad_max: toNumber(raw.capacidad_max, 0),
    capacidad_adultos: toNumber(raw.max_adultos ?? raw.capacidad_adultos,0),
    capacidad_ninos: toNumber(raw.max_ninos ?? raw.capacidad_ninos,0),
    limites: raw.max_adultos != null && raw.max_ninos != null,
    numero: raw.numero || '', sector:raw.sector || '', superficie:raw.superficie ?? '',
    descripcion:raw.descripcion || '', notas:raw.notas || '', revision:raw.revision || '',
    distribucion: raw.distribucion || null,
    galeria:Array.isArray(raw.galeria)?raw.galeria:[],
    camas: uniqueStrings(raw.camas || []),
    comodidades: uniqueStrings(raw.comodidades || []),
    activa: raw.activa !== false,
    created_at: raw.created_at || null,
    updated_at: raw.updated_at || null,
    creado_por: raw.creado_por || '',
    actualizado_por: raw.actualizado_por || ''
  };
}

export function computeUnidadKey(reserva = {}) {
  if (reserva.unidad_id) return String(reserva.unidad_id);
  return normalizeText(reserva.unidad || reserva.unidad_nombre || 'unidad-manual');
}

export function normalizeReservationDoc(raw = {}, id = '') {
  const fechaInicio = raw.fecha_inicio || '';
  const fechaFin = raw.fecha_fin || '';
  const unidad = raw.unidad || raw.unidad_nombre || '';
  const unidadId = raw.unidad_id || '';
  const unidadKey = raw.unidad_key || (unidadId ? unidadId : normalizeText(unidad || 'unidad-manual'));

  return {
    id,
    telefono: raw.telefono || '', correo:raw.correo || '', documento:raw.documento || '', origen:raw.origen || '',
    tarifa:toNumber(raw.tarifa,0), pagado:raw.pagado==null?null:toNumber(raw.pagado,0), medio:raw.medio || '',
    historial:Array.isArray(raw.historial)?raw.historial:[],
    motivo:raw.motivo || '',
    cliente: raw.cliente || '',
    propiedad_id: raw.propiedad_id || '',
    propiedad_nombre: raw.propiedad_nombre || '',
    unidad_id: unidadId,
    unidad,
    unidad_nombre: raw.unidad_nombre || unidad,
    unidad_key: unidadKey,
    capacidad_unidad: toNumber(raw.capacidad_unidad, 0),
    fecha_inicio: fechaInicio,
    fecha_fin: fechaFin,
    estado: raw.estado || 'pendiente',
    huespedes: toNumber(raw.huespedes, 1),
    ninos: raw.ninos ?? null,
    total: toNumber(raw.total, 0),
    observaciones: raw.observaciones || '',
    empresa_id: raw.empresa_id || '',
    created_at: raw.created_at || null,
    updated_at: raw.updated_at || null,
    creado_por: raw.creado_por || '',
    actualizado_por: raw.actualizado_por || '',
    creado_por_nombre: raw.creado_por_nombre || '',
    actualizado_por_nombre: raw.actualizado_por_nombre || ''
  };
}

export function isSuperadmin(profile) {
  return profile?.rol === ROLES.SUPERADMIN;
}

export function isAdmin(profile) {
  return profile?.rol === ROLES.ADMIN;
}

export function isRecepcion(profile) {
  return profile?.rol === ROLES.RECEPCION;
}

export function isSoporte(profile) {
  return profile?.rol === ROLES.SOPORTE;
}

export function canReadGlobally(profile) {
  return isSuperadmin(profile) || isSoporte(profile);
}

export function canReadUsers(profile) {
  return canReadGlobally(profile) || isAdmin(profile);
}

export function canReadProperties(profile) {
  return canReadGlobally(profile) || isAdmin(profile);
}

export const SUPPORT_FIELDS = Object.freeze({
  reservas: Object.freeze(['observaciones']),
  propiedades: Object.freeze([])
});

export function buildSupportPatch(actor, collectionName, changes) {
  if (!isSoporte(actor) || !actor.uid) throw new Error('No tenés permisos para esta operación.');
  const allowed = SUPPORT_FIELDS[collectionName];
  if (!allowed || !Object.keys(changes).length || Object.keys(changes).some(key => !allowed.includes(key))) {
    throw new Error('La modificación incluye campos no permitidos para soporte.');
  }
  for (const [key, value] of Object.entries(changes)) {
    if (typeof value !== 'string') throw new Error('Los campos de soporte deben ser texto.');
    if (value.length > (key.startsWith('observaciones') ? 10000 : 320)) throw new Error('El texto es demasiado largo.');
  }
  return { ...changes, updated_at: serverTimestamp(), actualizado_por: actor.uid };
}

export function canManageUsers(profile) {
  return isSuperadmin(profile) || isAdmin(profile);
}

export function canManageProperties(profile, property = null) {
  return isAdmin(profile) && (!property || (profile.empresa_id === property.empresa_id &&
    (!property.estado_administrativo || property.estado_administrativo === 'normal')));
}

export function propertyStatusLabel(property) {
  return ({suspendido:'Suspendido',archivado:'Archivado',retirado:'Retirado definitivamente'})[property.estado_administrativo] ||
    (property.empresa_suspendida ? 'Empresa suspendida' : property.activo ? 'Activa' : 'Inactiva');
}

export function propertyAdministrativeActions(profile, property) {
  if (!profile || !property) return [];
  const state = property.estado_administrativo || 'normal';
  if (isSuperadmin(profile)) return ({
    normal:['suspendido','archivado'], suspendido:['normal','archivado'], archivado:['retirado']
  })[state] || [];
  if (canManageProperties(profile, property) && !property.activo) return ['archivado'];
  return [];
}

export async function changePropertyAdministrativeState(profile, property, next) {
  if (!profile?.uid || !propertyAdministrativeActions(profile, property).includes(next)) throw new Error('No tenés permiso para cambiar ese estado.');
  if (next === 'archivado' || next === 'retirado') {
    const reservations = await listReservationsForAvailability(profile, property.id, {requireFresh:true});
    if (reservations.some(item => ACTIVE_RESERVATION_STATUSES.has(item.estado) && (!item.fecha_fin || item.fecha_fin > todayISO()))) {
      throw new Error('Hay reservas o bloqueos vigentes o futuros. Resolvelos antes de continuar.');
    }
  }
  await updateDoc(doc(db,'propiedades',property.id), {
    estado_administrativo:next, estado_administrativo_por:profile.uid, estado_administrativo_fecha:serverTimestamp()
  });
}

export function canCreateReservations(profile) {
  return isSuperadmin(profile) || isAdmin(profile) || isRecepcion(profile);
}

export function canManageTargetUser(actor, target) {
  if (!actor || !target) return false;
  if (isSuperadmin(actor)) return true;
  if (!isAdmin(actor)) return false;
  if ([ROLES.SUPERADMIN, ROLES.SOPORTE].includes(target.rol)) return false;
  return actor.empresa_id && actor.empresa_id === target.empresa_id;
}

export function canAccessProperty(profile, propiedad) {
  if (!profile || !propiedad) return false;
  if (canReadGlobally(profile)) return true;
  if (isAdmin(profile)) return profile.empresa_id === propiedad.empresa_id;
  if (!isRecepcion(profile)) return false;
  const allowed = new Set(profile.propiedad_ids || []);
  return profile.empresa_id === propiedad.empresa_id && allowed.has(propiedad.id);
}

export function canAccessReservation(profile, reserva) {
  if (!profile || !reserva) return false;
  if (canReadGlobally(profile)) return true;
  if (isAdmin(profile)) return profile.empresa_id === reserva.empresa_id;
  if (!isRecepcion(profile)) return false;
  const allowed = new Set(profile.propiedad_ids || []);
  return profile.empresa_id === reserva.empresa_id && allowed.has(reserva.propiedad_id);
}

export function getNavItems(profile) {
  return [
    { key: 'dashboard', label: 'Inicio', href: 'dashboard.html#inicio', show: true, icon: '⌂' },
    { key: 'usuarios', label: 'Usuarios', href: 'usuarios.html', show: canReadUsers(profile), icon: 'U' },
    { key: 'propiedades', label: 'Alojamientos', href: 'propiedades.html', show: canReadProperties(profile), icon: 'P' },
    { key: 'reservas', label: 'Reservas', href: 'dashboard.html#reservas', show: canCreateReservations(profile), icon: 'R' }
  ].filter(item => item.show);
}

function companyChromeLabel(profile) {
  if (!(isAdmin(profile) || isRecepcion(profile))) return '';
  if (!profile.empresa_id) return 'Sin empresa asignada';
  return typeof profile.empresa_nombre === 'string' && profile.empresa_nombre.trim()
    ? profile.empresa_nombre.trim() : 'Empresa asignada';
}

let chromeCompanyLabel = '';

export function renderSidebar(profile, currentPage = 'dashboard') {
  chromeCompanyLabel = companyChromeLabel(profile);
  const container = qs('#sidebar');
  if (!container) return;
  document.body.classList.toggle('owner-app', isAdmin(profile));

  const activeKey = currentPage === 'nueva-reserva' ? 'reservas' : currentPage;
  const navItems = getNavItems(profile)
    .map((item) => `
      <a class="nav-link ${item.key === activeKey ? 'active' : ''}" href="${item.href}" data-nav-key="${item.key}">
        <span class="nav-icon">${item.icon}</span>
        <span>${escapeHtml(item.label)}</span>
      </a>
    `)
    .join('');

  container.innerHTML = `
    <button type="button" class="sidebar-close-btn" data-sidebar-close aria-label="Cerrar menú">×</button>

    <div class="brand">
      <div class="brand-badge">D</div>
      <div>
        <h1>${APP_NAME}</h1>
      </div>
    </div>

    <div class="nav-group">
      ${navItems}
    </div>

    <div class="sidebar-footer">
      <div class="sidebar-user">
        <strong>${escapeHtml(profile.nombre || 'Usuario')}</strong>
        <small>${escapeHtml(profile.email || '').replace('@', '<wbr>@')}</small><br>
        <small>Rol: ${escapeHtml(profile.rol || '—')}</small>
        ${chromeCompanyLabel ? `<br><small class="sidebar-user-company">Empresa: ${escapeHtml(chromeCompanyLabel)}</small>` : '<br><small>Acceso global</small>'}
      </div>
      <button id="btnLogoutSidebar" class="btn-ghost">Cerrar sesión</button>
    </div>
  `;

  setupResponsiveSidebarControls();
}

export function renderTopbar({ title, subtitle = '', actionsHtml = '' }) {
  const topbar = qs('#topbar');
  if (!topbar) return;
  topbar.innerHTML = `
    <div class="topbar-leading">
      <button type="button" class="mobile-sidebar-toggle" data-sidebar-open aria-label="Abrir menú">☰</button>
      <div class="title-block">
        ${chromeCompanyLabel ? `<span class="company-context-label">${escapeHtml(chromeCompanyLabel)}</span>` : ''}
        <h2>${escapeHtml(title)}</h2>
        ${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ''}
      </div>
    </div>
    <div class="topbar-actions">${actionsHtml}</div>
  `;

  setupResponsiveSidebarControls();
}

function setupResponsiveSidebarControls() {
  const body = document.body;
  if (!body) return;

  let backdrop = qs('.sidebar-backdrop');
  if (!backdrop) {
    backdrop = document.createElement('button');
    backdrop.type = 'button';
    backdrop.className = 'sidebar-backdrop';
    backdrop.setAttribute('aria-label', 'Cerrar menú');
    document.body.appendChild(backdrop);
  }

  const setSidebarExpanded = (expanded) => {
    qsa('[data-sidebar-open]').forEach((btn) => {
      btn.setAttribute('aria-expanded', String(expanded));
    });
  };
  const closeSidebar = () => {
    body.classList.remove('sidebar-open');
    setSidebarExpanded(false);
  };
  const openSidebar = () => {
    body.classList.add('sidebar-open');
    setSidebarExpanded(true);
    qs('[data-sidebar-close]')?.focus();
  };

  setSidebarExpanded(body.classList.contains('sidebar-open'));

  qsa('[data-sidebar-open]').forEach((btn) => {
    if (btn.dataset.sidebarBound === '1') return;
    btn.dataset.sidebarBound = '1';
    btn.addEventListener('click', openSidebar);
  });

  qsa('[data-sidebar-close]').forEach((btn) => {
    if (btn.dataset.sidebarBound === '1') return;
    btn.dataset.sidebarBound = '1';
    btn.addEventListener('click', closeSidebar);
  });

  if (backdrop.dataset.sidebarBound !== '1') {
    backdrop.dataset.sidebarBound = '1';
    backdrop.addEventListener('click', closeSidebar);
  }

  qsa('.nav-link', qs('#sidebar')).forEach((link) => {
    if (link.dataset.sidebarBound === '1') return;
    link.dataset.sidebarBound = '1';
    link.addEventListener('click', closeSidebar);
  });

  if (!window.__mialojamientoResponsiveSidebarResizeBound) {
    window.__mialojamientoResponsiveSidebarResizeBound = true;
    window.addEventListener('resize', () => {
      if (window.innerWidth > 1024) closeSidebar();
    });
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && body.classList.contains('sidebar-open')) {
        closeSidebar();
        qs('[data-sidebar-open]')?.focus();
      }
    });
  }
}

// Shared, asynchronous application dialog. Never approve actions when a modal cannot open.
export function showAppDialog({ title, message, confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', danger = false, copyValue = null } = {}) {
  const doc = document;
  if (!doc.body || doc.getElementById('dpAppDialog')) return Promise.resolve(false);
  const dialog = doc.createElement('dialog');
  dialog.id = 'dpAppDialog';
  dialog.className = 'dp-app-dialog';
  dialog.setAttribute('aria-labelledby', 'dpAppDialogTitle');
  dialog.setAttribute('aria-describedby', 'dpAppDialogMessage');
  dialog.setAttribute('aria-modal', 'true');
  dialog.innerHTML = `
    <div class="dp-app-dialog-content">
      <span class="dp-app-dialog-icon" aria-hidden="true"></span>
      <h2 id="dpAppDialogTitle"></h2>
      <p id="dpAppDialogMessage"></p>
      <label class="dp-app-dialog-copy" hidden>Enlace de activación<input id="dpAppDialogCopy" type="text" readonly></label>
      <div class="dp-app-dialog-actions">
        <button type="button" class="dp-dialog-button dp-dialog-cancel" id="dpAppDialogCancel"></button>
        <button type="button" class="dp-dialog-button dp-dialog-confirm" id="dpAppDialogConfirm"></button>
      </div>
    </div>`;
  const cancel = dialog.querySelector('#dpAppDialogCancel');
  const confirm = dialog.querySelector('#dpAppDialogConfirm');
  const input = dialog.querySelector('#dpAppDialogCopy');
  const icon = dialog.querySelector('.dp-app-dialog-icon');
  dialog.querySelector('#dpAppDialogTitle').textContent = title || 'Confirmar operación';
  dialog.querySelector('#dpAppDialogMessage').textContent = message || '';
  cancel.textContent = cancelLabel;
  confirm.textContent = confirmLabel;
  dialog.classList.toggle('is-destructive', danger);
  icon.innerHTML = danger
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.7 2.7 17a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 3.7a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 3.5h.01"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></svg>';
  if (copyValue !== null) {
    input.value = String(copyValue);
    input.closest('label').hidden = false;
    confirm.hidden = true;
    cancel.textContent = 'Cerrar';
  }
  if (typeof dialog.showModal !== 'function') {
    showToast('No pudimos abrir el cuadro de confirmación. Actualizá el navegador e intentá nuevamente.', 'error', 'Operación no realizada');
    return Promise.resolve(false);
  }
  const previousFocus = doc.activeElement;
  const previousSummary = previousFocus?.closest('details')?.querySelector('summary');
  return new Promise(resolve => {
    let settled = false;
    const finish = accepted => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      const restore = previousFocus?.closest('details:not([open])') ? previousSummary : previousFocus;
      if (restore?.isConnected) restore.focus({preventScroll:true});
      resolve(accepted);
    };
    cancel.addEventListener('click', () => finish(false));
    confirm.addEventListener('click', () => finish(copyValue === null));
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      finish(false);
    });
    dialog.addEventListener('close', () => finish(false));
    doc.body.append(dialog);
    try {
      dialog.showModal();
      if (copyValue !== null) { input.focus(); input.select(); }
      else cancel.focus();
    } catch {
      finish(false);
      showToast('No pudimos abrir el cuadro. Intentá nuevamente.', 'error', 'Operación no realizada');
    }
  });
}

export function confirmAppAction(options) {
  return showAppDialog(options);
}

export async function copyUserActivationLink({ announce = true } = {}) {
  const link = new URL('login.html?mode=register', window.location.href).href;
  try {
    if (!window.navigator.clipboard?.writeText) throw new Error('Sin portapapeles');
    await window.navigator.clipboard.writeText(link);
    if (announce) showToast('Enlace copiado. Compartilo con la persona que va a entrar.', 'success', 'Listo');
    return true;
  } catch {
    await showAppDialog({
      title: 'Enlace de activación',
      message: 'Seleccioná y copiá el enlace para compartirlo con la persona que va a entrar.',
      copyValue: link
    });
    return false;
  }
}

export function renderEmptyState(container, title, message) {
  if (!container) return;
  container.innerHTML = `
    <div class="empty-state">
      <strong>${escapeHtml(title)}</strong>
      <div>${escapeHtml(message)}</div>
    </div>
  `;
}

export function selectedPropertyIds(profile) {
  return uniqueStrings(profile?.propiedad_ids || []);
}

export function hasReservationConflict({
  reservations, propertyId, unit, manualLabel = '', arrival, departure, editingId = ''
}) {
  if (!propertyId || !arrival || !departure || departure <= arrival) return false;
  const aliases = [unit?.codigo, unit?.nombre, manualLabel].map(normalizeText).filter(Boolean);
  return reservations.some(item => {
    if ((editingId && item.id === editingId) || item.propiedad_id !== propertyId ||
        !ACTIVE_RESERVATION_STATUSES.has(item.estado) ||
        !item.fecha_inicio || !item.fecha_fin ||
        item.fecha_inicio >= departure || item.fecha_fin <= arrival) return false;

    if (item.unidad_id) return item.unidad_id === unit?.id;
    return [item.unidad, item.unidad_nombre, item.unidad_key]
      .map(normalizeText).some(alias => alias && aliases.includes(alias));
  });
}

export function canKeepManualReservationUnit({
  catalogUnits, propertyId, manualLabel, existingReservation
}) {
  if (!catalogUnits.length) return true;
  const label = normalizeText(manualLabel);
  return Boolean(label && existingReservation &&
    existingReservation.propiedad_id === propertyId && !existingReservation.unidad_id &&
    label === normalizeText(existingReservation.unidad || existingReservation.unidad_nombre));
}

export function reservationLockDocId(propiedadId, unidadKey, dateISO) {
  return `${propiedadId}__${unidadKey}__${dateISO}`;
}

export function reservationLockIdsFromData(data) {
  if (!data?.propiedad_id || !data?.unidad_key || !data?.fecha_inicio || !data?.fecha_fin) {
    return [];
  }
  if (!ACTIVE_RESERVATION_STATUSES.has(data.estado)) return [];
  return dateRangeNights(data.fecha_inicio, data.fecha_fin).map((dateISO) =>
    reservationLockDocId(data.propiedad_id, data.unidad_key, dateISO)
  );
}

export async function waitForAuthUser() {
  await authReady;
  return new Promise((resolve) => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      unsubscribe();
      resolve(user || null);
    });
  });
}

function delay(ms = 0) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shouldRetryFirestoreRead(error) {
  const code = error?.code || '';
  return code === 'permission-denied' || code === 'unauthenticated' || code === 'failed-precondition';
}

async function retryFirestoreRead(reader, { attempts = 3, delayMs = 220 } = {}) {
  let lastError = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await reader();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !shouldRetryFirestoreRead(error)) break;

      try {
        if (auth.currentUser) {
          await auth.currentUser.getIdToken(true);
        } else {
          await authReady;
        }
      } catch {
        // no-op
      }

      await delay(delayMs * attempt);
    }
  }

  if (lastError) {
    console.warn('[MiAlojamiento] Lectura de Firestore reintentada sin éxito:', lastError?.code || lastError?.message || lastError);
  }

  return null;
}

async function safeGetDoc(ref) {
  return retryFirestoreRead(() => getDoc(ref));
}

async function safeGetDocs(q) {
  return retryFirestoreRead(() => getDocs(q));
}

function dedupeUsersById(users = []) {
  const map = new Map();
  users.forEach((user) => {
    if (user?.id && !map.has(user.id)) {
      map.set(user.id, user);
    }
  });
  return [...map.values()];
}

function pickBestUserCandidate(candidates = [], { preferPending = false } = {}) {
  const valid = candidates.filter(Boolean);

  if (preferPending) {
    const pending = valid.find((user) =>
      user.activo &&
      !user.eliminado &&
      (user.estado_registro === REGISTRATION_STATES.PENDIENTE_AUTH || !user.uid)
    );
    if (pending) return pending;
  }

  const active = valid.find((user) =>
    user.activo &&
    !user.eliminado &&
    (
      user.estado_registro === REGISTRATION_STATES.ACTIVO ||
      user.estado_registro === REGISTRATION_STATES.PENDIENTE_AUTH
    )
  );
  if (active) return active;

  return valid[0] || null;
}

export async function findUserCandidatesByEmail(email) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) return [];

  const found = [];

  const byNormalized = await safeGetDocs(query(
    collection(db, 'usuarios'),
    where('email_normalizado', '==', normalizedEmail),
    limit(5)
  ));
  if (byNormalized?.docs?.length) {
    found.push(...byNormalized.docs.map((snap) => normalizeUserDoc(snap.data(), snap.id)));
  }

  const byEmail = await safeGetDocs(query(
    collection(db, 'usuarios'),
    where('email', '==', normalizedEmail),
    limit(5)
  ));
  if (byEmail?.docs?.length) {
    found.push(...byEmail.docs.map((snap) => normalizeUserDoc(snap.data(), snap.id)));
  }

  return dedupeUsersById(found);
}

export async function findUserCandidateByEmail(email, options = {}) {
  return pickBestUserCandidate(await findUserCandidatesByEmail(email), options);
}

export async function findUserCandidateByUid(uid) {
  if (!uid) return null;

  const direct = await safeGetDoc(doc(db, 'usuarios', uid));
  const directUser = direct?.exists?.() ? normalizeUserDoc(direct.data(), direct.id) : null;
  if (directUser && directUser.uid === uid) return directUser;

  const querySnap = await safeGetDocs(query(
    collection(db, 'usuarios'),
    where('uid', '==', uid),
    limit(5)
  ));

  const users = querySnap?.docs?.map((snap) => normalizeUserDoc(snap.data(), snap.id)) || [];
  if (directUser) users.unshift(directUser);

  return pickBestUserCandidate(dedupeUsersById(users));
}

async function repairUserDocumentForAuthUser(profile, currentUser, { activate = false } = {}) {
  const nextState = activate ? REGISTRATION_STATES.ACTIVO : (profile.estado_registro || REGISTRATION_STATES.ACTIVO);

  try {
    await updateDoc(doc(db, 'usuarios', profile.id), {
      uid: currentUser.uid,
      email_normalizado: normalizeEmail(profile.email || currentUser.email || ''),
      estado_registro: nextState,
      activo: true,
      eliminado: false,
      updated_at: serverTimestamp(),
      actualizado_por: currentUser.uid
    });
  } catch {
    // Si reglas o datos legacy impiden actualizar el doc principal,
    // igual intentamos continuar con el auto-heal de los documentos auxiliares.
  }
}

async function repairSupportDocsForProfile(profile, currentUser, { activate = false } = {}) {
  const normalizedEmail = normalizeEmail(profile.email || currentUser.email || '');

  await upsertUserSupportDocs(profile.id, {
    ...profile,
    email: normalizedEmail,
    email_normalizado: normalizedEmail,
    uid: currentUser.uid,
    activo: true,
    eliminado: false,
    estado_registro: activate ? REGISTRATION_STATES.ACTIVO : (profile.estado_registro || REGISTRATION_STATES.ACTIVO),
    propiedad_id: profile.propiedad_id || '',
    propiedad_ids: selectedPropertyIds(profile)
  });
}

export async function resolveProfileFromAuthenticatedUser(currentUser) {
  if (!currentUser) return null;

  const normalizedEmail = normalizeEmail(currentUser.email || '');
  const [authMirror, emailIndex] = await Promise.all([
    safeGetDoc(doc(db, 'usuarios_auth', currentUser.uid)),
    normalizedEmail ? safeGetDoc(doc(db, 'email_index', normalizedEmail)) : null
  ]);
  const mirrorData = authMirror?.exists?.() ? authMirror.data() : null;
  const indexData = emailIndex?.exists?.() ? emailIndex.data() : null;
  const mirrorProfileId = mirrorData?.usuario_id;
  const indexProfileId = indexData?.usuario_id;
  let profile = mirrorProfileId ? await getUserById(mirrorProfileId) : null;
  if (!profile && indexProfileId && indexProfileId !== mirrorProfileId) {
    profile = await getUserById(indexProfileId);
  }

  if (!profile) {
    profile = await findUserCandidateByUid(currentUser.uid);
  }

  if (!profile && normalizedEmail) {
    profile = await findUserCandidateByEmail(normalizedEmail);
  }

  if (!profile) return null;

  const profileEmail = normalizeEmail(profile.email || '');
  if (normalizedEmail && profileEmail && profileEmail !== normalizedEmail) {
    return null;
  }

  if (profile.uid && profile.uid !== currentUser.uid) {
    return null;
  }

  if (!profile.activo || profile.eliminado) {
    return null;
  }

  const shouldActivate =
    profile.estado_registro !== REGISTRATION_STATES.ACTIVO &&
    (
      profile.estado_registro === REGISTRATION_STATES.PENDIENTE_AUTH ||
      !profile.estado_registro
    );

  // A matching email string alone does not prove ownership of the mailbox.
  if ((!profile.uid || shouldActivate) && currentUser.emailVerified !== true) return null;

  if (profile.estado_registro !== REGISTRATION_STATES.ACTIVO && !shouldActivate) return null;

  // The pending identity cannot read its registered company until its UID
  // mirror exists. Firestore's validUser/companyEnabledAfter rules check the
  // company's active status atomically when binding the verified invitation.
  const needsInitialBinding = !profile.uid && shouldActivate;
  const company = needsInitialBinding ? null : await readCompanyContext(profile);
  if (!needsInitialBinding && !company.enabled) return null;

  const needsRepair =
    shouldActivate ||
    mirrorProfileId !== profile.id ||
    indexProfileId !== profile.id ||
    mirrorData?.uid !== currentUser.uid ||
    indexData?.uid !== currentUser.uid ||
    !profile.uid ||
    profile.email_normalizado !== normalizedEmail ||
    !Array.isArray(profile.propiedad_ids);

  if (needsRepair) {
    if (needsInitialBinding) {
      const patch = { uid: currentUser.uid, email_normalizado: normalizedEmail,
        estado_registro: REGISTRATION_STATES.ACTIVO, activo:true, eliminado:false,
        updated_at:serverTimestamp(), actualizado_por:currentUser.uid };
      const batch = writeBatch(db);
      batch.update(doc(db,'usuarios',profile.id), patch);
      stageUserSupportDocs(batch, profile.id, { ...profile, ...patch });
      await batch.commit();
      const activated = { ...profile, uid: currentUser.uid, estado_registro: REGISTRATION_STATES.ACTIVO };
      // The company is readable now; fail closed if suspended concurrently.
      const activatedCompany = await readCompanyContext(activated);
      return activatedCompany.enabled ? withCompanyDisplay(activated, activatedCompany) : null;
    }
    if (shouldActivate || !profile.uid || profile.email_normalizado !== normalizedEmail || !Array.isArray(profile.propiedad_ids)) {
      await repairUserDocumentForAuthUser(profile, currentUser, { activate: shouldActivate });
    }

    await repairSupportDocsForProfile(profile, currentUser, { activate: shouldActivate });

    profile = {
      ...profile,
      uid: currentUser.uid,
      email: normalizedEmail || profile.email,
      email_normalizado: normalizedEmail || profile.email_normalizado,
      estado_registro: REGISTRATION_STATES.ACTIVO,
      activo: true,
      eliminado: false,
      propiedad_id: profile.propiedad_id || '',
      propiedad_ids: selectedPropertyIds(profile)
    };
  }

  if (profile.estado_registro !== REGISTRATION_STATES.ACTIVO) {
    return null;
  }

  return withCompanyDisplay(profile, company);
}

export async function getCurrentProfile() {
  const currentUser = auth.currentUser || await waitForAuthUser();
  if (!currentUser) return null;
  return resolveProfileFromAuthenticatedUser(currentUser);
}

export async function getCurrentProfileWithRetry({ attempts = 3, delayMs = 250 } = {}) {
  let currentUser = auth.currentUser || await waitForAuthUser();
  if (!currentUser) return null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const profile = await resolveProfileFromAuthenticatedUser(currentUser);
    if (profile) return profile;

    if (attempt >= attempts) break;

    try {
      await currentUser.getIdToken(true);
    } catch {
      // no-op
    }

    await delay(delayMs * attempt);
    currentUser = auth.currentUser || currentUser;
  }

  return null;
}

export async function requireAuth({ roles = [], pageKey = 'dashboard' } = {}) {
  await authReady;
  const currentUser = auth.currentUser || await waitForAuthUser();
  if (!currentUser) {
    clearCachedChromeProfile();
    window.location.href = 'login.html';
    return null;
  }

  const profile = await getCurrentProfileWithRetry({ attempts: 4, delayMs: 220 });

  if (!profile) {
    clearCachedChromeProfile();
    await signOut(auth).catch(() => {});
    window.location.href = 'login.html?error=sin-perfil';
    return null;
  }

  if (roles.length && !roles.includes(profile.rol)) {
    cacheChromeProfile(profile);
    showToast('No tenés permisos para entrar a esa pantalla.', 'warning', 'Acceso restringido');
    window.location.href = 'dashboard.html';
    return null;
  }

  const { installSessionPolicy } = await import('./session-policy.js');
  if (!installSessionPolicy({ user: currentUser, profile,
    readProfile: async () => {
      const latest = await getUserById(profile.id);
      return latest && await isCompanyEnabled(latest) ? latest : null;
    },
    logout: async () => {
      clearCachedChromeProfile();
      await signOut(auth).catch(() => {});
      window.location.replace('login.html?error=sesion-vencida');
    }
  })) return null;
  cacheChromeProfile(profile);
  renderSidebar(profile, pageKey);
  return profile;
}

function stageUserSupportDocs(batch, userId, payload, previousEmail = '') {
  const normalized = normalizeUserDoc(payload, userId);

  const currentEmailKey = normalized.email_normalizado || normalizeEmail(normalized.email);
  const previousEmailKey = normalizeEmail(previousEmail);

  if (previousEmailKey && previousEmailKey !== currentEmailKey) {
    batch.delete(doc(db, 'email_index', previousEmailKey));
  }

  batch.set(doc(db, 'email_index', currentEmailKey), {
    usuario_id: userId,
    uid: normalized.uid || '',
    email: normalized.email,
    email_normalizado: currentEmailKey,
    rol: normalized.rol,
    empresa_id: normalized.empresa_id || '',
    activo: normalized.activo,
    eliminado: normalized.eliminado,
    estado_registro: normalized.estado_registro,
    updated_at: serverTimestamp()
  }, { merge: true });

  if (normalized.uid) {
    batch.set(doc(db, 'usuarios_auth', normalized.uid), {
      usuario_id: userId,
      uid: normalized.uid,
      email: normalized.email,
      email_normalizado: currentEmailKey,
      rol: normalized.rol,
      empresa_id: normalized.empresa_id || '',
      propiedad_id: normalized.propiedad_id || '',
      propiedad_ids: normalized.propiedad_ids || [],
      activo: normalized.activo,
      eliminado: normalized.eliminado,
      estado_registro: normalized.estado_registro,
      updated_at: serverTimestamp()
    }, { merge: true });
  }

}

export async function upsertUserSupportDocs(userId, payload, { previousEmail = '' } = {}) {
  const batch = writeBatch(db);
  stageUserSupportDocs(batch, userId, payload, previousEmail);
  await batch.commit();
}

export async function updateUserWithSupportDocs(userId, payload, { previousEmail = '' } = {}) {
  const batch = writeBatch(db);
  batch.set(doc(db, 'usuarios', userId), payload, { merge: true });
  stageUserSupportDocs(batch, userId, payload, previousEmail);
  await batch.commit();
}

async function readCompanyContext(profile) {
  const id = profile?.empresa_id || '';
  if (!/^empresa-[a-f0-9]{64}$/.test(id)) return { enabled: true, nombre: '' };
  const snap = await safeGetDoc(doc(db, 'empresas', id));
  const data = snap?.exists?.() ? snap.data() : null;
  return { enabled: data?.activo === true, nombre: typeof data?.nombre === 'string' ? data.nombre.trim() : '' };
}

function withCompanyDisplay(profile, company) {
  return (isAdmin(profile) || isRecepcion(profile)) && company?.nombre
    ? { ...profile, empresa_nombre: company.nombre } : profile;
}

export async function isCompanyEnabled(profile) {
  return (await readCompanyContext(profile)).enabled;
}

export async function setCompanyEnabled(actor, company, enabled) {
  if (!isSuperadmin(actor) || !company?.id || typeof enabled !== 'boolean') throw new Error('Operación no permitida.');
  await updateDoc(doc(db, 'empresas', company.id), { activo: enabled });
}

export async function listCompanies(profile) {
  if (!isSuperadmin(profile) && !isSoporte(profile)) return [];
  try {
    const snapshot = await getDocs(collection(db, 'empresas'));
    return snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
  } catch (error) {
    // Allow existing user management to remain available during a staged rules deployment.
    // Never grant access or silently fall back to creating a company without rules.
    if (error?.code !== 'permission-denied') throw error;
    console.warn('[MiAlojamiento] No se pudo consultar empresas; revisá las reglas de Firebase.');
    return Object.assign([], { unavailable: true });
  }
}

async function newCompanyId(company) {
  if (!company?.nombre?.trim() || company.nombre.trim().length > 100) throw new Error('Ingresá un nombre de empresa válido.');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalizeText(company.nombre)));
  return 'empresa-' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
}

export async function createUserWithSupportDocs(payload, company = null) {
  const userRef = doc(collection(db, 'usuarios'));
  if (company) {
    if (payload.rol !== ROLES.ADMIN || !company.nombre?.trim()) throw new Error('Definí la empresa y su administrador.');
    const companyId = await newCompanyId(company);
    const companyRef = doc(db, 'empresas', companyId);
    const emailRef = doc(db, 'email_index', payload.email);
    payload = { ...payload, empresa_id: companyId };
    await runTransaction(db, async tx => {
      const [existing, email] = await Promise.all([tx.get(companyRef), tx.get(emailRef)]);
      if (existing.exists()) throw new Error('Ya existe una empresa con ese nombre. No se puede incorporar un administrador desde el superadmin.');
      if (email.exists()) throw new Error('Ya existe una cuenta con ese correo.');
      tx.set(companyRef, { nombre: company.nombre.trim(), activo: true,
        telefono: company.telefono || '', admin_inicial_id: userRef.id, created_at: serverTimestamp(), creado_por: payload.creado_por });
      tx.set(userRef, payload);
      stageUserSupportDocs(tx, userRef.id, payload);
    });
  } else {
    const batch = writeBatch(db);
    batch.set(userRef, payload);
    stageUserSupportDocs(batch, userRef.id, payload);
    await batch.commit();
  }
  return userRef.id;
}

export async function markUserAsDeleted(actorProfile, userProfile) {
  if (!canManageTargetUser(actorProfile, userProfile) || userProfile.rol === ROLES.SUPERADMIN) {
    throw new Error('No tenés permisos para desactivar este usuario.');
  }
  const sameDocument = actorProfile?.id && userProfile?.id && actorProfile.id === userProfile.id;
  const sameAuthUser = actorProfile?.uid && userProfile?.uid && actorProfile.uid === userProfile.uid;

  if (sameDocument || sameAuthUser) {
    throw new Error('No podés darte de baja a vos mismo.');
  }

  const nextPayload = {
    activo: false,
    eliminado: true,
    eliminado_at: serverTimestamp(),
    eliminado_por: actorProfile.uid || actorProfile.id || '',
    updated_at: serverTimestamp(),
    actualizado_por: actorProfile.uid || actorProfile.id || ''
  };

  await updateUserWithSupportDocs(userProfile.id, {
    ...userProfile,
    ...nextPayload,
    email: userProfile.email,
    uid: userProfile.uid
  });
}

// An inactive linked administrator without a company is waiting for assignment,
// not deleted. Never reactivate it through the ordinary account action.
export function isPendingCompanyAdmin(user) {
  return Boolean(user && user.rol === ROLES.ADMIN && user.activo === false &&
    user.eliminado === false && user.estado_registro === REGISTRATION_STATES.ACTIVO &&
    user.uid && user.empresa_id === '' && !(user.propiedad_id || user.propiedad_ids?.length));
}

export async function assignCompanyAndActivatePendingAdmin(actor, target, company) {
  if (!isSuperadmin(actor) || !actor.uid || !actor.id || !isPendingCompanyAdmin(target) ||
      target.id === actor.id || target.uid === actor.uid || !target.id ||
      !company?.nombre?.trim() || company.id || company.source) {
    throw new Error('No tenés permiso para asignar esta empresa a ese usuario.');
  }

  const companyId = await newCompanyId(company);
  await runTransaction(db, async tx => {
    const actorRef = doc(db, 'usuarios', actor.id);
    const targetRef = doc(db, 'usuarios', target.id);
    const mirrorRef = doc(db, 'usuarios_auth', target.uid);
    const indexRef = doc(db, 'email_index', target.email);
    const sourceRef = doc(db, 'empresas', companyId);
    const [actorSnap, targetSnap, mirrorSnap, indexSnap, sourceSnap] = await Promise.all(
      [actorRef, targetRef, mirrorRef, indexRef, sourceRef].map(ref => tx.get(ref))
    );
    const currentActor = actorSnap.data();
    const current = targetSnap.data();
    if (!actorSnap.exists() || currentActor.uid !== actor.uid || currentActor.rol !== ROLES.SUPERADMIN ||
        currentActor.activo !== true || currentActor.eliminado !== false ||
        currentActor.estado_registro !== REGISTRATION_STATES.ACTIVO) {
      throw new Error('Tu sesión ya no tiene permiso de superadmin.');
    }
    if (!targetSnap.exists() || !isPendingCompanyAdmin(current) ||
        current.uid !== target.uid || current.email !== target.email ||
        current.email_normalizado !== target.email || current.eliminacion_en_curso) {
      throw new Error('El usuario cambió desde que abriste la pantalla. Actualizá y volvé a intentar.');
    }
    for (const snap of [mirrorSnap, indexSnap]) {
      const linked = snap.data();
      if (!snap.exists() || linked.usuario_id !== target.id || linked.uid !== current.uid ||
          linked.email !== current.email || linked.email_normalizado !== current.email ||
          linked.rol !== current.rol || linked.empresa_id !== '' || linked.activo !== false ||
          linked.eliminado !== false || linked.estado_registro !== current.estado_registro) {
        throw new Error('Los registros vinculados del usuario no coinciden. No se realizó ningún cambio.');
      }
    }
    if (sourceSnap.exists()) throw new Error('Ya existe esa empresa. Creá una empresa independiente.');
    tx.set(sourceRef, {nombre: company.nombre.trim(), telefono: company.telefono || '',
      activo: true, admin_inicial_id: target.id, created_at: serverTimestamp(), creado_por: actor.uid});
    const next = { ...current, empresa_id: companyId, propiedad_id: '', propiedad_ids: [],
      activo: true, eliminado: false, actualizado_por: actor.uid, updated_at: serverTimestamp() };
    tx.update(targetRef, { empresa_id: next.empresa_id, propiedad_id: '', propiedad_ids: [],
      activo: true, eliminado: false, actualizado_por: actor.uid, updated_at: next.updated_at });
    stageUserSupportDocs(tx, target.id, next);
  });
}

export async function reactivateUser(actorProfile, userProfile) {
  if ([ROLES.ADMIN, ROLES.RECEPCION].includes(userProfile?.rol) && !userProfile.empresa_id) {
    throw new Error('Asigná una empresa antes de habilitar el usuario.');
  }
  if (!canManageTargetUser(actorProfile, userProfile)) throw new Error('No tenés permisos para reactivar este usuario.');
  if (!userProfile?.id) {
    throw new Error('No se pudo identificar el usuario a reactivar.');
  }

  const nextPayload = {
    activo: true,
    eliminado: false,
    eliminado_at: null,
    eliminado_por: '',
    estado_registro: userProfile.uid
      ? REGISTRATION_STATES.ACTIVO
      : (userProfile.estado_registro || REGISTRATION_STATES.PENDIENTE_AUTH),
    updated_at: serverTimestamp(),
    actualizado_por: actorProfile.uid || actorProfile.id || ''
  };

  await updateUserWithSupportDocs(userProfile.id, {
    ...userProfile,
    ...nextPayload,
    email: userProfile.email,
    uid: userProfile.uid
  });
}

export async function getEmailIndex(email) {
  const emailKey = normalizeEmail(email);
  if (!emailKey) return null;
  const snap = await safeGetDoc(doc(db, 'email_index', emailKey));
  return snap?.exists?.() ? snap.data() : null;
}

export async function getUserById(userId) {
  if (!userId) return null;
  const snap = await safeGetDoc(doc(db, 'usuarios', userId));
  return snap?.exists?.() ? normalizeUserDoc(snap.data(), snap.id) : null;
}

export async function getPropertyById(propertyId) {
  if (!propertyId) return null;
  const snap = await getDoc(doc(db, 'propiedades', propertyId));
  if (!snap.exists()) return null;
  const property=normalizePropertyDoc(snap.data(),snap.id);
  if (!await isCompanyEnabled(property)) {property.empresa_suspendida=true;property.activo=false;}
  return property;
}

export async function getUnitById(propertyId, unitId) {
  if (!propertyId || !unitId) return null;
  const snap = await getDoc(doc(db, 'propiedades', propertyId, 'unidades', unitId));
  return snap.exists() ? normalizeUnitDoc(snap.data(), snap.id) : null;
}

export async function getReservationById(reservationId) {
  if (!reservationId) return null;
  const snap = await getDoc(doc(db, 'reservas', reservationId));
  return snap.exists() ? normalizeReservationDoc(snap.data(), snap.id) : null;
}

export async function listScopedProperties(profile, { includeInactive = false } = {}) {
  if (!profile) return [];
  let items = [];

  if (canReadGlobally(profile)) {
    const snap = await getDocs(query(collection(db, 'propiedades'), orderBy('nombre')));
    items = snap.docs.map(docSnap => normalizePropertyDoc(docSnap.data(), docSnap.id));
  } else if (isAdmin(profile)) {
    const snap = await getDocs(query(
      collection(db, 'propiedades'),
      where('empresa_id', '==', profile.empresa_id)
    ));
    items = snap.docs.map(docSnap => normalizePropertyDoc(docSnap.data(), docSnap.id));
  } else if (isRecepcion(profile)) {
    const ids = selectedPropertyIds(profile);
    const docs = await Promise.all(ids.map((id) => getPropertyById(id)));
    items = docs.filter(Boolean);
  }

  if (canReadGlobally(profile) && items.some(item=>/^empresa-[a-f0-9]{64}$/.test(item.empresa_id))) {
    const companies=await listCompanies(profile);
    const activeCompanies=new Set(companies.filter(company=>company.activo===true).map(company=>company.id));
    for (const item of items) if (/^empresa-[a-f0-9]{64}$/.test(item.empresa_id) && !activeCompanies.has(item.empresa_id)) {
      item.empresa_suspendida=true;item.activo=false;
    }
  }
  items.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return includeInactive ? items : items.filter(item => item.activo);
}

export async function listUnitsByProperty(propertyId, { includeInactive = false, requireFresh = false } = {}) {
  if (!propertyId) return [];
  const snap = await getDocs(query(collection(db, 'propiedades', propertyId, 'unidades'), orderBy('codigo')));
  if(requireFresh && snap.metadata?.fromCache) throw Error('No se pudo comprobar la lista de habitaciones en línea.');
  const items = snap.docs.map(docSnap => normalizeUnitDoc(docSnap.data(), docSnap.id));
  return includeInactive ? items : items.filter(item => item.activa);
}

export async function listScopedUsers(profile, { includeDeleted = false } = {}) {
  if (!profile || !canReadUsers(profile)) return [];
  let items = [];

  if (canReadGlobally(profile)) {
    const snap = await getDocs(collection(db, 'usuarios'));
    items = snap.docs.map(docSnap => normalizeUserDoc(docSnap.data(), docSnap.id));
  } else {
    const snap = await getDocs(query(collection(db, 'usuarios'), where('empresa_id', '==', profile.empresa_id)));
    items = snap.docs.map(docSnap => normalizeUserDoc(docSnap.data(), docSnap.id));
  }

  items = items.filter((user) => includeDeleted ? true : !user.eliminado);
  items.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return items;
}

export async function listReservationsForAvailability(profile, propertyId, { requireFresh = false } = {}) {
  if (!propertyId || !canCreateReservations(profile)) return [];
  if (isRecepcion(profile) && !selectedPropertyIds(profile).includes(propertyId)) return [];
  const filters = [where('propiedad_id', '==', propertyId)];
  if (!canReadGlobally(profile)) {
    filters.push(where('empresa_id', '==', profile.empresa_id));
  }
  const snap = await getDocs(query(collection(db, 'reservas'), ...filters));
  if (requireFresh && snap.metadata?.fromCache) throw new Error('No se pudieron verificar las reservas en línea.');
  return snap.docs.map(item => normalizeReservationDoc(item.data(), item.id));
}

// Owner-only view query. A stay that starts before the window can still overlap it.
export async function listOwnerReservationsForRange(profile, {
  startISO, endISO, includeDeparturesOnStart = false
} = {}) {
  if (!isAdmin(profile) || !profile.empresa_id) return [];
  if (!startISO || !endISO || startISO >= endISO) throw new Error('El período de reservas no es válido.');
  const snapshot = await getDocs(query(
    collection(db, 'reservas'),
    where('empresa_id', '==', profile.empresa_id),
    where('fecha_fin', includeDeparturesOnStart ? '>=' : '>', startISO),
    where('fecha_inicio', '<', endISO),
    orderBy('fecha_fin'),
    orderBy('fecha_inicio')
  ));
  return snapshot.docs.map(item => normalizeReservationDoc(item.data(), item.id))
    .filter(item => item.empresa_id === profile.empresa_id && item.fecha_inicio &&
      item.fecha_inicio < endISO &&
      (includeDeparturesOnStart ? item.fecha_fin >= startISO : item.fecha_fin > startISO));
}

export async function listScopedReservations(profile) {
  if (!profile) return [];
  let items = [];

  if (canReadGlobally(profile)) {
    const snap = await getDocs(collection(db, 'reservas'));
    items = snap.docs.map(docSnap => normalizeReservationDoc(docSnap.data(), docSnap.id));
  } else if (isAdmin(profile)) {
    const snap = await getDocs(query(collection(db, 'reservas'), where('empresa_id', '==', profile.empresa_id)));
    items = snap.docs.map(docSnap => normalizeReservationDoc(docSnap.data(), docSnap.id));
  } else if (isRecepcion(profile)) {
    const propertyIds = selectedPropertyIds(profile);
    const snapshots = await Promise.all(
      propertyIds.map((propId) =>
        getDocs(query(collection(db, 'reservas'), where('propiedad_id', '==', propId), where('empresa_id', '==', profile.empresa_id)))
      )
    );

    items = snapshots.flatMap((snap) =>
      snap.docs.map(docSnap => normalizeReservationDoc(docSnap.data(), docSnap.id))
    );
  }

  items.sort((a, b) => {
    const left = `${b.fecha_inicio || ''}${b.updated_at?.seconds || 0}`;
    const right = `${a.fecha_inicio || ''}${a.updated_at?.seconds || 0}`;
    return left.localeCompare(right);
  });

  return items;
}

export function buildUserPayloadFromForm(form, actorProfile, existingUser = null) {
  const rol = qs('[name="rol"]', form)?.value || ROLES.RECEPCION;
  if (!canManageUsers(actorProfile) || (existingUser && !canManageTargetUser(actorProfile, existingUser))) {
    throw new Error('No tenés permisos para modificar este usuario.');
  }
  if (!Object.values(ROLES).includes(rol)) throw new Error('Rol no válido.');
  if (!isSuperadmin(actorProfile) && [ROLES.SUPERADMIN, ROLES.SOPORTE].includes(rol)) {
    throw new Error('Solo un superadmin puede asignar ese rol.');
  }
  const isSelf = existingUser && (
    (actorProfile.id && actorProfile.id === existingUser.id) ||
    (actorProfile.uid && actorProfile.uid === existingUser.uid)
  );
  if (isSuperadmin(actorProfile) && isSelf && rol !== ROLES.SUPERADMIN) {
    throw new Error('No podés cambiar tu propio rol de superadmin. Otro superadmin debe realizar ese cambio.');
  }
  if (existingUser?.rol === ROLES.SUPERADMIN && rol !== ROLES.SUPERADMIN) {
    throw new Error('La degradación de un superadmin requiere un procedimiento privilegiado.');
  }
  if (isSuperadmin(actorProfile) && existingUser &&
      (['admin','recepcion'].includes(existingUser.rol) || ['admin','recepcion'].includes(rol)) &&
      rol !== existingUser.rol) throw new Error('El rol local lo gestiona el administrador de la empresa.');
  if (isSuperadmin(actorProfile) && !existingUser && rol === ROLES.RECEPCION) throw new Error('La recepción debe crearla el administrador de la empresa.');
  const email = normalizeEmail(qs('[name="email"]', form)?.value);
  const propertyIds = rol === ROLES.RECEPCION
    ? uniqueStrings(getMultiSelectValues(qs('[name="propiedad_ids"]', form)))
    : [];
  const propertyId = propertyIds[0] || '';

  return {
    nombre: qs('[name="nombre"]', form)?.value.trim() || '',
    email,
    email_normalizado: email,
    rol,
    empresa_id: isSuperadmin(actorProfile) && [ROLES.SUPERADMIN, ROLES.SOPORTE].includes(rol)
      ? ''
      : (isSuperadmin(actorProfile) ? (qs('[name="empresa_id"]', form)?.value.trim() || existingUser?.empresa_id || '') : actorProfile.empresa_id || ''),
    propiedad_id: propertyId,
    propiedad_ids: propertyIds,
    activo: existingUser ? existingUser.activo === true : true,
    eliminado: existingUser ? existingUser.eliminado === true : false,
    uid: existingUser?.uid || '',
    estado_registro: existingUser?.uid
      ? (existingUser?.estado_registro || REGISTRATION_STATES.ACTIVO)
      : REGISTRATION_STATES.PENDIENTE_AUTH,
    created_at: existingUser?.created_at || serverTimestamp(),
    updated_at: serverTimestamp(),
    creado_por: existingUser?.creado_por || actorProfile.uid || actorProfile.id || '',
    actualizado_por: actorProfile.uid || actorProfile.id || '',
    eliminado_at: existingUser?.eliminado_at || null,
    eliminado_por: existingUser?.eliminado_por || ''
  };
}

export function buildPropertyPayloadFromForm(form, actorProfile, existingProperty = null) {
  const codigo = qs('[name="codigo"]', form)?.value.trim() || existingProperty?.codigo || generateInternalCode('PRO');

  return {
    nombre: qs('[name="nombre"]', form)?.value.trim() || '',
    codigo,
    codigo_normalizado: normalizeText(codigo),
    tipo: qs('[name="tipo"]', form)?.value || '',
    pais: qs('[name="pais"]', form)?.value.trim() || 'Argentina',
    provincia: qs('[name="provincia"]', form)?.value.trim() || '',
    ciudad: qs('[name="ciudad"]', form)?.value.trim() || '',
    codigo_postal: qs('[name="codigo_postal"]', form)?.value.trim() || '',
    direccion: qs('[name="direccion"]', form)?.value.trim() || '',
    descripcion: qs('[name="descripcion"]', form)?.value.trim() || '',
    activo: qs('[name="activo"]', form)?.checked ?? true,
    empresa_id: isSuperadmin(actorProfile)
      ? (qs('[name="empresa_id"]', form)?.value.trim() || '')
      : (actorProfile.empresa_id || ''),
    check_in: qs('[name="check_in"]', form)?.value || '14:00',
    check_out: qs('[name="check_out"]', form)?.value || '10:00',
    recepcion_24h: qs('[name="recepcion_24h"]', form)?.checked ?? false,
    horario_recepcion_desde: qs('[name="horario_recepcion_desde"]', form)?.value || '08:00',
    horario_recepcion_hasta: qs('[name="horario_recepcion_hasta"]', form)?.value || '22:00',
    telefono: qs('[name="telefono"]', form)?.value.trim() || '',
    email_contacto: qs('[name="email_contacto"]', form)?.value.trim() || '',
    incluye_desayuno: qs('[name="incluye_desayuno"]', form)?.checked ?? false,
    admite_mascotas: qs('[name="admite_mascotas"]', form)?.checked ?? false,
    politica_cancelacion: qs('[name="politica_cancelacion"]', form)?.value.trim() || '',
    observaciones_internas: qs('[name="observaciones_internas"]', form)?.value.trim() || '',
    comodidades_generales: getCheckedValues(qs('#comodidadesGenerales')),
    created_at: existingProperty?.created_at || serverTimestamp(),
    updated_at: serverTimestamp(),
    creado_por: existingProperty?.creado_por || actorProfile.uid || actorProfile.id || '',
    actualizado_por: actorProfile.uid || actorProfile.id || ''
  };
}

export function buildUnitPayloadFromForm(form, actorProfile, existingUnit = null) {
  const capacidadMax = toNumber(qs('[name="capacidad_max"]', form)?.value, 0);
  const capacidadAdultos = toNumber(qs('[name="capacidad_adultos"]', form)?.value, 0);
  const capacidadNinos = toNumber(qs('[name="capacidad_ninos"]', form)?.value, 0);

  return {
    codigo: qs('[name="codigo"]', form)?.value.trim() || existingUnit?.codigo || generateInternalCode('UNI'),
    nombre: qs('[name="nombre"]', form)?.value.trim() || '',
    tipo_unidad: qs('[name="tipo_unidad"]', form)?.value || '',
    capacidad_max: capacidadMax,
    capacidad_adultos: capacidadAdultos,
    capacidad_ninos: capacidadNinos,
    camas: getCheckedValues(qs('#camasContainer')),
    comodidades: getCheckedValues(qs('#comodidadesUnidad')),
    activa: qs('[name="activa"]', form)?.checked ?? true,
    created_at: existingUnit?.created_at || serverTimestamp(),
    updated_at: serverTimestamp(),
    creado_por: existingUnit?.creado_por || actorProfile.uid || actorProfile.id || '',
    actualizado_por: actorProfile.uid || actorProfile.id || ''
  };
}

export function buildReservationPayload({
  form,
  actorProfile,
  selectedProperty,
  selectedUnit,
  existingReservation = null
}) {
  const unidadManual = qs('[name="unidad_manual"]', form)?.value.trim() || '';
  const unitLabel = selectedUnit
    ? (selectedUnit.codigo || selectedUnit.nombre || selectedUnit.id)
    : unidadManual;

  return {
    cliente: qs('[name="cliente"]', form)?.value.trim() || '',
    propiedad_id: selectedProperty.id,
    propiedad_nombre: selectedProperty.nombre,
    unidad_id: selectedUnit?.id || '',
    unidad: unitLabel,
    unidad_nombre: selectedUnit?.numero && !normalizeText(selectedUnit.nombre).split('-').includes(normalizeText(selectedUnit.numero))
      ? selectedUnit.numero+' · '+selectedUnit.nombre : selectedUnit?.nombre || unidadManual || unitLabel,
    ninos: toNumber(qs('#guestChildren',form)?.value,0),
    unidad_key: selectedUnit?.id || normalizeText(unitLabel || 'unidad-manual'),
    capacidad_unidad: selectedUnit?.capacidad_max || toNumber(qs('[name="capacidad_manual"]', form)?.value, 0),
    fecha_inicio: qs('[name="fecha_inicio"]', form)?.value || '',
    fecha_fin: qs('[name="fecha_fin"]', form)?.value || '',
    estado: qs('[name="estado"]', form)?.value || 'pendiente',
    huespedes: toNumber(qs('[name="huespedes"]', form)?.value, 1),
    total: toNumber(qs('[name="total"]', form)?.value, 0),
    observaciones: qs('[name="observaciones"]', form)?.value.trim() || '',
    empresa_id: selectedProperty.empresa_id || actorProfile.empresa_id || '',
    created_at: existingReservation?.created_at || serverTimestamp(),
    updated_at: serverTimestamp(),
    creado_por: existingReservation?.creado_por || actorProfile.uid || actorProfile.id || '',
    actualizado_por: actorProfile.uid || actorProfile.id || '',
    creado_por_nombre: existingReservation?.creado_por_nombre || actorProfile.nombre || actorProfile.email || '',
    actualizado_por_nombre: actorProfile.nombre || actorProfile.email || ''
  };
}

export function validateReservationData(reservation, { existingReservation = null, dateToday = todayISO() } = {}) {
  if (!String(reservation.cliente || '').trim()) {
    throw new Error('Ingresá el nombre del huésped o cliente.');
  }
  if (!reservation.propiedad_id) {
    throw new Error('Seleccioná un alojamiento válido.');
  }
  if (!String(reservation.unidad_key || '').trim()) {
    throw new Error('Seleccioná una habitación o cargá una manual.');
  }
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  if (!datePattern.test(reservation.fecha_inicio || '') || !datePattern.test(reservation.fecha_fin || '')) {
    throw new Error('Completá fechas válidas de ingreso y salida.');
  }
  const validISODate = value => {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.toISOString().slice(0, 10) === value;
  };
  if (!validISODate(reservation.fecha_inicio) || !validISODate(reservation.fecha_fin)) {
    throw new Error('Ingresá fechas reales de calendario.');
  }
  if (reservation.fecha_inicio >= reservation.fecha_fin) {
    throw new Error('La salida debe ser posterior al ingreso (mínimo una noche).');
  }
  // Ediciones históricas conservan el período anterior. No se permite trasladar
  // una reserva a nuevas fechas que ya pasaron.
  const sameHistoricalPeriod = existingReservation &&
    reservation.fecha_inicio === existingReservation.fecha_inicio &&
    reservation.fecha_fin === existingReservation.fecha_fin;
  const ongoing = existingReservation && ACTIVE_RESERVATION_STATUSES.has(existingReservation.estado) &&
    existingReservation.fecha_inicio === reservation.fecha_inicio && existingReservation.fecha_fin >= dateToday && reservation.fecha_fin >= dateToday;
  if (reservation.fecha_inicio < dateToday && !sameHistoricalPeriod && !ongoing) {
    throw new Error('No se pueden crear reservas con fecha de ingreso anterior a hoy.');
  }
  if (!RESERVATION_STATUSES.includes(reservation.estado)) {
    throw new Error('El estado de la reserva no es válido.');
  }
  if (!existingReservation && reservation.estado === 'cancelada') {
    throw new Error('No se puede crear una reserva ya cancelada.');
  }
  if (!Number.isInteger(reservation.huespedes) || reservation.huespedes < 1) {
    throw new Error('Indicá una cantidad entera de huéspedes, mayor a cero.');
  }
  if (reservation.ninos!=null && (!Number.isInteger(reservation.ninos) || reservation.ninos<0 || reservation.ninos>reservation.huespedes)) {
    throw Error('Revisá la cantidad de niños en relación con el total de huéspedes.');
  }
  if (reservation.pagado != null && (!Number.isFinite(reservation.pagado) || reservation.pagado<0 || reservation.pagado>reservation.total))
    throw Error('El pago debe estar entre cero y el importe total.');
  if (!Number.isFinite(reservation.total) || reservation.total < 0) {
    throw new Error('El importe total no puede ser negativo.');
  }
  if (reservation.capacidad_unidad > 0 && reservation.huespedes > reservation.capacidad_unidad) {
    throw new Error('La cantidad de huéspedes supera la capacidad de la habitación.');
  }
}

// Los mapas del historial pueden llegar con las claves en distinto orden
// en la lectura inicial y la transacción. El orden de las entradas sí importa.
function sameBookingValue(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (typeof a.isEqual === 'function') return typeof b.isEqual === 'function' && a.isEqual(b);
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
      a.every((value, i) => sameBookingValue(value, b[i]));
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(key => Object.hasOwn(b, key) && sameBookingValue(a[key], b[key]));
}

function checkBookingVersion(current, expected) {
  if (expected && Object.keys(current).some(key => !sameBookingValue(current[key], expected[key]))) {
    throw Error('La reserva cambió desde que la abriste. Tus cambios no se guardaron. Revisá la versión actual antes de volver a guardar.');
  }
}
function bookingLog(before,after,actor){
  const status=before?.estado===after.estado?'Edición':before?before.estado+' → '+after.estado:'Alta · '+after.estado;
  return [...(before?.historial||[]).slice(-99),{fecha:new Date().toISOString(),actor:actor||'Equipo',accion:status,motivo:after.motivo||''}];
}
export async function saveReservationWithLocks(reservationPayload, reservationId = '', expected=null) {
  // Revalidar al guardar; no alcanza con ocultar fechas en el calendario.
  if (!reservationId) validateReservationData(reservationPayload);

  const reservationRef = reservationId
    ? doc(db, 'reservas', reservationId)
    : doc(collection(db, 'reservas'));

  await runTransaction(db, async (transaction) => {
    let previous = null;
    if (reservationId) {
      const currentSnap = await transaction.get(reservationRef);
      if (!currentSnap.exists()) {
        throw new Error('La reserva que intentás editar ya no existe.');
      }
      previous = normalizeReservationDoc(currentSnap.data(), currentSnap.id);
    }
    checkBookingVersion(previous,expected);
    validateReservationData(reservationPayload, { existingReservation: previous });

    // The unit may have been deactivated since opening the booking form.
    // Existing stays may still be shortened or edited without adding any nights.
    const preservesRoomAndNights = previous && ACTIVE_RESERVATION_STATUSES.has(previous.estado) &&
      previous.propiedad_id === reservationPayload.propiedad_id && previous.unidad_id === reservationPayload.unidad_id &&
      previous.fecha_inicio <= reservationPayload.fecha_inicio && previous.fecha_fin >= reservationPayload.fecha_fin &&
      reservationPayload.huespedes <= previous.huespedes;
    if (ACTIVE_RESERVATION_STATUSES.has(reservationPayload.estado)) {
      const propertySnap = await transaction.get(doc(db, 'propiedades', reservationPayload.propiedad_id));
      if (!propertySnap.exists() || propertySnap.data().empresa_id !== reservationPayload.empresa_id ||
          (!preservesRoomAndNights && (propertySnap.data().activo !== true ||
            (propertySnap.data().estado_administrativo || 'normal') !== 'normal'))) {
        throw new Error('El alojamiento quedó inactivo o suspendido, cambió de empresa o ya no existe.');
      }
      if (!preservesRoomAndNights && /^empresa-[a-f0-9]{64}$/.test(reservationPayload.empresa_id)) {
        const companySnap=await transaction.get(doc(db,'empresas',reservationPayload.empresa_id));
        if (!companySnap.exists() || companySnap.data().activo !== true) throw new Error('La empresa está suspendida.');
      }
    }
    if (reservationPayload.unidad_id && ACTIVE_RESERVATION_STATUSES.has(reservationPayload.estado)) {
      const unit = await transaction.get(doc(db, 'propiedades', reservationPayload.propiedad_id, 'unidades', reservationPayload.unidad_id));
      const currentUnit = unit.exists() && normalizeUnitDoc(unit.data(), unit.id);
      if (!currentUnit || (!preservesRoomAndNights && !currentUnit.activa)) {
        throw new Error('La habitación quedó inactiva o ya no existe. Elegí otra habitación.');
      }
      if (reservationPayload.huespedes > currentUnit.capacidad_max &&
          (!preservesRoomAndNights || reservationPayload.huespedes > previous.huespedes)) {
        throw new Error('La cantidad de huéspedes supera la capacidad actual de la habitación.');
      }
      if (!['bloqueada','mantenimiento'].includes(reservationPayload.estado) && currentUnit.limites && reservationPayload.ninos != null &&
          (!preservesRoomAndNights || previous.huespedes!==reservationPayload.huespedes || previous.ninos!==reservationPayload.ninos) &&
          (reservationPayload.ninos<0 || !Number.isInteger(reservationPayload.ninos) ||
           reservationPayload.ninos>reservationPayload.huespedes || reservationPayload.ninos>currentUnit.capacidad_ninos ||
           reservationPayload.huespedes-reservationPayload.ninos>currentUnit.capacidad_adultos))
        throw Error('La cantidad de adultos o niños supera el límite de la habitación.');
      reservationPayload = { ...reservationPayload, capacidad_unidad: currentUnit.capacidad_max };
    }

    const previousLocks = new Set(reservationLockIdsFromData(previous || {}));
    const nextLocks = new Set(reservationLockIdsFromData(reservationPayload));

    for (const lockId of nextLocks) {
      const lockRef = doc(db, 'reserva_ocupacion', lockId);
      const lockSnap = await transaction.get(lockRef);
      if (lockSnap.exists()) {
        const lockData = lockSnap.data();
        if (lockData.reserva_id !== reservationRef.id) {
          throw new Error('Ya existe una reserva o bloqueo para esa unidad en alguna de las fechas elegidas.');
        }
      }
    }

    transaction.set(reservationRef, {
      ...reservationPayload,
      historial:bookingLog(previous,reservationPayload,reservationPayload.actualizado_por_nombre),
      updated_at: serverTimestamp(),
      ...(reservationId ? {} : { created_at: serverTimestamp() })
    }, { merge: true });

    for (const lockId of previousLocks) {
      if (!nextLocks.has(lockId)) {
        transaction.delete(doc(db, 'reserva_ocupacion', lockId));
      }
    }

    for (const lockId of nextLocks) {
      const parts = lockId.split('__');
      const dateISO = parts[parts.length - 1];
      transaction.set(doc(db, 'reserva_ocupacion', lockId), {
        reserva_id: reservationRef.id,
        propiedad_id: reservationPayload.propiedad_id,
        unidad_key: reservationPayload.unidad_key,
        fecha: dateISO,
        estado: reservationPayload.estado,
        updated_at: serverTimestamp()
      }, { merge: true });
    }
  });

  return reservationRef.id;
}

export async function deleteReservationWithLocks(reservationId,expected=null,motivo='',actor='') {
  if (!reservationId) {
    throw new Error('Falta el identificador de la reserva.');
  }

  const reservationRef = doc(db, 'reservas', reservationId);

  await runTransaction(db, async (transaction) => {
    const currentSnap = await transaction.get(reservationRef);
    if (!currentSnap.exists()) {
      throw new Error('La reserva que intentás eliminar ya no existe.');
    }

    const currentReservation = normalizeReservationDoc(currentSnap.data(), currentSnap.id);
    checkBookingVersion(currentReservation,expected);
    const currentLocks = new Set(reservationLockIdsFromData(currentReservation));

    // Preserve the booking history; only technical occupancy locks are removed.
    transaction.update(reservationRef, {
      estado: 'cancelada', motivo, actualizado_por_nombre:actor,
      historial:bookingLog(currentReservation,{estado:'cancelada',motivo},actor),
      updated_at: serverTimestamp(),
      actualizado_por: auth.currentUser?.uid || ''
    });

    for (const lockId of currentLocks) {
      transaction.delete(doc(db, 'reserva_ocupacion', lockId));
    }
  });
}

export async function assertPropertyCanBeDeactivated(profile, property) {
  if (!canManageProperties(profile, property) || !canAccessProperty(profile, property)) {
    throw new Error('No tenés permiso para desactivar este alojamiento.');
  }
  let reservations;
  try {
    reservations = await listReservationsForAvailability(profile, property.id, { requireFresh: true });
  } catch {
    throw new Error('No pudimos comprobar las reservas del alojamiento. Reintentá antes de desactivarlo.');
  }
  const today = todayISO();
  const pending = reservations.some(item => item.propiedad_id === property.id &&
    (canReadGlobally(profile) || item.empresa_id === profile.empresa_id) &&
    ACTIVE_RESERVATION_STATUSES.has(item.estado) && (!item.fecha_fin || item.fecha_fin > today));
  if (pending) {
    throw new Error('Este alojamiento tiene reservas o bloqueos vigentes o futuros. Resolvelos antes de desactivarlo.');
  }
}

export async function assertUnitCanBeDeactivated(profile, propertyId, unit) {
  let reservations;
  try {
    reservations = await listReservationsForAvailability(profile, propertyId,{requireFresh:true});
  } catch {
    throw new Error('No pudimos comprobar las reservas de la habitación. Reintentá antes de desactivarla.');
  }
  const today = todayISO();
  const aliases = [unit.id, unit.codigo, unit.nombre].map(normalizeText).filter(Boolean);
  const scheduled = reservations.some(item => item.propiedad_id === propertyId &&
    ACTIVE_RESERVATION_STATUSES.has(item.estado) && item.fecha_fin && item.fecha_fin > today &&
    (item.unidad_id ? item.unidad_id === unit.id :
      [item.unidad, item.unidad_nombre, item.unidad_key].map(normalizeText).some(key => key && aliases.includes(key))));
  if (scheduled) {
    throw new Error('La habitación tiene reservas o bloqueos en curso o futuros. Reasignalos o cancelalos antes de desactivarla.');
  }
}

export async function deletePropertyUnit(profile, propertyId, unit) {
  await assertUnitCanBeDeactivated(profile, propertyId, unit);
  await updateDoc(doc(db, 'propiedades', propertyId, 'unidades', unit.id), {
    activa: false, updated_at: serverTimestamp(), actualizado_por: auth.currentUser?.uid || ''
  });
}

export function reservationMatchesFilters(reserva, text = '', status = '') {
  const term = normalizeText(text);
  const haystack = normalizeText([
    reserva.cliente, reserva.id, reserva.telefono, String(reserva.telefono||"").replace(/\D/g,""),reserva.correo,reserva.documento,
    reserva.propiedad_nombre,
    reserva.unidad,
    reserva.unidad_nombre,
    reserva.observaciones
  ].join(' '));

  const byText = !term || term.split('-').every(word=>haystack.includes(word));
  const byStatus = !status || reserva.estado === status;
  return byText && byStatus;
}

export function propertyMatchesFilter(propiedad, text = '') {
  const term = normalizeText(text);
  if (!term) return true;
  const haystack = normalizeText([
    propiedad.nombre,
    propiedad.codigo,
    propiedad.tipo,
    propiedad.pais,
    propiedad.provincia,
    propiedad.ciudad,
    propiedad.codigo_postal,
    propiedad.direccion,
    propiedad.telefono,
    propiedad.email_contacto,
    propiedad.empresa_id
  ].join(' '));
  return haystack.includes(term);
}

export function userMatchesFilter(user, text = '') {
  const term = normalizeText(text);
  if (!term) return true;
  const haystack = normalizeText([
    user.nombre,
    user.email,
    user.rol,
    user.empresa_id
  ].join(' '));
  return haystack.includes(term);
}

export function fillSelectOptions(select, items, { valueKey = 'id', labelBuilder = (item) => item.nombre } = {}) {
  if (!select) return;
  const previousValue = select.value;
  select.innerHTML = items.map((item) =>
    `<option value="${escapeHtml(item[valueKey])}">${escapeHtml(labelBuilder(item))}</option>`
  ).join('');
  if ([...select.options].some(option => option.value === previousValue)) {
    select.value = previousValue;
  }
}

export function monthMatrix(date = new Date()) {
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  const start = new Date(first);
  const day = first.getDay();
  const offset = day === 0 ? 6 : day - 1;
  start.setDate(first.getDate() - offset);

  const matrix = [];
  for (let i = 0; i < 42; i += 1) {
    const current = new Date(start);
    current.setDate(start.getDate() + i);
    matrix.push(current);
  }
  return matrix;
}

export function dateToISO(date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function buildCalendarReservationsMap(reservas = []) {
  const map = new Map();

  reservas.forEach((reserva) => {
    if (!reserva.fecha_inicio || !reserva.fecha_fin) return;
    dateRangeNights(reserva.fecha_inicio, reserva.fecha_fin).forEach((dateISO) => {
      if (!map.has(dateISO)) map.set(dateISO, []);
      map.get(dateISO).push(reserva);
    });
  });

  return map;
}
