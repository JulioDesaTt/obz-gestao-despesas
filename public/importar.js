import {fields,parseCSV,normalizeRows} from './import-core.js';
const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}),brl=c=>money.format(c/100);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dialog=document.createElement('dialog');dialog.id='importDialog';dialog.className='import-dialog';document.body.append(dialog);
let parsed,fileName,prepared,revision,busy=false;
const byId=id=>document.getElementById(id);
function message(text,error=false){const node=byId('importMessage');if(node){node.textContent=text;node.className=error?'error':'notice';}}
function resetPreview(){prepared=null;byId('importConfirm').disabled=true;byId('importPreview').innerHTML='';}
function open(){
 if(window.obzPlanningDirty?.()){window.alert('Salve as alterações do planejamento antes de importar um relatório.');return;}
 dialog.innerHTML=`<form method="dialog" class="import-top"><div><h2>Importar relatório</h2><p>Atualize a base compartilhada. As alterações ficam disponíveis para todos pelo mesmo link.</p></div><button aria-label="Fechar importação" class="secondary">Fechar ✕</button></form>
 <div class="notice">Acesso aberto pelo link: qualquer pessoa que o receber pode importar relatórios.</div>
 <form id="importForm"><div class="import-grid"><label>Relatório CSV<input id="importFile" type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" required><small>Use o CSV original do Promax ou salve a planilha como CSV UTF-8. Até 15 MB.</small></label>
 <label>Regime<select id="importRegime" required><option value="Caixa">Caixa</option><option value="Competência">Competência</option></select></label>
 <label>Ano do relatório<input id="importYear" type="number" min="2000" max="2100" value="${new Date().getFullYear()}" required></label>
 <label>Período que será substituído<select id="importMonth" required><option value="">Selecione o período</option>${['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'].map((m,i)=>`<option value="${i+1}">${m} — substituir somente este mês</option>`).join('')}<option value="year">Ano completo — substituir toda a base anual</option></select></label></div>
 <div id="importMapping"></div><div id="importMessage" role="status" aria-live="polite"></div><div id="importPreview"></div>
 <div class="import-actions"><button class="secondary" id="importCheck" type="submit" disabled>Conferir relatório</button><button class="primary" id="importConfirm" type="button" disabled>Confirmar e atualizar para todos</button></div></form>`;
 parsed=null;prepared=null;fileName='';busy=false;dialog.showModal();
 byId('importRegime').value=byId('regime').value;byId('importYear').value=byId('year').value||new Date().getFullYear();
 byId('importFile').onchange=async e=>{try{
  resetPreview();byId('importCheck').disabled=true;parsed=null;byId('importMapping').innerHTML='';const f=e.target.files[0];if(!f)return;
  if(f.size>15*1024*1024)throw Error('O CSV deve ter até 15 MB.');if(!/\.(csv|tsv)$/i.test(f.name))throw Error('Selecione um arquivo CSV ou TSV.');
  message('Lendo arquivo…');const bytes=await f.arrayBuffer();let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{text=new TextDecoder('windows-1252').decode(bytes);}
  parsed=parseCSV(text);if(parsed.records.length>100000)throw Error('Limite de 100.000 lançamentos por importação.');fileName=f.name;
  byId('importMapping').innerHTML=`<details open><summary>Conferir colunas do relatório</summary><p>Confira as correspondências. Campos com * são obrigatórios.</p><div class="import-grid mapping">${fields.map(([k,label,required])=>`<label>${esc(label)}${required?' *':''}<select data-map="${k}"><option value="-1">Não informado</option>${parsed.headers.map((h,i)=>`<option value="${i}" ${parsed.mapping[k]===i?'selected':''}>${esc(h)}</option>`).join('')}</select></label>`).join('')}</div></details>`;
  byId('importMapping').onchange=resetPreview;byId('importCheck').disabled=false;message(`${parsed.records.length.toLocaleString('pt-BR')} linhas encontradas. Selecione o período e confira as colunas.`);
 }catch(e){parsed=null;message(e.message,true);}};
 for(const id of ['importRegime','importYear','importMonth'])byId(id).onchange=resetPreview;
 byId('importForm').onsubmit=async e=>{e.preventDefault();if(busy)return;try{
  resetPreview();if(!parsed)throw Error('Selecione o CSV primeiro.');const scope=byId('importMonth').value;if(!scope)throw Error('Selecione o período que será substituído.');
  const year=Number(byId('importYear').value);if(!Number.isInteger(year)||year<2000||year>2100)throw Error('Ano inválido.');
  const month=scope==='year'?null:Number(scope),mapping=Object.fromEntries([...dialog.querySelectorAll('[data-map]')].map(s=>[s.dataset.map,Number(s.value)]));
  const rows=normalizeRows(parsed,mapping,year,month),total=rows.reduce((s,r)=>s+r.actual,0);if(!rows.length)throw Error('O arquivo está vazio.');
  const res=await fetch('/api/revision',{cache:'no-store'}),state=await res.json();if(!res.ok)throw Error(state.error||'Não foi possível consultar a base atual.');revision=state.revision;
  prepared={name:fileName,regime:byId('importRegime').value,year,month,rows,total,revision};const pending=rows.filter(r=>Number(r.date.slice(0,4))!==year).length;
  byId('importPreview').innerHTML=`<section class="panel"><h3>Conferência antes de salvar</h3><p><b>${rows.length.toLocaleString('pt-BR')} lançamentos · Realizado: ${brl(total)}</b></p><p>${esc(prepared.regime)} · ${month===null?'Ano completo de '+year:String(month).padStart(2,'0')+'/'+year}. ${month===null?'Toda a base desse ano e regime será substituída.':'Os demais meses e regimes serão preservados.'}</p>${pending?`<p class="notice">${pending} linhas têm data fora do ano e ficarão em Pendências, fora dos indicadores.</p>`:''}<div class="scroll"><table><thead><tr><th>Data</th><th>Departamento</th><th>Conta</th><th>Realizado</th></tr></thead><tbody>${rows.slice(0,5).map(r=>`<tr><td>${esc(r.date.split('-').reverse().join('/'))}</td><td>${esc(r.department)}</td><td>${esc(r.account)} · ${esc(r.vbz)}</td><td>${brl(r.actual)}</td></tr>`).join('')}</tbody></table></div><p>Prévia das primeiras 5 linhas. Confira o total com o relatório original antes de confirmar.</p><label class="import-ack"><input id="importAck" type="checkbox"> Conferi o regime, o período e o total. Autorizo substituir esse período para todos.</label></section>`;
  byId('importAck').onchange=e=>byId('importConfirm').disabled=!e.target.checked;message('Relatório validado. Nenhuma alteração foi salva ainda.');
 }catch(e){message(e.message,true);}};
 byId('importConfirm').onclick=async()=>{if(!prepared||busy||!byId('importAck').checked)return;busy=true;byId('importConfirm').disabled=true;byId('importCheck').disabled=true;dialog.querySelector('[aria-label="Fechar importação"]').disabled=true;dialog.querySelectorAll('input,select').forEach(n=>n.disabled=true);message('Salvando relatório compartilhado… Mantenha esta janela aberta.');
 try{const res=await fetch('/api/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(prepared)}),result=await res.json();if(!res.ok)throw Error(result.error||'Não foi possível importar.');
  message('Relatório salvo. Atualizando o painel…');await window.obzRefresh();dialog.innerHTML=`<h2>Relatório importado</h2><p>${result.rows.toLocaleString('pt-BR')} lançamentos · ${brl(result.total)}</p><p>A atualização já está salva para todos que abrirem o link.</p><button class="primary" id="importDone">Ver painel atualizado</button>`;byId('importDone').onclick=()=>dialog.close();
 }catch(e){message(e.message,true);prepared=null;byId('importCheck').disabled=false;dialog.querySelector('[aria-label="Fechar importação"]').disabled=false;dialog.querySelectorAll('input,select').forEach(n=>n.disabled=false);}finally{busy=false;}};
}
dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
byId('uploadButton').onclick=open;
// As abas abertas recebem as atualizações compartilhadas sem recarregar uma importação em andamento.
let checking=false;
async function checkUpdate(){if(checking||document.hidden||dialog.open||window.obzPlanningDirty?.())return;checking=true;try{const r=await fetch('/api/revision',{cache:'no-store'});if(!r.ok)return;const state=await r.json();if(revision!==undefined&&revision!==state.revision)await window.obzRefresh();revision=state.revision;}catch{}finally{checking=false;}}
setInterval(checkUpdate,60000);window.addEventListener('focus',checkUpdate);checkUpdate();
