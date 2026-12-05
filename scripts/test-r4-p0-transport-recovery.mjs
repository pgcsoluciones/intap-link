import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {requestOnce} from './recover-kawvo-r4-p0-publication-ui-transport.mjs'
const path='/workers/workers/intap-api-preview/versions?deploy=false'
const payload={test:true}
let calls=0, files=[]
const mock=(bin,args)=>{
 calls++
 assert.equal(bin,'/usr/bin/curl')
 assert.ok(args.includes('--http1.1'))
 assert.equal(args[args.indexOf('--retry')+1],'0')
 assert.ok(!args.join(' ').includes('fake-token'))
 files=['--header','--data-binary'].map(k=>args[args.indexOf(k)+1].slice(1))
 assert.equal(JSON.parse(readFileSync(files[1],'utf8')).test,true)
 return '{"success":true,"result":{"id":"test"}}\n200'
}
assert.deepEqual(await requestOnce('Bearer fake-token','POST',path,payload,mock),{id:'test'})
assert.equal(calls,1)
assert.ok(files.every(f=>!existsSync(f)))
await assert.rejects(requestOnce('Bearer fake-token','POST','/workers/scripts/intap-api-preview/deployments',payload,mock),/fuera de alcance/)
assert.equal(calls,1)
for(const response of ['invalid','{"success":false}\n400','{"success":true}\n302']){
 await assert.rejects(requestOnce('Bearer fake-token','POST',path,payload,()=>response))
}
await assert.rejects(requestOnce('Bearer fake-token','POST',path,payload,()=>{throw Error('EPIPE')}),/ambiguo/)
await assert.rejects(requestOnce('Bearer fake-token','POST',path,payload,()=>{throw Error('timeout')}),/ambiguo/)
await assert.rejects(requestOnce('Bearer fake-token\nX: bad','POST',path,payload,mock),/token inválido/)
console.log('R4_P0_TRANSPORT_UNIT_PASS')
