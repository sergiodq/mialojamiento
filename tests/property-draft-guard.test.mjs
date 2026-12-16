import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFile } from 'node:fs/promises';
import { createPropertyDraftGuard, formSnapshot, restoreFormSnapshot } from '../js/property-draft-guard.js';

const load=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
function makePage() {
  const dom = new JSDOM('<form id="property"><input name="nombre"><textarea name="descripcion"></textarea><select name="tipo"><option value="">Elegir</option><option value="cabaña">Cabaña</option></select><input type="checkbox" name="activo" checked><input type="time" name="check_in" value="14:00"><input type="password" name="clave" value="nunca-guardar"><input type="text" name="codigo" value="PRO-X" readonly></form>',{url:'https://www.dondeparar.com.ar/propiedades.html'});
  return {dom, form:dom.window.document.querySelector('form'), storage:dom.window.localStorage};
}

test('a new property draft is captured without password or generated identifiers',()=>{
  const {dom,form,storage}=makePage();
  let asked=0;
  const guard=createPropertyDraftGuard({form,keyPrefix:'draft:user-1',storage,confirm:()=>{asked++;return true;}});
  try{
    guard.open('new');
    assert.equal(guard.dirty(),false);
    form.elements.nombre.value='Complejo de Cabañas';
    form.elements.nombre.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
    assert.equal(guard.dirty(),true);
    const raw=storage.getItem('draft:user-1:new');
    assert.ok(raw);
    assert.equal(JSON.parse(raw).values.nombre,'Complejo de Cabañas');
    assert.equal(raw.includes('nunca-guardar'),false);
    assert.equal(raw.includes('PRO-X'),false);
    assert.equal(guard.confirmLeave(),true);
    assert.equal(asked,1);
  }finally{dom.window.close()}
});

test('returning to the new-property form restores inputs, choices and checkboxes',()=>{
  const {dom,form,storage}=makePage();
  const first=createPropertyDraftGuard({form,keyPrefix:'draft:uid-1',storage,confirm:()=>true});
  try{
    first.open('new');
    form.elements.nombre.value='Complejo Las Sierras';
    form.elements.tipo.value='cabaña';
    form.elements.activo.checked=false;
    form.elements.descripcion.value='Vista a las sierras';
    form.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
    first.close();
    form.reset();
    let recovered=0;
    const second=createPropertyDraftGuard({form,keyPrefix:'draft:uid-1',storage,confirm:()=>true,onRestore:()=>recovered++});
    second.open('new');
    assert.equal(recovered,1);
    assert.equal(form.elements.nombre.value,'Complejo Las Sierras');
    assert.equal(form.elements.tipo.value,'cabaña');
    assert.equal(form.elements.activo.checked,false);
    assert.equal(form.elements.descripcion.value,'Vista a las sierras');
    second.clear();
    assert.equal(storage.getItem('draft:uid-1:new'),null);
  }finally{dom.window.close()}
});

test('drafts are separated by user and property; declining restoration discards only chosen draft',()=>{
  const {dom,form,storage}=makePage();
  try{
    storage.setItem('draft:uid-A:new',JSON.stringify({updatedAt:Date.now(),values:{nombre:'Solo A'}}));
    storage.setItem('draft:uid-B:new',JSON.stringify({updatedAt:Date.now(),values:{nombre:'Solo B'}}));
    const guard=createPropertyDraftGuard({form,keyPrefix:'draft:uid-A',storage,confirm:()=>false});
    guard.open('new');
    assert.equal(form.elements.nombre.value,'');
    assert.equal(storage.getItem('draft:uid-A:new'),null);
    assert.ok(storage.getItem('draft:uid-B:new'));
    guard.close();
    guard.open('edit:123');
    assert.equal(form.elements.nombre.value,'');
  }finally{dom.window.close()}
});

test('property page wires guard for navigation, cancel, save, unload and restore',async()=>{
  const script=await load('js/propiedades.js');
  assert.match(script,/createPropertyDraftGuard/);
  assert.match(script,/draftGuard\?\.open\('new'\)/);
  assert.match(script,/draftGuard\?\.open\('edit:' \+ target\.id\)/);
  assert.match(script,/draftGuard\?\.confirmLeave\(\)/);
  assert.match(script,/beforeunload/);
  assert.match(script,/pagehide/);
  assert.match(script,/draftGuard\?\.clear\(\)/);
  assert.match(script,/resetForm\(\{discardDraft: true\}\)/);
  const html=await load('propiedades.html');
  assert.match(html,/id="btnCancelarEdicionPropiedad"/);
});
