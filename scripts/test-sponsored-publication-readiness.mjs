import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {pathToFileURL} from 'node:url'
globalThis.fetch=async()=>{throw Error('NETWORK_BLOCKED_IN_PUBLICATION_TEST')}
const bundled=await build({entryPoints:['shared/sponsored-publication-readiness.ts','shared/free-profile-starter-content.ts'],bundle:true,format:'esm',platform:'node',write:false,outdir:'out'})
async function load(name){const f=bundled.outputFiles.find(x=>x.path.endsWith('/'+name+'.js'));assert.ok(f);return import('data:text/javascript;base64,'+Buffer.from(f.text).toString('base64'))}
const {sponsoredMissingFields}=await load('sponsored-publication-readiness')
const {FREE_PROFILE_STARTER_CONTENT}=await load('free-profile-starter-content')
const row={id:'profile',username:'test-profile',business_name:'Taller Ejemplo QA',specialization:'Tecnología y electrónica',what_we_do:'Reparamos equipos de nuestros clientes en nuestro taller.',phone:'8095550100',whatsapp:'',profile_role:'beneficiary',status:'draft'}
assert.deepEqual(sponsoredMissingFields(row),[])
assert.deepEqual(sponsoredMissingFields({...row,username:'qa'}).map(x=>x.code),['usuario'])
for(const name of ['', '  TU NOMBRE O NEGOCIO  ', 'Tu nombre o negocio.', 'Tu nombre', 'Nombre del negocio'])assert.equal(sponsoredMissingFields({...row,business_name:name})[0].code,'nombre')
for(const pack of Object.values(FREE_PROFILE_STARTER_CONTENT))assert.deepEqual(sponsoredMissingFields({...row,specialization:pack.role,what_we_do:pack.bio}).map(x=>x.code),['qué hacemos'])
assert.deepEqual(sponsoredMissingFields({...row,profile_role:'sponsor_owner',specialization:'',what_we_do:''}),[])
assert.deepEqual(sponsoredMissingFields({...row,business_name:'',what_we_do:'',phone:''}).map(x=>x.module),['identity','identity','contact'])
assert.deepEqual(sponsoredMissingFields({...row,phone:'',avatar_url:'',hero_url:''}).map(x=>x.code),['contacto'])
assert.deepEqual(sponsoredMissingFields({...row,avatar_url:'',hero_url:''}),[])
const {default:app}=await import(pathToFileURL(process.env.KAWVO_P0_TEST_BUNDLE||'/tmp/kawvo-ai-api.mjs').href)
class DB{
 constructor(profile,changes=1){this.profile=profile;this.changes=changes;this.writes=[]}
 prepare(sql){let args=[];const db=this;return {bind(...a){args=a;return this},async first(){
 if(sql.includes('FROM auth_sessions'))return {id:'session-fixture',user_id:'owner'}
 if(sql.includes('FROM users'))return {email:'owner@example.invalid'}
 if(sql.includes('FROM sponsored_profiles WHERE user_id='))return db.profile
 if(sql.includes('FROM sponsor_members WHERE user_id='))return {sponsor_id:'sponsor',role:'owner'}
 if(sql.includes("FROM sponsored_profiles WHERE sponsor_id="))return db.profile
 return null
 },async all(){return {results:[]}},async run(){
 if(sql.includes('UPDATE auth_sessions SET last_seen_at'))return {success:true,meta:{changes:1}}
 assert.ok(sql.includes("UPDATE sponsored_profiles SET status='published'")||sql.includes("UPDATE sponsored_profiles SET status='draft'"),sql)
 db.writes.push({sql,args})
 return {success:true,meta:{changes:db.changes}}
 } }}
}
async function call(profile,{cookie=true,changes=1,path='publish',query=''}={}){
 const db=new DB(profile,changes),headers={'Content-Type':'application/json'}
 if(cookie)headers.Cookie='intap_preview_session_id=test-session'
 const response=await app.fetch(new Request('https://app.preview.intaprd.com/api/v1/me/sponsored-profile/'+path+query,{method:'POST',headers,body:'{}'}),{ENVIRONMENT:'preview',DB:db,ADMIN_EMAILS:''})
 return {status:response.status,data:await response.json(),writes:db.writes}
}
for(const [profile,options,status,codes] of [
 [{...row,business_name:'Tu nombre o negocio'}, {},422,['nombre']],
 [{...row,what_we_do:FREE_PROFILE_STARTER_CONTENT['Tecnología y electrónica'].bio}, {},422,['qué hacemos']],
 [{...row,business_name:'',phone:''}, {},422,['nombre','contacto']],
 [row,{cookie:false},401,undefined],
 [null,{},404,undefined],
 [row,{changes:0},409,undefined],
 [row,{},200,undefined],
 [{...row,profile_role:'sponsor_owner',specialization:'',what_we_do:''},{query:'?scope=master'},200,undefined],
 [{...row,business_name:'Tu nombre o negocio',status:'published'},{path:'unpublish'},200,undefined]
]){
 const r=await call(profile,options);assert.equal(r.status,status,JSON.stringify(r.data));if(codes)assert.deepEqual(r.data.missing,codes)
 if(status===422||status===401||status===404)assert.equal(r.writes.length,0)
 if(status===200||status===409)assert.equal(r.writes.length,1)
 if(status===200&&options.path!=='unpublish'){assert.equal(r.writes[0].args.length,8);assert.ok(r.writes[0].sql.includes('business_name IS ?'))}
}
console.log('PASS shared sponsored readiness and actual Worker publish route: starter name/bio rejected, selected activity accepted, master exemptions, existing unpublish and concurrent edit preserved')
