import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFile } from 'node:fs/promises';
import { createPropertyDraftDialog } from '../js/property-draft-dialog.js';
import { createPropertyDraftGuard } from '../js/property-draft-guard.js';

const read = path => readFile(new URL('../' + path,import.meta.url),'utf8');

function page() {
  const dom=new JSDOM('<form id="edit"><input name="nombre" value=""><input type="password" name="clave" value="secreto"></form><dialog id="propertyDraftDialog"><h2 id="propertyDraftTitle"></h2><p id="propertyDraftDescription"></p><button id="propertyDraftStay">Seguir</button><button id="propertyDraftContinue">Aceptar</button></dialog>',{url:'https://www.dondeparar.com.ar/propiedades.html'});
  const d=dom.window.document.querySelector('dialog');
  d.showModal=()=>{d.setAttribute('open','')};
  d.close=()=>{d.removeAttribute('open');d.dispatchEvent(new dom.window.Event('close'))};
  return {dom,dialog:d,form:dom.window.document.querySelector('form')};
}
test('styled dialog keeps edits when user chooses to continue editing',async()=>{
  const {dom,dialog}=page();
  try{
    const ask=createPropertyDraftDialog(dialog);
    const result=ask({mode:'leave'});
    assert.equal(dialog.open,true);
    assert.equal(dialog.querySelector('#propertyDraftTitle').textContent,'Cambios sin guardar');
    assert.match(dialog.textContent,/conservaremos el borrador/);
    dialog.querySelector('#propertyDraftStay').click();
    assert.equal(await result,false);
    assert.equal(dialog.hasAttribute('open'),false);
  }finally{dom.window.close()}
});
test('styled dialog can confirm leaving and uses distinct discard copy',async()=>{
  const {dom,dialog}=page();
  try{
    const ask=createPropertyDraftDialog(dialog);
    const result=ask({mode:'leave',discard:true});
    assert.match(dialog.textContent,/se descartarán los cambios/);
    assert.equal(dialog.querySelector('#propertyDraftContinue').textContent,'Descartar y salir');
    dialog.querySelector('#propertyDraftContinue').click();
    assert.equal(await result,true);
  }finally{dom.window.close()}
});
test('escape cancels a modal instead of authorizing accidental navigation',async()=>{
  const {dom,dialog}=page();
  try{
    const ask=createPropertyDraftDialog(dialog);
    const result=ask();
    const event=new dom.window.Event('cancel',{bubbles:false,cancelable:true});
    dialog.dispatchEvent(event);
    assert.equal(event.defaultPrevented,true);
    assert.equal(await result,false);
  }finally{dom.window.close()}
});
test('restoration uses the themed confirmation and does not store passwords',async()=>{
  const {dom,dialog,form}=page();
  try{
    const ask=createPropertyDraftDialog(dialog);
    const storage=dom.window.localStorage;
    storage.setItem('draft:uid:new',JSON.stringify({updatedAt:Date.now(),values:{nombre:'Complejo de Cabañas',clave:'nunca'}}));
    const guard=createPropertyDraftGuard({form,keyPrefix:'draft:uid',storage,confirmAsync:ask});
    const opening=guard.open('new');
    assert.equal(dialog.querySelector('#propertyDraftTitle').textContent,'Recuperar borrador');
    dialog.querySelector('#propertyDraftContinue').click();
    await opening;
    assert.equal(form.elements.nombre.value,'Complejo de Cabañas');
    assert.equal(form.elements.clave.value,'secreto');
  }finally{dom.window.close()}
});
test('property editor includes dialog and final responsive CSS',async()=>{
  const html=await read('propiedades.html'),code=await read('js/propiedades.js'),css=await read('css/property-draft-modal.css');
  const dom=new JSDOM(html);
  assert.ok(dom.window.document.querySelector('#propertyDraftDialog'));
  const styles=[...dom.window.document.querySelectorAll('link[rel="stylesheet"]')].map(el=>el.getAttribute('href'));
  assert.equal(styles.at(-1),'css/property-draft-modal.css');
  assert.match(code,/createPropertyDraftDialog/);
  assert.match(code,/confirmAsync: askPropertyDraft/);
  assert.match(code,/await askPropertyDraft\(\{mode:'leave',discard:true\}\)/);
  assert.match(code,/window\.addEventListener\('beforeunload'/);
  assert.match(css, /::backdrop/);
  assert.match(css,/env\(safe-area-inset-bottom\)/);
  assert.equal((css.match(/\{/g)||[]).length,(css.match(/\}/g)||[]).length);
});
