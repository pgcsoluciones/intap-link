import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {inventoryFixture,TENANT_A} from './test-sponsor-inventory-g7-contract.mjs'

const fixture=await inventoryFixture(1)
try{
 const response=await fixture.request('?q=P0A7',{tenant:TENANT_A})
 assert.equal(response.status,200,JSON.stringify(response.json))
 assert.equal(response.json.data.total,1)
 assert.equal(response.json.data.items[0].display_code,'P0A7')
 assert.equal(response.json.data.items[0].public_code,'ACODE000000')
 assert.equal(fixture.writeAttempts,0)

 const ui=readFileSync('app/src/components/admin/sponsored/SponsorInventory.tsx','utf8')
 assert.match(ui,/r\.display_code\|\|r\.public_code/,'Sponsor UI shows the physical KIT identifier')
 console.log('KAW-KIT-R06 sponsor inventory physical-code lookup PASS')
}finally{
 // The fixture owns a temporary local SQLite database only.
}
