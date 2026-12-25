import test from 'node:test';
import assert from 'node:assert/strict';
import endpoint,{makeRoleHandler} from '../api/change-superadmin-role.js';
import {validateRoleChange} from '../server/superadmin-role-service.js';
function response(){return {code:0,body:null,headers:{},setHeader(k,v){this.headers[k]=v;},status(code){this.code=code;return this;},json(data){this.body=data;return this;}};}
const req=(token='test')=>({method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:{userId:'second',rol:'soporte',nombre:'Segunda'}});
test('endpoint refuses missing, malformed or revoked authentication',async()=>{
 const handler=makeRoleHandler({getServices:()=>({auth:{verifyIdToken:async(token,revoked)=>{assert.equal(revoked,true);throw Error('revoked');}}})});
 for(const request of [{...req(),headers:{}},req()]){const res=response();await handler(request,res);assert.equal(res.code,401);}
 const other=response();await handler({method:'GET',headers:{}},other);assert.equal(other.code,405);
});
test('endpoint fails closed without server credentials',async()=>{
 const original=process.env.FIREBASE_ADMIN_SERVICE_ACCOUNT;delete process.env.FIREBASE_ADMIN_SERVICE_ACCOUNT;
 try{const res=response();await endpoint(req(),res);assert.equal(res.code,503);assert.match(res.body.error,/habilitada/);}
 finally{if(original!==undefined)process.env.FIREBASE_ADMIN_SERVICE_ACCOUNT=original;}
});
test('role scope rejects invalid role, missing company and invalid property IDs',()=>{
 const base={userId:'second',nombre:'Segunda',rol:'admin'};
 assert.throws(()=>validateRoleChange(base),/empresa/);
 assert.throws(()=>validateRoleChange({...base,rol:'superadmin'}),/rol/);
 assert.throws(()=>validateRoleChange({...base,rol:'recepcion',empresa_id:'a',propiedad_ids:['a/b']}),/alojamientos/);
 assert.deepEqual(validateRoleChange({...base,rol:'soporte'}).propiedad_ids,[]);
});
