export const fields=[['date','Data',true],['department','Departamento / NBZ',true],['package','Pacote',true],['account','Conta gerencial',true],['vbz','Descrição da conta (VBZ)',true],['actual','Realizado',true],['committed','Comprometido'],['document','Documento / NF'],['supplier_code','Código fornecedor'],['supplier','Fornecedor'],['history','Histórico'],['nbz','NBZ'],['user','Usuário']];
export const norm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const aliases={date:['data','dt','datalancamento','datapagamento','dtpagamento','dataemissao'],department:['departamento','setor','centrodecusto','nbz','descricaonbz'],package:['pacote','descricaopacote'],account:['conta','contagerencial','codconta','codigoconta','contacontabil','codigovbz','codvbz'],vbz:['vbz','descricaoconta','descricaovbz','despesa','nomedaconta'],actual:['realizado','valorrealizado','valorpago','actual'],committed:['comprometido','valorcomprometido'],document:['documento','numerodocumento','nf','notafiscal','titulo'],supplier_code:['codfornecedor','codigofornecedor','codigodofornecedor'],supplier:['fornecedor','nomefornecedor','razaosocial'],history:['historico','observacao','descricao'],nbz:['nbz','codigonbz'],user:['usuario','user']};
export function parseCSV(text){
 text=text.replace(/^\uFEFF/,'');const first=text.split(/\r?\n/).find(l=>l.trim())||'';const delimiter=[';','\t',','].sort((a,b)=>first.split(b).length-first.split(a).length)[0];
 const rows=[];let row=[],cell='',quoted=false;
 for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else if(quoted||cell==='')quoted=!quoted;else throw Error('Aspas inválidas no CSV. Exporte novamente o relatório.');}else if(c===delimiter&&!quoted){row.push(cell);cell='';}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(x=>x.trim()))rows.push(row);row=[];cell='';}else cell+=c;}
 if(quoted)throw Error('O CSV termina com aspas abertas.');row.push(cell);if(row.some(x=>x.trim()))rows.push(row);
 if(rows.length<2)throw Error('Não foram encontrados cabeçalho e lançamentos no CSV.');
 let headerIndex=0,best=0;for(let i=0;i<Math.min(20,rows.length);i++){const values=rows[i].map(norm);const score=Object.values(aliases).filter(a=>a.some(v=>values.includes(v))).length;if(score>best){best=score;headerIndex=i;}}
 const headers=rows[headerIndex].map((x,i)=>x.trim()||'Coluna '+(i+1));const normalized=headers.map(norm);const mapping={};
 for(const [key]of fields){mapping[key]=-1;for(const alias of aliases[key]){const n=normalized.indexOf(alias);if(n>=0){mapping[key]=n;break;}}}
 return {headers,mapping,records:rows.slice(headerIndex+1).map((cells,i)=>({cells,line:headerIndex+i+2}))};
}
export function cents(value){
 let s=String(value??'').trim().replace(/R\$|\s/g,'');if(!s||s==='-')return 0;let negative=false;if(/^\(.*\)$/.test(s)){negative=true;s=s.slice(1,-1);}
 if(s.includes(',')){if(!/^[+-]?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?$/.test(s))throw Error('Valor inválido: '+value);s=s.replace(/\./g,'').replace(',','.');}
 else if(/^[+-]?\d{1,3}(?:\.\d{3})+$/.test(s))s=s.replace(/\./g,'');
 if(!/^[+-]?\d+(?:\.\d{1,2})?$/.test(s))throw Error('Valor inválido: '+value);
 const [whole,dec='']=s.replace(/^[+-]/,'').split('.');const n=(Number(whole)*100+Number(dec.padEnd(2,'0')))*(s.startsWith('-')?-1:1)*(negative?-1:1);
 if(!Number.isSafeInteger(n)||Math.abs(n)>1e13)throw Error('Valor acima do limite.');return n;
}
export function dateISO(value){let s=String(value).trim(),m=s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+.*)?$/);if(m)s=m[3]+'-'+m[2]+'-'+m[1];else s=s.replace(/[ T]00:00(?::00)?$/,'');if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||Number.isNaN(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s)throw Error('Data inválida: '+value);return s;}
export function normalizeRows(parsed,mapping,year,month){
 for(const [key,label,required]of fields)if(required&&(mapping[key]===undefined||mapping[key]<0))throw Error('Selecione a coluna: '+label+'.');
 const departments={administracao:'Administracao',administrativo:'Administracao',armazem:'Armazem',entregas:'Entregas',puxada:'Puxada',vendas:'Vendas'};
 return parsed.records.map(({cells,line})=>{try{
  const r={line};for(const [k]of fields)r[k]=mapping[k]>=0?String(cells[mapping[k]]??'').trim():'';
  r.date=dateISO(r.date);r.actual=cents(r.actual);r.committed=cents(r.committed);r.department=departments[norm(r.department)]||r.department;
  if(!r.department||!r.package||!r.account||!r.vbz)throw Error('departamento, pacote, conta ou descrição em branco');
  if(month!==null&&(Number(r.date.slice(0,4))!==year||Number(r.date.slice(5,7))!==month))throw Error('data fora do mês selecionado; use o período correto ou ano completo');
  return r;
 }catch(e){throw Error('Linha '+line+': '+e.message);}});
}
