import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { initPasswordVisibility } from '../js/password-visibility.js';

const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');

test('all three login and activation passwords get an accessible eye control',async()=>{
 const dom=new JSDOM(await read('login.html'),{url:'https://www.dondeparar.com.ar/login.html'});
 try{
  const doc=dom.window.document;
  initPasswordVisibility(doc);
  const ids=['login_password','register_password','register_password_confirm'];
  assert.equal(doc.querySelectorAll('.password-visibility-toggle').length,3);
  for(const id of ids){
   const input=doc.getElementById(id);
   const button=input.parentElement.querySelector('button.password-visibility-toggle');
   assert.ok(button,id);
   assert.equal(button.type,'button');
   assert.equal(button.getAttribute('aria-controls'),id);
   assert.equal(button.getAttribute('aria-pressed'),'false');
   assert.equal(button.getAttribute('aria-label'),'Mostrar contraseña');
   input.value='Clave!123';
   button.click();
   assert.equal(input.type,'text');
   assert.equal(input.value,'Clave!123');
   assert.equal(button.getAttribute('aria-pressed'),'true');
   assert.equal(button.getAttribute('aria-label'),'Ocultar contraseña');
   button.click();
   assert.equal(input.type,'password');
   assert.equal(input.value,'Clave!123');
   assert.equal(button.getAttribute('aria-pressed'),'false');
  }
  initPasswordVisibility(doc);
  assert.equal(doc.querySelectorAll('.password-visibility-toggle').length,3,'no duplicate toggles');
 }finally{dom.window.close()}
});

test('reveal stays local to the selected input and hides on submit',async()=>{
 const dom=new JSDOM(await read('login.html'),{url:'https://www.dondeparar.com.ar/login.html'});
 try{
  const doc=dom.window.document;
  initPasswordVisibility(doc);
  const password=doc.querySelector('#register_password');
  const confirmation=doc.querySelector('#register_password_confirm');
  const button=password.parentElement.querySelector('button');
  button.click();
  assert.equal(password.type,'text');
  assert.equal(confirmation.type,'password');
  doc.querySelector('#registerForm').dispatchEvent(new dom.window.Event('submit',{cancelable:true}));
  assert.equal(password.type,'password');
  assert.equal(button.getAttribute('aria-label'),'Mostrar contraseña');
  assert.equal(button.getAttribute('aria-pressed'),'false');
 }finally{dom.window.close()}
});

test('login loads final eye stylesheet and script without changing Auth handlers',async()=>{
 const html=await read('login.html');
 const doc=new JSDOM(html).window.document;
 const styles=[...doc.querySelectorAll('link[rel="stylesheet"]')].map(x=>x.getAttribute('href'));
 assert.equal(styles.at(-1),'css/password-visibility.css');
 assert.ok(doc.querySelector('script[src="js/password-visibility.js"][type="module"]'));
 assert.ok(doc.querySelector('script[type="module"]:not([src])').textContent.includes('initLoginPage'));
 const css=await read('css/password-visibility.css');
 assert.match(css,/padding-right:60px!important/);
 assert.match(css,/min-width:44px/);
 assert.equal((css.match(/\{/g)||[]).length,(css.match(/\}/g)||[]).length);
});
