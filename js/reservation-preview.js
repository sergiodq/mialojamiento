const triggerSelector = '[data-reservation-detail]';

export function reservationPreviewPosition(anchor, card, width, height) {
  const inset = 10;
  const gap = 8;
  const below = anchor.bottom + gap;
  const above = anchor.top - gap - card.height;
  const clamp = (value, max) => Math.max(inset, Math.min(value, max));
  const preferAbove = below + card.height > height - inset &&
    (above >= inset || anchor.top > height - anchor.bottom);
  return {
    left: clamp(anchor.left, width - card.width - inset),
    top: clamp(preferAbove ? above : below, height - card.height - inset)
  };
}

export function bindReservationPreview({ board, card, render, doc = document, viewport = window }) {
  let anchor = null;
  let openTimer, closeTimer;
  let previousDescription = null;

  function dismiss() {
    viewport.clearTimeout(openTimer);
    viewport.clearTimeout(closeTimer);
    if (anchor) {
      if (previousDescription === null) anchor.removeAttribute('aria-describedby');
      else anchor.setAttribute('aria-describedby', previousDescription);
    }
    anchor = null;
    previousDescription = null;
    card.hidden = true;
  }

  function schedule(trigger, delay) {
    if (!trigger) return;
    viewport.clearTimeout(closeTimer);
    if (anchor === trigger) return;
    dismiss();
    openTimer = viewport.setTimeout(() => {
      if (!trigger.isConnected) return;
      const content = render(trigger.dataset.reservationDetail);
      if (!content) return;
      anchor = trigger;
      previousDescription = trigger.getAttribute('aria-describedby');
      trigger.setAttribute('aria-describedby', [previousDescription, card.id].filter(Boolean).join(' '));
      card.innerHTML = content;
      card.hidden = false;
      const {left, top} = reservationPreviewPosition(trigger.getBoundingClientRect(), card.getBoundingClientRect(),
        doc.documentElement.clientWidth || viewport.innerWidth, doc.documentElement.clientHeight || viewport.innerHeight);
      card.style.left = left + 'px';
      card.style.top = top + 'px';
    }, delay);
  }

  function scheduleDismiss() {
    viewport.clearTimeout(openTimer);
    viewport.clearTimeout(closeTimer);
    closeTimer = viewport.setTimeout(dismiss, 200);
  }

  board.addEventListener('pointerover', event => {
    const trigger = event.target.closest(triggerSelector);
    if (event.pointerType === 'mouse' && trigger !== event.relatedTarget?.closest?.(triggerSelector)) schedule(trigger, 140);
  });
  board.addEventListener('pointerout', event => {
    const trigger = event.target.closest(triggerSelector);
    if (event.pointerType === 'mouse' && trigger && trigger !== event.relatedTarget?.closest?.(triggerSelector)) scheduleDismiss();
  });
  board.addEventListener('focusin', event => {
    const trigger = event.target.closest(triggerSelector);
    if (trigger?.matches(':focus-visible')) schedule(trigger, 0);
  });
  board.addEventListener('focusout', event => {
    if (event.target.closest(triggerSelector)) dismiss();
  });
  card.addEventListener('pointerenter', () => viewport.clearTimeout(closeTimer));
  card.addEventListener('pointerleave', event => {
    if (event.relatedTarget?.closest?.(triggerSelector) !== anchor) scheduleDismiss();
  });
  board.addEventListener('pointerdown', dismiss);
  doc.addEventListener('scroll', event => { if (event.target !== card) dismiss(); }, true);
  viewport.addEventListener('resize', dismiss);
  doc.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (!card.hidden) event.preventDefault();
    dismiss();
  });

  return dismiss;
}
