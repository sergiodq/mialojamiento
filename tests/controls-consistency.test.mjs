import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
const file=name=>readFile(new URL('../'+name,import.meta.url),'utf8');
test('las nueve pantallas cargan los controles y la app agrega su tema final', async()=>{
  for(const page of ['index','login','dashboard','usuarios','nuevo_usuario','propiedades','unidades','nueva_reserva','fotos_directorio']){
    const dom=new JSDOM(await file(page+'.html'));
    try{
      const css=[...dom.window.document.querySelectorAll('link[rel="stylesheet"]')].map(el=>el.getAttribute('href'));
      const panel = !['index','fotos_directorio'].includes(page);
      const extraStyles = page === 'login' || page === 'propiedades' ? 1 : 0;
      assert.equal(css.at(panel ? -2-extraStyles : -1),'css/controles.css',page);
      if (panel) assert.equal(css.at(-1-extraStyles),'css/material-app-shell.css',page);
      if (page === 'login') assert.equal(css.at(-1),'css/password-visibility.css',page);
      if (page === 'propiedades') assert.equal(css.at(-1),'css/property-draft-modal.css',page);
      assert.equal(css.filter(url=>url==='css/controles.css').length,1,page);
    }finally{dom.window.close();}
  }
});

test('the shared Material form actions override the old vertically expanding sticky bars', async () => {
  const shell = await file('css/material-app-shell.css');
  const target = ':is(#propiedadForm,#unidadForm,#usuarioForm,#reservaForm) > .form-actions';
  assert.ok(shell.includes(target));
  const rules = shell.split(target).slice(1).map(part=>part.slice(0,part.indexOf('}')));
  assert.ok(rules.some(rule=>/position:\s*static\s*!important/.test(rule) && /flex-flow:\s*row wrap/.test(rule)));
  assert.ok(rules.some(rule=>/min-block-size:\s*var\(--dp-mat-control-height\)/.test(rule) && /background-image:\s*none/.test(rule)));
  assert.match(await file('css/controles.css'), /body:not\(\.material-app-shell\) :is\(#reservaForm,#usuarioForm,#propiedadForm,#unidadForm\) > \.form-actions/);
  assert.doesNotMatch(await file('css/mobile-audit.css'), /#propiedadForm > \.form-actions,[\s\S]*?\{\s*position:\s*sticky/);
});
