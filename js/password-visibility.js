/* Controles accesibles para revelar/ocultar contraseñas.
 * No lee, almacena ni envía las claves. Solo cambia el tipo del input.
 */
const EYE_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.7-6.5 10-6.5S22 12 22 12s-3.7 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_CLOSED = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 5.7A11.8 11.8 0 0 1 12 5.5c6.3 0 10 6.5 10 6.5a14.8 14.8 0 0 1-3.1 3.8M6 6.2C3.4 8.2 2 12 2 12s3.7 6.5 10 6.5c1.5 0 2.9-.3 4.2-.9M9.9 9.9A3 3 0 0 0 14.1 14.1"/></svg>';

export function initPasswordVisibility(root = document) {
  const inputs = root.querySelectorAll('input[type="password"]');
  for (const input of inputs) {
    if (input.dataset.passwordVisibilityReady === 'true') continue;
    input.dataset.passwordVisibilityReady = 'true';
    const doc = input.ownerDocument;
    const wrapper = doc.createElement('div');
    wrapper.className = 'password-visibility-field';
    input.parentNode.insertBefore(wrapper, input);
    wrapper.appendChild(input);

    const toggle = doc.createElement('button');
    toggle.type = 'button';
    toggle.className = 'password-visibility-toggle';
    toggle.setAttribute('aria-controls', input.id);
    toggle.setAttribute('aria-pressed', 'false');
    toggle.setAttribute('aria-label', 'Mostrar contraseña');
    toggle.title = 'Mostrar contraseña';
    toggle.innerHTML = EYE_OPEN;
    wrapper.appendChild(toggle);

    const hide = () => {
      if (input.type !== 'text') return;
      input.type = 'password';
      toggle.setAttribute('aria-pressed', 'false');
      toggle.setAttribute('aria-label', 'Mostrar contraseña');
      toggle.title = 'Mostrar contraseña';
      toggle.innerHTML = EYE_OPEN;
    };
    toggle.addEventListener('click', () => {
      if (input.type === 'password') {
        input.type = 'text';
        toggle.setAttribute('aria-pressed', 'true');
        toggle.setAttribute('aria-label', 'Ocultar contraseña');
        toggle.title = 'Ocultar contraseña';
        toggle.innerHTML = EYE_CLOSED;
      } else hide();
    });
    // No conservar una contraseña expuesta al dejar la pestaña o enviar el formulario.
    doc.addEventListener('visibilitychange', () => { if (doc.hidden) hide(); });
    input.form?.addEventListener('submit', hide);
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initPasswordVisibility(document), { once: true });
  } else {
    initPasswordVisibility(document);
  }
}
