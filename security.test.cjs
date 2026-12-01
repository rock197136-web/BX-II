// Run against Firestore emulator; never targets a live project.
// npm install --no-save firebase@10.13.0 @firebase/rules-unit-testing@3.0.4
// Start the official Firestore emulator JAR bound to 127.0.0.1 with project demo-bx-ii.
// FIRESTORE_EMULATOR_HOST=127.0.0.1:8181 node --test security.test.cjs
// No Firebase CLI, production credentials, or external network is required.
// Fail closed before loading Firebase: this suite can only connect to loopback.
const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '';
if (!/^(127\.0\.0\.1|localhost):[0-9]+$/.test(emulatorHost)) throw new Error('Loopback FIRESTORE_EMULATOR_HOST required');
const net = require('node:net');
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  let first=args[0];
  if (Array.isArray(first)) first=first[0];
  const host=typeof first==='object' ? first.host : (typeof args[1]==='string' ? args[1] : 'localhost');
  if (!['127.0.0.1','localhost','::1'].includes(host || 'localhost')) throw new Error('External test connection blocked: '+host);
  return originalConnect.apply(this,args);
};
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const dep = process.env.BX_TEST_NODE_MODULES ? createRequire(path.join(process.env.BX_TEST_NODE_MODULES, '../package.json')) : require;
const { initializeTestEnvironment, assertSucceeds, assertFails } = dep('@firebase/rules-unit-testing');
const { doc, setDoc, getDoc, getDocs, collection, query, where, writeBatch, serverTimestamp, updateDoc, deleteDoc } = dep('firebase/firestore');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
let env, owner, viewer, referee, stranger;
const eventId = 'event-00000000000000000001';
const refCode = 'REF1', viewCode = 'VIW1';
const meta = () => ({name:'BX-II security test',pointsToWin:4,format:'knockout',status:'registration',players:[],teams:[],currentRound:1,ownerId:'owner',codeRevision:1,viewerCode:viewCode,updatedAt:serverTimestamp()});
const match = (id='M1') => ({id,round:1,playerA:'P01',playerB:'P02',log:[],pointsA:0,pointsB:0,status:'pending',winner:null,completedAt:null});
const code = (kind,target=eventId,revision=1) => ({kind,target,revision,createdAt:serverTimestamp()});
const member = (role,c,revision=1) => ({role,code:c,revision});
before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('FIRESTORE_EMULATOR_HOST required: live-project tests are forbidden');
  env = await initializeTestEnvironment({projectId:'demo-bx-ii',firestore:{rules:fs.readFileSync(path.join(__dirname,'firestore.rules'),'utf8')}});
  await env.clearFirestore();
  owner=env.authenticatedContext('owner').firestore();
  viewer=env.authenticatedContext('viewer').firestore();
  referee=env.authenticatedContext('referee').firestore();
  stranger=env.authenticatedContext('stranger').firestore();
});
after(async () => { await env?.cleanup(); });
test('owner creates event, two code capabilities, private access and 64 matches atomically',async()=>{
  const batch=writeBatch(owner);
  batch.set(doc(owner,'events',eventId),meta());
  batch.set(doc(owner,'eventCodes',refCode),code('ref'));
  batch.set(doc(owner,'eventCodes',viewCode),code('viewer'));
  batch.set(doc(owner,'events',eventId,'private','access'),{refCode,revision:1});
  for(let i=0;i<64;i++)batch.set(doc(owner,'events',eventId,'matches','M'+i),match('M'+i));
  await assertSucceeds(batch.commit());
});
test('unauthenticated users cannot read codes/events or write',async()=>{
  const db=env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db,'eventCodes',refCode)));
  await assertFails(getDoc(doc(db,'events',eventId)));
  await assertFails(setDoc(doc(db,'events',eventId,'matches','X'),match('X')));
});
test('stranger cannot read/list events, list codes, read matches or private referee code',async()=>{
  await assertFails(getDoc(doc(stranger,'events',eventId)));
  await assertFails(getDocs(collection(stranger,'events')));
  await assertFails(getDocs(query(collection(stranger,'events'),where('viewerCode','==',viewCode))));
  await assertFails(getDocs(collection(stranger,'eventCodes')));
  await assertFails(getDocs(collection(stranger,'events',eventId,'matches')));
  await assertFails(getDoc(doc(stranger,'events',eventId,'private','access')));
});
test('code holders can acquire exact viewer/referee roles and read match query',async()=>{
  await assertSucceeds(getDoc(doc(viewer,'eventCodes',viewCode)));
  await assertSucceeds(setDoc(doc(viewer,'events',eventId,'members','viewer'),member('viewer',viewCode)));
  await assertSucceeds(setDoc(doc(referee,'events',eventId,'members','referee'),member('referee',refCode)));
  await assertSucceeds(getDoc(doc(viewer,'events',eventId)));
  const result=await assertSucceeds(getDocs(collection(viewer,'events',eventId,'matches')));
  assert.equal(result.size,64);
});
test('viewer cannot promote role with viewer code, write, delete, read private code or another membership',async()=>{
  await assertFails(setDoc(doc(viewer,'events',eventId,'members','viewer'),member('referee',viewCode)));
  await assertFails(updateDoc(doc(viewer,'events',eventId),{name:'hijacked',updatedAt:serverTimestamp()}));
  await assertFails(setDoc(doc(viewer,'events',eventId,'matches','M0'),match('M0')));
  await assertFails(deleteDoc(doc(viewer,'events',eventId,'matches','M0')));
  await assertFails(getDoc(doc(viewer,'events',eventId,'private','access')));
  await assertFails(getDoc(doc(viewer,'events',eventId,'members','referee')));
  await assertFails(setDoc(doc(viewer,'events',eventId,'members','stranger'),member('viewer',viewCode)));
});
test('current referee can score and read current private alias',async()=>{
  await assertSucceeds(updateDoc(doc(referee,'events',eventId,'matches','M0'),{pointsA:1,log:[{side:'A',finish:'SPIN',points:1}]}));
  await assertSucceeds(getDoc(doc(referee,'events',eventId,'private','access')));
});
test('referee can publish panels and shuffle progress, including interrupted shuffle',async()=>{
  const panels=Array.from({length:4},(_,i)=>({id:'panel'+i,matchId:'M'+i,label:'Table '+i}));
  await assertSucceeds(updateDoc(doc(referee,'events',eventId),{refereePanels:panels,updatedAt:serverTimestamp()}));
  for(const step of [0,1,5,-1])await assertSucceeds(updateDoc(doc(referee,'events',eventId),{shuffleAt:Date.now(),shuffleCount:5,shuffleStep:step,shuffleTick:Date.now(),updatedAt:serverTimestamp()}));
});
test('referee writes 64 complete elimination matches in a batch',async()=>{
  const b=writeBatch(referee);
  for(let i=0;i<64;i++)b.set(doc(referee,'events',eventId,'matches','M'+i),{...match('M'+i),nextMatchId:'M63',nextSlot:'A',loserNextMatchId:null,loserNextSlot:null,isBye:false,thirdPlace:false,bracket:'winners',bracketRound:1,sourceA:{player:'P01'},sourceB:{player:'P02'},quickWin:false,forfeited:false,displayMatchNo:i+1,bracketStage:'live'});
  await assertSucceeds(b.commit());
});
test('3v3 battle payload is accepted for current referee',async()=>{
  await assertSucceeds(setDoc(doc(referee,'events',eventId,'matches','TEAM'),{...match('TEAM'),teamBattle:{orderA:['A1','A2','A3'],orderB:['B1','B2','B3'],damage:{A1:0,B1:1},eliminated:[],activeA:'A1',activeB:'B1',queueA:['A2','A3'],queueB:['B2','B3'],started:true},log:[{side:'A',finish:'SPIN',points:1,loserMemberId:'B1'}]}));
});
test('invalid ownership, missing fields, enum/type/range/schema payloads are rejected on create and update',async()=>{
  await assertFails(setDoc(doc(stranger,'events','event-00000000000000000002'),meta()));
  for(const patch of [{ownerId:'stranger'},{name:'X'.repeat(201)},{pointsToWin:'four'},{pointsToWin:-1},{format:'admin'},{status:'deleted'},{extraData:'bad'},{players:Array(257).fill({})}]){
    await assertFails(updateDoc(doc(owner,'events',eventId),{...patch,updatedAt:serverTimestamp()}));
    await assertFails(setDoc(doc(owner,'events','event-00000000000000000002'),{...meta(),...patch}));
  }
  const missing=meta();delete missing.name;
  await assertFails(setDoc(doc(owner,'events','event-00000000000000000002'),missing));
  await assertFails(updateDoc(doc(owner,'events',eventId),{updatedAt:new Date(0)}));
  await assertFails(updateDoc(doc(referee,'events',eventId,'matches','M0'),{pointsA:-1}));
  await assertFails(updateDoc(doc(referee,'events',eventId,'matches','M0'),{extraData:'bad'}));
  await assertFails(updateDoc(doc(referee,'events',eventId,'matches','M0'),{id:'wrong-id'}));
});
test('codes cannot be overwritten, deleted, reserved against someone else or used across tournaments',async()=>{
  await assertFails(updateDoc(doc(owner,'eventCodes',refCode),{target:'evil'}));
  await assertFails(deleteDoc(doc(owner,'eventCodes',refCode)));
  await assertFails(setDoc(doc(stranger,'eventCodes','BAD1'),code('ref')));
  await assertFails(setDoc(doc(stranger,'events','event-00000000000000000002','members','stranger'),member('referee',refCode)));
  await assertFails(setDoc(doc(stranger,'events','event-00000000000000000002','matches','M0'),match('M0')));
});
test('share codes require exactly four uppercase letters/digits on IDs and all capability fields',async()=>{
  for(const bad of ['ABC','ABCDE','ABCDEFGH','abc1','AB-1']){
    await assertFails(setDoc(doc(owner,'eventCodes',bad),code('ref')));
    await assertFails(getDoc(doc(owner,'eventCodes',bad)));
    await assertFails(setDoc(doc(owner,'events','invalid-code-event-00001'),{...meta(),viewerCode:bad}));
    await assertFails(updateDoc(doc(owner,'events',eventId),{viewerCode:bad,updatedAt:serverTimestamp()}));
    await assertFails(setDoc(doc(owner,'events',eventId,'private','access'),{refCode:bad,revision:1}));
    await assertFails(setDoc(doc(stranger,'events',eventId,'members','stranger'),member('referee',bad)));
  }
});
test('referee rotates codes atomically and retains own access by refreshing membership',async()=>{
  const b=writeBatch(referee);
  b.update(doc(referee,'events',eventId),{viewerCode:'VIW2',codeRevision:2,updatedAt:serverTimestamp()});
  b.set(doc(referee,'eventCodes','REF2'),code('ref',eventId,2));
  b.set(doc(referee,'eventCodes','VIW2'),code('viewer',eventId,2));
  b.set(doc(referee,'events',eventId,'private','access'),{refCode:'REF2',revision:2});
  b.set(doc(referee,'events',eventId,'members','referee'),member('referee','REF2',2));
  await assertSucceeds(b.commit());
  await assertSucceeds(updateDoc(doc(referee,'events',eventId,'matches','M0'),{pointsA:2}));
});
test('rotation preserves existing viewer read but rejects old code joins and stale referee writes',async()=>{
  await assertSucceeds(getDoc(doc(viewer,'events',eventId)));
  await assertFails(setDoc(doc(stranger,'events',eventId,'members','stranger'),member('viewer',viewCode)));
  await assertFails(setDoc(doc(stranger,'events',eventId,'members','stranger'),member('referee',refCode)));
  await env.withSecurityRulesDisabled(async ctx=>setDoc(doc(ctx.firestore(),'events',eventId,'members','stranger'),member('referee',refCode)));
  await assertSucceeds(getDoc(doc(stranger,'events',eventId)));
  await assertFails(updateDoc(doc(stranger,'events',eventId,'matches','M0'),{pointsA:9}));
  await assertFails(getDoc(doc(stranger,'events',eventId,'private','access')));
  await assertSucceeds(setDoc(doc(stranger,'events',eventId,'members','stranger'),member('referee','REF2',2)));
  await assertSucceeds(updateDoc(doc(stranger,'events',eventId,'matches','M0'),{pointsA:3}));
});
test('archives and detail are restricted to owner, including email and full bracket',async()=>{
  const head={title:'saved event',format:'knockout',playerCount:2,matchCount:1,champion:'A',runnerUp:'B',third:null,savedRole:'referee',playerNames:['A','B'],originalEventCode:eventId,completedAt:Date.now(),ownerId:'owner',ownerName:'test',ownerEmail:'test@example.invalid',archivedAt:serverTimestamp(),detailSplit:true};
  const b=writeBatch(owner);
  b.set(doc(owner,'archives','arc1'),head);
  b.set(doc(owner,'archives','arc1','detail','main'),{ownerId:'owner',players:[],matches:[match()]});
  await assertSucceeds(b.commit());
  await assertSucceeds(getDocs(query(collection(owner,'archives'),where('ownerId','==','owner'))));
  await assertSucceeds(getDoc(doc(owner,'archives','arc1','detail','main')));
  await assertFails(getDocs(collection(viewer,'archives')));
  await assertFails(getDoc(doc(viewer,'archives','arc1')));
  await assertFails(getDoc(doc(viewer,'archives','arc1','detail','main')));
  await assertFails(updateDoc(doc(owner,'archives','arc1'),{ownerId:'viewer'}));
  await assertFails(updateDoc(doc(owner,'archives','arc1'),{title:'X'.repeat(201)}));
  await assertFails(setDoc(doc(owner,'archives','missing','detail','main'),{ownerId:'owner',players:[],matches:[]}));
});
test('unrecognized collections are denied even to authenticated users',async()=>{
  await assertFails(setDoc(doc(owner,'users','owner'),{isAdmin:true}));
  await assertFails(getDocs(collection(owner,'users')));
});

// Integration: execute the exact production cloudSync method bodies with the
// modular SDK connected to the emulator. Only auth identity and UI globals are
// injected; no database operation is mocked.
function actualCloud(uid, role='referee') {
  const html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
  const start=html.indexOf('        let currentCode = null;');
  const end=html.indexOf("        window.dispatchEvent(new Event('cloudsync-ready'));",start);
  assert(start>=0 && end>start,'production cloudSync block located');
  const sdk=dep('firebase/firestore');
  const db=env.authenticatedContext(uid).firestore();
  const archiveUid=uid+'-google';
  const archiveDb=env.authenticatedContext(archiveUid,{email:archiveUid+'@example.invalid',name:'Integration user'}).firestore();
  const stable=value=>Array.isArray(value)?value.map(stable):value&&Object.getPrototypeOf(value)===Object.prototype?Object.fromEntries(Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>[k,stable(value[k])])):value;
  const deps={...sdk,db,archiveDb,gameAuth:{currentUser:{uid}},currentUser:{uid:archiveUid,displayName:'Integration user',email:archiveUid+'@example.invalid'},window:{},navigator:{onLine:true},isConfigured:()=>true,matchSignature:m=>m?JSON.stringify(stable(m)):'',role,authListeners:[],auth:{},googleProvider:{},signInWithPopup:()=>{throw Error('UI-only method');},signInWithRedirect:()=>{throw Error('UI-only method');},fbSignOut:()=>{throw Error('UI-only method');}};
  const bindings=Object.keys(deps).filter(k=>!['currentUser','role'].includes(k));
  const build=new Function('deps',`const {${bindings.join(',')}}=deps; let currentRole=deps.role; let currentUser=deps.currentUser; ${html.slice(start,end)} return {api:window.cloudSync, setRole:r=>currentRole=r};`);
  return {...build(deps),db,archiveDb,uid,archiveUid,signature:deps.matchSignature};
}
function actualTournament(format,count=8) {
  const vm=require('node:vm'),noop=()=>{};
  const storage=()=>{const values=new Map;return {getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)}};
  const c={console,URL,URLSearchParams,Blob,setTimeout:()=>1,clearTimeout:noop,setInterval:()=>1,clearInterval:noop,queueMicrotask:noop,requestAnimationFrame:noop,
    sessionStorage:storage(),localStorage:storage(),navigator:{onLine:true},location:{href:'https://example.invalid/BX-II/',search:'',reload:noop},history:{replaceState:noop},
    document:{addEventListener:noop,querySelector:()=>null,querySelectorAll:()=>[],getElementById:()=>null,documentElement:{style:{setProperty:noop}},body:{classList:{toggle:noop}}},
    matchMedia:()=>({matches:false,addEventListener:noop}),addEventListener:noop};
  c.window=c;vm.createContext(c);vm.runInContext(fs.readFileSync(path.join(__dirname,'app.js'),'utf8'),c);
  for(const n of ['renderAll','renderReferee','refreshAfterScoreChange','applyRoleUI','updateCloudStatusUI','clearDrawMeter','announceAppStatus','mobileHapticFeedback','flashSaved','showToast','showAlert'])c[n]=noop;
  c.showConfirm=(m,f)=>f();c.cloudSync={ready:false};c.format=format;c.count=count;
  vm.runInContext(`state={tournament:{name:'Actual '+format,format,pointsToWin:4,quickMode:false,status:'running'},players:Array.from({length:count},(_,i)=>({id:'P'+(i+1),name:'Player '+(i+1)})),teams:[],matches:[],currentRound:1};
    if(format==='knockout')state.matches=generateKnockoutBracket(state.players);
    if(format==='double_elimination')state.matches=generateDoubleElimination(state.players);
    if(format==='single'||format==='double')state.matches=generateRoundRobin(state.players,format);
    if(format==='team3v3'){state.teams=state.players.map(p=>({id:p.id,name:p.name,members:[1,2,3].map(i=>({id:p.id+'-'+i,name:p.name+'-'+i}))}));state.matches=generateKnockoutBracket(state.players);state.matches.forEach(m=>m.teamBattle=null);}
    currentRole='referee';currentEventCode=null;
  `,c);
  const snapshot=()=>JSON.parse(vm.runInContext('JSON.stringify(state)',c));
  const initial=snapshot();
  vm.runInContext(`mid=state.matches.find(m=>m.playerA&&m.playerB&&!m.isBye&&!m.inactive).id; ${format==='team3v3'?'recordTeamFinish':'recordFinish'}(mid,'A','SPIN');`,c);
  const scored=snapshot();
  return {meta:{...initial.tournament,players:initial.players,teams:initial.teams,currentRound:initial.currentRound},matches:initial.matches,scored:scored.matches.find(m=>m.id===c.mid),initial,scoreId:c.mid};
}
async function connectActual(client,id) {
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('listener failed to connect within 15 seconds')),15000);
    client.api.join(id,()=>{},()=>true,status=>{
      if(status.error){clearTimeout(timer);reject(status.error);}
      else if(status.phase==='connected'){clearTimeout(timer);resolve();}
    });
  });
}
test('actual cloudSync end-to-end: create → viewer/ref resolve → score → rotate → new ref → reject old code → archive',async()=>{
  const host=actualCloud('actual-host'),spectator=actualCloud('actual-viewer','viewer'),ref=actualCloud('actual-ref'),oldRef=actualCloud('actual-old-ref'),freshRef=actualCloud('actual-fresh-ref');
  const clients=[host,spectator,ref,oldRef,freshRef];
  try {
    const fixture=actualTournament('knockout',36);
    assert.equal(fixture.matches.length,64);
    const id=await host.api.createEventUnique('ACR1','ACV1',fixture.meta,fixture.matches);
    assert.equal(typeof id,'string');assert(id.length>=20);
    assert.notEqual(id,'ACR1');assert.notEqual(id,'ACV1');
    assert.equal(await host.api.codeExists('ACR1'),true);
    assert.equal(await host.api.createEventUnique('ACR1','ACV2',fixture.meta),false);
    const viewResult=await spectator.api.resolveCode('ACV1');
    assert.equal(viewResult.role,'viewer');assert.equal(viewResult.eventCode,id);
    assert.equal('refCode' in viewResult.data,false);
    await assertFails(spectator.api.currentRefAlias(id));
    assert.equal((await ref.api.resolveCode('ACR1')).role,'referee');
    assert.equal((await oldRef.api.resolveCode('ACR1')).role,'referee');
    await connectActual(host,id);await connectActual(spectator,id);await connectActual(ref,id);await connectActual(oldRef,id);
    await ref.api.pushMeta({refereePanels:[{id:'court1',matchId:fixture.scoreId,label:'Court 1'}],shuffleAt:Date.now(),shuffleCount:5,shuffleStep:5,shuffleTick:Date.now()});
    const initialMatch=fixture.matches.find(m=>m.id===fixture.scoreId);
    await ref.api.pushMatches([fixture.scored],id,new Map([[fixture.scoreId,ref.signature(initialMatch)]]));
    const live=await spectator.api.fetchEvent('ACV1');
    assert.equal(live.matches.find(m=>m.id===fixture.scoreId).pointsA,1);
    spectator.setRole('referee'); // A forged client role must not bypass rules.
    await assertFails(spectator.api.pushMeta({name:'forged viewer'}));
    await assertFails(spectator.api.pushMatches([fixture.scored],id));
    spectator.setRole('viewer');
    assert.equal(await ref.api.rotateCodes(id,'ACV1','ACR2','ACV2'),2);
    assert.equal(await ref.api.currentRefAlias(id),'ACR2');
    await assertFails(oldRef.api.pushMeta({name:'stale referee'}));
    assert.equal(await freshRef.api.resolveCode('ACR1'),null);
    assert.equal(await freshRef.api.resolveCode('ACV1'),null);
    assert.equal((await freshRef.api.resolveCode('ACR2')).eventCode,id);
    await connectActual(freshRef,id);
    await freshRef.api.pushMeta({name:'fresh referee update'});
    // Existing viewers can keep reading after rotation; old codes cannot grant fresh access.
    assert.equal((await getDoc(doc(spectator.db,'events',id))).data().name,'fresh referee update');
    const payload={title:'Actual archive',format:'knockout',playerCount:36,matchCount:64,champion:'Player 1',runnerUp:'Player 2',third:'Player 3',savedRole:'referee',playerNames:fixture.initial.players.map(p=>p.name),players:fixture.initial.players,matches:live.matches,originalEventCode:id,archiveSourceKey:'actual-source',completedAt:Date.now()};
    const archiveId=await host.api.archiveEvent(payload,{autoSave:true});
    assert.equal((await host.api.listMyArchives()).length,1);
    assert.equal((await host.api.getArchive(archiveId)).matches.length,64);
    await assertFails(spectator.api.getArchive(archiveId));
    // Game UID and Google archive UID must be different, and game UID cannot read archive.
    await assertFails(getDoc(doc(host.db,'archives',archiveId)));
    await host.api.archiveEvent({...payload,title:'Updated actual archive'},{autoSave:true});
    assert.equal((await host.api.getArchive(archiveId)).title,'Updated actual archive');
    await host.api.deleteArchive(archiveId);
    assert.equal((await host.api.listMyArchives()).length,0);
  } finally {clients.forEach(c=>c.api.leave());}
});
test('actual app-generated fixtures sync and score in every supported format',async()=>{
  const formats=['knockout','double_elimination','single','double','team3v3'];
  for(let i=0;i<formats.length;i++){
    const fixture=actualTournament(formats[i],formats[i]==='team3v3'?4:8);
    const host=actualCloud('format-host-'+i),ref=actualCloud('format-ref-'+i),viewer=actualCloud('format-view-'+i,'viewer');
    try {
      const refCode='FMR'+i,viewCode='FMV'+i;
      const id=await host.api.createEventUnique(refCode,viewCode,fixture.meta,fixture.matches);
      assert.equal((await ref.api.resolveCode(refCode)).role,'referee');
      assert.equal((await viewer.api.resolveCode(viewCode)).role,'viewer');
      await connectActual(ref,id);
      await ref.api.pushMatches([fixture.scored],id,new Map([[fixture.scoreId,ref.signature(fixture.matches.find(m=>m.id===fixture.scoreId))]]));
      const read=await viewer.api.fetchEvent(viewCode);
      const score=read.matches.find(m=>m.id===fixture.scoreId);
      assert.equal(score.log.length,1,formats[i]);
      if(formats[i]==='team3v3')assert(score.teamBattle);
      await ref.api.replaceMatches(fixture.matches,id);
      assert.equal((await viewer.api.fetchEvent(viewCode)).matches.find(m=>m.id===fixture.scoreId).log.length,0);
    } finally {host.api.leave();ref.api.leave();viewer.api.leave();}
  }
});
