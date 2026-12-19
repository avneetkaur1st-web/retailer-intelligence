// Pure, deterministic transaction model. No SQL, external transport or timers.
import { isDeepStrictEqual as equal } from 'node:util'
import { catalogue, diagnostics, type Action, type CaseId, type Diagnostic, type Fault } from './stage10Catalogue.ts'

function requireState(ok:boolean):asserts ok {
  if (!ok) throw new Error('Synthetic case invariant failed')
}
type ErrorFields=readonly [string,string,string]
export function matchesDiagnostic(key:Diagnostic,actual:ErrorFields) {
  return Object.hasOwn(diagnostics,key) && equal(diagnostics[key],actual)
}
export function retryable(fields:ErrorFields) {
  return ['55P03','40P01','40001'].includes(fields[0])
}
const prefixes=['EMP','PAY','REV','EXP','ERF','RMB','RRV']
const former='Former employee'
function business(id:string) {
  const person=id+' staff'
  const line={name:person,masked:false,net:900,base:1000,deductions:100,designation:'staff'}
  return {id,employee:{name:person,phone:'0000000000' as string|null,reason:'prior' as string|null,masked:false,createdBy:id+'U' as string|null,
    anonymizedBy:null as string|null,at:0},draft:{...line},present:true,final:{...line},
    run:{status:'draft',fingerprint:'fixed',total:900,seq:0,at:0,by:null as string|null},
    history:{status:'finalized',by:id+'V',total:900,seq:1,at:8},
    segment:1,payment:{amount:650,at:11,by:id+'U' as string|null},
    counter:true,ledger:0,numbers:prefixes.map(()=>0)}
}
type Business=ReturnType<typeof business>
type Worker=1|2
type Tx={id:number,key:string,isolation:'rc'|'rr'|'serial',data?:Business,wait?:string,partial?:boolean}
type Lock={worker:Worker,mode:'share'|'exclusive'}
class Conflict {
  constructor(readonlyFields:ErrorFields) { this.fields=readonlyFields }
  fields:ErrorFields
}
function immutable(table:string):never {
  throw new Conflict(['42501','immutable_change',table])
}
const waiting=Symbol('wait')
export function model(id:CaseId,fault?:Fault) {
  const initial=business('A')
  if(id==='C05') initial.counter=false
  if(id==='D01'||id==='F04') initial.present=false
  if(!initial.present || id==='D03') initial.segment=0
  let a=structuredClone(initial)
  const b=business('B')
  const originalB=structuredClone(b)
  const locks=new Map<string,Lock[]>()
  const active=new Map<Worker,Tx>()
  const issued:number[]=[]
  const numbers:string[]=[]
  const reads:Business[]=[]
  const retries:{code:string,first:number,restart:number,key:string,original:string}[]=[]
  const errors:string[]=[]
  let abandoned:{tx:Tx,fields:ErrorFields}|undefined
  let serial=0
  let index=0
  let partialSeen=false
  function end(w:Worker,commit=false) {
    const tx=active.get(w)
    requireState(!!tx)
    if(commit) {
      requireState(!tx.wait && !tx.partial)
      if(tx.data) a=structuredClone(tx.data)
    }
    active.delete(w)
    for(const [k,owners] of locks) {
      const left=owners.filter(x=>x.worker!==w)
      if(left.length) locks.set(k,left)
      else locks.delete(k)
    }
  }
  function execute(w:Worker,op:Action) {
    let current=active.get(w)
    if(!current) {
      const key=op==='retry' && fault!=='newKey'?abandoned?.tx.key:id+'-'+index
      requireState(!!key)
      current={id:++serial,key,isolation:'rc'}
      active.set(w,current)
    }
    const tx=current
    function lock(k:string,mode:Lock['mode']='exclusive',nowait=false) {
      const holders=locks.get(k)??[]
      if(holders.some(l=>l.worker!==w && (mode==='exclusive'||l.mode==='exclusive'))) {
        if(nowait) throw new Conflict(['55P03','','nowait'])
        tx.wait=k
        throw waiting
      }
      tx.wait=undefined
      if(!holders.some(l=>l.worker===w && l.mode===mode)) locks.set(k,[...holders,{worker:w,mode}])
    }
    function write() { return tx.data??=structuredClone(a) }
    function begin() {
      lock('A.counter')
      if(!a.counter) write().counter=true
    }
    function allocate() { begin(); issued.push(++write().ledger) }
    function draft(table:string) {
      lock('A.run','share')
      if((tx.data??a).run.status!=='draft') immutable(table)
      if(table==='payroll_lines') lock('A.employee','share',true)
    }
    function scrub() {
      lock('A.employee')
      if(tx.isolation!=='rc') {
        const level=tx.isolation==='rr'?'repeatable read':'serializable'
        throw new Conflict(['0A000','','Employee anonymization requires Read Committed isolation (current: '+level+')'])
      }
      const data=write()
      Object.assign(data.employee,{name:former,masked:true,phone:null,reason:null,at:17,anonymizedBy:'AV'})
      lock('A.run','share',true)
      lock('A.history','share',true)
      lock('A.line','exclusive',true)
      lock('A.final','exclusive',true)
      if(data.present) Object.assign(data.draft,{masked:true,name:former})
      if(fault==='financialDrift') data.final.net++
      if(fault==='crossBusiness') b.employee.masked=true
      if(op==='partial') {
        tx.partial=true
        partialSeen=data.employee.masked && data.draft.masked && !data.final.masked && equal(a,initial)
        return
      }
      Object.assign(data.final,{masked:true,name:former})
    }
    switch(op) {
      case 'begin': return begin()
      case 'beginB':return lock('B.counter')
      case 'allocate':return allocate()
      case 'numbers':
        begin()
        for(const [i,p] of prefixes.entries()) numbers.push(p+'-'+String(++write().numbers[i]).padStart(6,'0'))
        return
      case 'commit':return end(w,true)
      case 'rollback':return end(w)
      case 'read':reads.push(structuredClone(fault==='staleRead'?initial:a));return
      case 'readB':requireState(equal(b,originalB));return
      case 'rr':case 'serial':tx.isolation=op;return
      case 'partial':return scrub()
      case 'mask':
        if(tx.partial) {
          requireState(partialSeen && !!tx.data && !tx.data.final.masked)
          if(fault==='partialCommit') a=structuredClone(tx.data)
          throw new Conflict(['Z1001','','synthetic scrub interruption'])
        }
        return scrub()
      case 'insert':case 'rebuild':case 'restore':case 'line':case 'delete': {
        draft('payroll_lines')
        const data=write()
        if(op==='delete') { requireState(data.present);data.present=false;return }
        if(op==='line') {data.draft.designation='manager';return}
        requireState(data.present===(op==='restore'))
        const masked=op==='rebuild'
        if(data.employee.masked && !masked) immutable('payroll_lines')
        data.present=true
        Object.assign(data.draft,{masked,name:masked?former:'A staff'})
        return
      }
      case 'clearRefs': {
        const data=write()
        if(data.employee.createdBy==='AU') data.employee.createdBy=null
        if(data.payment.by==='AU') data.payment.by=null
        return
      }
      case 'segment':draft('payroll_line_segments');write().segment++;return
      case 'finalize':
        lock('A.run')
        if(a.run.status!=='draft') immutable('payroll_runs')
        Object.assign(write().run,{status:'finalized',seq:2,by:'AV',at:18})
        return
      case 'parent':return lock('A.run')
      case 'child':
        requireState(!!locks.get('A.run')?.some(l=>l.worker===w && l.mode==='exclusive'))
        return lock('A.line')
      case 'expire':
        requireState(!!tx.wait)
        throw new Conflict(['55P03','','lock timeout'])
      case 'deadlock': {
        const other=active.get(w===1?2:1)
        requireState(!!tx.wait && !!other?.wait &&
          !!locks.get(other.wait)?.some(l=>l.worker===w) && !!locks.get(tx.wait)?.some(l=>l.worker!==w))
        throw new Conflict(['40P01','','deadlock detected'])
      }
      case 'serialization':
        requireState(tx.isolation==='serial' && !!tx.data)
        throw new Conflict(['40001','','could not serialize access'])
      case 'retry':
        requireState(!!abandoned && retryable(abandoned.fields) && tx.id!==abandoned.tx.id &&
          tx.key===abandoned.tx.key && !tx.data && !tx.wait && ![...locks.values()].flat().some(l=>l.worker===w))
        tx.isolation=abandoned.tx.isolation
        retries.push({code:abandoned.fields[0],first:abandoned.tx.id,restart:tx.id,key:tx.key,original:abandoned.tx.key})
        abandoned=undefined
        return allocate()
      default:throw new Error('Unknown model action')
    }
  }
  function step(w:Worker) {
    const [actor,op,expected]=catalogue[id].steps[index]
    requireState(actor===w)
    const before=structuredClone(a)
    let seen=false
    try { execute(w,op) }
    catch(err) {
      seen=true
      if(err===waiting) requireState(expected==='wait' && !!active.get(w)?.wait)
      else {
        requireState(err instanceof Conflict && !!expected && expected!=='wait')
        const [state,hint,source]=err.fields
        const response:ErrorFields=[
          fault==='wrongState'||fault==='unknownError'?'XX000':state,
          fault==='wrongHint'?'access_denied':hint,
          fault==='wrongTable'?'payroll_runs':source,
        ]
        requireState(matchesDiagnostic(expected,response))
        const tx=active.get(w)!
        errors.push(err.fields[0])
        end(w)
        if(id==='F06' && retryable(response)) abandoned={tx,fields:response}
      }
      requireState(equal(before,a))
    }
    requireState(seen===!!expected && equal(b,originalB))
    index++
  }
  function verify() {
    requireState(index===catalogue[id].steps.length && !active.size && !locks.size && !abandoned)
    const expected=structuredClone(initial)
    if(['C02','C05','C04','F06'].includes(id)) {
      expected.ledger=id==='C04'?1:id==='F06'?3:2
      expected.counter=true
      requireState(equal(issued,id==='C04'?[1,1]:id==='F06'?[1,2,2,3,3]:[1,2]))
    }
    if(id==='C03') {
      expected.numbers.fill(2)
      requireState(new Set(numbers).size===14 && equal(numbers,['000001','000002'].flatMap(n=>prefixes.map(p=>p+'-'+n))))
    }
    if(['D01','D03','D04','D05','D06','E04','F01','F04'].includes(id)) {
      expected.present=true
      expected.employee={name:former,phone:null,reason:null,masked:true,at:17,createdBy:'AU',anonymizedBy:'AV'}
      expected.draft={...initial.draft,name:former,masked:true}
      expected.final={...initial.final,name:former,masked:true}
    }
    if(id==='D05') {
      requireState(reads[0]?.payment.by==='AU' && reads[0]?.employee.masked)
      expected.employee.createdBy=null
      expected.payment.by=null
      requireState(equal(reads[1],expected))
    }
    if(id==='E02') expected.segment=2
    if(id==='E06') expected.draft.designation='manager'
    if(id.startsWith('E') && id!=='E05')
      expected.run={...initial.run,status:'finalized',by:'AV',seq:2,at:18}
    if(id==='F01'||id==='D06') requireState(equal(reads,[initial,expected]))
    if(id==='F05') requireState(partialSeen && equal(reads,[initial,initial]))
    if(id==='F06') requireState(equal(retries.map(r=>r.code),['55P03','40P01','40001']))
    requireState(equal(a,expected) && equal(b,originalB))
    return {errors,retries,partialSeen,steps:index,reads:reads.length,issued,numbers,
      businessBIntact:equal(b,originalB),openTransactions:active.size,locks:locks.size}
  }
  function dispose() {
    for(const w of active.keys()) end(w)
    a=structuredClone(initial)
    requireState(!active.size && !locks.size && equal(a,initial) && equal(b,originalB))
  }
  return {step,verify,dispose}
}
