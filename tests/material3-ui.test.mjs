import test from 'node:test';
import assert from 'node:assert/strict';
import { friendlyMessage, buildMobileNavModel, isMobileNavItemActive } from '../js/material3-ui.js';

test('friendlyMessage hides Firebase and Firestore implementation details', () => {
  assert.equal(
    friendlyMessage('La cuenta existe en Authentication, pero no tiene un perfil válido o activo en Firestore.'),
    'No pudimos acceder a tu cuenta. Contactá al administrador.'
  );
});

test('friendlyMessage keeps actionable business messages readable', () => {
  assert.equal(friendlyMessage('Ese correo ya existe en Authentication.'), 'Ya existe una cuenta con este correo.');
  assert.equal(friendlyMessage('pendiente_auth'), 'Tu cuenta todavía no está habilitada.');
});

test('buildMobileNavModel only exposes actions already allowed by desktop navigation', () => {
  const adminLinks = [
    { label: 'Dashboard', href: 'dashboard.html' },
    { label: 'Usuarios', href: 'usuarios.html' },
    { label: 'Propiedades', href: 'propiedades.html' },
    { label: 'Nueva reserva', href: 'nueva_reserva.html' }
  ];
  const model = buildMobileNavModel(adminLinks, 'dashboard.html');
  assert.deepEqual(model.primary.map(item => item.label), ['Inicio', 'Usuarios', 'Calendario', 'Alojamientos']);
  assert.equal(model.fab?.href, 'nueva_reserva.html');
  assert.deepEqual(model.secondary, []);
});

test('buildMobileNavModel does not invent admin links for reception', () => {
  const receptionLinks = [
    { label: 'Dashboard', href: 'dashboard.html' },
    { label: 'Nueva reserva', href: 'nueva_reserva.html' }
  ];
  const model = buildMobileNavModel(receptionLinks, 'dashboard.html');
  assert.deepEqual(model.primary.map(item => item.label), ['Inicio', 'Calendario']);
  assert.equal(model.fab?.href, 'nueva_reserva.html');
  assert.deepEqual(model.secondary, []);
});

test('dashboard reservation target keeps its planning hash distinct from Inicio', () => {
  const model = buildMobileNavModel([
    { label: 'Dashboard', href: 'dashboard.html' },
    { label: 'Nueva reserva', href: 'nueva_reserva.html' }
  ], 'dashboard.html');
  assert.equal(model.primary.find(item => item.label === 'Inicio').href, 'dashboard.html#inicio');
  assert.equal(model.primary.find(item => item.label === 'Calendario').href, 'dashboard.html#calendario');
});

test('only one dashboard destination is active at a time', () => {
  const inicio = { label: 'Inicio', href: 'dashboard.html' };
  const reservas = { label: 'Calendario', href: 'dashboard.html#planningBoard' };
  assert.equal(isMobileNavItemActive(inicio, 'dashboard.html', ''), true);
  assert.equal(isMobileNavItemActive(reservas, 'dashboard.html', ''), false);
  assert.equal(isMobileNavItemActive(inicio, 'dashboard.html', '#planningBoard', {standaloneCalendar:true}), false);
  assert.equal(isMobileNavItemActive(reservas, 'dashboard.html', '#planningBoard', {standaloneCalendar:true}), true);
});

test('support can navigate to reservations without gaining a creation action', () => {
  const model = buildMobileNavModel([
    {label:'Dashboard',href:'dashboard.html'},
    {label:'Usuarios',href:'usuarios.html'},
    {label:'Propiedades',href:'propiedades.html'}
  ], 'dashboard.html');
  assert.ok(model.primary.some(item=>item.href==='dashboard.html#calendario'));
  assert.equal(model.fab,null);
});

test('reservation action stays off administration screens', () => {
  const links = [{label:'Inicio',href:'dashboard.html'}, {label:'Nueva reserva',href:'nueva_reserva.html'}];
  for (const route of ['propiedades.html', 'unidades.html', 'usuarios.html', 'nuevo_usuario.html']) {
    assert.equal(buildMobileNavModel(links, route).fab, null);
  }
});

test('Actividad y las pantallas internas mantienen una única sección activa',()=>{
  const links=['Inicio','Usuarios','Reservas','Alojamientos'].map((label,i)=>({label,href:['dashboard.html#inicio','usuarios.html','dashboard.html#reservas','propiedades.html'][i]}));
  for(const [page,hash,expected] of [['dashboard.html','#actividad','Inicio'],['dashboard.html','#reservas','Reservas'],['dashboard.html','#calendario','Inicio'],['dashboard.html','#reservas-calendario','Reservas'],['dashboard.html','#planningBoard','Inicio'],['unidades.html','','Alojamientos'],['nuevo_usuario.html','','Usuarios'],['nueva_reserva.html','','Reservas']]){
    assert.deepEqual(links.filter(item=>isMobileNavItemActive(item,page,hash)).map(item=>item.label),[expected]);
  }
});

test('el calendario independiente de propietarios y soporte conserva su navegación',()=>{
  const inicio={label:'Inicio',href:'dashboard.html#inicio'};
  const reservas={label:'Reservas',href:'dashboard.html#reservas'};
  const calendario={label:'Calendario',href:'dashboard.html#calendario'};
  assert.equal(isMobileNavItemActive(reservas,'dashboard.html','#calendario',{owner:true}),true);
  assert.equal(isMobileNavItemActive(inicio,'dashboard.html','#calendario',{owner:true}),false);
  assert.equal(isMobileNavItemActive(calendario,'dashboard.html','#calendario',{standaloneCalendar:true}),true);
  assert.equal(isMobileNavItemActive(inicio,'dashboard.html','#calendario',{standaloneCalendar:true}),false);
});
