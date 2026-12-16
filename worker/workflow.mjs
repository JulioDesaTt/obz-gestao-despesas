import { ImportError } from './service.mjs';
const WORKFLOW_KEY = 'obz/workflow-v1.json';
export const PACKAGES = ['Gente','Terceiros','Transportes','Utilidades','Aluguéis e Seguros','Despesas Gerais','Marketing'];
export const SECTORS = ['Puxada','Armazém','Administração','Vendas','Entregas'];
const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase();
export const scopeKey = (pack, sector) => normalize(pack) + ':' + normalize(sector);
export const admin = (state, id) => Boolean(id && (state.users[id]?.owner || state.users[id]?.role === 'admin'));
export const active = (state, id) => admin(state, id) || state.users[id]?.role === 'active';
export const vbzKey = value => {
 const key=normalize(value);
 // O Promax usa uma descrição abreviada nos relatórios e a completa nas metas.
 return key==='CONSERVACAO DE EDIFICIO E INSTALACOES'?'CONSERVACAO DE EDIFICIO E INSTALACO':key;
};
const vbzGrants = (state,pack,sector) => state.vbzAssignments?.[scopeKey(pack,sector)] || {};
export const canRead = (state,id,pack,sector,vbz) => admin(state,id) || state.assignments[scopeKey(pack,'')] === id ||
 (vbz === undefined ? Object.values(vbzGrants(state,pack,sector)).some(grant=>grant.user===id) :
  vbzGrants(state,pack,sector)[vbzKey(vbz)]?.user===id);
const fail = (message, status = 400) => { throw new ImportError(message,status); };

async function workflowState(bucket) {
 const object = await bucket.get(WORKFLOW_KEY);
 return object ? {state:await object.json(),etag:object.etag} :
  {state:{users:{},assignments:{},requests:{},audit:[]},etag:null};
}

function identity(request) {
 const id = request.headers.get('oai-authenticated-user-id');
 const email = request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
 return id && /^[\w-]{1,200}$/.test(id) && !Object.hasOwn(Object.prototype,id) && email ? {id,email} : null;
}

async function saveWorkflow(bucket, state, etag) {
 const saved = await bucket.put(WORKFLOW_KEY,JSON.stringify(state),{
  onlyIf:etag ? {etagMatches:etag} : {etagDoesNotMatch:'*'},
  httpMetadata:{contentType:'application/json'}
 });
 if (!saved) fail('Houve outra atualização. Recarregue os dados e tente novamente.',409);
}

function approverFor(state, item) {
 return item.status === 'Pendente' ? state.assignments[scopeKey(item.pack,'')] || null : item.approver;
}

function textField(value, length) {
 if (typeof value !== 'string' || !value.trim() || value.length > length) fail('Preencha o campo de texto dentro do limite indicado.');
 return value.trim();
}

function workflowMutation(state, actor, data) {
 const id = actor.id;
 const now = new Date().toISOString();
 const audit = (action, detail) => state.audit.unshift({action,detail,by:actor.email,at:now});
 const action = data?.action;
 if (action === 'role' || action === 'assign' || action === 'assignVBZ') {
  if (!admin(state,id)) fail('Acesso restrito à administração.',403);
  const target = data.user && Object.hasOwn(state.users,data.user) ? state.users[data.user] : null;
  if (action === 'role') {
   if (!target || target.owner || !['pending','active','admin'].includes(data.role)) fail('Alteração de acesso inválida.');
   const previous = target.role;
   target.role = data.role;
   audit('Acesso',target.email + ' · ' + previous + ' → ' + data.role);
   if (data.role === 'pending') {
    for(const grants of Object.values(state.vbzAssignments||{})){
     for(const [key,grant] of Object.entries(grants))if(grant.user===data.user)delete grants[key];
    }
    for (const key of Object.keys(state.assignments)) {
     if (state.assignments[key] !== data.user) continue;
     delete state.assignments[key];
     audit('Responsável',key + ' · removido (' + target.email + ')');
    }
   }
   return;
  }
  if(action==='assignVBZ'){
   if(!PACKAGES.includes(data.pack)||!SECTORS.includes(data.sector)||!Array.isArray(data.grants)||data.grants.length>2000)fail('Departamento ou lista de VBZs inválida.');
   const key=scopeKey(data.pack,data.sector);
   const grants={...vbzGrants(state,data.pack,data.sector)};
   for(const {vbz,user} of data.grants){
    if(user!==''&&(!Object.hasOwn(state.users,user)||!active(state,user)))fail('Selecione um usuário liberado.');
    const label=textField(vbz,4000),id=vbzKey(label);
    if((grants[id]?.user||'')===user)continue;
    if(user)grants[id]={vbz:label,user};else delete grants[id];
    audit('VBZ',data.pack+' · '+data.sector+' · '+label+' · '+(state.users[user]?.email||'Sem atribuição'));
   }
   (state.vbzAssignments??={})[key]=grants;
   return;
  }
  if(data.sector!=='')fail('Atribua os responsáveis do setor por VBZ.');
  if (!PACKAGES.includes(data.pack) || (data.sector !== '' && !SECTORS.includes(data.sector))) fail('Pacote ou setor inválido.');
  if (data.user !== '' && (!target || !active(state,data.user))) fail('Selecione um usuário liberado.');
  const key = scopeKey(data.pack,data.sector);
  if (data.user) state.assignments[key] = data.user;
  else delete state.assignments[key];
  audit('Responsável',data.pack + ' · ' + (data.sector || 'Dono do pacote') + ' · ' + (target?.email || 'Sem atribuição'));
  return;
 }
 if (action === 'create') {
  const grant=vbzGrants(state,data.pack,data.sector)[vbzKey(data.vbz)];
  if (!PACKAGES.includes(data.pack) || !SECTORS.includes(data.sector) || grant?.user !== id) fail('Você não é responsável por este pacote e setor.',403);
  const approver = state.assignments[scopeKey(data.pack,'')];
  if (!approver || approver === id) fail('O pacote precisa de um dono autorizado diferente do solicitante.',409);
  if (!Number.isSafeInteger(data.amount) || data.amount <= 0) fail('Informe um valor válido.');
  if (typeof data.month !== 'string' || !/^20\d\d-(0[1-9]|1[0-2])$/.test(data.month)) fail('Informe o mês de referência.');
  const itemId = crypto.randomUUID();
  state.requests[itemId] = {id:itemId,pack:data.pack,sector:data.sector,vbz:grant.vbz,requester:id,amount:data.amount,month:data.month,
   description:textField(data.description,3000),status:'Pendente',at:now,messages:[]};
  return;
 }
 const item = Object.hasOwn(state.requests,data?.id) ? state.requests[data.id] : null;
 if (!item) fail('Solicitação indisponível.',404);
 const approver = approverFor(state,item);
 if (id !== item.requester && id !== approver) fail('Solicitação indisponível.',404);
 if (action === 'message') {
  const text=data.text?.trim()===''&&data.attachment?'':textField(data.text,2000);
  item.messages.push({by:id,at:now,text,...(data.attachment?{attachment:data.attachment}:{})});
  return;
 }
 if (action !== 'decision' || !['Aprovada','Recusada'].includes(data.status)) fail('Ação inválida.');
 if (id !== approver || id === item.requester) fail('A decisão cabe ao dono do pacote.',403);
 if (item.status !== 'Pendente') fail('Esta solicitação já foi decidida.',409);
 const reason=typeof data.reason==='string'?data.reason.trim():'';
 if(reason.length>1000||data.status==='Recusada'&&!reason)fail('Informe uma justificativa de até 1.000 caracteres para recusar.');
 item.decisionReason=reason;
 item.status = data.status;
 item.approver = id;
 item.decidedAt = now;
}

function workflowView(state, actor) {
 const id = actor.id;
 const isAdmin = admin(state,id);
 const assignments = isAdmin ? state.assignments : Object.fromEntries(Object.entries(state.assignments).filter(([key,value]) => key.endsWith(':')&&value === id));
 const vbzAssignments=Object.fromEntries(Object.entries(state.vbzAssignments||{}).map(([key,grants])=>[
  key,Object.values(grants).filter(grant=>isAdmin||grant.user===id)
 ]).filter(([,grants])=>grants.length));
 const requests = Object.values(state.requests).filter(item => item.requester === id || approverFor(state,item) === id)
  .map(item => ({...item,requesterLabel:state.users[item.requester]?.email, approverLabel:state.users[item.approver]?.email, canDecide:item.status === 'Pendente' && approverFor(state,item) === id && item.requester !== id,
   messages:item.messages.map(message => ({...message,label:state.users[message.by]?.email}))}));
 return {id,email:actor.email,admin:isAdmin,active:active(state,id),packages:PACKAGES,sectors:SECTORS,assignments,vbzAssignments,
  requests:isAdmin || active(state,id) ? requests : [],users:isAdmin ? Object.entries(state.users).map(([user,value])=>({id:user,...value})) : [],
  audit:isAdmin ? state.audit : []};
}

export { workflowState, identity, saveWorkflow, workflowMutation, workflowView, approverFor };
