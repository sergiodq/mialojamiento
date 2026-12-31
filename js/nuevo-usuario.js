import * as firebase from './firebase-config.js';
const { db, doc, setDoc, updateDoc, serverTimestamp } = firebase;
import {
  requireAuth,
  confirmAppAction,
  canManageUsers,
  escapeHtml,
  canManageTargetUser,
  isSuperadmin,
  isPendingCompanyAdmin,
  isAdmin,
  copyUserActivationLink,
  ROLES,
  REGISTRATION_STATES,
  renderTopbar,
  primeSidebarFromCache,
  listScopedProperties,
  listScopedUsers,
  getPropertyById,
  getUserById,
  getEmailIndex,
  findUserCandidateByEmail,
  buildUserPayloadFromForm,
  qs,
  showToast,
  setFeedback,
  setButtonLoading,
  upsertUserSupportDocs,
  createUserWithSupportDocs,
  updateUserWithSupportDocs,
  listCompanies,
  normalizeText
} from './app-helpers.js';
import { logoutUser, sendReset, sendActivationInvitation } from './auth.js';

let currentProfile = null;
let existingUser = null;
let scopedProperties = [];
let companyIds = [];
let companies = [];
const companyLabel = id => companies.find(company => company.id === id)?.nombre || id;
let availableProperties = [];
function creatingCompany(role) {
  return isSuperadmin(currentProfile) && !existingUser && role === ROLES.ADMIN;
}

function getCheckedPropertyIds() {
  return [...document.querySelectorAll('#propiedadIdsChips input[type="checkbox"]:checked')]
    .map((input) => input.value)
    .filter(Boolean);
}

function syncPropertySelectFromChecks() {
  const select = qs('[name="propiedad_ids"]');
  if (!select) return;
  const selectedIds = new Set(getCheckedPropertyIds());
  [...select.options].forEach((option) => {
    option.selected = selectedIds.has(option.value);
  });
}

function updateSelectedPropertiesHint() {
  const hint = qs('#propiedadesSelectedHint');
  if (!hint) return;
  const selected = getCheckedPropertyIds().length;
  hint.textContent = selected
    ? `Seleccionados: ${selected} de ${availableProperties.length}.`
    : 'Elegí uno o más alojamientos activos de esta empresa.';
}

function renderPropertyCheckboxes(selectedIds = []) {
  const container = qs('#propiedadIdsChips');
  if (!container) return;

  const selectedSet = new Set(selectedIds || []);

  if (!availableProperties.length) {
    container.innerHTML = '';
    syncPropertySelectFromChecks();
    qs('#propiedadesSelectedHint').textContent = qs('[name="empresa_id"]').value
      ? 'No hay alojamientos activos en esta empresa. Cargá uno antes de crear el acceso de recepción.'
      : 'Elegí una empresa para ver sus alojamientos.';
    return;
  }

  container.innerHTML = availableProperties
    .map((property) => `
      <label class="checkbox-chip property-checkbox-item">
        <input type="checkbox" value="${escapeHtml(property.id)}" ${selectedSet.has(property.id) ? 'checked' : ''}>
        <span>
          <strong>${escapeHtml(property.nombre)}</strong>
          <small>${escapeHtml(property.codigo || property.ciudad || property.id)}</small>
        </span>
      </label>
    `)
    .join('');

  syncPropertySelectFromChecks();
  updateSelectedPropertiesHint();
}

function bindCommonActions() {
  qs('#btnLogoutSidebar')?.addEventListener('click', logoutUser);
}

function getUserIdFromUrl() {
  return new URLSearchParams(window.location.search).get('id') || '';
}

function updateRoleUI({ selectedProperties = getCheckedPropertyIds() } = {}) {
  const role = qs('[name="rol"]').value;
  const isReception = role === ROLES.RECEPCION;
  const isLocal = isReception || role === ROLES.ADMIN;
  const isGlobalManager = isSuperadmin(currentProfile);
  const company = qs('#empresaChoice');
  const newCompanyId = qs('#newCompanyId');

  const roleDescriptions = {
    [ROLES.SUPERADMIN]: 'Administra todas las empresas y sus accesos.',
    [ROLES.SOPORTE]: 'Consulta todas las empresas y edita datos de contacto y notas permitidas.',
    [ROLES.ADMIN]: 'Administra los alojamientos, reservas y usuarios de su empresa.',
    [ROLES.RECEPCION]: 'Gestiona las reservas de los alojamientos que le asignés.'
  };
  qs('#roleScopeHint').textContent = roleDescriptions[role] || 'Elegí qué podrá hacer esta persona.';
  const locked = isGlobalManager && Boolean(existingUser);
  qs('#propiedadesAsignadasWrap').hidden = !isReception;
  const addingCompany = creatingCompany(role);
  qs('#empresaField').hidden = !isGlobalManager || !isLocal || !locked;

  const choices = [
    ...(locked && existingUser.empresa_id ? [[existingUser.empresa_id, companyLabel(existingUser.empresa_id)]] : []),
  ];
  const optionValues = ['', ...choices.map(([id]) => id)];
  if (company.options.length !== optionValues.length ||
      [...company.options].some((option, i) => option.value !== optionValues[i])) {
    company.innerHTML = '<option value="">Elegí una empresa</option>' + choices
      .map(([id, label]) => `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`).join('');
  }
  company.value = locked ? existingUser.empresa_id : '';
  company.required = false;
  company.disabled = true;
  qs('#empresaHint').textContent = 'La empresa está vinculada y no puede cambiarse.';

  qs('#newCompanyField').hidden = !addingCompany;
  qs('#companyAdminTitle').hidden = !addingCompany;
  qs('#companyInvitationHint').hidden = !addingCompany;
  newCompanyId.required = addingCompany;
  newCompanyId.disabled = !addingCompany;
  qs('#newCompanyPhone').disabled = !addingCompany;
  const companyId = !isLocal ? '' : !isGlobalManager ? currentProfile.empresa_id || ''
    : addingCompany ? newCompanyId.value.trim() : existingUser?.empresa_id || '';
  qs('[name="empresa_id"]').value = companyId;
  company.dispatchEvent(new window.Event('input', { bubbles: true }));

  // Use exact company IDs so a similar name or a different company can never
  // silently keep a reception assignment when this selection changes.
  availableProperties = isReception && companyId
    ? scopedProperties.filter(property => property.empresa_id === companyId)
    : [];
  qs('[name="propiedad_ids"]').innerHTML = availableProperties.map(property =>
    `<option value="${escapeHtml(property.id)}">${escapeHtml(property.nombre)}</option>`).join('');
  renderPropertyCheckboxes(selectedProperties);
  if (locked) qs('#propiedadIdsChips').querySelectorAll('input').forEach(input => input.disabled = true);
}

function populateRoleOptions() {
  const select = qs('[name="rol"]');
  const options = isSuperadmin(currentProfile)
    ? [[ROLES.ADMIN, 'Administrador de nueva empresa'], [ROLES.SOPORTE, 'Soporte'], [ROLES.SUPERADMIN, 'Superadmin']]
    : [[ROLES.RECEPCION, 'Recepción'], [ROLES.ADMIN, 'Administrador']];
  select.innerHTML = '<option value="">Elegí un rol</option>' + options
    .map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
}

async function loadCompanyAndPropertyOptions() {
  const [properties, users, registeredCompanies] = await Promise.all([
    listScopedProperties(currentProfile, { includeInactive: true }),
    isSuperadmin(currentProfile) ? listScopedUsers(currentProfile) : [],
    listCompanies(currentProfile),
  ]);
  companies = registeredCompanies;
  scopedProperties = properties.filter(property => property.activo);
  companyIds = [...new Set([
    ...companies.filter(company => company.activo).map(company => company.id),
    ...properties.map(property => property.empresa_id),
    ...users.map(user => user.empresa_id),
    existingUser?.empresa_id,
  ].filter(id => id && !companies.some(company => company.id === id && !company.activo)))].sort((a, b) => a.localeCompare(b, 'es'));
}

function renderActivationInstructions() {
  const pending = existingUser?.activo && !existingUser.eliminado && !existingUser.uid &&
    existingUser.estado_registro === REGISTRATION_STATES.PENDIENTE_AUTH;
  qs('#userActivation').hidden = !pending;
  qs('#userActivationCopy').hidden = !pending || !canManageUsers(currentProfile);
  qs('#sendActivationInvitation').hidden = !pending || !canManageUsers(currentProfile);
  if (pending) qs('#userActivationEmail').textContent = existingUser.email;
}

function fillForm() {
  if (!existingUser) return;

  qs('[name="nombre"]').value = existingUser.nombre || '';
  qs('[name="email"]').value = existingUser.email || '';
  const roleSelect = qs('[name="rol"]');
  if (![...roleSelect.options].some(option=>option.value===existingUser.rol)) roleSelect.add(new window.Option('Recepción', existingUser.rol));
  roleSelect.value = existingUser.rol || ROLES.RECEPCION;
  roleSelect.dispatchEvent(new window.Event('input', { bubbles: true }));
  const ownSuperadmin = existingUser.rol === ROLES.SUPERADMIN || (isSuperadmin(currentProfile) && ['admin','recepcion'].includes(existingUser.rol));
  qs('[name="rol"]').disabled = Boolean(ownSuperadmin);
  qs('#roleLockHint').hidden = !ownSuperadmin;
  if (ownSuperadmin && existingUser.rol !== ROLES.SUPERADMIN) qs('#roleLockHint').textContent = 'El rol y los alojamientos los gestiona su empresa.';
  const emailInput = qs('[name="email"]');
  const lockHint = qs('#emailLockHint');
  if ((existingUser.uid || (isSuperadmin(currentProfile) && ['admin','recepcion'].includes(existingUser.rol))) && emailInput) {
    emailInput.readOnly = true;
    lockHint.hidden = false;
  }

  updateRoleUI({
    selectedProperties: existingUser.propiedad_ids || [],
  });
  renderActivationInstructions();
}

async function saveUser(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const feedback = qs('#formFeedback');
  const submit = qs('button[type="submit"]', form);
  setFeedback(feedback, '');

  try {
    setButtonLoading(submit, true, existingUser ? 'Guardando...' : 'Creando...');

    const role = qs('[name="rol"]', form).value;
    const addingCompany = creatingCompany(role);
    const newCompanyName = qs('#newCompanyId').value.trim();
    const company = addingCompany ? { nombre: newCompanyName, telefono: qs('#newCompanyPhone').value.trim() } : null;
    if (company && (!company.nombre || companyIds.some(id => normalizeText(companyLabel(id)) === normalizeText(company.nombre)))) {
      throw new Error('Ingresá un nombre de empresa nuevo que no esté registrado.');
    }
    if (!role) throw new Error('Elegí un rol para el usuario.');
    if (isSuperadmin(currentProfile) && !existingUser && ['admin','recepcion'].includes(role) && !company) {
      throw new Error('Solo podés crear el primer administrador junto con una nueva empresa.');
    }
    const payload = buildUserPayloadFromForm(form, currentProfile, existingUser);
    if ([ROLES.ADMIN, ROLES.RECEPCION].includes(role)) {
      // The helper preserves old company values for legacy callers; this form
      // validates the explicit, current selection instead.
      payload.empresa_id = qs('[name="empresa_id"]', form).value;
    }
    if (isSuperadmin(currentProfile) && existingUser) {
      if (payload.empresa_id !== existingUser.empresa_id) throw new Error('No se puede trasladar un usuario entre empresas.');
      payload.propiedad_ids = existingUser.propiedad_ids || [];
      payload.propiedad_id = existingUser.propiedad_id || '';
    }
    if (!payload.nombre) {
      throw new Error('Ingresá el nombre del usuario.');
    }
    if (!payload.email) {
      throw new Error('Ingresá el correo.');
    }
    if (!payload.empresa_id && ![ROLES.SUPERADMIN, ROLES.SOPORTE].includes(payload.rol)) {
      throw new Error('Definí un ámbito/empresa para el usuario.');
    }
    if (payload.rol === ROLES.RECEPCION && !(isSuperadmin(currentProfile) && existingUser)) {
      if (!payload.propiedad_ids.length) throw new Error('Asigná al menos un alojamiento para recepción.');
      if (payload.propiedad_ids.length > 20) throw new Error('Podés asignar hasta 20 alojamientos por usuario.');
      const assigned = await Promise.all(payload.propiedad_ids.map(getPropertyById));
      if (assigned.some(property => !property?.activo || property.empresa_id !== payload.empresa_id)) {
        throw new Error('Elegí únicamente alojamientos activos de la empresa seleccionada.');
      }
    }
    if (!isSuperadmin(currentProfile) && payload.rol === ROLES.SUPERADMIN) {
      throw new Error('Solo un superadmin puede crear otro superadmin.');
    }
    if (existingUser && (existingUser.uid || (isSuperadmin(currentProfile) && ['admin','recepcion'].includes(existingUser.rol))) && payload.email !== existingUser.email) {
      throw new Error('No se puede cambiar el email de un usuario que ya tiene Auth vinculado sin backend/Admin SDK.');
    }

    const index = await getEmailIndex(payload.email);
    const reusableUser = existingUser ? null : await findUserCandidateByEmail(payload.email);
    let savedId = existingUser?.id || '';
    let infoMessage = '';

    if (company && (existingUser || reusableUser || index?.usuario_id)) throw new Error('Para crear una empresa con un nuevo administrador, usá un correo que no esté registrado.');

    if (existingUser) {
      if (index && index.usuario_id && index.usuario_id !== existingUser.id) {
        throw new Error('Ese correo ya pertenece a otro usuario del sistema.');
      }

      payload.uid = existingUser.uid || '';
      payload.estado_registro = existingUser.estado_registro;

      await updateUserWithSupportDocs(existingUser.id, payload, { previousEmail: existingUser.email });
      savedId = existingUser.id;
      infoMessage = existingUser.uid
        ? 'Usuario actualizado. Conserva su cuenta de acceso actual.'
        : 'Usuario actualizado. Sigue pendiente de completar su registro.';
    } else if (reusableUser || index?.usuario_id) {
      if (reusableUser && !reusableUser.eliminado && reusableUser.activo) {
        throw new Error('Ya existe un usuario activo con ese correo.');
      }

      const sourceUser = reusableUser || null;
      if ((sourceUser?.empresa_id ?? index?.empresa_id ?? '') !== payload.empresa_id) throw new Error('Ese correo pertenece a otra empresa y no se puede trasladar.');
      if (isSuperadmin(currentProfile) && ['admin','recepcion'].includes(sourceUser?.rol || index?.rol)) throw new Error('La empresa debe gestionar la reactivación de este usuario.');
      const recoveredUid = sourceUser?.uid || index?.uid || '';

      const reactivatedPayload = {
        ...payload,
        uid: recoveredUid,
        activo: true,
        eliminado: false,
        eliminado_at: null,
        eliminado_por: '',
        estado_registro: recoveredUid
          ? REGISTRATION_STATES.REQUIERE_RESET
          : REGISTRATION_STATES.PENDIENTE_AUTH,
        created_at: sourceUser?.created_at || payload.created_at || serverTimestamp(),
        creado_por: sourceUser?.creado_por || payload.creado_por || (currentProfile.uid || currentProfile.id || ''),
        updated_at: serverTimestamp()
      };

      savedId = sourceUser?.id || index?.usuario_id || '';
      if (!savedId) {
        throw new Error('No se pudo determinar qué usuario reactivar.');
      }

      await updateUserWithSupportDocs(savedId, reactivatedPayload, { previousEmail: sourceUser?.email || payload.email });

      infoMessage = reactivatedPayload.uid
        ? 'Se reactivó el usuario, pero no podrá entrar hasta usar “Olvidé mi clave” y definir una nueva contraseña.'
        : 'Se reactivó el usuario. Quedó pendiente de registrarse en la pantalla de login.';
    } else {
      if (company && companies.unavailable) throw new Error('No se pudo consultar empresas. Revisá las reglas de Firebase antes de crear la empresa.');
      savedId = await createUserWithSupportDocs(payload, company);
      infoMessage = company ? 'Empresa y administrador creados. Puede solicitar el enlace de activación.' : 'Usuario creado. Puede solicitar el enlace de activación.';
      try {
        await sendActivationInvitation(payload.email);
        infoMessage = company ? 'Empresa y administrador creados. Se solicitó el envío de la invitación.' : 'Usuario creado. Se solicitó el envío de la invitación.';
      } catch {
        // Creation stays committed so an operator can retry sending without duplicates.
        window.location.href = 'nuevo_usuario.html?id=' + encodeURIComponent(savedId) + '&invitacion=pendiente';
        return;
      }
    }

    showToast(infoMessage, 'success', 'Guardado correcto');
    window.location.href = `nuevo_usuario.html?id=${savedId}&ok=1`;
  } catch (error) {
    setFeedback(feedback, error.message || 'No se pudo guardar el usuario.', 'error');
  } finally {
    setButtonLoading(submit, false);
  }
}

function bindOwnPassword(uid) {
  const panel = qs('#ownPassword');
  const form = qs('#passwordForm');
  const feedback = qs('#passwordFeedback');
  const submit = form.querySelector('button');
  const current = qs('#currentPassword'), next = qs('#nextPassword'), repeat = qs('#repeatPassword');
  qs('#passwordAccount').defaultValue = firebase.auth.currentUser.email;
  panel.hidden = false;
  panel.addEventListener('toggle', () => {
    if (!panel.open) { form.reset(); setFeedback(feedback); }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const user = firebase.auth.currentUser;
    const fail = message => setFeedback(feedback, message, 'error');
    if (!user?.email || user.uid !== uid) return fail('La sesión cambió. Volvé a ingresar.');
    if (next.value !== repeat.value) return fail('Las contraseñas nuevas no coinciden.');
    if (next.value === current.value) return fail('Elegí una contraseña distinta de la actual.');
    const password = next.value;
    setFeedback(feedback);
    setButtonLoading(submit,true,'Actualizando…');
    try {
      const credential = firebase.EmailAuthProvider.credential(user.email, current.value);
      await firebase.reauthenticateWithCredential(user, credential);
      if (firebase.auth.currentUser !== user) return fail('La sesión cambió. Volvé a ingresar.');
      await firebase.updatePassword(user, password);
      form.reset();
      setFeedback(feedback,'Tu contraseña se actualizó correctamente.','success');
    } catch (error) {
      current.value = '';
      const messages = {
        'auth/invalid-credential':'La contraseña actual es incorrecta.',
        'auth/wrong-password':'La contraseña actual es incorrecta.',
        'auth/weak-password':'Elegí una contraseña más segura.',
        'auth/too-many-requests':'Hubo demasiados intentos. Probá más tarde.'
      };
      fail(messages[error.code] || 'No pudimos cambiar tu contraseña. Volvé a intentarlo.');
    } finally {
      setButtonLoading(submit,false);
    }
  });
}

async function init() {
  primeSidebarFromCache('usuarios');
  currentProfile = await requireAuth({ roles: ['superadmin', 'admin'], pageKey: 'usuarios' });
  if (!currentProfile || !canManageUsers(currentProfile)) return;

  const owner = isAdmin(currentProfile);
  if (owner) qs('label[for="rol"]').textContent = 'Qué puede hacer';
  qs('#userActivationCopy').addEventListener('click', copyUserActivationLink);
  qs('#sendActivationInvitation').addEventListener('click',async () => {
    const button=qs('#sendActivationInvitation');
    button.disabled=true;
    try {
      await sendActivationInvitation(existingUser.email);
      setFeedback(qs('#activationFeedback'),'Se solicitó el envío. Pedile que revise su correo.','success');
    } catch {
      setFeedback(qs('#activationFeedback'),'No pudimos enviar el enlace. Revisá la configuración de Firebase o reintentá.','error');
    } finally { button.disabled=false; }
  });
  const userId = getUserIdFromUrl();
  const clientMode = !userId && isSuperadmin(currentProfile) && new URLSearchParams(window.location.search).get('cliente') === '1';
  renderTopbar({
    title: userId ? 'Editar usuario' : clientMode ? 'Nueva empresa' : 'Nuevo usuario',
    subtitle: clientMode ? 'Registrá la empresa y su primer administrador.' : owner ? 'Definí a qué puede acceder la persona.' : 'Creá perfiles, reactivá correos dados de baja y definí el alcance por empresa y propiedades.',
    actionsHtml: `<a class="btn-ghost ${owner ? 'owner-back-link' : ''}" href="usuarios.html">${owner ? '‹ Usuarios' : clientMode ? 'Volver' : 'Volver al listado'}</a>`
  });

  bindCommonActions();
  populateRoleOptions();
  if (userId) {
    existingUser = await getUserById(userId);
    if (!existingUser) {
      setFeedback(qs('#formFeedback'), 'El usuario que querés editar no existe.', 'error');
      return;
    }
    if (isSuperadmin(currentProfile) && isPendingCompanyAdmin(existingUser)) {
      window.location.href = 'usuarios.html?asignar=' + encodeURIComponent(existingUser.id);
      return;
    }
    if (!canManageTargetUser(currentProfile, existingUser)) {
      setFeedback(qs('#formFeedback'), 'No tenés permisos para modificar este usuario.', 'error');
      return;
    }
  }

  await loadCompanyAndPropertyOptions();
  if (existingUser) fillForm();
  else if (clientMode) {
    qs('[name="rol"]').value = ROLES.ADMIN;
    qs('[name="rol"]').disabled = true;
    const form=qs('#usuarioForm');
    form.classList.add('new-client-form');
    qs('[name="rol"]').closest('.field').hidden=true;
    qs('#userFormIntro').hidden = true;
    document.title = 'DondeParar · Nueva empresa';
    qs('#usuarioForm button[type="submit"]').textContent = 'Crear empresa y administrador';
    updateRoleUI();
  } else updateRoleUI();

  const recovery = qs('#userPasswordRecovery');
  const recoveryButton = qs('#sendUserPasswordReset');
  if (recovery && recoveryButton && existingUser?.activo && !existingUser.eliminado &&
      existingUser.uid && existingUser.email &&
      canManageTargetUser(currentProfile, existingUser)) {
    recovery.hidden = false;
    if (existingUser.uid === firebase.auth.currentUser?.uid && existingUser.uid === currentProfile.uid) {
      bindOwnPassword(existingUser.uid);
      recovery.querySelector('p').textContent = 'Si olvidaste tu contraseña, podés solicitar un enlace por correo.';
      recoveryButton.textContent = 'Enviar enlace a mi correo';
    }
    recoveryButton.addEventListener('click', async () => {
      const feedback = qs('#userPasswordRecoveryFeedback');
      setFeedback(feedback, '');
      if (!await confirmAppAction({title:'Recuperación de contraseña', message:`¿Enviar un enlace a ${existingUser.email}? La persona elegirá su nueva contraseña desde el correo.`, confirmLabel:'Enviar enlace'})) return;
      recoveryButton.disabled = true;
      const label = recoveryButton.textContent;
      recoveryButton.textContent = 'Enviando enlace…';
      try {
        await sendReset(existingUser.email);
        setFeedback(feedback, 'Se solicitó el enlace de recuperación. Pedile que revise su correo y spam.', 'success');
      } catch (error) {
        console.error('[DondeParar] No se pudo solicitar recuperación:', error);
        setFeedback(feedback, 'No pudimos solicitar el enlace de recuperación. Intentá de nuevo en unos minutos.', 'error');
      } finally {
        recoveryButton.disabled = false;
        recoveryButton.textContent = label;
      }
    });
  }

  qs('[name="rol"]')?.addEventListener('change', () => updateRoleUI());
  qs('#newCompanyId')?.addEventListener('input', () => updateRoleUI());
  qs('#propiedadIdsChips')?.addEventListener('change', () => {
    syncPropertySelectFromChecks();
    updateSelectedPropertiesHint();
  });
  qs('#usuarioForm')?.addEventListener('submit', saveUser);
  qs('#usuarioForm button[type="submit"]').disabled = false;

  const params = new URLSearchParams(window.location.search);
  if (params.get('invitacion') === 'pendiente') setFeedback(qs('#activationFeedback'), 'El usuario fue creado. No se pudo enviar la invitación; usá Enviar invitación para reintentar.', 'warning');
  if (params.get('ok')) {
    showToast('Los cambios quedaron guardados.', 'success', 'Hecho');
  }
}

init().catch(error => {
  console.error('No se pudo preparar el formulario de usuarios.', error);
  setFeedback(qs('#formFeedback'), 'No se pudo cargar el formulario. Volvé a intentar.', 'error');
});
