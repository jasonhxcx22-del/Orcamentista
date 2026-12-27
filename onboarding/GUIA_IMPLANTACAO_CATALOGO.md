# Guia de Implantação de Catálogo — FerroFlow (70% / 90% / 100%)

Use este guia durante a venda e o setup de cada nova loja no **FerroFlow**. Ele mostra exatamente **o que pedir ao cliente**, **por que cada coluna importa** e **como o Score de Qualidade do Catálogo** aparece no painel.

> **Resumo comercial para o cliente:**
> Você **não precisa** preencher tudo na mão. Basta nos enviar a tabela básica que já sai do seu ERP/Excel (**Nível 70%**). Durante o setup do FerroFlow, nossa equipe enriquece automaticamente os campos consultivos com IA e você só valida em 10 minutos para estrear no **Nível 90%–100%**.

---

## 1. Régua de Maturidade do Catálogo

| Score | Nível | O que o atendimento faz no WhatsApp | Recomendação |
|---|---|---|---|
| **< 70%** | Abaixo do ideal | Falta preço, medida ou controle de estoque — risco de erro ou transferência excessiva para o balcão | **Não recomendamos** ligar em produção antes de completar o Bloco A |
| **70%** | **Essencial** | Cota com preço real exato, aplica desconto à vista/PIX e bloqueia itens sem estoque | Mínimo seguro para entrar no ar |
| **90%** | **Consultivo** | Age como vendedor experiente: lista todas as opções da família, traduz gírias de obra (`arrebite`, `bico de papagaio`), explica `#18` vs `#20` e orienta o cliente indeciso | Padrão recomendado para clientes ativos |
| **100%** | **Especialista** | Faz tudo do 90% + substituição automática em falta de estoque (`alternativa_sku`), upsell real por item (`complementares_skus`) e trava erros de balcão (`regras_venda`) | Nível máximo de conversão e zero retrabalho |

---

## 2. Dicionário de Colunas (Planilha `modelo_catalogo_ferroflow.csv`)

### Bloco A — Base Obrigatória (**70%**)

| Coluna | Exemplo | Para que serve | O que acontece se FALTAR |
|---|---|---|---|
| `sku` (`id`) | `FF-009` | Código único do item (liga painel, ERP e carrinho) | Risco de duplicar produto ou atualizar o preço errado |
| `categoria` | `Metalon e Tubos` | Agrupamento macro no painel e no ranking | Dificulta busca, filtro e relatórios gerenciais |
| `nome` | `Metalon Retangular 40x20 #18` | Nome comercial limpo exibido no orçamento | Orçamento sai confuso para o cliente e o balcão |
| `especificacao` | `Chapa #18 (1,2mm) · Barra 6m` | Espessura, bitola, medida e comprimento reais | IA não consegue diferenciar variações nem explicar espessura |
| `unidade` | `barra`, `chapa`, `kg`, `un`, `pacote`, `rolo`, `par`, `painel`, `conjunto`, `servico`, `m` | Unidade exata de venda | Cliente confunde unidade avulsa com barra/pacote/rolo |
| `preco` | `76.00` | Preço unitário real (fonte única da verdade) | Sem preço, o orçamento vira handoff humano e mata a automação |
| `ativo` | `true` / `false` | Indica se o item está em estoque hoje | Bot vende item em falta e gera atrito no balcão |

### Bloco B — Inteligência de Balcão (**+20% → 90%**)

| Coluna | Exemplo | Para que serve | O que acontece se FALTAR |
|---|---|---|---|
| `familia` | `Metalon`, `Cadeado Latão`, `Fechadura Bico de Papagaio` | Agrupa irmãos comparáveis (ex.: `#18` vs `#20` ou `25/35/40/50mm`) | Ao responder *"tem cadeado?"* ou *"qual valor da chapa 20?"*, o bot pode omitir opções |
| `marca` | `Stam`, `Pado`, `Papaiz`, `Gerdau` | Responde perguntas por marca específica | Bot não sabe confirmar marcas disponíveis na loja |
| `sinonimos` | `arrebite, rebite pop, tubo retangular` | Traduz apelidos de obra e erros de digitação | Cliente usa gíria do setor e o atendimento fica mais lento |
| `aplicacao_dica` | `Chapa #18 é mais grossa e firme — ideal para portão e estrutura` | Alimenta o tom consultivo e orienta escolha | Resposta fica seca (só nome e preço), perdendo poder de venda |

### Bloco C — Conversão Máxima e Zero Erro (**+10% → 100%**)

| Coluna | Exemplo | Para que serve | O que acontece se FALTAR |
|---|---|---|---|
| `alternativa_sku` | `FF-016` | Define exatamente qual substituto oferecer quando `ativo = false` | Pode sugerir item menos adequado ou perder a venda na falta |
| `politica_falta` | `sugerir_alternativa` \| `handoff_balcao` \| `informar_indisponivel` | Regra exata do dono quando o item zerar no estoque | Comportamento inconsistente em rupturas de estoque |
| `complementares_skus` | `FF-018,FF-019` | Upsell real amarrado a produtos que a loja realmente vende | Sugestão genérica ou repetitiva no rodapé do orçamento |
| `regras_venda` | `Vendido SOMENTE em pacote fechado com 100 unidades` | Evita erro de separação (avulso vs pacote, lado de abertura, embutir/sobrepor) | Retrabalho no balcão e orçamentos errados |

---

## 3. Como Conduzir o Setup com um Novo Cliente (Passo a Passo)

1. **Coleta (Dia 1):** envie o arquivo `modelo_catalogo_ferroflow.csv` (abre direto em colunas no Excel BR) ou peça a exportação do ERP contendo ao menos o **Bloco A (70%)**.
2. **Enriquecimento Assistido (Dia 1–2):** usando a base da loja, preencha os **Blocos B e C** (familias, sinônimos, dicas práticas, substitutos e complementares reais).
3. **Validação Rápida (10 min):** revise com o dono da loja principalmente `preco`, `ativo`, `politica_falta` e `regras_venda`.
4. **Conferência no Painel:** abra **Catálogo → Qualidade do Catálogo** no painel FerroFlow e confirme o score **≥ 90%** antes de virar a chave para o WhatsApp real.
5. **Testes Reais (Checklist):**
   - Pergunta aberta por família (*"vocês têm metalon?"*, *"quais cadeados têm?"*)
   - Comparação técnica (*"qual a diferença da chapa 18 para a 20?"*)
   - Falta de estoque com alternativa (*"quero cadeado 30mm"*) e handoff (*"dobradiça de pressão"*)
   - Resposta curta de quantidade (*"preciso 1"*, *"um"*)
   - Pedido multi-item + fechamento fora do horário comercial (confirmação 24/7)
