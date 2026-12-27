'use strict';
/*
 * Motor do Orçamentista (versão demonstração).
 *
 * 1) INTERPRETAÇÃO: aqui é feita por regras (regex) só para a demo rodar sem chave de API.
 *    Na versão final, essa etapa é trocada pelo Gemini, que devolve o MESMO formato de itens
 *    (JSON) e entende linguagem livre, erros de digitação e áudio.
 * 2) CÁLCULO: sempre determinístico (código), usando o catálogo. A IA nunca calcula preço.
 */

const Motor = (() => {
  // ----------------------------------------------------------------- utilidades
  const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
  const brl = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const numBR = (v) => String(v).replace('.', ',');

  function normalizar(texto) {
    return String(texto)
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/(\d),(\d)/g, '$1.$2')           // 3,20 -> 3.20
      .replace(/(\d)\s*×\s*(\d)/g, '$1x$2')
      .replace(/[ \t]+/g, ' ')
      .trim();
  }

  const KW = '(?:colunas?|pilar(?:es)?|baldrames?|vigas?|cintas?|sapatas?|arame|farpado|barras?|vergalh\\w*|metalons?|tubos?|cantoneiras?|roldanas?|fechaduras?|dobradic\\w*|cadeados?|discos?|eletrodos?|alambrados?|hexagonal|ferro\\s*chato|corte|lambri\\w*|trelicas?|perfil|batedor\\w*|entrega|frete|embutir|sobrepor|cimento|areia|tijolos?|blocos?|telhas?|pregos?|chapas?|telas?)';
  const RE_KW = new RegExp('\\b' + KW);

  // ----------------------------------------------------------------- extratores
  function extSecao(s, min = 1) {
    const re = /(\d{1,3})\s*x\s*(\d{1,3})(?![\d.])/g;
    let m;
    while ((m = re.exec(s))) {
      const a = +m[1], b = +m[2];
      if (a >= min && b >= min) return Math.min(a, b) + 'x' + Math.max(a, b);
    }
    return null;
  }
  function extComprimento(s) {
    const m = s.match(/(\d+(?:\.\d+)?)\s*(?:m|mt|mts|metros?)(?![a-z])/);
    return m ? parseFloat(m[1]) : null;
  }
  function extEsp(s) {
    const m = s.match(/(?:estrib\w*|estri|esp\w*|cada|c\/|cd)\s*(?:de\s*|a\s*|com\s*|cada\s*)*(15|20|25)(?![\d.])/);
    return m ? +m[1] : null;
  }
  function extBitola(s, ignorarEstribo) {
    if (/3\/8|\b10(?:\.0)?\s*mm|\bferros? (?:de )?10\b|\b4f\s*10\b/.test(s)) return 10;
    if (/5\/16|\b8(?:\.0)?\s*mm|\bferros? (?:de )?8\b/.test(s)) return 8;
    if (/1\/2|12\.5/.test(s)) return 12.5;
    if (!ignorarEstribo && /4\.2/.test(s)) return 4.2;
    return null;
  }
  function extQtd(s, kw) {
    const m = s.match(new RegExp('(\\d+)\\s*(?:un\\w*\\s+|pc\\w*\\s+|pecas?\\s+(?:de\\s+)?)?' + kw));
    if (m) return +m[1];
    const u = s.match(/(\d+)\s*(?:un|unid\w*|pecas|pcs|pc)\b/);
    return u ? +u[1] : null;
  }

  // ----------------------------------------------------------------- segmentação
  function segmentar(t) {
    const sep = new RegExp('\\n|;|\\s\\+\\s|\\s(?:e|mais|tambem)\\s(?=\\d)|,\\s*(?=\\d+(?:\\.\\d+)?\\s*(?:\\w+\\s){0,3}?' + KW + ')', 'g');
    const partes = t.split(sep).map((p) => p.trim()).filter(Boolean);
    const segs = [];
    for (const p of partes) {
      if (RE_KW.test(p) || segs.length === 0) segs.push(p);
      else segs[segs.length - 1] += ' ' + p;   // complemento ("3 metros, estribo 20") junta no item anterior
    }
    return segs;
  }

  // ----------------------------------------------------------------- interpretação de um trecho
  function interpretarTrecho(s, catalogo) {
    if (/\b(colunas?|pilar(?:es)?)\b/.test(s)) {
      return { cat: 'coluna', qtd: extQtd(s, '(?:colunas?|pilar)') ?? 1, secao: extSecao(s), comprimento: extComprimento(s), esp: extEsp(s), bitola: extBitola(s, true) };
    }
    if (/\b(baldrames?|vigas?|cintas?)\b/.test(s)) {
      return { cat: 'baldrame', qtd: extQtd(s, '(?:baldrames?|vigas?|cintas?)') ?? 1, secao: extSecao(s), comprimento: extComprimento(s), esp: extEsp(s), bitola: extBitola(s, true) };
    }
    if (/\bsapatas?\b/.test(s)) {
      return { cat: 'sapata', qtd: extQtd(s, 'sapatas?') ?? 1, secao: extSecao(s, 30) };
    }
    if (/\barame\b/.test(s)) {
      const kg = s.match(/(\d+(?:\.\d+)?)\s*(?:kg|kgs|kilos?|quilos?)\b/);
      return { cat: 'arame', qtd: kg ? parseFloat(kg[1]) : null };
    }
    for (const p of catalogo.filter((c) => c.cat === 'diverso' && c.re)) {
      const re = new RegExp('(?:(\\d+)\\s*(?:[a-z]+\\s+){0,2}?)?(' + p.re + ')');
      const m = s.match(re);
      if (m) return { cat: 'diverso', produtoId: p.id, qtd: m[1] ? +m[1] : 1 };
    }
    if (/\b(barras?|vergalh\w*)\b/.test(s)) {
      return { cat: 'barra', qtd: extQtd(s, '(?:barras?|vergalh\\w*)') ?? 1, bitola: extBitola(s, false) };
    }
    const nome = (s.match(RE_KW) || [s])[0];
    return { cat: 'desconhecido', descricao: s, nome };
  }

  function interpretar(textoNormalizado, catalogo) {
    return segmentar(textoNormalizado)
      .filter((seg) => RE_KW.test(seg))
      .map((seg) => interpretarTrecho(seg, catalogo));
  }

  // ----------------------------------------------------------------- campos faltantes
  function faltando(item) {
    const f = [];
    if (item.cat === 'coluna' || item.cat === 'baldrame') {
      if (!item.secao) f.push('secao');
      if (!item.comprimento) f.push('comprimento');
    } else if (item.cat === 'sapata') {
      if (!item.secao) f.push('secao');
    } else if (item.cat === 'arame') {
      if (!item.qtd) f.push('qtd');
    } else if (item.cat === 'barra') {
      if (!item.bitola) f.push('bitola');
    }
    return f;
  }

  function opcoes(catalogo, cat, campo) {
    return [...new Set(catalogo.filter((c) => c.cat === cat).map((c) => c[campo]))];
  }

  function pergunta(item, catalogo) {
    const f = faltando(item)[0];
    if (f === 'secao' && item.cat === 'sapata') return `Qual a medida da sapata? Temos ${opcoes(catalogo, 'sapata', 'secao').join(' e ')}.`;
    if (f === 'secao') return `Qual a medida d${item.cat === 'coluna' ? 'as colunas' : 'o baldrame'}? Temos ${opcoes(catalogo, item.cat, 'secao').join(', ')}.`;
    if (f === 'comprimento' && item.cat === 'coluna') return `Qual o comprimento de cada coluna ${item.secao}? (ex.: _3 m_ ou _3,20 m_)`;
    if (f === 'comprimento') return `Quantos metros de baldrame ${item.secao}?`;
    if (f === 'qtd') return 'Quantos quilos de arame?';
    if (f === 'bitola') return 'Qual a bitola do vergalhão? (4.2, 5/16, 3/8 ou 1/2)';
    return null;
  }

  // Preenche campos faltantes com o que veio na resposta do cliente (um item por vez, na ordem).
  function completar(itens, t) {
    const secao = extSecao(t);
    const comp = extComprimento(t) ?? (/^\d+(?:\.\d+)?$/.test(t) ? parseFloat(t) : null);
    const esp = extEsp(t), bitola = extBitola(t, false);
    const kg = (t.match(/(\d+(?:\.\d+)?)\s*(?:kg|kgs|kilos?|quilos?)?\b/) || [])[1];
    for (const it of itens) {
      const f = faltando(it);
      if (!f.length) continue;
      if (f.includes('secao') && secao) it.secao = secao;
      if (f.includes('comprimento') && comp) it.comprimento = comp;
      if (f.includes('qtd') && kg) it.qtd = parseFloat(kg);
      if (f.includes('bitola') && bitola) it.bitola = bitola;
      if (esp && (it.cat === 'coluna' || it.cat === 'baldrame')) it.esp = esp;
      break;
    }
    return itens;
  }

  // ----------------------------------------------------------------- CÁLCULO DETERMINÍSTICO
  function calcular(itens, catalogo, config) {
    const linhas = [], semPreco = [], avisos = [];
    for (const it of itens) {
      if (it.cat === 'coluna' || it.cat === 'baldrame') {
        const esp = it.esp || config.espPadrao;
        const bitola = it.bitola || 10;
        const p = catalogo.find((c) => c.cat === it.cat && c.secao === it.secao && c.esp === esp && c.bitola === bitola);
        const nome = `${it.cat === 'coluna' ? 'Coluna' : 'Baldrame'} ${it.secao} · 4 ferros ${numBR(bitola)} mm · estribo 4,2 c/${esp}`;
        if (!it.esp) avisos.push(`considerei estribo a cada ${esp} cm (padrão da casa) n${it.cat === 'coluna' ? 'a coluna' : 'o baldrame'} ${it.secao}`);
        if (!p) { semPreco.push(`${nome} (${numBR(it.comprimento)} m)`); continue; }
        const unit = r2(p.precoMetro * it.comprimento);
        linhas.push({ produtoId: p.id, descricao: `${nome} · ${numBR(it.comprimento.toFixed(2))} m`, qtd: it.qtd, unidade: 'pç', unit, total: r2(unit * it.qtd) });
      } else if (it.cat === 'sapata') {
        const p = catalogo.find((c) => c.cat === 'sapata' && c.secao === it.secao);
        if (!p) { semPreco.push(`Sapata ${it.secao}`); continue; }
        linhas.push({ produtoId: p.id, descricao: `Sapata ${it.secao} · 4 ferros 10 mm`, qtd: it.qtd, unidade: 'un', unit: p.preco, total: r2(p.preco * it.qtd) });
      } else if (it.cat === 'barra') {
        const p = catalogo.find((c) => c.cat === 'barra' && c.bitola === it.bitola);
        if (!p) { semPreco.push(`Vergalhão ${numBR(it.bitola)} mm`); continue; }
        linhas.push({ produtoId: p.id, descricao: p.nome, qtd: it.qtd, unidade: 'br', unit: p.preco, total: r2(p.preco * it.qtd) });
      } else if (it.cat === 'arame' || it.cat === 'diverso') {
        const p = it.cat === 'arame' ? catalogo.find((c) => c.cat === 'arame') : catalogo.find((c) => c.id === it.produtoId);
        if (!p) { semPreco.push(it.cat); continue; }
        if (p.ativo === false) { semPreco.push(`${p.nome} (sem estoque no momento)`); continue; }
        const mapaUn = {
          kg: 'kg',
          barra: 'br',
          pacote: 'pct',
          rolo: 'rolo',
          chapa: 'chapa',
          painel: 'painel',
          par: 'par',
          conjunto: 'conj',
          servico: 'serv',
          m: 'm',
          un: 'un'
        };
        const un = mapaUn[p.unidade] || 'un';
        const baseNome = String(p.nome || p.id || '').trim();
        const spec = p.especificacao ? String(p.especificacao).trim() : '';
        const descricao = (spec && !baseNome.toLowerCase().includes(spec.toLowerCase()))
          ? `${baseNome} · ${spec}`
          : baseNome;
        linhas.push({ produtoId: p.id, descricao, qtd: it.qtd, unidade: un, unit: p.preco, total: r2(p.preco * it.qtd) });
      } else {
        semPreco.push(it.nome || it.descricao);
      }
    }
    const subtotal = r2(linhas.reduce((s, l) => s + l.total, 0));
    const desconto = r2(subtotal * (config.descontoVista / 100));
    return { linhas, semPreco, avisos, subtotal, desconto, totalVista: r2(subtotal - desconto) };
  }

  // ----------------------------------------------------------------- texto do orçamento (formato WhatsApp)
  function textoOrcamento(numero, calc, config, extras = {}) {
    const L = [];
    L.push(`📋 *ORÇAMENTO Nº ${numero}*`);
    L.push(`*${config.loja}*`);
    L.push('');
    for (const l of calc.linhas) {
      L.push(`*${numBR(l.qtd)} ${l.unidade}* · ${l.descricao}`);
      L.push(`      ${brl(l.unit)} cada → *${brl(l.total)}*`);
    }
    if (calc.linhas.length) {
      L.push('');
      L.push(`Subtotal: ${brl(calc.subtotal)}`);
      if (config.descontoVista > 0) L.push(`À vista / PIX (−${numBR(config.descontoVista)}%): *${brl(calc.totalVista)}*`);
      L.push(`Validade: ${config.validadeDias} dia(s)`);
      L.push(`🚚 Próxima data de entrega: *${config.proximaEntrega}*`);
    }
    if (extras.pagamento) L.push(`💳 ${config.parcelamento}`);
    if (calc.semPreco.length) {
      L.push('');
      L.push(`⚠️ Sem disponibilidade imediata ou preço cadastrado: ${calc.semPreco.join('; ')}. Nossa equipe pode confirmar reposição ou alternativa para você.`);
    }
    if (calc.avisos.length) {
      L.push('');
      L.push(`ℹ️ Obs.: ${calc.avisos.join('; ')}. Se preferir diferente, é só avisar.`);
    }
    L.push('');
    const rodape = (extras.rodapeCustom && String(extras.rodapeCustom).trim())
      ? String(extras.rodapeCustom).trim()
      : 'Quer incluir mais alguma coisa, alterar alguma medida ou posso fechar assim?';
    L.push(rodape);
    return L.join('\n');
  }

  return { normalizar, interpretar, faltando, pergunta, completar, calcular, textoOrcamento, extEsp, extBitola, extComprimento, extSecao, RE_KW, brl, r2 };
})();

if (typeof module !== 'undefined') module.exports = Motor;
