// Each tuple is a deterministic interleaving. Both participants acknowledge
// each boundary. "wait" holds the transaction until a later resumption.
export const diagnostics = Object.freeze({
  immutableLine: ['42501','immutable_change','payroll_lines'],
  immutableSegment: ['42501','immutable_change','payroll_line_segments'],
  immutableRun: ['42501','immutable_change','payroll_runs'],
  contention: ['55P03','','nowait'],
  timeout: ['55P03','','lock timeout'],
  deadlock: ['40P01','','deadlock detected'],
  serialization: ['40001','','could not serialize access'],
  repeatable: ['0A000','','Employee anonymization requires Read Committed isolation (current: repeatable read)'],
  serializable: ['0A000','','Employee anonymization requires Read Committed isolation (current: serializable)'],
  injected: ['Z1001','','synthetic scrub interruption'],
} as const)
for(const fields of Object.values(diagnostics)) Object.freeze(fields)
export type Diagnostic = keyof typeof diagnostics
export type Action = 'begin'|'beginB'|'commit'|'rollback'|'allocate'|'numbers'|'insert'|'mask'|
  'delete'|'restore'|'rebuild'|'clearRefs'|'line'|'segment'|'finalize'|'parent'|'child'|
  'rr'|'serial'|'partial'|'expire'|'deadlock'|'serialization'|'retry'|'read'|'readB'
const actions:Record<Action,true>={
  begin:true,beginB:true,commit:true,rollback:true,allocate:true,numbers:true,insert:true,mask:true,
  delete:true,restore:true,rebuild:true,clearRefs:true,line:true,segment:true,finalize:true,parent:true,
  child:true,rr:true,serial:true,partial:true,expire:true,deadlock:true,serialization:true,retry:true,
  read:true,readB:true,
}
type Step = readonly [1|2,Action,('wait'|Diagnostic)?]
function scenario(purpose:string,fixtures:string,expected:string,steps:Step[],
  support='005 model') {
  const barriers=steps.map(([w,op],i)=>'s'+(i+1)+'_w'+w+'_'+op)
  return Object.freeze({purpose,fixtures,expected,workers:2,observer:1,timeoutMs:15000,
    cleanup:'abort remaining work, discard both fixtures, require empty sessions and locks',
    rollback:'discard uncommitted writes on rollback or expected error',support,
    steps:Object.freeze(steps.map(s=>Object.freeze(s))),barriers:Object.freeze(barriers)})
}
// Finite negative-control responses for local verification only.
export const faults=Object.freeze({
  wrongHint:'E01',wrongState:'F02',wrongTable:'E02',partialCommit:'F05',
  crossBusiness:'D04',financialDrift:'D06',unknownError:'F06',newKey:'F06',staleRead:'F01',
} as const)
export type Fault=keyof typeof faults
const counters='A and B initialized at zero'
const payroll='Independent A and B employees, draft and finalized snapshots, segment, payments and mixed references'
const insert='A draft without line, A finalized snapshot and independent B payroll'
export const catalogue=Object.freeze({
  C01:scenario('Business serialization',counters,'B proceeds while second A waits',[
    [1,'begin'],[2,'beginB'],[2,'commit'],[2,'begin','wait'],[1,'commit'],[2,'begin'],[2,'commit']]),
  C02:scenario('Concurrent ledger allocation',counters,'A ledger 1 then 2',[
    [1,'allocate'],[2,'allocate','wait'],[1,'commit'],[2,'allocate'],[2,'commit']]),
  C03:scenario('Unique document numbers',counters,'Two unique numbers per prefix',[
    [1,'numbers'],[2,'numbers','wait'],[1,'commit'],[2,'numbers'],[2,'commit']]),
  C04:scenario('Counter rollback',counters,'Abandoned ledger 1 reused',[
    [1,'allocate'],[2,'allocate','wait'],[1,'rollback'],[2,'allocate'],[2,'commit']]),
  C05:scenario('First use','A counter absent, B initialized','Single A row, ledger 2',[
    [1,'begin'],[2,'begin','wait'],[1,'allocate'],[1,'commit'],[2,'begin'],[2,'allocate'],[2,'commit']]),
  C06:scenario('Lock budget',counters,'Blocked transaction expires without writing',[
    [1,'begin'],[2,'begin','wait'],[2,'expire','timeout'],[1,'commit']]),
  D01:scenario('Insertion before scrub',insert,'Fresh scrub sees committed insertion',[
    [2,'mask'],[1,'insert','contention'],[2,'rollback'],[1,'insert'],[2,'mask','wait'],[1,'commit'],[2,'mask'],[2,'commit']]),
  D02:scenario('Scrub rollback',payroll,'NOWAIT conflict then original rows visible',[
    [1,'mask'],[2,'line','contention'],[1,'rollback'],[2,'read'],[2,'commit']]),
  D03:scenario('Reconstruction','A and B payroll, A draft without dependent segments','Reject restoration, permit masked rebuild',[
    [1,'mask'],[1,'commit'],[2,'delete'],[2,'insert','immutableLine'],[2,'restore','immutableLine'],
    [2,'delete'],[2,'rebuild'],[2,'commit']]),
  D04:scenario('Business isolation',payroll,'B unchanged throughout A scrub',[
    [1,'mask'],[2,'readB'],[1,'commit'],[2,'readB'],[2,'commit']]),
  D05:scenario('Profile references',payroll,'Only A profile U references cleared',[
    [1,'mask'],[1,'commit'],[2,'clearRefs'],[1,'read'],[2,'commit'],[1,'read'],[1,'commit']]),
  D06:scenario('Financial history',payroll,'Final snapshot masked without financial changes',[
    [1,'mask'],[2,'read'],[1,'commit'],[2,'read'],[2,'commit']]),
  E01:scenario('Parent versus line',payroll,'Finalized parent rejects waiting line',[
    [1,'finalize'],[2,'line','wait'],[1,'commit'],[2,'line','immutableLine']]),
  E02:scenario('Segment versus parent',payroll,'Draft segment completes first, further edits refused',[
    [1,'segment'],[2,'finalize','wait'],[1,'commit'],[2,'finalize'],[2,'commit'],[1,'segment','immutableSegment']]),
  E03:scenario('Competing transitions',payroll,'Only first finalization survives',[
    [1,'finalize'],[2,'finalize','wait'],[1,'commit'],[2,'finalize','immutableRun']]),
  E04:scenario('Parent versus scrub',payroll,'NOWAIT aborts scrub, fresh scrub succeeds',[
    [1,'finalize'],[2,'mask','contention'],[1,'commit'],[2,'mask'],[2,'commit']]),
  E05:scenario('Parent before child',payroll,'Second writer cannot enter child first',[
    [1,'parent'],[2,'parent','wait'],[1,'child'],[1,'commit'],[2,'parent'],[2,'child'],[2,'commit']],
    'future writer lock contract'),
  E06:scenario('Draft and final guards',payroll,'Draft edit survives, final edits refused',[
    [1,'line'],[2,'finalize','wait'],[1,'commit'],[2,'finalize'],[2,'commit'],
    [1,'line','immutableLine'],[1,'delete','immutableLine'],[1,'segment','immutableSegment']]),
  F01:scenario('Read Committed',payroll,'Reader sees committed masking only',[
    [1,'mask'],[2,'read'],[1,'commit'],[2,'read'],[2,'commit']]),
  F02:scenario('Repeatable Read',payroll,'Reject before scrub',[
    [1,'rr'],[2,'read'],[1,'mask','repeatable'],[2,'commit']]),
  F03:scenario('Serializable',payroll,'Reject before scrub',[
    [1,'serial'],[2,'read'],[1,'mask','serializable'],[2,'commit']]),
  F04:scenario('Mixed isolation',insert,'Read Committed sees Repeatable Read insertion',[
    [1,'rr'],[1,'insert'],[2,'mask','wait'],[1,'commit'],[2,'mask'],[2,'commit']]),
  F05:scenario('Mid-scrub failure',payroll,'Partial private write discarded, no visible change',[
    [1,'partial'],[2,'read'],[1,'mask','injected'],[2,'read'],[2,'commit']],'synthetic failure injection'),
  F06:scenario('Whole transaction retries',counters,'Timeout, deadlock and serialization each restart once',[
    [1,'begin'],[2,'begin','wait'],[2,'expire','timeout'],[1,'commit'],[2,'retry'],[2,'commit'],
    [1,'beginB'],[2,'allocate'],[1,'begin','wait'],[2,'beginB','wait'],[2,'deadlock','deadlock'],
    [1,'begin'],[1,'commit'],[2,'retry'],[2,'commit'],
    [2,'serial'],[2,'allocate'],[2,'serialization','serialization'],[2,'retry'],[2,'commit']],
    'future retry contract with synthetic database errors'),
})
export type CaseId=keyof typeof catalogue
export function isCase(id:unknown):id is CaseId {
  return typeof id==='string' && Object.hasOwn(catalogue,id)
}
export function completeCase(id:CaseId, value:unknown) {
  const c=catalogue[id]
  return !!c && c===value && c.workers===2 && c.observer===1 && !!c.fixtures && !!c.expected &&
    !!c.purpose && !!c.support && !!c.cleanup && !!c.rollback &&
    Number.isInteger(c.timeoutMs) && c.timeoutMs>0 && c.steps.length===c.barriers.length &&
    new Set(c.barriers).size===c.steps.length &&
    c.steps.some(s=>s[0]===1) && c.steps.some(s=>s[0]===2) &&
    c.steps.every(([w,op,err],i)=>(w===1||w===2) && Object.hasOwn(actions,op) &&
      c.barriers[i]==='s'+(i+1)+'_w'+w+'_'+op && (err===undefined || err==='wait' || Object.hasOwn(diagnostics,err)))
}
