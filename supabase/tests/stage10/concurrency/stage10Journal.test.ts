import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, linkSync, mkdtempSync, readFileSync, rmSync, statSync,
  symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { fixture } from './stage10TestFixture.ts'
import { join } from 'node:path'
import { initialize, withJournal } from './stage10Journal.ts'
import { type Evidence } from './stage10Lifecycle.ts'

const hash = (v: string) => createHash('sha256').update(v).digest('hex')
test('complete cycle, durable replay and new run', t => {
  const f = fixture(t)
  const end = withJournal(f.root,f.head,a => {
    f.install(a)
    assert.equal(a.inspect(f.full()),'installed')
    f.advance(a,'removing',f.full())
    return f.advance(a,'clear',f.empty())
  })
  assert.equal(statSync(f.dir).mode & 0o777,0o700)
  assert.equal(statSync(join(f.dir,'HEAD')).mode & 0o777,0o600)
  withJournal(f.root,end,a => {
    assert.equal(a.inspect(f.empty()),'clean')
    assert.throws(()=>f.advance(a,'prepared',f.empty()))
    f.advance(a,'prepared',f.empty(randomUUID()))
  })
})
const bad: Record<string,(e:Evidence)=>void> = {
  'missing marker': e=>{e.markers=[]; e.session.marker=null},
  'duplicate marker': e=>{e.markers.push(e.markers[0])},
  'malformed marker': e=>{e.markers=[{version:2}]},
  'different marker run': e=>{e.session.marker!.run=randomUUID()},
  'different run': e=>{e.session.run=randomUUID()},
  'migration drift': e=>{e.session.migrationHash=hash('drift')},
  'manifest drift': e=>{e.session.manifestHash=hash('drift')},
  'baseline drift': e=>{e.session.baseline=hash('drift')},
  'active worker': e=>{e.session.workers=[32]},
  'unverified workers': e=>{e.workersVerified=false},
  'missing object': e=>{e.session.objects.pop()},
  'new identity': e=>{e.session.objects[0].oid++},
  'incomplete scan': e=>{e.session.complete=false},
  'nonempty table': e=>{e.session.rows['public.employees']=1},
  'unlocked': e=>{e.session.locked=false},
  'unexpected metadata': e=>{Object.assign(e.session.extension,{extra:'forbidden'})},
}
for (const [name,change] of Object.entries(bad)) test('before removal: '+name,t=>{
  const f=fixture(t)
  withJournal(f.root,f.head,a=>{
    const before=f.install(a)
    const e=f.full()
    change(e)
    assert.throws(()=>a.advance(before,'removing',e))
    assert.equal(a.read().head,before)
  })
})
test('requires independent fresh residue, zero rows and commit acknowledgement',t=>{
  const f=fixture(t)
  withJournal(f.root,f.head,a=>{
    f.install(a)
    const removal=f.full()
    const head=f.advance(a,'removing',removal)
    const clean=f.empty()
    for (const e of [{...clean,residue:undefined},{...clean,committed:false},{...clean,observer:removal.observer},
      {...clean,residue:{...clean.residue!,independent:false}},{...clean,residue:{...clean.residue!,syntheticRows:1}},
      {...clean,residue:{...clean.residue!,objects:1}},f.full()])
      assert.throws(()=>a.advance(head,'clear',e))
    assert.equal(a.read().head,head)
  })
})
test('invalid edges, missing installation evidence and stale writes',t=>{
  const f=fixture(t)
  withJournal(f.root,f.head,a=>{
    for (const state of ['clear','recorded','installed','removing'] as const)
      assert.throws(()=>a.advance(f.head,state,f.empty()))
    f.advance(a,'prepared',f.empty())
    assert.throws(()=>a.advance(f.head,'recorded',f.full(false)))
    assert.throws(()=>f.advance(a,'recorded',{...f.full(false),insideInstall:false}))
    f.advance(a,'recorded',f.full(false))
    assert.throws(()=>f.advance(a,'installed',{...f.full(),committed:false}))
    assert.throws(()=>f.advance(a,'installed',f.full(false)))
  })
})
for (const phase of ['prepared','recorded','installed','removing'] as const) test('unresolved '+phase,t=>{
  const f=fixture(t)
  const head=withJournal(f.root,f.head,a=>{
    if (phase==='prepared') return f.advance(a,'prepared',f.empty())
    if (phase==='recorded') {
      f.advance(a,'prepared',f.empty())
      return f.advance(a,'recorded',f.full(false))
    }
    const installed=f.install(a)
    return phase==='installed'?installed:f.advance(a,'removing',f.full())
  })
  assert.throws(()=>initialize(f.root,f.empty(randomUUID())))
  withJournal(f.root,head,a=>{
    assert.throws(()=>a.inspect(f.empty()))
    if (phase==='prepared') assert.throws(()=>a.inspect(f.full()))
    else assert.equal(a.inspect(f.full()),phase==='installed'?'installed':'review-interrupted')
    assert.throws(()=>f.advance(a,'prepared',f.empty(randomUUID())))
    assert.throws(()=>f.advance(a,'removing',f.full()))
    assert.throws(()=>f.advance(a,'clear',f.empty()))
  })
})
const damage: Record<string,(file:string, dir:string)=>void> = {
  truncated:p=>writeFileSync(p,'{'),
  modified:p=>writeFileSync(p,readFileSync(p,'utf8').replace('clear','installed')),
  missing:p=>unlinkSync(p),
  'missing HEAD':(_,d)=>unlinkSync(join(d,'HEAD')),
  'unsafe file':p=>chmodSync(p,0o644),
  'unsafe directory':(_,d)=>chmodSync(d,0o750),
  'symlink record':(p,d)=>{unlinkSync(p);symlinkSync(join(d,'HEAD'),p)},
  'hard link':(p,d)=>linkSync(p,join(d,'..','alias')),
  'partial write':(_,d)=>writeFileSync(join(d,'pending'),'partial',{mode:0o600}),
}
for(const [name,change] of Object.entries(damage)) test('journal refuses '+name,t=>{
  const f=fixture(t)
  change(join(f.dir,'0.json'),f.dir)
  let entered=false
  assert.throws(()=>withJournal(f.root,f.head,()=>{entered=true}))
  assert.equal(entered,false)
  assert.throws(()=>initialize(f.root,f.empty()))
})
test('missing journal cannot be adopted from marker, symlink root refused',t=>{
  const f=fixture(t)
  const linked=join(f.root,'linked')
  symlinkSync(f.root,linked)
  assert.throws(()=>withJournal(linked,f.head,()=>{}))
  rmSync(f.dir,{recursive:true})
  assert.throws(()=>withJournal(f.root,f.head,a=>a.inspect(f.full())))
  assert.throws(()=>initialize(f.root,f.full()))
})
test('revalidate history on every read, detect stale head and escaped handle',t=>{
  const f=fixture(t)
  const a=withJournal(f.root,f.head,a=>a)
  assert.throws(()=>a.read())
  const head=withJournal(f.root,f.head,b=>f.install(b))
  assert.throws(()=>withJournal(f.root,f.head,()=>{}))
  withJournal(f.root,head,b=>{
    writeFileSync(join(f.dir,'0.json'),'{}')
    assert.throws(()=>b.read())
  })
})

function child(root:string,head:string,action:string) {
  const module=new URL('./stage10Journal.ts',import.meta.url).href
  const source='import {withJournal} from '+JSON.stringify(module)+'; withJournal('+
    JSON.stringify(root)+','+JSON.stringify(head)+',()=>{'+action+'})'
  return spawnSync(process.execPath,['--input-type=module','-e',source],{env:{},encoding:'utf8',timeout:10000})
}
test('second process denied access until release',t=>{
  const f=fixture(t)
  withJournal(f.root,f.head,()=>{
    const denied=child(f.root,f.head,'')
    assert.equal(denied.status,1)
    assert.match(denied.stderr,/EEXIST/)
  })
  assert.equal(child(f.root,f.head,'').status,0)
})
test('abrupt process exit leaves an unresolved lock',t=>{
  const f=fixture(t)
  assert.equal(child(f.root,f.head,'process.exit(19)').status,19)
  assert.throws(()=>withJournal(f.root,f.head,()=>{}),/EEXIST/)
})
test('process dies between history publication and HEAD replacement',t=>{
  const f=fixture(t)
  const module=new URL('./stage10Journal.ts',import.meta.url).href
  const source=[
    "import fs from 'node:fs'",
    "import {syncBuiltinESMExports} from 'node:module'",
    'import {withJournal} from '+JSON.stringify(module),
    'const rename=fs.renameSync',
    "fs.renameSync=(from,to)=>{if(to.endsWith('/HEAD')) process.exit(23); rename(from,to)}",
    'syncBuiltinESMExports()',
    'withJournal('+JSON.stringify(f.root)+','+JSON.stringify(f.head)+',a=>a.advance(a.read().head,"prepared",'+
      JSON.stringify(f.empty())+'))',
  ].join(';')
  const result=spawnSync(process.execPath,['--input-type=module','-e',source],{env:{},timeout:10000})
  assert.equal(result.status,23)
  assert.equal(readFileSync(join(f.dir,'HEAD'),'utf8').trim(),f.head)
  assert.equal(JSON.parse(readFileSync(join(f.dir,'1.json'),'utf8')).snapshot.state,'prepared')
  assert.ok(statSync(join(f.dir,'pending')).isFile())
  assert.throws(()=>withJournal(f.root,f.head,()=>{}),/EEXIST/)
})
test('different effective owner refused',t=>{
  const f=fixture(t)
  const owner=statSync(f.root).uid
  t.mock.method(process as NodeJS.Process & { geteuid: () => number },'geteuid',()=>owner+1)
  assert.throws(()=>withJournal(f.root,f.head,()=>{}),/refused/)
})
test('stale restored history is refused against an independent anchor',t=>{
  const f=fixture(t)
  const latest=withJournal(f.root,f.head,a=>f.advance(a,'prepared',f.empty()))
  unlinkSync(join(f.dir,'1.json'))
  writeFileSync(join(f.dir,'HEAD'),f.head+'\n')
  assert.throws(()=>withJournal(f.root,latest,()=>{}))
})
test('loss of journal directory does not allow initialization over a prior run',t=>{
  const f=fixture(t)
  withJournal(f.root,f.head,a=>f.install(a))
  rmSync(f.dir,{recursive:true})
  assert.throws(()=>initialize(f.root,f.empty(randomUUID())))
})
test('first use refuses a marker even with an empty coordinator directory',t=>{
  const f=fixture(t)
  const fresh=mkdtempSync(join(f.root,'fresh-'))
  assert.throws(()=>initialize(fresh,f.full()))
})

test('a partially closed pair cannot authorize inspection, another probe or removal',t=>{
  const f=fixture(t)
  withJournal(f.root,f.head,a=>{
    let head=f.install(a)
    for (const action of ['starting','opened','completed','closed'] as const) {
      head=a.worker(head,{probe:'L02_pair',worker:1,action,pid:action==='starting'?0:100,
        started:action==='starting'?'0':'101'})
    }
    assert.equal(a.canStart(head,'L01_single'),false)
    assert.throws(()=>a.inspect(f.full()))
    assert.throws(()=>a.advance(head,'removing',f.full()))
    assert.throws(()=>a.worker(head,{probe:'L01_single',worker:1,action:'starting',pid:0,started:'0'}))
    head=a.worker(head,{probe:'L02_pair',worker:2,action:'starting',pid:0,started:'0'})
    assert.throws(()=>a.worker(head,{probe:'L02_pair',worker:2,action:'opened',pid:100,started:'101'}))
    for (const action of ['opened','completed','closed'] as const)
      head=a.worker(head,{probe:'L02_pair',worker:2,action,pid:102,started:'103'})
    assert.equal(a.canStart(head,'L01_single'),true)
    assert.equal(a.inspect(f.full()),'installed')
  })
})
