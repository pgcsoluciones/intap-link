import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {requestOnce} from './retry-kawvo-r4-ux-r2-diagnostic.mjs'
const path='/workers/workers/intap-api-preview/versions?deploy=false'
const token='Bearer mock-secret'
let calls=0
const mock=(body,status)=> (cmd,args)=>{calls++;assert.equal(cmd,'/usr/bin/curl');assert.ok(args.includes('--http1.1'));assert.ok(!args.join(' ').includes(token));assert.equal(args[args.indexOf('--retry')+1],'0');assert.ok(existsSync(args[args.indexOf('--header')+1].slice(1)));return JSON.stringify(body)+'\n'+status}
assert.deepEqual(await requestOnce(token,'POST',path,{test:true},mock({success:true,result:{id:'mock'}},200)),{id:'mock'})
await assert.rejects(requestOnce(token,'POST',path,{},mock({success:false,errors:[{code:10021,message:'secret'}]},400)),e=>e.diagnostic.httpStatus===400&&e.diagnostic.errorCodes[0]==='10021'&&!JSON.stringify(e.diagnostic).includes('secret'))
await assert.rejects(requestOnce(token,'POST',path,{},mock({success:false},403)),e=>e.diagnostic.httpStatus===403)
await assert.rejects(requestOnce(token,'POST',path,{},()=>'<html>\n502'),e=>e.diagnostic.httpStatus===502)
await assert.rejects(requestOnce(token,'POST','/workers/scripts/intap-api-preview/deployments',{},()=>{throw Error('unexpected transport')}),/fuera de alcance/)
assert.equal(calls,3)
const source=readFileSync(new URL('./retry-kawvo-r4-ux-r2-diagnostic.mjs',import.meta.url),'utf8')
for(const guard of ["check(authorized,","diagnostic-upload-attempt.json","diagnostic-upload-response.json","versionsScanned:473","await inventory()","baseline cambió después del inventario"])assert.ok(source.includes(guard),guard)
console.log('PASS diagnostic transport and static orchestration guards')
