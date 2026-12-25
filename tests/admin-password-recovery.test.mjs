import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('self-service recovery is available from login with an email form', async () => {
  const dom = new JSDOM(await read('login.html'));
  const doc = dom.window.document;
  assert.ok(doc.querySelector('[data-auth-mode="reset"]'));
  assert.ok(doc.querySelector('#resetForm input[type="email"][required]'));
  assert.ok(doc.querySelector('#resetForm button[type="submit"]'));
  const auth = await read('js/auth.js');
  assert.match(auth, /await sendPasswordResetEmail\(auth, normalizedEmail\)/);
  assert.match(auth, /Si el correo tiene una cuenta/);
});

test('admins can initiate recovery only for enabled linked users, never assign passwords', async () => {
  const source = await read('js/usuarios.js');
  assert.match(source, /import \{ logoutUser, sendReset \} from '\.\/auth\.js'/);
  assert.match(source, /user\.activo && !user\.eliminado && user\.uid && user\.email/);
  assert.match(source, /class="btn-ghost btnSendPasswordReset"/);
  assert.match(source, /canManageTargetUser\(currentProfile, target\)/);
  assert.match(source, /await sendReset\(target\.email\)/);
  assert.match(source, /await confirmAppAction\(/);
  assert.doesNotMatch(source, /window\.confirm\(/);
  assert.match(source, /button\.disabled = true/);
  assert.match(source, /button\.disabled = false/);
  assert.match(source, /bindUserActions\(qs\('#usuariosBody'\)\)/);
  assert.match(source, /bindUserActions\(qs\('#mobileUserActions'\)\)/);
  assert.doesNotMatch(source, /updatePassword\(/);
});

test('user editing screen offers reset only for authorized active linked accounts', async () => {
  const html=await read('nuevo_usuario.html');
  const doc=new JSDOM(html).window.document;
  assert.ok(doc.querySelector('#userPasswordRecovery[hidden]'));
  const { friendlyMessage } = await import('../js/material3-ui.js');
  const help = doc.querySelector('#userPasswordRecovery p').textContent;
  assert.match(help, /enlace por correo/);
  assert.equal(friendlyMessage(help), help);
  assert.equal(doc.querySelector('#userPasswordRecoveryFeedback').textContent, '');
  assert.ok(doc.querySelector('#sendUserPasswordReset'));
  assert.ok(doc.querySelector('#userPasswordRecoveryFeedback[role="status"]'));
  const script=await read('js/nuevo-usuario.js');
  assert.match(script, /existingUser\?\.activo && !existingUser\.eliminado/);
  assert.match(script, /existingUser\.uid && existingUser\.email/);
  assert.match(script, /canManageTargetUser\(currentProfile, existingUser\)/);
  assert.match(script, /await sendReset\(existingUser\.email\)/);
});
