const params = new URLSearchParams(location.hash.slice(1));
const token = params.get('access_token');
const type = params.get('type');
const failedLink = params.has('error');
history.replaceState(null,'',location.pathname);
const form = document.getElementById('login');
const feedback = document.getElementById('feedback');
const submit = document.getElementById('submit');
const copy = {
 login:['Entrar no OBZ','Entrar'],
 signup:['Criar conta no OBZ','Criar conta'],
 recover:['Recuperar senha','Enviar link'],
 reset:['Definir nova senha','Salvar senha']
};
let mode;
function show(next) {
 mode = next;
 document.getElementById('title').textContent = copy[next][0];
 submit.textContent = copy[next][1];
 document.getElementById('emailLabel').hidden = next==='reset';
 form.elements.email.required = next!=='reset';
 document.getElementById('passwordLabel').hidden = next==='recover';
 form.elements.password.required = next!=='recover';
 form.elements.password.minLength = next==='signup'||next==='reset'?8:0;
 form.elements.password.maxLength = next==='signup'||next==='reset'?72:256;
 form.elements.password.autocomplete = next==='signup'||next==='reset'?'new-password':'current-password';
 document.querySelectorAll('[data-mode]').forEach(button=>button.hidden=next==='reset'||button.dataset.mode===next);
 feedback.textContent = '';
}
show(token&&type==='recovery'?'reset':'login');
if (type==='signup'&&token) feedback.textContent='E-mail confirmado. Entre com sua senha.';
if (failedLink) feedback.textContent='O link está inválido ou expirado. Solicite um novo link.';
document.getElementById('options').onclick = event=>{
 if (event.target.dataset.mode) show(event.target.dataset.mode);
};
form.onsubmit = async event=>{
 event.preventDefault();
 submit.disabled = true;
 feedback.textContent = '';
 const current = mode;
 try {
  const {email,password} = Object.fromEntries(new FormData(form));
  const payload = current==='reset'?{password,token}:current==='recover'?{email}:{email,password};
  const response = await fetch('/auth/'+current,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  if (current==='login') {location.replace('/');return;}
  form.elements.password.value='';
  show('login');
  feedback.textContent = {
   signup:'Confira seu e-mail para confirmar o cadastro e depois entre no OBZ.',
   recover:'Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha.',
   reset:'Senha atualizada. Entre com a nova senha.'
  }[current];
 } catch(error) {
  feedback.textContent = error.message;
 } finally {submit.disabled = false;}
};
