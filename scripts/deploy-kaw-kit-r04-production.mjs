#!/usr/bin/env node
// KIT R04: production release of the exact Preview-approved tree.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,mkdirSync,mkdtempSync,symlinkSync,statfsSync,readdirSync,lstatSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
const C='d90396e6234ad6f55a13486bf9d60a2c7a5cd41a', TREE='804c1c150ad4e7661eee3b164e31c47bcd2a2fbd', MAIN=C, BASE='d9b897447d8ca4e79aa7a3b83df04ae84ec9b0ca';
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319', DB='3a2d724d-5938-4777-a63e-423bb41862c0', WORKER='intap-api', OLD='0b11246c-a1f5-4f54-bd82-75df0d98e836';
const APP='https://app.intaprd.com', WEB='https://intaprd.com', API='https://api.intaprd.com';
const PA='https://app.preview.intaprd.com', PW='https://preview.intaprd.com', PREVIEW='33b6a3c6-5b6a-4504-9ba5-559cfeaeb3fd';
const PROD={api:OLD,app:'e1040949-00ff-4208-b2e7-4f23bb6ac61b',web:'5446c440-9797-47c4-98ba-2d954b383ef6'};
const BRANCH='main', TAG='KAWLINK-KIT-R04-PROD-'+C.slice(0,12);
const root=join(homedir(),'Desktop/intap-link-universal-bilingual-audit'), logs=join(homedir(),'intap-release-logs'), marker=join(logs,TAG+'.attempt.json'), w=join(root,'node_modules/.bin/wrangler');
const env={...process.env,CI:'true',WRANGLER_SEND_METRICS:'false',NODE_OPTIONS:'--dns-result-order=ipv4first',CLOUDFLARE_ACCOUNT_ID:ACCOUNT};
const runtime=['compatibility_date','compatibility_flags','limits','placement','cache_options','usage_model','exports'];
const paths=['0155_artifact_kit_metadata.sql','0156_artifact_base_kits.sql'].map(x=>'docs/releases/kawvo-kit-proposed-migrations/'+x);
const tables=['artifact_base_kits','artifact_kit_metadata','artifact_kit_requests','artifact_private_metadata'];
const delta=[".github/workflows/quality.yml","api/src/artifact-controls.ts","api/src/index.ts","api/src/kit-destinations.ts","api/src/scan-status.ts","app/src/components/admin/ArtifactActivation.tsx","app/src/components/admin/SuperAdminArtifacts.tsx","app/src/components/admin/SuperAdminLayout.tsx","app/src/components/admin/free/FreeAccount.tsx","app/src/components/admin/free/FreeBankAccounts.tsx","app/src/components/admin/free/FreeDashboard.tsx","app/src/components/admin/free/KawvoFreeShellPreview.tsx","app/src/components/admin/shared/ReviewsTenantPanel.tsx","app/src/components/admin/shared/qr-vector-pdf.ts","app/src/components/admin/shared/useKitSectionLinks.ts","docs/architecture/KAW-KIT-001.md","docs/releases/kawvo-kit-proposed-migrations/0155_artifact_kit_metadata.sql","docs/releases/kawvo-kit-proposed-migrations/0156_artifact_base_kits.sql","functions/_middleware.ts","scripts/test-kaw-kit-base-http.mjs","scripts/test-kaw-kit-destinations.mjs","scripts/test-kaw-kit-generation-http.mjs","scripts/test-kaw-kit-schema.py","shared/qr-file-delivery.ts"];
let dir,source,phase='preflight';
const need=(ok,msg)=>{if(!ok)throw Error('BLOCKED: '+msg)};
const canon=x=>Array.isArray(x)?x.map(canon):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])):x;
const eq=(a,b)=>JSON.stringify(canon(a))===JSON.stringify(canon(b));
const sha=x=>createHash('sha256').update(x).digest('hex');
function save(n,x){writeFileSync(join(dir,n),typeof x==='string'?x:JSON.stringify(x,null,2)+'\n',{flag:'wx',mode:0o600})}
function run(bin,args,cwd=root,label,extra={}){
 try{const out=execFileSync(bin,args,{cwd,env:{...env,...extra},encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:64*1024*1024,timeout:25*60*1000});if(label)save(label,out);return out.trim()}
 catch(e){if(label)save(label+'.error',String(e.stdout||'')+'\n'+String(e.stderr||''));throw Error('BLOCKED: '+(label||bin)+'; conservar evidencia')}
}
const git=(...a)=>run('git',a);
function mainHead(){need(git('ls-remote','github','refs/heads/main').split(/\s+/)[0]===MAIN,'main remoto cambió')}
function checkSource(){need(run('git',['rev-parse','HEAD'],source)===C&&run('git',['status','--porcelain','--untracked-files=no'],source)==='','fuente alterada')}
function auth(){
 need(run(w,['whoami']).includes(ACCOUNT),'cuenta incorrecta');
 const paths=['Library/Preferences/.wrangler/config/default.toml','.wrangler/config/default.toml','.config/.wrangler/config/default.toml'].map(p=>join(homedir(),p)).filter(existsSync);
 need(process.env.CLOUDFLARE_API_TOKEN||paths.length===1,'sesión Wrangler ambigua');
 const token=process.env.CLOUDFLARE_API_TOKEN||readFileSync(paths[0],'utf8').match(/^oauth_token\s*=\s*"([^"\r\n]+)"/m)?.[1];
 need(token&&/^[A-Za-z0-9._~+\/=\-]+$/.test(token),'token no disponible');
 return (path,method='GET',body)=>{
  const attempts=method==='GET'?3:1;
  for(let i=0;i<attempts;i++){
   try{
    const args=['-4','-fsS','--connect-timeout','15','--max-time','180','--config','-','-X',method];
    if(body!==undefined){const file=join(dir,'cf-request-'+sha(path+JSON.stringify(body)).slice(0,16)+'.json');if(!existsSync(file))writeFileSync(file,JSON.stringify(body),{mode:0o600,flag:'wx'});args.push('-H','Content-Type: application/json','--data-binary','@'+file)}
    args.push('https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+path);
    const raw=execFileSync('curl',args,{input:'header = "Authorization: Bearer '+token+'"\n',stdio:['pipe','pipe','pipe'],maxBuffer:64*1024*1024,encoding:'utf8'});
    const j=JSON.parse(raw);need(j.success===true,'respuesta Cloudflare no exitosa');return j.result;
   }catch(e){if(i===attempts-1)throw Error('BLOCKED: Cloudflare '+method+' '+path+'; '+(method==='POST'?'no repetir POST':'lectura fallida'))}
  }
 };
}
const pp=n=>'/pages/projects/'+n;
const vp=id=>'/workers/workers/'+WORKER+'/versions/'+id+'?include=modules';
const dp=n=>'/workers/scripts/'+n+'/deployments';
function active(cf,n,id){const d=cf(dp(n))?.deployments?.[0];need(d?.versions?.length===1&&d.versions[0].version_id===id&&Number(d.versions[0].percentage)===100,'tráfico cambiado '+n);return d.id}
const binding=(v,n)=>v.bindings.find(b=>b.name===n);
function verifyOld(v){
 const previous=join(logs,'r4-rev-01-production-L37bNM'), prep=JSON.parse(readFileSync(join(previous,'prepared.json'),'utf8')), original=JSON.parse(readFileSync(join(previous,'api-modules.private.json'),'utf8'));
 need(prep.candidate==='38ce1f8f7dbafb3689967d0777153b616aca3ee7'&&prep.apiSha===sha(Buffer.from(original[0].content_base64,'base64')),'recibo API R4 alterado');
 need(v.id===OLD&&v.main_module==='preview-free-entry.js'&&v.modules?.length===1&&original.length===1&&v.modules[0].name===v.main_module&&original[0].name===v.main_module&&Buffer.from(v.modules[0].content_base64,'base64').equals(Buffer.from(original[0].content_base64,'base64')),'baseline código producción distinto');
 need(v.bindings?.length===35&&new Set(v.bindings.map(b=>b.name)).size===35,'bindings producción distintos');
 need(binding(v,'ENVIRONMENT')?.text==='production'&&binding(v,'DB')?.id===DB&&binding(v,'BUCKET')?.bucket_name==='intap-r2'&&binding(v,'AGENTS_DB')?.id==='93c7f5d9-7c44-454b-9e62-073322127c46','aislamiento producción no acreditado');
 need(binding(v,'GOOGLE_PLACES_API_KEY')?.type==='secret_text'&&binding(v,'GOOGLE_MAPS_EMBED_KEY')?.type==='secret_text'&&binding(v,'GOOGLE_REVIEWS_SEARCH_ENABLED')?.text==='1','Google producción no acreditado');
 need(!Object.keys(v.assets||{}).length&&!v.containers?.length&&!Object.keys(v.migrations||{}).length,'runtime adicional fuera de alcance');
}
function payload(old,mods){
 verifyOld(old);
 const out={main_module:old.main_module,modules:mods,bindings:old.bindings.map(({name})=>({name,type:'inherit',version_id:OLD})),annotations:{'workers/tag':TAG,'workers/message':'Owner authorized production exact SHA '+C+'; all bindings inherited; KIT R04'}};
 for(const k of runtime)if(old[k]!=null)out[k]=old[k];return out;
}
function verifyNew(old,v,mods,id){
 need(v.id===id&&v.annotations?.['workers/tag']===TAG&&v.main_module===old.main_module&&v.modules?.length===1&&v.modules[0].name===mods[0].name&&Buffer.from(v.modules[0].content_base64,'base64').equals(Buffer.from(mods[0].content_base64,'base64')),'bytes módulo nuevo distintos');
 const order=x=>[...x.bindings].sort((a,b)=>a.name.localeCompare(b.name));
 need(v.bindings.length===35&&eq(order(old),order(v)),'bindings heredados cambiaron');
 for(const k of runtime)need(eq(old[k]??(k==='compatibility_flags'?[]:null),v[k]??(k==='compatibility_flags'?[]:null)),'runtime cambió '+k);
}
function curl(url){try{return execFileSync('curl',['-4','-fsS','--connect-timeout','10','--max-time','60',url],{stdio:['ignore','pipe','pipe'],maxBuffer:64*1024*1024})}catch{throw Error('BLOCKED: lectura HTTP '+new URL(url).origin)}}
function entry(html){const m=html.match(/\/assets\/index-[A-Za-z0-9_-]+\.js/);need(m,'entry no identificado');return m[0]}
function manifestFiles(folder){
 const result={};
 function walk(rel=''){for(const n of readdirSync(join(folder,rel)).sort()){const r=rel?rel+'/'+n:n,p=join(folder,r),st=lstatSync(p);need(!st.isSymbolicLink(),'symlink dist');if(st.isDirectory())walk(r);else{need(st.isFile(),'archivo dist especial');result[r]=sha(readFileSync(p))}}}
 walk();need(Object.keys(result).length>0,'dist vacío');return result;
}
function served(origin,route='/admin/home?source=pwa'){const e=entry(curl(origin+route).toString());return {entry:e,sha:sha(curl(origin+e))}}
function query(cf,q){const r=cf('/d1/database/'+DB+'/query','POST',{sql:q});need(r?.length===1&&r[0].success===true&&r[0].meta?.changed_db===false&&Number(r[0].meta?.rows_written||0)===0&&Number(r[0].meta?.changes||0)===0&&Array.isArray(r[0].results),'lectura D1 no acreditada');return r[0].results}

function journal(p,extra={}){phase=p;save('journal-'+p+'.json',{candidate:C,phase:p,at:new Date().toISOString(),...extra})}
const schemaSql="SELECT name,sql FROM sqlite_master WHERE type='table' AND name IN ("+tables.map(t=>"'"+t+"'").join(',')+") ORDER BY name";
function normalizeSchema(rows){return rows.map(({name,sql})=>({name,sql:sql.replace(/\bIF\s+NOT\s+EXISTS\s+/gi,'').replace(/\s+/g,' ').replace(/\s*([(),=<>])\s*/g,'$1').trim()}))}
const restorePy = `import sqlite3,sys,json,hashlib
from pathlib import Path
conn=sqlite3.connect(':memory:')
conn.executescript(Path(sys.argv[1]).read_text())
assert conn.execute('PRAGMA integrity_check').fetchone()==('ok',)
targets=['artifact_base_kits','artifact_kit_metadata','artifact_kit_requests','artifact_private_metadata']
def schema():
 return conn.execute("SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name").fetchall()
def q(n): return '"'+n.replace('"','""')+'"'
existing=[r[1] for r in schema() if r[0]=='table' and not r[1].startswith('sqlite_')]
assert 'intap_artifacts' in existing
def snapshot():
 return {t:hashlib.sha256(repr(sorted(repr(r) for r in conn.execute('SELECT * FROM '+q(t)))).encode()).hexdigest() for t in existing}
before=snapshot(); s=schema(); fk=conn.execute('PRAGMA foreign_key_check').fetchall()
# Establish exact expected schema independently of any existing target tables.
expected=sqlite3.connect(':memory:')
expected.execute('CREATE TABLE intap_artifacts (id TEXT PRIMARY KEY)')
sql='\\n'.join(Path(p).read_text() for p in sys.argv[2:])
expected.executescript(sql)
conn.executescript(sql)
assert before==snapshot()
assert [r for r in schema() if r[2] not in targets]==[r for r in s if r[2] not in targets]
assert conn.execute('PRAGMA foreign_key_check').fetchall()==fk
assert conn.execute('PRAGMA integrity_check').fetchone()==('ok',)
def kit(db):
 return [{'name':r[0],'sql':r[1]} for r in db.execute("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name") if r[0] in targets]
assert len(kit(conn))==4
print(json.dumps({'expected':kit(expected),'actual':kit(conn),'existingTables':len(existing)}))
`;
async function main(){
 process.umask(0o077);
 need(process.argv[2]==='--deploy'&&process.version==='v22.12.0','modo/Node requerido');
 need(process.env.INTAP_PRODUCTION_APPROVAL==='SÍ'&&process.env.INTAP_APPROVED_COMMIT===C,'autorización exacta ausente');
 need(!existsSync(marker),'intento anterior: reconciliar, no repetir');
 need(git('remote','get-url','github')==='https://github.com/pgcsoluciones/intap-link.git','remoto incorrecto');
 mainHead();need(git('rev-parse',C+'^{tree}')===TREE,'tree candidato incorrecto');
 need(eq(git('diff','--name-only',BASE,C).split('\n').sort(),delta),'delta fuera del contrato');
 git('diff','--check',BASE,C);need(git('status','--porcelain')==='','checkout original no limpio');
 git('diff','--exit-code','HEAD',C,'--','package.json','package-lock.json','app/package.json','web/package.json','api/package.json');
 need(run('gh',['variable','get','INTAP_APPROVED_COMMIT','--repo','pgcsoluciones/intap-link'])===C,'variable GitHub distinta');
 const ci=JSON.parse(run('gh',['run','view','48380848204','--repo','pgcsoluciones/intap-link','--json','headSha,conclusion,status']));
 need(ci.headSha===C&&ci.conclusion==='success'&&ci.status==='completed','CI main no acreditada');
 need(existsSync(w),'Wrangler local ausente');
 mkdirSync(logs,{recursive:true,mode:0o700});const disk=statfsSync(logs);need(disk.bavail*disk.bsize>=5*1024**3,'espacio menor a 5 GiB');
 dir=mkdtempSync(join(logs,'kawlink-kit-r04-production-'));source=join(dir,'source');console.log('RECIBOS='+dir);
 const cf=auth(), old=cf(vp(OLD));verifyOld(old);
 const qa=JSON.parse(readFileSync(join(logs,'kawlink-kit-r04-'+C,'activation-pass.json'),'utf8'));
 need(qa.result==='KAWLINK_KIT_R04_PREVIEW_PASS'&&qa.candidate===C&&qa.active===PREVIEW&&qa.appOrigin==='https://aa4d79a9.intap-web2.pages.dev'&&qa.webOrigin==='https://46839bfa.intap-link.pages.dev'&&qa.moduleSha256==='c4c6e833a7d994d830ae0ea771de6417580928b5a055618fa6334dc13568b857','recibo Preview distinto');
 const pvpath='/workers/workers/intap-api-preview/versions/'+PREVIEW+'?include=modules', pv=cf(pvpath);
 need(pv.id===PREVIEW&&pv.modules?.length===1&&sha(Buffer.from(pv.modules[0].content_base64,'base64'))===qa.moduleSha256&&binding(pv,'APP_PAGES_ORIGIN')?.text===qa.appOrigin&&binding(pv,'WEB_PAGES_ORIGIN')?.text===qa.webOrigin&&binding(pv,'DB')?.id==='e9f46214-623f-48da-af13-74198e12b222'&&binding(pv,'BUCKET')?.bucket_name==='intap-r2-preview','Preview distinto');
 const previewDeployment=active(cf,'intap-api-preview',PREVIEW);
 function verifyPreview(){
  need(active(cf,'intap-api-preview',PREVIEW)===previewDeployment,'tráfico Preview cambió');
  for(const [host,route,hashes] of [[PA,'/admin/login',qa.assets],[PW,'/',qa.webAssets]]){
   const html=curl(host+route).toString();
   for(const [path,hash] of Object.entries(hashes))need(html.includes(path)&&sha(curl(host+path))===hash,'bundle Preview cambió');
  }
 }
 function protect(worker=OLD,app=PROD.app,web=PROD.web){
  active(cf,WORKER,worker);
  for(const [n,id] of [['intap-web2',app],['intap-link',web]]){
   const p=cf(pp(n));need(p.name===n&&p.production_branch==='main'&&p.canonical_deployment?.id===id&&p.source?.config?.production_deployments_enabled===false,'Pages protegido cambió '+n);
  }
  verifyPreview();
 }
 function smoke(){
  need(JSON.parse(curl(API+'/api/health').toString()).ok===true,'API salud falló');
  for(const path of ['/api/v1/me/intapcard/accounts','/api/v1/me/home-route','/api/v1/me/intapcard/active-account'])need(run('curl',['-4','-sS','--max-time','30','-o','/dev/null','-w','%{http_code}',APP+path])==='401','autoridad sin sesión '+path);
  for(const url of [WEB+'/novi',WEB+'/sitemap.xml',WEB+'/api/v1/public/profiles/novi'])need(curl(url).length>0,'Web smoke falló');
 }
 const oldApp=served(APP),oldWeb=served(WEB,'/');
 need(eq(oldApp,served('https://'+PROD.app.slice(0,8)+'.intap-web2.pages.dev'))&&eq(oldWeb,served('https://'+PROD.web.slice(0,8)+'.intap-link.pages.dev','/')),'Producción frontdoor distinto');
 protect();smoke();
 const db=cf('/d1/database/'+DB);need(db.uuid===DB&&db.name==='intap_db','D1 producción no acreditada');
 const before=normalizeSchema(query(cf,schemaSql));
 save('baseline.json',{candidate:C,production:PROD,preview:PREVIEW,oldApp,oldWeb,before,apiSha:sha(Buffer.from(old.modules[0].content_base64,'base64'))});
 run('git',['worktree','add','--detach',source,C]);
 for(const rel of ['node_modules','app/node_modules','web/node_modules','api/node_modules']){const a=join(root,rel),b=join(source,rel);if(existsSync(a)&&!existsSync(b))symlinkSync(a,b,'dir')}
 checkSource();
 console.log(run('python3',['scripts/production_approval_guard.py'],source,'approval.log',{INTAP_ENFORCE_PRODUCTION_APPROVAL:'1'}));
 run('node',['scripts/test-kaw-kit-destinations.mjs'],source,'kit-test.log');
 run('python3',['scripts/test-kaw-kit-schema.py'],source,'kit-schema-test.log');
 console.log('BUILD App, Web y API producción');
 const buildEnv={VITE_API_URL:API,VITE_APP_URL:APP,VITE_WEB_URL:WEB,VITE_PUBLIC_ORIGIN:WEB,VITE_ENVIRONMENT:'production'};
 function build(n){
  run('npm',['run','build','-w',n],source,n+'-build.log',buildEnv);
  run(w,['pages','functions','build','functions','--outfile',join(dir,n+'-functions.bundle'),'--output-routes-path',join(dir,n+'-functions-routes.json'),'--build-output-directory',n+'/dist'],source,n+'-functions-build.log');
  const dist=join(source,n,'dist'),files=manifestFiles(dist),e=entry(readFileSync(join(dist,'index.html'),'utf8')),local={entry:e,sha:files[e.slice(1)]};
  need(local.sha,'artefacto vacío '+n);return {dist,files,local}
 }
 const a=build('app'),b=build('web'),manifest=JSON.parse(readFileSync(join(a.dist,'manifest.webmanifest'),'utf8'));
 need(a.local.sha!==oldApp.sha&&Object.keys(a.files).some(n=>n.startsWith('assets/')&&n.endsWith('.js')&&readFileSync(join(a.dist,n),'utf8').includes(API)),'App nuevo/entorno no acreditado');
 need(manifest.id==='/admin/free/home'&&manifest.start_url==='/admin/home?source=pwa','inicio PWA cambió');
 const config=join(dir,'build-only.json'),form=join(dir,'api-compiled-form.private.bin');
 save('build-only.json',{name:WORKER,main:join(source,'api/src/preview-free-entry.ts'),compatibility_date:old.compatibility_date.slice(0,10),compatibility_flags:old.compatibility_flags||[]});
 run(w,['versions','upload','--dry-run','--config',config,'--outdir',join(dir,'api-bundle'),'--outfile',form],source,'api-build.log');
 const bytes=readFileSync(form),boundary=bytes.subarray(0,bytes.indexOf('\r\n')).toString().slice(2);
 const parts=await new Response(bytes,{headers:{'content-type':'multipart/form-data; boundary='+boundary}}).formData(),metadata=JSON.parse(String(parts.get('metadata'))),mods=[];
 for(const [name,file] of parts)if(name!=='metadata'){need(typeof file!=='string','parte inesperada');mods.push({name,content_type:file.type,content_base64:Buffer.from(await file.arrayBuffer()).toString('base64')})}
 need(metadata.main_module===old.main_module&&mods.length===1&&mods[0].name===old.main_module&&sha(Buffer.from(mods[0].content_base64,'base64'))!==sha(Buffer.from(old.modules[0].content_base64,'base64')),'módulo candidato no acreditado');
 save('api-modules.private.json',mods);save('prepared.json',{candidate:C,app:a.local,web:b.local,appFiles:a.files,webFiles:b.files,apiSha:sha(Buffer.from(mods[0].content_base64,'base64'))});
 const cfg=join(source,'api/wrangler.toml'),toml=readFileSync(cfg,'utf8');
 need(toml.includes('name = "intap-api"')&&toml.includes('database_name = "intap_db"')&&toml.includes('database_id = "'+DB+'"'),'config D1 incorrecta');
 checkSource();mainHead();protect();need(eq(before,normalizeSchema(query(cf,schemaSql))),'esquema cambió durante build');
 const backup=join(dir,'intap_db.sql');console.log('EXPORT D1 producción (privado)');
 run(w,['d1','export','intap_db','--remote','--config',cfg,'--output',backup],source,'backup.private.log');
 need(existsSync(backup)&&readFileSync(backup).length>0,'backup vacío');
 save('restore-rehearsal.py',restorePy);
 const rehearsal=JSON.parse(run('python3',[join(dir,'restore-rehearsal.py'),backup,...paths.map(path=>join(source,path))],source,'restore.log'));
 const expected=normalizeSchema(rehearsal.expected);
 need(eq(expected,normalizeSchema(rehearsal.actual))&&before.every(row=>expected.some(target=>eq(row,target))),'esquema existente incompatible');
 save('backup-receipt.json',{db:DB,sha:sha(readFileSync(backup)),candidate:C,expected,existingTables:rehearsal.existingTables});
 console.log('BACKUP_RESTORE_AND_ADDITIVE_REHEARSAL_PASS');
 mainHead();protect();need(eq(before,normalizeSchema(query(cf,schemaSql)))&&eq(oldApp,served(APP))&&eq(oldWeb,served(WEB,'/')),'baseline cambió antes de escrituras');
 writeFileSync(marker,JSON.stringify({dir,candidate:C,db:DB,rollback:PROD,started:new Date().toISOString()}),{flag:'wx',mode:0o600});
 journal('d1-attempt');
 save('approved.sql',paths.map(path=>readFileSync(join(source,path),'utf8')).join('\n'));
 if(!eq(before,expected))run(w,['d1','execute','intap_db','--remote','--config',cfg,'--file',join(dir,'approved.sql'),'--yes','--json'],source,'d1-apply.private.log');
 need(eq(expected,normalizeSchema(query(cf,schemaSql))),'esquema posterior distinto');
 journal('d1-pass',{expected});console.log('D1_KIT_ADDITIVE_MIGRATIONS_PASS');
 mainHead();protect();
 journal('worker-upload-attempt');const v=cf('/workers/workers/'+WORKER+'/versions?deploy=false','POST',payload(old,mods));
 need(v?.id&&v.id!==OLD,'versión inactiva no acreditada');journal('worker-upload-response',{id:v.id});
 verifyNew(old,cf(vp(v.id)),mods,v.id);journal('worker-inactive-pass',{id:v.id});console.log('API_PRODUCTION_INACTIVE_PASS',v.id);
 mainHead();protect();
 journal('worker-activation-attempt',{id:v.id});cf(dp(WORKER),'POST',{strategy:'percentage',versions:[{version_id:v.id,percentage:100}]});
 for(let i=0;i<12;i++){try{protect(v.id);smoke();break}catch(e){if(i===11)throw e;await new Promise(r=>setTimeout(r,5000))}}
 verifyNew(old,cf(vp(v.id)),mods,v.id);journal('worker-active-pass',{id:v.id});console.log('API_PRODUCTION_PASS',v.id);
 async function deploy(n,project,artifact,host,route,oldId){
  checkSource();mainHead();need(eq(artifact.files,manifestFiles(artifact.dist)),'artefacto alterado '+n);journal(n+'-attempt',{oldId,local:artifact.local});
  const out=run(w,['pages','deploy',n+'/dist','--project-name',project,'--branch',BRANCH,'--commit-hash',C,'--commit-dirty=false'],source,n+'-production.log');
  need(out.includes('Uploading Functions bundle'),'Functions no acreditadas '+n);
  const urls=[...new Set(out.match(/https:\/\/[a-f0-9]{8,}\.[a-z0-9-]+\.pages\.dev/g)||[])].filter(u=>u.endsWith('.'+project+'.pages.dev'));need(urls.length===1,'URL Pages ambigua '+n);const origin=urls[0];
  let d;for(let i=0;i<12;i++){try{const p=cf(pp(project)),id=p.canonical_deployment?.id;need(id&&id!==oldId,'propagación pendiente');const x=cf(pp(project)+'/deployments/'+id);need(x.environment==='production'&&x.latest_stage?.status==='success'&&x.uses_functions===true&&x.deployment_trigger?.metadata?.branch===BRANCH&&x.deployment_trigger?.metadata?.commit_hash===C&&x.url===origin&&origin==='https://'+id.slice(0,8)+'.'+project+'.pages.dev','deployment distinto');need(eq(artifact.local,served(origin,route))&&eq(artifact.local,served(host,route)),'bytes servidos distintos');d=x;break}catch(e){if(i===11)throw e;await new Promise(r=>setTimeout(r,5000))}}
  journal(n+'-pass',{id:d.id,origin});console.log(n.toUpperCase()+'_PRODUCTION_PASS',d.id,origin);return d;
 }

 protect(v.id);const ad=await deploy('app','intap-web2',a,APP,'/admin/home?source=pwa',PROD.app);
 protect(v.id,ad.id);smoke();need(eq(oldWeb,served(WEB,'/')),'Web cambió antes de upload');
 const wd=await deploy('web','intap-link',b,WEB,'/',PROD.web);
 protect(v.id,ad.id,wd.id);smoke();verifyNew(old,cf(vp(v.id)),mods,v.id);
 need(eq(expected,normalizeSchema(query(cf,schemaSql)))&&eq(a.local,served(APP))&&eq(b.local,served(WEB,'/')),'verificación final distinta');
 save('production-pass.json',{result:'KAWLINK_KIT_R04_PRODUCTION_PASS',main:C,db:DB,worker:v.id,app:ad.id,web:wd.id,rollback:PROD,preview:PREVIEW,qa:'PENDING authenticated'});
 console.log('KAWLINK_KIT_R04_PRODUCTION_PASS',APP,WEB);
}
main().catch(e=>{console.error(String(e.message||'').startsWith('BLOCKED:')?e.message:'BLOCKED: '+e.name);console.error('FASE:',phase,'; NO REPETIR SI EXISTE MARCADOR');if(dir)console.error('EVIDENCIA:',dir);process.exitCode=1});
