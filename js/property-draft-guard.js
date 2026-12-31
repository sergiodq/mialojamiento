/* Borradores de alojamientos aislados por usuario y formulario. Sin datos en servidor. */
const MAX_AGE = 7 * 24 * 60 * 60 * 1000;
export function formSnapshot(form) {
  const values = {};
  const groups = new Set();
  for (const field of form.querySelectorAll('input[name],select[name],textarea[name]')) {
    if (field.disabled || field.readOnly || field.type === 'hidden' || field.type === 'password' || field.type === 'file') continue;
    if (field.type === 'checkbox' && form.querySelectorAll('input[type="checkbox"][name="'+field.name+'"]').length > 1) {
      if (!groups.has(field.name)) { values[field.name] = []; groups.add(field.name); }
      if (field.checked) values[field.name].push(field.value);
      continue;
    }
    if (field.type === 'checkbox' || field.type === 'radio') {
      if (field.type === 'radio' && !field.checked) continue;
      if (field.type === 'checkbox' && field.name in values) {
        const old = values[field.name];
        values[field.name] = Array.isArray(old) ? [...old, field.checked ? field.value : ''] : [old, field.checked ? field.value : ''];
      } else values[field.name] = field.type === 'checkbox' ? field.checked : field.value;
    } else if (field.multiple) {
      values[field.name] = [...field.options].filter(option => option.selected).map(option => option.value);
    } else values[field.name] = field.value;
  }
  return values;
}

export function restoreFormSnapshot(form, values = {}) {
  for (const field of form.querySelectorAll('input[name],select[name],textarea[name]')) {
    if (field.disabled || field.readOnly || field.type === 'hidden' || field.type === 'password' || field.type === 'file') continue;
    if (!Object.prototype.hasOwnProperty.call(values, field.name)) continue;
    const value = values[field.name];
    if (field.type === 'checkbox') {
      field.checked = Array.isArray(value) ? value.includes(field.value) : value === true;
    } else if (field.type === 'radio') {
      field.checked = field.value === value;
    } else if (field.multiple && Array.isArray(value)) {
      for (const option of field.options) option.selected = value.includes(option.value);
    } else field.value = String(value ?? '');
    field.dispatchEvent(new form.ownerDocument.defaultView.Event('change', {bubbles: true}));
  }
}

export function createPropertyDraftGuard({ form, keyPrefix, storage, confirm = null, confirmAsync = null, beforeRestore = () => {}, onRestore = () => {} }) {
  let key = '';
  let baseline = '';
  let active = false;
  let saving = false;
  const serialize = () => JSON.stringify(formSnapshot(form));
  const dirty = () => active && !saving && serialize() !== baseline;
  const draftKey = suffix => keyPrefix + ':' + suffix;
  const read = () => {
    try {
      const raw = storage.getItem(key);
      if (!raw) return null;
      const draft = JSON.parse(raw);
      if (!draft || typeof draft.updatedAt !== 'number' || Date.now() - draft.updatedAt > MAX_AGE || !draft.values || typeof draft.values !== 'object') {
        storage.removeItem(key);
        return null;
      }
      return draft;
    } catch { return null; }
  };
  const persist = () => {
    if (!dirty() || !key) return;
    try { storage.setItem(key, JSON.stringify({updatedAt: Date.now(), values: formSnapshot(form)})); } catch {}
  };
  const clear = () => { try { if (key) storage.removeItem(key); } catch {} };
  const open = (suffix) => {
    active = true;
    saving = false;
    key = draftKey(suffix);
    baseline = serialize();
    const draft = read();
    if (!draft) return;
    const applyDecision = accepted => {
      if (accepted) {
        beforeRestore(draft.values);
        restoreFormSnapshot(form, draft.values);
        onRestore();
      } else clear();
    };
    if (confirmAsync) return Promise.resolve(confirmAsync({mode:'restore'})).then(applyDecision);
    if (!confirm) return;
    applyDecision(confirm('Encontramos datos sin guardar de este alojamiento. ¿Querés recuperar lo que estabas cargando?'));
  };
  const close = ({discard = false} = {}) => {
    if (discard) clear();
    active = false;
    saving = false;
    key = '';
  };
  form.addEventListener('input', persist);
  form.addEventListener('change', persist);
  return {open, close, persist, clear, dirty, setSaving: value => {saving = value;}, confirmLeave() {
    if (!dirty()) return true;
    persist();
    return confirm ? confirm('Tenés cambios sin guardar. ¿Querés salir igualmente? Podrás recuperar tu borrador cuando vuelvas.') : false;
  }};
}
