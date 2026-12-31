const validPhoto = url => typeof url === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(url);

export async function compress(file) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 12*1024*1024)
    throw Error('Elegí una imagen JPG, PNG o WebP de hasta 12 MB.');
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    for (let width = 1280; width >= 320; width *= .8) {
      const scale = Math.min(1,width/Math.max(image.width,image.height));
      canvas.width = Math.max(1,Math.round(image.width*scale));
      canvas.height = Math.max(1,Math.round(image.height*scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const data = canvas.toDataURL('image/jpeg',.8);
      if (validPhoto(data) && data.length <= 140000) return data;
    }
    throw Error('No pudimos reducir esa foto. Probá con otra.');
  } finally { image.close(); }
}

let mapAssets;
function loadMap() {
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  if (!mapAssets) mapAssets = new Promise((resolve,reject)=>{
    const base='https://cdn.jsdelivr.net/npm/maplibre-gl@5.6.1/dist/maplibre-gl';
    const css=document.createElement('link'), script=document.createElement('script');
    css.rel='stylesheet'; css.href=base+'.css'; script.src=base+'.js';
    script.onload=()=>resolve(window.maplibregl);
    script.onerror=()=>{mapAssets=null;reject(Error('Mapa no disponible'));};
    document.head.append(css,script);
  });
  return mapAssets;
}

export function bindPropertyMedia(form) {
  const e=form.elements, q=id=>form.querySelector('#'+id);
  const lat=e.latitud, lon=e.longitud;
  let map,marker,lib,busy=false,session=0;
  const changed=el=>el.dispatchEvent(new window.Event('input',{bubbles:true}));
  function photos() {
    const list=JSON.parse(e.galeria.value||'[]');
    if(!Array.isArray(list)||list.length>5||!list.every(validPhoto)) throw Error('Revisá las fotografías del alojamiento.');
    return list;
  }
  function drawPhotos() {
    const gallery=q('propertyGallery');
    gallery.replaceChildren();
    photos().forEach((url,i)=>{
      const box=document.createElement('div'), img=document.createElement('img');
      img.src=url; img.alt='Foto '+(i+1); box.append(img);
      if(i===0) box.append('Portada');
      if(!e.galeria.disabled) for(const label of i===0?['Quitar']:['Usar de portada','Quitar']){
        const button=document.createElement('button');
        button.type='button'; button.className='btn-ghost'; button.textContent=label;
        button.setAttribute('aria-label',label+' · foto '+(i+1));
        button.onclick=()=>{
          if(busy)return;
          const list=photos(); const [item]=list.splice(i,1);
          if(label!=='Quitar') list.unshift(item);
          e.galeria.value=JSON.stringify(list); changed(e.galeria);drawPhotos();
        };
        box.append(button);
      }
      gallery.append(box);
    });
  }
  q('photoFiles').onchange=async event=>{
    const input=event.target, files=[...input.files], list=photos(), token=session;
    input.value='';
    if(files.length+list.length>5){q('photoStatus').textContent='Podés guardar hasta 5 fotos.';return;}
    busy=true;input.disabled=true;q('photoStatus').textContent='Preparando fotos…';
    try {
      for(const file of files) list.push(await compress(file));
      if(session!==token)return;
      e.galeria.value=JSON.stringify(list);changed(e.galeria);drawPhotos();
      q('photoStatus').textContent='Fotos listas. Guardá la ficha para confirmar.';
    } catch (error) {
      if(session===token) q('photoStatus').textContent=error instanceof DOMException?'No pudimos leer la imagen.':error.message;
    } finally { if(session===token){busy=false;input.disabled=false;} }
  };
  const point=()=>lat.value && lon.value && lat.validity.valid && lon.validity.valid ? [+lon.value,+lat.value] : null;
  function syncPin(){
    const pos=point();
    q('pinSummary').textContent=pos?'Punto marcado · '+lat.value+', '+lon.value:'';
    if(!map)return;
    if(!pos){marker?.remove();marker=null;return;}
    if(!marker){
      marker=new lib.Marker({color:'#aa1743'});
      marker.getElement().setAttribute('role','img');
      marker.getElement().setAttribute('aria-label','Ubicación del alojamiento');
    }
    marker.setLngLat(pos).addTo(map);
  }
  function place(x,y,locating=false){
    if(lat.disabled)return;
    lat.value=y.toFixed(6);lon.value=x.toFixed(6);
    syncPin();changed(lat);
    if(locating)map?.jumpTo({center:point(),zoom:15});
  }
  q('clearPin').onclick=()=>{lat.value=lon.value='';syncPin();changed(lat);};
  q('locateMe').onclick=()=>{
    const token=session;
    const failure=()=>{if(token===session)q('mapNotice').textContent='No pudimos obtener tu ubicación. Marcá el punto en el mapa.';};
    if(!navigator.geolocation)return failure();
    navigator.geolocation.getCurrentPosition(p=>{if(session===token)place(p.coords.longitude,p.coords.latitude,true);},failure,{timeout:10000});
  };
  for(const el of [lat,lon])el.addEventListener('change',()=>{syncPin();if(point())map?.jumpTo({center:point(),zoom:15});});
  q('openPin').onclick=async()=>{
    const panel=q('pinPanel');
    panel.hidden=!panel.hidden;
    q('openPin').textContent=panel.hidden?'Ubicar en el mapa':'Cerrar mapa';
    if(panel.hidden)return;
    if(map){map.resize();return;}
    const token=session;
    const offline=()=>{if(token===session)q('mapNotice').textContent='Mapa sin conexión. Podés ingresar las coordenadas manualmente.';};
    try{
      lib=await loadMap();
      if(session!==token||map||panel.hidden)return;
      map=new lib.Map({container:q('pinMap'),style:'https://tiles.openfreemap.org/styles/liberty',center:point()||[-64,-38],zoom:point()?15:3,cooperativeGestures:true});
      map.addControl(new lib.NavigationControl({showCompass:false}));
      map.on('click',ev=>place(ev.lngLat.wrap().lng,ev.lngLat.lat));
      map.once('error',offline);
      if(!point() && e.ciudad.value && e.provincia.value){
        const params=new URLSearchParams({nombre:e.ciudad.value,provincia:e.provincia.value,max:1});
        const zoom=map.getZoom();
        fetch('https://apis.datos.gob.ar/georef/api/localidades?'+params,{signal:AbortSignal.timeout(6000)})
          .then(r=>r.json()).then(data=>{
            const center=data.localidades?.[0]?.centroide;
            if(token===session && center && map && !point() && map.getZoom()===zoom)
              map.jumpTo({center:[center.lon,center.lat],zoom:12});
          }).catch(()=>{});
      }
      syncPin();
    }catch{offline();}
  };
  q('showPreview').onclick=()=>{
    const dialog=document.querySelector('#guestPreview'), host=dialog.querySelector('#guestContent');
    host.replaceChildren();
    const line=(text,tag='p')=>{if(text){const el=document.createElement(tag);el.textContent=text;host.append(el);}};
    line(e.nombre.value||'Nuevo alojamiento','h3');
    line([e.tipo.value,e.direccion.value,e.ciudad.value,e.provincia.value].filter(Boolean).join(' · '));
    photos().forEach((url,i)=>{const img=document.createElement('img');img.alt='Foto '+(i+1);img.src=url;host.append(img);});
    line(e.descripcion.value);
    line('Entrada '+e.check_in.value+' · Salida '+e.check_out.value);
    line(e.recepcion_24h.checked?'Recepción 24 horas':'Recepción de '+e.horario_recepcion_desde.value+' a '+e.horario_recepcion_hasta.value);
    line([...form.querySelectorAll('.property-operation-options input:checked:not(#recepcion24h),#comodidadesGenerales input:checked')].map(el=>el.closest('label').textContent.trim()).join(' · '));
    line(e.politica_cancelacion.value);
    if(e.mostrar_contacto.checked){
      line([e.telefono.value,e.email_contacto.value].filter(Boolean).join(' · '));
      if(e.whatsapp.value){const a=document.createElement('a');a.href='https://wa.me/'+e.whatsapp.value.replace(/\D/g,'');a.textContent='WhatsApp '+e.whatsapp.value;a.target='_blank';a.rel='noopener noreferrer';host.append(a);}
    }
    if(point())line('Ubicación · '+lat.value+', '+lon.value);
    dialog.showModal();
  };
  return {photos, busy:()=>busy, reset(){
    session++;busy=false;map?.remove();map=marker=null;
    q('openPin').textContent='Ubicar en el mapa';q('pinPanel').hidden=true;q('photoStatus').textContent='';
    q('mapNotice').textContent='Tocá el mapa o ingresá las coordenadas.';
    q('photoFiles').previousElementSibling.hidden=q('clearPin').hidden=q('locateMe').hidden=q('photoFiles').hidden=lat.disabled;
    drawPhotos();syncPin();
  }};
}
