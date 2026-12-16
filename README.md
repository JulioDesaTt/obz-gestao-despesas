# OBZ · Gestão de despesas

Aplicação de orçamento, lançamentos, metas e solicitações, com controle de escopo por pacote, departamento e VBZ.

## Desenvolvimento

Use Node.js 22 ou mais recente. Rode `npm run build` e `npm test`.
O comando `npm run dev` inicia a prévia local na porta 4173 com armazenamento em disco.

Para testar o login, configure as variáveis de `.env.example` no ambiente do processo. Use um projeto Supabase de desenvolvimento, ative a confirmação de e-mail e cadastre a URL de retorno `/login.html` no Supabase. Use HTTPS no ambiente em que for testar as sessões. O Worker usa a ligação R2 `BUCKET` em produção.

Mantenha `TRUST_SITE_IDENTITY=0` fora de um ambiente Sites que autentique e injete os cabeçalhos de identidade. `OBZ_ADMIN_EMAIL` deve ser o e-mail confirmado do administrador. Um projeto criado em Sites precisa da sua própria identidade de hospedagem.

A base inicial contém apenas um modelo de metas vazio. Cadastre dados de teste ou importe seus relatórios em um ambiente autorizado.
