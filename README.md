# Orçamentista JC — Agente de IA no WhatsApp

Sistema enxuto (custo inicial **R$ 0** em free tiers) para atendimento e cálculo automático de orçamentos de ferragens via **WhatsApp Cloud API oficial**, com **Gemini 2.5 Flash** apenas para interpretar texto, áudio e foto de caderno/planilha e **motor determinístico** (`prototipo/motor.js`) para calcular preços exatos usando o **Supabase**.

## Estrutura do projeto

- `supabase/001_schema_inicial.sql` — Schema multi-tenant (5 tabelas com **RLS** habilitado) + carga inicial da **Ferro e Aço JC**.
- `lib/supabase.js` — Cliente REST leve para o Supabase (`service_role` apenas no servidor).
- `lib/whatsapp.js` — Cliente oficial da WhatsApp Cloud API (`v21.0`) com leitura de mídia e validação HMAC.
- `lib/gemini.js` — Parser estruturado com **Gemini 2.5 Flash** (nunca calcula preços).
- `lib/motor-server.js` — Orquestrador que une Gemini + fallback regex + cálculo determinístico.
- `api/webhook.js` — Webhook `GET`/`POST` para a Meta.
- `api/painel.js` — API `GET`/`PATCH` para o painel web sincronizar com o Supabase.
- `api/aprovar.js` — Aprova e envia orçamentos segurados no **Modo Copiloto**.
- `api/responder.js` — Permite à atendente responder manualmente, assumir conversa ou devolver à IA.
- `prototipo/` — Painel web oficial (`index.html`), catálogo, motor e bot (funciona tanto local via `file:///` quanto sincronizado na Vercel).

---

## Como colocar no ar em 4 passos

### 1. Banco de dados no Supabase
1. Abra o seu projeto **Orcamentista** no Supabase → menu **SQL Editor**.
2. Cole todo o conteúdo de `supabase/001_schema_inicial.sql` e clique em **Run**.
3. Confirme em **Table Editor** que apareceram as 5 tabelas (`lojas`, `produtos`, `sessoes_whatsapp`, `orcamentos`, `mensagens`) já populadas com a **Ferro e Aço JC**.

### 2. GitHub + Vercel
1. Suba esta pasta (`OrcamentistaJC`) para um repositório **privado** no GitHub (o `.gitignore` já protege `.env` e `.env.local`).
2. Na **Vercel**, clique em **Add New → Project** e importe o repositório.
3. O `vercel.json` já aponta o frontend para `prototipo/` e mantém `/api/*` como funções Serverless Node.js.

### 3. Variáveis de ambiente na Vercel
Em **Settings → Environment Variables** na Vercel, cadastre as chaves listadas em `.env.example`:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` *(em Project Settings → API no Supabase — nunca use no frontend)*
- `GEMINI_API_KEY` *(gerada no Google AI Studio)*
- `WHATSAPP_TOKEN` *(da tela Configuração da API na Meta)*
- `WHATSAPP_PHONE_NUMBER_ID` *(o ID numérico abaixo do número de teste)*
- `WHATSAPP_VERIFY_TOKEN` *(uma senha simples inventada por você, ex.: `orcamentista_jc_verify_2026`)*
- `LOJA_SLUG` = `ferro-aco-jc`
- `PAINEL_PIN` *(opcional: se definir, o painel pede esse PIN antes de abrir dados reais)*
- `WHATSAPP_APP_SECRET` *(opcional no teste inicial; recomendado em produção)*

Depois de salvar, clique em **Redeploy** na Vercel.

### 4. Ligar o Webhook na Meta for Developers
1. No painel do app na Meta, vá em **WhatsApp → Configuração**.
2. Em **Webhook**, clique em **Editar** e preencha:
   - **URL de retorno de chamada:** `https://SEU-APP.vercel.app/api/webhook`
   - **Token de verificação:** o mesmo valor de `WHATSAPP_VERIFY_TOKEN` cadastrado na Vercel
3. Clique em **Verificar e salvar**.
4. Em **Campos do webhook**, clique em **Gerenciar** e **Assinar** o campo **`messages`**.
5. Mande uma mensagem no WhatsApp para o número de teste (ex.: `14 colunas 9x14 de 3,20 m`) e acompanhe chegar no seu celular **e** no painel web!

---

## Segurança e FinOps
- **Zero chaves no repositório:** todas as credenciais vivem apenas nas *Environment Variables* da Vercel.
- **RLS ligado em todas as tabelas:** o frontend nunca fala diretamente com o Postgres usando `service_role`.
- **Custo R$ 0 no piloto:** conversas iniciadas pelo cliente no WhatsApp oficial são gratuitas na janela de 24h; Supabase e Vercel operam no free tier.
