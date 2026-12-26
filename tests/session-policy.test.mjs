import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionState,IDLE_MS,WARNING_MS,MAX_MS,installSessionPolicy} from '../js/session-policy.js';
import {JSDOM} from 'jsdom';
test('session warns after 28 minutes, expires after 30 and cannot extend beyond 8 hours',()=>{
  const started=100000000;
  assert.equal(sessionState({started,activity:started},started+IDLE_MS-WARNING_MS-1),'active');
  assert.equal(sessionState({started,activity:started},started+IDLE_MS-WARNING_MS),'warning');
  assert.equal(sessionState({started,activity:started},started+IDLE_MS),'expired');
  assert.equal(sessionState({started,activity:started+MAX_MS-1},started+MAX_MS),'expired');
  assert.equal(sessionState({started:NaN,activity:started},started),'expired');
});
test('restored expired session conceals protected UI without waiting for network',async()=>{
  const dom=new JSDOM('<body><main>Private</main></body>',{url:'https://example.test'});
  const started=Date.now()-MAX_MS-10000;
  let loggedOut=0;
  const ok=installSessionPolicy({user:{uid:'uid',metadata:{lastSignInTime:new Date(started).toISOString()}},profile:{},logout:async()=>{loggedOut++},readProfile:async()=>null,win:dom.window});
  assert.equal(ok,false); assert.equal(dom.window.document.body.hidden,true); assert.equal(loggedOut,1);
  dom.window.close();
});
