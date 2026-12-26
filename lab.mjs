// Synthetic, loopback-only experiment. No production routes, tokens or external requests.
// node lab.mjs  (Node 24). Each invocation gets its own empty temp directory.
import { DatabaseSync } from 'node:sqlite'
import { createServer } from 'node:http'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID, createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const group = 'synthetic-tenant/group-01', space = 'space-01', binding = 'binding-01'
const json = JSON.stringify
const digest = value => createHash('sha256').update(json(value)).digest('hex')
const check = (ok,status=409) => { if(!ok) throw status }
const text = s => typeof s === 'string' && s.trim().length > 0
const shared = id => /^monica:project:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)
function key(kind,row) {
  if(kind === 'hosts'){
    check(text(row.member_id) && (!('identity_source' in row) || row.identity_source === 'welink-cli'),422)
    return json([kind,row.member_id])
  }
  check(kind==='projects' && text(row.repo_id),422)
  if('source' in row) check(text(row.source?.member_id) && text(row.source?.local_repo_id),422)
  return json(shared(row.repo_id) || !row.source ? [kind,row.repo_id] : [kind,row.source.member_id,row.source.local_repo_id])
}

function service(file) {
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS teams(team TEXT PRIMARY KEY, epoch TEXT, metadata TEXT, hash TEXT, frozen INTEGER);
    CREATE TABLE IF NOT EXISTS objects(team TEXT, key TEXT, version INTEGER, kind TEXT, value TEXT, PRIMARY KEY(team,key));
    CREATE TABLE IF NOT EXISTS receipts(team TEXT, actor TEXT, operation TEXT, hash TEXT, reply TEXT, PRIMARY KEY(team,actor,operation));
    CREATE TABLE IF NOT EXISTS members(team TEXT, actor TEXT, PRIMARY KEY(team,actor));`)
  const q = sql => db.prepare(sql)
  const item = k => q('SELECT * FROM objects WHERE team=? AND key=?').get(group,k)
  function snapshot() {
    const metadata = JSON.parse(q('SELECT metadata FROM teams WHERE team=?').get(group).metadata)
    const doc = {...metadata, hosts:[],projects:[]}
    for(const row of q('SELECT kind,value FROM objects WHERE team=? AND value IS NOT NULL ORDER BY rowid').all(group))
      doc[row.kind].push(JSON.parse(row.value))
    return doc
  }
  function migrate(doc,crash) {
    const {hosts,projects,...meta} = doc
    check(meta.schema_version===1 && meta.identity_source==='welink-cli' && meta.team_group_id===group && meta.team_space_id===space && Array.isArray(hosts) && Array.isArray(projects),422)
    const old=q('SELECT hash FROM teams WHERE team=?').get(group)
    if(old){ check(old.hash===digest(doc)); return {alreadyImported:true} }
    q('INSERT INTO teams VALUES (?,?,?,?,0)').run(group,binding,json(meta),digest(doc))
    for(const kind of ['hosts','projects']) {
      for(const row of doc[kind]){
        const k=key(kind,row)
        check(!item(k),422) // quarantine ambiguous legacy targets; never collapse them
        q('INSERT INTO objects VALUES(?,?,1,?,?)').run(group,k,kind,json(row))
        if(crash) process.exit(72)
      }
    }
    assert.deepStrictEqual(snapshot(),doc)
    return {imported:true}
  }
  function apply(actor,{kind,row,base,remove=false}) {
    const k=key(kind,row), current=item(k)
    const before=current?.value && JSON.parse(current.value)
    if(kind==='hosts') {
      check(actor===row.member_id && !remove && text(row.orca_endpoint),403)
      row={...(before||{}),member_id:actor,identity_source:'welink-cli',orca_endpoint:row.orca_endpoint}
    } else {
      check(row.source?.member_id===actor && (!before || before.source?.member_id===actor),403)
      if(remove) check(shared(row.repo_id) && !!before)
      if(!remove && before) {
        check(!shared(row.repo_id))
        row={...before,...row,source:before.source}
      }
    }
    check((current?.version??0)===base)
    q(`INSERT INTO objects VALUES(?,?,?,?,?) ON CONFLICT(team,key)
       DO UPDATE SET version=excluded.version,value=excluded.value`).run(group,k,base+1,kind,remove?null:json(row))
    return {key:k,version:base+1}
  }
  function route(token,req){
    // Fixture only: sessions, directory and revoked membership are synthetic.
    const actor=new Map([['phoneA','a'],['desktopA','a'],['desktopB','b'],['fixtureAdmin','operator']]).get(token)
    check(actor,401)
    check(req.team===group && req.epoch===binding,403)
    if(actor==='operator'){
      if(req.cmd==='membership'){
        db.exec('DELETE FROM members')
        for(const name of req.names) q('INSERT INTO members VALUES(?,?)').run(group,name)
        return {}
      }
      if(req.cmd==='import') return migrate(req.doc,req.crash)
      if(req.cmd==='freeze') {q('UPDATE teams SET frozen=1 WHERE team=?').run(group); return snapshot()}
      check(false,403)
    }
    check(q('SELECT 1 FROM members WHERE team=? AND actor=?').get(group,actor),403)
    check(['read','write'].includes(req.cmd),403)
    const team=q('SELECT * FROM teams WHERE team=? AND epoch=?').get(group,binding)
    check(team,404)
    check(!team.frozen,423)
    if(req.cmd==='read') {
      const data=snapshot()
      return req.part ? data[req.part] : data
    }
    check(req.cmd==='write' && text(req.op) && req.changes.length>0,422)
    const hash=digest(req.changes)
    const old=q('SELECT * FROM receipts WHERE team=? AND actor=? AND operation=?').get(group,actor,req.op)
    if(old){ check(old.hash===hash); return JSON.parse(old.reply) }
    const result=req.changes.map(change=>apply(actor,change))
    q('INSERT INTO receipts VALUES(?,?,?,?,?)').run(group,actor,req.op,hash,json(result))
    return result
  }
  const server=createServer(async(request,response)=>{
    let started=false
    try{
      let raw=''
      for await (const chunk of request) raw+=chunk
      const body=JSON.parse(raw)
      if(request.headers.barrier){
        const released=once(process,'message')
        process.send('waiting')
        await released
      }
      db.exec(body.cmd==='read'?'BEGIN':'BEGIN IMMEDIATE')
      started=true
      const result=route(request.headers.authorization,body)
      db.exec('COMMIT')
      started=false
      if(request.headers.drop) return response.destroy()
      response.end(json(result))
    } catch(e){
      if(started) db.exec('ROLLBACK')
      response.statusCode=Number.isInteger(e)?e:500
      response.end('null')
    }
  })
  server.listen(0,'127.0.0.1',()=>process.send(server.address().port))
  process.on('disconnect',()=>process.exit(0))
}
if(process.argv[2]==='worker') service(process.argv[3])
else if(process.argv[2]==='client') {
  const [url,path,payload]=process.argv.slice(3)
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/)
  if(payload) writeFileSync(path,payload)
  const body=JSON.parse(readFileSync(path,'utf8'))
  try {
    const response=await fetch(url,{method:'POST',body:json({team:group,epoch:binding,...body}),headers:{authorization:'desktopA',...(payload?{drop:'1'}:{})}})
    assert.equal(response.status,200)
    assert.equal((await response.json())[0].version,4)
    assert(!payload)
  } catch(e){
    if(!payload || e.name!=='TypeError') throw e
  }
} else await experiment()

async function experiment(){
  const dir=mkdtempSync(join(tmpdir(),'monica-lab-'))
  const workers=new Set()
  const dbFile=join(dir,'lab.sqlite')
  const log={runtime:process.version,scope:'isolated simulated identity and frozen input, 2 HTTP workers / 1 local SQLite WAL, no external network',checks:[],latency:{}}
  async function start(file=dbFile){
    const proc=fork(fileURLToPath(import.meta.url),['worker',file])
    workers.add(proc)
    proc.once('exit',()=>workers.delete(proc))
    const [port]=await once(proc,'message')
    return {proc,url:'http://127.0.0.1:'+port}
  }
  async function stop(w){
    const done=once(w.proc,'exit')
    w.proc.kill()
    await done
  }
  let count=0
  async function send(w,token,body,status=200,flags={}){
    count++
    let res
    try {
      res=await fetch(w.url,{method:'POST',body:json({team:group,epoch:binding,...body}),headers:{authorization:token,...flags},signal:AbortSignal.timeout(10000)})
    } catch(e){
      if(status===0 && e.name==='TypeError') return
      throw e
    }
    assert.equal(res.status,status,body.cmd)
    return res.json()
  }
  try {
    let left=await start(), right=await start()
    const A='desktopA',B='desktopB',admin='fixtureAdmin'
    const members=(names,worker=left)=>send(worker,admin,{cmd:'membership',names})
    const read={cmd:'read'}, put=(...changes)=>({cmd:'write',op:randomUUID(),changes})
    const host=(member_id,n)=>({identity_source:'welink-cli',member_id,orca_endpoint:'host-'+member_id+'-'+n+'.invalid:8888'})
    const change=(row,base=0,remove=false)=>({kind:row.repo_id?'projects':'hosts',row,base,remove})
    const project=(id,member_id='a',local_repo_id='local-'+id)=>({repo_id:id,source:{member_id,local_repo_id}})
    const multi=project('monica:project:12345678-1234-4234-8234-123456789abc')
    const single=project('old-repo')
    single.source.future='retained'
    single.future={a:false}
    const original={team_group_id:group,team_space_id:space,schema_version:1,identity_source:'welink-cli',extra:[1,true,'中文'],
      hosts:Array.from('abcdefghij',(id)=>({...host(id,0),name:id,avatar:'local',host_id:'id-'+id,extra:123})),
      projects:[single,multi,{repo_id:'legacy'},...['c','d','e','f'].map(k=>project('repo-'+k,k))]}
    const expected=structuredClone(original)
    const checkState=async(name)=>{
      assert.deepStrictEqual(await send(left,A,read),expected)
      assert.deepStrictEqual(await send(right,A,read),expected)
      log.checks.push(name)
    }
    const load={cmd:'import',doc:original}
    await members(['a','b'])
    await send(left,A,load,403)
    await send(left,admin,{...load,doc:{...original,team_space_id:'wrong'}},422)
    await send(left,admin,{...load,doc:{...original,projects:[...original.projects,project('ambiguous','a',single.source.local_repo_id)]}},422)
    await send(right,B,read,404)
    const crashed=once(left.proc,'exit')
    await send(left,admin,{...load,crash:true},0)
    assert.equal((await crashed)[0],72)
    await send(right,B,read,404)
    left=await start()
    await send(left,admin,load)
    assert.equal((await send(right,admin,load)).alreadyImported,true)
    await send(right,admin,{...load,doc:{...original,extra:null}},409)
    await checkState('10 hosts + 7 projects: v1 import preserves unknown fields, order and legacy row; wrong binding, ambiguous input, non-admin denied; process death before commit rolls back, retry and duplicate import safe')
    await send(left,A,put(change(host('a',1),1)))
    Object.assign(expected.hosts[0],host('a',1))
    await send(right,B,put(change(host('b',1),1)))
    Object.assign(expected.hosts[1],host('b',1))
    await send(right,'phoneA',put(change(host('a',2),1)),409)
    await checkState('sequential stale snapshots: unrelated changes survive; same account stale write conflicts')
    const race=async(token1,msg1,token2,msg2,s1=200,s2=200)=>{
      const waiting=Promise.all([left,right].map(w=>once(w.proc,'message')))
      const replies=Promise.all([send(left,token1,msg1,s1,{barrier:'1'}),send(right,token2,msg2,s2,{barrier:'1'})])
      assert.deepStrictEqual((await waiting).map(([m])=>m),['waiting','waiting'])
      left.proc.send('go');right.proc.send('go')
      return replies
    }
    await race(A,put(change(host('a',2),2)),B,put(change(host('b',2),2)))
    Object.assign(expected.hosts[0],host('a',2))
    Object.assign(expected.hosts[1],host('b',2))
    await checkState('parallel independent hosts commit')
    const newRepo=project('new-repo','a',single.source.local_repo_id)
    await race(B,put(change(host('b',3),3)),A,put(change(newRepo,1)))
    Object.assign(expected.hosts[1],host('b',3))
    expected.projects[0].repo_id=newRepo.repo_id
    await checkState('parallel host and repository replacement preserve extensions')
    await send(left,B,put(change({...multi,source:{...multi.source,member_id:'b'}},1,true)),403)
    await race(A,put(change(multi,1,true)),'phoneA',put(change(multi)),200,409)
    expected.projects.splice(1,1)
    await send(right,A,put(change(multi)),409)
    await checkState('shared project unregister versus stale register, tombstone prevents resurrection; non-owner denied')
    await send(left,A,put(change(host('a',4),3),change(newRepo,1)),409)
    await checkState('batch conflict leaves no partial change')
    const request=put(change(host('a',4),3))
    const pending=join(dir,'pending.json')
    async function client(payload=[]){
      count++
      const proc=fork(fileURLToPath(import.meta.url),['client',left.url,pending,...payload])
      assert.equal((await once(proc,'exit'))[0],0)
    }
    await client([json(request)])
    Object.assign(expected.hosts[0],host('a',4))
    await checkState('socket destroyed after commit: other reader sees committed value')
    await stop(left);await stop(right)
    await send(left,A,request,0)
    left=await start();right=await start()
    await client()
    const restored=JSON.parse(readFileSync(pending,'utf8'))
    const [r1,r2]=await race(A,restored,'phoneA',restored)
    assert.deepStrictEqual(r1,r2);assert.equal(r1[0].version,4)
    await send(right,A,{...request,changes:[change(host('a',9),4)]},409)
    await checkState('both servers killed, offline failure, restart, persisted pending request replayed twice concurrently; same key changed payload denied')
    await send(left,'expired',read,401)
    await send(left,A,{...read,team:'other'},403)
    await send(right,B,{...read,epoch:'previous'},403)
    await send(left,B,request,403)
    await members(['b'])
    await send(left,A,read,403)
    await send(right,A,request,403)
    await members(['a','b'])
    await checkState('fixture session invalidation, wrong group/binding, account switch, membership revoked including receipt replay, rejoin')
    const entrants=[project('concurrent-A','a','same-local'),project('concurrent-B','a','same-local')]
    const waiting=Promise.all([left,right].map(w=>once(w.proc,'message')))
    const both=[left,right].map((worker,index)=>{
      count++
      return fetch(worker.url,{method:'POST',body:json({team:group,epoch:binding,...put(change(entrants[index]))}),headers:{authorization:index?'desktopA':'phoneA',barrier:'1'}})
    })
    await waiting
    left.proc.send('go');right.proc.send('go')
    const codes=(await Promise.all(both)).map(response=>response.status)
    assert.deepStrictEqual([...codes].sort(),[200,409])
    expected.projects.push(entrants[codes.indexOf(200)])
    await checkState('two concurrent registrations for the same base: one commits, one returns conflict')
    const extra=project('new-repo','b')
    await send(left,B,put(change(extra)))
    expected.projects.push(extra)
    await checkState('same remote by another owner kept independently')

    async function measure(name,fn) {
      const samples=[],n=count
      for(let i=0;i<20;i++){
        const t=performance.now()
        await fn(i)
        samples.push(performance.now()-t)
      }
      samples.sort((a,b)=>a-b)
      log.latency[name]={runs:samples.length,requests:count-n,medianMs:+((samples[9]+samples[10])/2).toFixed(3),p95Ms:+samples[18].toFixed(3)}
    }
    await measure('directoryRead',()=>send(left,A,read))
    await measure('hostsRead',()=>send(left,A,{...read,part:'hosts'}))
    await measure('hostUpdate',async i=>{
      const next=host('a',5+i)
      await send(left,A,put(change(next,4+i)))
      Object.assign(expected.hosts[0],next)
    })
    await measure('projectRegister',async i=>{
      const next=project('new-'+i)
      await send(left,A,put(change(next)))
      expected.projects.push(next)
    })
    await checkState('measurement writes reflected after commit')
    const back=await send(left,admin,{cmd:'freeze'})
    assert.deepStrictEqual(back,expected)
    await send(right,A,put(change(host('a',100),24)),423)
    const clean=await start(join(dir,'restored.sqlite'))
    await members(['a','b'],clean)
    await send(clean,admin,{cmd:'import',doc:back})
    assert.deepStrictEqual(await send(clean,A,read),expected)
    log.checks.push('freeze blocks writes; v1 export including new data equals independent expectation; fresh database reimport deep equal')
    log.exported={hosts:back.hosts.length,projects:back.projects.length}
    log.httpAttempts=count
    log.limits=['Loopback only; no CLI, OneBox, production group, enterprise authentication, avatar fetches, remote TCP checks, real UI or end-to-end timings.','Static binding, test principals and synthetic ACL only. No actual source write fence.','Ambiguous legacy single-source entries stop import. Object values and order compared, not raw bytes. v1 cannot carry tombstones, versions or receipts.','Node client restarted from pending JSON; actual desktop restart not tested. Versions supplied by harness; read API not a production contract.']
    console.log(JSON.stringify(log,null,2))
  } finally {
    await Promise.all([...workers].map(proc=>stop({proc})))
    rmSync(dir,{recursive:true,force:true})
  }
}
