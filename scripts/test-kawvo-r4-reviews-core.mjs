import assert from 'node:assert/strict'
import {build} from 'esbuild'
const bundled=await build({entryPoints:['api/src/reviews/external-google.ts'],bundle:true,format:'esm',platform:'node',target:'node20',write:false})
const js=bundled.outputFiles[0].text
const {normalizeGoogleReviewUrl:normalize,parseExternalReviewSettings:parse,publicExternalReviews:visible,parseReviewBusinessWrite:business,readReviewBusinessName:readName}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'))
const good=['https://g.page/r/Cabc123/review','https://search.google.com/local/writereview?placeid=ChIJ_abc-123']
for(const url of good)assert.equal(normalize(url),url)
for(const url of ['javascript:alert(1)','http://g.page/r/abc/review','https://g.page.evil.test/r/abc/review','https://g.page@evil.test/r/abc/review','https://evil.test@g.page/r/abc/review','https://g.page:444/r/abc/review','https://g.page/r/abc/review?url=https://evil.test','https://g.page/r/abc','https://search.google.com/local/writereview?placeid=x&placeid=y','https://search.google.com/local/writereview?placeid=x&next=x','https://g.page/r/abc/review#x','https://g.page/r/abc/review\n',null,{},''])assert.equal(normalize(url),null,String(url))
assert.equal(parse({enabled:true,googleReviewUrl:''}),null)
assert.equal(parse({enabled:'true',googleReviewUrl:good[0]}),null)
assert.deepEqual(parse({enabled:false,googleReviewUrl:''}),{enabled:false,googleReviewUrl:''})
for(const eligible of [true,false])for(const published of [true,false])for(const enabled of [true,false]){
 const config={enabled,googleReviewUrl:good[0]}
 assert.deepEqual(visible(config,eligible,published),eligible&&published&&enabled?{googleReviewUrl:good[0]}:null)
}
const label={googleReviewBusinessName:'  Ferretería & Maderas Beato  '}
const metadata=business(label,good[0])
assert.equal(readName(metadata.encoded,good[0]),'Ferretería & Maderas Beato')
assert.equal(readName(metadata.encoded,good[1]),'')
assert.equal(readName('bad-json',good[0]),'')
assert.deepEqual(business({},good[0]),{encoded:null})
assert.deepEqual(business({googleReviewBusinessName:''},good[0]),{encoded:''})
for(const name of [null,123,'a'.repeat(121),'bad\nname','bad\u0000name'])assert.equal(business({googleReviewBusinessName:name},good[0]),null)
assert.equal(business(label,''),null)
assert.deepEqual(visible({enabled:true,googleReviewUrl:good[0],...label},true,true),{googleReviewUrl:good[0]})
console.log('PASS R4 Google URL, private owner label and public visibility contract')
