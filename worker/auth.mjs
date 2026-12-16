import { json, readJSON } from './service.mjs';

function authCookie(request, name) {
 return request.headers.get('cookie')?.split(';').map(value=>value.trim()).find(value=>value.startsWith(name+'='))?.slice(name.length+1);
}

async function supabaseAuth(env,path, method='GET', body, token) {
 const response = await fetch(env.SUPABASE_URL+'/auth/v1/'+path,{
  method,
  headers:{apikey:env.SUPABASE_KEY,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
  body:body===undefined?undefined:JSON.stringify(body)
 });
 return {ok:response.ok,status:response.status,data:await response.json().catch(()=>({}))};
}

async function verifiedSupabaseUser(token,env) {
 if (!env.SUPABASE_URL || !env.SUPABASE_KEY || !token || !/^[\w.-]{1,3500}$/.test(token)) return null;
 const [settings,{ok,data}] = await Promise.all([supabaseAuth(env,'settings'),supabaseAuth(env,'user','GET',undefined,token)]);
 if (!settings.ok || settings.data.mailer_autoconfirm!==false) return null;
 if (!ok || !data.email_confirmed_at || typeof data.email!=='string' || !/^[\da-f-]{36}$/i.test(data.id)) return null;
 return {id:'sb-'+data.id,email:data.email.trim().toLowerCase(),supabaseId:data.id};
}

function authResponse(value,status=200,session) {
 const response = json(value,status);
 if (session !== undefined) {
  const cookie = (name,value,maxAge)=>response.headers.append('Set-Cookie',name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+maxAge);
  cookie('obz_access',session?.access_token||'',session?Math.min(3600,session.expires_in||3600):0);
  cookie('obz_refresh',session?.refresh_token||'',session?2592000:0);
 }
 return response;
}

async function authEndpoint(request,url,env) {
 if(!env.SUPABASE_URL||!env.SUPABASE_KEY||!env.AUTH_ORIGIN)return json({error:"Configure a autenticação do OBZ."},503);
 if (request.method!=='POST' || request.headers.get('origin')!==url.origin) return json({error:'Origem ou método inválido.'},403);
 if (url.pathname==='/auth/logout') {
  const token = authCookie(request,'obz_access');
  if (token) await supabaseAuth(env,'logout','POST',undefined,token).catch(()=>{});
  return authResponse({},200,null);
 }
 const {email,password,token} = await readJSON(request) || {};
 const validEmail = typeof email==='string' && email.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
 const validPassword = typeof password==='string' && password.length>=8 && password.length<=72;
 const callback = env.AUTH_ORIGIN+'/login.html';
 let result;
 switch (url.pathname) {
  case '/auth/signup':
  case '/auth/recover': {
   if (!validEmail || (url.pathname==='/auth/signup' && !validPassword)) return json({error:'Confira o e-mail e use uma senha de 8 a 72 caracteres.'},400);
   const settings = await supabaseAuth(env,'settings');
   if (!settings.ok || settings.data.mailer_autoconfirm!==false) return json({error:'A confirmação de e-mail precisa estar ativa no Supabase.'},503);
   const signup = url.pathname==='/auth/signup';
   result = await supabaseAuth(env,(signup?'signup':'recover')+'?redirect_to='+encodeURIComponent(callback),'POST',signup?{email,password}:{email});
   return json(result.ok?{}:{error:result.status===429?'Limite de envios atingido. Tente mais tarde.':'Não foi possível enviar o e-mail.'},result.ok?200:result.status);
  }
  case '/auth/reset':
   if (!validPassword || !await verifiedSupabaseUser(token,env)) return json({error:'Link inválido ou expirado, ou senha fora do limite de 8 a 72 caracteres.'},400);
   result = await supabaseAuth(env,'user','PUT',{password},token);
   return json(result.ok?{}:{error:'Não foi possível atualizar a senha. Use uma senha diferente.'},result.ok?200:result.status);
  case '/auth/login':
   if (!validEmail || typeof password!=='string' || password.length>256) return json({error:'Confira o e-mail e a senha.'},400);
   result = await supabaseAuth(env,'token?grant_type=password','POST',{email,password});
   break;
  case '/auth/refresh': {
   const refresh = authCookie(request,'obz_refresh');
   if (!refresh) return json({error:'Entre com seu e-mail e senha.'},401);
   result = await supabaseAuth(env,'token?grant_type=refresh_token','POST',{refresh_token:refresh});
   break;
  }
  default: return json({error:'Operação indisponível.'},404);
 }
 if (!result.ok || !await verifiedSupabaseUser(result.data.access_token,env)) {
  return json({error:result.data.error_code==='email_not_confirmed'?'Confirme seu e-mail antes de entrar.':'Confira as credenciais ou entre novamente.'},401);
 }
 return authResponse({},200,result.data);
}

function resolveIdentity(state, actor) {
 if (!actor?.supabaseId) return actor;
 const entries = Object.entries(state.users);
 const linked = entries.find(([,user])=>user.supabaseId===actor.supabaseId);
 if (linked) return {...actor,id:linked[0]};
 const legacy = entries.filter(([,user])=>!user.supabaseId && user.email.toLowerCase()===actor.email);
 if (legacy.length===1) return {...actor,id:legacy[0][0]};
 return actor;
}
export {authCookie,verifiedSupabaseUser,authEndpoint,resolveIdentity};
