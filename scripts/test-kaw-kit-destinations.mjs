import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const dir=await mkdtemp(join(tmpdir(),'kit-test-'))
try {
 const outfile=join(dir,'kit.mjs')
 await build({entryPoints:['api/src/kit-destinations.ts'],outfile,bundle:true,platform:'node',format:'esm'})
 const {kitRedirectPath,isKitDestination}=await import(pathToFileURL(outfile).href)
 assert.equal(kitRedirectPath('demo','profile'),'/demo')
 assert.equal(kitRedirectPath('demo','banks'),'/demo?share=bancos#bancos')
 assert.equal(kitRedirectPath('demo','reviews'),'/demo?src=reviews-qr#resenas')
 assert.equal(kitRedirectPath('nuevo','banks'),'/nuevo?share=bancos#bancos')
 assert.equal(kitRedirectPath('a/b','profile'),'/a%2Fb')
 for(const d of ['profile','banks','reviews']) assert.equal(isKitDestination(d),true)
 for(const d of [null,undefined,{},'other','BANKS','']) assert.equal(isKitDestination(d),false)
 assert.throws(()=>kitRedirectPath('','profile'))
 assert.throws(()=>kitRedirectPath('demo','other'))
 console.log('KIT destination assertions PASS')
} finally { await rm(dir,{recursive:true,force:true}) }
