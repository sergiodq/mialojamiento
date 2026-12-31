/* Confirmación de cambios del alojamiento con diálogo nativo y estilo Material.
   No interfiere con la advertencia del propio navegador al cerrar la pestaña. */
export function createPropertyDraftDialog(dialog) {
  if (!dialog) throw new Error('No se encontró el diálogo de borradores.');
  const subject = dialog.closest('body')?.classList.contains('units-page') ? 'esta habitación' : 'este alojamiento';
  const title = dialog.querySelector('#propertyDraftTitle');
  const description = dialog.querySelector('#propertyDraftDescription');
  const back = dialog.querySelector('#propertyDraftStay');
  const proceed = dialog.querySelector('#propertyDraftContinue');
  let resolvePending = null;
  let previousFocus = null;

  function finish(accepted) {
    if (!resolvePending) return;
    const done = resolvePending;
    resolvePending = null;
    if (dialog.open) dialog.close();
    if (!accepted && previousFocus?.isConnected) previousFocus.focus({preventScroll:true});
    previousFocus = null;
    done(accepted);
  }

  back.addEventListener('click', () => finish(false));
  proceed.addEventListener('click', () => finish(true));
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    finish(false);
  });
  dialog.addEventListener('close', () => {
    if (resolvePending) finish(false);
  });

  return function ask({mode='leave',discard=false}={}) {
    if (resolvePending) return Promise.resolve(false);
    previousFocus = dialog.ownerDocument.activeElement;
    if (mode === 'restore') {
      title.textContent = 'Recuperar borrador';
      description.textContent = 'Encontramos datos de ' + subject + ' que quedaron sin guardar. ¿Querés continuar donde lo dejaste?';
      back.textContent = 'Descartar borrador';
      proceed.textContent = 'Recuperar datos';
    } else {
      title.textContent = 'Cambios sin guardar';
      description.textContent = discard
        ? 'Si volvés al listado, se descartarán los cambios de ' + subject + '.'
        : 'Todavía hay datos sin guardar. Si salís ahora, conservaremos el borrador para que puedas recuperarlo cuando vuelvas.';
      back.textContent = 'Seguir editando';
      proceed.textContent = discard ? 'Descartar y salir' : 'Salir de todos modos';
    }
    return new Promise(resolve => {
      resolvePending = resolve;
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
        back.focus();
      } else {
        // Navegadores muy antiguos: nunca aprobar la salida sin confirmación.
        dialog.setAttribute('open','');
        back.focus();
      }
    });
  };
}
