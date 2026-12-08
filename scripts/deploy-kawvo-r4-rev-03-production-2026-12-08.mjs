#!/usr/bin/env node
// R4-REV-03 production Pages only; no Worker or D1 writes.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,mkdirSync,mkdtempSync,symlinkSync,statfsSync,readdirSync,lstatSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
const C='d9b897447d8ca4e79aa7a3b83df04ae84ec9b0ca', TREE='66d48d6139440850ac09f6e39787a852f5855cd0', MAIN=C, BASE='38ce1f8f7dbafb3689967d0777153b616aca3ee7', CANDIDATE='b536cdcde43bfcdb1b784ff986efea779c7a6271';
const ACCOUNT='adf4d5ebb625fed2c32e38cef57a6319', DB='3a2d724d-5938-4777-a63e-423bb41862c0', WORKER='intap-api';
const APP='https://app.intaprd.com', WEB='https://intaprd.com', API='https://api.intaprd.com';
const PROD={api:'0b11246c-a1f5-4f54-bd82-75df0d98e836',app:'d3fdd001-03c7-4d17-ba58-13cbd8d0d4dc',web:'d03097b3-5cc7-4aa7-8670-01d07dcfa17c'};
const BRANCH='main', TAG='R4-REV-03-PROD-'+C.slice(0,12);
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
  need(method==='GET'&&body===undefined,'Cloudflare API read only'); const attempts=3;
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
 process.umask(0o077);
 need(process.argv[2]==='--deploy'&&process.version==='v22.12.0','modo/Node requerido');
 need(process.env.INTAP_PRODUCTION_APPROVAL==='SÍ'&&process.env.INTAP_APPROVED_COMMIT===C,'autorización exacta ausente');
 need(!existsSync(marker),'intento anterior: reconciliar, no repetir');
 need(git('remote','get-url','github')==='https://github.com/pgcsoluciones/intap-link.git','remoto incorrecto');
 mainHead();need(git('rev-parse',C+'^{tree}')===TREE&&git('rev-parse',CANDIDATE+'^{tree}')===TREE,'tree candidato incorrecto');
 need(eq(git('diff','--name-only',BASE,C).split('\n').sort(),delta),'delta fuera del contrato');
 git('diff','--check',BASE,C);need(git('status','--porcelain')==='','checkout original no limpio');
 git('diff','--exit-code','HEAD',C,'--','package.json','package-lock.json','app/package.json','web/package.json','api/package.json');
 need(run('gh',['variable','get','INTAP_APPROVED_COMMIT','--repo','pgcsoluciones/intap-link'])===C,'variable GitHub distinta');
 const ci=JSON.parse(run('gh',['run','view','48142594440','--repo','pgcsoluciones/intap-link','--json','headSha,conclusion,status']));
 need(ci.headSha===C&&ci.conclusion==='success'&&ci.status==='completed','CI Main no acreditada');
 need(existsSync(w),'Wrangler local ausente');mkdirSync(logs,{recursive:true,mode:0o700});const disk=statfsSync(logs);need(disk.bavail*disk.bsize>=5*1024**3,'espacio menor a 5 GiB');
 dir=mkdtempSync(join(logs,'r4-rev-03-production-'));source=join(dir,'source');console.log('EVIDENCIA PRIVADA:',dir);
 const qa=read(join(logs,'r4-rev-03-preview-xBuz7k','preview-pass.json')), prior=read(join(prodFolder,'production-pass.json'));
 need(qa.candidate===CANDIDATE&&qa.worker==='4dbda923-5ef2-4fa3-a3be-4b336e104c6a'&&qa.app==='9b292772-5ae5-4fd7-9dad-c3a4a51ed53e'&&qa.webUpdated===true&&qa.apiBytesUnchanged===true&&qa.d1Untouched===true&&eq(qa.production,PROD),'recibo Preview distinto');
 need(prior.main===BASE&&prior.worker===PROD.api&&prior.app===PROD.app&&prior.web===PROD.web,'recibo producción distinto');
 const cf=auth(), old=cf(vp(PROD.api)), mods=read(join(prodFolder,'api-modules.private.json')), prep=read(join(prodFolder,'prepared.json'));
 const binding=(v,n)=>v.bindings.find(b=>b.name===n);
 need(old.id===PROD.api&&old.modules?.length===1&&mods.length===1&&old.main_module===mods[0].name&&old.modules[0].name===mods[0].name&&Buffer.from(old.modules[0].content_base64,'base64').equals(Buffer.from(mods[0].content_base64,'base64'))&&prep.apiSha===sha(Buffer.from(mods[0].content_base64,'base64')),'API baseline distinto');
 need(old.bindings?.length===35&&binding(old,'ENVIRONMENT')?.text==='production'&&binding(old,'DB')?.id===DB&&binding(old,'BUCKET')?.bucket_name==='intap-r2','aislamiento producción distinto');
 const pvpath='/workers/workers/intap-api-preview/versions/'+qa.worker+'?include=modules', pv=cf(pvpath);
 need(binding(pv,'APP_PAGES_ORIGIN')?.text===qa.origin&&binding(pv,'WEB_PAGES_ORIGIN')?.text===qa.webOrigin&&binding(pv,'DB')?.id==='e9f46214-623f-48da-af13-74198e12b222','Preview distinto');
 const pa='https://app.preview.intaprd.com',pw='https://preview.intaprd.com',pah=served(pa),pwh=served(pw,'/');
 need(eq(pah,served(qa.origin))&&eq(pwh,served(qa.webOrigin,'/')),'Preview frontdoor distinto');
 const oldApp=served(APP),oldWeb=served(WEB,'/');
 need(eq(oldApp,served('https://'+PROD.app.slice(0,8)+'.intap-web2.pages.dev'))&&eq(oldWeb,served('https://'+PROD.web.slice(0,8)+'.intap-link.pages.dev','/')),'Producción frontdoor distinto');
 const workerState={prod:active(cf,WORKER,PROD.api),preview:active(cf,'intap-api-preview',qa.worker)};
 function protect(app=PROD.app,web=PROD.web){
  need(eq(workerState,{prod:active(cf,WORKER,PROD.api),preview:active(cf,'intap-api-preview',qa.worker)})&&eq(old,cf(vp(PROD.api)))&&eq(pv,cf(pvpath)),'Worker protegido cambió');
  for(const [n,id] of [['intap-web2',app],['intap-link',web]]){const p=cf(pp(n));need(p.name===n&&p.production_branch==='main'&&p.canonical_deployment?.id===id&&p.source?.config?.production_deployments_enabled===false,'Pages baseline distinto '+n)}
  need(eq(pah,served(pa))&&eq(pwh,served(pw,'/')),'Preview HTTP cambió');
 }
 function smoke(){need(JSON.parse(curl(API+'/api/health').toString()).ok===true,'API health falló');for(const path of ['/api/v1/me/intapcard/accounts','/api/v1/me/home-route','/api/v1/me/intapcard/active-account'])need(run('curl',['-4','-sS','--max-time','30','-o','/dev/null','-w','%{http_code}',APP+path])==='401','autoridad sin sesión '+path);for(const url of [WEB+'/novi',WEB+'/sitemap.xml',WEB+'/api/v1/public/profiles/novi'])need(curl(url).length>0,'Web smoke falló')}
 protect();smoke();save('baseline.json',{candidate:C,production:PROD,preview:qa.worker,oldApp,oldWeb,workerState});console.log('PREVIEW_AND_PRODUCTION_BASELINE_PASS');
 run('git',['worktree','add','--detach',source,C]);
 for(const rel of ['node_modules','app/node_modules','web/node_modules','api/node_modules']){const a=join(root,rel),b=join(source,rel);if(existsSync(a)&&!existsSync(b))symlinkSync(a,b,'dir')}
 checkSource();console.log(run('python3',['scripts/production_approval_guard.py'],source,'approval.log',{INTAP_ENFORCE_PRODUCTION_APPROVAL:'1'}));
 console.log(run('node',['scripts/test-kawvo-r4-review-placement.mjs'],source,'reviews-test.log'));console.log(run('node',['scripts/test-p0-home-entry.mjs'],source,'pwa-test.log'));
 const buildEnv={VITE_API_URL:API,VITE_APP_URL:APP,VITE_WEB_URL:WEB,VITE_PUBLIC_ORIGIN:WEB,VITE_ENVIRONMENT:'production'};
 function build(n,oldHash){run('npm',['run','build','-w',n],source,n+'-build.log',buildEnv);run(w,['pages','functions','build','functions','--outfile',join(dir,n+'-functions.bundle'),'--output-routes-path',join(dir,n+'-functions-routes.json'),'--build-output-directory',n+'/dist'],source,n+'-functions-build.log');const dist=join(source,n,'dist'),files=manifestFiles(dist),e=entry(readFileSync(join(dist,'index.html'),'utf8')),local={entry:e,sha:files[e.slice(1)]};need(local.sha&&local.sha!==oldHash.sha,'artefacto no actualizado '+n);return {dist,files,local}}
 const a=build('app',oldApp),b=build('web',oldWeb);const manifest=read(join(a.dist,'manifest.webmanifest'));need(manifest.id==='/admin/free/home'&&manifest.start_url==='/admin/home?source=pwa','inicio PWA cambió');
 save('prepared.json',{candidate:C,app:a.local,web:b.local,appFiles:a.files,webFiles:b.files});
 checkSource();mainHead();protect();need(eq(oldApp,served(APP))&&eq(oldWeb,served(WEB,'/')),'baseline HTTP cambió');
 writeFileSync(marker,JSON.stringify({dir,candidate:C,rollback:PROD,started:new Date().toISOString()}),{flag:'wx',mode:0o600});
 console.log('APP_WEB_PRODUCTION_PREFLIGHT_PASS; no D1 or Worker writes');
 async function deploy(n,project,artifact,host,route,oldId){
  checkSource();mainHead();need(eq(artifact.files,manifestFiles(artifact.dist)),'artefacto alterado '+n);journal(n+'-attempt',{oldId,local:artifact.local});
  const out=run(w,['pages','deploy',n+'/dist','--project-name',project,'--branch',BRANCH,'--commit-hash',C,'--commit-dirty=false'],source,n+'-production.log');
  need(out.includes('Uploading Functions bundle'),'Functions no acreditadas '+n);
  const urls=[...new Set(out.match(/https:\/\/[a-f0-9]{8,}\.[a-z0-9-]+\.pages\.dev/g)||[])].filter(u=>u.endsWith('.'+project+'.pages.dev'));need(urls.length===1,'URL Pages ambigua '+n);const origin=urls[0];
  let d;for(let i=0;i<12;i++){try{const p=cf(pp(project)),id=p.canonical_deployment?.id;need(id&&id!==oldId,'propagación pendiente');const x=cf(pp(project)+'/deployments/'+id);need(x.environment==='production'&&x.latest_stage?.status==='success'&&x.uses_functions===true&&x.deployment_trigger?.metadata?.branch===BRANCH&&x.deployment_trigger?.metadata?.commit_hash===C&&x.url===origin&&origin==='https://'+id.slice(0,8)+'.'+project+'.pages.dev','deployment distinto');need(eq(artifact.local,served(origin,route))&&eq(artifact.local,served(host,route)),'bytes servidos distintos');d=x;break}catch(e){if(i===11)throw e;await new Promise(r=>setTimeout(r,5000))}}
  journal(n+'-pass',{id:d.id,origin});console.log(n.toUpperCase()+'_PRODUCTION_PASS',d.id,origin);return d;
 }
 protect();const ad=await deploy('app','intap-web2',a,APP,'/admin/home?source=pwa',PROD.app);
 protect(ad.id);smoke();need(eq(oldWeb,served(WEB,'/')),'Web cambió antes de upload');
 const wd=await deploy('web','intap-link',b,WEB,'/',PROD.web);
 protect(ad.id,wd.id);smoke();need(eq(a.local,served(APP))&&eq(b.local,served(WEB,'/')),'frontdoor final distinto');
 save('production-pass.json',{main:C,candidate:CANDIDATE,worker:PROD.api,app:ad.id,web:wd.id,rollback:PROD,preview:qa.worker,apiBytesUnchanged:true,d1Untouched:true,previewUnchanged:true,qa:'PENDING authenticated'});
 console.log('R4_REV_03_PRODUCTION_PASS',APP,WEB);console.log('API_D1_R2_PREVIEW_UNCHANGED_BY_RUNNER; QA PRODUCTIVO PENDIENTE');
}
main().catch(e=>{console.error(String(e.message||'').startsWith('BLOCKED:')?e.message:'BLOCKED: '+e.name);console.error('FASE:',phase,'; NO REPETIR SI EXISTE MARCADOR');if(dir)console.error('EVIDENCIA:',dir);process.exitCode=1});
