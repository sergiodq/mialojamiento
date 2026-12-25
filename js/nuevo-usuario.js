import {
  auth,
  db,
  doc,
  setDoc,
  updateDoc,
  serverTimestamp
} from './firebase-config.js';
import {
  requireAuth,
  confirmAppAction,
  canManageUsers,
  escapeHtml,
  canManageTargetUser,
  isSuperadmin,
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
  createUserWithSupportDocs
} from './app-helpers.js';
import { logoutUser, sendReset } from './auth.js';

let currentProfile = null;
let existingUser = null;
let scopedProperties = [];
let companyIds = [];
let availableProperties = [];
let newCompanyChoice = '__nueva_empresa__';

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

function updateRoleUI({ selectedCompany, selectedProperties = getCheckedPropertyIds() } = {}) {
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
  qs('#propiedadesAsignadasWrap').hidden = !isReception;
  qs('#empresaField').hidden = !isGlobalManager || !isLocal;

  const previous = selectedCompany ?? company.value;
  const choices = [
    ...companyIds.map(id => [id, id]),
    ...(role === ROLES.ADMIN ? [[newCompanyChoice, 'Nueva empresa…']] : []),
  ];
  const optionValues = ['', ...choices.map(([id]) => id)];
  if (company.options.length !== optionValues.length ||
      [...company.options].some((option, i) => option.value !== optionValues[i])) {
    company.innerHTML = '<option value="">Elegí una empresa</option>' + choices
      .map(([id, label]) => `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`).join('');
  }
  company.value = optionValues.includes(previous) ? previous : '';
  company.required = isGlobalManager && isLocal;
  company.disabled = !company.required;

  const addingCompany = company.required && company.value === newCompanyChoice;
  qs('#newCompanyField').hidden = !addingCompany;
  newCompanyId.required = addingCompany;
  newCompanyId.disabled = !addingCompany;
  const companyId = !isLocal ? '' : !isGlobalManager ? currentProfile.empresa_id || ''
    : addingCompany ? newCompanyId.value.trim() : company.value;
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
}

function populateRoleOptions() {
  const select = qs('[name="rol"]');
  const options = isSuperadmin(currentProfile)
    ? [[ROLES.RECEPCION, 'Recepción'], [ROLES.ADMIN, 'Administrador'], [ROLES.SOPORTE, 'Soporte'], [ROLES.SUPERADMIN, 'Superadmin']]
    : [[ROLES.RECEPCION, 'Recepción'], [ROLES.ADMIN, 'Administrador']];
  select.innerHTML = '<option value="">Elegí un rol</option>' + options
    .map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
}

async function loadCompanyAndPropertyOptions() {
  const [properties, users] = await Promise.all([
    listScopedProperties(currentProfile, { includeInactive: true }),
    isSuperadmin(currentProfile) ? listScopedUsers(currentProfile) : [],
  ]);
  scopedProperties = properties.filter(property => property.activo);
  companyIds = [...new Set([
    ...properties.map(property => property.empresa_id),
    ...users.map(user => user.empresa_id),
    existingUser?.empresa_id,
  ].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  while (companyIds.includes(newCompanyChoice)) newCompanyChoice += '_';
}

function renderActivationInstructions() {
  const pending = existingUser?.activo && !existingUser.eliminado && !existingUser.uid &&
    existingUser.estado_registro === REGISTRATION_STATES.PENDIENTE_AUTH;
  qs('#userActivation').hidden = !pending;
  qs('#userActivationCopy').hidden = !pending || !isAdmin(currentProfile);
  if (pending) qs('#userActivationEmail').textContent = existingUser.email;
}

function fillForm() {
  if (!existingUser) return;

  qs('[name="nombre"]').value = existingUser.nombre || '';
  qs('[name="email"]').value = existingUser.email || '';
  const roleSelect = qs('[name="rol"]');
  roleSelect.value = existingUser.rol || ROLES.RECEPCION;
  roleSelect.dispatchEvent(new window.Event('input', { bubbles: true }));
  const superTarget = existingUser.rol === ROLES.SUPERADMIN;
  const ownSuperadmin = superTarget && (existingUser.id === currentProfile.id || (existingUser.uid && existingUser.uid === currentProfile.uid));
  const protectedRole = superTarget && (ownSuperadmin || !isSuperadmin(currentProfile) || !existingUser.activo || existingUser.eliminado);
  roleSelect.disabled = Boolean(protectedRole);
  const roleHint = qs('#roleLockHint');
  roleHint.hidden = !superTarget;
  roleHint.textContent = protectedRole ? 'Este rol está protegido. No podés reducir tu propio acceso ni modificar una cuenta deshabilitada.' :
    'Cambiar el rol de otro superadmin requiere confirmación y queda registrado en auditoría.';
  roleSelect.dispatchEvent(new window.Event('m3:sync'));
  const emailInput = qs('[name="email"]');
  const lockHint = qs('#emailLockHint');
  if (existingUser.uid && emailInput) {
    emailInput.readOnly = true;
    lockHint.hidden = false;
  }

  updateRoleUI({
    selectedCompany: existingUser.empresa_id || '',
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
    if (!role) throw new Error('Elegí un rol para el usuario.');
    // The protected role transition must never use the ordinary client write path.
    if (existingUser?.rol === ROLES.SUPERADMIN && role !== ROLES.SUPERADMIN) {
      if (!isSuperadmin(currentProfile) || existingUser.id === currentProfile.id ||
          (existingUser.uid && existingUser.uid === currentProfile.uid)) {
        throw new Error('No podés cambiar tu propio rol de superadmin.');
      }
      const nombre = qs('[name="nombre"]', form).value.trim();
      const empresa_id = qs('[name="empresa_id"]', form).value.trim();
      const propiedad_ids = role === ROLES.RECEPCION ? getCheckedPropertyIds() : [];
      if (!nombre) throw new Error('Ingresá el nombre del usuario.');
      if ([ROLES.ADMIN, ROLES.RECEPCION].includes(role) && !empresa_id) throw new Error('Elegí la empresa del usuario.');
      if (role === ROLES.RECEPCION && !propiedad_ids.length) throw new Error('Asigná al menos un alojamiento activo.');
      const label = qs('[name="rol"]', form).selectedOptions[0]?.textContent || role;
      const scope = empresa_id ? ' Empresa: ' + empresa_id + '.' : '';
      if (!await confirmAppAction({title:'Cambiar rol de superadmin',
        message:`${existingUser.nombre || existingUser.email} dejará de tener acceso de superadmin y pasará a ${label}.${scope} El cambio quedará registrado.`,
        confirmLabel:'Cambiar rol',danger:true})) return;
      const token = await auth.currentUser?.getIdToken(true);
      if (!token) throw new Error('Volvé a iniciar sesión.');
      const response = await window.fetch('/api/change-superadmin-role',{method:'POST',
        headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},
        body:JSON.stringify({userId:existingUser.id,rol:role,nombre,empresa_id,propiedad_ids})});
      const result = await response.json().catch(()=>null);
      if (!response.ok || !result?.ok) throw new Error(result?.error || 'No se pudo cambiar el rol. Intentá nuevamente.');
      showToast('Rol actualizado. El cambio quedó registrado.','success','Guardado correcto');
      window.location.href = 'nuevo_usuario.html?id='+encodeURIComponent(existingUser.id)+'&ok=1';
      return;
    }
    const payload = buildUserPayloadFromForm(form, currentProfile, existingUser);
    if ([ROLES.ADMIN, ROLES.RECEPCION].includes(role)) {
      // The helper preserves old company values for legacy callers; this form
      // validates the explicit, current selection instead.
      payload.empresa_id = qs('[name="empresa_id"]', form).value;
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
    if (payload.rol === ROLES.RECEPCION) {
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
    if (existingUser?.uid && payload.email !== existingUser.email) {
      throw new Error('No se puede cambiar el email de un usuario que ya tiene Auth vinculado sin backend/Admin SDK.');
    }

    const index = await getEmailIndex(payload.email);
    const reusableUser = existingUser ? null : await findUserCandidateByEmail(payload.email);
    let savedId = existingUser?.id || '';
    let infoMessage = '';

    if (existingUser) {
      if (index && index.usuario_id && index.usuario_id !== existingUser.id) {
        throw new Error('Ese correo ya pertenece a otro usuario del sistema.');
      }

      payload.uid = existingUser.uid || '';
      payload.estado_registro = existingUser.uid ? REGISTRATION_STATES.ACTIVO : REGISTRATION_STATES.PENDIENTE_AUTH;

      await updateDoc(doc(db, 'usuarios', existingUser.id), {
        ...payload,
        updated_at: serverTimestamp()
      });

      await upsertUserSupportDocs(existingUser.id, payload, { previousEmail: existingUser.email });
      savedId = existingUser.id;
      infoMessage = existingUser.uid
        ? 'Usuario actualizado. Conserva su cuenta de acceso actual.'
        : 'Usuario actualizado. Sigue pendiente de completar su registro.';
    } else if (reusableUser || index?.usuario_id) {
      if (reusableUser && !reusableUser.eliminado && reusableUser.activo) {
        throw new Error('Ya existe un usuario activo con ese correo.');
      }

      const sourceUser = reusableUser || null;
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

      await setDoc(doc(db, 'usuarios', savedId), reactivatedPayload, { merge: true });
      await upsertUserSupportDocs(savedId, reactivatedPayload, { previousEmail: sourceUser?.email || payload.email });

      infoMessage = reactivatedPayload.uid
        ? 'Se reactivó el usuario, pero no podrá entrar hasta usar “Olvidé mi clave” y definir una nueva contraseña.'
        : 'Se reactivó el usuario. Quedó pendiente de registrarse en la pantalla de login.';
    } else {
      savedId = await createUserWithSupportDocs(payload);
      infoMessage = 'Usuario creado. Ahora debe usar “Activar cuenta”.';
    }

    showToast(infoMessage, 'success', 'Guardado correcto');
    window.location.href = `nuevo_usuario.html?id=${savedId}&ok=1`;
  } catch (error) {
    setFeedback(feedback, error.message || 'No se pudo guardar el usuario.', 'error');
  } finally {
    setButtonLoading(submit, false);
  }
}

async function init() {
  primeSidebarFromCache('usuarios');
  currentProfile = await requireAuth({ roles: ['superadmin', 'admin'], pageKey: 'usuarios' });
  if (!currentProfile || !canManageUsers(currentProfile)) return;

  const owner = isAdmin(currentProfile);
  if (owner) {
    qs('label[for="rol"]').textContent = 'Qué puede hacer';
    qs('#userActivationCopy').addEventListener('click', copyUserActivationLink);
  }
  const userId = getUserIdFromUrl();
  renderTopbar({
    title: userId ? 'Editar usuario' : 'Nuevo usuario',
    subtitle: owner ? 'Definí a qué puede acceder la persona.' : 'Creá perfiles, reactivá correos dados de baja y definí el alcance por empresa y propiedades.',
    actionsHtml: `<a class="btn-ghost ${owner ? 'owner-back-link' : ''}" href="usuarios.html">${owner ? '‹ Usuarios' : 'Volver al listado'}</a>`
  });

  bindCommonActions();
  populateRoleOptions();
  if (userId) {
    existingUser = await getUserById(userId);
    if (!existingUser) {
      setFeedback(qs('#formFeedback'), 'El usuario que querés editar no existe.', 'error');
      return;
    }
    if (!canManageTargetUser(currentProfile, existingUser)) {
      setFeedback(qs('#formFeedback'), 'No tenés permisos para modificar este usuario.', 'error');
      return;
    }
  }

  await loadCompanyAndPropertyOptions();
  if (existingUser) fillForm();
  else updateRoleUI();

  const recovery = qs('#userPasswordRecovery');
  const recoveryButton = qs('#sendUserPasswordReset');
  if (recovery && recoveryButton && existingUser?.activo && !existingUser.eliminado &&
      existingUser.uid && existingUser.email &&
      canManageTargetUser(currentProfile, existingUser)) {
    recovery.hidden = false;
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
  qs('#empresaChoice')?.addEventListener('change', () => updateRoleUI());
  qs('#newCompanyId')?.addEventListener('input', () => updateRoleUI());
  qs('#propiedadIdsChips')?.addEventListener('change', () => {
    syncPropertySelectFromChecks();
    updateSelectedPropertiesHint();
  });
  qs('#usuarioForm')?.addEventListener('submit', saveUser);
  qs('#usuarioForm button[type="submit"]').disabled = false;

  const params = new URLSearchParams(window.location.search);
  if (params.get('ok')) {
    showToast('Los cambios quedaron guardados.', 'success', 'Hecho');
  }
}

init().catch(error => {
  console.error('No se pudo preparar el formulario de usuarios.', error);
  setFeedback(qs('#formFeedback'), 'No se pudo cargar el formulario. Volvé a intentar.', 'error');
});
