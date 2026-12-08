#!/usr/bin/env node
// R4-REV-03: App and Web Preview only; preserve API bytes and all other bindings.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,mkdirSync,mkdtempSync,symlinkSync,statfsSync,readdirSync,lstatSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
const C='b536cdcde43bfcdb1b784ff986efea779c7a6271', TREE='66d48d6139440850ac09f6e39787a852f5855cd0', MAIN='38ce1f8f7dbafb3689967d0777153b616aca3ee7';
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319', DB='e9f46214-623f-48da-af13-74198e12b222', WORKER='intap-api-preview', OLD='56dcfd56-34bd-40c4-9c7a-70dd2740bf46';
let OLDAPP; const OLDWEB='https://dfcb16fd.intap-link.pages.dev', APP='https://app.preview.intaprd.com', WEB='https://preview.intaprd.com';
const PROD={api:'0b11246c-a1f5-4f54-bd82-75df0d98e836',app:'d3fdd001-03c7-4d17-ba58-13cbd8d0d4dc',web:'d03097b3-5cc7-4aa7-8670-01d07dcfa17c'};
const BRANCH='r4-rev-03-preview-2026-12-08', TAG='R4-REV-03-'+C.slice(0,12);
const root=join(homedir(),'Desktop/intap-link-universal-bilingual-audit'), logs=join(homedir(),'intap-release-logs'), marker=join(logs,TAG+'.attempt.json'), w=join(root,'node_modules/.bin/wrangler');
const env={...process.env,CI:'true',WRANGLER_SEND_METRICS:'false',NODE_OPTIONS:'--dns-result-order=ipv4first'};
const runtime=['compatibility_date','compatibility_flags','limits','placement','cache_options','usage_model','exports'];
const delta=['app/src/components/admin/free/FreeAccount.tsx','app/src/components/admin/shared/ReviewsTenantPanel.tsx','app/src/components/admin/shared/useProfileQrDownload.tsx','docs/architecture/KAWVO_R4_REV_02_QR_REUSE_2026-12-08.md','scripts/test-kawvo-r4-review-placement.mjs','shared/qr-file-delivery.ts','web/src/components/shared/ProfileQrModal.tsx','docs/architecture/KAWVO_R4_REV_03_QR_DELIVERY_2026-12-08.md'].sort();
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const prevFolder=join(logs,'r4-rev-01-preview-1gQf0m'), prodFolder=join(logs,'r4-rev-01-production-L37bNM');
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
function protectedState(cf,preview){
 for(const [n,id] of [['intap-web2',PROD.app],['intap-link',PROD.web]]){const p=cf(pp(n));need(p.name===n&&p.production_branch==='main'&&p.canonical_deployment?.id===id&&p.source?.config?.production_deployments_enabled===false,'Pages protegido cambió '+n)}
 return {prod:active(cf,'intap-api',PROD.api),preview:active(cf,WORKER,preview),...PROD};
}
const binding=(v,n)=>v.bindings.find(b=>b.name===n);
function verifyOld(v){
 const matches=readdirSync(logs).filter(n=>n.startsWith('r4-rev-02-preview-')).map(n=>join(logs,n,'preview-pass.json')).filter(existsSync).map(read).filter(r=>r.candidate==='b9cd8f224bbfcc0dbab53a720286239c05a5887d'&&r.worker===OLD);
 need(matches.length===1,'recibo REV02 no único');const latest=matches[0];
 need(latest.apiBytesUnchanged===true&&latest.d1Untouched===true&&latest.webUnchanged===true&&latest.origin==='https://'+latest.app.slice(0,8)+'.intap-web2.pages.dev','recibo REV02 inválido');OLDAPP=latest.origin;
 const receipt=read(join(prevFolder,'preview-pass.json')), prep=read(join(prevFolder,'prepared.json')), mods=read(join(prevFolder,'api-modules.private.json'));
 need(receipt.candidate==='efcc5d732cbd5501762beaa954c11d5fb3081193'&&receipt.worker==='ed1dc027-f5c4-4c2a-95f2-d4e365a62f89'&&receipt.app==='ea60d9cc-4ecb-4196-98b9-af54178c17d8'&&receipt.origin==='https://ea60d9cc.intap-web2.pages.dev'&&receipt.webUnchanged===true,'recibo Preview anterior distinto');
 need(prep.candidate===receipt.candidate&&mods.length===1&&mods[0].name==='preview-frontdoor-entry.js'&&prep.apiSha===sha(Buffer.from(mods[0].content_base64,'base64')),'artefacto API anterior no acreditado');
 need(v.id===OLD&&v.main_module===mods[0].name&&v.modules?.length===1&&v.modules[0].name===v.main_module&&Buffer.from(v.modules[0].content_base64,'base64').equals(Buffer.from(mods[0].content_base64,'base64')),'baseline código Preview distinto');
 need(v.bindings?.length===39&&new Set(v.bindings.map(b=>b.name)).size===39,'bindings Preview distintos');
 need(binding(v,'ENVIRONMENT')?.text==='preview'&&binding(v,'DB')?.id===DB&&binding(v,'BUCKET')?.bucket_name==='intap-r2-preview'&&binding(v,'APP_PAGES_ORIGIN')?.text===OLDAPP&&binding(v,'WEB_PAGES_ORIGIN')?.text===OLDWEB,'aislamiento Preview no acreditado');
 need(!Object.keys(v.assets||{}).length&&!v.containers?.length&&!Object.keys(v.migrations||{}).length,'runtime adicional fuera de alcance');
 return mods;
}
function payload(old,mods,origin,webOrigin){
 verifyOld(old);
 const out={main_module:old.main_module,modules:mods,bindings:old.bindings.map(({name})=>name==='APP_PAGES_ORIGIN'?{name,type:'plain_text',text:origin}:name==='WEB_PAGES_ORIGIN'?{name,type:'plain_text',text:webOrigin}:{name,type:'inherit',version_id:OLD}),annotations:{'workers/tag':TAG,'workers/message':'Preview only; exact candidate '+C+'; all bindings inherited except App and Web Pages origins'}};
 for(const k of runtime)if(old[k]!=null)out[k]=old[k];return out;
}
function verifyNew(old,v,mods,origin,webOrigin,id){
 need(v.id===id&&v.annotations?.['workers/tag']===TAG&&v.main_module===old.main_module&&v.modules?.length===1&&v.modules[0].name===mods[0].name&&Buffer.from(v.modules[0].content_base64,'base64').equals(Buffer.from(mods[0].content_base64,'base64')),'bytes módulo nuevo distintos');
 need(binding(v,'APP_PAGES_ORIGIN')?.type==='plain_text'&&binding(v,'APP_PAGES_ORIGIN')?.text===origin,'puntero App distinto');
 need(binding(v,'WEB_PAGES_ORIGIN')?.type==='plain_text'&&binding(v,'WEB_PAGES_ORIGIN')?.text===webOrigin,'puntero Web distinto');
 const order=x=>x.bindings.filter(b=>!['APP_PAGES_ORIGIN','WEB_PAGES_ORIGIN'].includes(b.name)).sort((a,b)=>a.name.localeCompare(b.name));
 need(v.bindings.length===39&&eq(order(old),order(v)),'bindings heredados cambiaron');
 for(const k of runtime)need(eq(old[k]??(k==='compatibility_flags'?[]:null),v[k]??(k==='compatibility_flags'?[]:null)),'runtime cambió '+k);
}
function curl(url){try{return execFileSync('curl',['-4','-fsS','--connect-timeout','10','--max-time','60',url],{stdio:['ignore','pipe','pipe'],maxBuffer:64*1024*1024})}catch{throw Error('BLOCKED: lectura HTTP '+new URL(url).origin)}}
function entry(html){const m=html.match(/\/assets\/index-[A-Za-z0-9_-]+\.js/);need(m,'entry no identificado');return m[0]}
function served(origin,route='/admin/home?source=pwa'){const e=entry(curl(origin+route).toString());return {entry:e,sha:sha(curl(origin+e))}}
function manifestFiles(folder){
 const result={};
 function walk(rel=''){for(const n of readdirSync(join(folder,rel)).sort()){const r=rel?rel+'/'+n:n,p=join(folder,r),st=lstatSync(p);need(!st.isSymbolicLink(),'symlink dist');if(st.isDirectory())walk(r);else{need(st.isFile(),'archivo dist especial');result[r]=sha(readFileSync(p))}}}
 walk();need(Object.keys(result).length>0,'dist vacío');return result;
}
function journal(p,extra={}){phase=p;save('journal-'+p+'.json',{candidate:C,phase:p,at:new Date().toISOString(),...extra})}
async function main(){
 process.umask(0o077);need(process.argv[2]==='--deploy-preview'&&process.version==='v22.12.0','modo/Node requerido');
 need(!existsSync(marker),'intento anterior: reconciliar, no repetir');
 need(git('remote','get-url','github')==='https://github.com/pgcsoluciones/intap-link.git','remoto incorrecto');
 mainHead();need(git('rev-parse',C+'^{tree}')===TREE,'tree candidato incorrecto');
 need(eq(git('diff','--name-only',MAIN,C).split('\n').sort(),delta),'delta fuera del contrato');
 git('diff','--check',MAIN,C);need(git('status','--porcelain')==='','checkout original no limpio');
 git('diff','--exit-code','HEAD',C,'--','package.json','package-lock.json','app/package.json','web/package.json','api/package.json');
 need(existsSync(w),'Wrangler local ausente');mkdirSync(logs,{recursive:true,mode:0o700});const disk=statfsSync(logs);need(disk.bavail*disk.bsize>=5*1024**3,'espacio menor a 5 GiB');
 dir=mkdtempSync(join(logs,'r4-rev-03-preview-'));source=join(dir,'source');console.log('EVIDENCIA PRIVADA:',dir);
 const cf=auth(), baseline=protectedState(cf,OLD), old=cf(vp(OLD)), mods=verifyOld(old);
 const prodReceipt=read(join(prodFolder,'production-pass.json'));
 need(prodReceipt.main===MAIN&&prodReceipt.worker===PROD.api&&prodReceipt.app===PROD.app&&prodReceipt.web===PROD.web&&prodReceipt.preview==='ed1dc027-f5c4-4c2a-95f2-d4e365a62f89'&&prodReceipt.webUnchanged===true&&prodReceipt.previewUnchanged===true,'recibo producción anterior distinto');
 const oldApp=served(OLDAPP),oldWeb=served(OLDWEB,'/'),prodApp=served('https://app.intaprd.com'),prodWeb=served('https://intaprd.com','/');
 need(eq(oldApp,served(APP))&&eq(oldWeb,served(WEB,'/'))&&eq(prodApp,served('https://'+PROD.app.slice(0,8)+'.intap-web2.pages.dev'))&&eq(prodWeb,served('https://'+PROD.web.slice(0,8)+'.intap-link.pages.dev','/')),'frontdoor no coincide');
 function protectedHttp(){need(eq(prodApp,served('https://app.intaprd.com'))&&eq(prodWeb,served('https://intaprd.com','/')),'Web o producción cambió')}
 save('baseline.json',{candidate:C,baseline,oldApp,oldWeb,prodApp,prodWeb,apiModuleSha:sha(Buffer.from(mods[0].content_base64,'base64')),rollback:OLD});
 console.log('PREVIEW_AND_PRODUCTION_BASELINE_PASS');
 run('git',['worktree','add','--detach',source,C]);
 for(const rel of ['node_modules','app/node_modules','web/node_modules','api/node_modules']){const a=join(root,rel),b=join(source,rel);if(existsSync(a)&&!existsSync(b))symlinkSync(a,b,'dir')}
 checkSource();
 console.log('BUILD App and Web Preview');
 console.log(run('node',['scripts/test-kawvo-r4-review-placement.mjs'],source,'reviews-test.log'));
 console.log(run('node',['scripts/test-p0-home-entry.mjs'],source,'pwa-test.log'));
 run('npm',['run','build:preview','-w','app'],source,'app-build.log');
 run(w,['pages','functions','build','functions','--outfile',join(dir,'app-functions.bundle'),'--output-routes-path',join(dir,'app-functions-routes.json'),'--build-output-directory','app/dist'],source,'app-functions-build.log');
 run('npm',['run','build:preview','-w','web'],source,'web-build.log');
 run(w,['pages','functions','build','functions','--outfile',join(dir,'web-functions.bundle'),'--output-routes-path',join(dir,'web-functions-routes.json'),'--build-output-directory','web/dist'],source,'web-functions-build.log');
 const webDist=join(source,'web/dist'),webFiles=manifestFiles(webDist),we=entry(readFileSync(join(webDist,'index.html'),'utf8')),webLocal={entry:we,sha:webFiles[we.slice(1)]};
 need(webLocal.sha&&webLocal.sha!==oldWeb.sha,'Web nuevo no acreditado');
 const dist=join(source,'app/dist'), files=manifestFiles(dist), e=entry(readFileSync(join(dist,'index.html'),'utf8')), local={entry:e,sha:files[e.slice(1)]};
 need(local.sha&&local.sha!==oldApp.sha,'App nuevo no acreditado');
 const manifest=read(join(dist,'manifest.webmanifest'));need(manifest.id==='/admin/free/home'&&manifest.start_url==='/admin/home?source=pwa','inicio PWA cambió');
 save('prepared.json',{candidate:C,local,files,webLocal,webFiles,apiSha:sha(Buffer.from(mods[0].content_base64,'base64')),functionsSha:sha(readFileSync(join(dir,'app-functions.bundle')))});
 checkSource();mainHead();need(eq(baseline,protectedState(cf,OLD))&&eq(oldApp,served(APP))&&eq(files,manifestFiles(dist))&&eq(webFiles,manifestFiles(webDist))&&eq(oldWeb,served(WEB,'/')),'baseline cambió durante build');protectedHttp();
 writeFileSync(marker,JSON.stringify({dir,candidate:C,rollback:{worker:OLD,app:OLDAPP,web:OLDWEB},started:new Date().toISOString()}),{flag:'wx',mode:0o600});
 console.log('APP_WEB_PREVIEW_PREFLIGHT_PASS; no D1 or API build');
 need(eq(baseline,protectedState(cf,OLD)),'tráfico cambiado');journal('pages-attempt',{local});
 const output=run(w,['pages','deploy','app/dist','--project-name','intap-web2','--branch',BRANCH,'--commit-hash',C,'--commit-dirty=false'],source,'pages-preview.log');
 need(output.includes('Uploading Functions bundle'),'Functions no acreditadas');
 const urls=[...new Set(output.match(/https:\/\/[a-f0-9]{8,}\.intap-web2\.pages\.dev/g)||[])];need(urls.length===1,'URL Pages ambigua');const origin=urls[0];
 let d;for(let i=0;i<12;i++){try{const found=cf(pp('intap-web2')+'/deployments?env=preview&per_page=25').find(x=>x.url===origin);if(found?.latest_stage?.status==='success'){d=found;break}}catch(e){if(i===11)throw e}await new Promise(r=>setTimeout(r,5000))}
 need(d?.environment==='preview'&&d.latest_stage?.status==='success'&&d.uses_functions===true&&d.deployment_trigger?.metadata?.branch===BRANCH&&d.deployment_trigger?.metadata?.commit_hash===C&&origin==='https://'+d.id.slice(0,8)+'.intap-web2.pages.dev','stage App no acreditado');
 need(eq(local,served(origin)),'bytes App Stage distintos');journal('pages-pass',{id:d.id,origin,local});console.log('APP_PREVIEW_STAGE_PASS',d.id,origin);
 need(eq(baseline,protectedState(cf,OLD))&&eq(oldApp,served(APP)),'frontdoor cambió');protectedHttp();mainHead();
 need(eq(oldWeb,served(WEB,'/'))&&eq(webFiles,manifestFiles(webDist)),'Web baseline o artefacto cambió');
 journal('web-pages-attempt',{webLocal});
 const webOutput=run(w,['pages','deploy','web/dist','--project-name','intap-link','--branch',BRANCH,'--commit-hash',C,'--commit-dirty=false'],source,'web-pages-preview.log');
 need(webOutput.includes('Uploading Functions bundle'),'Web Functions no acreditadas');
 const webUrls=[...new Set(webOutput.match(/https:\/\/[a-f0-9]{8,}\.intap-link\.pages\.dev/g)||[])];need(webUrls.length===1,'URL Web ambigua');const webOrigin=webUrls[0];
 let wd;for(let i=0;i<12;i++){const found=cf(pp('intap-link')+'/deployments?env=preview&per_page=25').find(x=>x.url===webOrigin);if(found?.latest_stage?.status==='success'){wd=found;break}await new Promise(r=>setTimeout(r,5000))}
 need(wd?.environment==='preview'&&wd.latest_stage?.status==='success'&&wd.uses_functions===true&&wd.deployment_trigger?.metadata?.branch===BRANCH&&wd.deployment_trigger?.metadata?.commit_hash===C&&webOrigin==='https://'+wd.id.slice(0,8)+'.intap-link.pages.dev','stage Web no acreditado');
 need(eq(webLocal,served(webOrigin,'/')),'bytes Web Stage distintos');journal('web-pages-pass',{id:wd.id,webOrigin,webLocal});
 need(eq(baseline,protectedState(cf,OLD))&&eq(oldApp,served(APP))&&eq(oldWeb,served(WEB,'/')),'frontdoor cambió');protectedHttp();mainHead();
 journal('worker-upload-attempt',{origin,webOrigin});const v=cf('/workers/workers/'+WORKER+'/versions?deploy=false','POST',payload(old,mods,origin,webOrigin));
 need(v?.id&&v.id!==OLD,'version inactiva no acreditada');verifyNew(old,cf(vp(v.id)),mods,origin,webOrigin,v.id);journal('worker-inactive-pass',{id:v.id,origin,webOrigin});
 console.log('APP_WEB_POINTER_INACTIVE_PASS; API bytes identical',v.id);
 mainHead();need(eq(baseline,protectedState(cf,OLD)),'tráfico cambió antes de activar');protectedHttp();need(eq(oldApp,served(APP))&&eq(oldWeb,served(WEB,'/')),'frontdoor cambió antes de activar');
 journal('worker-activation-attempt',{id:v.id});cf(dp(WORKER),'POST',{strategy:'percentage',versions:[{version_id:v.id,percentage:100}]});
 let pass=false;
 for(let i=0;i<12;i++){try{protectedState(cf,v.id);need(eq(local,served(APP))&&eq(webLocal,served(WEB,'/')),'frontdoor no actualizado');pass=true;break}catch(e){if(i===11)throw e;await new Promise(r=>setTimeout(r,5000))}}
 need(pass,'propagación no confirmada');verifyNew(old,cf(vp(v.id)),mods,origin,webOrigin,v.id);
 const health=JSON.parse(curl(APP+'/api/health').toString());need(health.ok===true,'API Preview health falló');
 for(const path of ['/api/v1/me/intapcard/accounts','/api/v1/me/home-route'])need(run('curl',['-4','-sS','--max-time','30','-o','/dev/null','-w','%{http_code}',APP+path])==='401','autoridad Preview sin sesión '+path);
 protectedHttp();const protectedAfter=protectedState(cf,v.id);
 need(protectedAfter.prod===baseline.prod,'deployment producción cambió');
 save('preview-pass.json',{candidate:C,worker:v.id,app:d.id,origin,web:wd.id,webOrigin,rollback:{worker:OLD,app:OLDAPP,web:OLDWEB},production:PROD,webUpdated:true,apiBytesUnchanged:true,d1Untouched:true,qa:'PENDING authenticated'});
 console.log('R4_REV_03_OFFICIAL_PREVIEW_PASS',APP);console.log('API_BYTES_D1_PRODUCTION_UNCHANGED; QA AUTENTICADO PENDIENTE');
}
main().catch(e=>{console.error(String(e.message||'').startsWith('BLOCKED:')?e.message:'BLOCKED: '+e.name);console.error('FASE:',phase,'; NO REPETIR SI EXISTE MARCADOR');if(dir)console.error('EVIDENCIA:',dir);process.exitCode=1});
