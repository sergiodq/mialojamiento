// Catálogo oficial Georef: https://www.argentina.gob.ar/georef
// Respaldo sin conexión: GeoNames (CC BY 4.0), js/localidades-ar.js.
import localidades from './localidades-ar.js';

export const PROVINCIAS_AR = Object.freeze([
  ['02','Ciudad Autónoma de Buenos Aires','C'],['06','Buenos Aires','B'],
  ['10','Catamarca','K'],['14','Córdoba','X'],['18','Corrientes','W'],
  ['22','Chaco','H'],['26','Chubut','U'],['30','Entre Ríos','E'],
  ['34','Formosa','P'],['38','Jujuy','Y'],['42','La Pampa','L'],
  ['46','La Rioja','F'],['50','Mendoza','M'],['54','Misiones','N'],
  ['58','Neuquén','Q'],['62','Río Negro','R'],['66','Salta','A'],
  ['70','San Juan','J'],['74','San Luis','D'],['78','Santa Cruz','Z'],
  ['82','Santa Fe','S'],['86','Santiago del Estero','G'],
  ['90','Tucumán','V'],['94','Tierra del Fuego','T']
]);
const normal = value => String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es-AR').trim();
export function findProvince(value) {
  const key=normal(value);
  if (['caba','capital federal','buenos aires f.d.','ciudad de buenos aires'].includes(key)) return PROVINCIAS_AR[0];
  return PROVINCIAS_AR.find(p=>normal(p[1])===key);
}
const sort=(a,b)=>a.localeCompare(b,'es-AR');
function uniqueNames(values) {
  const names=new Map();
  for(const v of values) if(typeof v==='string' && v.trim() && !names.has(normal(v))) names.set(normal(v),v.trim());
  return [...names.values()].sort(sort);
}
const fallback=new Map();
for(const [name,province] of localidades) {
  const p=findProvince(province);
  if(!p) continue;
  if(!fallback.has(p[0])) fallback.set(p[0],[]);
  fallback.get(p[0]).push(name);
}
export function fallbackCities(province) {
  return uniqueNames(fallback.get(findProvince(province)?.[0]) || []);
}
export async function georefCities(province, fetcher=globalThis.fetch) {
  const code=findProvince(province)?.[0];
  if(!code || typeof fetcher!=='function') return [];
  const names=[];
  let start=0;
  do {
    const params=new URLSearchParams({provincia:code,campos:'nombre,provincia.id',max:'5000',inicio:String(start),orden:'nombre'});
    const response=await fetcher('https://apis.datos.gob.ar/georef/api/localidades?'+params,{signal:AbortSignal.timeout(7000)});
    if(!response.ok) throw Error('Georef no disponible');
    const data=await response.json();
    if(!Array.isArray(data.localidades)) throw Error('Respuesta geográfica incorrecta');
    for(const row of data.localidades) if(String(row.provincia?.id)===code) names.push(row.nombre);
    start+=data.localidades.length;
    if(!data.localidades.length || start>=Number(data.total || 0)) break;
  } while(start<50000);
  return uniqueNames(names);
}
export function postalError(value, province) {
  const cp=String(value || '').trim().toUpperCase();
  if(!cp || /^\d{4}$/.test(cp)) return '';
  if(!/^[A-Z]\d{4}[A-Z]{3}$/.test(cp)) return 'Ingresá el CPA de 8 caracteres o el código postal de 4 números.';
  const p=findProvince(province);
  return p && cp[0]!==p[2] ? 'El CPA no corresponde a la provincia seleccionada. Verificalo en Correo Argentino.' : '';
}

export function bindPropertyLocation(form,{fetcher=globalThis.fetch}={}) {
  const country=form.elements.pais, province=form.elements.provincia, city=form.elements.ciudad, cp=form.elements.codigo_postal;
  const status=form.querySelector('#propLocationStatus');
  const postalLink=form.querySelector('#propPostalLink');
  let previous={pais:'',provincia:'',ciudad:''}, generation=0, locked=false;
  const cache=new Map(), officialCache=new Map();
  const value=()=>({pais:country.value,provincia:province.value,ciudad:city.value,codigo_postal:cp.value});
  const sync=field=>field.dispatchEvent(new form.ownerDocument.defaultView.Event('m3:sync'));
  const setOptions=(field,placeholder,choices,selected='',legacy=false)=>{
    const doc=form.ownerDocument;
    const option=(label,val)=>{const opt=doc.createElement('option'); opt.textContent=label; opt.value=val;return opt;};
    const matched=choices.find(v=>normal(v)===normal(selected));
    const next=matched || (legacy ? selected : '');
    const list=[option(placeholder,''),...choices.map(v=>option(v,v))];
    if(next && !matched) list.push(option(next+' (registrado)',next));
    field.replaceChildren(...list); field.value=next; sync(field);
  };
  const showPostal=()=>{
    postalLink.hidden=country.value!=='Argentina';
    cp.setCustomValidity('');
  };
  const setCities=(selected='',legacy=false)=>{
    const token=++generation, p=findProvince(province.value);
    const isArg=country.value==='Argentina';
    const existing=p&&isArg?(cache.get(p[0])||fallbackCities(p[1])):[];
    city.disabled=locked || !province.value;
    setOptions(city,province.value?'Seleccioná una ciudad o localidad':'Primero elegí la provincia',existing,selected,legacy);
    sync(city);
    if(!p || !isArg){status.textContent=province.value?'Ubicación anterior conservada.':'';return;}
    status.textContent=officialCache.has(p[0])?'Localidades de Georef y catálogo de respaldo.':'Catálogo nacional disponible. Consultando Georef…';
    if(officialCache.has(p[0]))return;
    georefCities(p[1],fetcher).then(names=>{
      if(names.length) {
        const merged=uniqueNames([...names,...fallbackCities(p[1])]);
        cache.set(p[0],merged);officialCache.set(p[0],true);
      }
      if(token!==generation)return;
      const current=city.value;
      if(names.length) {setOptions(city,'Seleccioná una ciudad o localidad',cache.get(p[0]),current,true);previous.ciudad=city.value;}
      status.textContent=names.length?'Localidades de Georef y catálogo de respaldo.':'Catálogo de respaldo GeoNames (sin resultados de Georef).';
    }).catch(()=>{
      if(token===generation) status.textContent='Catálogo de respaldo GeoNames. Georef no disponible.';
    });
  };
  function setValues(values={}, {readonly=false}={}) {
    locked=readonly;
    const savedCountry=values.pais || 'Argentina';
    setOptions(country,'Seleccioná el país',['Argentina'],savedCountry,true);
    country.disabled=locked;
    const p=findProvince(values.provincia);
    const provinces=country.value==='Argentina'?PROVINCIAS_AR.map(row=>row[1]).sort(sort):[];
    setOptions(province,'Seleccioná la provincia',provinces,p?.[1]||values.provincia||'',true);
    province.disabled=locked || country.value!=='Argentina';
    setCities(values.ciudad||'',true);
    cp.value=values.codigo_postal||'';
    previous=value();showPostal();
    sync(country);sync(province);
  }
  const changed=()=>{
    const current=value();
    if(current.pais!==previous.pais){
      setOptions(province,'Seleccioná la provincia',current.pais==='Argentina'?PROVINCIAS_AR.map(row=>row[1]).sort(sort):[]);
      province.disabled=locked || country.value!=='Argentina'; sync(province);
      setCities(); cp.value='';
    } else if(current.provincia!==previous.provincia){
      setCities();cp.value='';
    } else if(current.ciudad!==previous.ciudad) cp.value='';
    previous=value();showPostal();
  };
  for(const field of [country,province,city]) field.addEventListener('change',changed);
  cp.addEventListener('input',()=>cp.setCustomValidity(''));
  return {setValues,validate(existing=null){
    const now=value();
    const old={pais:existing?.pais||'Argentina',provincia:findProvince(existing?.provincia)?.[1]||existing?.provincia||'',ciudad:existing?.ciudad||'',codigo_postal:existing?.codigo_postal||''};
    const unchanged=existing && ['pais','provincia','ciudad'].every(k=>normal(now[k])===normal(old[k]));
    if(!unchanged){
      if(now.pais!=='Argentina') throw Error('El catálogo de altas está disponible para Argentina.');
      if(!findProvince(now.provincia)) throw Error('Seleccioná una provincia del catálogo.');
      if(!now.ciudad || !city.options[city.selectedIndex] || city.options[city.selectedIndex].textContent.endsWith('(registrado)')) throw Error('Seleccioná una ciudad o localidad de la provincia.');
    }
    if(now.pais==='Argentina' && (!unchanged || now.codigo_postal!==old.codigo_postal)){
      const error=postalError(now.codigo_postal,now.provincia);if(error)throw Error(error);
    }
  }};
}
