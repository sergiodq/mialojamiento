import {
  requireAuth,
  isAdmin,
  copyUserActivationLink,
  canManageUsers,
  canAccessProperty,
  getPropertyById,
  canReadUsers,
  canManageTargetUser,
  escapeHtml,
  listScopedUsers,
  markUserAsDeleted,
  reactivateUser,
  renderTopbar,
  primeSidebarFromCache,
  userMatchesFilter,
  qs,
  showToast
} from './app-helpers.js';
import { logoutUser, sendReset } from './auth.js';

let currentProfile = null;
let users = [];
let mobileUserId = null;
let mobileDetailOrigin = null;
let propertyRequest = 0;
const propertyNames = new Map();

function bindCommonActions() {
  qs('#btnLogoutSidebar')?.addEventListener('click', logoutUser);
}

function roleLabel(role = '') {
  return {
    superadmin: 'Superadmin',
    soporte: 'Soporte',
    admin: 'Administrador',
    recepcion: 'Recepción'
  }[role] || role || '—';
}

function accessLabel(state = '') {
  return {
    activo: 'Cuenta activada',
    pendiente_auth: 'Pendiente',
    requiere_reset: 'Debe cambiar la contraseña'
  }[state] || 'Pendiente';
}

function ownerAccessBadge(user) {
  if (user.eliminado || !user.activo) return '<span class="badge red">Desactivado</span>';
  if (user.estado_registro === 'requiere_reset') return '<span class="badge orange">Cambiar contraseña</span>';
  if (user.estado_registro === 'activo' && user.uid) return '<span class="badge green">Puede ingresar</span>';
  return '<span class="badge orange">Falta activar</span>';
}

function userActions(user, { mobile = false } = {}) {
  if (!canManageTargetUser(currentProfile, user)) return '';
  const owner = isAdmin(currentProfile);
  const self = user.id === currentProfile?.id || (user.uid && user.uid === currentProfile?.uid);
  const edit = `<a class="btn-secondary" href="nuevo_usuario.html?id=${encodeURIComponent(user.id)}">Editar</a>`;
  const copy = owner && user.activo && !user.eliminado && !user.uid && user.estado_registro === 'pendiente_auth'
    ? '<button type="button" class="btn-ghost owner-copy-activation">Copiar enlace de activación</button>' : '';
  // El administrador nunca puede ver ni asignar la contraseña existente:
  // únicamente solicitar que Firebase envíe un enlace de recuperación.
  const recovery = user.activo && !user.eliminado && user.uid && user.email
    ? `<button type="button" class="btn-ghost btnSendPasswordReset" data-id="${escapeHtml(user.id)}">Enviar recuperación de contraseña</button>` : '';
  const id = escapeHtml(user.id);
  const accountAction = user.rol !== 'superadmin' && !self
    ? (user.eliminado
      ? `<button type="button" class="btn btnReactivateUser" data-id="${id}">Reactivar</button>`
      : `<button type="button" class="btn-danger btnDeleteUser" data-id="${id}">Desactivar</button>`)
    : '';
  if (mobile) return `<div class="user-detail-primary">${edit}${copy}${recovery}</div>${accountAction ? `<div class="user-detail-account">${accountAction}</div>` : ''}`;
  const additional = recovery + accountAction;
  return edit + copy + (additional
    ? `<details class="owner-row-more"><summary>Más opciones</summary>${additional}</details>`
    : '');
}

function renderMobileList(filtered, searching) {
  if (document.body.dataset.usersMobile !== 'ready') return;
  qs('#mobileUsersList').innerHTML = filtered.map(user => `
    <li><button type="button" class="mobile-user-row" data-user-detail="${escapeHtml(user.id)}" aria-haspopup="dialog">
      <span class="mobile-user-identity"><strong>${escapeHtml(user.nombre || '—')}</strong><span>${escapeHtml(roleLabel(user.rol))}</span></span>
      ${ownerAccessBadge(user)}<span class="mobile-user-chevron" aria-hidden="true">›</span>
    </button></li>
  `).join('') || `<li class="mobile-users-empty">${searching ? 'No hay usuarios que coincidan con tu búsqueda.' : 'No hay usuarios para mostrar.'}</li>`;
}

async function findProperty(id) {
  if (!propertyNames.has(id)) {
    const request = getPropertyById(id).catch(() => {
      propertyNames.delete(id);
      return null;
    });
    propertyNames.set(id, request);
  }
  return propertyNames.get(id);
}

function renderMobileDetail(user) {
  const requestId = ++propertyRequest;
  const renderField = (label, value) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`;
  qs('#mobileUserDetailTitle').textContent = user.nombre || 'Usuario sin nombre';
  qs('#mobileUserDetailAccess').innerHTML = ownerAccessBadge(user);
  const ids = [...new Set(user.propiedad_ids || [])];
  qs('#mobileUserFields').innerHTML =
    renderField('Correo', user.email || 'Sin correo') +
    renderField('Rol', roleLabel(user.rol)) +
    (!isAdmin(currentProfile) && user.empresa_id ? renderField('Empresa', user.empresa_id) : '') +
    `<div><dt>Alojamientos asignados</dt><dd id="mobileUserProperties">${ids.length ? 'Cargando alojamientos…' : 'Sin asignaciones específicas'}</dd></div>`;
  qs('#mobileUserActions').innerHTML = userActions(user, {mobile: true});
  if (!ids.length) return;
  void Promise.all(ids.map(findProperty)).then(properties => {
    if (requestId !== propertyRequest || user.id !== mobileUserId) return;
    const names = properties.map(property => property && canAccessProperty(currentProfile, property) && property.empresa_id === user.empresa_id ? property.nombre : '').filter(Boolean);
    const missing = ids.length - names.length;
    qs('#mobileUserProperties').textContent = [names.join(', '), missing ? `${missing} sin nombre disponible` : ''].filter(Boolean).join(' · ');
  });
}

function setupMobileUsers() {
  const detail = qs('#mobileUserDetail');
  if (typeof detail?.showModal !== 'function') return;
  document.body.dataset.usersMobile = 'ready';
  const media = window.matchMedia('(max-width: 839px)');
  media.addEventListener?.('change', event => {
    if (!event.matches && detail.open) detail.close();
  });
  qs('#mobileUsersList').addEventListener('click', event => {
    const trigger = event.target.closest('[data-user-detail]');
    if (!trigger || !media.matches) return;
    const user = users.find(item => item.id === trigger.dataset.userDetail);
    if (!user) return;
    mobileUserId = user.id;
    mobileDetailOrigin = trigger;
    qs('#mobileUserFeedback').textContent = '';
    renderMobileDetail(user);
    detail.showModal();
    qs('#mobileUserBack').focus();
  });
  qs('#mobileUserBack').addEventListener('click', () => detail.close());
  detail.addEventListener('close', () => {
    mobileUserId = null;
    ++propertyRequest;
    const focus = mobileDetailOrigin?.isConnected ? mobileDetailOrigin : qs('#filtroUsuario');
    mobileDetailOrigin = null;
    focus?.focus({preventScroll: true});
  });
  qs('#mobileUserFilters').addEventListener('click', event => {
    const button = event.currentTarget;
    button.setAttribute('aria-expanded', String(button.getAttribute('aria-expanded') !== 'true'));
  });
}

function renderTable(filtered = users, searching = false) {
  const tbody = qs('#usuariosBody');
  if (!tbody) return;

  const status = qs('#userListStatus');
  if (status) status.textContent = filtered.length === 1 ? '1 usuario' : filtered.length + ' usuarios';

  if (!filtered.length) {
    const emptyText = searching ? 'No hay usuarios que coincidan con tu búsqueda.' : 'No hay usuarios para mostrar.';
    tbody.innerHTML = `<tr><td colspan="${isAdmin(currentProfile) ? 6 : 8}" class="table-empty">${emptyText}</td></tr>`;
    return;
  }

  const owner = isAdmin(currentProfile);
  tbody.innerHTML = filtered
    .map((user) => `
      <tr>
        <td data-label="Usuario"><strong>${escapeHtml(user.nombre || '—')}</strong></td>
        <td data-label="Email">${escapeHtml(user.email)}</td>
        <td data-label="Rol">${escapeHtml(roleLabel(user.rol))}</td>
        ${owner ? '' : `<td data-label="Ámbito">${escapeHtml(user.empresa_id || '—')}</td>`}
        <td data-label="Propiedades">${user.propiedad_ids?.length ? `${user.propiedad_ids.length} asignada${user.propiedad_ids.length === 1 ? '' : 's'}` : '—'}</td>
        ${owner ? '' : `<td data-label="Activación">${accessLabel(user.estado_registro)}</td>`}
        <td data-label="Estado">${owner ? ownerAccessBadge(user) : user.eliminado ? '<span class="badge red">Desactivado</span>' : (user.activo ? '<span class="badge green">Activo</span>' : '<span class="badge orange">Inactivo</span>')}</td>
        <td data-label="Acciones">
          <div class="table-actions">
            ${userActions(user)}
          </div>
        </td>
      </tr>
    `)
    .join('');
}

function applyFilters() {
  const text = qs('#filtroUsuario')?.value || '';
  const includeDeleted = qs('#verBajas')?.checked || false;
  const filtered = users.filter((item) => userMatchesFilter(item, text) && (includeDeleted ? true : !item.eliminado));
  const searching = Boolean(text.trim());
  renderTable(filtered, searching);
  renderMobileList(filtered, searching);
  const filterButton = qs('#mobileUserFilters');
  if (filterButton) filterButton.textContent = includeDeleted ? 'Filtros (1)' : 'Filtros';
}

async function handleDelete(userId) {
  const target = users.find((item) => item.id === userId);
  if (!target) return;

  if (target.id === currentProfile?.id || (target.uid && target.uid === currentProfile?.uid)) {
    showToast('No podés desactivar tu propio usuario.', 'error', 'Acción no permitida');
    return;
  }

  if (!window.confirm(`¿Querés desactivar a ${target.nombre || target.email}?`)) return;

  try {
    await markUserAsDeleted(currentProfile, target);
    showToast('El usuario quedó desactivado.', 'success', 'Usuario actualizado');
    await loadUsers();
    return true;
  } catch (error) {
    console.error('[MiAlojamiento] No se pudo desactivar el usuario:', error);
    showToast('No pudimos desactivar el usuario. Intentá nuevamente.', 'error', 'No se pudo completar');
    return false;
  }
}

async function handleReactivate(userId) {
  const target = users.find((item) => item.id === userId);
  if (!target) return;

  if (!window.confirm(`¿Querés reactivar a ${target.nombre || target.email}?`)) return;

  try {
    await reactivateUser(currentProfile, target);
    showToast('El usuario volvió a estar activo.', 'success', 'Usuario reactivado');
    await loadUsers();
    return true;
  } catch (error) {
    console.error('[MiAlojamiento] No se pudo reactivar el usuario:', error);
    showToast('No pudimos reactivar el usuario. Intentá nuevamente.', 'error', 'No se pudo completar');
    return false;
  }
}

async function handlePasswordRecovery(userId, button) {
  const target = users.find(user => user.id === userId);
  if (!target || !canManageTargetUser(currentProfile, target) ||
      !target.activo || target.eliminado || !target.uid || !target.email) {
    showToast('Este usuario no tiene una cuenta activa habilitada para recuperación.', 'error', 'Acción no disponible');
    return false;
  }
  if (!window.confirm(`¿Enviar un enlace para restablecer la contraseña a ${target.email}? La persona deberá crear su nueva contraseña desde el correo recibido.`)) return;
  const oldText = button?.textContent;
  if (button) {
    button.disabled = true;
    button.textContent = 'Enviando enlace…';
  }
  try {
    await sendReset(target.email);
    showToast('Se solicitó el envío del enlace de recuperación. Pedile que revise su correo y la carpeta de spam.', 'success', 'Recuperación solicitada');
    return true;
  } catch (error) {
    console.error('[DondeParar] Error al solicitar recuperación de contraseña:', error);
    showToast('No se pudo solicitar la recuperación. Revisá la configuración de Firebase Authentication e intentá nuevamente.', 'error', 'No se pudo enviar');
    return false;
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = oldText;
    }
  }
}

function bindUserActions(container) {
  container?.addEventListener('click', async (event) => {
    const feedback = container.id === 'mobileUserActions' ? qs('#mobileUserFeedback') : null;
    if (event.target.closest('.owner-copy-activation')) {
      const copied = await copyUserActivationLink({announce: !feedback});
      if (feedback && copied) feedback.textContent = 'Enlace de activación copiado.';
      return;
    }
    const resetButton = event.target.closest('.btnSendPasswordReset');
    if (resetButton) {
      const result = await handlePasswordRecovery(resetButton.dataset.id, resetButton);
      if (feedback && result !== undefined) {
        feedback.textContent = result
          ? 'Se solicitó un enlace para recuperar la contraseña. La persona debe revisar su correo.'
          : 'No se pudo solicitar la recuperación de contraseña.';
      }
      return;
    }
    const deleteButton = event.target.closest('.btnDeleteUser');
    if (deleteButton) {
      const result = await handleDelete(deleteButton.dataset.id);
      if (feedback && result !== undefined) {
        feedback.textContent = result ? 'El usuario quedó desactivado.' : 'No pudimos desactivar el usuario. Intentá nuevamente.';
        if (result) qs('#mobileUserBack').focus();
      }
      return;
    }
    const reactivateButton = event.target.closest('.btnReactivateUser');
    if (reactivateButton) {
      const result = await handleReactivate(reactivateButton.dataset.id);
      if (feedback && result !== undefined) {
        feedback.textContent = result ? 'El usuario volvió a estar activo.' : 'No pudimos reactivar el usuario. Intentá nuevamente.';
        if (result) qs('#mobileUserBack').focus();
      }
    }
  });
}

async function loadUsers() {
  users = await listScopedUsers(currentProfile, { includeDeleted: true });
  applyFilters();
  const selected = users.find(user => user.id === mobileUserId);
  if (selected) renderMobileDetail(selected);
  else if (mobileUserId) qs('#mobileUserDetail').close();
}

async function init() {
  primeSidebarFromCache('usuarios');
  currentProfile = await requireAuth({ roles: ['superadmin', 'admin', 'soporte'], pageKey: 'usuarios' });
  if (!currentProfile || !canReadUsers(currentProfile)) return;

  if (isAdmin(currentProfile)) {
    const headers = qs('.table-wrap thead').querySelectorAll('th');
    headers[2].textContent = 'Qué puede hacer';
    headers[6].textContent = 'Acceso';
    headers[5].remove();
    headers[3].remove();
    qs('#ownerUserAdd').href = 'nuevo_usuario.html';
    qs('#ownerUserAdd').hidden = false;
  }
  renderTopbar({
    title: 'Usuarios',
    subtitle: canManageUsers(currentProfile) ? 'Administrá los accesos de tu equipo.' : 'Consulta global de usuarios. Los accesos solo pueden modificarse por un administrador autorizado.',
    actionsHtml: canManageUsers(currentProfile)
      ? `<a class="btn ${isAdmin(currentProfile) ? 'mobile-user-create' : 'global-user-create'}" href="nuevo_usuario.html"><span class="user-create-plus" aria-hidden="true">+ </span>Nuevo usuario</a>`
      : ''
  });

  bindCommonActions();
  setupMobileUsers();
  bindUserActions(qs('#usuariosBody'));
  bindUserActions(qs('#mobileUserActions'));
  qs('#filtroUsuario')?.addEventListener('input', applyFilters);
  qs('#verBajas')?.addEventListener('change', applyFilters);

  try {
    await loadUsers();
  } catch (error) {
    console.error('[MiAlojamiento] No se pudieron cargar los usuarios:', error);
    showToast('No pudimos cargar los usuarios. Intentá nuevamente.', 'error', 'No se pudo cargar');
  }
}

init();
