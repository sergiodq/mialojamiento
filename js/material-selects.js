/* Selects Material 3 para todos los formularios.
 * El <select> original conserva validación, eventos, nombre y valor.
 * No se reemplazan selects multiple: su interfaz es distinta. */
const INSTANCES = new WeakMap();
const DOCS = new WeakMap();
const idFor = select => 'm3-options-' + (select.id || ('select-' + Math.random().toString(36).slice(2)));
const canEnhance = select => select instanceof select.ownerDocument.defaultView.HTMLSelectElement &&
  !select.multiple && Number(select.size || 0) <= 1 && !select.hasAttribute('data-native-select');

// Estilo visual: capitalizar solo la primera letra de etiquetas escritas en minúscula.
// No alteramos valores internos ni nombres propios/acrónimos ya capitalizados.
export function formatSelectDisplayLabel(value) {
  const label = String(value ?? '').trim();
  return label.replace(/\p{L}/u, letter => letter.toLocaleUpperCase('es-AR'));
}
function activeLabel(select) {
  const option = select.options[select.selectedIndex] || null;
  return option ? formatSelectDisplayLabel(option.textContent) : 'Seleccionar...';
}
function optionData(select) {
  return [...select.options].map((option, index) => ({
    index, value: option.value, label: formatSelectDisplayLabel(option.textContent),
    disabled: option.disabled || option.closest('optgroup')?.disabled,
    selected: option.selected
  })).filter(option=>!select.options[option.index].hidden);
}
function build(select) {
  if (!canEnhance(select) || INSTANCES.has(select)) return;
  const doc = select.ownerDocument;
  const host = doc.createElement('div');
  host.className = 'm3-select-field';
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'm3-select-trigger';
  button.setAttribute('aria-haspopup','listbox');
  button.setAttribute('aria-expanded','false');
  const panelId = idFor(select);
  button.setAttribute('aria-controls', panelId + '-listbox');
  select.tabIndex = -1;
  const description = select.getAttribute('aria-describedby');
  const label = select.labels?.[0];
  const labelText = label?.textContent.trim() || select.getAttribute('aria-label') || select.name;
  const valueSpan = doc.createElement('span');
  valueSpan.className = 'm3-select-value';
  if (description) button.setAttribute('aria-describedby', description);
  const chevron = doc.createElement('span');
  chevron.className = 'm3-select-chevron';
  chevron.setAttribute('aria-hidden','true');

  button.append(valueSpan,chevron);
  const panel = doc.createElement('div');
  panel.className = 'm3-select-panel';
  panel.hidden = true;
  panel.id = panelId;
  const header = doc.createElement('div');
  header.className = 'm3-select-panel-heading';
  const headingText=doc.createElement('strong');
  headingText.textContent = labelText || 'Elegí una opción';
  const close = doc.createElement('button');
  close.type = 'button';
  close.className = 'm3-select-close';
  close.setAttribute('aria-label','Cerrar opciones');
  close.textContent='×';
  header.append(headingText,close);
  const options = doc.createElement('div');
  options.className = 'm3-select-options';
  options.id = panelId + '-listbox';
  options.setAttribute('role','listbox');
  options.setAttribute('aria-label', headingText.textContent);
  const search = select.hasAttribute('data-searchable') ? doc.createElement('input') : null;
  if(search){
    search.type='search'; search.className='m3-select-search'; search.placeholder='Buscar localidad…';
    search.setAttribute('aria-label','Buscar opciones de '+labelText);
    panel.append(header,search,options);
  } else panel.append(header,options);
  host.append(button);
  // El panel va directo al body para evitar stacking contexts de cards,
  // transforms y contenedores con overflow (Safari / Chrome móvil).
  doc.body.appendChild(panel);
  select.insertAdjacentElement('afterend',host);
  select.classList.add('m3-native-select');
  select.setAttribute('aria-hidden','true');
  label?.addEventListener('click',event=>{
    if (event.target.closest('a,button,input,select')) return;
    event.preventDefault();
    button.focus();
  });
  const state={select,host,button,panel,options,valueSpan,close,open:false};
  INSTANCES.set(select,state);
  function sync() {
    const current = activeLabel(select);
    if(valueSpan.textContent !== current) valueSpan.textContent=current;
    const disabled=select.disabled;
    if(button.disabled!==disabled) button.disabled=disabled;
    button.setAttribute('aria-label', labelText ? `${labelText}: ${current}${select.required ? ', obligatorio' : ''}` : current + (select.required ? ', obligatorio' : ''));
    button.classList.toggle('is-placeholder', !select.value);
    if (select.validity.valid) {
      button.classList.remove('is-invalid');
      button.removeAttribute('aria-invalid');
    }
    if(state.open) renderOptions();
  }
  function renderOptions() {
    const query=String(search?.value||'').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es-AR').trim();
    const entries=optionData(select).filter(opt=>!query||opt.label.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es-AR').includes(query));
    options.replaceChildren();
    if(!entries.length){const empty=doc.createElement('p');empty.className='m3-select-empty';empty.textContent='No encontramos coincidencias.';options.append(empty);}
    for(const opt of entries) {
      const item=doc.createElement('button');
      item.type='button';
      item.className='m3-select-option';
      item.setAttribute('role','option');
      item.dataset.index=String(opt.index);
      item.setAttribute('aria-selected',String(opt.selected));
      item.tabIndex=opt.selected && !opt.disabled?0:-1;
      item.disabled=Boolean(opt.disabled);
      const text=doc.createElement('span');
      text.textContent=opt.label || 'Seleccionar...';
      item.append(text);
      if(opt.selected) {
        const check=doc.createElement('span');
        check.className='m3-select-check';
        check.setAttribute('aria-hidden','true');
        check.textContent='✓';
        item.append(check);
      }
      options.appendChild(item);
    }
  }
  function positionPanel() {
    if (!state.open) return;
    const rect=button.getBoundingClientRect();
    const viewWidth=doc.defaultView.innerWidth || doc.documentElement.clientWidth;
    const viewHeight=doc.defaultView.innerHeight || doc.documentElement.clientHeight;
    const width=Math.max(0,Math.min(Math.max(rect.width,220),viewWidth-16));
    const left=Math.max(8,Math.min(rect.left,viewWidth-width-8));
    const below=viewHeight-rect.bottom-15;
    const above=rect.top-15;
    const wanted=Math.min(400,viewHeight*.60,header.offsetHeight+(search?.offsetHeight||0)+options.scrollHeight+14);
    const showAbove=below<wanted && above>below;
    const limit=Math.max(0,Math.min(400,viewHeight*.60,showAbove?above:below));
    panel.style.setProperty('--m3-menu-left',left+'px');
    panel.style.setProperty('--m3-menu-width',width+'px');
    panel.style.setProperty('--m3-menu-max-height',limit+'px');
    panel.style.setProperty('--m3-menu-top',Math.max(8,showAbove ? rect.top-7-panel.offsetHeight : rect.bottom+7)+'px');
  }
  function closePanel(focus=true) {
    if(!state.open)return;
    state.open=false;
    panel.hidden=true;
    host.classList.remove('is-open');
    button.setAttribute('aria-expanded','false');
    doc.querySelector('.m3-select-backdrop')?.setAttribute('hidden','');
    doc.body.classList.remove('m3-select-is-open');
    if(focus && button.isConnected)button.focus();
  }
  function openPanel() {
    if(select.disabled)return;
    const anyOpen=doc.querySelector('.m3-select-field.is-open');
    if(anyOpen && anyOpen!==host) INSTANCES.get(anyOpen.previousElementSibling)?.close?.(false);
    // El trigger sigue en el formulario; el panel flota por encima del overlay.
    if(panel.parentElement!==doc.body)doc.body.appendChild(panel);
    if(search) search.value='';
    sync();
    renderOptions();
    panel.hidden=false;
    state.open=true;
    positionPanel();
    host.classList.add('is-open');
    doc.body.classList.add('m3-select-is-open');
    button.setAttribute('aria-expanded','true');
    const backdrop=doc.querySelector('.m3-select-backdrop');
    if(backdrop)backdrop.hidden=false;
    const chosen=options.querySelector('[aria-selected="true"]:not(:disabled)') ||
      options.querySelector('.m3-select-option:not(:disabled)');
    if(search) search.focus();
    else {chosen?.focus(); chosen?.scrollIntoView?.({block:'nearest'});}
  }
  button.addEventListener('click',()=>state.open?closePanel():openPanel());
  close.addEventListener('click',()=>closePanel());
  search?.addEventListener('input',()=>{renderOptions();positionPanel();});
  search?.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();closePanel();}
    else if(event.key==='ArrowDown'){event.preventDefault();options.querySelector('.m3-select-option:not(:disabled)')?.focus();}
    else if(event.key==='Enter'){event.preventDefault();options.querySelector('.m3-select-option:not(:disabled)')?.click();}
  });
  options.addEventListener('click',event=>{
    const option=event.target.closest('.m3-select-option');
    if(!option || option.disabled)return;
    select.selectedIndex=Number(option.dataset.index);
    select.dispatchEvent(new doc.defaultView.Event('input',{bubbles:true}));
    select.dispatchEvent(new doc.defaultView.Event('change',{bubbles:true}));
    closePanel();
    sync();
  });
  options.addEventListener('keydown',event=>{
    const items=[...options.querySelectorAll('.m3-select-option:not(:disabled)')];
    const pos=items.indexOf(doc.activeElement);
    if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
      event.preventDefault();
      const target=event.key==='Home'?0:event.key==='End'?items.length-1:
        Math.max(0,Math.min(items.length-1,pos+(event.key==='ArrowDown'?1:-1)));
      items[target]?.focus();
    } else if(event.key==='Escape'){
      event.preventDefault();closePanel();
    } else if(event.key==='Tab'){
      closePanel();
    }
  });
  button.addEventListener('keydown',event=>{
    if(['ArrowDown','ArrowUp','Enter',' '].includes(event.key)){
      event.preventDefault();openPanel();
    }
  });
  select.addEventListener('change',sync);
  select.addEventListener('input',sync);
  select.addEventListener('m3:sync',sync);
  select.form?.addEventListener('reset',()=>doc.defaultView.setTimeout(sync,0));
  select.addEventListener('invalid',()=>{
    button.classList.add('is-invalid');
    button.setAttribute('aria-invalid','true');
    // El select nativo sigue participando en la validación del formulario.
    if(doc.activeElement!==button)button.focus();
  });
  // Los scripts existentes pueden actualizar options/disabled después de cargar.
  const optionsObserver=new doc.defaultView.MutationObserver(sync);
  optionsObserver.observe(select,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['disabled','required','selected','label']});
  state.sync=sync;
  state.close=closePanel;
  state.position=positionPanel;
  state.disconnect=()=>optionsObserver.disconnect();
  sync();
}
export function initMaterialSelects(doc=typeof document==='undefined'?null:document) {
  if(!doc || DOCS.has(doc))return;
  const state={};
  DOCS.set(doc,state);
  const backdrop=doc.createElement('div');
  backdrop.className='m3-select-backdrop';
  backdrop.hidden=true;
  doc.body.appendChild(backdrop);
  const closeOpenSelect=(focus=true)=>{
    doc.querySelectorAll('.m3-select-field.is-open').forEach(host=>{
      const select=host.previousElementSibling;
      INSTANCES.get(select)?.close?.(focus);
    });
  };
  backdrop.addEventListener('click',()=>closeOpenSelect(false));
  const scan=root=>{
    if(root?.matches?.('select'))build(root);
    root?.querySelectorAll?.('select').forEach(build);
  };
  scan(doc);
  const observer=new doc.defaultView.MutationObserver(mutations=>{
    for(const mutation of mutations) {
      for(const node of mutation.addedNodes)if(node.nodeType===1)scan(node);
    }
  });
  observer.observe(doc.body,{subtree:true,childList:true});
  const onEscape=event=>{
    if(event.key!=='Escape')return;
    const host=doc.querySelector('.m3-select-field.is-open');
    if(host){event.preventDefault();event.stopPropagation();closeOpenSelect();}
  };
  doc.addEventListener('keydown',onEscape);
  const reposition=()=>doc.querySelectorAll('.m3-select-field.is-open').forEach(host=>{
    INSTANCES.get(host.previousElementSibling)?.position?.();
  });
  doc.defaultView.addEventListener('resize',reposition);
  doc.defaultView.addEventListener('scroll',reposition,true);
  doc.defaultView.addEventListener('pagehide',()=>{
    observer.disconnect();
    closeOpenSelect(false);
    doc.removeEventListener('keydown',onEscape);
    doc.defaultView.removeEventListener('resize',reposition);
    doc.defaultView.removeEventListener('scroll',reposition,true);
  },{once:true});
}

if(typeof document!=='undefined') {
  if(document.readyState==='loading') {
    document.addEventListener('DOMContentLoaded',()=>initMaterialSelects(document),{once:true});
  } else {
    initMaterialSelects(document);
  }
}
