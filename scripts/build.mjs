import fs from 'node:fs';
import {gzipSync} from 'node:zlib';
const data=JSON.parse(fs.readFileSync('worker/seed.json','utf8'));
const groups={};for(const row of data.entries){const k=row.regime+':'+row.report_year;(groups[k]??=[]).push(row);}
const parts={},compressed={};for(const [k,rows]of Object.entries(groups)){parts[k]={seed:k,count:rows.length};compressed[k]=gzipSync(JSON.stringify(rows),{level:9}).toString('base64');}
const seed={revision:0,updatedAt:'2026-10-28T12:51:35.164724+00:00',imports:data.imports,planning:data.planning,parts};
const assets={};for(const name of fs.readdirSync('public')){const type=name.endsWith('.html')?'text/html; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8';assets['/'+name]={body:fs.readFileSync('public/'+name,'utf8'),type};}
const service=fs.readFileSync('worker/service.mjs','utf8').replace(/^import .*;$/gm,'').replace(/export /g,'');
const workflow=fs.readFileSync('worker/workflow.mjs','utf8').replace(/^import .*;$/gm,'').replace(/^export \{.*\};$/gm,'').replace(/export /g,'');
const auth=fs.readFileSync('worker/auth.mjs','utf8').replace(/^import .*;$/gm,'').replace(/^export .*;$/gm,'');
const code=auth+'\n'+workflow+'\n'+service+'\nconst seed='+JSON.stringify(seed)+';\nconst compressed='+JSON.stringify(compressed)+';\nconst assets='+JSON.stringify(assets)+';\nfunction seedStream(key){const bytes=Uint8Array.from(atob(compressed[key]),c=>c.charCodeAt(0));return new Response(bytes).body.pipeThrough(new DecompressionStream("gzip"));}\nexport default makeService(seed,seedStream,assets);\n';
fs.rmSync('dist',{recursive:true,force:true});fs.mkdirSync('dist/server',{recursive:true});fs.mkdirSync('dist/.openai',{recursive:true});fs.writeFileSync('dist/server/index.js',code);fs.copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');fs.writeFileSync('worker/seed-meta.json',JSON.stringify(seed));console.log('Worker built:',code.length,'bytes; original entries:',data.entries.length);
