import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM, VirtualConsole } from 'jsdom';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const uri = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const props = [
  { id: 'p-a', nombre: 'Hotel A', activo: true, empresa_id: 'empresa-a' },
  { id: 'p-b', nombre: 'Cabañas B', activo: true, empresa_id: 'empresa-b' },
  { id: 'p-a-old', nombre: 'Hotel cerrado', activo: false, empresa_id: 'empresa-a' },
  { id: 'p-c-old', nombre: 'Hotel temporalmente cerrado', activo: false, empresa_id: 'empresa-c' },
];
const ready = () => new Promise(resolve => setTimeout(resolve, 20));
let seq = 0;
async function load({ edit, actorEmpresa = '' } = {}) {
  const dom = new JSDOM(await read('nuevo_usuario.html'), {
    url: 'https://dondeparar.test/nuevo_usuario.html' + (edit ? '?id=invited' : ''),
    virtualConsole: new VirtualConsole(),
  });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  const profile = { id: 'actor', uid: 'actor', rol: actorEmpresa ? 'admin' : 'superadmin', empresa_id: actorEmpresa, activo: true };
  const writes = [];
  const root = {
    profile, writes, props, user: edit ? {
      id: 'invited', rol: 'recepcion', nombre: 'Invitada', empresa_id: 'empresa-a', propiedad_ids: ['p-a'],
      email: 'invitada@example.test', estado_registro: 'pendiente_auth', activo: true
    } : null,
  };
  globalThis.__onboarding = root;
  const sdk = uri(`
    // ${seq++}
    const env = globalThis.__onboarding;
    export const db = {}, auth = { currentUser: { uid: 'actor' } }, authReady = Promise.resolve();
    export const collection = (_, ...path) => path.join('/');
    export const doc = (base, ...path) => path.length ? path.join('/') : { id:'generated-id', path:base + '/generated-id' };
    export const where = (_, __, value) => value;
    export const orderBy = () => 'name';
    export const query = (path, value) => [path, value].join(':');
    export const limit = () => null, serverTimestamp = () => null;
    export const getDocs = async path => ({docs: (path.startsWith('propiedades')
      ? env.props.filter(p => path.endsWith(':name') || p.empresa_id === path.split(':')[1])
      : []).map(p => ({ id: p.id, data: () => p }))});
    export const getDoc = async path => {
      const [col, id] = path.split('/');
      const value = col === 'propiedades' ? env.props.find(p => p.id === id) : col === 'usuarios' && id === 'invited' ? env.user : null;
      return { id, exists: () => !!value, data: () => value };
    };
    export const addDoc = async (...args) => { env.writes.push(['single',...args]); return {id:'legacy'}; };
    export const setDoc = async (...args) => { env.writes.push(['single',...args]); };
    export const updateDoc = async (...args) => { env.writes.push(['single',...args]); };
    export const deleteDoc = async () => {};
    export const onAuthStateChanged = () => () => {}, signOut = async () => {};
    export const runTransaction = async () => {};
    export const writeBatch = () => {
      const operations = [];
      return { set: (...args) => operations.push([args[0]?.path || args[0], ...args.slice(1)]), delete: (...args) => operations.push(args),
        commit: async () => env.writes.push(operations) };
    };
  `);
  const helpers = uri(
    (await read('js/app-helpers.js')).replace("'./firebase-config.js'", JSON.stringify(sdk))
      .replace('export async function requireAuth(', 'async function requireAuthOriginal(')
      + '\nexport async function requireAuth(){ return globalThis.__onboarding.profile; }'
  );
  const page = (await read('js/nuevo-usuario.js'))
    .replace("'./firebase-config.js'", JSON.stringify(sdk))
    .replace("'./app-helpers.js'", JSON.stringify(helpers))
    .replace("'./auth.js'", JSON.stringify(uri('export const logoutUser=()=>{}; export const sendReset=async email=>{globalThis.__resetMockEmails?.push(email)}; export const sendActivationInvitation=async()=>{};')));
  await import(uri(page));
  await ready();
  const field = id => dom.window.document.getElementById(id);
  const change = (id, value) => {
    const el = field(id);
    el.value = value;
    el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  };
  const choices = () => [...field('propiedadIdsChips').querySelectorAll('input')].map(input => input.value);
  const selectProp = value => field('propiedadIdsChips').querySelector('input[value="' + value + '"]').click();
  const submit = async () => {
    field('nombre').value = 'Prueba';
    field('email').value = 'prueba@example.test';
    field('usuarioForm').dispatchEvent(new dom.window.Event('submit', { bubbles:true,cancelable:true }));
    await ready();
  };
  const close = () => { dom.window.close(); delete globalThis.__onboarding; delete globalThis.window; delete globalThis.document; };
  return {field,change, choices, selectProp, submit, writes, close};
}

test('superadmin can only create a new company or a global user',async()=>{
  const app=await load();
  try {
    assert.equal(app.field('rol').value,'');
    assert.equal([...app.field('rol').options].some(o=>o.value==='recepcion'),false);
    app.change('rol','admin');
    assert.equal(app.field('empresaChoice').value,'__nueva_empresa__');
    assert.ok(app.field('empresaChoice').disabled);
    assert.deepEqual([...app.field('empresaChoice').options].map(o=>o.value),['','__nueva_empresa__']);
    app.field('empresaChoice').value='empresa-a';
    await app.submit();
    assert.equal(app.writes.length,0);
    assert.match(app.field('formFeedback').textContent,/nueva empresa/);
  } finally { app.close(); }
});
test('recepción confirmation checks latest property company before creating the user', async () => {
  const app = await load({actorEmpresa:'empresa-a'});
  try {
    app.change('rol','recepcion');
    app.selectProp('p-a');
    globalThis.__onboarding.props = props.map(p => p.id === 'p-a' ? {...p,empresa_id:'empresa-b'} : p);
    await app.submit();
    assert.equal(app.writes.length, 0);
    assert.match(app.field('formFeedback').textContent,/alojamientos activos de la empresa/i);
  } finally { app.close(); }
});

test('new pending user and its email index are committed together, with company scope', async () => {
  const app = await load({actorEmpresa:'empresa-a'});
  try {
    assert.equal(app.field('empresaField').hidden, true);
    app.change('rol','recepcion');
    assert.deepEqual(app.choices(), ['p-a']);
    app.selectProp('p-a');
    await app.submit();
    assert.equal(app.writes.length, 1);
    const [profile, index] = app.writes[0];
    assert.equal(profile[0], 'usuarios/generated-id');
    assert.equal(profile[1].empresa_id, 'empresa-a');
    assert.deepEqual(profile[1].propiedad_ids, ['p-a']);
    assert.equal(index[0], 'email_index/prueba@example.test');
    assert.equal(index[1].usuario_id, 'generated-id');
  } finally { app.close(); }
});

test('a pending account keeps its activation instructions and working link on return', async () => {
  const app = await load({ edit: true });
  try {
    assert.equal(app.field('userActivation').hidden, false);
    assert.match(app.field('userActivation').textContent,/invitada@example.test/);
    assert.equal(app.field('userActivationLink').getAttribute('href'), 'login.html?mode=register');
    assert.deepEqual(app.choices(), ['p-a']);
    assert.equal(app.field('propiedad_ids').value, 'p-a');
    assert.ok(app.field('rol').disabled);
    assert.ok(app.field('empresaChoice').disabled);
    assert.ok(app.field('propiedadIdsChips').querySelector('input').disabled);
  } finally { app.close(); }
});
