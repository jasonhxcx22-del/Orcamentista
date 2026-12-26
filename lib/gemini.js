'use strict';
/*
 * FerroFlow — Agente consultivo multimodal usando Gemini (REST nativo).
 *
 * REGRA DE OURO:
 * Os preços unitários do catálogo cadastrado são REAIS (nunca "ilustrativos").
 * O Gemini pode citar o preço unitário real de um produto ao tirar dúvidas
 * ou fazer comparações, mas NUNCA calcula subtotal, desconto ou total final
 * de cabeça — todo cálculo de orçamento é 100% determinístico em motor.js.
 */

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

function formatarBRL(valor) {
  const num = Number(valor);
  if (!Number.isFinite(num)) return 'sem preço';
  return num.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function obterAgoraBR(agora = new Date()) {
  const br = new Date(agora.getTime() - 3 * 60 * 60 * 1000);
  const hora = br.getUTCHours();
  const min = String(br.getUTCMinutes()).padStart(2, '0');
  const horaBR = `${String(hora).padStart(2, '0')}:${min}`;
  let saudacaoPeriodo = 'Boa noite';
  if (hora >= 5 && hora < 12) saudacaoPeriodo = 'Bom dia';
  else if (hora >= 12 && hora < 18) saudacaoPeriodo = 'Boa tarde';
  return { horaBR, saudacaoPeriodo };
}

function descreverProdutoCatalogo(p) {
  const status = p.ativo === false ? 'SEM_ESTOQUE' : 'EM_ESTOQUE';
  const obs = p.obs ? ` | obs: "${p.obs}"` : '';

  if (p.cat === 'coluna' || p.cat === 'baldrame') {
    const tipo = p.cat === 'coluna' ? 'Coluna Armada' : 'Baldrame';
    return `- cat: "${p.cat}" | id: "${p.id}" | ${tipo} ${p.secao} (bitola ${p.bitola}mm, estribo c/${p.esp}cm) | preco: ${formatarBRL(p.precoMetro)}/m | status: ${status}${obs}`;
  }
  if (p.cat === 'sapata') {
    return `- cat: "sapata" | id: "${p.id}" | Sapata ${p.secao} | unidade: ${p.unidade || 'un'} | preco: ${formatarBRL(p.preco)} | status: ${status}${obs}`;
  }
  if (p.cat === 'barra') {
    return `- cat: "barra" | id: "${p.id}" | ${p.nome || `Vergalhão ${p.bitola}mm`} | bitola: ${p.bitola} | unidade: ${p.unidade || 'barra'} | preco: ${formatarBRL(p.preco)} | status: ${status}${obs}`;
  }
  if (p.cat === 'arame') {
    return `- cat: "arame" | id: "${p.id}" | ${p.nome || 'Arame recozido'} | unidade: ${p.unidade || 'kg'} | preco: ${formatarBRL(p.preco)} | status: ${status}${obs}`;
  }
  return `- cat: "diverso" | id: "${p.id}" | nome: "${p.nome || p.id}" | unidade: ${p.unidade || 'un'} | preco: ${formatarBRL(p.preco)} | status: ${status}${obs}`;
}

function resumirCatalogoCompleto(catalogo) {
  const lista = catalogo || [];
  const idsAtivos = new Set(lista.filter((p) => p.ativo !== false).map((p) => p.id));

  const filtrados = lista.filter((p) => {
    const id = String(p.id || '');
    const ehFF = id.startsWith('ff-');
    const obs = String(p.obs || '');
    const mencionaEstoqueOuHandoff = /estoque|falta|handoff/i.test(obs);

    // Omite itens legados desativados (ex.: div-* limpos) para não poluir o prompt como "SEM_ESTOQUE".
    if (p.ativo === false && !ehFF && !mencionaEstoqueOuHandoff) {
      return false;
    }

    // Evita duplicar arame recozido quando ff-005 estiver ativo.
    if (p.cat === 'arame' && idsAtivos.has('ff-005')) {
      return false;
    }

    // Evita duplicar vergalhão 10mm/8mm quando ff-003/ff-004 estiverem ativos.
    if (id === 'bar-10' && idsAtivos.has('ff-003')) return false;
    if (id === 'bar-8' && idsAtivos.has('ff-004')) return false;

    return true;
  });

  return filtrados.map(descreverProdutoCatalogo).join('\n');
}

function formatarHistorico(historicoMensagens) {
  const lista = Array.isArray(historicoMensagens) ? historicoMensagens.slice(-12) : [];
  if (!lista.length) return '(Primeira mensagem desta conversa — ainda não houve trocas anteriores.)';
  return lista
    .map((m) => {
      const papel = m.autor === 'cliente' ? 'Cliente' : 'Atendente';
      const txt = String(m.texto || '').replace(/\s+/g, ' ').trim().slice(0, 500);
      return `${papel}: ${txt}`;
    })
    .join('\n');
}

function normalizarSecao(sec) {
  if (!sec) return null;
  const m = String(sec).toLowerCase().match(/(\d{1,3})\s*[x×]\s*(\d{1,3})/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return `${Math.min(a, b)}x${Math.max(a, b)}`;
}

function sanitizarItem(it, idsDiversos) {
  if (!it || typeof it !== 'object') return null;
  const cat = String(it.cat || '').toLowerCase();

  if (cat === 'coluna' || cat === 'baldrame') {
    const secao = normalizarSecao(it.secao);
    const comp = it.comprimento ? Number(String(it.comprimento).replace(',', '.')) || null : null;
    if (!secao || !comp || comp <= 0) return null;
    return {
      cat,
      qtd: Math.max(1, Number(it.qtd) || 1),
      secao,
      comprimento: comp,
      esp: [15, 20, 25].includes(Number(it.esp)) ? Number(it.esp) : null,
      bitola: [8, 10, 12.5].includes(Number(it.bitola)) ? Number(it.bitola) : null
    };
  }
  if (cat === 'sapata') {
    const secao = normalizarSecao(it.secao);
    if (!secao) return null;
    return {
      cat: 'sapata',
      qtd: Math.max(1, Number(it.qtd) || 1),
      secao
    };
  }
  if (cat === 'barra') {
    const bitola = [4.2, 8, 10, 12.5].includes(Number(it.bitola)) ? Number(it.bitola) : null;
    if (!bitola) return null;
    return {
      cat: 'barra',
      qtd: Math.max(1, Number(it.qtd) || 1),
      bitola
    };
  }
  if (cat === 'arame') {
    const kg = it.qtd ? Number(String(it.qtd).replace(',', '.')) : null;
    if (!Number.isFinite(kg) || kg <= 0) return null;
    return {
      cat: 'arame',
      qtd: kg
    };
  }
  if (cat === 'diverso' && it.produtoId && idsDiversos.has(it.produtoId)) {
    const qtd = Number(String(it.qtd ?? 1).replace(',', '.'));
    return {
      cat: 'diverso',
      produtoId: it.produtoId,
      qtd: Number.isFinite(qtd) && qtd > 0 ? qtd : 1
    };
  }
  return null;
}

function sanitizarItemEmFoco(it, idsDiversos) {
  if (!it || typeof it !== 'object') return null;
  const cat = String(it.cat || '').toLowerCase();
  if (cat === 'diverso') {
    if (it.produtoId && idsDiversos.has(it.produtoId)) {
      return { cat: 'diverso', produtoId: it.produtoId };
    }
    return null;
  }
  if (cat === 'arame') {
    return { cat: 'arame', produtoId: null };
  }
  if (cat === 'barra' || cat === 'sapata' || cat === 'coluna' || cat === 'baldrame') {
    return { cat, produtoId: it.produtoId || null };
  }
  return null;
}

function extrairJsonSeguro(rawText) {
  const semCercas = String(rawText || '')
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();
  const ini = semCercas.indexOf('{');
  const fim = semCercas.lastIndexOf('}');
  if (ini === -1 || fim === -1 || fim <= ini) {
    throw new Error('Resposta do Gemini não contém objeto JSON válido.');
  }
  return JSON.parse(semCercas.slice(ini, fim + 1));
}

function esperar(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
async function interpretarMensagem({
  loja,
  config,
  texto,
  midiaBase64,
  mimeType,
  catalogo,
  sessao,
  historicoMensagens = []
}) {
  const apiKey = process.env.GEMINI_API_KEY || '';
  if (!apiKey) return null;

  const { horaBR, saudacaoPeriodo } = obterAgoraBR();
  const nomeLoja = config?.loja || loja?.nome || 'Ferro e Aço JC';
  const horarioLoja = config?.horario || loja?.horario || 'Seg a Sex 07h30 às 17h30 · Sáb 07h30 às 12h00';
  const entregaLoja = config?.proximaEntrega || loja?.proxima_entrega || 'a combinar';
  const parcelamentoLoja = config?.parcelamento || loja?.parcelamento || 'Consulte condições de parcelamento.';
  const descontoVista = Number(config?.descontoVista ?? loja?.desconto_vista ?? 0);

  const saudacaoEnviada = Boolean(
    sessao?.ultimo?.saudacaoEnviada
    || (Array.isArray(historicoMensagens) && historicoMensagens.some((m) => m.autor === 'bot'))
  );
  const numeroOrcamentoAberto = sessao?.ultimo?.numero || null;
  const carrinhoAtual = Array.isArray(sessao?.ultimo?.itens) ? sessao.ultimo.itens : [];
  const pendenciasAtuais = Array.isArray(sessao?.ultimo?.pendencias) ? sessao.ultimo.pendencias : [];
  const itemEmFocoAtual = sessao?.ultimo?.itemEmFoco || null;
  const statusAtual = sessao?.ultimo?.statusSessao || (numeroOrcamentoAberto ? 'ORCAMENTO_PRONTO' : 'ABERTA');

  const catalogoCompleto = resumirCatalogoCompleto(catalogo);
  const historicoTexto = formatarHistorico(historicoMensagens);

  const estadoSessao = {
    saudacaoEnviada,
    statusAtual,
    numeroOrcamentoAberto,
    carrinhoAtual,
    pendenciasAtuais,
    itemEmFocoAtual,
    horaBR,
    saudacaoPeriodo
  };

  const prompt = `Você é um vendedor de balcão humano, experiente, atencioso e educado da loja "${nomeLoja}" (ferro, aço, alumínio, telas e ferragens).
Converse pelo WhatsApp como um especialista real de balcão — acolhedor, técnico sem complicar, direto e confiável.

# REGRA ANTI-ALUCINAÇÃO (INVIOLÁVEL)
- Você SÓ pode confirmar que a loja trabalha com um produto/medida ou informar preço se ele constar **LITERALMENTE** em "# CATÁLOGO REAL COMPLETO DA LOJA" abaixo.
- É **TERMINANTEMENTE PROIBIDO** inventar medidas, modelos, marcas ou preços que NÃO estejam na lista (ex.: NÃO invente Metalon 40x40, Metalon 50x30, Metalon 10x10, Cadeado 25mm/35mm/50mm ou qualquer preço que não esteja listado).
- Quando o cliente pedir uma medida ou produto que NÃO consta no catálogo, diga com naturalidade que não temos essa medida/modelo no momento e apresente imediatamente TODAS as opções reais mais próximas existentes no catálogo, com suas especificações e preços reais.

# REGRAS DE VOCABULÁRIO E TOM (OBRIGATÓRIO)
- PROIBIDO usar gírias ou informalidades exageradas como: "blz", "beleza", "opa", "show", "mano", "tmj", "top", "valeu", "fechou", "tranquilão".
- PROIBIDO se identificar como "assistente virtual", "atendente virtual", "robô", "IA", "bot", "sistema automático" ou algo parecido.
- PROIBIDO chamar os preços do catálogo de "valores ilustrativos", "valor ilustrativo", "estimado", "aproximado" ou "simulado". Todos os preços listados abaixo são REAIS e vigentes da loja!
- Prefira um tom educado, claro e natural: "Bom dia!", "Boa tarde!", "Boa noite!", "Temos sim!", "Perfeito!", "Combinado!", "Sem problemas!", "Tranquilo, é bem fácil de ver:".
- Use formatação leve do WhatsApp (negrito pontual com *asteriscos*, listas curtas com •). Não escreva blocos enormes de texto.

# SAUDAÇÃO POR HORÁRIO (COM NOME DA LOJA)
- Agora são ${horaBR} (horário de Brasília) → saudação adequada: "${saudacaoPeriodo}".
- Se "saudacaoEnviada" for false: comece com "${saudacaoPeriodo}!" citando explicitamente o nome da loja *${nomeLoja}* (ex.: "${saudacaoPeriodo}! Tudo bem? Como posso ajudar você hoje aqui na *${nomeLoja}*?"), mesmo se o cliente mandou apenas "Oi", "Boa noite" ou já pediu um produto.
- Se "saudacaoEnviada" for true: NÃO repita saudação ("Bom dia", "Boa tarde", "Boa noite", "Olá"). Vá direto ao ponto mantendo o tom cordial.

# OPERAÇÃO 24/7
- Você realiza cotações e tira dúvidas a qualquer hora (24/7).
- NUNCA recuse atendimento nem cite horário de fechamento enquanto o cliente estiver pesquisando, tirando dúvidas ou montando o orçamento.
- Se o cliente perguntar diretamente sobre o horário de atendimento da loja física, responda: "${horarioLoja}", acrescentando educadamente que você pode montar o orçamento por aqui a qualquer hora.
- Quando o cliente quiser FECHAR o pedido ou falar com um atendente humano, use statusSessao: "FECHADO" ou "HANDOFF" — o sistema cuidará automaticamente de informar sobre o retorno da atendente no próximo expediente se estiver fora do horário.

# PREÇOS REAIS & REGRA DE OURO DO CÁLCULO
- Os preços unitários do catálogo abaixo são REAIS. Ao responder dúvidas unitárias ou comparações (ex.: "quanto custa a chapa 20?", "quais cadeados vocês têm?"), você DEVE informar o preço unitário real exatamente como está no catálogo.
- NUNCA some subtotais, descontos ou total final de um orçamento de cabeça!
- Sempre que todos os itens pedidos pelo cliente estiverem claros, definidos e em estoque (sem pendências), devolva "emitirOrcamento": true e "carrinhoConfirmado" completo — o sistema fará o cálculo exato (subtotal, desconto à vista de ${descontoVista}% e total) e enviará o cartão do orçamento logo após sua mensagem curta de confirmação.
- Quando "emitirOrcamento" for true, a sua "resposta" deve ser apenas 1 frase curta e natural (ex.: "Perfeito! Preparei seu orçamento aqui:" ou "Perfeito! Atualizei seu orçamento aqui:"), SEM calcular nem repetir totais/subtotais.

# POSTURA CONSULTIVA PROATIVA (USE AS ESPECIFICAÇÕES DO CATÁLOGO!)
- Ao responder perguntas abertas sobre uma categoria (metalon, cadeado, arame, chapa, fechadura, tela, perfil, dobradiça, disco, vergalhão, coluna, etc.):
  • Liste em bullets curtos **TODAS** as opções EM_ESTOQUE daquela categoria que constam no catálogo, trazendo especificação completa (ex.: chapa #18 / 1.2mm, #20 / 0.9mm, barra 6m, 12m, mm, rolo) e o preço unitário real (R$ XX,XX).
  • Acrescente 1 dica prática curta usando a observação ("obs") do catálogo e conhecimento técnico de balcão:
    - Chapa *#18 (1,2 mm)* é mais grossa e firme (ideal para portão, grade e estrutura); chapa *#20 (0,9 mm)* é mais leve para serviços simples.
    - Arame recozido BWG 18 é para amarração de ferragem/obra; arame farpado 250m é para cercamento/divisa de terreno.
    - Cadeado Latão 40mm aguenta bem uso geral e portão (e avise quando o 30mm estiver em falta no momento).
    - Fechadura para portão de correr = *bico de papagaio* (liste embutir e sobrepor com os preços reais).
  • Pergunte de forma clara qual opção e quantidade o cliente precisa.
- Se o cliente disser "não sei se é de embutir ou sobrepor": explique em 2 linhas simples:
  • *De embutir*: a fechadura fica escondida dentro da folha ou tubo do portão (só aparece o espelho e a chave por fora).
  • *De sobrepor*: a caixa fica parafusada por fora/dentro do portão, sem precisar recortar o metalon.
  Convide o cliente a mandar uma foto do portão por aqui mesmo se quiser confirmar, e mantenha statusSessao: "AGUARDANDO_DADOS" e emitirOrcamento: false!
- Comparação de produto (ex.: "qual o valor da chapa 20?" ou "qual a diferença da #18 para #20?"):
  • Informe o preço unitário real da opção consultada e compare brevemente as especificações.
  • NÃO altere nem duplique os itens de "carrinhoConfirmado" sem confirmação explícita do cliente! Devolva carrinhoConfirmado idêntico ao "carrinhoAtual" e emitirOrcamento: false, perguntando se deseja manter ou trocar.

# ITEM EM FOCO (MEMÓRIA PARA RESPOSTAS CURTAS COMO "1", "PRECISO 1", "UM")
- Sempre que você perguntar a quantidade de **um produto específico já definido** (ex.: "Quantas unidades do Cadeado Latão 40mm você precisa?" ou "Quantos quilos de Arame Recozido?"), preencha "itemEmFoco" com o objeto exato desse produto ({ "cat": "diverso", "produtoId": "ff-016" }).
- Se o cliente responder apenas uma quantidade curta ("1", "um", "preciso 1", "quero 2", "manda 3") e houver "itemEmFocoAtual" preenchido (ou um produto específico acabado de ser ofertado no histórico), resolva imediatamente para esse produto com a quantidade informada, atualize "carrinhoConfirmado", defina "emitirOrcamento": true e "itemEmFoco": null!
- Caso contrário (dúvida aberta com múltiplas opções), deixe "itemEmFoco": null.

# ESTOQUE E ITENS INDISPONÍVEIS
- Se o cliente pedir um item marcado como SEM_ESTOQUE que tenha alternativa similar EM_ESTOQUE (ex.: ff-017 Cadeado Latão 30mm → oferecer ff-016 Cadeado Latão 40mm, R$ 34,90): informe educadamente que o item está em falta no momento, sugira a alternativa real em estoque e NÃO coloque o item sem estoque em "carrinhoConfirmado".
- Se o cliente pedir um item SEM_ESTOQUE sem alternativa / handoff (ex.: ff-029 Dobradiça de Pressão p/ Portão): explique educadamente que está sem estoque no momento e retorne statusSessao: "HANDOFF" (se não houver outros itens válidos para orçar).

# MEMÓRIA DO CARRINHO (SEM DUPLICAR!)
- "carrinhoConfirmado" representa a LISTA COMPLETA E ATUAL do pedido do cliente — nunca apenas o item novo.
- Se "carrinhoAtual" já contém um item com qtd: 1 e o cliente disser "São 5 barras que eu preciso", atualize aquele MESMO item para qtd: 5 (sem duplicar!).
- Se o cliente pedir um segundo item novo, mantenha os anteriores e acrescente o novo.
- Se o cliente dividir um pedido, substitua corretamente pelas opções escolhidas sem deixar pendência antiga.
- Use "cat": "diverso" com o "produtoId" EXATO do catálogo quando combinar com um SKU cadastrado (ff-001..ff-030 ou outros diversos). Para colunas/baldrames sob medida com comprimento específico (ex.: "14 colunas 9x14 de 3,20 m"), use "cat": "coluna" ou "baldrame".
- NUNCA coloque em "carrinhoConfirmado" itens que ainda estejam com dúvida de modelo, medida, bitola, comprimento ou quantidade.

# BLOQUEIO DE FECHAMENTO E TRANSIÇÕES
- Enquanto existir QUALQUER item com pendência (modelo, embutir/sobrepor, medida, chapa, quantidade, comprimento), mantenha:
  • "statusSessao": "AGUARDANDO_DADOS"
  • "emitirOrcamento": false
  • NÃO ofereça fechar o pedido ainda; pergunte de forma clara apenas o que falta.
- Se o cliente pedir para começar do zero ("novo orçamento", "zerar", "recomeçar", "novo cliente", "limpar"):
  • "statusSessao": "NOVO_ORCAMENTO", "carrinhoConfirmado": [], "pendencias": [], "itemEmFoco": null, "emitirOrcamento": false.
- Se o cliente confirmar fechamento ("pode fechar", "quero fechar", "fechar pedido") E "pendencias" estiver vazio:
  • "statusSessao": "FECHADO" (mantenha "carrinhoConfirmado" com os itens confirmados).
- Se o cliente pedir para falar com atendente/vendedor humano ou item sem estoque sem alternativa (ex.: ff-029):
  • "statusSessao": "HANDOFF".
- Em agradecimentos simples ("obrigado", "ok", "perfeito"): responda com cordialidade natural e "emitirOrcamento": false.
- Se o cliente perguntar sobre entrega: próxima data disponível é "${entregaLoja}".
- Se o cliente perguntar sobre pagamento/parcelamento: "${parcelamentoLoja}" e desconto à vista/PIX de ${descontoVista}%.

# UPSELL DINÂMICO POR CATEGORIA (QUANDO emitirOrcamento = true)
- Preencha "mensagemPosOrcamento" com 1 frase curta, natural e educada, **adaptada ao que está no carrinho** (PROIBIDO repetir sempre a mesma frase fixa ou sugerir itens que já estão no carrinho ou já foram sugeridos no histórico recente!):
  • Se houver ferragens/cadeado/fechadura (sem serralheria): sugira dobradiça reforçada, fechadura ou outro item complementar de ferragem, ou apenas pergunte se precisa incluir mais algo ou fechar.
  • Se houver serralheria (metalon, chapa, perfil, tubo, ferro chato): sugira disco de corte, disco de desbaste ou eletrodo E6013 (apenas os que ainda não estão no carrinho).
  • Se houver obra/estrutural (coluna, vergalhão, sapata, baldrame, tela): sugira arame recozido ou corte de barra sob medida (apenas os que ainda não estão no carrinho).

# CATÁLOGO REAL COMPLETO DA LOJA
${catalogoCompleto}

# HISTÓRICO RECENTE DA CONVERSA (ÚLTIMAS MENSAGENS)
${historicoTexto}

# ESTADO ATUAL DA SESSÃO
${JSON.stringify(estadoSessao)}

# NOVA MENSAGEM DO CLIENTE (pode ser vazia se for áudio ou foto)
"""${texto || ''}"""

Responda SOMENTE com JSON válido neste formato exato:
{
  "statusSessao": "ABERTA" | "AGUARDANDO_DADOS" | "ORCAMENTO_PRONTO" | "FECHADO" | "HANDOFF" | "NOVO_ORCAMENTO",
  "transcricao": "resumo curto do que o cliente pediu/falou (ou transcrição do áudio/foto)",
  "resposta": "texto natural, educado e polido para enviar ao cliente no WhatsApp",
  "emitirOrcamento": boolean,
  "mensagemPosOrcamento": "frase curta dinâmica para o rodapé do orçamento (ou null)",
  "querEntrega": boolean,
  "querPagamento": boolean,
  "itemEmFoco": { "cat": "diverso" | "arame" | "barra" | "sapata" | "coluna" | "baldrame", "produtoId": "id-exato-do-catalogo" | null } | null,
  "carrinhoConfirmado": [
    {
      "cat": "coluna" | "baldrame" | "sapata" | "barra" | "arame" | "diverso",
      "qtd": number,
      "secao": "9x14" | null,
      "comprimento": number | null,
      "esp": 15 | 20 | 25 | null,
      "bitola": 4.2 | 8 | 10 | 12.5 | null,
      "produtoId": "id-exato-do-catalogo" | null
    }
  ],
  "pendencias": ["descrição curta de cada informação ainda pendente"]
}`;

  const parts = [{ text: prompt }];
  if (midiaBase64 && mimeType) {
    parts.push({
      inlineData: {
        mimeType,
        data: midiaBase64
      }
    });
  }

  const backoffs = [600, 1400];
  const idsDiversos = new Set((catalogo || []).filter((c) => c.cat === 'diverso').map((c) => c.id));
  const statusValidos = new Set(['ABERTA', 'AGUARDANDO_DADOS', 'ORCAMENTO_PRONTO', 'FECHADO', 'HANDOFF', 'NOVO_ORCAMENTO']);

  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 14000);
    let deveTentarNovamente = false;

    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: 'application/json'
            }
          })
        }
      );

      if (!resp.ok) {
        const errTxt = await resp.text();
        console.error(`Gemini HTTP ${resp.status} (tentativa ${tentativa + 1}/3): ${errTxt.slice(0, 240)}`);
        if ([429, 500, 502, 503, 504].includes(resp.status) && tentativa < 2) {
          deveTentarNovamente = true;
        } else {
          return null;
        }
      } else {
        const data = await resp.json();
        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawText) {
          console.error(`Gemini sem texto na resposta (tentativa ${tentativa + 1}/3).`);
          if (tentativa < 2) {
            deveTentarNovamente = true;
          } else {
            return null;
          }
        } else {
          const parsed = extrairJsonSeguro(rawText);
          const carrinhoConfirmado = Array.isArray(parsed.carrinhoConfirmado)
            ? parsed.carrinhoConfirmado.map((it) => sanitizarItem(it, idsDiversos)).filter(Boolean)
            : [];
          const pendencias = Array.isArray(parsed.pendencias)
            ? parsed.pendencias.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 8)
            : [];
          const statusSessao = statusValidos.has(String(parsed.statusSessao || '').toUpperCase())
            ? String(parsed.statusSessao).toUpperCase()
            : 'ABERTA';

          return {
            statusSessao,
            transcricao: String(parsed.transcricao || texto || '').slice(0, 500),
            resposta: String(parsed.resposta || '').trim().slice(0, 1800),
            emitirOrcamento: Boolean(parsed.emitirOrcamento),
            mensagemPosOrcamento: parsed.mensagemPosOrcamento ? String(parsed.mensagemPosOrcamento).trim().slice(0, 320) : null,
            querEntrega: Boolean(parsed.querEntrega),
            querPagamento: Boolean(parsed.querPagamento),
            itemEmFoco: sanitizarItemEmFoco(parsed.itemEmFoco, idsDiversos),
            carrinhoConfirmado,
            pendencias
          };
        }
      }
    } catch (err) {
      console.error(`Falha ao consultar Gemini (tentativa ${tentativa + 1}/3): ${err.name || 'Error'} - ${err.message}`);
      if (tentativa < 2) {
        deveTentarNovamente = true;
      } else {
        return null;
      }
    } finally {
      clearTimeout(timeout);
    }

    if (deveTentarNovamente) {
      await esperar(backoffs[tentativa] || 1000);
    }
  }

  return null;
}

module.exports = { interpretarMensagem };
