import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFile } from 'node:fs/promises';
import { initMaterialSelects, formatSelectDisplayLabel } from '../js/material-selects.js';

const settle=()=>new Promise(resolve=>setTimeout(resolve,15));
function setup(html) {
  const dom=new JSDOM('<!doctype html><html><body>'+html+'</body></html>',{url:'https://example.test/',pretendToBeVisual:true});
  dom.window.HTMLElement.prototype.scrollIntoView=function(){};
  initMaterialSelects(dom.window.document);
  return dom;
}
test('Material select displays modern options and preserves native selected value and change events',async()=>{
  const dom=setup('<form id="form"><label for="alojamiento">Alojamiento</label><select id="alojamiento" name="propiedad_id" required><option value="">Elegir</option><option value="hotel">Hotel</option><option value="caba">Cabaña</option></select></form>');
  try{
    const doc=dom.window.document;
    const select=doc.querySelector('#alojamiento');
    let changes=0;
    select.addEventListener('change',()=>changes++);
    const trigger=doc.querySelector('.m3-select-trigger');
    assert.ok(trigger);
    assert.equal(select.getAttribute('aria-hidden'),'true');
    doc.querySelector('label').click();
    assert.equal(doc.activeElement,trigger);
    assert.match(trigger.textContent,/Elegir/);
    trigger.click();
    assert.equal(trigger.getAttribute('aria-expanded'),'true');
    const opts=[...doc.querySelectorAll('.m3-select-option')];
    assert.equal(opts.length,3);
    opts[2].click();
    assert.equal(select.value,'caba');
    assert.equal(new dom.window.FormData(doc.querySelector('#form')).get('propiedad_id'),'caba');
    assert.equal(changes,1);
    assert.match(trigger.textContent,/Cabaña/);
    assert.equal(trigger.getAttribute('aria-expanded'),'false');
  }finally{dom.window.close();}
});
test('AJAX populated selects receive a fresh list and support native disabled state',async()=>{
  const dom=setup('<label for="unidad">Habitación</label><select id="unidad"></select>');
  try{
    const doc=dom.window.document,select=doc.querySelector('#unidad');
    select.innerHTML='<option value="">Seleccionar unidad</option><option value="1">101</option>';
    await settle();
    const trigger=doc.querySelector('.m3-select-trigger');
    trigger.click();
    assert.equal(doc.querySelectorAll('.m3-select-option').length,2);
    doc.querySelectorAll('.m3-select-option')[1].click();
    assert.equal(select.value,'1');
    select.disabled=true;
    await settle();
    assert.equal(trigger.disabled,true);
  }finally{dom.window.close();}
});
test('keyboard arrows and Escape are supported without changing selection',()=>{
  const dom=setup('<label for="rol">Rol</label><select id="rol"><option value="admin">Admin</option><option value="soporte">Soporte</option></select>');
  try{
    const doc=dom.window.document,select=doc.querySelector('select');
    const trigger=doc.querySelector('.m3-select-trigger');
    trigger.click();
    const first=doc.querySelector('.m3-select-option');
    first.focus();
    first.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));
    assert.equal(doc.activeElement.textContent,'Soporte');
    doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    assert.equal(trigger.getAttribute('aria-expanded'),'false');
    assert.equal(select.value,'admin');
  }finally{dom.window.close();}
});
test('multi-select elements are left native to preserve existing assignment workflow',()=>{
  const dom=setup('<select id="ids" multiple><option value="1">Uno</option></select><select id="simple"><option>Simple</option></select>');
  try{
    const doc=dom.window.document;
    assert.equal(doc.querySelector('#ids').classList.contains('m3-native-select'),false);
    assert.equal(doc.querySelector('#simple').classList.contains('m3-native-select'),true);
  }finally{dom.window.close();}
});
test('pages with select controls include the common select stylesheet and script',async()=>{
  for(const page of ['dashboard.html','nueva_reserva.html','nuevo_usuario.html','propiedades.html','unidades.html','usuarios.html']){
    const html=await readFile(new URL('../'+page,import.meta.url),'utf8');
    assert.match(html,/css\/material-selects\.css/);
    assert.match(html,/js\/material-selects\.js/);
  }
});

test('option sheet is portaled to body above the backdrop and remains interactive',()=>{
  const dom=setup('<section class="card" style="transform:translateZ(0);overflow:hidden"><label for="x">Alojamiento</label><select id="x"><option value="a">Cabaña</option><option value="b">Hotel</option></select></section>');
  try{
    const doc=dom.window.document;
    const panel=doc.querySelector('.m3-select-panel');
    const backdrop=doc.querySelector('.m3-select-backdrop');
    assert.equal(panel.parentElement,doc.body);
    assert.equal(panel.hidden,true);
    doc.querySelector('.m3-select-trigger').click();
    assert.equal(panel.hidden,false);
    assert.equal(backdrop.hidden,false);
    assert.equal(doc.body.classList.contains('m3-select-is-open'),true);
    doc.querySelectorAll('.m3-select-option')[1].click();
    assert.equal(doc.querySelector('#x').value,'b');
    assert.equal(panel.hidden,true);
    assert.equal(backdrop.hidden,true);
  }finally{dom.window.close();}
});
test('clicking outside closes the mobile sheet without modifying the select',()=>{
  const dom=setup('<label for="x">Propiedad</label><select id="x"><option value="1">Uno</option><option value="2">Dos</option></select>');
  try{
    const doc=dom.window.document;
    doc.querySelector('.m3-select-trigger').click();
    doc.querySelector('.m3-select-backdrop').click();
    assert.equal(doc.querySelector('.m3-select-panel').hidden,true);
    assert.equal(doc.querySelector('select').value,'1');
  }finally{dom.window.close();}
});

test('visible state labels use sentence case while preserving Firestore values',()=>{
  const dom=setup('<label for="estado">Estado</label><select id="estado" name="estado"><option value="">Todos</option><option value="pendiente">pendiente</option><option value="pendiente de pago">pendiente de pago</option><option value="confirmada">confirmada</option><option value="bloqueada">bloqueada</option><option value="mantenimiento">mantenimiento</option><option value="cancelada">cancelada</option></select>');
  try{
    const doc=dom.window.document;
    const select=doc.querySelector('#estado');
    doc.querySelector('.m3-select-trigger').click();
    const labels=[...doc.querySelectorAll('.m3-select-option')].map(el=>el.querySelector('span')?.textContent);
    assert.deepEqual(labels,['Todos','Pendiente','Pendiente de pago','Confirmada','Bloqueada','Mantenimiento','Cancelada']);
    doc.querySelectorAll('.m3-select-option')[2].click();
    assert.equal(select.value,'pendiente de pago');
    assert.equal(select.options[2].textContent,'pendiente de pago');
    assert.equal(doc.querySelector('.m3-select-value').textContent,'Pendiente de pago');
  }finally{dom.window.close()}
});

test('proper names, acronyms and accents retain their original spelling',()=>{
  assert.equal(formatSelectDisplayLabel('cabaña'),'Cabaña');
  assert.equal(formatSelectDisplayLabel('  san martín de los andes '),'San martín de los andes');
  assert.equal(formatSelectDisplayLabel('Buenos Aires'),'Buenos Aires');
  assert.equal(formatSelectDisplayLabel('CABANA · Cabaña'),'CABANA · Cabaña');
  assert.equal(formatSelectDisplayLabel('SAP B1'),'SAP B1');
  assert.equal(formatSelectDisplayLabel(''), '');
});

test('application uses the Material theme and property picker without native popup',async()=>{
  for(const page of ['dashboard','login','nueva_reserva','nuevo_usuario','propiedades','unidades','usuarios']){
    const html=await readFile(new URL('../'+page+'.html',import.meta.url),'utf8');
    assert.match(html,/<body class="[^"]*\bmaterial-app-shell\b/);
    assert.ok(html.indexOf('css/material-app-shell.css') > html.indexOf('css/controles.css'));
    if(page==='dashboard') assert.doesNotMatch(html,/<select id="plannerPropertySelect"[^>]*data-native-select/);
  }
});

test('programmatic changes sync the Material trigger without dispatching a user change',()=>{
  const dom=setup('<select id="property" aria-label="Elegir alojamiento"><option value="a">A</option><option value="b">B</option></select>');
  try{
    const doc=dom.window.document;
    const select=doc.querySelector('#property');
    let changes=0;
    select.addEventListener('change',()=>changes++);
    select.value='b';
    select.dispatchEvent(new dom.window.Event('m3:sync'));
    assert.equal(doc.querySelector('.m3-select-value').textContent,'B');
    assert.equal(changes,0);
    doc.querySelector('.m3-select-trigger').click();
    assert.match(doc.querySelector('.m3-select-panel-heading').textContent,/Elegir alojamiento/);
    assert.equal(doc.querySelector('[role=option][aria-selected=true] span').textContent,'B');
  }finally{dom.window.close();}
});

test('required select stays natively validated while its trigger names the visible choice',()=>{
  const dom=setup('<form><label for="role">Rol</label><select id="role" name="role" required><option value="">Elegí un rol</option><option value="admin">Administrador</option></select></form>');
  try {
    const {document:doc}=dom.window;
    const select=doc.querySelector('select'), trigger=doc.querySelector('.m3-select-trigger');
    assert.equal(doc.activeElement,doc.body,'initial sync must not trigger native invalid events');
    assert.equal(trigger.hasAttribute('aria-required'),false);
    assert.equal(trigger.getAttribute('aria-label'),'Rol: Elegí un rol, obligatorio');
    assert.equal(select.checkValidity(),false);
    assert.equal(doc.activeElement,trigger);
    assert.equal(trigger.getAttribute('aria-invalid'),'true');
    select.value='admin';
    select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
    assert.equal(trigger.getAttribute('aria-label'),'Rol: Administrador, obligatorio');
    assert.equal(trigger.hasAttribute('aria-invalid'),false);
  } finally {dom.window.close();}
});
