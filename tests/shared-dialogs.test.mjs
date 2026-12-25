import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {JSDOM} from 'jsdom';

const uri=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const source=await readFile(new URL('../js/app-helpers.js',import.meta.url),'utf8');
const sdk=source.match(/import\s*\{([\s\S]*?)\}\s*from '\.\/firebase-config\.js'/)[1]
  .split(',').map(name=>name.trim()).filter(Boolean).map(name=>'export const '+name+'=null;').join('\n');
const {showAppDialog,confirmAppAction,copyUserActivationLink}=await import(uri(source.replace("'./firebase-config.js'",JSON.stringify(uri(sdk)))));

test('confirmation is themed, accessible, safe by default and restores focus',async()=>{
  const dom=new JSDOM('<button id="trigger">Abrir</button>',{url:'https://example.test/usuarios.html'});
  Object.assign(globalThis,{window:dom.window,document:dom.window.document});
  const proto=dom.window.HTMLDialogElement.prototype;
  proto.showModal=function(){this.setAttribute('open','');};
  proto.close=function(){this.removeAttribute('open');this.dispatchEvent(new dom.window.Event('close'));};
  try {
    const trigger=document.querySelector('#trigger');
    trigger.focus();
    const pending=confirmAppAction({title:'Desactivar',message:'<img src=x> Usuario',danger:true,confirmLabel:'Desactivar'});
    const modal=document.querySelector('#dpAppDialog[open]');
    assert.ok(modal.classList.contains('is-destructive'));
    assert.equal(modal.querySelector('p').textContent,'<img src=x> Usuario');
    assert.equal(modal.querySelector('img'),null);
    assert.equal(document.activeElement.id,'dpAppDialogCancel');
    assert.equal(await confirmAppAction({title:'Duplicado'}),false);
    modal.dispatchEvent(new dom.window.Event('cancel',{cancelable:true}));
    assert.equal(await pending,false);
    assert.equal(document.activeElement,trigger);
    assert.equal(document.querySelector('#dpAppDialog'),null);
    const approval=confirmAppAction({title:'Reactivar'});
    document.querySelector('#dpAppDialogConfirm').click();
    assert.equal(await approval,true);
    const copy=copyUserActivationLink();
    await Promise.resolve();
    const input=document.querySelector('#dpAppDialogCopy');
    assert.ok(input.readOnly);
    assert.equal(input.value,'https://example.test/login.html?mode=register');
    assert.equal(document.activeElement,input);
    assert.equal(document.querySelector('#dpAppDialogConfirm').hidden,true);
    document.querySelector('#dpAppDialogCancel').click();
    assert.equal(await copy,false);
    const simple=showAppDialog({title:'Aviso'});
    document.querySelector('#dpAppDialogCancel').click();
    assert.equal(await simple,false);
  } finally {dom.window.close();}
});

test('application scripts do not invoke browser-native alerts, confirms or prompts',async()=>{
  const root=new URL('../js/',import.meta.url);
  for(const name of await readdir(root)){
    if(!name.endsWith('.js'))continue;
    const script=await readFile(new URL(name,root),'utf8');
    assert.doesNotMatch(script,/\b(?:window|globalThis)\s*\.\s*(?:confirm|alert|prompt)\s*\(/,name);
  }
});
