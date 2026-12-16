const byId = id => document.getElementById(id);
const content = byId('workflowContent');
const feedback = byId('feedback');
const nav = byId('navigation');
const dialog = byId('editor');
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const money = value => (value / 100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const date = value => new Date(value).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
const key = (pack,sector) => (pack+':'+sector).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
const roles = {pending:'Pendente',active:'Liberado',admin:'ADM Geral'};
const titles = {budget:'Visão geral',detail:'Detalhamento de despesas',entries:'Lançamentos',analysis:'Análise de despesas',requests:'Solicitações',matrix:'Responsáveis',users:'Usuários'};
const button = (label,attributes='') => '<button type="button" '+attributes+'>'+escape(label)+'</button>';
const table = (columns,rows,style='') => '<div class="scroll '+style+'"><table><thead><tr>'+columns.map(label=>'<th scope="col">'+escape(label)+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table></div>';
const row = (cells,style='') => '<tr class="'+style+'">'+cells.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>';
let state, view = 'budget', pendingEdit, version = 0, busy = false;
let month = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).format(new Date());
let regime = 'Caixa';
let focusSavedVBZ;
let ledgerRows=[], ledgerPage=0;
const hasAssignments=()=>Object.keys(state.assignments).length+Object.keys(state.vbzAssignments).length>0;
let adminScripts;
function loadScript(src,type){
 return new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=src;if(type)script.type=type;script.onload=resolve;script.onerror=()=>reject(new Error('Não foi possível carregar o painel.'));document.head.append(script);});
}

async function api(path, data) {
 const options = data ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)} : {cache:'no-store'};
 let response = await fetch('/api/workflow'+path,options);
 if(response.status===401 && (await fetch('/auth/refresh',{method:'POST'})).ok) response=await fetch('/api/workflow'+path,options);
 const result = await response.json();
 if (!response.ok) throw Object.assign(new Error(result.error),{status:response.status});
 return result;
}

function audit() {
 return '<details><summary>Ver alterações</summary>'+(state.audit.length ? '<ul>'+state.audit.map(item=>'<li>'+escape(date(item.at)+' · '+item.by+' · '+item.action+' · '+item.detail)+'</li>').join('')+'</ul>' : '<p>Nenhuma alteração registrada.</p>')+'</details>';
}

function matrix() {
 const users = new Map(state.users.map(user=>[user.id,user.email]));
 return table(['Pacote','Dono do pacote',...state.sectors],state.packages.map((pack,p)=>
  row([escape(pack),...['',...state.sectors].map((sector,s)=>button(sector ? ((state.vbzAssignments[key(pack,sector)]?.length||0)+' VBZs atribuídas') : (users.get(state.assignments[key(pack,sector)])||'Atribuir'),
   'data-assign="'+p+','+s+'" aria-label="'+escape(pack+' · '+(sector||'Dono do pacote'))+'"'))])
 ),'matrix')+audit();
}

function users() {
 const sorted = [...state.users].sort((a,b)=>Number(b.role==='pending')-Number(a.role==='pending')||a.email.localeCompare(b.email));
 return table(['Usuário','Acesso',''],sorted.map(user=>row([escape(user.email),escape(roles[user.role]),
  user.owner ? '' : button('Editar acesso','data-user="'+escape(user.id)+'"')
 ])))+audit();
}

let selectedRequest;
const requestTitle=item=>[item.pack,item.sector,item.vbz].filter(Boolean).join(' · ');
const badge=item=>'<span class="request-badge" data-status="'+escape(item.status)+'">'+escape(item.status)+'</span>';

function conversation(item) {
 const messages=item.messages.map(message=>{
  const mine=message.by===state.id;
  const file=message.attachment;
  const link=file?'<a class="os-file" href="/api/workflow/attachment?'+new URLSearchParams({request:item.id,file:file.id})+'">Baixar OS · '+escape(file.name)+'</a>':'';
  return '<li class="'+(mine?'mine':'')+'"><div class="message-meta"><b>'+escape(mine?'Você':message.label||'Participante')+'</b><time>'+escape(date(message.at))+'</time></div>'+
   (message.text?'<p>'+escape(message.text)+'</p>':'')+link+'</li>';
 }).join('');
 return '<article class="conversation"><div class="conversation-head"><div><h2>'+escape(requestTitle(item))+'</h2><p>'+escape(item.requesterLabel||'Solicitante')+' · '+escape(item.month)+'</p></div><div>'+badge(item)+'<strong>'+money(item.amount)+'</strong></div></div>'+
  '<div class="request-description">'+escape(item.description)+'</div>'+
  '<section class="chat-timeline" aria-label="Conversa da solicitação"><ol>'+messages+'</ol>'+
  (!messages?'<p class="chat-empty">A conversa começa aqui.</p>':'')+'</section>'+
  (item.decidedAt?'<div class="chat-decision">'+escape([item.status,item.approverLabel,date(item.decidedAt)].filter(Boolean).join(' · '))+(item.decisionReason?'<p>'+escape(item.decisionReason)+'</p>':'')+'</div>':'')+
  (item.canDecide?'<section class="decision-budget" id="decisionBudget" aria-live="polite">Carregando orçamento…</section>'+
   '<form class="decision-form" data-decision-form="'+escape(item.id)+'"><label>Justificativa <textarea name="reason" maxlength="1000" placeholder="Obrigatória para recusar"></textarea></label>'+
   '<div class="controls"><button class="primary" name="decision" value="Aprovada">Aprovar</button><button class="secondary" name="decision" value="Recusada">Recusar</button></div><p class="chat-error" role="status"></p></form>':'')+
  '<form class="chat-compose" data-message="'+item.id+'"><label>Mensagem<textarea name="text" maxlength="2000" placeholder="Escreva uma mensagem"></textarea></label>'+
  '<div class="chat-compose-actions"><label>Ordem de serviço<input type="file" name="attachment" accept=".pdf,.jpg,.jpeg,.png"></label>'+
  '<button class="primary">Enviar</button></div><p class="chat-error" role="status"></p></form></article>';
}
let requestedVBZ;
let visibleBudget;
const expenseDialog=byId('expenseDialog');
const canRequest=item=>(state.vbzAssignments[key(item.pack,item.sector)]||[]).some(grant=>
 grant.user===state.id&&normalizeVBZ(grant.vbz)===normalizeVBZ(item.vbz));
async function showDecisionBudget(item,container) {
 try {
  const budget=await api('/budget?'+new URLSearchParams({month:item.month,regime:'Caixa',view:'budget'}));
  const expense=budget.vbzDetails?.find(row=>key(row.pack,row.sector)===key(item.pack,item.sector)&&normalizeVBZ(row.vbz)===normalizeVBZ(item.vbz||''));
  const sector=budget.cells?.find(row=>key(row.pack,row.sector)===key(item.pack,item.sector));
  const scope=item.vbz?expense:sector;
  const goal=scope?.goal??null, actual=scope?.actual??0;
  const balance=goal===null?null:goal-actual;
  const indicators=[['Meta',goal],['Realizado',actual],['Saldo atual',balance],['Valor solicitado',item.amount],['Saldo projetado',balance===null?null:balance-item.amount]];
  container.innerHTML='<h3>Impacto no orçamento</h3><p>'+escape(item.month)+' · Caixa</p>'+
   '<dl class="expense-metrics">'+indicators.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+(value===null?'—':money(value))+'</dd></div>').join('')+'</dl>'+
   '<p>O saldo projetado considera este pedido. O saldo oficial é atualizado pelo realizado importado.</p>';
 }catch(error){container.textContent='Orçamento indisponível. '+error.message;}
}

function requests() {
 const pairs = state.packages.flatMap(pack=>state.sectors.flatMap(sector=>(state.vbzAssignments[key(pack,sector)]||[]).filter(grant=>grant.user===state.id).map(grant=>[pack,sector,grant.vbz])));
 const form = pairs.length ? '<form id="requestForm" class="controls"><label>Pacote, departamento e VBZ<select name="pair">'+pairs.map(pair=>'<option value="'+escape(JSON.stringify(pair))+'">'+escape(pair.join(' · '))+'</option>').join('')+'</select></label><label>Mês de referência<input name="month" type="month" value="'+month+'" required></label><label>Valor em R$<input name="amount" type="number" min="0.01" step="0.01" required></label><label>Descrição<input name="description" maxlength="3000" required></label><button class="primary">Enviar solicitação</button></form>' :
  '<p>Sua conta precisa de uma VBZ atribuída em um pacote e departamento para abrir uma solicitação.</p>'+
  (state.admin?button('Abrir Responsáveis','id="openRequestAssignments"'):'<p>Peça a um ADM Geral para liberar a VBZ que você vai solicitar.</p>');
 const ordered=[...state.requests].reverse();
 const selected=ordered.find(item=>item.id===selectedRequest)||ordered[0];
 selectedRequest=selected?.id;
 return '<div class="request-toolbar"><details class="new-request"'+(requestedVBZ?' open':'')+'><summary>Nova solicitação</summary>'+form+
  '</details>'+button('Atualizar conversas','id="reloadRequests"')+'</div>'+
  (selected?'<div class="request-workspace"><nav class="request-list" aria-label="Conversas">'+ordered.map(item=>
   '<button type="button" data-request="'+item.id+'" aria-current="'+(item.id===selected.id)+'"><strong>'+escape(requestTitle(item))+'</strong>'+
   badge(item)+'<small>'+money(item.amount)+'</small></button>').join('')+'</nav>'+conversation(selected)+'</div>':'<p>Nenhuma solicitação.</p>');

}

function workQueue(data) {
 const pending=state.requests.filter(item=>item.status==='Pendente');
 const approvals=pending.filter(item=>item.canDecide);
 const mine=pending.filter(item=>item.requester===state.id);
 const owner=Object.keys(state.assignments).some(scope=>scope.endsWith(':')&&state.assignments[scope]===state.id);
 const attention=(data.vbzDetails||[]).filter(item=>item.goal===null||item.actual>item.goal);
 const priority=attention.filter(item=>item.goal!==null);
 const last=data.lastImport;
 const links=state.admin?
  button('Planejar metas','data-work-link="planning"')+button('Importar relatório','data-work-link="import"'):
  button('Minhas despesas','data-work-link="expenses"')+button('Ver solicitações','data-work-link="requests"');
 const queue=[...new Map([...approvals,...mine].map(item=>[item.id,item])).values()].reverse();
 return '<section class="work-start" aria-label="Área de trabalho"><div><h2>'+
  (state.admin?'Gestão do orçamento':owner?'Aprovações e orçamento':'Meu orçamento')+'</h2><div class="controls">'+links+'</div></div>'+
  '<div class="work-pending"><h3>'+(owner?'Para aprovar e acompanhar':state.admin?'Situação do orçamento':'Solicitações em andamento')+'</h3>'+
  (state.admin?'<p>'+priority.length+' VBZs acima da meta · '+(attention.length-priority.length)+' sem meta</p>'+
   (last?'<p>Última importação · '+escape([last.report_year,last.regime].join(' · '))+'</p>':'')+
   (attention.length?'<ul>'+[...priority,...attention.filter(item=>item.goal===null)].slice(0,5).map(item=>'<li>'+
    button(item.vbz+' · '+item.sector+' · '+(item.goal===null?'Sem meta':'Acima da meta'),'data-expense="'+visibleBudget.items.indexOf(item)+'"')+'</li>').join('')+'</ul>':''):'')+
  (queue.length?'<ul>'+queue.slice(0,4).map(item=>'<li>'+button(requestTitle(item)+' · '+money(item.amount),
   'data-open-work-request="'+escape(item.id)+'"')+'</li>').join('')+'</ul>':!state.admin?'<p>Nenhuma solicitação pendente.</p>':'')+
  '</div></section>';
}

function expenses(data) {
 const items=[...(data.vbzDetails||[])];
 const known=new Set(items.map(item=>JSON.stringify([key(item.pack,item.sector),normalizeVBZ(item.vbz)])));
 for(const pack of state.packages)for(const sector of state.sectors){
  const scope=key(pack,sector);
  for(const grant of state.vbzAssignments[scope]||[]){
   const id=JSON.stringify([scope,normalizeVBZ(grant.vbz)]);
   if(grant.user===state.id&&!known.has(id)){
    items.push({pack,sector,vbz:grant.vbz,goal:null,actual:0});
    known.add(id);
   }
  }
 }
 return items;
}

function expenseDirectory(items) {
 if(!items.length)return '';
 const packages=[...new Set(items.map(item=>item.pack))];
 return '<section class="expense-directory" id="expenseDirectory"><h2>Despesas por VBZ</h2>'+
  '<div class="expense-tools"><label>Buscar VBZ<input type="search" id="expenseSearch" placeholder="Nome da despesa ou setor"></label>'+
  '<label>Pacote<select id="expensePackage"><option value="">Todos os pacotes</option>'+
  packages.map(pack=>'<option>'+escape(pack)+'</option>').join('')+'</select></label></div>'+
  '<div id="expenseCards" class="expense-cards"></div><p id="expenseCount" role="status"></p></section>';
}

function renderExpenseCards() {
 const search=normalizeVBZ(byId('expenseSearch').value);
 const pack=byId('expensePackage').value;
 const filtered=visibleBudget.items.map((item,index)=>({item,index})).filter(({item})=>
  (!pack||pack===item.pack)&&normalizeVBZ([item.vbz,item.sector,item.pack].join(' ')).includes(search));
 const limit=visibleBudget.limit;
 byId('expenseCards').innerHTML=filtered.slice(0,limit).map(({item,index})=>
  '<button type="button" class="expense-card" data-expense="'+index+'"><small>'+escape(item.pack+' · '+item.sector)+'</small>'+
  '<strong>'+escape(item.vbz)+'</strong><span>'+ (item.goal===null?'Realizado '+money(item.actual):'Saldo '+money(item.goal-item.actual))+'</span></button>').join('');
 byId('expenseCount').innerHTML=filtered.length>limit?
  button('Carregar mais despesas','id="moreExpenses"'):(filtered.length?'':'Nenhuma VBZ encontrada.');
}

function openExpense(index) {
 const item=visibleBudget?.items[index];
 if(!item)return;
 const entries=visibleBudget.entries.filter(entry=>key(entry.pack,entry.sector)===key(item.pack,item.sector)&&
  normalizeVBZ(entry.description)===normalizeVBZ(item.vbz));
 byId('expenseTitle').textContent=item.vbz;
 byId('expenseContext').textContent=[item.pack,item.sector,month,regime].join(' · ');
 const display=value=>value===null?'—':money(value);
 byId('expenseBody').innerHTML='<dl class="expense-metrics"><div><dt>Meta</dt><dd>'+display(item.goal)+'</dd></div>'+
  '<div><dt>Realizado</dt><dd>'+display(item.actual)+'</dd></div>'+
  '<div><dt>Saldo disponível</dt><dd>'+display(item.goal===null?null:item.goal-item.actual)+'</dd></div></dl>'+
  (canRequest(item)?button('Solicitar despesa','class="primary" id="requestFromExpense"'):'')+
  '<h3>Lançamentos do período</h3>'+
  (entries.length?table(['Data','Documento','Realizado'],entries.map(entry=>row([
   escape(entry.date.split('-').reverse().join('/')),escape(entry.document),money(entry.actual)
  ]))):'<p>Nenhum lançamento.</p>');
 const requestButton=byId('requestFromExpense');
 if(requestButton)requestButton.onclick=async()=>{
  requestedVBZ=[item.pack,item.sector,item.vbz];
  expenseDialog.close();
  view='requests';
  await render();
  byId('requestForm')?.elements.amount.focus();
 };
 expenseDialog.showModal();
}
byId('closeExpense').onclick=()=>expenseDialog.close();

function overviewSummary(cells) {
 if (!cells.length) return '';
 const planned=cells.filter(cell=>cell.goal!==null);
 const goal=planned.reduce((sum,cell)=>sum+cell.goal,0);
 const actual=cells.reduce((sum,cell)=>sum+cell.actual,0);
 const complete=planned.length===cells.length;
 const metric=(label,value,style='')=>'<article class="overview-metric '+style+'"><span>'+label+'</span><strong>'+value+'</strong></article>';
 const packages=state.packages.map(pack=>({
  pack, actual:cells.filter(cell=>cell.pack===pack).reduce((sum,cell)=>sum+cell.actual,0)
 })).filter(item=>item.actual!==0).sort((a,b)=>Math.abs(b.actual)-Math.abs(a.actual));
 const maximum=Math.max(1,...packages.map(item=>Math.abs(item.actual)));
 const chart=packages.map(item=>'<li><span>'+escape(item.pack)+'</span><strong>'+money(item.actual)+'</strong><div class="expense-track" aria-hidden="true"><div style="width:'+Math.abs(item.actual)/maximum*100+'%"></div></div></li>').join('');
 return '<section class="overview-metrics" aria-label="Indicadores do período">'+
  metric(complete?'Meta do período':'Meta cadastrada',planned.length?money(goal):'—')+
  metric('Despesas realizadas',money(actual),'overview-metric-featured')+
  metric('Saldo disponível',complete?money(goal-actual):'—')+'</section>'+
  '<section class="expense-composition"><h2>Realizado por pacote</h2>'+
  (chart?'<ul>'+chart+'</ul>':'<p>Nenhum lançamento no período.</p>')+'</section>';
}

function balances(data) {
 const amounts = (goal,actual,partial=false) => [
  goal===null?'Meta não cadastrada':money(goal)+(partial?' (parcial)':''),
  money(actual),
  goal===null||partial?'—':'<span class="'+(goal<actual?'negative':'')+'">'+money(goal-actual)+'</span>'
 ];
 const rows = state.packages.flatMap(pack=>{
  const cells = data.cells.filter(cell=>cell.pack===pack);
  if (!cells.length) return [];
  const planned = cells.filter(cell=>cell.goal!==null);
  const totals = cells.length>1 ? [row([escape(pack),'Total',...amounts(planned.length?planned.reduce((sum,cell)=>sum+cell.goal,0):null,cells.reduce((sum,cell)=>sum+cell.actual,0),planned.length>0&&planned.length<cells.length)],'sum')] : [];
  return [...totals,...cells.map(cell=>row([escape(pack),escape(cell.sector),...amounts(cell.goal,cell.actual)]))];
 });
 const items=expenses(data);
 visibleBudget={items,entries:data.entries,limit:12};
 if(view==='budget')return workQueue(data)+overviewSummary(data.cells)+expenseDirectory(items)+
  (rows.length?'<div class="controls">'+button('Consultar detalhamento','data-work-link="detail"')+'</div>':'');
 return '<div class="controls">'+button('Voltar à Visão geral','data-work-link="overview"')+'</div>'+(rows.length ? '<section class="expense-detail"><h2>Detalhamento por setor</h2>'+table(['Pacote','Setor','Meta','Realizado','Saldo'],rows)+'</section>' : '<p>Nenhum pacote ou setor atribuído.</p>')+
  (data.vbzDetails?.length ? '<details id="overviewVBZ"><summary>Metas e saldos por VBZ</summary>'+
   table(['Pacote','Setor','VBZ','Meta','Realizado','Saldo'],data.vbzDetails.map(item=>row([
    escape(item.pack),escape(item.sector),escape(item.vbz),...amounts(item.goal,item.actual)
   ])))+'</details>' : '')+
  (data.entries.length ? '<details><summary>Ver lançamentos ('+data.entries.length+')</summary>'+table(['Data','Pacote','Setor','Descrição','Documento','Realizado'],data.entries.map(entry=>row([
   escape(entry.date.split('-').reverse().join('/')),escape(entry.pack),escape(entry.sector),escape(entry.description),escape(entry.document),money(entry.actual)
  ])))+'</details>' : '');
}

function ledger() {
 const start=ledgerPage*50;
 const page=ledgerRows.slice(start,start+50);
 return page.length ? table(['Data','Pacote','Setor','Conta','Descrição','Documento','Fornecedor','Histórico','Realizado'],page.map(entry=>row([
  escape(entry.date.split('-').reverse().join('/')),escape(entry.pack),escape(entry.sector),escape(entry.account),
  escape(entry.description),escape(entry.document),escape(entry.supplier),escape(entry.history),money(entry.actual)
 ])))+'<div class="controls">'+button('Anterior','data-ledger-page="-1" '+(start?'':'disabled'))+
 '<span>'+(start+1)+'–'+(start+page.length)+' de '+ledgerRows.length+'</span>'+
 button('Próxima','data-ledger-page="1" '+(start+page.length<ledgerRows.length?'':'disabled'))+'</div>' : '<p>Nenhum lançamento no período.</p>';
}

function analysisReport(data) {
 const [current, previous]=data.monthly;
 const [year,selectedMonth]=month.split('-').map(Number);
 const actual=current?.[selectedMonth-1], prior=previous?.[selectedMonth-1];
 const display=value=>value==null?'—':money(value);
 const card=(label,value)=>'<article class="card"><div class="label">'+label+'</div><strong>'+display(value)+'</strong></article>';
 const max=Math.max(1,...(current||[]).map(Math.abs),...(previous||[]).map(Math.abs));
 const trend=Array.from({length:12},(_,index)=>{
  const name=new Intl.DateTimeFormat('pt-BR',{month:'short',timeZone:'UTC'}).format(Date.UTC(year,index,1));
  const bar=value=>'<div class="obz-analysis-bar"><span style="width:'+Math.abs(value??0)/max*100+'%"></span></div>'+display(value);
  return row([name,bar(current?.[index]),bar(previous?.[index])]);
 });
 return '<div class="cards">'+card('Realizado no mês',actual)+card('Mesmo mês do ano anterior',prior)+
  card('Diferença em reais',actual==null||prior==null?null:actual-prior)+'</div>'+
  '<h2>Evolução mensal</h2>'+table(['Mês',String(year),String(year-1)],trend)+
  '<h2>Despesas por pacote e setor</h2>'+(data.breakdown.length?
   table(['Pacote','Setor','Lançamentos','Realizado'],data.breakdown.map(group=>row([
    escape(group.pack),escape(group.sector),group.count,money(group.actual)
   ]))):'<p>Nenhum lançamento no período.</p>');
}

async function render() {
 const current = ++version;
 byId('heading').textContent = titles[view];
 document.body.classList.toggle('overview-active',view==='budget');
 byId('workflowPanel').hidden=false;
 byId('adminPanel').hidden=true;
 byId('uploadButton').hidden=true;
 nav.querySelectorAll('[data-view]').forEach(control=>control.classList.remove('active'));
 nav.querySelectorAll('[data-workspace-view]').forEach(control=>control.classList.toggle('active',control.dataset.workspaceView===(view==='detail'?'budget':view)));
 const settings=byId('settingsNav');
 if(settings.querySelector('button.active'))settings.open=true;
 if (view==='matrix') { content.innerHTML = matrix(); return; }
 if (view==='users') { content.innerHTML = users(); return; }
 if (view==='requests') {
  content.innerHTML=requests();
  if(requestedVBZ){
   const form=byId('requestForm');
   const option=[...form?.elements.pair.options||[]].find(choice=>{
    const [pack,sector,vbz]=JSON.parse(choice.value);
    return pack===requestedVBZ[0]&&sector===requestedVBZ[1]&&normalizeVBZ(vbz)===normalizeVBZ(requestedVBZ[2]);
   });
   if(option)form.elements.pair.value=option.value;
   requestedVBZ=null;
  }
  const timeline=content.querySelector('.chat-timeline');
  if(timeline)timeline.scrollTop=timeline.scrollHeight;
  const budget=byId('decisionBudget');
  if(budget)void showDecisionBudget(state.requests.find(item=>item.id===selectedRequest),budget);
  return;
 }
 content.innerHTML = '<form id="budgetFilters" class="controls"><label>Mês<input type="month" name="month" value="'+month+'" required></label><label>Regime<select name="regime"><option>Caixa</option><option>Competência</option></select></label><button class="primary">Consultar</button></form><div id="balances">Carregando…</div>';
 byId('budgetFilters').elements.regime.value = regime;
 try {
  const isLedger=view==='entries', isAnalysis=view==='analysis';
  const result = await api('/budget?'+new URLSearchParams({month,regime,view}));
  if (current!==version) return;
  if (isLedger) {
   ledgerRows=result.entries||[];
   ledgerPage=0;
  }
  byId('balances').innerHTML = result.noAssignments ? '<p>Nenhuma despesa atribuída à sua conta.</p>' :
   isLedger?ledger():isAnalysis?analysisReport(result):balances(result);
  if(view==='budget'&&byId('expenseCards'))renderExpenseCards();
  if(view==='budget'&&focusSavedVBZ){
   const edited=focusSavedVBZ;
   focusSavedVBZ=null;
   const index=visibleBudget?.items.findIndex(item=>key(item.pack,item.sector)===key(edited.pack,edited.sector)&&
    normalizeVBZ(item.vbz)===normalizeVBZ(edited.vbz))??-1;
   if(index>=0)openExpense(index);
  }
 } catch (error) {
  if (current===version) byId('balances').textContent = error.message;
 }
}

function edit(title, options, value, data) {
 byId('editTitle').textContent = title;
 byId('choice').replaceChildren(...options.map(([id,label])=>new Option(label,id)));
 byId('choice').value = value;
 pendingEdit = data;
 dialog.showModal();
}

async function update(data) {
 if (busy) return false;
 busy = true;
 feedback.textContent = '';
 try {
  state = await api('',data);
  if(data?.action==='create')selectedRequest=state.requests.at(-1)?.id;
  await render();

  return true;
 } catch (error) {
  feedback.textContent = error.message;
  return false;
 } finally {
  busy = false;
 }
}

window.addEventListener('obz:planning-saved',event=>{
 const saved=event.detail;
 month=saved.year+'-'+(saved.month??month.slice(5));
 regime=saved.regime;
 if(saved.edited)focusSavedVBZ=saved.edited;
 if(saved.open){
  view='budget';
  void render();
  return;
 }
 if(view==='budget'&&!byId('workflowPanel').hidden)void render();
});

nav.addEventListener('click',async event=>{
 const control=event.target.closest('button');
 if (!control || !state?.active) return;
 const next=control.dataset.workspaceView;
 if (next && (!control.hasAttribute('data-admin') || state.admin)) {
  if(next==='budget'&&!byId('adminPanel').hidden&&window.obzSavePlanningIfDirty){
   if(!await window.obzSavePlanningIfDirty())return;
  }
  view=next;
  feedback.textContent='';
  await render();
 }
 if (control.dataset.view && state.admin) {
  ++version;
  byId('workflowPanel').hidden=true;
  document.body.classList.remove('overview-active');
  byId('adminPanel').hidden=false;
  byId('uploadButton').hidden=false;
  nav.querySelectorAll('[data-workspace-view]').forEach(button=>button.classList.remove('active'));
  try {
   if(!adminScripts){
    adminScripts=loadScript('/painel.js').then(()=>loadScript('/importar.js','module'));
    await adminScripts;
    if(!byId('adminPanel').hidden)control.onclick?.();
   } else await adminScripts;
  } catch(error) {
   adminScripts=null;
   byId('status').textContent=error.message;
  }
 }
});

const vbzDialog=byId('vbzEditor');
const vbzForm=byId('vbzForm');
const normalizeVBZ=value=>{
 const key=value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase();
 return key==='CONSERVACAO DE EDIFICIO E INSTALACOES'?'CONSERVACAO DE EDIFICIO E INSTALACO':key;
};
let vbzEdit;
async function openVBZ(pack,sector) {
 const context={pack,sector};
 vbzEdit=context;
 byId('vbzTitle').textContent=pack+' · '+sector;
 byId('vbzRows').textContent='Carregando…';
 byId('vbzError').textContent='';
 byId('saveVBZ').disabled=true;
 vbzDialog.showModal();
 try {
  const {vbzs}=await api('/vbz?'+new URLSearchParams({pack,sector}));
  if(vbzEdit!==context||!vbzDialog.open)return;
  const grants=new Map((state.vbzAssignments[key(pack,sector)]||[]).map(grant=>[normalizeVBZ(grant.vbz),grant]));
  const catalog=new Map(vbzs.map(vbz=>[normalizeVBZ(vbz),vbz]));
  const options=[['','Sem atribuição'],...state.users.filter(user=>user.role!=='pending').map(user=>[user.id,user.email])];
  for(const [id,grant] of grants)if(!catalog.has(id))catalog.set(id,grant.vbz);
  byId('vbzRows').innerHTML=catalog.size?table(['VBZ','Responsável'],[...catalog].map(([id,vbz])=>row([
   escape(vbz),'<select aria-label="'+escape(vbz)+'" data-vbz="'+escape(vbz)+'">'+
   options.map(([user,label])=>'<option value="'+escape(user)+'" '+((grants.get(id)?.user||'')===user?'selected':'')+'>'+escape(label)+'</option>').join('')+'</select>'
  ]))):'<p>Nenhuma VBZ nos relatórios importados para este departamento.</p>';
  byId('saveVBZ').disabled=!catalog.size;
 } catch(error) {
  if(vbzEdit===context)byId('vbzRows').textContent=error.message;
 }
}
byId('cancelVBZ').onclick=()=>vbzDialog.close();
vbzForm.onsubmit=async event=>{
 event.preventDefault();
 const grants=[...vbzForm.querySelectorAll('[data-vbz]')].filter(select=>select.selectedIndex!==[...select.options].findIndex(option=>option.defaultSelected))
  .map(select=>({vbz:select.dataset.vbz,user:select.value}));
 if(!grants.length){vbzDialog.close();return;}
 byId('saveVBZ').disabled=true;
 if(await update({action:'assignVBZ',...vbzEdit,grants}))vbzDialog.close();
 else byId('vbzError').textContent=feedback.textContent;
 byId('saveVBZ').disabled=false;
};

content.addEventListener('input',event=>{
 if(['expenseSearch','expensePackage'].includes(event.target.id)){
  visibleBudget.limit=12;
  renderExpenseCards();
 }
});
content.addEventListener('click', event=>{
 const {assign,user,request,expense,workLink,openWorkRequest,ledgerPage:step} = event.target.closest('button')?.dataset||{};
 if(expense!==undefined){openExpense(Number(expense));return;}
 if(event.target.id==='moreExpenses'){visibleBudget.limit+=12;renderExpenseCards();return;}
 if(openWorkRequest){selectedRequest=openWorkRequest;view='requests';void render();return;}
 if(workLink==='expenses'){byId('expenseSearch')?.focus();return;}
 if(workLink==='detail'||workLink==='overview'){view=workLink==='detail'?'detail':'budget';void render();return;}
 if(workLink==='requests'){view='requests';void render();return;}
 if(workLink==='planning'||workLink==='import'){
  const planning=nav.querySelector('[data-view="planning"]');
  planning?.click();
  if(workLink==='import')Promise.resolve(adminScripts).then(()=>byId('uploadButton').click());
  return;
 }
 if(request){selectedRequest=request;void render();}
 if(step){ledgerPage+=Number(step);byId('balances').innerHTML=ledger();}
 if (assign) {
  const [p,s] = assign.split(',').map(Number);
  const pack = state.packages[p], sector = ['',...state.sectors][s];
  if(sector){void openVBZ(pack,sector);return;}
  edit(pack+' · '+(sector||'Dono do pacote'),[['','Sem atribuição'],...state.users.filter(u=>u.role!=='pending').map(u=>[u.id,u.email])],
   state.assignments[key(pack,sector)]||'',{action:'assign',pack,sector});
 }
 if (user) {
  const account = state.users.find(value=>value.id===user);
  edit(account.email,Object.entries(roles),account.role,{action:'role',user});
 }
 if (event.target.id==='openRequestAssignments') {view='matrix';void render();}
 if (event.target.id==='reloadRequests') void update();
});

content.addEventListener('submit', async event=>{
 event.preventDefault();
 const form = event.target;
 const fields = new FormData(form);
 if(form.dataset.decisionForm){
  const status=event.submitter?.value;
  if(!status)return;
  const reason=fields.get('reason').trim();
  if(status==='Recusada'&&!reason){
   form.querySelector('.chat-error').textContent='Informe o motivo da recusa.';
   form.elements.reason.focus();
   return;
  }
  void update({action:'decision',id:form.dataset.decisionForm,status,reason});
  return;
 }
 if (form.id==='budgetFilters') {
  month = fields.get('month');
  regime = fields.get('regime');
  void render();
 }
 if (form.id==='requestForm') {
  const [pack,sector,vbz] = JSON.parse(fields.get('pair'));
  void update({action:'create',pack,sector,vbz,month:fields.get('month'),amount:Math.round(Number(fields.get('amount'))*100),description:fields.get('description')});
 }
 if (form.dataset.message) {
  const attachment=fields.get('attachment'),text=fields.get('text').trim();
  const submit=form.querySelector('button'),error=form.querySelector('.chat-error');
  if(!text&&!attachment.size){error.textContent='Escreva uma mensagem ou anexe uma OS.';return;}
  if(attachment.size>5*1024*1024){error.textContent='O arquivo deve ter até 5 MB.';return;}
  if(submit.disabled)return;
  submit.disabled=true;
  error.textContent='';
  try {
   const data={action:'message',id:form.dataset.message,text};
   if(attachment.size){
    const bytes=new Uint8Array(await attachment.arrayBuffer());
    const chunks=[];
    for(let index=0;index<bytes.length;index+=8192)chunks.push(String.fromCharCode(...bytes.subarray(index,index+8192)));
    data.attachment={name:attachment.name,base64:btoa(chunks.join(''))};
   }
   if(!await update(data))error.textContent=feedback.textContent;
  } catch(err) {error.textContent=err.message;}
  finally {submit.disabled=false;}
 }
});

byId('cancel').onclick = () => dialog.close();
byId('edit').onsubmit = async event => {
 event.preventDefault();
 const value = byId('choice').value;
 const data = {...pendingEdit,[pendingEdit.action==='role'?'role':'user']:value};
 dialog.close();
 await update(data);
};

try {
 state = await api('');
 byId('identity').innerHTML = escape(state.email)+' <button id="signOut">Sair</button>';
 byId('signOut').onclick=async()=>{await fetch('/auth/logout',{method:'POST'});location.href='/signout-with-chatgpt?return_to=%2Flogin.html';};
 if (!state.active) {
  content.textContent = 'Aguardando liberação de um Administrador Geral.';
 } else {
  view = state.admin && location.hash==='#administracao' ? 'matrix' : 'budget';
  const assigned=hasAssignments();
  nav.querySelectorAll('button').forEach(control=>{
   control.hidden=control.hasAttribute('data-admin')?!state.admin:['entries','analysis'].includes(control.dataset.workspaceView)?state.admin:control.dataset.workspaceView==='requests'&&!state.admin&&!assigned&&!state.requests.length;
  });
  const settings=byId('settingsNav');
  settings.hidden=![...settings.querySelectorAll('button')].some(control=>!control.hidden);
  await render();
 }
} catch (error) {
 content.textContent = error.message;
 if (error.status===401) location.replace('/login.html');
}

setInterval(async()=>{
 if(view!=='requests'||byId('workflowPanel').hidden||busy||document.hidden)return;
 const draft=content.querySelector('.chat-compose');
 if(content.querySelector('.decision-form textarea')?.value)return;
 if(draft?.contains(document.activeElement)||draft?.elements.text.value||draft?.elements.attachment.files.length||content.querySelector('details[open]'))return;
 try{
  const next=await api('');
  if(view==='requests'&&!busy&&!byId('workflowPanel').hidden&&draft===content.querySelector('.chat-compose')&&
    !draft?.contains(document.activeElement)&&!draft?.elements.text.value&&!draft?.elements.attachment.files.length&&
    !content.querySelector('details[open]')&&!content.querySelector('.decision-form textarea')?.value&&JSON.stringify(next.requests)!==JSON.stringify(state.requests)){
   state=next;
   await render();
  }
 }catch{}
},12000);
