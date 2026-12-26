import {
  requireAuth,
  confirmAppAction,
  isAdmin,
  isSuperadmin,
  isPendingCompanyAdmin,
  companyAssignmentOptions,
  listCompanies,
  setCompanyEnabled,
  assignCompanyAndActivatePendingAdmin,
  listScopedProperties,
  copyUserActivationLink,
  canManageUsers,
  canAccessProperty,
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
let companies = [];
const companyLabel = id => companies.find(item => item.id === id)?.nombre || id || '';
let mobileUserId = null;
let mobileDetailOrigin = null;
let scopedProperties = null;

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

function activationState(user) {
  if (user.estado_registro === 'requiere_reset') return 'reset';
  return user.estado_registro === 'activo' && user.uid ? 'active' : 'pending';
}

function isEnabled(user) {
  return user.activo && !user.eliminado;
}

function userBadge(kind, label) {
  return `<span class="users-badge users-badge-${kind}">${label}</span>`;
}

function ownerAccessBadge(user) {
  if (!isEnabled(user)) return userBadge('disabled', user.eliminado ? 'Desactivado' : 'Inactivo');
  if (activationState(user) === 'reset') return userBadge('pending', 'Cambiar contraseña');
  if (activationState(user) === 'active') return userBadge('enabled', 'Puede ingresar');
  return userBadge('pending', 'Activación pendiente');
}

function accessBadges(user) {
  if (isAdmin(currentProfile)) return ownerAccessBadge(user);
  if (isPendingCompanyAdmin(user)) return userBadge('pending', 'Empresa pendiente') + userBadge('disabled', 'Inactivo');
  const state = isEnabled(user) ? userBadge('enabled', 'Habilitado') : userBadge('disabled', user.eliminado ? 'Desactivado' : 'Inactivo');
  const activation = activationState(user);
  return state + userBadge(activation === 'active' ? 'neutral' : 'pending',
    { active: 'Cuenta activada', pending: 'Activación pendiente', reset: 'Cambiar contraseña' }[activation]);
}

function identity(user, { mobile = false } = {}) {
  const originalName = user.nombre || 'Usuario sin nombre';
  const demoPrefix = /^DEMO\s*[·:–—-]\s*/iu;
  const demo = demoPrefix.test(originalName);
  const name = demo ? originalName.replace(demoPrefix, '').trim() || originalName : originalName;
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0] || '').join('').toLocaleUpperCase('es');
  return `<span class="users-avatar" aria-hidden="true">${escapeHtml(initials)}</span>
    <span class="mobile-user-identity"><span class="users-name-line"><strong>${escapeHtml(name)}</strong>${demo ? '<span class="users-demo-tag">DEMO</span>' : ''}</span> ${mobile ? '' : `<span>${escapeHtml(user.email || 'Sin correo')}</span>`}</span>`;
}

function pendingAssignmentAction(user, mobile = false) {
  return isSuperadmin(currentProfile) && isPendingCompanyAdmin(user)
    ? '<button type="button" class="btn-secondary btnAssignCompany ' + (mobile ? 'users-mobile-edit' : '') +
       '" data-id="' + escapeHtml(user.id) + '" aria-haspopup="dialog">' +
       (mobile ? 'Asignar' : 'Asignar empresa') + '</button>'
    : '';
}

function userActions(user, { mobile = false } = {}) {
  if (!canManageTargetUser(currentProfile, user)) return '';
  if (isPendingCompanyAdmin(user)) return pendingAssignmentAction(user);
  const owner = isAdmin(currentProfile);
  const self = user.id === currentProfile?.id || (user.uid && user.uid === currentProfile?.uid);
  const edit = `<a class="btn-secondary users-edit" href="nuevo_usuario.html?id=${encodeURIComponent(user.id)}">Editar</a>`;
  const copy = owner && user.activo && !user.eliminado && !user.uid && user.estado_registro === 'pendiente_auth'
    ? '<button type="button" class="btn-ghost owner-copy-activation">Copiar enlace de activación</button>' : '';
  // El administrador nunca puede ver ni asignar la contraseña existente:
  // únicamente solicitar que Firebase envíe un enlace de recuperación.
  const recovery = user.activo && !user.eliminado && user.uid && user.email
    ? `<button type="button" class="btn-ghost btnSendPasswordReset" data-id="${escapeHtml(user.id)}">Enviar recuperación de contraseña</button>` : '';
  const id = escapeHtml(user.id);
  const accountAction = user.rol !== 'superadmin' && !self
    ? (!isEnabled(user)
      ? `<button type="button" class="btn btnReactivateUser" data-id="${id}">Reactivar</button>`
      : `<button type="button" class="btn-danger btnDeleteUser" data-id="${id}">Desactivar</button>`)
    : '';
  if (mobile) return `<div class="user-detail-primary">${edit}${copy}${recovery}</div>${accountAction ? `<div class="user-detail-account">${accountAction}</div>` : ''}`;
  const additional = copy + recovery + accountAction;
  return edit + (additional
    ? `<details class="owner-row-more"><summary aria-label="Más opciones para ${escapeHtml(user.nombre || user.email || 'usuario')}" title="Más opciones">⋮</summary><div class="users-action-menu">${additional}</div></details>`
    : '');
}

function renderMobileList(filtered, searching) {
  if (document.body.dataset.usersMobile !== 'ready') return;
  qs('#mobileUsersList').innerHTML = filtered.map(user => `
    <li class="users-mobile-card">
      <button type="button" class="mobile-user-row" data-user-detail="${escapeHtml(user.id)}" aria-haspopup="dialog">
        ${identity(user, { mobile: true })}<span class="mobile-user-chevron" aria-hidden="true">›</span>
        <span class="users-mobile-meta">${escapeHtml(roleLabel(user.rol))}${!isAdmin(currentProfile) && user.empresa_id ? ' · ' + escapeHtml(companyLabel(user.empresa_id)) : ''}</span>
        <span class="users-mobile-meta users-mobile-properties">${escapeHtml(mobilePropertyLabel(user))}</span>
        <span class="users-mobile-access">${accessBadges(user)}</span>
      </button>
      ${isPendingCompanyAdmin(user) ? pendingAssignmentAction(user, true) : canManageTargetUser(currentProfile, user) ? `<a class="users-mobile-edit" href="nuevo_usuario.html?id=${encodeURIComponent(user.id)}">Editar</a>` : ''}
    </li>
  `).join('') || `<li class="mobile-users-empty">${searching ? 'No hay usuarios que coincidan con los filtros.' : 'No hay usuarios para mostrar.'}</li>`;
}

function propertyAccess(user) {
  if (user.rol === 'superadmin') return { label: 'Acceso global', names: [] };
  if (user.rol === 'soporte') return { label: 'Consulta global', names: [] };
  if (!user.empresa_id) return { label: 'Sin empresa', names: [] };
  const ids = new Set(user.propiedad_ids || []);
  if (user.rol !== 'admin' && !ids.size) return { label: 'Sin asignaciones', names: [] };
  if (scopedProperties === null) return { label: 'No disponible', names: [] };
  const properties = scopedProperties.filter(property =>
    property.empresa_id === user.empresa_id &&
    canAccessProperty(currentProfile, property) &&
    (user.rol === 'admin' || ids.has(property.id)));
  const names = properties.map(property =>
    (property.nombre || 'Sin nombre') + (property.activo ? '' : ' (inactivo)'));
  const missing = user.rol === 'admin' ? 0 : ids.size - properties.length;
  if (!names.length && !missing) return { label: 'Sin alojamientos', names };
  if (missing) names.push(missing + (missing === 1 ? ' asignación no disponible' : ' asignaciones no disponibles'));
  const count = properties.length;
  return { label: count + (count === 1 ? ' alojamiento' : ' alojamientos') + (missing ? ' · ' + missing + (missing === 1 ? ' no disponible' : ' no disponibles') : ''), names };
}

function mobilePropertyLabel(user) {
  const {label, names} = propertyAccess(user);
  return names.length === 1 ? names[0] : label;
}

function propertyAccessCell(user) {
  const {label, names} = propertyAccess(user);
  if (!names.length) return escapeHtml(label);
  if (names.length <= 2) return names.map(name => '<span class="user-property-name">' + escapeHtml(name) + '</span>').join('');
  return '<details class="user-property-details"><summary>' + escapeHtml(label) + '</summary>' +
    names.map(name => '<span class="user-property-name">' + escapeHtml(name) + '</span>').join('') + '</details>';
}

function renderMobileDetail(user) {
  const renderField = (label, value) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`;
  qs('#mobileUserDetailTitle').textContent = user.nombre || 'Usuario sin nombre';
  qs('#mobileUserDetailAccess').innerHTML = accessBadges(user);
  const properties = propertyAccess(user);
  qs('#mobileUserFields').innerHTML =
    renderField('Correo', user.email || 'Sin correo') +
    renderField('Rol', roleLabel(user.rol)) +
    (!isAdmin(currentProfile) && (user.empresa_id || isPendingCompanyAdmin(user)) ? renderField('Empresa', companyLabel(user.empresa_id) || 'Sin asignar') : '') +
    `<div><dt>Alojamientos del usuario</dt><dd id="mobileUserProperties">${properties.names.length ? properties.names.map(name => '<span class="user-property-name">' + escapeHtml(name) + '</span>').join('') : escapeHtml(properties.label)}</dd></div>`;
  qs('#mobileUserActions').innerHTML = userActions(user, {mobile: true});
}

function setupMobileUsers() {
  const detail = qs('#mobileUserDetail');
  if (typeof detail?.showModal !== 'function') return;
  document.body.dataset.usersMobile = 'ready';
  const media = window.matchMedia('(max-width: 1199px)');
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
    const focus = mobileDetailOrigin?.isConnected ? mobileDetailOrigin : qs('#filtroUsuario');
    mobileDetailOrigin = null;
    focus?.focus({preventScroll: true});
  });
}

function renderTable(filtered = users, searching = false) {
  const tbody = qs('#usuariosBody');
  if (!tbody) return;
  const owner = isAdmin(currentProfile);
  qs('#userListStatus').textContent = filtered.length === 1 ? '1 usuario' : filtered.length + ' usuarios';
  tbody.innerHTML = filtered.map(user => `
    <tr>
      <td data-label="Usuario"><div class="users-identity">${identity(user)}</div></td>
      <td data-label="Rol">${escapeHtml(roleLabel(user.rol))}</td>
      ${owner ? '' : `<td data-label="Ámbito">${escapeHtml(companyLabel(user.empresa_id) || (isPendingCompanyAdmin(user) ? 'Sin asignar' : '—'))}</td>`}
      <td data-label="Propiedades">${propertyAccessCell(user)}</td>
      <td data-label="Estado y activación"><div class="users-access">${accessBadges(user)}</div></td>
      <td data-label="Acciones"><div class="users-actions">${userActions(user) || '<span class="users-readonly">Solo lectura</span>'}</div></td>
    </tr>
  `).join('') || `<tr><td colspan="${owner ? 5 : 6}" class="table-empty">${searching ? 'No hay usuarios que coincidan con los filtros.' : 'No hay usuarios para mostrar.'}</td></tr>`;
}

const filterIds = ['userRoleFilter', 'userScopeFilter', 'userStateFilter', 'userActivationFilter'];

function updateFilterOptions() {
  const fill = (id, values, label) => {
    const select = qs('#' + id);
    const previous = select.value;
    const option = (text, value) => {
      const element = document.createElement('option');
      element.textContent = text;
      element.value = value;
      return element;
    };
    select.replaceChildren(option('Todos', ''), ...values.map(value => option(label(value), value)));
    if (values.includes(previous)) select.value = previous;
  };
  fill('userRoleFilter', [...new Set(users.map(user => user.rol).filter(Boolean))].sort(), roleLabel);
  fill('userScopeFilter', [...new Set(users.map(user => user.empresa_id).filter(Boolean))].sort((a,b) => a.localeCompare(b, 'es')), companyLabel);
}

function renderSummary() {
  const enabled = users.filter(isEnabled);
  qs('#usersTotal').textContent = users.filter(user => !user.eliminado).length;
  qs('#usersEnabled').textContent = enabled.length;
  qs('#usersPending').textContent = enabled.filter(user => activationState(user) === 'pending').length;
  qs('#userSummary').hidden = false;
}

function applyFilters() {
  const text = qs('#filtroUsuario').value;
  const includeDeleted = qs('#verBajas').checked;
  const [role, scope, state, activation] = filterIds.map(id => qs('#' + id).value);
  const filtered = users.filter(user =>
    (userMatchesFilter(user, text) || companyLabel(user.empresa_id).toLocaleLowerCase('es').includes(text.trim().toLocaleLowerCase('es')) || roleLabel(user.rol).toLocaleLowerCase('es').includes(text.trim().toLocaleLowerCase('es'))) &&
    (includeDeleted || !user.eliminado) &&
    (!role || user.rol === role) &&
    (!scope || user.empresa_id === scope) &&
    (!state || (state === 'enabled') === Boolean(isEnabled(user))) &&
    (!activation || activationState(user) === activation));
  const count = [role, scope, state, activation, includeDeleted].filter(Boolean).length;
  const searching = Boolean(text.trim() || count);
  renderTable(filtered, searching);
  renderMobileList(filtered, searching);
  qs('#mobileUserFilters').textContent = count ? `Filtros (${count})` : 'Filtros';
}

let assignment = null;
let assignmentBusy = false;
let assignmentOrigin = null;

function renderCompanyOptions(companies) {
  const options = qs('#assignCompanyOptions');
  options.replaceChildren();
  companies.forEach((company, index) => {
    const label = document.createElement('label');
    label.className = 'assign-company-option';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'assignmentCompany';
    radio.value = String(index);
    const text = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = companyLabel(company.id);
    const detail = document.createElement('small');
    detail.textContent = company.properties.length
      ? company.properties.join(' · ')
      : 'Sin alojamientos activos';
    text.append(name, detail);
    label.append(radio, text);
    options.append(label);
  });
  if (!companies.length) options.textContent = 'No hay empresas existentes disponibles.';
}

async function openCompanyAssignment(userId, origin) {
  const user = users.find(item => item.id === userId);
  const dialog = qs('#assignCompanyDialog');
  if (!isSuperadmin(currentProfile) || !isPendingCompanyAdmin(user) || dialog.open ||
      typeof dialog.showModal !== 'function') return;
  assignment = { user, companies: [] };
  const request = assignment;
  assignmentOrigin = origin;
  qs('#assignCompanyDescription').textContent = (user.nombre || user.email) +
    ' podrá administrar los alojamientos, reservas y usuarios de la empresa elegida.';
  qs('#assignCompanyFeedback').textContent = 'Cargando empresas…';
  qs('#assignCompanySubmit').disabled = true;
  qs('#assignCompanyCancel').disabled = false;
  renderCompanyOptions([]);
  dialog.showModal();
  qs('#assignCompanyCancel').focus();
  try {
    const properties = await listScopedProperties(currentProfile, {includeInactive: true});
    if (assignment !== request || !dialog.open) return;
    request.companies = companyAssignmentOptions(properties, users).filter(item => !companies.some(c=>c.id===item.id && !c.activo));
    for (const company of companies.filter(c=>c.activo)) {
      const found = request.companies.find(item=>item.id===company.id);
      if(found) found.source={collection:'empresas',id:company.id};
      else request.companies.push({id:company.id,source:{collection:'empresas',id:company.id},properties:[]});
    }
    renderCompanyOptions(request.companies);
    qs('#assignCompanyFeedback').textContent = request.companies.length ? '' : 'Creá primero una empresa desde la gestión de usuarios o alojamientos.';
  } catch (error) {
    if (assignment !== request) return;
    qs('#assignCompanyFeedback').textContent = 'No pudimos cargar las empresas. Cerrá y volvé a intentar.';
    console.error('No se pudieron cargar empresas', error);
  }
}

function setupCompanyAssignment() {
  const dialog = qs('#assignCompanyDialog');
  const form = qs('#assignCompanyForm');
  const submit = qs('#assignCompanySubmit');
  const cancel = qs('#assignCompanyCancel');
  const feedback = qs('#assignCompanyFeedback');
  const chosen = () => {
    const option = form.querySelector('input[name="assignmentCompany"]:checked');
    return option && assignment?.companies[Number(option.value)];
  };
  form.addEventListener('change', () => { submit.disabled = !chosen() || assignmentBusy; });
  cancel.addEventListener('click', () => { if (!assignmentBusy) dialog.close(); });
  dialog.addEventListener('cancel', event => { if (assignmentBusy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    assignment = null;
    const focus = assignmentOrigin?.isConnected ? assignmentOrigin :
      qs('#mobileUserDetail').open ? qs('#mobileUserBack') : qs('#filtroUsuario');
    assignmentOrigin = null;
    focus?.focus({preventScroll:true});
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const company = chosen();
    if (!company || !assignment || assignmentBusy || !dialog.open) return;
    assignmentBusy = true;
    submit.disabled = cancel.disabled = true;
    form.querySelectorAll('input').forEach(input => input.disabled = true);
    feedback.textContent = 'Asignando empresa y habilitando…';
    try {
      await assignCompanyAndActivatePendingAdmin(currentProfile, assignment.user, company);
    } catch (error) {
      console.error('No se pudo asignar empresa', error);
      feedback.textContent = error.message || 'No se pudo completar. Volvé a intentar.';
      assignmentBusy = false;
      submit.disabled = cancel.disabled = false;
      form.querySelectorAll('input').forEach(input => input.disabled = false);
      return;
    }
    assignmentBusy = false;
    dialog.close();
    showToast('Empresa asignada. El usuario ya puede ingresar.', 'success', 'Usuario habilitado');
    try {
      await loadUsers();
      (qs('#mobileUserDetail').open ? qs('#mobileUserBack') : qs('#filtroUsuario'))?.focus({preventScroll:true});
    }
    catch (error) {
      console.error('Cambios guardados, listado no actualizado', error);
      showToast('Los cambios se guardaron. Actualizá la página para ver el resultado.', 'success', 'Usuario habilitado');
    }
  });
}

async function handleDelete(userId) {
  const target = users.find((item) => item.id === userId);
  if (!target) return;

  if (target.id === currentProfile?.id || (target.uid && target.uid === currentProfile?.uid)) {
    showToast('No podés desactivar tu propio usuario.', 'error', 'Acción no permitida');
    return;
  }

  if (!await confirmAppAction({title:'Desactivar usuario', message:`¿Querés desactivar a ${target.nombre || target.email}? La cuenta dejará de tener acceso hasta que la reactives.`, confirmLabel:'Desactivar', danger:true})) return;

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
  if (isPendingCompanyAdmin(target)) return openCompanyAssignment(userId, null);

  if (!await confirmAppAction({title:'Reactivar usuario', message:`¿Querés reactivar a ${target.nombre || target.email}?`, confirmLabel:'Reactivar'})) return;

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
  if (!await confirmAppAction({title:'Recuperación de contraseña', message:`¿Enviar un enlace a ${target.email}? La persona deberá crear su nueva contraseña desde el correo recibido.`, confirmLabel:'Enviar enlace'})) return;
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
    const assignButton = event.target.closest('.btnAssignCompany');
    if (assignButton) { await openCompanyAssignment(assignButton.dataset.id, assignButton); return; }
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

function renderCompanies() {
  const panel = qs('#companyManagement');
  if (!panel || !isSuperadmin(currentProfile)) return;
  panel.hidden=false;
  const list=qs('#companyList');
  list.replaceChildren();
  if (companies.unavailable) list.textContent = 'No se pudo consultar empresas. Revisá la configuración de Firebase.';
  else if (!companies.length) list.textContent = 'Todavía no hay empresas registradas con el nuevo modelo.';
  for (const company of companies) {
    const item=document.createElement('div'); item.className='company-item';
    const name=document.createElement('strong'); name.textContent=company.nombre;
    const count=document.createElement('small'); count.textContent=users.filter(u=>u.empresa_id===company.id && !u.eliminado).length+' usuarios · '+(company.activo?'Activa':'Suspendida');
    const info=document.createElement('div'); info.append(name,count);
    const button=document.createElement('button'); button.type='button'; button.className='btn-secondary';
    button.textContent=company.activo?'Suspender':'Habilitar';
    button.addEventListener('click',async()=>{
      if(!await confirmAppAction({title:button.textContent+' empresa',message:company.activo?'Se bloqueará el acceso de los usuarios de '+company.nombre+' sin borrar sus datos.':'Se habilitarán los accesos individuales que estén activos.',confirmLabel:button.textContent,danger:company.activo}))return;
      button.disabled=true;
      try { await setCompanyEnabled(currentProfile,company,!company.activo); await loadUsers(); }
      catch { qs('#companyFeedback').textContent='No pudimos cambiar el estado. Reintentá.'; button.disabled=false; }
    });
    item.append(info,button); list.append(item);
  }
}
async function loadUsers() {
  [users, companies, scopedProperties] = await Promise.all([listScopedUsers(currentProfile, { includeDeleted: true }),listCompanies(currentProfile),listScopedProperties(currentProfile, {includeInactive: true}).catch(() => null)]);
  renderCompanies();
  updateFilterOptions();
  renderSummary();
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
    qs('#userScopeHeader').remove();
    qs('#userScopeField').hidden = true;
  }
  renderTopbar({
    title: 'Usuarios',
    subtitle: canManageUsers(currentProfile) ? 'Administrá los accesos de tu equipo.' : 'Consulta global de usuarios. Los accesos solo pueden modificarse por un administrador autorizado.',
    actionsHtml: canManageUsers(currentProfile)
      ? `<a class="btn global-user-create" href="nuevo_usuario.html${isSuperadmin(currentProfile) ? '?cliente=1' : ''}"><span class="user-create-plus" aria-hidden="true">+ </span>${isSuperadmin(currentProfile) ? 'Nuevo cliente' : 'Nuevo usuario'}</a>${isSuperadmin(currentProfile) ? '<a class="btn-ghost" href="nuevo_usuario.html">Nuevo usuario</a>' : ''}`
      : ''
  });

  bindCommonActions();
  setupMobileUsers();
  setupCompanyAssignment();
  bindUserActions(qs('#mobileUsersList'));
  qs('#mobileUserFilters').addEventListener('click', event => {
    const button = event.currentTarget;
    button.setAttribute('aria-expanded', String(button.getAttribute('aria-expanded') !== 'true'));
  });
  bindUserActions(qs('#usuariosBody'));
  bindUserActions(qs('#mobileUserActions'));
  qs('#filtroUsuario')?.addEventListener('input', applyFilters);
  qs('#verBajas')?.addEventListener('change', applyFilters);
  filterIds.forEach(id => qs('#' + id).addEventListener('change', applyFilters));
  qs('#clearUserFilters').addEventListener('click', () => {
    filterIds.forEach(id => qs('#' + id).value = '');
    qs('#verBajas').checked = false;
    qs('#filtroUsuario').value = '';
    // Notify the shared Material controls when values are cleared programmatically.
    filterIds.forEach(id => qs('#' + id).dispatchEvent(new window.Event('change', { bubbles: true })));
    applyFilters();
  });
  document.addEventListener('click', event => {
    document.querySelectorAll('.owner-row-more[open]').forEach(menu => {
      if (!menu.contains(event.target)) menu.open = false;
    });
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !document.querySelector('#dpAppDialog[open]')) document.querySelectorAll('.owner-row-more[open]').forEach(menu => {
      menu.open = false;
      menu.querySelector('summary').focus();
    });
  });

  try {
    await loadUsers();
    const assignId = new URLSearchParams(window.location.search).get('asignar');
    if (assignId) await openCompanyAssignment(assignId, null);
  } catch (error) {
    console.error('[MiAlojamiento] No se pudieron cargar los usuarios:', error);
    qs('#userListStatus').textContent = 'No se pudieron cargar los usuarios.';
    showToast('No pudimos cargar los usuarios. Intentá nuevamente.', 'error', 'No se pudo cargar');
  }
}

init();
