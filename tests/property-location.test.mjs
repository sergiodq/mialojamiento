import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {PROVINCIAS_AR,findProvince,fallbackCities,postalError,georefCities,bindPropertyLocation} from '../js/property-location.js';

test('the national catalogue has all 24 jurisdictions and province-specific cities',()=>{
  assert.equal(PROVINCIAS_AR.length,24);
  assert.equal(findProvince('Rio Negro')[1],'Río Negro');
  assert.equal(findProvince('Buenos Aires F.D.')[0],'02');
  assert.ok(fallbackCities('Río Negro').includes('San Carlos de Bariloche'));
  assert.ok(fallbackCities('Río Negro').includes('Las Grutas'));
  assert.ok(!fallbackCities('Río Negro').includes('Mar del Plata'));
  assert.ok(fallbackCities('Buenos Aires').includes('Mar del Plata'));
  assert.equal(postalError('R8400ABC','Río Negro'),'');
  assert.match(postalError('B8400ABC','Río Negro'),/provincia/);
  assert.match(postalError('ABC','Río Negro'),/CPA/);
});
test('Georef requests the province and rejects data from another province',async()=>{
  const names=await georefCities('Río Negro',async url=>{
    assert.equal(new URL(url).searchParams.get('provincia'),'62');
    return {ok:true,json:async()=>({total:2,localidades:[{nombre:'Las Grutas',provincia:{id:'62'}},{nombre:'Mar del Plata',provincia:{id:'06'}}]})};
  });
  assert.deepEqual(names,['Las Grutas']);
});
test('changing province resets the city and postal code and preserves prior records',async()=>{
  const dom=new JSDOM('<form><select name="pais"></select><select name="provincia"></select><select name="ciudad"></select><input name="codigo_postal"><small id="propLocationStatus"></small><a id="propPostalLink"></a></form>');
  const form=dom.window.document.querySelector('form'), fields=form.elements;
  const geo=bindPropertyLocation(form,{fetcher:null});
  const change=(field,value)=>{field.value=value;field.dispatchEvent(new dom.window.Event('change',{bubbles:true}));};
  geo.setValues();
  assert.equal(fields.pais.value,'Argentina');assert.equal(fields.ciudad.disabled,true);
  change(fields.provincia,'Río Negro');
  assert.equal(fields.ciudad.disabled,false);assert.ok([...fields.ciudad.options].some(o=>o.value==='Las Grutas'));
  assert.throws(()=>geo.validate(),/ciudad/);
  change(fields.ciudad,'Las Grutas');fields.codigo_postal.value='8521';
  geo.validate();
  change(fields.provincia,'Buenos Aires');
  assert.equal(fields.ciudad.value,'');assert.equal(fields.codigo_postal.value,'');
  assert.ok(![...fields.ciudad.options].some(o=>o.value==='Las Grutas'));
  const legacy={pais:'Uruguay',provincia:'Montevideo',ciudad:'Montevideo',codigo_postal:'11200'};
  geo.setValues(legacy);assert.equal(fields.ciudad.value,'Montevideo');geo.validate(legacy);
  geo.setValues({pais:'Argentina',provincia:'Río Negro',ciudad:'Las Grutas',codigo_postal:'8521'});
  assert.equal(fields.ciudad.value,'Las Grutas');assert.equal(fields.codigo_postal.value,'8521');
  dom.window.close();
});
