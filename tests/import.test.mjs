const testEnv={OBZ_ADMIN_EMAIL:"admin@obz.example",SUPABASE_URL:"https://supabase.example",SUPABASE_KEY:"test-key",TRUST_SITE_IDENTITY:"1"};
import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import worker from '../dist/server/index.js';import {makeService,validateImport} from '../worker/service.mjs';import {parseCSV,normalizeRows,cents,dateISO} from '../public/import-core.js';
class Bucket{objects=new Map();async get(k){if(!this.objects.has(k))return null;const v=this.objects.get(k);return {etag:v.etag,body:new Response(v.body).body,json:async()=>JSON.parse(v.body)};}async put(k,body,o={}){const old=this.objects.get(k);if(o.onlyIf&&(o.onlyIf.etagMatches&&o.onlyIf.etagMatches!==old?.etag||o.onlyIf.etagDoesNotMatch==='*'&&old))return null;const etag=crypto.randomUUID();this.objects.set(k,{body,etag});return {etag};}}
const row=(date,actual=100)=>({date,actual,committed:0,department:'Puxada',package:'TRANSPORTES',account:'5231',vbz:'Combustíveis',supplier:'',line:2});
const payload=(revision=0,year=2026,month=1)=>({revision,year,month,regime:'Caixa',name:'relatorio.csv',rows:[row(`${year}-01-02`)],total:100});
const ownerHeaders={'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'admin@obz.example'};
const request=p=>new Request('https://obz.example/api/import',{method:'POST',headers:{...ownerHeaders,'Content-Type':'application/json',Origin:'https://obz.example'},body:JSON.stringify(p)});
const read=(service,b)=>service.fetch(new Request('https://obz.example/api/data',{headers:ownerHeaders}),{...testEnv,BUCKET:b}).then(r=>r.json());
test('initial streamed data preserves every original entry and all planning',async()=>{const d=await read(worker,new Bucket());const original=JSON.parse(fs.readFileSync('worker/seed.json'));assert.equal(d.entries.length,0);assert.deepEqual([...d.entries].sort((a,b)=>a.id-b.id),[...original.entries].sort((a,b)=>a.id-b.id));assert.deepEqual(d.planning,original.planning);});
function small(extra=[]){const rows=[{...row('2026-01-01',200),id:1,import_id:1,regime:'Caixa',report_year:2026},{...row('2026-02-01',300),id:2,import_id:1,regime:'Caixa',report_year:2026},...extra];const seed={revision:0,parts:{'Caixa:2026':{seed:'a'}},imports:[{id:1,regime:'Caixa',report_year:2026,active:1}],planning:{plans:[]},updatedAt:'2026-01-01'};return makeService(seed,()=>new Response(JSON.stringify(rows)).body,{});}
test('monthly replacement persists across clients and preserves other months',async()=>{const service=small(),b=new Bucket();assert.equal((await service.fetch(request(payload()),{...testEnv,BUCKET:b})).status,200);const d=await read(service,b);assert.deepEqual(d.entries.map(r=>[r.date,r.actual]),[['2026-02-01',300],['2026-01-02',100]]);assert.equal(d.revision,1);assert.equal(d.imports[1].active_rows,1);assert.equal((await service.fetch(request(payload()),{...testEnv,BUCKET:b})).status,409);assert.equal((await read(service,b)).entries.length,2);});
test('annual replacement, duplicate rejection, and racing imports',async()=>{const s=small(),b=new Bucket();let p=payload();p.month=null;assert.equal((await s.fetch(request(p),{...testEnv,BUCKET:b})).status,200);assert.equal((await read(s,b)).entries.length,1);p.revision=1;assert.equal((await s.fetch(request(p),{...testEnv,BUCKET:b})).status,409);const a={...p,name:'A.csv',rows:[row('2026-01-03',200)],total:200},c={...p,name:'B.csv',rows:[row('2026-01-04',300)],total:300};const statuses=await Promise.all([s.fetch(request(a),{...testEnv,BUCKET:b}),s.fetch(request(c),{...testEnv,BUCKET:b})]);assert.deepEqual(statuses.map(r=>r.status).sort(),[200,409]);assert.equal((await read(s,b)).revision,2);});
test('reject incorrect totals, periods, dates, and foreign origins',async()=>{for(const p of [{...payload(),total:999},{...payload(),month:2},{...payload(),rows:[row('2026-02-30')]}])assert.throws(()=>validateImport(p));const r=request(payload());const alien=new Request(r,{headers:{...ownerHeaders,'Content-Type':'application/json',Origin:'https://other.example'}});assert.equal((await small().fetch(alien,{...testEnv,BUCKET:new Bucket()})).status,403);});
test('Promax-style CSV handles escaped quotes, semicolons, accents, exact cents and mapping',()=>{const csv='Pacote;NBZ;Data;Conta;VBZ;Realizado;Comprometido;Histórico\r\nTRANSPORTES;PUXADA;02/01/2026;5231;Combustíveis;"1.234,56";-2,01;"Nota; ""teste"""';const parsed=parseCSV(csv),r=normalizeRows(parsed,parsed.mapping,2026,1)[0];assert.equal(r.department,'Puxada');assert.equal(r.actual,123456);assert.equal(r.committed,-201);assert.equal(r.history,'Nota; "teste"');assert.equal(cents('(2.000,01)'),-200001);assert.throws(()=>cents('1,234'));assert.throws(()=>dateISO('31/02/2026'));assert.throws(()=>normalizeRows(parsed,parsed.mapping,2026,2));});

test('planning edits persist, retain reports and reject stale concurrent saves',async()=>{
 const s=small(),b=new Bucket(),url='https://obz.example/api/planning';
 const initial=await (await s.fetch(new Request(url,{headers:ownerHeaders}),{...testEnv,BUCKET:b})).json();
 assert.equal(initial.revision,0);
 const plan={version:1,revision:0,plans:[{id:'meta2026',name:'Metas 2026',year:2026,baseYear:2025,regime:'Caixa',rows:[{id:'r1',department:'Puxada',package:'TRANSPORTES',vbz:'Combustíveis',months:[12345,...Array(11).fill(null)],note:'Teste'}]}]};
 const post=p=>new Request(url,{method:'POST',headers:{...ownerHeaders,'Content-Type':'application/json',Origin:'https://obz.example'},body:JSON.stringify(p)});
 assert.equal((await s.fetch(post(plan),{...testEnv,BUCKET:b})).status,200);
 const loaded=await (await s.fetch(new Request(url,{headers:ownerHeaders}),{...testEnv,BUCKET:b})).json();assert.equal(loaded.plans[0].rows[0].months[0],12345);assert.equal(loaded.revision,1);
 assert.equal((await read(s,b)).entries.length,2);
 assert.equal((await s.fetch(post(plan),{...testEnv,BUCKET:b})).status,409);
 const bad=structuredClone(loaded);bad.plans[0].rows[0].months[0]=1.5;assert.equal((await s.fetch(post(bad),{...testEnv,BUCKET:b})).status,400);
 const afterImport=payload(1);assert.equal((await s.fetch(request(afterImport),{...testEnv,BUCKET:b})).status,200);
 assert.deepEqual((await read(s,b)).planning,loaded);
});

test('scoped workflow protects reports and chat and approval leaves the balance unchanged',async()=>{
 const service=small([{...row('2026-01-03',900),vbz:'Mecânica',regime:'Caixa',report_year:2026},{...row('2026-01-04',0),regime:'Caixa',report_year:2026}]),bucket=new Bucket(),origin='https://obz.example';
 const call=(path,who,data)=>service.fetch(new Request(origin+'/api/'+path,{
  method:data?'POST':'GET',
  headers:{...(who==='owner'?ownerHeaders:who?{'oai-authenticated-user-id':who,'oai-authenticated-user-email':who+'@example.com'}:{}),
   ...(data?{Origin:origin,'Content-Type':'application/json'}:{})},
  body:data?JSON.stringify(data):undefined
 }),{...testEnv,BUCKET:bucket});
 const workflow=(who,data)=>call('workflow',who,data);
 const assign=(who,sector)=>workflow('owner',{action:'assign',pack:'Transportes',sector,user:who});
 const budget=who=>call('workflow/budget?month=2026-01&regime=Caixa',who).then(r=>r.json());
 assert.equal((await call('data')).status,401);
 await workflow('owner');
 for(const who of ['requester','approver','other']){
  assert.equal((await (await workflow(who)).json()).active,false);
  assert.equal((await workflow('owner',{action:'role',user:who,role:'active'})).status,200);
 }
 assert.equal((await call('data','requester')).status,403);
 const catalog=await call('workflow/vbz?pack=Transportes&sector=Puxada','owner');
 const names=(await catalog.json()).vbzs;
 for(const name of ['Combustíveis','Mecânica','Temporarios','Roubos e Furtos','Leasing'])assert.ok(names.includes(name));
 const emptyDept=await (await call('workflow/vbz?pack=Transportes&sector=Vendas','owner')).json();
 assert.equal(emptyDept.vbzs.length,10);
 assert.ok(emptyDept.vbzs.includes('Roubos e Furtos'));
 const emptyBucket=await workflow('owner',{action:'assignVBZ',pack:'Transportes',sector:'Vendas',grants:[{vbz:'Roubos e Furtos',user:'other'}]});
 assert.equal(emptyBucket.status,200);
 await workflow('owner',{action:'assignVBZ',pack:'Transportes',sector:'Vendas',grants:[{vbz:'Roubos e Furtos',user:''}]});
 assert.equal((await call('workflow/vbz?pack=Transportes&sector=Puxada','requester')).status,403);
 assert.equal((await assign('requester','Puxada')).status,400);
 const grant={action:'assignVBZ',pack:'Transportes',sector:'Puxada',grants:[{vbz:'Combustíveis',user:'requester'}]};
 assert.equal((await workflow('owner',{...grant,grants:[{vbz:'Inexistente',user:'requester'}]})).status,400);
 assert.deepEqual((await budget('requester')).cells,[]);
 assert.equal((await workflow('owner',grant)).status,200);
 assert.equal((await assign('approver','')).status,200);
 const plan={version:1,revision:0,plans:[{id:'p',name:'Metas',year:2026,baseYear:2025,regime:'Caixa',
  rows:[{id:'r',package:'TRANSPORTES',department:'Puxada',vbz:'Combustíveis',months:[1500,...Array(11).fill(null)]}]}]};
 assert.equal((await call('planning','owner',plan)).status,200);
 const before=await budget('requester');
 assert.deepEqual(before.vbzDetails,[{pack:'Transportes',sector:'Puxada',vbz:'Combustíveis',goal:1500,actual:200}]);
 assert.deepEqual(before.cells,[{pack:'Transportes',sector:'Puxada',goal:1500,actual:200}]);
 assert.equal((await budget('approver')).cells.length,5);
 const ledger='workflow/budget?month=2026-01&regime=Caixa&view=entries';
 const sectorLedger=await (await call(ledger,'requester')).json();
 assert.equal(sectorLedger.entries.length,1);
 assert.deepEqual(sectorLedger.cells.map(cell=>[cell.pack,cell.sector]),[['Transportes','Puxada']]);
 assert.deepEqual(await (await call(ledger,'other')).json(),{noAssignments:true});
 assert.deepEqual(await (await call(ledger.replace('view=entries','view=analysis'),'other')).json(),{noAssignments:true});
 await workflow('owner',{action:'assign',pack:'Terceiros',sector:'',user:'other'});

 const ownLedger=await (await call(ledger,'other')).json();
 assert.deepEqual(ownLedger.entries,[]);
 assert.ok(ownLedger.cells.every(cell=>cell.pack==='Terceiros'));
 const approverLedger=await (await call(ledger,'approver')).json();
 assert.equal(approverLedger.entries.length,2);
 assert.equal(approverLedger.entries[0].account,'5231');
 const analysis=ledger.replace('view=entries','view=analysis');
 const scopedReport=await (await call(analysis,'requester')).json();
 assert.deepEqual(scopedReport.breakdown,[{pack:'Transportes',sector:'Puxada',actual:200,count:1}]);
 const report=await (await call(analysis,'approver')).json();
 assert.deepEqual(report.monthly[0].slice(0,2),[1100,300]);
 assert.deepEqual(report.breakdown,[{pack:'Transportes',sector:'Puxada',actual:1100,count:2}]);
 const unrelated=await (await call(analysis,'other')).json();
 assert.equal(unrelated.monthly[0][0],0);
 assert.deepEqual(unrelated.breakdown,[]);

 const response=await workflow('requester',{action:'create',pack:'Transportes',sector:'Puxada',vbz:'Combustíveis',month:'2026-01',amount:300,description:'Teste'});
 assert.equal(response.status,200);
 const [{id}]=(await response.json()).requests;
 assert.equal((await workflow('other',{action:'message',id,text:'Intruso'})).status,404);
 assert.equal((await workflow('requester',{action:'decision',id,status:'Aprovada'})).status,403);
 assert.equal((await workflow('approver',{action:'message',id,text:'Pode seguir'})).status,200);
 assert.equal((await workflow('approver',{action:'decision',id,status:'Aprovada'})).status,200);
 const request=(await (await workflow('requester')).json()).requests[0];
 assert.equal(request.status,'Aprovada');
 assert.equal(request.messages[0].text,'Pode seguir');
 const document='%PDF-1.7\nExemplo de OS';
 const attachment={name:'OS 123.pdf',base64:btoa(document)};
 assert.equal((await workflow('other',{action:'message',id,text:'',attachment})).status,404);
 assert.equal((await workflow('requester',{action:'message',id,text:'',attachment:{...attachment,name:'OS.html'}})).status,400);
 const uploaded=await workflow('requester',{action:'message',id,text:'',attachment});
 assert.equal(uploaded.status,200);
 const file=(await uploaded.json()).requests[0].messages[1].attachment;
 assert.equal(file.name,attachment.name);
 assert.equal(file.base64,undefined);
 const download='workflow/attachment?'+new URLSearchParams({request:id,file:file.id});
 const downloaded=await call(download,'approver');
 assert.equal(downloaded.status,200);
 assert.equal(downloaded.headers.get('content-type'),'application/pdf');
 assert.equal(await downloaded.text(),document);
 assert.equal((await call(download,'other')).status,404);
 assert.equal((await call(download,'owner')).status,404);

 assert.deepEqual(await budget('requester'),before);
 assert.deepEqual((await (await workflow('other')).json()).requests,[]);
 assert.deepEqual((await (await workflow('owner')).json()).requests,[]);
});

test('verified Supabase identity retains the existing workflow account',async t=>{
 const service=small(),bucket=new Bucket(),origin='https://obz.example';
 const id='00000000-0000-4000-8000-000000000001';
 t.mock.method(globalThis,'fetch',async (url,options)=>{
  if(url.endsWith('/settings'))return Response.json({mailer_autoconfirm:false});
  if(url.endsWith('/user')&&options.headers.Authorization==='Bearer verified'){
   return Response.json({id,email:'admin@obz.example',email_confirmed_at:'2026-12-02'});
  }
  return Response.json({}, {status:401});
 });
 const request=(headers)=>service.fetch(new Request(origin+'/api/workflow',{headers}),{...testEnv,BUCKET:bucket});
 await request(ownerHeaders);
 const verified=await request({cookie:'obz_access=verified'});
 assert.equal(verified.status,200);
 const account=await verified.json();
 assert.equal(account.id,'owner');
 assert.equal(account.admin,true);
 assert.equal(account.users.length,1);
 assert.equal((await request({cookie:'obz_access=invalid'})).status,401);
});

test('the shared overview serves one entry point and protects the admin dashboard script',async()=>{
 const bucket=new Bucket();
 const get=(path,headers)=>worker.fetch(new Request('https://obz.example'+path,{headers}),{...testEnv,BUCKET:bucket});
 const root=await get('/');
 assert.equal(root.status,200);
 assert.match(await root.text(),/id="workflowContent"/);
 assert.equal((await get('/gestao.html')).headers.get('location'),'https://obz.example/');
 assert.equal((await get('/painel.js')).status,403);
 assert.equal((await get('/painel.js',ownerHeaders)).status,200);
});

test('overview uses the saved selected plan when two plans share a year and regime',async()=>{
 const service=small(),bucket=new Bucket(),origin='https://obz.example';
 const call=(path,data)=>service.fetch(new Request(origin+path,{
  method:data?'POST':'GET',
  headers:{...ownerHeaders,...(data?{Origin:origin,'Content-Type':'application/json'}:{})},
  body:data?JSON.stringify(data):undefined
 }),{...testEnv,BUCKET:bucket});
 await call('/api/workflow');
 const make=(id,goal)=>({id,name:id,year:2026,baseYear:2025,regime:'Caixa',
  rows:[{id:'r',department:'Puxada',package:'TRANSPORTES',vbz:'Combustíveis',months:[goal,...Array(11).fill(null)]}]});
 const overview=()=>call('/api/workflow/budget?month=2026-01&regime=Caixa').then(r=>r.json());
 const plans=[make('Original',1200),make('Revisado',2000)];
 assert.equal((await call('/api/planning',{version:1,revision:0,plans})).status,200);
 assert.equal((await overview()).planning,'Original');
 assert.equal((await call('/api/planning',{version:1,revision:1,plans,overviewPlanId:'Revisado'})).status,200);
 const result=await overview();
 assert.equal(result.planning,'Revisado');
 assert.deepEqual(result.vbzDetails,[{pack:'Transportes',sector:'Puxada',vbz:'Combustíveis',goal:2000,actual:200}]);
 assert.equal(result.cells.find(cell=>cell.pack==='Transportes'&&cell.sector==='Puxada').goal,2000);
});
