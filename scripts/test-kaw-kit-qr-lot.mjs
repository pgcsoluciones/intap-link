import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
const work=mkdtempSync(join(tmpdir(),'kawlink-qr-lot-'))
try {
 const bundle=join(work,'qr.mjs')
 execFileSync('npx',['--no-install','esbuild','app/src/components/admin/shared/qr-lot-zip.ts','--bundle','--platform=browser','--format=esm','--outfile='+bundle],{stdio:'inherit'})
 const {buildLotQrZip,lotQrEntries}=await import(pathToFileURL(bundle))
 const url='https://preview.intaprd.com/l/'
 const base={public_code:'ABC2345678',display_code:'L0AE',kit_links:{principal:url+'ABC2345678',banks:url+'bk-ABC2345678',reviews:url+'rs-ABC2345678'}}
 const expansion={public_code:'DEF2345678',display_code:'L0AF',destination:'banks',public_url:url+'DEF2345678'}
 const rows=[base,expansion]
 assert.deepEqual(lotQrEntries(rows).map(x=>x.name),['L0AE-ABC2345678-presentacion.pdf','L0AE-ABC2345678-BK.pdf','L0AE-ABC2345678-RS.pdf','L0AF-DEF2345678-BK.pdf'])
 assert.deepEqual(lotQrEntries(rows).map(x=>x.url),[base.kit_links.principal,base.kit_links.banks,base.kit_links.reviews,expansion.public_url])
 assert.throws(()=>lotQrEntries([base,base]),/duplicados/)
 assert.throws(()=>lotQrEntries([{...expansion,public_url:''}]),/incompletos/)
 assert.equal(lotQrEntries(Array.from({length:100},(_,i)=>({...base,public_code:'TEST'+i,display_code:'L'+i}))).length,300)
 const progress=[]
 const result=await buildLotQrZip(rows,(done,total)=>progress.push([done,total]))
 assert.equal(result.type,'application/zip')
 assert.deepEqual(progress,[[0,4],[1,4],[2,4],[3,4],[4,4]])
 const path=join(work,'test.zip')
 writeFileSync(path,Buffer.from(await result.arrayBuffer()))
 execFileSync('python3',['-c',`import zipfile, sys
with zipfile.ZipFile(sys.argv[1]) as z:
 assert len(z.namelist()) == 4
 assert z.testzip() is None
 for name in z.namelist():
  pdf=z.read(name)
  assert pdf.startswith(b'%PDF-1.4')
  assert b'/MediaBox [0 0 141.7323 141.7323]' in pdf
  assert b' re' in pdf
  assert b'/Subtype /Image' not in pdf
`,path],{stdio:'inherit'})
 console.log('PASS: ZIP vectorial, lote base y ampliacion, integridad CRC')
} finally {rmSync(work,{recursive:true,force:true})}
