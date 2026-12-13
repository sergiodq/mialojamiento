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
      assert.equal(css.at(panel ? -2 : -1),'css/controles.css',page);
      if (panel) assert.equal(css.at(-1),'css/material-app-shell.css',page);
      assert.equal(css.filter(url=>url==='css/controles.css').length,1,page);
    }finally{dom.window.close();}
  }
});
