#!/usr/bin/env node
// R4-REV-01: exact approved production SHA. Only two additive D1 statements, intap-api and intap-web2. No Web, Preview, secret, route, cron changes.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,mkdirSync,mkdtempSync,symlinkSync,statfsSync,readdirSync,lstatSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
const C='38ce1f8f7dbafb3689967d0777153b616aca3ee7', TREE='a254c7eefa5155debc45ee05b67edb80fe3918dc', MAIN=C, BASE='f1115b5d2d8f01a3d339682897c50840ed2b7aee', CANDIDATE='efcc5d732cbd5501762beaa954c11d5fb3081193';
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319', DB='3a2d724d-5938-4777-a63e-423bb41862c0', WORKER='intap-api', OLD='71f54726-8c83-4f0b-9ccd-b66520843a53';
const OLDAPP='https://0dcc7310.intap-web2.pages.dev', OLDWEB='https://d03097b3.intap-link.pages.dev', APP='https://app.intaprd.com', WEB='https://intaprd.com', API='https://api.intaprd.com';
const PREVIEW='ed1dc027-f5c4-4c2a-95f2-d4e365a62f89', PREVIEW_APP='ea60d9cc-4ecb-4196-98b9-af54178c17d8', PA='https://app.preview.intaprd.com', PW='https://preview.intaprd.com';
const PROD={api:'71f54726-8c83-4f0b-9ccd-b66520843a53',app:'0dcc7310-425d-4a00-bf6c-2c94b11ca06d',web:'d03097b3-5cc7-4aa7-8670-01d07dcfa17c'};
const BRANCH='main', TAG='R4-REV-01-PROD-'+C.slice(0,12);
const root=join(homedir(),'Desktop/intap-link-universal-bilingual-audit'), logs=join(homedir(),'intap-release-logs'), marker=join(logs,TAG+'.attempt.json'), w=join(root,'node_modules/.bin/wrangler');
const env={...process.env,CI:'true',WRANGLER_SEND_METRICS:'false',NODE_OPTIONS:'--dns-result-order=ipv4first'};
const runtime=['compatibility_date','compatibility_flags','limits','placement','cache_options','usage_model','exports'];
const tables=['profile_review_settings','sponsored_review_settings'];
const paths=['review-business-link.sql','review-business-sponsored.sql'].map(x=>'docs/releases/kawvo-r4-proposed-migrations/'+x);
const sql=tables.map(t=>"ALTER TABLE "+t+" ADD COLUMN google_review_business TEXT NOT NULL DEFAULT '';");
const delta=['api/src/reviews/external-google.ts','api/src/reviews/link-adapter.ts','api/src/reviews/sponsored-adapter.ts','app/src/components/admin/shared/GoogleReviewLinkEditor.tsx','app/src/components/admin/shared/ReviewsTenantPanel.tsx','docs/architecture/KAWVO_R4_REV_01_BUSINESS_NAME_2026-12-07.md',...paths,'scripts/test-kawvo-r4-google-search.mjs','scripts/test-kawvo-r4-reviews-core.mjs','scripts/test-kawvo-r4-reviews-integration.mjs','scripts/test-kawvo-r4-sponsored-reviews.mjs'].sort();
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
function protectedState(cf,api=OLD,app=PROD.app){
 for(const [n,id] of [['intap-web2',app],['intap-link',PROD.web]]){const p=cf(pp(n));need(p.name===n&&p.production_branch==='main'&&p.canonical_deployment?.id===id&&p.source?.config?.production_deployments_enabled===false,'Pages protegido cambió '+n)}
 const pv=cf('/workers/workers/intap-api-preview/versions/'+PREVIEW+'?include=modules');
 need(pv.id===PREVIEW&&binding(pv,'APP_PAGES_ORIGIN')?.text==='https://ea60d9cc.intap-web2.pages.dev'&&binding(pv,'WEB_PAGES_ORIGIN')?.text==='https://dfcb16fd.intap-link.pages.dev'&&binding(pv,'DB')?.id==='e9f46214-623f-48da-af13-74198e12b222','Preview aislado cambió');
 return {prod:active(cf,WORKER,api),preview:active(cf,'intap-api-preview',PREVIEW),app,web:PROD.web};
}
const binding=(v,n)=>v.bindings.find(b=>b.name===n);
function verifyOld(v){
 const previous=join(logs,'r4-production-release-588800b037ba'), prep=JSON.parse(readFileSync(join(previous,'prepared.json'),'utf8')), modulesFile=readFileSync(join(previous,'api-modules.private.json')), original=JSON.parse(modulesFile);
 need(prep.main==='588800b037baf3f86111bedf224bbc71da561f21'&&prep.apiModules===sha(modulesFile),'recibo API R4 alterado');
 need(v.id===OLD&&v.main_module==='preview-free-entry.js'&&v.modules?.length===1&&original.length===1&&v.modules[0].name===v.main_module&&original[0].name===v.main_module&&Buffer.from(v.modules[0].content_base64,'base64').equals(Buffer.from(original[0].content_base64,'base64')),'baseline código producción distinto');
 need(v.bindings?.length===35&&new Set(v.bindings.map(b=>b.name)).size===35,'bindings producción distintos');
 need(binding(v,'ENVIRONMENT')?.text==='production'&&binding(v,'DB')?.id===DB&&binding(v,'BUCKET')?.bucket_name==='intap-r2'&&binding(v,'AGENTS_DB')?.id==='93c7f5d9-7c44-454b-9e62-073322127c46','aislamiento producción no acreditado');
 need(binding(v,'GOOGLE_PLACES_API_KEY')?.type==='secret_text'&&binding(v,'GOOGLE_MAPS_EMBED_KEY')?.type==='secret_text'&&binding(v,'GOOGLE_REVIEWS_SEARCH_ENABLED')?.text==='1','Google producción no acreditado');
 need(!Object.keys(v.assets||{}).length&&!v.containers?.length&&!Object.keys(v.migrations||{}).length,'runtime adicional fuera de alcance');
}
function payload(old,mods){
 verifyOld(old);
 const out={main_module:old.main_module,modules:mods,bindings:old.bindings.map(({name})=>({name,type:'inherit',version_id:OLD})),annotations:{'workers/tag':TAG,'workers/message':'Owner authorized production exact SHA '+C+'; all bindings inherited; R4-REV-01'}};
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
function schema(cf){const db=cf('/d1/database/'+DB);need(db.uuid===DB&&db.name==='intap_db','D1 producción no acreditada');return tables.map(t=>{const cols=query(cf,'PRAGMA table_info('+t+')');need(cols.length>0,'tabla ausente '+t);return cols})}
function journal(p,extra={}){phase=p;save('journal-'+p+'.json',{candidate:C,phase:p,at:new Date().toISOString(),...extra})}
const restorePy=`import sqlite3,sys,hashlib
from pathlib import Path
p=Path(sys.argv[1]); conn=sqlite3.connect(':memory:')
conn.executescript(p.read_text())
assert conn.execute('PRAGMA integrity_check').fetchone()==('ok',)
tables=[r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
targets=['profile_review_settings','sponsored_review_settings']
assert all(t in tables for t in targets)
def q(n): return '"'+n.replace('"','""')+'"'
def cols(t): return [r[1] for r in conn.execute('PRAGMA table_info('+q(t)+')')]
oldcols={t:cols(t) for t in tables}
def snapshot():
 return {t:hashlib.sha256(repr(sorted(repr(r) for r in conn.execute('SELECT '+','.join(map(q,oldcols[t]))+' FROM '+q(t)))).encode()).hexdigest() for t in tables}
def schema():
 return conn.execute("SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name").fetchall()
before=snapshot(); s=schema(); fk=conn.execute('PRAGMA foreign_key_check').fetchall()
for t in targets:
 assert 'google_review_business' not in oldcols[t]
 conn.execute("ALTER TABLE "+t+" ADD COLUMN google_review_business TEXT NOT NULL DEFAULT ''")
 assert cols(t)==oldcols[t]+['google_review_business']
 assert conn.execute('SELECT COUNT(*) FROM '+t+" WHERE google_review_business <> '' OR google_review_business IS NULL").fetchone()==(0,)
assert before==snapshot()
assert [r for r in s if r[1] not in targets]==[r for r in schema() if r[1] not in targets]
assert conn.execute('PRAGMA foreign_key_check').fetchall()==fk
assert conn.execute('PRAGMA integrity_check').fetchone()==('ok',)
print('BACKUP_RESTORE_AND_ADDITIVE_REHEARSAL_PASS',len(tables),'tables; existing rows unchanged')
`;
async function main(){
 process.umask(0o077);need(process.argv[2]==='--deploy'&&process.version==='v22.12.0','modo/Node requerido');
 need(process.env.INTAP_PRODUCTION_APPROVAL==='SÍ'&&process.env.INTAP_APPROVED_COMMIT===C,'autorización exacta ausente');
 need(!existsSync(marker),'intento anterior: reconciliar, no repetir');
 need(git('remote','get-url','github')==='https://github.com/pgcsoluciones/intap-link.git','remoto incorrecto');
 mainHead();need(git('rev-parse',C+'^{tree}')===TREE&&git('rev-parse',CANDIDATE+'^{tree}')===TREE,'tree candidato incorrecto');
 need(eq(git('diff','--name-only',BASE,C).split('\n').sort(),delta),'delta fuera del contrato');
 git('diff','--check',BASE,C);need(git('status','--porcelain')==='','checkout original no limpio');
 git('diff','--exit-code','HEAD',C,'--','package.json','package-lock.json','app/package.json','web/package.json','api/package.json');
 need(existsSync(w),'Wrangler local ausente');mkdirSync(logs,{recursive:true,mode:0o700});const disk=statfsSync(logs);need(disk.bavail*disk.bsize>=5*1024**3,'espacio menor a 5 GiB');
 dir=mkdtempSync(join(logs,'r4-rev-01-production-'));source=join(dir,'source');console.log('EVIDENCIA PRIVADA:',dir);
 const cf=auth(), baseline=protectedState(cf,OLD), old=cf(vp(OLD));verifyOld(old);
 const oldApp=served(OLDAPP),oldWeb=served(OLDWEB,'/'), previewApp=served(PA),previewWeb=served(PW,'/');
 need(eq(oldApp,served(APP))&&eq(oldWeb,served(WEB,'/'))&&eq(previewApp,served('https://ea60d9cc.intap-web2.pages.dev'))&&eq(previewWeb,served('https://dfcb16fd.intap-link.pages.dev','/')),'frontdoor no coincide');
 const qa=JSON.parse(readFileSync(join(logs,'r4-rev-01-preview-1gQf0m','preview-pass.json'),'utf8'));
 need(qa.candidate===CANDIDATE&&qa.db==='e9f46214-623f-48da-af13-74198e12b222'&&qa.worker===PREVIEW&&qa.app===PREVIEW_APP&&qa.webUnchanged===true&&eq(qa.production,PROD),'recibo Preview no coincide');
 const unchanged=()=>need(eq(oldWeb,served(WEB,'/'))&&eq(previewApp,served(PA))&&eq(previewWeb,served(PW,'/')),'Web o Preview cambió');
 function smoke(){
  need(JSON.parse(curl(API+'/api/health').toString()).ok===true,'API salud falló');
  for(const path of ['/api/v1/me/intapcard/accounts','/api/v1/me/home-route','/api/v1/me/intapcard/active-account'])need(run('curl',['-4','-sS','--max-time','30','-o','/dev/null','-w','%{http_code}',APP+path])==='401','autoridad sin sesión '+path);
  for(const url of [WEB+'/novi',WEB+'/sitemap.xml',WEB+'/api/v1/public/profiles/novi'])need(curl(url).length>0,'Web smoke falló');
 }
 smoke();
 const catalog=()=>query(cf,"SELECT code,is_active,effects_json FROM modules WHERE code='reviews_google'");
 const cat=catalog();need(cat.length===1&&cat[0].code==='reviews_google'&&cat[0].is_active===1&&eq(JSON.parse(cat[0].effects_json),{includedPlans:['free','basic']}),'catálogo R4 distinto');
 const before=schema(cf);need(before.every(c=>!c.some(x=>x.name==='google_review_business')),'columna ya existe; reconciliar');
 save('baseline.json',{baseline,oldApp,oldWeb,before,worker:OLD,db:DB});console.log('PREVIEW_AND_PRODUCTION_BASELINE_PASS');
 run('git',['worktree','add','--detach',source,C]);
 for(const rel of ['node_modules','app/node_modules','web/node_modules','api/node_modules']){const a=join(root,rel),b=join(source,rel);if(existsSync(a)&&!existsSync(b))symlinkSync(a,b,'dir')}
 checkSource();
 // SQL exacta, fuera de la cadena automática de migraciones.
 for(let i=0;i<paths.length;i++){const content=readFileSync(join(source,paths[i]),'utf8').replace(/^--.*$/gm,'').trim();need(content===sql[i],'SQL no coincide '+paths[i])}
 console.log('BUILD App y API producción');
 console.log(run('python3',['scripts/production_approval_guard.py'],source,'approval.log',{INTAP_ENFORCE_PRODUCTION_APPROVAL:'1'}));
 run('node',['scripts/test-p0-home-entry.mjs'],source,'pwa-test.log');
 run('npm',['run','build','-w','app'],source,'app-build.log',{VITE_API_URL:API,VITE_APP_URL:APP,VITE_WEB_URL:WEB,VITE_PUBLIC_ORIGIN:WEB,VITE_ENVIRONMENT:'production'});
 run(w,['pages','functions','build','functions','--outfile',join(dir,'app-functions.bundle'),'--output-routes-path',join(dir,'app-functions-routes.json'),'--build-output-directory','app/dist'],source,'app-functions-build.log');
 const dist=join(source,'app/dist'), files=manifestFiles(dist), e=entry(readFileSync(join(dist,'index.html'),'utf8')), local={entry:e,sha:sha(readFileSync(join(dist,e.slice(1))))};
 need(local.sha!==oldApp.sha&&Object.keys(files).some(n=>n.startsWith('assets/')&&n.endsWith('.js')&&readFileSync(join(dist,n),'utf8').includes(API)),'App nuevo/entorno no acreditado');
 const manifest=JSON.parse(readFileSync(join(dist,'manifest.webmanifest'),'utf8'));need(manifest.id==='/admin/free/home'&&manifest.start_url==='/admin/home?source=pwa','inicio PWA cambió');
 const config=join(dir,'build-only.json'), form=join(dir,'api-compiled-form.private.bin');
 save('build-only.json',{name:WORKER,main:join(source,'api/src/preview-free-entry.ts'),compatibility_date:old.compatibility_date.slice(0,10),compatibility_flags:old.compatibility_flags||[]});
 run(w,['versions','upload','--dry-run','--config',config,'--outdir',join(dir,'api-bundle'),'--outfile',form],source,'api-build.log');
 const bytes=readFileSync(form),boundary=bytes.subarray(0,bytes.indexOf('\r\n')).toString().slice(2);
 const parts=await new Response(bytes,{headers:{'content-type':'multipart/form-data; boundary='+boundary}}).formData(), metadata=JSON.parse(String(parts.get('metadata'))), mods=[];
 for(const [name,file] of parts)if(name!=='metadata'){need(typeof file!=='string','parte inesperada');mods.push({name,content_type:file.type,content_base64:Buffer.from(await file.arrayBuffer()).toString('base64')})}
 need(metadata.main_module===old.main_module&&mods.length===1&&mods[0].name===old.main_module&&sha(Buffer.from(mods[0].content_base64,'base64'))!==sha(Buffer.from(old.modules[0].content_base64,'base64')),'módulo candidato no acreditado');
 save('api-modules.private.json',mods);save('prepared.json',{candidate:C,local,files,apiSha:sha(Buffer.from(mods[0].content_base64,'base64'))});
 checkSource();mainHead();need(eq(baseline,protectedState(cf,OLD))&&eq(before,schema(cf)),'baseline cambió durante build');
 const cfg=join(source,'api/wrangler.toml'), toml=readFileSync(cfg,'utf8');need(toml.includes('name = "intap-api"')&&toml.includes('database_name = "intap_db"')&&toml.includes('database_id = "'+DB+'"'),'config D1 incorrecta');
 const backup=join(dir,'intap_db.sql');console.log('EXPORT D1 producción (privado)');
 run(w,['d1','export','intap_db','--remote','--config',cfg,'--output',backup],source,'backup.private.log');
 need(existsSync(backup)&&readFileSync(backup).length>0,'backup vacío');
 save('restore-rehearsal.py',restorePy);console.log(run('python3',[join(dir,'restore-rehearsal.py'),backup],source,'restore.log'));
 save('backup-receipt.json',{db:DB,sha:sha(readFileSync(backup)),candidate:C});
 mainHead();unchanged();need(eq(baseline,protectedState(cf,OLD))&&eq(before,schema(cf)),'baseline cambió antes de escrituras');
 writeFileSync(marker,JSON.stringify({dir,candidate:C,db:DB,rollback:{worker:OLD,app:PROD.app},started:new Date().toISOString()}),{flag:'wx',mode:0o600});
 journal('d1-attempt');save('approved.sql',sql.join('\n')+'\n');
 run(w,['d1','execute','intap_db','--remote','--config',cfg,'--file',join(dir,'approved.sql'),'--yes','--json'],source,'d1-apply.private.log');
 const after=schema(cf);
 for(let i=0;i<tables.length;i++){const tail=after[i].at(-1);need(eq(after[i].slice(0,-1),before[i])&&tail.name==='google_review_business'&&tail.type==='TEXT'&&Number(tail.notnull)===1&&tail.dflt_value==="''",'esquema posterior distinto '+tables[i])}
 journal('d1-pass',{after});console.log('D1_PRODUCTION_TWO_ADDITIVE_MIGRATIONS_PASS');
 mainHead();need(eq(baseline,protectedState(cf,OLD)),'tráfico cambiado');unchanged();
 journal('worker-upload-attempt');const v=cf('/workers/workers/'+WORKER+'/versions?deploy=false','POST',payload(old,mods));
 need(v?.id&&v.id!==OLD,'version inactiva no acreditada');verifyNew(old,cf(vp(v.id)),mods,v.id);journal('worker-inactive-pass',{id:v.id});
 console.log('API_PRODUCTION_INACTIVE_PASS',v.id);
 mainHead();need(eq(baseline,protectedState(cf,OLD)),'tráfico cambió antes de activar');
 journal('worker-activation-attempt',{id:v.id});cf(dp(WORKER),'POST',{strategy:'percentage',versions:[{version_id:v.id,percentage:100}]});
 let apiState;
 for(let i=0;i<12;i++){try{apiState=protectedState(cf,v.id);smoke();unchanged();break}catch(e){if(i===11)throw e;await new Promise(r=>setTimeout(r,5000))}}
 verifyNew(old,cf(vp(v.id)),mods,v.id);journal('worker-active-pass',{id:v.id});console.log('API_PRODUCTION_PASS',v.id);
 checkSource();mainHead();need(eq(apiState,protectedState(cf,v.id))&&eq(files,manifestFiles(dist))&&eq(oldApp,served(APP)),'baseline App cambió antes de upload');unchanged();
 journal('pages-attempt',{local});
 const output=run(w,['pages','deploy','app/dist','--project-name','intap-web2','--branch',BRANCH,'--commit-hash',C,'--commit-dirty=false'],source,'pages-production.log');
 need(output.includes('Uploading Functions bundle'),'Functions no acreditadas');
 const urls=[...new Set(output.match(/https:\/\/[a-f0-9]{8,}\.intap-web2\.pages\.dev/g)||[])];need(urls.length===1,'URL Pages ambigua');const origin=urls[0];
 let deployment;
 for(let i=0;i<12;i++){
  try{
   const p=cf(pp('intap-web2')),id=p.canonical_deployment?.id;need(id&&id!==PROD.app,'propagación App pendiente');
   const d=cf(pp('intap-web2')+'/deployments/'+id);
   need(d?.environment==='production'&&d.latest_stage?.status==='success'&&d.uses_functions===true&&d.deployment_trigger?.metadata?.branch===BRANCH&&d.deployment_trigger?.metadata?.commit_hash===C&&d.url===origin&&origin==='https://'+d.id.slice(0,8)+'.intap-web2.pages.dev','App producción no acreditada');
   need(eq(local,served(origin))&&eq(local,served(APP)),'bytes App distintos');protectedState(cf,v.id,d.id);deployment=d;break;
  }catch(e){if(i===11)throw e;await new Promise(r=>setTimeout(r,5000))}
 }
 need(deployment,'App no acreditada');journal('pages-pass',{id:deployment.id,origin,local});
 console.log('APP_PRODUCTION_PASS',deployment.id,origin);
 unchanged();smoke();need(eq(after,schema(cf))&&eq(cat,catalog()),'esquema o catálogo final cambió');verifyNew(old,cf(vp(v.id)),mods,v.id);
 const final=protectedState(cf,v.id,deployment.id);need(final.preview===baseline.preview&&final.web===baseline.web&&final.prod===apiState.prod,'tráfico protegido cambió');
 save('production-pass.json',{main:C,candidate:CANDIDATE,db:DB,worker:v.id,app:deployment.id,origin,rollback:{worker:OLD,app:PROD.app},web:PROD.web,preview:PREVIEW,webUnchanged:true,previewUnchanged:true,qa:'PENDING authenticated'});
 console.log('R4_REV_01_PRODUCTION_PASS',APP);console.log('WEB_AND_PREVIEW_UNCHANGED; QA PRODUCTIVO PENDIENTE');
}
main().catch(e=>{console.error(String(e.message||'').startsWith('BLOCKED:')?e.message:'BLOCKED: '+e.name);console.error('FASE:',phase,'; NO REPETIR SI EXISTE MARCADOR');if(dir)console.error('EVIDENCIA:',dir);process.exitCode=1});
