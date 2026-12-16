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
  assert.match(source, /window\.confirm\(/);
  assert.match(source, /button\.disabled = true/);
  assert.match(source, /button\.disabled = false/);
  assert.match(source, /bindUserActions\(qs\('#usuariosBody'\)\)/);
  assert.match(source, /bindUserActions\(qs\('#mobileUserActions'\)\)/);
  assert.doesNotMatch(source, /updatePassword\(/);
});
