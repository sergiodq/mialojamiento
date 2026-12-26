import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const sdk = [
  'export const auth = {}, db = {}, authReady = Promise.resolve();',
  "export const signInWithEmailAndPassword = async (_, email) => ({ user: { uid: globalThis.__authMock.uid, getIdToken: async () => globalThis.__authMock.refreshToken?.() } });",
  'export const sendPasswordResetEmail = async (_, email) => { globalThis.__authMock.sent.push(email); };',
  'export const sendSignInLinkToEmail = async (_, email) => { globalThis.__authMock.sent.push(email); };',
  'export const isSignInWithEmailLink = () => !!globalThis.__authMock.invite, signInWithEmailLink = async () => ({user:{uid:globalThis.__authMock.uid,emailVerified:globalThis.__authMock.verified,getIdToken:async()=>{}}});',
  'export const updatePassword = async (_, password) => {globalThis.__authMock.passwordChanged = true;};',
  "export const createUserWithEmailAndPassword = async () => { throw new Error('not used'); };",
  'export const signOut = async () => { globalThis.__authMock.signedOut++; };',
  'export const deleteUser = async () => {};',
  'export const doc = (...args) => args;',
  'export const updateDoc = async (...args) => { globalThis.__authMock.updates.push(args); };',
  'export const serverTimestamp = () => null;'
].join('\n');

const helpers = [
  "export const REGISTRATION_STATES = { ACTIVO: 'activo', PENDIENTE_AUTH: 'pendiente_auth', REQUIERE_RESET: 'requiere_reset' };",
  'export const getCurrentProfileWithRetry = async () => globalThis.__authMock.profiles.shift() || null;',
  'export const findUserCandidateByEmail = async () => globalThis.__authMock.legacy;',
  "export const normalizeEmail = value => String(value || '').trim().toLowerCase();",
  'export const upsertUserSupportDocs = async (...args) => { globalThis.__authMock.support.push(args); };',
  'export const getEmailIndex = async () => null, getUserById = async () => null;',
  'export const showToast = () => {}, setFeedback = () => {}, setButtonLoading = () => {};',
  'export const qs = (selector, root = globalThis.document) => root?.querySelector(selector), qsa = selector => [...(globalThis.document?.querySelectorAll(selector) || [])], clearCachedChromeProfile = () => {};'
].join('\n');

const asDataUri = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const source = readFileSync(new URL('../js/auth.js', import.meta.url), 'utf8')
  .replaceAll("'./firebase-config.js'", JSON.stringify(asDataUri(sdk)))
  .replace("'./app-helpers.js'", JSON.stringify(asDataUri(helpers)));
const { loginUser, sendReset, initLoginPage, registerPendingUser } = await import(asDataUri(source));

function resetMock(override = {}) {
  globalThis.__authMock = {
    uid: 'uid-1', sent: [], signedOut: 0, updates: [], support: [], profiles: [],
    legacy: null, ...override
  };
}

test('password reset normalizes email and needs no local browser state', async () => {
  resetMock();
  await sendReset('  USER@EXAMPLE.COM ');
  assert.deepEqual(globalThis.__authMock.sent, ['user@example.com']);
});

test('valid Firebase sign-in gives access to an active profile', async () => {
  resetMock({ profiles: [{ id: 'p1', rol: 'admin', activo: true }] });
  const result = await loginUser(' USER@example.com ', 'test-password');
  assert.equal(result.profile.id, 'p1');
  assert.equal(globalThis.__authMock.signedOut, 0);
});

test('legacy reset state can be activated only by its linked Firebase UID', async () => {
  resetMock({
    profiles: [null, { id: 'p1', rol: 'recepcion', activo: true }],
    legacy: { id: 'p1', uid: 'uid-1', email: 'user@example.com',
      activo: true, eliminado: false, estado_registro: 'requiere_reset' }
  });
  await loginUser('USER@example.com', 'test-password');
  assert.equal(globalThis.__authMock.updates.length, 1);
  assert.equal(globalThis.__authMock.support.length, 1);
  assert.equal(globalThis.__authMock.signedOut, 0);
});

test('unknown or differently linked profile signs out instead of granting access', async () => {
  resetMock({
    legacy: { id: 'p1', uid: 'uid-other', email: 'user@example.com',
      activo: true, eliminado: false, estado_registro: 'requiere_reset' }
  });
  await assert.rejects(loginUser('user@example.com', 'test-password'), /administrador/);
  assert.equal(globalThis.__authMock.updates.length, 0);
  assert.ok(globalThis.__authMock.signedOut >= 1);
});

test('valid login can resolve a profile while an extra token refresh would stall', {timeout: 700}, async () => {
  resetMock({
    profiles: [{id:'p1', rol:'admin', activo:true}],
    refreshToken: () => new Promise(() => {})
  });
  const result = await loginUser('user@example.com', 'test-password');
  assert.equal(result.profile.id, 'p1');
  assert.equal(globalThis.__authMock.signedOut, 0);
});

test('login tabs expose panels, move selection with arrow keys, and preserve recovery focus',()=>{
  const dom = new JSDOM(readFileSync(new URL('../login.html', import.meta.url), 'utf8'), {url:'https://example.test/login.html'});
  const {document:doc}=dom.window;
  const previous = {document:globalThis.document,window:globalThis.window};
  Object.assign(globalThis,{document:doc,window:dom.window});
  try {
    initLoginPage();
    const login=doc.querySelector('#auth-login-tab'), register=doc.querySelector('#auth-register-tab');
    const panel=tab=>doc.getElementById(tab.getAttribute('aria-controls'));
    assert.ok(doc.querySelector('main'));
    login.focus();
    login.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));
    assert.equal(doc.activeElement,register);
    assert.equal(register.getAttribute('aria-selected'),'true');
    assert.equal(login.tabIndex,-1);
    assert.equal(panel(login).hidden,true);
    assert.equal(panel(register).hidden,false);
    register.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Home',bubbles:true,cancelable:true}));
    doc.querySelector('[data-auth-mode="reset"]').click();
    assert.equal(login.getAttribute('aria-selected'),'true');
    assert.equal(panel(login).hidden,false);
    assert.equal(doc.querySelector('[data-mode="reset"]').hidden,false);
    assert.equal(doc.activeElement,doc.querySelector('#authPaneTitle'));
  } finally {
    Object.assign(globalThis,previous);
    dom.window.close();
  }
});

test('activation requests a link without creating a password; verified invitation sets it only for pending access',async()=>{
  const dom=new JSDOM('',{url:'https://example.test/login.html?mode=register'});
  const prior=globalThis.window;
  globalThis.window=dom.window;
  try {
    resetMock();
    const result=await registerPendingUser({email:'USER@example.com',password:'not-used'});
    assert.equal(result.verificationPending,true);
    assert.deepEqual(globalThis.__authMock.sent,['user@example.com']);
    assert.equal(globalThis.__authMock.passwordChanged,undefined);
    resetMock({invite:true,verified:false});
    await assert.rejects(registerPendingUser({email:'USER@example.com',password:'not-used'}),/verificar/);
    assert.equal(globalThis.__authMock.passwordChanged,undefined);
    resetMock({invite:true,verified:true,legacy:{uid:'',activo:true,eliminado:false,estado_registro:'pendiente_auth'},profiles:[{id:'p1'}]});
    await registerPendingUser({email:'USER@example.com',password:'test-password'});
    assert.equal(globalThis.__authMock.passwordChanged,true);
    resetMock({invite:true,verified:true,legacy:{uid:'existing',activo:true,estado_registro:'activo'}});
    await assert.rejects(registerPendingUser({email:'USER@example.com',password:'not-used'}),/pendiente/);
    assert.equal(globalThis.__authMock.passwordChanged,undefined);
  } finally {globalThis.window=prior;dom.window.close();}
});
