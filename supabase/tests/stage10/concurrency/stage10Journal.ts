import { createHash, randomUUID } from 'node:crypto'
import { closeSync, constants as c, fstatSync, fsyncSync, lstatSync, mkdirSync,
  openSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync,
  writeFileSync, type Stats } from 'node:fs'
import { join, resolve } from 'node:path'
import { check, inspect, transition, validate, workersSettled, type WorkerEvent, type Evidence, type Phase, type Snapshot } from './stage10Lifecycle.ts'
import { adapterProbe, type Probe } from './stage10Registry.ts'
import { readManifest } from './stage10Manifest.ts'

const sha = (data: string) => createHash('sha256').update(data).digest('hex')
const filename = (seq: number) => seq + '.json'
const encode = (seq: number, previous: string | null, snapshot: Snapshot) =>
  JSON.stringify({version:1,seq,previous,snapshot}) + '\n'

function privateNode(st: Stats, dir: boolean) {
  check(st.uid === process.geteuid!() && (st.mode & 0o7777) === (dir ? 0o700 : 0o600) &&
    (dir ? st.isDirectory() : st.isFile() && st.nlink === 1))
}
function directory(path: string) {
  check(path === resolve(path) && realpathSync.native(path) === path)
  const st = lstatSync(path)
  privateNode(st,true)
  return st
}
function syncDir(path: string) {
  const fd = openSync(path,c.O_RDONLY | c.O_DIRECTORY | c.O_NOFOLLOW)
  try { privateNode(fstatSync(fd),true); fsyncSync(fd) } finally { closeSync(fd) }
}
function load(path: string) {
  const st = lstatSync(path)
  privateNode(st,false)
  const fd = openSync(path,c.O_RDONLY | c.O_NOFOLLOW | c.O_NONBLOCK)
  try {
    const actual = fstatSync(fd)
    privateNode(actual,false)
    check(actual.ino === st.ino && actual.dev === st.dev && actual.size <= 4096)
    return readFileSync(fd,'utf8')
  } finally { closeSync(fd) }
}
function publish(dir: string, name: string, data: string) {
  const tmp = join(dir,'pending')
  const fd = openSync(tmp,c.O_WRONLY | c.O_CREAT | c.O_EXCL | c.O_NOFOLLOW,0o600)
  try {
    privateNode(fstatSync(fd),false)
    writeFileSync(fd,data)
    fsyncSync(fd)
  } finally { closeSync(fd) }
  renameSync(tmp,join(dir,name))
  syncDir(dir)
}

function replay(dir: string, anchor: string) {
  readManifest()
  const genesis = load(join(dir,'..','stage10.genesis'))
  const head = load(join(dir,'HEAD'))
  check(head === anchor + '\n' && /^[0-9a-f]{64}$/.test(anchor))
  const entries = readdirSync(dir)
  const count = entries.length - 2 // HEAD and exclusive lock directory
  check(count > 0 && entries.includes('lock'))
  const history: Snapshot[] = []
  let previous: string | null = null
  for (let i=0; i<count; i++) {
    const raw = load(join(dir,filename(i)))
    let snapshot: Snapshot
    try { snapshot = JSON.parse(raw).snapshot } catch { throw new Error('Invalid journal encoding') }
    validate(history,snapshot)
    check(raw === encode(i,previous,snapshot))
    history.push(snapshot)
    previous = sha(raw)
    if (i === 0) check(genesis === previous + '\n')
  }
  check(previous === anchor)
  return history
}

export type Access = {
  read(): { head: string, snapshot: Snapshot }
  inspect(e: Evidence): ReturnType<typeof inspect>
  canStart(head:string, probe:Probe):boolean
  worker(head: string, event: WorkerEvent): string
  advance(head: string, phase: Phase, e: Evidence): string
}

// A lease (synchronous or native Promise) spans the entire callback. A killed writer leaves the lock
// behind. There is deliberately no unlock-stale, reset or automatic bootstrap API.
function lease<T>(root: string, initial: Evidence | null, expected: string,
  callback: (a: Access) => T): T {
  directory(root)
  const dir = join(root,'stage10-wpqhaudrhvbulfejmvkk')
  if (initial) {
    check(readdirSync(root).length === 0)
    const first = transition([],'clear',structuredClone(initial))
    mkdirSync(dir,0o700)
    publish(root,'stage10.genesis',sha(encode(0,null,first))+'\n')
    syncDir(root)
  }
  const original = directory(dir)
  const lock = join(dir,'lock')
  mkdirSync(lock,0o700)
  syncDir(dir)
  const owner = directory(lock)
  let active = true
  let writing = false
  let head = expected
  function held() {
    check(active && directory(dir).ino === original.ino && directory(lock).ino === owner.ino)
  }
  function read() {
    held()
    check(!writing)
    return replay(dir,head)
  }
  function append(history: Snapshot[], snapshot: Snapshot) {
    validate(history,snapshot)
    const data = encode(history.length,history.length ? head : null,snapshot)
    held()
    writing = true
    publish(dir,filename(history.length),data)
    head = sha(data)
    publish(dir,'HEAD',head+'\n')
    replay(dir,head)
    writing = false
    return head
  }
  let deferred=false
  try {
    if (initial) append([],transition([],'clear',initial))
    const start = read().at(-1)!
    const result=callback({
      read() { return {head,snapshot:read().at(-1)!} },
      inspect(e) {
        const history=read()
        const latest=history.at(-1)!
        check(workersSettled(history.filter(h=>h.run===latest.run && h.event).map(h=>h.event!)))
        return inspect(latest,structuredClone(e))
      },
      canStart(anchor,probe) {
        const history=read()
        const latest=history.at(-1)!
        if (initial || start.state!=='clear' || anchor!==head || !adapterProbe(probe) ||
            latest.state!=='installed') return false
        const events=history.filter(h=>h.run===latest.run && h.event).map(h=>h.event!)
        return workersSettled(events) && !events.some(e=>e.probe===probe)
      },
      worker(anchor,event) {
        check(!initial && start.state==='clear' && anchor===head)
        const history=read()
        return append(history,{...history.at(-1)!,observer:randomUUID(),event:structuredClone(event)})
      },
      advance(anchor,phase,e) {
        check(!initial && start.state === 'clear' && anchor === head)
        const history=read()
        return append(history,transition(history,phase,structuredClone(e)))
      },
    })
    if (result instanceof Promise) {
      deferred=true
      return result.finally(release) as T
    }
    return result
  } finally {
    if (!deferred) release()
  }
  function release() {
    // On uncertain writes preserve the lock and all intermediate evidence.
    if (!writing) {
      held()
      active = false
      rmdirSync(lock)
      syncDir(dir)
    } else active = false
  }
}

// First use only, requires an existing private coordinator root and clean evidence.
export function initialize(root: string, clean: Evidence) {
  check(!!clean)
  return lease(root,clean,'',a => a.read().head)
}
export function withJournal<T>(root: string, trustedHead: string, callback: (a: Access) => T) {
  return lease(root,null,trustedHead,callback)
}
