import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeFixtureSdk } from './fixtures.mjs';

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const output = resolve(process.env.QA_OUTPUT || 'qa-output');
const engines = (process.env.QA_ENGINES || 'chromium').split(',');
const complete = [
  [320,568],[360,640],[360,800],[375,667],[375,812],[390,844],[393,852],[412,915],[430,932],
  [600,960],[768,1024],[820,1180],[1024,1366],[840,900],[1024,768],[1152,800],
  [1280,720],[1366,768],[1440,900],[1536,864],[1920,1080],[2560,1440],
  [812,375],[390,480],[1024,576],[853,480],[640,360]
];
const matrix = process.env.QA_QUICK ? [[320,568],[390,844],[768,1024],[1366,768]] : complete;
const { chromium, firefox, webkit } = await import(process.env.QA_PLAYWRIGHT_ENTRY || 'playwright-core');
const axeContent = await readFile(process.env.QA_AXE_PATH || resolve(root,'node_modules/axe-core/axe.min.js'),'utf8').catch(()=>null);
const engineChoices = {chromium,firefox,webkit};
const mimes={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg'};
const server = createServer(async(req,res)=>{
  try{
    const key=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    const path=resolve(root,'.'+(key==='/'?'/index.html':key));
    if(!path.startsWith(root+sep)) {res.writeHead(404).end();return;}
    const bytes=await readFile(path);
    res.writeHead(200,{'Content-Type':mimes[extname(path)]||'application/octet-stream'}).end(bytes);
  } catch {res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const sdk=makeFixtureSdk(base);
const helper=(await readFile(resolve(root,'js/app-helpers.js'),'utf8'))
  .replace('export async function requireAuth(', 'async function requireAuthProduction(') +
  '\nexport async function requireAuth({roles,pageKey}={}) { const actor=globalThis.qaActor; if(roles && !roles.includes(actor.rol)){ location.replace("login.html"); return null; } if (document.querySelector("#sidebar")) renderSidebar(actor,pageKey); return actor; }';
const lodging=[{osm_type:'way',osm_id:900001,place_id:900001,lat:'-31.4254',lon:'-64.4936',category:'tourism',type:'hotel',name:'Posada del Valle y Centro de Convenciones',display_name:'Posada del Valle, Avenida Libertad, Villa Carlos Paz, Córdoba, Argentina',address:{road:'Avenida Libertad',house_number:'125',city:'Villa Carlos Paz',state:'Córdoba'},extratags:{website:'https://example.invalid/alojamiento',phone:'+543510000000'}}];
async function homeCalendarNavigation(page) {
   const tabs=page.locator('#dashboardViews');
   const booking=page.locator('#bookingViews');
   const nav=await page.locator('.m3-bottom-nav').isVisible() ? page.locator('.m3-bottom-nav') : page.locator('#sidebar');
   const home=nav.getByRole('link',{name:'Inicio',exact:true});
   const reservations=nav.getByRole('link',{name:'Reservas',exact:true});
   const select=async(label,hash,section)=>{
     await tabs.getByRole('link',{name:label,exact:true}).click();
     await page.locator(section).waitFor();
     assert.equal(new URL(page.url()).hash,hash);
     assert.equal(await home.getAttribute('aria-current'),'page');
     assert.equal(await tabs.getByRole('link',{name:label,exact:true}).getAttribute('aria-current'),'page');
     for(const name of ['Resumen','Ocupación','Actividad']) assert.equal(await tabs.getByRole('link',{name,exact:true}).isVisible(),true);
     assert.equal(await booking.isVisible(),false);
     if (page.viewportSize().width < 840) {
       const rows=await tabs.locator('a:not([hidden])').evaluateAll(links=>new Set(links.map(a=>Math.round(a.getBoundingClientRect().top))).size);
       assert.equal(rows,1,'Las tres vistas comparten una fila en mobile');
     }
   };
   await select('Ocupación','#calendario','#dashboardCalendarContent');
   await select('Actividad','#actividad','#superadminSummarySection');
   await page.goBack();
   await page.locator('#dashboardCalendarContent').waitFor();
   assert.equal(await home.getAttribute('aria-current'),'page');
   await page.goForward();
   await page.locator('#superadminSummarySection').waitFor();
   await select('Resumen','#inicio','#dashboardOverview');
   await reservations.click();
   await page.locator('#bookingList').waitFor();
   await booking.getByRole('link',{name:'Calendario',exact:true}).click();
   await page.locator('#dashboardCalendarContent').waitFor();
   assert.equal(new URL(page.url()).hash,'#reservas-calendario');
   assert.equal(await reservations.getAttribute('aria-current'),'page');
   assert.equal(await tabs.isVisible(),false);
   await booking.getByRole('link',{name:'Listado',exact:true}).click();
   await page.locator('#bookingList').waitFor();
   await home.click();
   await page.locator('#dashboardOverview').waitFor();
   assert.equal(await tabs.isVisible(),true);
}
async function mobileDashboardNavigation(page, owner) {
   const menu = page.locator('.m3-bottom-nav');
   if (!(await menu.isVisible())) return;
   const calendar = menu.getByRole('link', {name: 'Reservas', exact:true});
   const home = menu.getByRole('link', {name:'Inicio', exact:true});
   const agenda = page.locator('#bookingList');
   const summary = page.locator('#dashboardOverviewDetails');
   await page.evaluate(() => { window.qaMenuDocument = true; });
   await calendar.click();
   await agenda.waitFor();
   await home.click();
   await summary.waitFor();
   assert.equal(await page.evaluate(() => window.qaMenuDocument), true, 'Volver a Inicio no recarga el documento');
   assert.equal(await home.getAttribute('aria-current'), 'page');
   await page.evaluate(() => {
     const target = document.querySelector('#dashboardCalendarContent');
     window.qaMenuHides = [];
     new MutationObserver(records => window.qaMenuHides.push(...records.filter(r=>r.oldValue!==null)))
       .observe(target,{attributes:true,attributeFilter:['hidden'],attributeOldValue:true});
   });
   await calendar.click();
   await agenda.waitFor();
   assert.equal(await calendar.getAttribute('aria-current'), 'page');
   assert.equal(await page.locator('#dashboardCalendarContent').isVisible(), false, 'El listado ocupa su propia vista');
   assert.equal(new URL(page.url()).hash, '#reservas', 'El enlace no desplaza a un ancla del contenido');
   await page.goBack();
   await summary.waitFor();
   assert.equal(await home.getAttribute('aria-current'), 'page');
   await page.goForward();
   await agenda.waitFor();
   assert.equal(await calendar.getAttribute('aria-current'), 'page');
}
// Regression for the compact user directory: check the real CSS cascade, not only markup.
async function compactUserLayout(page) {
  await page.locator('#userSummary:not([hidden])').waitFor();
  const width = page.viewportSize().width;
  const desktop = width >= 1200;
  assert.equal(await page.locator('.users-table-wrap').isVisible(), desktop);
  assert.equal(await page.locator('#mobileUsersList').isVisible(), !desktop);
  const geometry = await page.evaluate(desktop => {
    const visible = e => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
    const edit = [...document.querySelectorAll(desktop?'.users-actions .users-edit':'.users-mobile-edit')].filter(visible);
    const badges = [...document.querySelectorAll(desktop?'.users-access .users-badge':'.users-mobile-access .users-badge')].filter(visible);
    const summaries = [...document.querySelectorAll('.users-actions summary')].filter(visible);
    const headers= [...document.querySelectorAll('.users-table th')].filter(visible);
    const rangeWidth = element => { const range = document.createRange(); range.selectNodeContents(element); return range.getBoundingClientRect().width; };
    const singleLine = el => getComputedStyle(el).whiteSpace === 'nowrap' && rangeWidth(el) <= el.clientWidth + 2;
    const summaryRect = document.querySelector('#userSummary').getBoundingClientRect();
    const panelRect = document.querySelector('.users-list-panel').getBoundingClientRect();
    return { edit: edit.length, badEdit: edit.filter(e=>!singleLine(e)).length, badges: badges.length,
      badBadges: badges.filter(e=>!singleLine(e)).length,
      badMenus: summaries.filter(e=>getComputedStyle(e,'::after').content !== 'none').length,
      badHeaders: headers.filter(e=>!singleLine(e)).length,
      gap: panelRect.top-summaryRect.bottom, overflow: document.documentElement.scrollWidth > innerWidth+2 };
  }, desktop);
  assert.ok(geometry.edit && geometry.badges, JSON.stringify(geometry));
  assert.equal(geometry.badEdit + geometry.badBadges + geometry.badMenus + geometry.badHeaders, 0, JSON.stringify(geometry));
  assert.ok(geometry.gap >= 4, JSON.stringify(geometry));
  assert.equal(geometry.overflow,false,JSON.stringify(geometry));
  const isOwner = await page.evaluate(()=>globalThis.qaActor.rol === 'admin');
  if (isOwner) {
    if (desktop) {
      const admin = page.locator('#usuariosBody tr').filter({has:page.getByText('Propietario de prueba',{exact:true})});
      const lodgings = admin.locator('[data-label="Propiedades"] details');
      await lodgings.locator('summary').click();
      assert.equal(await lodgings.getAttribute('open'), '');
      assert.ok(await lodgings.getByText('Posada de prueba',{exact:true}).isVisible());
      assert.ok(await lodgings.getByText('Alojamiento inactivo (inactivo)',{exact:true}).isVisible());
      assert.equal(await lodgings.getByText('Hotel otra empresa',{exact:true}).count(),0);
      await lodgings.locator('summary').click();
      const reception = page.locator('#usuariosBody tr').filter({has:page.getByText('Recepción de prueba',{exact:true})});
      assert.equal(await reception.locator('[data-label="Propiedades"]').innerText(),'Posada de prueba');
    } else {
      const admin = page.locator('#mobileUsersList [data-user-detail="qa"]');
      assert.match(await admin.locator('.users-mobile-properties').innerText(),/alojamientos/);
      await admin.click();
      assert.ok(await page.locator('#mobileUserProperties').getByText('Posada de prueba',{exact:true}).isVisible());
      assert.ok(await page.locator('#mobileUserProperties').getByText('Alojamiento inactivo (inactivo)',{exact:true}).isVisible());
      assert.equal(await page.locator('#mobileUserProperties').getByText('Hotel otra empresa',{exact:true}).count(),0);
      await page.locator('#mobileUserBack').click();
      const reception = page.locator('#mobileUsersList [data-user-detail="reader"]');
      assert.equal(await reception.locator('.users-mobile-properties').innerText(),'Posada de prueba');
    }
  }
  if(desktop){
    const menu = page.locator('.users-actions details summary').first();
    await menu.click();
    assert.equal(await menu.evaluate(el=>el.parentElement.open), true);
    await page.keyboard.press('Escape');
    assert.equal(await menu.evaluate(el=>el.parentElement.open), false);
    assert.equal(await menu.evaluate(el=>document.activeElement===el), true);
  }else{
    const row=page.locator('#mobileUsersList .mobile-user-row').first();
    await row.click();
    await page.locator('#mobileUserDetail[open]').waitFor();
    await page.locator('#mobileUserBack').click();
    await page.locator('#mobileUserDetail').waitFor({state:'hidden'});
  }
}
async function checkSharedDialog(page, title) {
  const dialog = page.locator('#dpAppDialog[open]');
  await dialog.waitFor();
  assert.equal(await dialog.locator('h2').textContent(), title);
  assert.equal(await page.locator('#dpAppDialogCancel:focus').count(), 1);
  const geometry = await dialog.evaluate(el => {
    const rect=el.getBoundingClientRect(), style=getComputedStyle(el);
    return {left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,w:innerWidth,h:innerHeight,
      position:style.position, radius:parseFloat(style.borderTopLeftRadius)};
  });
  assert.ok(geometry.left>=-1&&geometry.right<=geometry.w+1&&geometry.top>=-1&&geometry.bottom<=geometry.h+1,JSON.stringify(geometry));
  assert.equal(geometry.position,'fixed');
  assert.ok(geometry.radius>=16);
  if(geometry.w<600) assert.ok(Math.abs(geometry.h-geometry.bottom)<=2,JSON.stringify(geometry));
  else assert.ok(Math.abs((geometry.top+geometry.bottom)/2-geometry.h/2)<=2,JSON.stringify(geometry));
}
const createLodge='/propiedades.html?nuevo=1',readyLodge='#propertyEditor:not([hidden]) #prop_nombre',saveLodge='#propiedadForm button[type=submit]';
async function fillLodging(p,mode){
 await p.fill('#prop_nombre','Hostería Horizonte');
 await p.evaluate(mode=>{
 const set=(id,v)=>{let e=document.querySelector(id);e.value=v;e.dispatchEvent(new Event('change',{bubbles:true}))};
 set('#prop_tipo',document.querySelector('#prop_tipo option:not([value=""])').value);
 set('#prop_provincia','Río Negro');
 if(mode!=='city')set('#prop_ciudad','San Carlos de Bariloche');
 set('#prop_telefono',mode==='bad'?'abc':'2944123456');set('#prop_email','qa@example.invalid');
 if(mode==='inactive')document.querySelector('[name=activo]').checked=false;
 if(mode==='bad')set('#check_in','');
 },mode);
}

const roomPath='/unidades.html?propiedad=pa',newRoom=roomPath+'&agregar=1',roomReady='#unit_nombre',roomTable='#unidadesBody tr',roomSave='#unidadForm button[type=submit]';
async function fillUnit(p,name='Habitación 104'){
 await p.fill(roomReady,name);
 await p.evaluate(()=>{const el=document.querySelector('#unit_tipo');el.value='doble';el.dispatchEvent(new Event('change',{bubbles:true}))});
 await p.fill('#capacidad_ninos','1');
}
async function cleanUnit(p){await p.evaluate(()=>localStorage.removeItem('qa-db'))}
const roomTests=[
 ['room-retry',newRoom,roomReady,'admin',async p=>{
   await fillUnit(p);await p.evaluate(()=>window.failRoomRead=true);await p.click(roomSave);
   await p.locator('#unitWarning').waitFor();
   assert.equal(await p.isVisible(roomSave),false);
   assert.equal(await p.evaluate(()=>Object.values(qaRead()).filter(x=>x.nombre==='Habitación 104').length),1);
   await cleanUnit(p)
 }],
 ['room-limits',newRoom,roomReady,'admin',async p=>{
   await fillUnit(p);await p.click(roomSave);
   await p.locator('tr').filter({hasText:'104'}).locator('a').click();
   await p.waitForFunction(()=>document.querySelector('#unidad_id')?.value);
   await p.fill('#huespedes','2');await p.fill('#guestChildren','1');
   assert.equal(await p.locator('#unidad_id').evaluate(el=>el.selectedOptions[0].dataset.occupied),'false');
   await p.fill('#guestChildren','2');
   assert.equal(await p.locator('#unidad_id').evaluate(el=>el.selectedOptions[0].dataset.occupied),'true');
   await cleanUnit(p)
 }],
 ['room-draft',newRoom,roomReady,'admin',async p=>{
   await fillUnit(p);await p.locator('#topbar a[href*="propiedades"]').first().click();
   await p.click('#propertyDraftContinue');await p.waitForURL('**/propiedades.html*');
   await p.goto(new URL(newRoom,p.url()).href);await p.click('#propertyDraftContinue');
   assert.equal(await p.inputValue(roomReady),'Habitación 104');
   assert.equal(await p.inputValue('#unit_tipo'),'doble');
 }],
 ['room-new',newRoom,roomReady,'admin'],
 ['room-batch',newRoom,roomReady,'admin',async p=>{
   await fillUnit(p,'Habitación');await p.check('#batchRooms');await p.fill('#roomFrom','101');await p.fill('#roomTo','110');await p.click(roomSave);
   await p.locator('#unitList:visible').waitFor();assert.equal(await p.locator(roomTable).count(),13);
   await p.click('#btnNuevaUnidad');await fillUnit(p,'Otra');await p.check('#batchRooms');await p.fill('#roomFrom','110');await p.fill('#roomTo','112');await p.click(roomSave);
   await p.locator('#formFeedback .callout').waitFor();assert.match(await p.innerText('#formFeedback'),/existe/);
   assert.equal(await p.evaluate(()=>Object.values(qaRead()).some(v=>v.nombre==='Otra 111')),false);await cleanUnit(p);
 }],
 ['room-copy',roomPath,roomTable,'admin',async p=>{
   await p.click('.copyUnit[data-id=existing]');assert.equal(await p.inputValue('#unit_tipo'),'Habitación doble');
   await p.fill(roomReady,'Habitación 105');await p.click(roomSave);await p.locator('#unitList:visible').waitFor();
   await p.fill('#roomSearch','105');assert.equal(await p.locator(roomTable).count(),1);await cleanUnit(p)
 }],
 ['room-photo',newRoom,roomReady,'admin',async p=>{
   await fillUnit(p);
   await p.locator('#camasContainer').evaluate(el=>el.closest('details').open=true);
   await p.locator('#camasContainer [data-step="1"]').first().click();
   await p.locator('summary').filter({hasText:'Fotografías'}).click();
   await p.setInputFiles('#unitPhotos',[resolve(root,'img/costa-las-grutas.jpg'),resolve(root,'img/ilustracion-cabana.jpg')]);await p.locator('#roomPhotos img').nth(1).waitFor();
   await p.click('[data-cover="1"]');const cover=await p.locator('#roomPhotos img').first().getAttribute('src');
   await p.locator('summary').filter({hasText:'Administración'}).click();await p.fill('#unitNotes','interno QA');await p.click('#previewRoom');assert.doesNotMatch(await p.innerText('#roomPublic'),/interno QA/);
   await p.click('#roomPreview button');await p.click(roomSave);await p.locator('tr').filter({hasText:'104'}).locator('.btnEditUnit').click();
   assert.equal(await p.inputValue('#bed0'),'1');assert.equal(await p.inputValue('#capacidad_ninos'),'1');assert.equal(await p.locator('#roomPhotos img').first().getAttribute('src'),cover);
   await p.fill(roomReady,'Habitación 105');await p.click(roomSave);await p.locator('tr').filter({hasText:'105'}).waitFor();await cleanUnit(p)
 }],
 ['room-stay',roomPath,roomTable,'admin',async p=>{
   await p.evaluate(()=>{const db=qaRead();db['reservas/qa-stay'].huespedes=2;localStorage.setItem('qa-db',JSON.stringify(db))});
   await p.click('.btnEditUnit[data-id=existing]');await p.fill('#capacidad_max','1');await p.fill('#capacidad_adultos','1');await p.click(roomSave);
   await p.locator('#formFeedback .callout').waitFor();assert.match(await p.innerText('#formFeedback'),/reserva vigente/);await cleanUnit(p)
 }],
 ['room-race',roomPath,roomTable,'admin',async p=>{
   await p.click('.btnEditUnit[data-id=existing]');await p.evaluate(()=>{const db=qaRead();db['propiedades/pa/unidades/existing'].revision='other';localStorage.setItem('qa-db',JSON.stringify(db))});await p.click(roomSave);
   await p.locator('#formFeedback .callout').waitFor();assert.match(await p.innerText('#formFeedback'),/cambió/);await cleanUnit(p)
 }],
 ['room-back',newRoom,roomReady,'admin',async p=>{
   await fillUnit(p);await p.click('#unitBack');await p.click('#propertyDraftStay');assert.equal(await p.inputValue(roomReady),'Habitación 104');
   await p.click('#btnCancelarEdicionUnidad');await p.click('#propertyDraftContinue');await p.locator('#unitList:visible').waitFor();
   assert.equal(new URL(p.url()).searchParams.has('agregar'),false);
 }],
 ['room-book',roomPath,roomTable,'admin',async p=>{
   await p.click('#roomDates summary');await p.evaluate(()=>{for(const [k,v] of [['roomStart','2030-04-12'],['roomEnd','2030-04-15']])document.getElementById(k).value=v});await p.click('#checkDates');
   await p.locator('#dateResult').filter({hasText:'disponibles'}).waitFor();
   await p.click('a[href*="habitacion=disponible"]');await p.locator('#reservationWizardNext').waitFor();
   await p.waitForFunction(()=>document.querySelector('#unidad_id').value==='disponible');
   assert.equal(await p.inputValue('#fecha_inicio'),'2030-04-12');await p.locator('#roomChoice [aria-pressed=true]').waitFor();await p.click('#reservationWizardNext');await p.locator('#cliente').waitFor()
 }],
 ['room-readonly',roomPath,roomTable,'soporte']
];
const scenarios=[
 ...roomTests,
 ['inactivo-ficha',createLodge,readyLodge,'admin',async p=>{
   await fillLodging(p,'inactive');await p.click(saveLodge);
   await p.locator('#propertyList:not([hidden])').waitFor();
   assert.equal(await p.isChecked('#verInactivas'),true);
   assert.equal(await p.isVisible('#ownerFirstRoom'),false);
   await p.locator('#btnNuevaPropiedad:visible,#mobileNewProperty:visible').first().click();
   await fillLodging(p,'valid');await p.click(saveLodge);
   await p.locator('#dpAppDialog[open]').waitFor();
   assert.match(await p.innerText('#dpAppDialog'),/duplicado/i);
   await p.getByRole('button',{name:'Revisar',exact:true}).click();
   assert.equal(await p.inputValue('#prop_nombre'),'Hostería Horizonte');
   await p.evaluate(()=>localStorage.removeItem('qa-db'));
 }],
 ['ciudad-ficha',createLodge,readyLodge,'admin',async p=>{
   await fillLodging(p,'city');await p.click(saveLodge);
   assert.match(await p.innerText('#fieldIssue'),/localidad/);
   assert.ok(await p.locator('#prop_ciudad + .m3-select-field button').first().evaluate(el=>document.activeElement===el));
 }],
 ['alta-ficha',createLodge,readyLodge,'admin'],
 ['reintento-ficha',createLodge,readyLodge,'admin',async p=>{
   await fillLodging(p,'valid');
   await p.evaluate(()=>window.failList=true);
   await p.click(saveLodge);
   await p.locator('#listWarning').waitFor();
   assert.equal(await p.isVisible(saveLodge),false);
   assert.equal(await p.evaluate(()=>Object.values(qaRead()).filter(x=>x.nombre==='Hostería Horizonte').length),1);
   await p.evaluate(()=>localStorage.removeItem('qa-db'));
 }],
 ['validar-ficha',createLodge,readyLodge,'admin',async p=>{
   await fillLodging(p,'bad');await p.click(saveLodge);
   assert.match(await p.innerText('#fieldIssue'),/teléfono/);
   await p.fill('#prop_telefono','2944123456');await p.click(saveLodge);
   assert.match(await p.innerText('#fieldIssue'),/horario/);
   await p.evaluate(()=>{document.querySelector('#check_in').value='14:00';document.querySelector('#horario_recepcion_hasta').value='08:00'});
   await p.click(saveLodge);assert.match(await p.innerText('#fieldIssue'),/cierre/);
 }],
 ['galeria-ficha',createLodge,readyLodge,'admin',async p=>{
   await fillLodging(p,'valid');
   await p.fill('#propWhats','+5492944123456');
   await p.click('#openPin');
   await p.fill('[name=latitud]','-41.13');await p.fill('[name=longitud]','-71.31');
   await p.locator('summary').filter({hasText:'Fotografías'}).click();
   await p.setInputFiles('#photoFiles',[resolve(root,'img/costa-las-grutas.jpg'),resolve(root,'img/ilustracion-cabana.jpg')]);
   await p.locator('#propertyGallery img').nth(1).waitFor();
   await p.getByRole('button',{name:/Usar de portada/}).click();
   const cover=await p.locator('#propertyGallery img').first().getAttribute('src');
   await p.locator('summary').filter({hasText:'Administración'}).click();
   await p.fill('#observaciones_internas','privado-qa');
   await p.click('#showPreview');
   assert.doesNotMatch(await p.innerText('#guestContent'),/privado-qa|2944123456/);
   await p.click('#guestPreview button');await p.click(saveLodge);
   await p.locator('#ownerFirstRoomAction').waitFor();
   const id=await p.evaluate(()=>Object.keys(qaRead()).find(k=>qaRead()[k].nombre==='Hostería Horizonte').split('/')[1]);
   await p.goto(new URL('/propiedades.html?editar='+id,p.url()).href);
   await p.locator(readyLodge).waitFor();
   assert.equal(await p.locator('#propertyGallery img').first().getAttribute('src'),cover);
   assert.equal(await p.inputValue('[name=longitud]'),'-71.31');
   await p.fill('#prop_nombre','Horizonte actualizado');await p.click(saveLodge);
   await p.locator('#propertyList:not([hidden])').waitFor();
   assert.equal(await p.evaluate(id=>qaRead()['propiedades/'+id].nombre,id),'Horizonte actualizado');
   await p.evaluate(()=>localStorage.removeItem('qa-db'));
 }],
 ['conflicto-ficha',createLodge,readyLodge,'admin',async p=>{
   await fillLodging(p,'valid');await p.click(saveLodge);
   await p.locator('#ownerFirstRoomAction').waitFor();
   const id=await p.evaluate(()=>Object.keys(qaRead()).find(k=>qaRead()[k].nombre==='Hostería Horizonte').split('/')[1]);
   await p.goto(new URL('/propiedades.html?editar='+id,p.url()).href);
   await p.locator(readyLodge).waitFor();
   await p.evaluate(id=>{const db=qaRead();db['propiedades/'+id].revision='otra';localStorage.setItem('qa-db',JSON.stringify(db))},id);
   await p.fill('#prop_nombre','Nombre obsoleto');await p.click(saveLodge);
   await p.locator('#formFeedback .callout').waitFor();assert.match(await p.innerText('#formFeedback'),/Otra persona/);
   await p.evaluate(()=>localStorage.removeItem('qa-db'));
 }],
 ['directorio','/','#destination','superadmin'],
 ['resultados','/','#destination','superadmin',async page=>{
   await page.selectOption('#lodging-kind','');await page.fill('#destination','Posada del Valle');await page.click('form.search button[type=submit]');
   await page.locator('#lodging-results li').first().waitFor();
 }],
 ['ficha','/','#destination','superadmin',async page=>{
   await page.selectOption('#lodging-kind','');await page.fill('#destination','Posada del Valle');await page.click('form.search button[type=submit]');
   await page.locator('#lodging-results li button').first().click();await page.locator('#lodging-detail[open]').waitFor();
 }],
 ['ingreso','/login.html','#login_email','admin'],
 ['sesion-modal','/dashboard.html#inicio','#ownerArrivals','admin',async page=>{
   await page.evaluate(async()=>{
     const {installSessionPolicy,IDLE_MS,WARNING_MS}=await import('/js/session-policy.js');
     const started=Date.now()-IDLE_MS+WARNING_MS-500;
     sessionStorage.setItem('dp.session.v1',JSON.stringify({uid:'qa-session',started,activity:started}));
     installSessionPolicy({user:{uid:'qa-session',metadata:{lastSignInTime:new Date(started).toISOString()}},profile:{},logout:async()=>{},readProfile:async()=>null});
   });
   await page.locator('dialog[open] #dpSessionTitle').waitFor();
 }],
 ['sesion-aviso','/dashboard.html#inicio','#ownerArrivals','admin',async page=>{
   await page.evaluate(async()=>{
     const {installSessionPolicy,IDLE_MS,WARNING_MS}=await import('/js/session-policy.js');
     const started=Date.now()-IDLE_MS+WARNING_MS-500;
     sessionStorage.setItem('dp.session.v1',JSON.stringify({uid:'qa-session',started,activity:started}));
     installSessionPolicy({user:{uid:'qa-session',metadata:{lastSignInTime:new Date(started).toISOString()}},profile:{},logout:async()=>{},readProfile:async()=>null});
   });
   await page.locator('dialog[open] #dpSessionTitle').waitFor();
   await page.getByRole('button',{name:'Seguir conectado'}).click();
   await page.locator('#dpSessionTitle').waitFor({state:'detached'});
 }],
 ['cliente-alta','/nuevo_usuario.html?cliente=1','#newCompanyId','superadmin',async page=>{
   await page.locator('#usuarioForm button[type=submit]:not([disabled])').waitFor();
   assert.equal(await page.locator('#rol').inputValue(),'admin');
   assert.ok(await page.getByRole('heading',{name:'Nueva empresa',exact:true}).isVisible());
   assert.ok(await page.getByRole('heading',{name:'Datos de la empresa'}).isVisible());
   assert.ok(await page.getByRole('heading',{name:'Administrador principal'}).isVisible());
   assert.equal(await page.locator('#empresaField').isVisible(),false);
   assert.ok(await page.getByRole('button',{name:'Crear empresa y administrador'}).isVisible());
   await page.fill('#newCompanyId','Hotel QA Exclusivo');
   await page.fill('#nombre','Cliente de prueba');
   await page.fill('#email','cliente-qa@example.invalid');
 }],
 ['empresas','/usuarios.html','#companyManagement','superadmin',async page=>{
   await page.locator('#companyManagement summary').click();
   await page.locator('#companyList').waitFor();
 }],
 ['activacion','/login.html?mode=register','#register_email','admin'],
 ['recuperar','/login.html?mode=reset','#reset_email','admin'],
 ['menu-propietario','/dashboard.html#inicio','#ownerArrivals','admin',page=>mobileDashboardNavigation(page,true)],
 ['inicio-calendario-navegacion','/dashboard.html#inicio','#dashboardProperties .property-summary-card','superadmin',homeCalendarNavigation],
 ['menu-superadmin','/dashboard.html#inicio','#dashboardProperties .property-summary-card','superadmin',page=>mobileDashboardNavigation(page,false)],
 ['inicio','/dashboard.html#inicio','#ownerArrivals','admin',async page=>{
   assert.equal(await page.locator('#topbar .company-context-label').innerText(),'Posada QA Empresa');
   assert.match(await page.locator('#sidebar .sidebar-user').textContent(),/Posada QA Empresa/);
   assert.doesNotMatch(await page.locator('#sidebar .sidebar-user').textContent(),/empresa-qa/);
 }],
 ['primer-alojamiento-directo','/dashboard.html#inicio','#ownerArrivals','admin',async page=>{
   const original=await page.evaluate(()=>localStorage.getItem('qa-db'));
   try{
     await page.evaluate(()=>{
       const state=qaRead();
       for(const path of Object.keys(state)) if(/^(propiedades|reservas|reserva_ocupacion)\//.test(path)) delete state[path];
       localStorage.setItem('qa-db',JSON.stringify(state));
     });
     await page.reload();
     const action=page.locator('#dashboardEmptyAction');
     await action.waitFor();
     assert.equal(await action.getAttribute('href'),'propiedades.html?nuevo=1');
     await action.click();
     await page.locator('#propertyEditor:not([hidden])').waitFor();
     assert.equal(await page.locator('[name="nombre"]').inputValue(),'');
     assert.equal(await page.locator('#propertyList').isVisible(),false);
     assert.equal(await page.locator('#topbar .company-context-label').innerText(),'Posada QA Empresa');
     await page.screenshot({path:resolve(output,'direct-alta-'+page.viewportSize().width+'x'+page.viewportSize().height+'.png'),animations:'disabled'});
     await page.locator('#btnCancelarEdicionPropiedad').click();
     await page.locator('#propertyList:not([hidden])').waitFor();
   }finally{
     await page.evaluate(original=>{if(original===null)localStorage.removeItem('qa-db');else localStorage.setItem('qa-db',original);},original);
   }
 }],
 ['inicio-detalle','/dashboard.html#inicio','#ownerArrivals','admin',async page=>{
   await page.locator('[data-jump="ownerAttention"]').click();
   await page.locator('#ownerPayments[open] .oh-stay').first().click();
   await page.locator('#plannerReservationDetail [role=dialog]').waitFor();
   await page.keyboard.press('Escape');
   await page.locator('#plannerReservationDetail').waitFor({state:'hidden'});
   assert.equal(await page.locator('#ownerPayments .oh-stay:focus').count(),1);
   await page.locator('#ownerPropertyField .m3-select-trigger').click();
   await page.getByRole('option',{name:'Posada de prueba',exact:true}).click();
   assert.equal(await page.locator('#ownerNewReservation').getAttribute('href'),'nueva_reserva.html?propiedad=pa');
   await page.locator('#ownerRefresh').click();
   await page.locator('#ownerRefresh:not([disabled])').waitFor();
   if (await page.locator('#ownerByProperty:not([open])').count()) await page.locator('#ownerByProperty summary').click();
   await page.locator('#dashboardProperties a[data-calendar=pa]').click();
   await page.locator('#dashboardCalendarContent').waitFor();
   assert.equal(new URL(page.url()).hash,'#calendario');
   await page.goBack();
   await page.locator('#ownerOperations').waitFor();
   assert.equal(await page.locator('#ownerProperty').inputValue(),'pa');
 }],
 ['reservas-volver','/dashboard.html#reservas','#bookingQuery','admin',async page=>{
   await page.fill('#bookingQuery','Historial');
   await page.locator('#bookingRows button').first().click();
   await page.locator('#plannerReservationDetail a').click();
   await page.locator('#cliente').waitFor();
   await page.locator('#topbar a[href*="dashboard"]').first().click();
   await page.locator('#bookingRows button').filter({hasText:'Historial'}).waitFor();
   assert.equal(await page.inputValue('#bookingQuery'),'Historial');
 }],
 ['reservas-salida','/nueva_reserva.html?id=qa-stay','#cliente','superadmin',async page=>{
   await page.fill('#cliente','Cambios de prueba');
   const back=page.locator('#topbar a[href*="dashboard"]').first();
   await back.click();
   await page.getByRole('button',{name:'Seguir editando'}).click();
   assert.equal(await page.inputValue('#cliente'),'Cambios de prueba');
   await back.click();
   await page.getByRole('button',{name:'Descartar cambios'}).click();
   await page.waitForURL('**/dashboard.html*');
   await page.locator('#topbar h2').waitFor();
 }],
 ['reservas-atras','/dashboard.html#inicio','#dashboardOverview','superadmin',async page=>{
   await page.locator('#sidebar a[href$="#reservas"]:visible,.m3-bottom-nav a[href$="#reservas"]:visible').first().click();
   await page.locator('#bookingRows button').first().click();
   await page.locator('#plannerReservationDetail').waitFor();
   await page.goBack();
   await page.locator('#plannerReservationDetail').waitFor({state:'hidden'});
   assert.equal(await page.locator('main').evaluate(el=>!!el.closest('[inert]')),false);
 }],
 ['agenda','/dashboard.html#reservas','#bookingList','admin'],
 ['calendario-global','/dashboard.html#calendario','.planning-global-day-link','superadmin'],
 ['filtros-calendario','/dashboard.html#calendario','.planning-global-day-link','superadmin',async page=>{
   if(await page.locator('#mobilePlannerOpen').isVisible())await page.locator('#mobilePlannerOpen').click();
   else await page.locator('#plannerFiltersToggle').click();
 }],
 ['detalle-reserva','/dashboard.html#calendario','.planning-global-day-link','superadmin',async page=>{
   if(!(await page.locator('[data-reservation-detail="qa-stay"]:visible').count()))await page.locator('[aria-current="date"][data-planner-day]').first().click();
   await page.locator('[data-reservation-detail="qa-stay"]:visible').first().click();
   await page.locator('#plannerReservationDetail [role=dialog]').waitFor();
 }],
 ['actividad','/dashboard.html#actividad','#superadminSummarySection:not([hidden])','superadmin'],
 ['usuarios','/usuarios.html','#userSummary:not([hidden])','admin',compactUserLayout],
 ['usuarios-superadmin','/usuarios.html','#userSummary:not([hidden])','superadmin',compactUserLayout],
 ['usuarios-confirmacion','/usuarios.html','#userSummary:not([hidden])','superadmin',async page=>{
   const open=async()=>{
     if(page.viewportSize().width>=1200){
       const menu=page.locator('.users-actions details:has(.btnDeleteUser)').first();
       await menu.locator('summary').click();
       await menu.locator('.btnDeleteUser').click();
     }else{
       if(!await page.locator('#mobileUserDetail[open]').count()) await page.locator('#mobileUsersList [data-user-detail="pending"]').click();
       await page.locator('#mobileUserActions .btnDeleteUser').click();
     }
   };
   await open(); await checkSharedDialog(page,'Desactivar usuario');
   await page.keyboard.press('Escape');
   await page.locator('#dpAppDialog').waitFor({state:'detached'});
   if(page.viewportSize().width<1200) assert.equal(await page.locator('#mobileUserDetail[open]').count(),1);
   else if(await page.locator('.users-actions details[open]').count()) await page.keyboard.press('Escape');
   await open(); await checkSharedDialog(page,'Desactivar usuario');
 }],
 ['asignar-empresa','/usuarios.html','#userSummary:not([hidden])','superadmin',async page=>{
   const original = await page.evaluate(() => localStorage.getItem('qa-db'));
   try {
     await page.evaluate(() => {
       const data = globalThis.qaRead();
       data['usuarios/qa'] = {...data['usuarios/qa'],rol:'superadmin'};
       const pending = {uid:'assign-pending',nombre:'Administrador pendiente',email:'assign@example.invalid',
         email_normalizado:'assign@example.invalid',rol:'admin',empresa_id:'',propiedad_id:'',propiedad_ids:[],
         activo:false,eliminado:false,estado_registro:'activo'};
       data['usuarios/assign-pending']=pending;
       data['usuarios_auth/assign-pending']={...pending,usuario_id:'assign-pending'};
       data['email_index/assign@example.invalid']={...pending,usuario_id:'assign-pending'};
       localStorage.setItem('qa-db',JSON.stringify(data));
     });
     await page.reload();
     const mobile = page.viewportSize().width < 1200;
     const trigger = page.locator((mobile?'#mobileUsersList':'#usuariosBody')+' .btnAssignCompany[data-id="assign-pending"]');
     const dialog = page.locator('#assignCompanyDialog');
     await trigger.click();
     await dialog.locator('#assignCompanyName').waitFor();
     assert.equal(await dialog.locator('#assignCompanySubmit').isDisabled(),true);
     const bounds=await dialog.boundingBox();
     const size=page.viewportSize();
     assert.ok(bounds.x>=0 && bounds.y>=0 && bounds.x+bounds.width<=size.width+1 && bounds.y+bounds.height<=size.height+1);
     assert.equal(await dialog.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
     await dialog.locator('#assignCompanyCancel').click();
     assert.equal(await page.evaluate(()=>globalThis.qaRead()['usuarios/assign-pending'].activo),false);
     if(mobile){
       await page.locator('#mobileUsersList [data-user-detail="assign-pending"]').click();
       await page.locator('#mobileUserActions .btnAssignCompany').click();
     } else await trigger.click();
     await dialog.locator('#assignCompanyName').fill('Empresa independiente QA');
     await dialog.locator('#assignCompanySubmit').click();
     await dialog.waitFor({state:'hidden'});
     const state=await page.evaluate(()=>globalThis.qaRead());
     for(const path of ['usuarios/assign-pending','usuarios_auth/assign-pending','email_index/assign@example.invalid']){
       assert.match(state[path].empresa_id,/^empresa-/);
       assert.equal(state[path].empresa_id,state['usuarios/assign-pending'].empresa_id);
       assert.equal(state[path].activo,true);
     }
   } finally {
     await page.evaluate(original=>{if(original===null)localStorage.removeItem('qa-db');else localStorage.setItem('qa-db',original);},original);
   }
 }],
 ['alojamiento-confirmacion','/propiedades.html','#propertyListCount','admin',async page=>{
   await page.locator('[data-property-options="pa"]:visible').click();
   await page.locator('#propertyOptionsSheet .btnPropertyState').click();
   await checkSharedDialog(page,'Desactivar alojamiento');
 }],
 ['habitacion-confirmacion','/unidades.html?propiedad=pa','#unidadesBody tr','admin',async page=>{
   await page.locator('.btnDeleteUnit:visible').first().click();
   await checkSharedDialog(page,'Desactivar habitación');
 }],
 ['opciones-cuenta','/usuarios.html','#userListStatus','admin',async page=>{
   const account=page.locator('.m3-account-button');
   if(await account.isVisible()){await account.click();await page.locator('#m3-options-drawer:not([hidden])').waitFor();assert.match(await page.locator('#m3-options-drawer').textContent(),/Posada QA Empresa/);}
 }],
 ['usuario-alta','/nuevo_usuario.html','#usuarioForm #nombre','admin'],
 ['clave-propia','/nuevo_usuario.html?id=qa','#ownPassword','admin',async p=>{
   await p.click('#ownPassword summary');
   await p.fill('#currentPassword','incorrecta');
   await p.fill('#nextPassword','nueva-qa');
   await p.fill('#repeatPassword','distinta');
   await p.click('#passwordForm button');
   assert.match(await p.innerText('#passwordFeedback'),/no coinciden/);
   await p.fill('#repeatPassword','nueva-qa');
   await p.click('#passwordForm button');
   assert.match(await p.innerText('#passwordFeedback'),/incorrecta/);
   assert.equal(await p.evaluate(()=>!!window.qaUpdated),false);
   await p.fill('#currentPassword','actual-qa');
   await p.click('#passwordForm button');
   assert.equal(await p.evaluate(()=>window.qaUpdated),true);
   assert.equal(await p.inputValue('#nextPassword'),'');
 }],
 ['clave-ajena','/nuevo_usuario.html?id=reader','#sendUserPasswordReset','admin',async p=>{
   assert.equal(await p.isVisible('#ownPassword'),false);
 }],
 ['servicios-unicos','/propiedades.html?editar=pa','#propertyEditor:not([hidden]) #prop_nombre','admin',async p=>{
   await p.evaluate(()=>{
     const db=window.qaRead();
     db['propiedades/pa'].comodidades_generales=['desayuno','pet friendly','recepción 24h','wifi'];
     localStorage.setItem('qa-db',JSON.stringify(db));
   });
   await p.goto(new URL('/propiedades.html?editar=pa',p.url()).href);
   await p.locator('#propertyEditor:not([hidden]) #prop_nombre').waitFor();
   for(const id of ['recepcion24h','incluyeDesayuno','admiteMascotas']) assert.ok(await p.isChecked('#'+id));
   assert.doesNotMatch(await p.textContent('#comodidadesGenerales'),/desayuno|pet friendly|recepción 24h/i);
   assert.ok(await p.isChecked('#comodidadesGenerales input[value="wifi"]'));
   await p.evaluate(()=>localStorage.removeItem('qa-db'));
 }],
 ['usuario-editar','/nuevo_usuario.html?id=pending','#userActivation','superadmin',async page=>{
   assert.ok(await page.locator('#rol').isDisabled());
   assert.ok(await page.locator('#empresaChoice').isDisabled());
   assert.equal(await page.locator('#empresaChoice option').count(),2);
 }],
 ['cliente-alta-restringida','/nuevo_usuario.html?cliente=1','#newCompanyId:visible','superadmin',async page=>{
   assert.equal(await page.locator('#rol').inputValue(),'admin');
   assert.ok(await page.locator('#rol').isDisabled());
   assert.ok(await page.locator('#empresaChoice').isDisabled());
   assert.equal(await page.locator('#empresaField').isVisible(),false);
   assert.equal(await page.locator('#empresaChoice option').count(),1);
   const email='empresa-nueva-qa@example.invalid';
   await page.fill('#newCompanyId','Hotel QA Independiente');
   await page.fill('#newCompanyPhone','123456789');
   await page.fill('#nombre','Administrador QA');
   await page.fill('#email',email);
   await page.getByRole('button',{name:'Crear empresa y administrador'}).click();
   await page.waitForURL(/nuevo_usuario\.html\?id=.*&ok=1/);
   await page.locator('#userActivation').waitFor();
   const records=await page.evaluate(()=>globalThis.qaRead());
   const company=Object.entries(records).find(([key,value])=>key.startsWith('empresas/')&&value.nombre==='Hotel QA Independiente');
   assert.ok(company);
   assert.equal(company[1].telefono,'123456789');
   const identity=records['usuarios/'+company[1].admin_inicial_id];
   assert.equal(identity.rol,'admin');
   assert.equal(identity.email,email);
   assert.equal(identity.empresa_id,company[0].split('/')[1]);
   assert.equal(identity.estado_registro,'pendiente_auth');
   assert.equal(records['email_index/'+email].usuario_id,company[1].admin_inicial_id);
 }],

 ['super-estados-alojamiento','/propiedades.html','[data-property-options="pa"]','superadmin',async page=>{
   const before=await page.evaluate(()=>localStorage.getItem('qa-db'));
   const open=async(id,state,title)=>{
     await page.locator('[data-property-options="'+id+'"]').click();
     await page.locator('#propertyOptionsSheet .btnPropertyAdministrative[data-next="'+state+'"]').click();
     await checkSharedDialog(page,title);
   };
   const state= id=>page.evaluate(id=>globalThis.qaRead()['propiedades/'+id],id);
   try {
     await open('pa','suspendido','Suspender alojamiento');
     await page.locator('#dpAppDialogCancel').click();
     assert.equal((await state('pa')).estado_administrativo,undefined);
     await open('pa','suspendido','Suspender alojamiento');
     await page.locator('#dpAppDialogConfirm').click();
     await page.locator('[data-property-options="pa"]').locator('../..').getByText('Suspendido',{exact:true}).waitFor();
     assert.equal((await state('pa')).activo,true);
     await open('pa','normal','Levantar suspensión');
     await page.locator('#dpAppDialogConfirm').click();
     await page.locator('[data-property-options="pa"]').locator('../..').getByText('Activa',{exact:true}).waitFor();
     await open('pinactive','suspendido','Suspender alojamiento');
     await page.locator('#dpAppDialogConfirm').click();
     await page.locator('[data-property-options="pinactive"]').locator('../..').getByText('Suspendido',{exact:true}).waitFor();
     await open('pinactive','normal','Levantar suspensión');
     await page.locator('#dpAppDialogConfirm').click();
     await page.locator('[data-property-options="pinactive"]').locator('../..').getByText('Inactiva',{exact:true}).waitFor();
     assert.equal((await state('pinactive')).activo,false);
     await open('pinactive','archivado','Archivar alojamiento');
     await page.locator('#dpAppDialogConfirm').click();
     await page.locator('[data-property-options="pinactive"]').locator('../..').getByText('Archivado',{exact:true}).waitFor();
     await open('pinactive','retirado','Retirar definitivamente');
     await page.locator('#dpAppDialogConfirm').click();
     await page.locator('[data-property-options="pinactive"]').locator('../..').getByText('Retirado definitivamente',{exact:true}).waitFor();
     await page.locator('[data-property-options="pinactive"]').click();
     assert.equal(await page.locator('#propertyOptionsSheet .btnPropertyAdministrative').count(),0);
     await page.locator('#propertyOptionsClose').click();
   }finally{await page.evaluate(before=>before===null?localStorage.removeItem('qa-db'):localStorage.setItem('qa-db',before),before);}
 }],
 ['super-alojamientos','/propiedades.html','[data-property-options="pa"]','superadmin'],
 ['super-opciones','/propiedades.html','[data-property-options="pa"]','superadmin',async page=>{
   const trigger=page.locator('[data-property-options="pa"]');
   const sheet=page.locator('#propertyOptionsSheet[open]');
   assert.equal(await page.locator('.btnEditProperty[data-id="pa"]').count(),0);
   assert.equal(await page.locator('#mobileNewProperty:visible,#btnNuevaPropiedad:visible').count(),0);
   await page.locator('#verInactivas').check();
   await page.locator('#filtroPropiedad').fill('inactivo');
   await page.locator('[data-property-options="pinactive"]').waitFor();
   await page.locator('#filtroPropiedad').fill('');
   // Mantener el disparador fuera de la barra inferior fija al medir la fila.
   await trigger.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
   const before=await trigger.boundingBox();
   await trigger.click();
   await sheet.waitFor();
   assert.equal(await sheet.locator('.btnPropertyState').count(),0);
   const after=await trigger.boundingBox();
   if(Object.keys(before).some(key=>Math.abs(before[key]-after[key])>1))throw Error('Se movieron las acciones '+JSON.stringify({before,after}));
   await page.keyboard.press('Escape');
   await sheet.waitFor({state:'hidden'});
   if(!await trigger.evaluate(el=>el===document.activeElement))throw Error('No se recuperó el foco');
   await trigger.click();
   await sheet.waitFor();
 }],
 ['alojamientos','/propiedades.html','#propertyListCount','admin'],
 ['opciones-alojamiento','/propiedades.html','#propertyListCount','admin',async page=>{
   await page.evaluate(()=>document.fonts.ready);
   const buttons=page.locator('[data-property-options]:visible');
   const layout=()=>page.locator('#propiedadesBody tr:visible,#propiedadesBody .table-actions>*:visible,#mobilePropertyList li:visible,#mobilePropertyList button:visible').evaluateAll(nodes=>nodes.map(el=>[el.offsetLeft,el.offsetTop,el.offsetHeight,el.offsetWidth]));
   for(const i of [0,await buttons.count()-1,1]){
    const btn=buttons.nth(i);await btn.scrollIntoViewIfNeeded();
    const before=await layout();
    if(await btn.evaluate(e=>e.closest('tr')!=null)){
     assert.ok(await btn.evaluate(e=>[...e.parentElement.children].every(child=>Math.abs(child.offsetTop-e.offsetTop)<4)),'Acciones desalineadas');
    }
    await btn.click();
    await page.locator('#propertyOptionsSheet[open] .btnPropertyState').waitFor();
    assert.deepEqual(await layout(),before,'El menú cambió la posición de una fila o acción');
    if(i===1)break;
    await page.keyboard.press('Escape');
    await page.locator('#propertyOptionsSheet[open]').waitFor({state:'detached'});
    assert.deepEqual(await layout(),before);
    assert.ok(await btn.evaluate(e=>document.activeElement===e));
   }
 }],
 ['alojamiento-editar','/propiedades.html?editar=pa','#propertyEditor:not([hidden]) #prop_nombre','admin'],
 ['ubicacion-alojamiento','/propiedades.html','#propertyListCount','admin',async page=>{
   await page.locator('#mobileNewProperty:visible, #btnNuevaPropiedad:visible').click();
   await page.locator('#propertyEditor:not([hidden])').waitFor();
   const province=page.locator('#prop_provincia + .m3-select-field .m3-select-trigger');
   await province.click();
   await page.getByRole('option',{name:'Río Negro',exact:true}).click();
   await page.locator('#prop_ciudad + .m3-select-field .m3-select-trigger').click();
   const search=page.locator('#m3-options-prop_ciudad .m3-select-search');
   await search.fill('bariloche');
   await page.getByRole('option',{name:'San Carlos de Bariloche',exact:true}).click();
   assert.equal(await page.locator('#prop_ciudad').inputValue(),'San Carlos de Bariloche');
   await page.locator('#prop_cp').fill('8400');
   await province.click();
   await page.getByRole('option',{name:'Buenos Aires',exact:true}).click();
   assert.equal(await page.locator('#prop_ciudad').inputValue(),'');
   assert.equal(await page.locator('#prop_cp').inputValue(),'');
   await page.locator('#prop_ciudad + .m3-select-field .m3-select-trigger').click();
   await search.fill('mar del plata');
   await page.getByRole('option',{name:'Mar del Plata',exact:true}).waitFor();
 }],
 ['habitaciones','/unidades.html?propiedad=pa','#unidadesBody tr','admin'],
 ['habitacion-editar','/unidades.html?propiedad=pa','#unidadesBody .btnEditUnit','admin', async page=>{
   await page.locator('#unidadesBody .btnEditUnit').first().click();await page.locator('#unitEditor:not([hidden])').waitFor();
 }],
 ['reserva-alta','/nueva_reserva.html?propiedad=pa','#reservaForm [data-reservation-step="0"]','admin'],
 ['picker-fechas','/nueva_reserva.html?propiedad=pa','#reservaForm [data-reservation-step="0"]','admin',async page=>{
   await page.locator('.m3-datetime-trigger:visible').first().click();
   await page.locator('.m3-calendar-grid').waitFor();
 }],
 ['reserva-editar','/nueva_reserva.html?id=qa-stay','#reservaForm #cliente','admin'],
 ['fotos-editor','/fotos_directorio.html','#editorial-photo-form:not([hidden])','superadmin'],
 ['recepcion','/dashboard.html#calendario','#planningBoard','recepcion'],
 ['soporte','/dashboard.html#inicio','#dashboardOverviewDetails','soporte']
];
const stayPath='/nueva_reserva.html?propiedad=pa&habitacion=disponible&fecha_inicio=2030-04-12&fecha_fin=2030-04-15';
const stayReady='#roomChoice [aria-pressed=true]';
const submitStay=async p=>{
 await p.click('#reservaForm button[type=submit]');
 await p.waitForURL(/ok=1/);
 await p.waitForSelector('.bookingLog',{state:'attached'});
};
async function completeContact(p){
 await p.click('#reservationWizardNext');
 await p.fill('#cliente','Cliente Prueba');
 await p.fill('#telefono','+54 911 5555 5555');
 await p.fill('#correo','test@example.invalid');
 await p.click('#reservationWizardNext');
 await p.fill('#tarifa','135.50');
 assert.equal(await p.inputValue('#total'),'406.50');
 await p.fill('#pagado','100');
 assert.match(await p.innerText('#ownerBookingReview'),/306,50/);
}
scenarios.push(
 ['reservas-ux-listado','/dashboard.html#reservas','#bookingRows button','admin',async p=>{
   const first=p.locator('#bookingRows button').first();
   const ids=()=>p.locator('#bookingRows button').evaluateAll(els=>els.map(el=>el.dataset.reservationDetail));
   assert.ok(await first.locator('.booking-person .stayParty').isVisible());
   assert.ok(await first.locator('.booking-room .booking-property').isVisible());
   if(p.viewportSize().width<1150){
     assert.ok(await p.locator('#bookingSortWrap').isVisible());
     await p.selectOption('#bookingSort','0:1',{force:true});
   }else{
     await p.click('#bookingHeader [data-order="0"]');
   }
   const asc=await ids();assert.ok(asc.length>1);
   if(p.viewportSize().width<1150) await p.selectOption('#bookingSort','0:-1',{force:true});
   else await p.click('#bookingHeader [data-order="0"]');
   assert.deepEqual(await ids(),[...asc].reverse());
   assert.equal(await p.inputValue('#bookingSort'),'0:-1');
   await p.fill('#bookingQuery','zz-no-existe-qa-xyz');
   await p.locator('#bookingEmpty').waitFor();
   assert.equal(await p.locator('#bookingRows button').count(),0);
   await p.click('#bookingClear');
   await p.locator('#bookingRows button').first().waitFor();
   await p.click('#bookingRows [data-reservation-detail="qa-stay"]');
   await p.locator('#plannerReservationDetail [role=dialog]').waitFor();
   assert.ok(await p.locator('#plannerReservationDetail .detail-balance').isVisible());
   await p.keyboard.press('Escape');
   await p.locator('#plannerReservationDetail').waitFor({state:'hidden'});
 }],
 ['reservas-ux-edicion','/nueva_reserva.html?id=qa-stay','#ownerBookingReview','admin',async p=>{
   await p.waitForFunction(()=>document.querySelector('#cliente')?.value.includes('Ana'));
   const summary=p.locator('#editReviewContent');
   assert.match(await p.locator('#reviewGuest').textContent(),/Ana/);
   if(p.viewportSize().width<1040){
     assert.equal(await summary.isVisible(),false);
     assert.match(await p.innerText('#editReviewCompact'),/2 noches/);
     await p.click('#editReviewToggle');
     assert.ok(await summary.isVisible());
     await p.click('#editReviewToggle');
     assert.equal(await summary.isVisible(),false);
   }else assert.ok(await summary.isVisible());
   const toggle=p.locator('[aria-controls="bookingEditSection1"]');
   await toggle.click();assert.equal(await toggle.getAttribute('aria-expanded'),'false');
   assert.equal(await p.locator('#cliente').isVisible(),false);
   await toggle.click();assert.ok(await p.locator('#cliente').isVisible());
   const before=await p.evaluate(()=>JSON.stringify(qaRead()));
   await p.fill('#cliente','Huésped actualizado QA');
   assert.match(await p.locator('#reviewGuest').textContent(),/Huésped actualizado QA/);
   assert.equal(await p.evaluate(()=>JSON.stringify(qaRead())),before);
 }],
 ['stay-periods','/dashboard.html#reservas','#bookingRows button','admin',async p=>{
   await p.evaluate(()=>{
     const db=qaRead(),sample=db['reservas/qa-stay'];
     db['reservas/qa-out']={...sample,cliente:'Salida QA',fecha_inicio:'2001-01-01',fecha_fin:sample.fecha_inicio};
     localStorage.setItem('qa-db',JSON.stringify(db));
   });
   await p.reload();await p.click('[data-period=departure]');
   await p.waitForSelector('[data-reservation-detail=qa-out]');
   await p.click('[data-period=arrival]');
   assert.equal(await p.locator('#bookingRows [data-reservation-detail=qa-out]').count(),0);
   await p.click('[data-period=pending]');assert.match(await p.innerText('#bookingRows'),/Martín/);
   await p.click('#bookingClear');await p.fill('#bookingQuery','qa-stay');
   await p.waitForSelector('#bookingRows [data-reservation-detail=qa-stay]');
   assert.equal(await p.locator('#bookingRows button').count(),1);
   await p.fill('#bookingQuery','lopez');assert.match(await p.innerText('#bookingRows'),/López/);
 }],
 ['stay-contact',stayPath,stayReady,'admin',async p=>{
  await p.click('#reservationWizardNext');await p.fill('#cliente','Ana');
  await p.click('.guestMatches button');assert.match(await p.inputValue('#cliente'),/López/);
 }],
 ['stay-ux-guest',stayPath,stayReady,'admin',async p=>{
   const before=await p.evaluate(()=>JSON.stringify(qaRead()));
   await p.click('#reservationWizardNext');
   assert.equal(await p.locator('[data-step-indicator="1"]').getAttribute('aria-current'),'step');
   assert.match(await p.innerText('#ownerBookingReview'),/Posada de prueba/);
   assert.match(await p.innerText('#reviewNights'),/3 noches/);
   assert.equal(await p.locator('#reviewPayment').isVisible(),false);
   await p.fill('#cliente','Cliente Prueba');
   await p.fill('#telefono','+54 911 5555 5555');
   await p.fill('#correo','test@example.invalid');
   await p.fill('#documento','12345678');
   await p.fill('#origen','Buenos Aires');
   await p.click('#reservationWizardBack');
   assert.equal(await p.locator('[data-step-indicator="0"]').getAttribute('aria-current'),'step');
   await p.click('#reservationWizardNext');
   assert.equal(await p.inputValue('#cliente'),'Cliente Prueba');
   assert.equal(await p.inputValue('#origen'),'Buenos Aires');
   assert.equal(await p.evaluate(()=>JSON.stringify(qaRead())),before);
 }],
 ['stay-confirm',stayPath,stayReady,'admin',async p=>{
   await completeContact(p);
   assert.equal(await p.locator('[data-step-indicator="2"]').getAttribute('aria-current'),'step');
   assert.equal(await p.locator('#reviewPayment').isVisible(),true);
   assert.match(await p.innerText('#reviewBalance'),/306,50/);
   assert.match(await p.innerText('#reviewGuest'),/Cliente Prueba/);
 }],
 ['stay-save',stayPath,stayReady,'admin',async p=>{
   await completeContact(p);await submitStay(p);
   const id=new URL(p.url()).searchParams.get('id');
   assert.equal(await p.inputValue('#pagado'),'100');
   await p.fill('#cliente','Nuevo nombre');
   await Promise.all([p.waitForEvent('load'),p.click('#reservaForm button[type=submit]')]);
   await p.waitForSelector('.bookingLog',{state:'attached'});
   assert.equal(await p.inputValue('#cliente'),'Nuevo nombre');
   await p.goto(base+'/dashboard.html#reservas');
   await p.fill('#bookingQuery','91155555555');
   await p.click('[data-reservation-detail="'+id+'"]');
   assert.match(await p.innerText('#plannerReservationDetail'),/306,5/);
   await p.click('.cancelNote summary');await p.fill('#cancelNote','Cambio de viaje');
   await p.click('[data-cancel-detail-reservation]');await p.click('#dpAppDialogConfirm');
   await p.waitForFunction(id=>qaRead()['reservas/'+id].estado==='cancelada',id);
   assert.equal(await p.evaluate(id=>qaRead()['reservas/'+id].motivo,id),'Cambio de viaje');
   assert.equal(await p.evaluate(()=>Object.keys(qaRead()).filter(k=>k.startsWith('reserva_ocupacion/')).length),0);
 }],
 ['stay-payment-order','/nueva_reserva.html?propiedad=pa&habitacion=disponible&fecha_inicio=2030-04-12&fecha_fin=2030-04-13',stayReady,'admin',async p=>{
   await p.click('#reservationWizardNext');
   await p.fill('#cliente','Prueba de pago');
   await p.click('#reservationWizardNext');
   await p.selectOption('#estado','pendiente de pago',{force:true});
   await p.fill('#tarifa','150');
   await submitStay(p);
   const id=new URL(p.url()).searchParams.get('id');
   // Dos lecturas de los mismos mapas pueden tener las claves en distinto orden.
   await p.evaluate(id=>{
     const db=qaRead(),record=db['reservas/'+id];
     record.historial=record.historial.map(entry=>Object.fromEntries(Object.entries(entry).reverse()));
     localStorage.setItem('qa-db',JSON.stringify(db));
   },id);
   await p.fill('#pagado','20');
   await p.selectOption('#medio','Efectivo',{force:true});
   assert.match(await p.textContent('#reviewBalance'),/130,00/);
   await Promise.all([p.waitForEvent('load'),p.click('#reservaForm button[type=submit]')]);
   await p.waitForSelector('.bookingLog',{state:'attached'});
   const saved=await p.evaluate(id=>qaRead()['reservas/'+id],id);
   assert.equal(saved.pagado,20,await p.locator('#formFeedback').textContent());
   assert.equal(saved.total,150);
   assert.equal(saved.medio,'Efectivo');
   assert.equal(saved.historial.length,2);
   await p.waitForFunction(()=>document.querySelector('#pagado')?.value==='20');
   assert.match(await p.textContent('#reviewBalance'),/130,00/);
 }],
 ['stay-race',stayPath,stayReady,'admin',async p=>{
   await completeContact(p);await submitStay(p);
   await p.evaluate(()=>{const db=qaRead(),key='reservas/'+new URLSearchParams(location.search).get('id');db[key].total=900;localStorage.setItem('qa-db',JSON.stringify(db))});
   await p.fill('#cliente','Cambio vencido');await p.click('#reservaForm button[type=submit]');
   await p.locator('#formFeedback').filter({hasText:'La reserva cambió'}).waitFor();
 }],
 ['stay-draft',stayPath,stayReady,'admin',async p=>{
   await completeContact(p);await p.reload();await p.click('#dpAppDialogConfirm');await p.waitForSelector(stayReady);
   assert.equal(await p.inputValue('#cliente'),'Cliente Prueba');assert.equal(await p.inputValue('#pagado'),'100');
 }],
 ['stay-block',stayPath,stayReady,'admin',async p=>{
   await p.selectOption('#operacion','mantenimiento',{force:true});
   await p.waitForSelector(stayReady);
   await p.click('#reservationWizardNext');
   assert.equal(await p.isVisible('#cliente'),false);
   assert.equal(await p.locator('#reviewPayment').isVisible(),false);
   assert.equal(await p.locator('#reviewOperationGroup').isVisible(),true);
   await submitStay(p);assert.equal(await p.inputValue('#operacion'),'mantenimiento');
 }],
 ['stay-day','/dashboard.html#reservas-calendario','#viewDayBtn:visible,.freeStay:visible','admin',async p=>{
  if(await p.isVisible('#viewDayBtn'))await p.click('#viewDayBtn');
  const a=p.locator('.freeStay[href*="disponible"]').first();
  const day=new URL(await a.getAttribute('href'),base).searchParams.get('fecha_inicio');await a.click();
  await p.waitForSelector(stayReady);assert.equal(await p.inputValue('#fecha_inicio'),day);assert.equal(await p.inputValue('#unidad_id'),'disponible');
 }]
);
async function checkReachability(page){
 await page.evaluate(()=>document.fonts.ready);
 return page.evaluate(()=>{
  const hidden=[];
  const modal=document.querySelector('dialog[open],[role=dialog][aria-modal=true]:not([hidden])');
  const root=modal?.getClientRects().length?modal:document;
  const controls=[...root.querySelectorAll('button:not(:disabled),a[href],summary,input:not([type=hidden]):not(:disabled),textarea:not(:disabled),select:not(:disabled)')];
  for(const el of controls){
    if(el.closest('[inert],[aria-hidden=true]')||el.matches('.m3-native-select,.m3-native-datetime')||!el.checkVisibility({visibilityProperty:true})||el.offsetWidth<12||el.offsetHeight<12)continue;
    el.scrollIntoView({behavior:'instant',block:'center',inline:'nearest'});
    const r=el.getBoundingClientRect();
    const x=r.left+r.width/2,y=r.top+r.height/2;
    const hit=document.elementFromPoint(x,y);
    if(el.contains(hit)||hit?.closest('label')?.control===el||el.closest('label')?.contains(hit))continue;
    hidden.push([el.id||el.className||el.tagName,hit?.id||String(hit?.className||hit?.tagName).slice(0,50)]);
  }
  return hidden;
 });
}
const checkViews=['directorio','ingreso','activacion','inicio','usuarios','usuario-alta','usuario-editar','alojamientos','alojamiento-editar','habitaciones','habitacion-editar','agenda','reserva-alta','reserva-editar','fotos-editor','stay-confirm','detalle-reserva','opciones-alojamiento','filtros-calendario'];
for(const name of checkViews){
 const [,path,ready,role,prepare]=scenarios.find(row=>row[0]===name);
 scenarios.push(['reach-'+name,path,ready,role,async page=>{
   if(prepare)await prepare(page);
   const blocked=await checkReachability(page);
   assert.deepEqual(blocked,[],'Control tapado '+JSON.stringify(blocked.slice(0,3)));
 }]);
}
const chosen=scenarios.filter(row=>!process.env.QA_SCENARIOS||process.env.QA_SCENARIOS.split(',').includes(row[0]));
const results=[];
const checkedLinks=[];
let comparison=null;
await mkdir(output,{recursive:true});
function measure(){
 const candidates=[...document.querySelectorAll('button,a[href],summary,input:not([type=hidden]),select,textarea,[role=button]')];
 const controls=candidates.filter(e=> {
  const r=e.getBoundingClientRect(),css=getComputedStyle(e);
  return r.width>0 && r.height>0 && css.visibility==='visible' && !e.closest('[inert],[aria-hidden=true]') &&
   !e.matches('.m3-native-select,.m3-native-datetime') && ![...e.closest('details')?.querySelectorAll(':scope > summary')||[]].some(s=>!s.parentElement.open&&!s.contains(e));
 });
 const contrast={};
 const problems=[];
 for(const e of controls){
  const r=e.getBoundingClientRect(),s=getComputedStyle(e);
  const label=(e.getAttribute('aria-label')||e.innerText||e.title||e.id||e.tagName).trim().slice(0,90);
  const withinPanel=Boolean(e.closest('.table-wrap,.planning-board-scroll,.planning-property-section,.maplibregl-map,.lodging-results,.planning-compact-list'));
  const selector=e.id?'#'+e.id:e.tagName.toLowerCase()+'.'+(typeof e.className==='string'?e.className.trim().split(/\s+/).slice(0,2).join('.'):'');
  const w=Math.round(r.width),h=Math.round(r.height);
  contrast[selector]= (contrast[selector]||0)+1;
  if(!withinPanel&&(r.right>innerWidth+2||r.left<-2)) problems.push({issue:'outside',selector,label,w,h});
  if((e.matches('button,summary,[role=button]')||e.matches('.btn,.btn-ghost,.btn-secondary')) && h>85&&!e.matches('.lodging-result')) problems.push({issue:'tall',selector,label,w,h});
  if(e.matches('button,.btn,.btn-ghost,.btn-secondary,[role=button]') && (w<24||h<24)) problems.push({issue:'under24',selector,label,w,h});
  if(s.textOverflow==='ellipsis'&&e.scrollWidth>e.clientWidth+2&&e.matches('button,[role=button]')) problems.push({issue:'truncated',selector,label,w,h});
 }
 const links=[...new Set([...document.querySelectorAll('a[href]')].map(a=>a.href).filter(h=>h.startsWith(location.origin+'/')))];
 return {width:innerWidth,documentWidth:document.documentElement.scrollWidth,overflow:document.documentElement.scrollWidth>innerWidth+2,components:contrast,controls:controls.length,problems,links};
}
try {
 for(const kind of engines){
  const engine=engineChoices[kind];
  if(!engine) throw new Error('Motor de navegador desconocido: '+kind);
  let browser;
  try{
   browser=await engine.launch({headless:true,...(kind==='chromium'&&process.env.QA_CHROMIUM?{executablePath:process.env.QA_CHROMIUM,args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']}:{} )});
  }catch(error){results.push({engine:kind,unavailable:error.message});continue;}
  try{
   const sizes=matrix.filter(([w,h])=>!process.env.QA_SIZES||process.env.QA_SIZES.split(',').includes(w+'x'+h));
   let cursor=0;
   await Promise.all(Array.from({length:Math.min(Number(process.env.QA_WORKERS||3),sizes.length)},async()=>{
    while(cursor<sizes.length){
     const [width,height]=sizes[cursor++];
     const ctx=await browser.newContext({viewport:{width,height},timezoneId:'America/Argentina/Buenos_Aires',hasTouch:width<840,reducedMotion:'reduce'});
     await ctx.route('**/*',route=>{
      const url=route.request().url();
      if(url===base+'/js/firebase-config.js')return route.fulfill({contentType:'application/javascript',body:sdk});
      if(url===base+'/js/app-helpers.js')return route.fulfill({contentType:'application/javascript',body:helper});
      if(url.startsWith('https://nominatim.openstreetmap.org/search'))return route.fulfill({json:lodging});
      if(url.startsWith('https://apis.datos.gob.ar/georef/'))return route.fulfill({json:{localidades:[]}});
      if(!url.startsWith(base+'/'))return route.abort();
      return route.continue();
     });
     for(const [name,path,ready,role,interact] of chosen){
      const page=await ctx.newPage();page.setDefaultTimeout(6500);
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      try{
       await page.addInitScript(role=>sessionStorage.setItem('actor',JSON.stringify({rol:role,propiedad_id:'pa',propiedad_ids:['pa']})),role);
       if(name.startsWith('stay-')||name.startsWith('reach-'))await page.addInitScript(()=>{if(!sessionStorage.getItem('stayTest')){localStorage.removeItem('qa-db');sessionStorage.setItem('stayTest','1')}});
       await page.goto(base+path,{waitUntil:'domcontentloaded'});
       await page.locator(ready).first().waitFor();
       if(interact)await interact(page);
       await page.evaluate(()=>document.fonts.ready);
       const measured=await page.evaluate(measure);
       let axe=[];
       if(axeContent && (width===390||width===1366||process.env.QA_AXE_ALL)){
        await page.addScriptTag({content:axeContent});
        axe=await page.evaluate(async()=> (await window.axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}})).violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))})));
       }
       const screenshot=kind+'-'+width+'x'+height+'-'+name+'.png';
       await page.screenshot({path:resolve(output,screenshot),animations:'disabled',timeout:12000});
       results.push({engine:kind,width,height,name,path,role,screenshot,...measured,axe,errors});
      }catch(error){results.push({engine:kind,width,height,name,path,role,error:error.message.split('\n').slice(0,7).join(' '),errors});}
      finally{await page.close();}
     }
     await ctx.close();
     console.log(kind,width,height,'revisado');
    }
   }));
  }finally{await browser.close();}
 }
 const urls=[...new Set(results.flatMap(r=>r.links||[]).map(h=>new URL(h).pathname))];
 for(const path of urls){
  const status=(await fetch(base+path)).status;
  checkedLinks.push({path,status});
 }
 if(process.env.QA_REFERENCE){
  const baseline=JSON.parse(await readFile(process.env.QA_REFERENCE,'utf8'));
  const key=r=>[r.engine,r.width,r.height,r.name].join('/');
  const previous=new Map(baseline.map(r=>[key(r),r]));
  comparison=results.filter(r=>previous.has(key(r))).map(r=>({
   key:key(r),before:previous.get(key(r)).screenshot,after:r.screenshot,
   geometryBefore:previous.get(key(r)).problems||[], geometryAfter:r.problems||[],
   axeBefore:(previous.get(key(r)).axe||[]).map(v=>v.id),axeAfter:(r.axe||[]).map(v=>v.id)
  }));
 }
}finally{
 server.close();
 await writeFile(resolve(output,'results.json'),JSON.stringify(results,null,2));
 await writeFile(resolve(output,'links.json'),JSON.stringify(checkedLinks,null,2));
 if(comparison)await writeFile(resolve(output,'compare.json'),JSON.stringify(comparison,null,2));
}
const strictFailures=results.filter(r=>r.error||r.unavailable||r.overflow||r.errors?.length||r.problems?.some(p=>['outside','under24'].includes(p.issue))||r.axe?.some(x=>['serious','critical'].includes(x.impact)));
console.log(JSON.stringify({states:results.length,recorded:results.filter(r=>r.screenshot).length,axe:!!axeContent,strictFailures:strictFailures.length},null,2));
if(process.env.QA_STRICT==='1' && (strictFailures.length||checkedLinks.some(x=>x.status>=400)))process.exitCode=1;
