// Synthetic catalog for local tests only.
import assert from 'node:assert/strict'
import { type TestContext } from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import {mkdtempSync,realpathSync,rmSync} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initialize, type Access } from './stage10Journal.ts'
import { type Evidence, type Phase } from './stage10Lifecycle.ts'
import { readManifest, migrationHash, manifestHash, record, prepare, type Session } from './stage10Manifest.ts'

const hash = (v: string) => createHash('sha256').update(v).digest('hex')
const objects = readManifest().objects.map((o,i) => ({...o, oid:100+i,
  definition:hash(o.name),closure:hash(o.kind),childIdentities:hash(String(i))}))
export function fixture(t: TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()),'journal-test-'))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const dir = join(root,'stage10-wpqhaudrhvbulfejmvkk')
  const run = randomUUID()
  function empty(id: string = run): Evidence {
    const session: Session = {
      run:id, baseline:hash('baseline'), reference:hash(JSON.stringify(objects.map(o=>[o.definition,o.closure]))),
      migrationHash,manifestHash,extension:{schema:'extensions',name:'btree_gist',uuidGist:true,oid:18},
      target:{project:'wpqhaudrhvbulfejmvkk',system:'7719508020808222182',database:'postgres',role:'postgres',tls:'verify-full'},
      workers:[],unexpected:[],objects:[],rows:{},marker:null,leaseHeld:true,locked:true,complete:true,
    }
    return {session,markers:[],workersVerified:true,observer:randomUUID(),committed:true,
      residue:{run:id,baseline:session.baseline,objects:0,syntheticRows:0,independent:true}}
  }
  function full(marker = true): Evidence {
    const {session} = empty()
    const pending = prepare({state:'clear'},session)
    session.objects = structuredClone(objects)
    for (const o of objects) if (o.kind==='table') session.rows[o.name]=0
    const receipt = record(pending,session)
    assert.equal(receipt.state,'recorded')
    if (marker) session.marker = receipt.receipt
    return {session,observer:randomUUID(),workersVerified:true,insideInstall:!marker,committed:marker,
      markers:marker ? [{version:1,receipt:structuredClone(session.marker)}] : []}
  }
  const head = initialize(root,empty(randomUUID()))
  function advance(a: Access, phase: Phase, e: Evidence) { return a.advance(a.read().head,phase,e) }
  function install(a: Access) {
    advance(a,'prepared',empty())
    advance(a,'recorded',full(false))
    return advance(a,'installed',full())
  }
  return {root,dir,head,empty,full,advance,install}
}

