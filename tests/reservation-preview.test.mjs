import test from 'node:test';
import assert from 'node:assert/strict';
import { reservationPreviewPosition, bindReservationPreview } from '../js/reservation-preview.js';

test('places the preview within narrow viewports and flips at the bottom', () => {
  assert.deepEqual(reservationPreviewPosition({left:305, top:560, bottom:594}, {width:300,height:195}, 320, 620), {left:10, top:357});
  assert.deepEqual(reservationPreviewPosition({left:24, top:40, bottom:70}, {width:300,height:195}, 1024, 768), {left:24, top:78});
  assert.equal(reservationPreviewPosition({left:0, top:88, bottom:112}, {width:300,height:190}, 390, 200).top, 10);
});

test('mouse and keyboard request a preview; touch does not; dismissal clears the description', () => {
  class Target extends EventTarget {}
  const board = new Target(), card = new Target(), doc = new Target(), viewport = new Target();
  const attrs = new Map();
  const trigger = {
    closest: () => trigger, matches: () => true, isConnected: true,
    dataset: {reservationDetail: 'a'},
    getAttribute: name => attrs.get(name) ?? null,
    setAttribute: (name, value) => attrs.set(name, value),
    removeAttribute: name => attrs.delete(name),
    getBoundingClientRect: () => ({left:25, top:40, bottom:60})
  };
  const event = (target, name, props = {}) => {
    const e = new Event(name, {cancelable: true});
    Object.defineProperties(e, Object.fromEntries(Object.entries(props).map(([k, value]) => [k,{value}])));
    target.dispatchEvent(e);
    return e;
  };
  Object.assign(card, {id:'preview', hidden:true, style:{}, getBoundingClientRect: () => ({width:300,height:195})});
  const jobs = new Map(); let seq = 0;
  Object.assign(viewport, {innerHeight:768, innerWidth:1024,
    setTimeout: fn => {jobs.set(++seq,fn); return seq;}, clearTimeout: id => jobs.delete(id)});
  doc.documentElement = {clientWidth:1024, clientHeight:768};
  const run = () => {const pending = [...jobs.values()]; jobs.clear(); pending.forEach(fn => fn());};
  const close = bindReservationPreview({board,card,doc,viewport,render:id => id === 'a' ? 'reserva' : ''});
  event(board,'pointerover',{target:trigger,pointerType:'touch'}); run();
  assert.equal(card.hidden,true);
  event(board,'pointerover',{target:trigger,pointerType:'mouse'}); run();
  assert.equal(card.hidden,false);
  assert.equal(card.innerHTML,'reserva');
  assert.equal(attrs.get('aria-describedby'),'preview');
  event(board,'pointerout',{target:trigger,pointerType:'mouse'});
  event(card,'pointerenter'); run();
  assert.equal(card.hidden,false);
  assert.equal(event(doc,'keydown',{key:'Escape'}).defaultPrevented,true);
  assert.equal(card.hidden,true);
  assert.equal(attrs.size,0);
  event(board,'focusin',{target:trigger}); run();
  assert.equal(card.hidden,false);
  close();
  assert.equal(card.hidden,true);
});
