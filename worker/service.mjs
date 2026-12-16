import { authCookie, verifiedSupabaseUser, authEndpoint, resolveIdentity } from './auth.mjs';
import { workflowState, identity, admin, active, saveWorkflow, workflowMutation, workflowView, canRead, PACKAGES, SECTORS, scopeKey, vbzKey, approverFor } from './workflow.mjs';
// Cadastro de VBZs e contas gerenciais fornecido pelo OBZ, independente de lançamentos.
const VBZ_CATALOG = {
 'ALUGUEIS E SEGUROS': [
  [1,'Alugueis de imoveis',[3043]],
  [2,'Alugueis de veiculos',[3044,5222]],
  [3,'Seguros de veiculos',[1082,5261]],
  [4,'Seguro de Cargas',[5262]],
  [5,'Seguro Predial',[5461]],
  [6,'Outros',[1091]]
 ],
 'GENTE': [
  [22,'Alimentacao',[5144]],
  [23,'Beneficios',[5143,5344,5345]],
  [24,'Comissoes e Premios',[5122]],
  [25,'Encargos e Provisoes',[2568,2569,2582,2970,2971,3011,3019,3021,5131]],
  [26,'Rescicao Funcionarios',[2966,2973,3012,3016,5171]],
  [27,'Ordenados',[2897,5132]],
  [28,'Seguranca do Trabalho',[5148,5149]],
  [29,'Transporte',[3015,5142]],
  [30,'Pro - Labore Socios',[2898,3018,165712,165729,165735,165741,165758,165764]],
  [32,'Recursos Humanos',[3025,3040]]
 ],
 'DESPESAS GERAIS': [
  [41,'DPP',[5311]],
  [42,'Conservacao de Edificio e Instalacoes',[3037,5451,175076]],
  [43,'Tarifas Bancarias',[5331]],
  [44,'Custos Financeiros',[3060]],
  [45,'Imp. Taxas e contribuicoes',[1086,2572,2573,2574,2575,2576,2577,2578,2579,2580,2581,2595,3052,3053,3054,3056,3062,3075,5441]],
  [47,'Outras Despesas Gerais',[1061,2594,3026,3028,3029,3030,5381,5739]]
 ],
 'MARKETING': [
  [61,'Alugueis',[5314]],
  [62,'Patroci­nio',[5315]],
  [63,'Manutencao de Freezer',[5313]],
  [65,'Investimento de Mercado',[2978,5317,5318]],
  [67,'Outros',[5316]]
 ],
 'TERCEIROS': [
  [81,'Servicos contratados',[3036,5165]],
  [82,'Contabilidade/Advocacia',[5162]],
  [83,'Informatica(manutencao e servicos)',[3045,5163]],
  [84,'Material de Informatica',[1129]]
 ],
 'TRANSPORTES': [
  [102,'Combustiveis e Lubrificantes',[5231,5232]],
  [103,'Conservacao de Veiculos',[5251,5253]],
  [104,'Terceiros',[5211,5347]],
  [105,'Impostos',[5241]],
  [106,'Temporarios',[5164]],
  [107,'Multas',[2976]],
  [108,'Pneus',[5254]],
  [109,'Refugo',[5321]],
  [111,'Roubos e Furtos',[5343]],
  [112,'Leasing',[1060,5242]]
 ],
 'UTILIDADES': [
  [121,'agua, luz e gas',[3034,3035,5431]],
  [122,'Material de escritorio',[5341]],
  [123,'Telefone e celular',[5432]],
  [124,'Conservacao de Moveis e Utensilios',[5342]],
  [125,'Viagens e estadas',[5295]],
  [127,'Correio/Cartorio/Xerox',[3055,5333]]
 ]
};
const MAX_BODY=25*1024*1024;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow'};
export class ImportError extends Error{constructor(message,status=400){super(message);this.status=status;}}
export const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8'}});
export function validateImport(p){
 if(!p||!['Caixa','Competência'].includes(p.regime)||!Number.isInteger(p.year)||p.year<2000||p.year>2100)throw new ImportError('Informe regime e ano válidos.');
 if(p.month!==null&&(!Number.isInteger(p.month)||p.month<1||p.month>12))throw new ImportError('Informe um mês válido ou selecione o ano inteiro.');
 if(!Number.isInteger(p.revision)||p.revision<0)throw new ImportError('Atualize a página antes de importar.');
 if(typeof p.name!=='string'||!p.name.trim()||p.name.length>200)throw new ImportError('Nome do arquivo inválido.');
 if(!Array.isArray(p.rows)||!p.rows.length||p.rows.length>100000)throw new ImportError('O arquivo deve conter de 1 a 100.000 lançamentos.');
 let total=0;const rows=p.rows.map((r,i)=>{
  if(!r||typeof r!=='object')throw new ImportError(`Linha ${i+2}: lançamento inválido.`);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(r.date)||Number.isNaN(Date.parse(r.date))||new Date(r.date).toISOString().slice(0,10)!==r.date)throw new ImportError(`Linha ${r.line||i+2}: data inválida.`);
  if(p.month!==null&&(Number(r.date.slice(0,4))!==p.year||Number(r.date.slice(5,7))!==p.month))throw new ImportError('Importação mensal: todas as datas devem pertencer ao mês e ano selecionados.');
  const out={date:r.date,line:Number.isInteger(r.line)&&r.line>0?r.line:i+2};
  for(const k of ['package','nbz','department','document','supplier_code','supplier','history','account','vbz','user']){
   if(r[k]!==undefined&&typeof r[k]!=='string')throw new ImportError(`Linha ${out.line}: campo ${k} inválido.`);
   out[k]=(r[k]||'').trim();if(out[k].length>4000)throw new ImportError(`Linha ${out.line}: texto muito longo.`);
  }
  if(!out.department||!out.package||!out.account||!out.vbz)throw new ImportError(`Linha ${out.line}: departamento, pacote, conta e descrição são obrigatórios.`);
  for(const k of ['actual','committed']){if(!Number.isSafeInteger(r[k])||Math.abs(r[k])>1e13)throw new ImportError(`Linha ${out.line}: valor monetário inválido.`);out[k]=r[k];}
  out.issue=Number(r.date.slice(0,4))!==p.year?'Data fora do ano do relatório':'';
  total+=out.actual;if(!Number.isSafeInteger(total))throw new ImportError('Total excede o limite permitido.');return out;
 });
 if(p.total!==total)throw new ImportError('O total enviado não confere com os lançamentos. Faça a conferência novamente.');
 return {...p,name:p.name.trim(),rows,total};
}
export function validatePlanning(data){
 if(data?.version!==1||!Number.isSafeInteger(data.revision)||data.revision<0||!Array.isArray(data.plans)||data.plans.length>100)throw new ImportError('Planejamento inválido. Atualize a página e tente novamente.');
 const ids=new Set();let count=0;
 for(const p of data.plans){
  if(!p||typeof p.id!=='string'||!p.id||p.id.length>200||ids.has(p.id)||typeof p.name!=='string'||!p.name.trim()||p.name.length>200)throw new ImportError('Nome ou identificação de planejamento inválido.');ids.add(p.id);
  if(!Number.isInteger(p.year)||!Number.isInteger(p.baseYear)||p.baseYear<2000||p.year>2100||p.baseYear>=p.year||!['Caixa','Competência'].includes(p.regime)||!Array.isArray(p.rows)||p.rows.length>10000)throw new ImportError('Ano, regime ou linhas de metas inválidos.');
  if(p.compareYear!==undefined&&(!Number.isInteger(p.compareYear)||p.compareYear<2000||p.compareYear>=p.baseYear))throw new ImportError('Ano histórico inválido.');
  if(p.generationBasis!==undefined&&!['maximum','latest','average','blank'].includes(p.generationBasis))throw new ImportError('Base de sugestão inválida.');
  if(p.marginPercent!==undefined&&(!Number.isFinite(p.marginPercent)||p.marginPercent<0||p.marginPercent>100000))throw new ImportError('Margem inválida.');
  count+=p.rows.length;if(count>20000)throw new ImportError('Limite de 20.000 linhas de planejamento.');const rowIds=new Set();
  for(const r of p.rows){
   if(!r||typeof r.id!=='string'||!r.id||r.id.length>200||rowIds.has(r.id)||['department','package','vbz'].some(k=>typeof r[k]!=='string'||r[k].length>1000)||!Array.isArray(r.months)||r.months.length!==12||r.months.some(v=>v!==null&&(!Number.isSafeInteger(v)||Math.abs(v)>1e14))||typeof(r.note??'')!=='string'||(r.note??'').length>4000)throw new ImportError('Uma linha de metas contém campos ou valores inválidos.');rowIds.add(r.id);
   if(r.origins!==undefined&&(!Array.isArray(r.origins)||r.origins.length!==12||r.origins.some(v=>typeof v!=='string'||v.length>1000)))throw new ImportError('Origem de meta inválida.');
  }
 }
 return data;
}
export async function readJSON(request){
 if(!request.headers.get('content-type')?.startsWith('application/json'))throw new ImportError('Envie os dados em JSON.',415);
 if(Number(request.headers.get('content-length'))>MAX_BODY)throw new ImportError('Arquivo excede o limite de 25 MB.',413);
 const reader=request.body?.getReader();if(!reader)throw new ImportError('Importação vazia.');let size=0;const chunks=[];
 for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY){await reader.cancel();throw new ImportError('Arquivo excede o limite de 25 MB.',413);}chunks.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
 try{return JSON.parse(new TextDecoder().decode(bytes));}catch{throw new ImportError('Dados de importação inválidos.');}
}
function parseAttachment(data){
 const {name,base64}=data.attachment;
 if(data.action!=='message'||typeof name!=='string'||name.length>180||/[\u0000-\u001f\u007f/\\]/.test(name)||typeof base64!=='string'||base64.length>7_000_000)throw new ImportError('Anexe um PDF, JPG ou PNG de até 5 MB.');
 let bytes;
 try{bytes=Uint8Array.from(atob(base64),character=>character.charCodeAt(0));}
 catch{throw new ImportError('Arquivo inválido.');}
 const starts=signature=>signature.every((byte,index)=>bytes[index]===byte);
 const lower=name.toLowerCase();
 const type=lower.endsWith('.pdf')&&starts([37,80,68,70,45])?'application/pdf':
  /\.jpe?g$/.test(lower)&&starts([255,216,255])?'image/jpeg':
  lower.endsWith('.png')&&starts([137,80,78,71,13,10,26,10])?'image/png':null;
 if(!type||bytes.length>5*1024*1024)throw new ImportError('Anexe um PDF, JPG ou PNG de até 5 MB.');
 return {bytes,file:{id:crypto.randomUUID(),name,type,size:bytes.length}};
}
export function makeService(seed,seedStream,assets){
 const manifestKey='obz/current-v1.json';
 async function current(bucket){const object=await bucket.get(manifestKey);return object?{manifest:await object.json(),etag:object.etag}:{manifest:structuredClone(seed),etag:null};}
 async function partStream(bucket,part){if(part.seed)return seedStream(part.seed);const object=await bucket.get(part.key);if(!object)throw Error('Relatório armazenado indisponível.');return object.body;}
 async function partRows(bucket,part){return JSON.parse(await new Response(await partStream(bucket,part)).text());}
 async function vbzCatalog(bucket, pack, sector){
  if(!PACKAGES.includes(pack)||!SECTORS.includes(sector))throw new ImportError('Pacote ou departamento inválido.');
  const {manifest}=await current(bucket);
  const key=scopeKey(pack,sector), values=new Map((VBZ_CATALOG[scopeKey(pack,'').slice(0,-1)]||[]).map(([,label])=>[vbzKey(label),label]));
  for(const part of Object.values(manifest.parts)){
   for(const row of await partRows(bucket,part)){
    if(row.vbz&&scopeKey(row.package,row.department)===key&&!values.has(vbzKey(row.vbz)))values.set(vbzKey(row.vbz),row.vbz);
   }
  }
  return values;
 }
 return {async fetch(request,env){
  const url=new URL(request.url);try{
   const path=url.pathname;
   if(path.startsWith('/auth/'))return await authEndpoint(request,url,env);
   const protectedPaths=['/painel.js','/api/workflow','/api/workflow/budget','/api/workflow/vbz','/api/workflow/attachment','/api/data','/api/revision','/api/planning','/api/import'];
   let actor=null, auth=null;
   if(env.BUCKET && protectedPaths.includes(path)){
    const token=authCookie(request,'obz_access');
    actor=token ? await verifiedSupabaseUser(token,env) : env.TRUST_SITE_IDENTITY==="1"?identity(request):null;
    if(actor){
     auth=await workflowState(env.BUCKET);
     actor=resolveIdentity(auth.state,actor);
     if(actor.supabaseId && auth.state.users[actor.id] && !auth.state.users[actor.id].supabaseId){
      auth.state.users[actor.id].supabaseId=actor.supabaseId;
      await saveWorkflow(env.BUCKET,auth.state,auth.etag);
      auth=await workflowState(env.BUCKET);
     }
    }
   }
   const isAdmin=Boolean(auth && (actor.email===env.OBZ_ADMIN_EMAIL || admin(auth.state,actor.id)));
   if(path==='/gestao.html')return Response.redirect(new URL('/',url),302);
   if(path==='/painel.js' && !isAdmin)return json({error:'Acesso restrito à administração.'},403);
   if(!url.pathname.startsWith('/api/')){const asset=assets[url.pathname==='/'?'/index.html':url.pathname];if(!asset)return new Response('Página não encontrada',{status:404,headers});return new Response(request.method==='HEAD'?null:asset.body,{headers:{...headers,'Content-Type':asset.type}});}
   if(!env.BUCKET)throw new ImportError('Armazenamento compartilhado indisponível. Tente novamente mais tarde.',503);
   if(path==='/api/workflow' || path==='/api/workflow/budget' || path==='/api/workflow/vbz' || path==='/api/workflow/attachment'){
    if(!actor)throw new ImportError('Entre com sua conta do ChatGPT.',401);
    const {state,etag}=auth;
    if(path==='/api/workflow' && request.method==='GET'){
     const owner=actor.email===env.OBZ_ADMIN_EMAIL;
     if(!Object.hasOwn(state.users,actor.id) || (owner && !state.users[actor.id].owner)){
      state.users[actor.id]={email:actor.email,owner,role:owner?'admin':'pending',...(actor.supabaseId?{supabaseId:actor.supabaseId}:{})};
      await saveWorkflow(env.BUCKET,state,etag);
     }
     return json(workflowView(state,actor));
    }
    if(!active(state,actor.id))throw new ImportError('Aguardando liberação.',403);
    if(path==='/api/workflow/attachment' && request.method==='GET'){
     const requestId=url.searchParams.get('request'), fileId=url.searchParams.get('file');
     const item=Object.hasOwn(state.requests,requestId)?state.requests[requestId]:null;
     if(!item || (item.requester!==actor.id&&approverFor(state,item)!==actor.id))throw new ImportError('Anexo indisponível.',404);
     const file=item.messages.find(message=>message.attachment?.id===fileId)?.attachment;
     if(!file)throw new ImportError('Anexo indisponível.',404);
     const object=await env.BUCKET.get('obz/attachments/'+file.id);
     if(!object)throw new ImportError('Anexo indisponível.',404);
     return new Response(object.body,{headers:{...headers,'Content-Type':file.type,'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(file.name)}});
    }
    if(path==='/api/workflow/vbz' && request.method==='GET'){
     if(!isAdmin)throw new ImportError('Acesso restrito à administração.',403);
     const pack=url.searchParams.get('pack'),sector=url.searchParams.get('sector');
     const values=await vbzCatalog(env.BUCKET,pack,sector);
     return json({vbzs:[...values.values()].sort((a,b)=>a.localeCompare(b,'pt-BR'))});
    }
    if(path==='/api/workflow' && request.method==='POST'){
     if(request.headers.get('origin')!==url.origin)throw new ImportError('Origem inválida.',403);
     const data=await readJSON(request);
     if(data?.action==='assignVBZ'){
      if(!isAdmin)throw new ImportError('Acesso restrito à administração.',403);
      if(!Array.isArray(data.grants)||data.grants.length>2000)throw new ImportError('Lista de VBZs inválida.');
      const catalog=await vbzCatalog(env.BUCKET,data.pack,data.sector);
      if(data.grants.some(grant=>!grant||typeof grant.vbz!=='string'||(grant.user!==''&&!catalog.has(vbzKey(grant.vbz)))))throw new ImportError('Selecione VBZs dos relatórios importados.');
     }
     const upload=data?.attachment?parseAttachment(data):null;
     if(upload)data.attachment=upload.file;
     workflowMutation(state,actor,data);
     const fileKey=upload?'obz/attachments/'+upload.file.id:null;
     if(upload)await env.BUCKET.put(fileKey,upload.bytes);
     try{await saveWorkflow(env.BUCKET,state,etag);}
     catch(error){
      if(fileKey&&error.status===409)await env.BUCKET.delete(fileKey).catch(()=>{});
      throw error;
     }
     return json(workflowView(state,actor));
    }
    if(path==='/api/workflow/budget' && request.method==='GET'){
     const month=url.searchParams.get('month')||'';
     const regime=url.searchParams.get('regime');
     const ledger=url.searchParams.get('view')==='entries';
     const analysis=url.searchParams.get('view')==='analysis';
     const cells=PACKAGES.flatMap(pack=>SECTORS.filter(sector=>canRead(state,actor.id,pack,sector)).map(sector=>({pack,sector,goal:null,actual:0})));
     if((ledger||analysis)&&!cells.length)return json({noAssignments:true});
     const lookup=new Map(cells.map(cell=>[scopeKey(cell.pack,cell.sector),cell]));
     if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)||!['Caixa','Competência'].includes(regime))throw new ImportError('Informe mês e regime.');
     const year=Number(month.slice(0,4)),index=Number(month.slice(5,7))-1;
     const {manifest:m}=await current(env.BUCKET);
     if(analysis){
      const monthly=[], breakdown=new Map();
      for(const reportYear of [year,year-1]){
       const part=m.parts[regime+':'+reportYear];
       const totals=part?Array(12).fill(0):null;
       for(const row of part?await partRows(env.BUCKET,part):[]){
        const cell=lookup.get(scopeKey(row.package,row.department));
        if(!cell||!canRead(state,actor.id,row.package,row.department,row.vbz)||row.actual===0||row.issue||!row.date.startsWith(reportYear+'-'))continue;
        const rowMonth=Number(row.date.slice(5,7))-1;
        totals[rowMonth]+=row.actual;
        if(reportYear!==year||rowMonth!==index)continue;
        const key=scopeKey(cell.pack,cell.sector);
        const group=breakdown.get(key)||{pack:cell.pack,sector:cell.sector,actual:0,count:0};
        group.actual+=row.actual;
        group.count++;
        breakdown.set(key,group);
       }
       monthly.push(totals);
      }
      return json({monthly,breakdown:[...breakdown.values()].sort((a,b)=>Math.abs(b.actual)-Math.abs(a.actual))});
     }
     const candidates=m.planning.plans.filter(p=>p.year===year&&p.regime===regime);
     const plan=candidates.find(p=>p.id===m.planning.overviewPlans?.[regime+':'+year])??candidates[0];
     const detail=new Map();
     function vbzDetail(cell,label){
      const key=JSON.stringify([cell.pack,cell.sector,vbzKey(label)]);
      if(!detail.has(key))detail.set(key,{pack:cell.pack,sector:cell.sector,vbz:label,goal:null,actual:0});
      return detail.get(key);
     }
     for(const row of plan?.rows||[]){
      const cell=lookup.get(scopeKey(row.package,row.department)),goal=row.months[index];
      if(cell&&canRead(state,actor.id,row.package,row.department,row.vbz)){
       const group=vbzDetail(cell,row.vbz);
       if(goal!==null){
        cell.goal=(cell.goal??0)+goal;
        group.goal=(group.goal??0)+goal;
       }
      }
     }
     const part=m.parts[regime+':'+year], entries=[];
     for(const row of part?await partRows(env.BUCKET,part):[]){
      const cell=lookup.get(scopeKey(row.package,row.department));
      if(cell&&row.actual!==0&&canRead(state,actor.id,row.package,row.department,row.vbz)&&!row.issue&&row.date.startsWith(month+'-')){
       cell.actual+=row.actual;
       if(!ledger)vbzDetail(cell,row.vbz).actual+=row.actual;
       entries.push({date:row.date,pack:cell.pack,sector:cell.sector,description:row.vbz,document:row.document,actual:row.actual,...(ledger?{account:row.account,supplier:row.supplier,history:row.history}:{})});
      }
     }
     return json({cells,entries,planning:plan?.name||null,vbzDetails:[...detail.values()],...(isAdmin&&!ledger?{lastImport:m.imports.find(report=>report.active)||null}:{})});
    }
    return json({error:'Operação não disponível.'},405);
   }
   if(!isAdmin)throw new ImportError(actor?'Acesso restrito à administração.':'Entre com sua conta do ChatGPT.',actor?403:401);
   if(request.method==='GET'&&url.pathname==='/api/data'){
    const {manifest:m}=await current(env.BUCKET);
    const stream=new ReadableStream({async start(controller){const enc=new TextEncoder();try{
     controller.enqueue(enc.encode('{"entries":['));let first=true;
     for(const p of Object.values(m.parts)){
      // Cada partição é uma lista JSON. Transmite os dados em fluxo sem carregar toda a base na memória.
      if(!first)controller.enqueue(enc.encode(','));first=false;
      const reader=(await partStream(env.BUCKET,p)).getReader();let initial=true,tail=new Uint8Array();
      for(;;){const {done,value}=await reader.read();if(done)break;let chunk=value;if(initial){chunk=chunk.subarray(1);initial=false;}
       const joined=new Uint8Array(tail.length+chunk.length);joined.set(tail);joined.set(chunk,tail.length);
       if(joined.length>1)controller.enqueue(joined.subarray(0,joined.length-1));tail=joined.subarray(Math.max(0,joined.length-1));
      }
     }
     controller.enqueue(enc.encode('],"imports":'+JSON.stringify(m.imports)+',"planning":'+JSON.stringify(m.planning)+',"revision":'+m.revision+',"updatedAt":'+JSON.stringify(m.updatedAt)+'}'));controller.close();
    }catch(e){controller.error(e);}}});
    return new Response(stream,{headers:{...headers,'Content-Type':'application/json; charset=utf-8'}});
   }
   if(request.method==='GET'&&url.pathname==='/api/revision'){const {manifest:m}=await current(env.BUCKET);return json({revision:m.revision,updatedAt:m.updatedAt});}
   if(request.method==='GET'&&url.pathname==='/api/planning'){const {manifest:m}=await current(env.BUCKET);return json({...m.planning,revision:m.planning.revision??0});}
   if(request.method==='POST'&&url.pathname==='/api/planning'){
    if(request.headers.get('origin')&&request.headers.get('origin')!==url.origin)throw new ImportError('Origem da alteração inválida.',403);
    const {overviewPlanId,...input}=await readJSON(request)??{};
    const planning=validatePlanning(input),{manifest:m,etag}=await current(env.BUCKET);
    const selected=planning.plans.find(p=>p.id===overviewPlanId);
    if(overviewPlanId!==undefined&&!selected)throw new ImportError('Planejamento da Visão geral inválido.');
    if(planning.revision!==(m.planning.revision??0))throw new ImportError('Outra pessoa salvou metas mais recentes. Baixe um backup das suas alterações antes de atualizar a página.',409);
    const nextRevision=planning.revision+1,now=new Date().toISOString();
    const overviewPlans={...m.planning.overviewPlans};
    if(selected)overviewPlans[selected.regime+':'+selected.year]=selected.id;
    const next={...m,revision:m.revision+1,updatedAt:now,planning:{...planning,overviewPlans,revision:nextRevision}};
    await env.BUCKET.put('obz/history/'+crypto.randomUUID()+'.json',JSON.stringify(m));
    const saved=await env.BUCKET.put(manifestKey,JSON.stringify(next),{onlyIf:etag?{etagMatches:etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
    if(!saved)throw new ImportError('O painel foi atualizado durante o salvamento. Suas alterações continuam na tela. Tente salvar novamente.',409);
    return json({revision:nextRevision,updatedAt:now});
   }
   if(request.method==='POST'&&url.pathname==='/api/import'){
    if(request.headers.get('origin')&&request.headers.get('origin')!==url.origin)throw new ImportError('Origem da importação inválida.',403);
    const p=validateImport(await readJSON(request));const {manifest:m,etag}=await current(env.BUCKET);
    if(p.revision!==m.revision)throw new ImportError('Outra pessoa atualizou o painel. Feche a importação, atualize a página e confira novamente.',409);
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([p.regime,p.year,p.month,p.rows]))))).map(x=>x.toString(16).padStart(2,'0')).join('');
    if(m.imports.some(i=>i.digest===digest&&i.active))throw new ImportError('Este mesmo relatório já está ativo. Nenhuma duplicação foi realizada.',409);
    const slot=p.regime+':'+p.year,id=Math.max(0,...m.imports.map(i=>i.id))+1,rev=m.revision+1;
    const previous=p.month!==null&&m.parts[slot]?await partRows(env.BUCKET,m.parts[slot]):[];
    const retained=previous.filter(r=>Number(r.date.slice(5,7))!==p.month);
    const rows=p.rows.map((r,i)=>({...r,id:1000000000+rev*100000+i,import_id:id,regime:p.regime,report_year:p.year}));
    const combined=retained.concat(rows),key='obz/reports/'+crypto.randomUUID()+'.json';
    await env.BUCKET.put(key,JSON.stringify(combined),{httpMetadata:{contentType:'application/json'}});
    const counts=new Map();for(const r of combined)counts.set(r.import_id,(counts.get(r.import_id)||0)+1);
    const updated=m.imports.map(i=>i.regime===p.regime&&i.report_year===p.year?{...i,active:counts.has(i.id)?1:0,active_rows:counts.get(i.id)||0}:i);
    const now=new Date().toISOString(),pending=rows.filter(r=>r.issue).reduce((s,r)=>s+r.actual,0);
    updated.unshift({id,name:p.name,regime:p.regime,report_year:p.year,imported_at:now,verified_at:now,active:1,scope:p.month===null?'Ano completo':String(p.month).padStart(2,'0')+'/'+p.year,source_rows:rows.length,stored_rows:rows.length,active_rows:rows.length,source_actual:p.total,stored_actual:p.total,eligible_actual:p.total-pending,pending_actual:pending,method:'Conferido antes da importação compartilhada',digest});
    const next={...m,revision:rev,updatedAt:now,imports:updated,parts:{...m.parts,[slot]:{key,count:combined.length}}};
    // Os metadados e arquivos de relatórios são imutáveis e preservam os dados anteriores para recuperação.
    await env.BUCKET.put('obz/history/'+crypto.randomUUID()+'.json',JSON.stringify(m));
    const saved=await env.BUCKET.put(manifestKey,JSON.stringify(next),{onlyIf:etag?{etagMatches:etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
    if(!saved)throw new ImportError('Outra importação foi concluída ao mesmo tempo. Seus dados não substituíram a atualização; confira novamente.',409);
    return json({revision:rev,rows:rows.length,total:p.total,updatedAt:now});
   }
   return json({error:'Operação não disponível.'},405);
  }catch(e){if(!(e instanceof ImportError))console.error('OBZ request failed',url.pathname,e.message);return json({error:e instanceof ImportError?e.message:'Não foi possível concluir. Nenhum relatório foi confirmado; tente novamente.'},e.status||500);}
 }};
}
