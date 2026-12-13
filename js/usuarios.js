import {
  requireAuth,
  isAdmin,
  copyUserActivationLink,
  canManageUsers,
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
import { logoutUser } from './auth.js';

let currentProfile = null;
let users = [];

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

function renderTable(filtered = users, searching = false) {
  const tbody = qs('#usuariosBody');
  if (!tbody) return;

  const status = qs('#userListStatus');
  if (status) status.textContent = filtered.length === 1 ? '1 usuario' : filtered.length + ' usuarios';

  if (!filtered.length) {
    const emptyText = searching ? 'No hay usuarios que coincidan con tu búsqueda.' : 'No hay usuarios para mostrar.';
    tbody.innerHTML = `<tr><td colspan="8" class="table-empty">${emptyText}</td></tr>`;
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
            ${canManageTargetUser(currentProfile, user) ? `<a class="btn-secondary" href="nuevo_usuario.html?id=${encodeURIComponent(user.id)}">Editar</a>` : ''}
            ${owner && canManageTargetUser(currentProfile, user) && user.activo && !user.eliminado && !user.uid && user.estado_registro === 'pendiente_auth'
              ? '<button type="button" class="btn-ghost owner-copy-activation">Copiar enlace de activación</button>' : ''}
            ${canManageTargetUser(currentProfile, user) && user.rol !== 'superadmin' && (user.eliminado || (user.id !== currentProfile?.id && (!user.uid || user.uid !== currentProfile?.uid))) ?
              `${owner ? '<details class="owner-row-more"><summary>Más opciones</summary>' : ''}${user.eliminado
              ? `<button class="btn btnReactivateUser" data-id="${escapeHtml(user.id)}">Reactivar</button>`
              : ((user.id !== currentProfile?.id && user.uid !== currentProfile?.uid)
                  ? `<button class="btn-danger btnDeleteUser" data-id="${escapeHtml(user.id)}">Desactivar</button>`
                  : '')}${owner ? '</details>' : ''}` : ''}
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
  renderTable(filtered, Boolean(text.trim()));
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
  } catch (error) {
    console.error('[MiAlojamiento] No se pudo desactivar el usuario:', error);
    showToast('No pudimos desactivar el usuario. Intentá nuevamente.', 'error', 'No se pudo completar');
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
  } catch (error) {
    console.error('[MiAlojamiento] No se pudo reactivar el usuario:', error);
    showToast('No pudimos reactivar el usuario. Intentá nuevamente.', 'error', 'No se pudo completar');
  }
}

function bindTableActions() {
  qs('#usuariosBody')?.addEventListener('click', async (event) => {
    if (event.target.closest('.owner-copy-activation')) {
      await copyUserActivationLink();
      return;
    }
    const deleteButton = event.target.closest('.btnDeleteUser');
    if (deleteButton) {
      await handleDelete(deleteButton.dataset.id);
      return;
    }
    const reactivateButton = event.target.closest('.btnReactivateUser');
    if (reactivateButton) await handleReactivate(reactivateButton.dataset.id);
  });
}

async function loadUsers() {
  users = await listScopedUsers(currentProfile, { includeDeleted: true });
  applyFilters();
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
    actionsHtml: canManageUsers(currentProfile) && !isAdmin(currentProfile) ? `<a class="btn" href="nuevo_usuario.html">Nuevo usuario</a>` : ''
  });

  bindCommonActions();
  bindTableActions();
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
