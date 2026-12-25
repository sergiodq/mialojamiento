import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../js/usuarios.js', import.meta.url), 'utf8')
  .replace(/import\s*\{[\s\S]*?\}\s*from\s*'[^']+';/g, '')
  .replace(/\ninit\(\);\s*$/, '');
const html = readFileSync(new URL('../usuarios.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../css/usuarios.css', import.meta.url), 'utf8');
const fixtures = [
  { id:'a', nombre:'Julieta <script>', email:'j@example.test', rol:'admin', empresa_id:'Patagonia', activo:true, estado_registro:'pendiente_auth', propiedad_ids:[] },
  { id:'b', nombre:'Martín', email:'m@example.test', rol:'recepcion', empresa_id:'Patagonia', activo:true, uid:'b', estado_registro:'activo', propiedad_ids:['p'] },
  { id:'c', nombre:'María', email:'c@example.test', rol:'admin', empresa_id:'Laguna', activo:true, uid:'c', estado_registro:'requiere_reset', propiedad_ids:[] },
  { id:'d', nombre:'Paula', email:'d@example.test', rol:'admin', empresa_id:'Laguna', activo:false, eliminado:true, uid:'d', estado_registro:'activo', propiedad_ids:[] },
];
function harness(rol) {
  const elements = new Map();
  const qs = id => {
    if (!elements.has(id)) elements.set(id, {value:'', checked:false, hidden:true, innerHTML:'', textContent:''});
    return elements.get(id);
  };
  const context = vm.createContext({
    qs, document:{body:{dataset:{usersMobile:'ready'}}},
    escapeHtml: value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
    isAdmin: actor => actor.rol === 'admin',
    isSuperadmin: actor => actor.rol === 'superadmin',
    isPendingCompanyAdmin: user => Boolean(user.rol === 'admin' && user.activo === false && user.eliminado === false && user.estado_registro === 'activo' && user.uid && user.empresa_id === '' && !(user.propiedad_id || user.propiedad_ids?.length)),
    canManageTargetUser: (actor,target) => actor.rol === 'superadmin' || (actor.rol === 'admin' && actor.empresa_id === target.empresa_id && !['superadmin','soporte'].includes(target.rol)),
    userMatchesFilter: (user,text) => [user.nombre,user.email,user.rol,user.empresa_id].join(' ').toLowerCase().includes(text.toLowerCase().trim()),
    fixtures: structuredClone(fixtures), profile: {rol, id:'me', empresa_id:'Patagonia'},
  });
  vm.runInContext(source + '\ncurrentProfile=profile; users=fixtures;', context);
  return {qs, run: code => vm.runInContext(code,context)};
}

test('Resumen y filtros combinados mantienen ambos renderizados sincronizados', () => {
  const {qs,run} = harness('superadmin');
  run('renderSummary(); applyFilters()');
  assert.equal(qs('#usersTotal').textContent,3);
  assert.equal(qs('#usersEnabled').textContent,3);
  assert.equal(qs('#usersPending').textContent,1);
  assert.equal(qs('#userListStatus').textContent,'3 usuarios');
  qs('#userScopeFilter').value='Patagonia';
  qs('#userRoleFilter').value='recepcion';
  run('applyFilters()');
  assert.equal(qs('#userListStatus').textContent,'1 usuario');
  assert.match(qs('#usuariosBody').innerHTML,/Martín/);
  assert.match(qs('#mobileUsersList').innerHTML,/Martín/);
  assert.doesNotMatch(qs('#usuariosBody').innerHTML,/Julieta/);
  qs('#userScopeFilter').value='';
  qs('#userRoleFilter').value='';
  qs('#verBajas').checked=true;
  qs('#userStateFilter').value='disabled';
  run('applyFilters()');
  assert.match(qs('#usuariosBody').innerHTML,/Paula/);
  assert.match(qs('#mobileUsersList').innerHTML,/Paula/);
  assert.equal(qs('#userListStatus').textContent,'1 usuario');
  qs('#userStateFilter').value='';
  qs('#userActivationFilter').value='reset';
  run('applyFilters()');
  assert.match(qs('#usuariosBody').innerHTML,/María/);
});

test('Acciones conservan el control de autorización y diferencia de activación', () => {
  const admin = harness('admin'), support = harness('soporte'), superadmin = harness('superadmin');
  assert.match(admin.run('userActions(users[0])'),/owner-copy-activation/);
  assert.match(admin.run('userActions(users[1])'),/btnSendPasswordReset/);
  assert.equal(admin.run('userActions(users[2])'),'');
  assert.equal(support.run('userActions(users[1])'),'');
  assert.match(superadmin.run('userActions(users[3])'),/btnReactivateUser/);
  assert.doesNotMatch(superadmin.run('userActions({...users[1],id:"me"})'),/btnDeleteUser/);
  assert.match(superadmin.run('accessBadges(users[0])'),/Habilitado.*Activación pendiente/);
  assert.match(superadmin.run('identity(users[0])'),/&lt;script&gt;/);
  assert.doesNotMatch(superadmin.run('identity(users[0])'),/<script>/);
});

test('Los controles y el punto de corte responsive coinciden',()=>{
  for(const id of ['userSummary','filtroUsuario','userRoleFilter','userScopeFilter','userStateFilter','userActivationFilter','verBajas','mobileUserFilters','clearUserFilters','usuariosBody','mobileUsersList','mobileUserDetail']){
    assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);
  }
  assert.match(source,/max-width: 1199px/);
  assert.match(css,/max-width:1199px/);
  assert.match(css,/min-width:1200px/);
  assert.match(html,/href="css\/usuarios.css"/);
});

test('Etiqueta DEMO explícita, iniciales reales y menú sin doble indicador', () => {
  const {run} = harness('superadmin');
  const demo = run('identity({nombre:"DEMO · Julieta Ferreyra",email:"demo@example.invalid"})');
  assert.match(demo, /users-avatar[^>]*>JF</);
  assert.match(demo, /<strong>Julieta Ferreyra<\/strong>/);
  assert.match(demo, /users-demo-tag">DEMO</);
  assert.doesNotMatch(run('identity({nombre:"Demófilo García",email:"demo@example.invalid"})'), /users-demo-tag/);
  assert.match(run('identity({nombre:"DEMO · <img>",email:"demo@example.invalid"},{mobile:true})'), /&lt;img&gt;/);
  assert.match(css, /summary::after,[\s\S]*?summary::before[\s\S]*?content: none !important/);
  assert.match(css, /users-edit,\.users-mobile-edit\)[\s\S]*?white-space: nowrap !important/);
});
