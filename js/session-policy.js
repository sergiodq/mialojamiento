// Policy uses absolute timestamps; sleeping devices and background tabs cannot extend a session.
export const IDLE_MS = 30 * 60 * 1000;
export const WARNING_MS = 2 * 60 * 1000;
export const MAX_MS = 8 * 60 * 60 * 1000;
export function sessionState({ started, activity }, now = Date.now()) {
  if (!Number.isFinite(started) || !Number.isFinite(activity) || started > now || activity > now) return 'expired';
  const remaining = Math.min(started + MAX_MS, activity + IDLE_MS) - now;
  return remaining <= 0 ? 'expired' : remaining <= WARNING_MS ? 'warning' : 'active';
}
const KEY = 'dp.session.v1';
const LOGOUT = 'dp.session.logout';
const ACTIVITY = 'dp.session.activity';
export function clearSessionPolicy(win = window) {
  try {
    const current = JSON.parse(win.sessionStorage.getItem(KEY));
    win.sessionStorage.removeItem(KEY);
    if (current?.uid) {
      // Drafts may contain private addresses/contact details. Drop this user's drafts only.
      const prefix = 'dp:property-draft:v1:' + current.uid + ':';
      for (const storage of [win.localStorage,win.sessionStorage]) for(let i=storage.length-1;i>=0;i--) {
        const key=storage.key(i);
        if(key?.startsWith(prefix)) storage.removeItem(key);
      }
      win.localStorage.setItem(LOGOUT, JSON.stringify({uid:current.uid, at:Date.now()}));
    }
  } catch { /* storage unavailable */ }
}
export function installSessionPolicy({ user, profile, logout, readProfile, win = window }) {
  const { document } = win;
  const now = Date.now();
  let data;
  const started = Date.parse(user.metadata?.lastSignInTime || '');
  try { data = JSON.parse(win.sessionStorage.getItem(KEY)); } catch {}
  // Do not trust restored legacy sessions that lack application timestamps.
  if (!data || data.uid !== user.uid || data.started !== started) {
    data = { uid:user.uid, started, activity:now };
  }
  let timer, profileTimer, dialog, ended = false, checking = false;
  const persist = (broadcast=false) => { try { win.sessionStorage.setItem(KEY, JSON.stringify(data)); if(broadcast) win.localStorage.setItem(ACTIVITY,JSON.stringify(data)); } catch {} };
  const finish = async () => {
    if (ended) return;
    ended = true;
    win.clearInterval(timer);
    win.clearInterval(profileTimer);
    clearSessionPolicy(win);
    // Conceal protected UI before the asynchronous Firebase sign-out.
    document.body.hidden = true;
    await logout();
  };
  const removeDialog = () => { if (dialog?.open) dialog.close(); dialog?.remove(); dialog = null; };
  const warning = () => {
    if (dialog) return;
    dialog = document.createElement('dialog');
    dialog.className = 'dp-app-dialog';
    dialog.id = 'dpSessionDialog';
    dialog.setAttribute('aria-labelledby','dpSessionTitle');
    dialog.setAttribute('aria-describedby','dpSessionMessage');
    dialog.innerHTML = '<div class="dp-app-dialog-content"><span class="dp-app-dialog-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span><h2 id="dpSessionTitle">Tu sesión está por finalizar</h2><p id="dpSessionMessage"></p><div class="dp-app-dialog-actions"><button type="button" class="dp-dialog-button dp-dialog-cancel">Cerrar sesión</button><button type="button" class="dp-dialog-button dp-dialog-confirm">Seguir conectado</button></div></div>';
    dialog.querySelector('.dp-dialog-cancel').addEventListener('click',finish);
    dialog.querySelector('.dp-dialog-confirm').addEventListener('click',() => {
      if (sessionState(data) === 'expired' || Date.now() + WARNING_MS >= data.started + MAX_MS) return finish();
      data.activity = Date.now(); persist(true); removeDialog();
    });
    dialog.addEventListener('cancel',e=>e.preventDefault());
    document.body.append(dialog);
    try { dialog.showModal(); } catch { finish(); }
  };
  const tick = () => {
    const state = sessionState(data);
    if (state === 'expired') { finish(); return; }
    if (state === 'warning') {
      warning();
      if (dialog) {
        const absolute = data.started + MAX_MS - Date.now() <= WARNING_MS;
        const remain = Math.ceil(Math.min(data.started + MAX_MS, data.activity + IDLE_MS) / 1000 - Date.now()/1000);
        dialog.querySelector('#dpSessionMessage').textContent = absolute
          ? 'La sesión alcanza su límite de ocho horas. Volvé a ingresar para continuar.'
          : 'Por seguridad, la sesión se cerrará en ' + Math.max(0,remain) + ' segundos.';
        dialog.querySelector('.dp-dialog-confirm').textContent = absolute ? 'Volver a ingresar' : 'Seguir conectado';
      }
    } else removeDialog();
  };
  const activity = e => {
    if (!e.isTrusted || ended || document.visibilityState === 'hidden' || dialog) return;
    if (sessionState(data) === 'expired') return finish();
    data.activity = Date.now(); persist(true);
  };
  const validateProfile = async () => {
    if (checking || ended) return;
    checking = true;
    try {
      const fresh = await readProfile();
      if (!fresh || !fresh.activo || fresh.eliminado || fresh.uid !== user.uid ||
          fresh.estado_registro !== 'activo' || fresh.rol !== profile.rol ||
          fresh.empresa_id !== profile.empresa_id ||
          JSON.stringify(fresh.propiedad_ids || []) !== JSON.stringify(profile.propiedad_ids || [])) await finish();
    } catch { /* offline: server rules still protect reads/writes; timestamps still run */ }
    finally { checking = false; }
  };
  if (sessionState(data) === 'expired') { finish(); return false; }
  persist();
  for (const event of ['pointerdown','keydown','touchstart']) document.addEventListener(event,activity,{passive:true,capture:true});
  document.addEventListener('visibilitychange',()=>{tick(); if(document.visibilityState==='visible')validateProfile();});
  win.addEventListener('pageshow',tick);
  win.addEventListener('storage',e => {
    if(!e.newValue) return;
    try {
      const signal=JSON.parse(e.newValue);
      if(signal.uid!==user.uid) return;
      if(e.key===LOGOUT && signal.at>=data.started) finish();
      if(e.key===ACTIVITY && signal.started===data.started && signal.activity>data.activity && signal.activity<=Date.now() && sessionState(data)!=='expired') {
        data.activity=signal.activity; persist(); tick();
      }
    } catch {}
  });
  timer = win.setInterval(tick,1000);
  profileTimer = win.setInterval(validateProfile,60000);
  tick();
  return true;
}
