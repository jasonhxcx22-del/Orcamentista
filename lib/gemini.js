'use strict';
/*
 * Interpretador multimodal usando Gemini 2.5 Flash (REST nativo).
 *
 * REGRA DE OURO:
 * O Gemini NUNCA calcula preço, subtotal ou desconto.
 * Ele apenas entende texto livre, áudio de obra ou foto de caderno/planilha
 * e devolve um JSON estruturado para o motor determinístico (motor.js) calcular.
 */

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

function resumirCatalogoDiversos(catalogo) {
  return catalogo
    .filter((p) => p.cat === 'diverso')
    .map((p) => `- id: "${p.id}" | nome: "${p.nome}"`)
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
    return {
      cat,
      qtd: Math.max(1, Number(it.qtd) || 1),
      secao: normalizarSecao(it.secao),
      comprimento: it.comprimento ? Number(String(it.comprimento).replace(',', '.')) || null : null,
      esp: [15, 20, 25].includes(Number(it.esp)) ? Number(it.esp) : null,
      bitola: [8, 10, 12.5].includes(Number(it.bitola)) ? Number(it.bitola) : null
    };
  }
  if (cat === 'sapata') {
    return {
      cat: 'sapata',
      qtd: Math.max(1, Number(it.qtd) || 1),
      secao: normalizarSecao(it.secao)
    };
  }
  if (cat === 'barra') {
    return {
      cat: 'barra',
      qtd: Math.max(1, Number(it.qtd) || 1),
      bitola: [4.2, 8, 10, 12.5].includes(Number(it.bitola)) ? Number(it.bitola) : null
    };
  }
  if (cat === 'arame') {
    const kg = it.qtd ? Number(String(it.qtd).replace(',', '.')) : null;
    return {
      cat: 'arame',
      qtd: Number.isFinite(kg) && kg > 0 ? kg : null
    };
  }
  if (cat === 'diverso' && it.produtoId && idsDiversos.has(it.produtoId)) {
    return {
      cat: 'diverso',
      produtoId: it.produtoId,
      qtd: Math.max(1, Number(it.qtd) || 1)
    };
  }
  if (it.nome) {
    return {
      cat: 'desconhecido',
      nome: String(it.nome).slice(0, 80),
      descricao: String(it.descricao || it.nome).slice(0, 120)
    };
  }
  return null;
}

async function interpretarMensagem({ texto, midiaBase64, mimeType, catalogo, sessao }) {
  const apiKey = process.env.GEMINI_API_KEY || '';
  if (!apiKey) return null;

  const diversosLista = resumirCatalogoDiversos(catalogo);
  const contextoSessao = {
    temOrcamentoAberto: Boolean(sessao?.ultimo),
    temItensPendentes: Boolean(sessao?.pendentes?.length),
    itensPendentes: sessao?.pendentes || null
  };

  const prompt = `Você é o parser técnico de uma casa de ferragens no Brasil (Ferro e Aço JC).
Sua tarefa é APENAS interpretar a mensagem do cliente (texto, áudio ou foto de caderno/planilha) e devolver JSON válido.
NUNCA calcule preços ou totais.

Vocabulário de obra:
- "CO" = coluna, "BA" / "viga" / "cinta" = baldrame
- "3/8" ou "4F 10" = bitola 10 (mm); "5/16" = bitola 8 (mm); "1/2" = bitola 12.5 (mm)
- "ES4.2 CD 25" / "estribo 25" / "estri 25" = esp 25; "estribo 20" = esp 20
- Se o cliente pedir "50 metros de baldrame 10x20", retorne qtd: 1 e comprimento: 50.
- Se o cliente pedir "14 colunas 9x14 de 3,20 m", retorne qtd: 14, secao: "9x14", comprimento: 3.2.
- Se faltar medida ou comprimento, devolva null naquele campo (NÃO invente).

Produtos diversos cadastrados (use exatamente o "id" em produtoId):
${diversosLista}

Contexto atual da conversa:
${JSON.stringify(contextoSessao)}

Texto enviado pelo cliente (pode ser vazio se for áudio ou foto):
"""${texto || ''}"""

Responda SOMENTE com um JSON no formato:
{
  "intencao": "pedido" | "resposta_pendente" | "ajuste" | "fechar" | "alterar" | "atendente" | "novo_orcamento" | "duvida" | "saudacao" | "agradecimento" | "nao_entendido",
  "transcricao": "resumo curto do que entendeu do texto/áudio/foto",
  "querEntrega": boolean,
  "querPagamento": boolean,
  "itens": [
    {
      "cat": "coluna" | "baldrame" | "sapata" | "barra" | "arame" | "diverso" | "desconhecido",
      "qtd": number | null,
      "secao": "9x14" | null,
      "comprimento": number | null,
      "esp": 20 | 25 | 15 | null,
      "bitola": 4.2 | 8 | 10 | 12.5 | null,
      "produtoId": "id-do-catalogo" | null,
      "nome": "texto curto se desconhecido"
    }
  ],
  "ajuste": {
    "esp": 20 | 25 | 15 | null,
    "bitola": 8 | 10 | 12.5 | null,
    "comprimento": number | null
  }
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

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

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
            temperature: 0,
            responseMimeType: 'application/json'
          }
        })
      }
    );

    if (!resp.ok) {
      const errTxt = await resp.text();
      console.error(`Gemini HTTP ${resp.status}: ${errTxt.slice(0, 240)}`);
      return null;
    }

    const data = await resp.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return null;

    const jsonLimpo = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    const parsed = JSON.parse(jsonLimpo);
    const idsDiversos = new Set(catalogo.filter((c) => c.cat === 'diverso').map((c) => c.id));
    const itens = Array.isArray(parsed.itens)
      ? parsed.itens.map((it) => sanitizarItem(it, idsDiversos)).filter(Boolean)
      : [];

    return {
      intencao: String(parsed.intencao || 'nao_entendido'),
      transcricao: String(parsed.transcricao || texto || '').slice(0, 500),
      querEntrega: Boolean(parsed.querEntrega),
      querPagamento: Boolean(parsed.querPagamento),
      itens,
      ajuste: parsed.ajuste && typeof parsed.ajuste === 'object' ? {
        esp: [15, 20, 25].includes(Number(parsed.ajuste.esp)) ? Number(parsed.ajuste.esp) : null,
        bitola: [8, 10, 12.5].includes(Number(parsed.ajuste.bitola)) ? Number(parsed.ajuste.bitola) : null,
        comprimento: parsed.ajuste.comprimento ? Number(parsed.ajuste.comprimento) || null : null
      } : null
    };
  } catch (err) {
    console.error('Falha ao consultar Gemini:', err.message);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { interpretarMensagem };
