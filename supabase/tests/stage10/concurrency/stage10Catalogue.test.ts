import { fixture } from './stage10TestFixture.ts'
import { withJournal } from './stage10Journal.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalogue, completeCase, faults, type CaseId, type Fault } from './stage10Catalogue.ts'
import { matchesDiagnostic, retryable } from './stage10Model.ts'
import { definition, known } from './stage10Registry.ts'
import { runStage10Cases, runSyntheticCases } from './stage10Runner.ts'

const ids=Object.keys(catalogue) as CaseId[]
const expected:Partial<Record<CaseId,string[]>>={
  C06:['55P03'], D01:['55P03'], D02:['55P03'], D03:['42501','42501'],
  E01:['42501'], E02:['42501'], E03:['42501'], E04:['55P03'],
  E06:['42501','42501','42501'], F02:['0A000'], F03:['0A000'],
  F05:['Z1001'], F06:['55P03','40P01','40001'],
}
test('24 complete frozen definitions, no missing participant or duplicate boundary',()=>{
  assert.deepEqual(ids,[...'CDEF'].flatMap(g=>[1,2,3,4,5,6].map(n=>g+'0'+n)))
  for(const id of ids){
    const c=catalogue[id]
    assert.ok(known(id) && completeCase(id,definition(id)))
    assert.ok(Object.isFrozen(c) && Object.isFrozen(c.steps) && c.steps.every(Object.isFrozen))
    assert.equal(new Set(c.barriers).size,c.steps.length)
    assert.equal(completeCase(id,{...c,expected:undefined}),false)
  }
})
for(const id of ids) test(id+' '+catalogue[id].purpose,async()=>{
  const [r]=await runSyntheticCases([id])
  assert.equal(r.status,'passed')
  assert.ok(r.evidence)
  const e=r.evidence
  assert.equal(e.steps,catalogue[id].steps.length)
  assert.deepEqual(e.errors,expected[id]??[])
  assert.equal(e.openTransactions,0)
  assert.equal(e.locks,0)
  assert.equal(e.businessBIntact,true)
  if(id==='C03') assert.deepEqual(e.numbers,['000001','000002'].flatMap(n=>
    ['EMP','PAY','REV','EXP','ERF','RMB','RRV'].map(p=>p+'-'+n)))
  if(id==='C04') assert.deepEqual(e.issued,[1,1])
  if(id==='F05') {
    assert.equal(e.partialSeen,true)
    assert.equal(e.reads,2)
  }
})
test('one complete ordered synthetic run never opens the injected transport',async()=>{
  let starts=0
  const results=await runStage10Cases({
    env:{},confirmTestProjectRef:'',
    timeouts:{connectTimeoutSeconds:5,statementTimeoutMs:1000,lockTimeoutMs:1000,idleInTransactionSessionTimeoutMs:5000},
    spawnImpl:()=>{ starts++; throw new Error('unexpected transport') },
  },ids)
  assert.equal(starts,0)
  assert.deepEqual(results.map(r=>r.status),ids.map(()=>'passed'))
  assert.deepEqual(results.map(r=>r.name),ids)
})
for(const [i,code] of ['55P03','40P01','40001'].entries()) test('F06 restart '+code,async()=>{
  const [result]=await runSyntheticCases(['F06'])
  const evidence=result.evidence!
  assert.deepEqual(evidence.issued,[1,2,2,3,3])
  const retry=evidence.retries[i]
  assert.equal(retry.code,code)
  assert.ok(retry.restart>retry.first)
  assert.equal(retry.key,retry.original)
  assert.equal(new Set(evidence.retries.map(r=>r.key)).size,3)
})
test('diagnostics distinguish timeout, NOWAIT, guard target and isolation',()=>{
  assert.equal(matchesDiagnostic('timeout',['55P03','','nowait']),false)
  assert.equal(matchesDiagnostic('immutableRun',['42501','immutable_change','payroll_lines']),false)
  assert.equal(matchesDiagnostic('repeatable',['0A000','','Employee anonymization requires Read Committed isolation (current: serializable)']),false)
  assert.equal(retryable(['XX000','','unknown']),false)
  assert.equal(retryable(['42501','immutable_change','payroll_runs']),false)
})
for(const fault of Object.keys(faults) as Fault[]) test('reject '+fault+' and stop later dispatch',async()=>{
  const r=await runSyntheticCases([faults[fault],'C01'],undefined,fault)
  assert.deepEqual(r.map(x=>x.status),['failed','not_run'])
  assert.equal(r[0].evidence,undefined)
})
test('reject unknown IDs, foreign probes, duplicates and incomplete definitions before dispatch',async()=>{
  for(const id of ['C07','L02_pair','C01',{id:'C02'} as unknown as string]){
    const results=await runSyntheticCases(['C01',id])
    assert.deepEqual(results.map(r=>r.status),['not_run','refused'])
  }
})
test('cancellation cannot pass a synthetic case',async()=>{
  const ac=new AbortController()
  const pending=runSyntheticCases(['F05','C01'],ac.signal)
  ac.abort()
  assert.deepEqual((await pending).map(r=>r.status),['cancelled','not_run'])
})

test('synthetic IDs never attest to backend ownership or closure',async t=>{
  const f=fixture(t)
  await withJournal(f.root,f.head,async access=>{
    const head=f.install(access)
    assert.equal(access.canStart(head,'D01'),false)
    assert.throws(()=>access.worker(head,{action:'starting',pid:0,started:'0',worker:1,probe:'D01'}))
    const results=await runStage10Cases({env:{},confirmTestProjectRef:'',journal:{access,trustedHead:head},
      timeouts:{connectTimeoutSeconds:5,statementTimeoutMs:1000,lockTimeoutMs:1000,idleInTransactionSessionTimeoutMs:5000}},
      ['D01'])
    assert.equal(results[0].status,'refused')
    assert.equal(access.read().head,head)
  })
})
