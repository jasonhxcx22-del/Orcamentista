'use strict';
/*
 * Tela do protótipo: liga o WhatsApp simulado ao robô e ao painel do dono.
 * Tudo fica salvo no navegador (localStorage). Na versão real, isso mora no Supabase.
 */
(() => {
  const CHAVE = 'orcamentista_jc_demo_v1';
  const $ = (s, el = document) => el.querySelector(s);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const brl = Motor.brl;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hora = (d = new Date()) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const agoraTxt = () => new Date().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '');

  const SUGESTOES = [
    '14 colunas 9x14 de 3,20 m',
    '50 metros de baldrame 10x20',
    '15 sapatas 50x50 e 15 colunas 9x15 de 3 metros estribos a cada 20 cm',
    'estribo 20',
    'Quando entrega?',
    'Parcela em quantas vezes?',
    '10 colunas 9x14',
    '6 lambril, 6 tubo 50x30, 4 roldanas, 2 fechaduras',
    'quero 5 kg de arame e 10 barras de ferro 3/8',
    '10 sacos de cimento',
    '1',
    '3'
  ];

  // ------------------------------------------------------------------ estado
  function estadoInicial() {
    return {
      catalogo: clone(CATALOGO_PADRAO),
      config: clone(CONFIG_PADRAO),
      seq: 287306,
      sessao: Bot.novaSessao(),
      mensagens: [],
      orcamentos: clone(HISTORICO_EXEMPLO),
      atendimentos: [],
      naoEntendidos: [],
      aba: 'resumo',
      aberto: null
    };
  }
  let S;
  try { S = JSON.parse(localStorage.getItem(CHAVE)) || estadoInicial(); } catch { S = estadoInicial(); }
  const salvar = () => localStorage.setItem(CHAVE, JSON.stringify(S));

  function aviso(txt) {
    const el = $('#aviso');
    el.textContent = txt; el.hidden = false;
    clearTimeout(aviso.t); aviso.t = setTimeout(() => { el.hidden = true; }, 3200);
  }

  // ------------------------------------------------------------------ WhatsApp
  const ICONE_TICK = '<svg viewBox="0 0 24 24" aria-label="lida"><path d="M1.5 12.5l4 4 9-9"/><path d="M9.5 16.5l9-9"/></svg>';
  const formatarWA = (t) => esc(t)
    .replace(/\*([^*\n]+)\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])_([^_\n]+)_/g, '$1<em>$2</em>')
    .replace(/\n/g, '<br>');

  function bolhaHTML(m) {
    const autor = m.de === 'atendente' ? '<span class="autor">Ester · atendente</span>' : '';
    const tick = m.de === 'cliente' ? ICONE_TICK : '';
    return `<div class="bolha ${m.de}">${autor}${formatarWA(m.texto)}<span class="meta">${m.hora}${tick}</span></div>`;
  }

  function renderMensagens() {
    const box = $('#msgs');
    const inicio = '<div class="dia">HOJE</div>';
    box.innerHTML = inicio + (S.mensagens.length ? S.mensagens.map(bolhaHTML).join('') :
      '<div class="dia">Mande uma mensagem como se fosse um cliente da JC. Use as sugestões abaixo para testar.</div>');
    box.scrollTop = box.scrollHeight;
  }

  function adicionarMensagem(de, texto) {
    const m = { de, texto, hora: hora(), ts: Date.now() };
    S.mensagens.push(m);
    const box = $('#msgs');
    box.querySelector('.dia + .dia')?.remove();
    box.insertAdjacentHTML('beforeend', bolhaHTML(m));
    box.scrollTop = box.scrollHeight;
    return m;
  }

  let ocupado = false;
  function enviarCliente(texto) {
    texto = texto.trim();
    if (!texto || ocupado) return;
    const m = adicionarMensagem('cliente', texto);
    const r = Bot.processar(S, texto);
    tratarEventos(r.eventos, m.ts);
    salvar();
    if (!r.respostas.length) { renderPainel(); return; }

    ocupado = true;
    const box = $('#msgs');
    $('#wa-status').textContent = 'digitando…';
    box.insertAdjacentHTML('beforeend', '<div class="digitando" id="digitando"><i></i><i></i><i></i></div>');
    box.scrollTop = box.scrollHeight;
    const atraso = 700 + Math.min(900, r.respostas.join('').length * 2);
    setTimeout(() => {
      $('#digitando')?.remove();
      $('#wa-status').textContent = 'online';
      r.respostas.forEach((txt) => adicionarMensagem('robo', txt));
      // tempo de resposta real medido (inclui o "digitando")
      const ev = r.eventos.find((e) => e.tipo === 'orcamento');
      if (ev && !S.config.copiloto) {
        const o = S.orcamentos.find((x) => x.numero === ev.numero);
        if (o) o.tempoResposta = (Date.now() - m.ts) / 1000;
      }
      ocupado = false;
      salvar(); renderPainel();
    }, atraso);
  }

  // ------------------------------------------------------------------ eventos do robô -> painel
  function resumoItens(calc) {
    const partes = calc.linhas.map((l) => `${String(l.qtd).replace('.', ',')} ${l.descricao.split(' · ')[0].toLowerCase()}`);
    if (calc.semPreco.length) partes.push(`+ ${calc.semPreco.length} sem preço`);
    return partes.join(', ');
  }

  function tratarEventos(eventos, tsCliente) {
    for (const e of eventos) {
      if (e.tipo === 'orcamento') {
        let o = S.orcamentos.find((x) => x.numero === e.numero);
        const dados = {
          numero: e.numero, cliente: 'Você (teste)', quando: agoraTxt(),
          resumo: resumoItens(e.calc), linhas: e.calc.linhas, semPreco: e.calc.semPreco,
          total: e.calc.subtotal, totalVista: e.calc.totalVista, texto: e.texto,
          status: S.config.copiloto ? 'Aguardando aprovação' : 'Enviado',
          tempoResposta: S.config.copiloto ? null : 1, historico: false, ts: tsCliente
        };
        if (o) Object.assign(o, dados); else S.orcamentos.unshift(dados);
      }
      if (e.tipo === 'fechar') {
        const o = S.orcamentos.find((x) => x.numero === e.numero);
        if (o) o.status = 'Fechado';
        aviso(`Pedido do orçamento nº ${e.numero} fechado! Aparece no painel do dono.`);
      }
      if (e.tipo === 'atendente') {
        S.atendimentos.unshift({ id: Date.now(), numero: e.numero, motivo: e.motivo, quando: agoraTxt(), resolvido: false });
        const o = e.numero && S.orcamentos.find((x) => x.numero === e.numero);
        if (o && o.status !== 'Fechado') o.status = 'Com atendente';
        aviso('O cliente foi passado para um atendente. Veja no painel do dono.');
      }
      if (e.tipo === 'naoEntendido') S.naoEntendidos.unshift({ texto: e.texto, quando: agoraTxt() });
    }
  }

  // ------------------------------------------------------------------ painel
  const CLASSE_STATUS = { 'Enviado': 'st-enviado', 'Fechado': 'st-fechado', 'Aguardando aprovação': 'st-aguardando', 'Com atendente': 'st-atendente', 'Perdido': 'st-perdido' };
  const etiqueta = (st) => `<span class="etiqueta ${CLASSE_STATUS[st] || ''}">${esc(st)}</span>`;
  const fmtTempo = (s) => s == null ? '—' : s < 60 ? `${s.toFixed(1).replace('.', ',')} s` : `${Math.round(s / 60)} min`;

  function pendencias() {
    return S.orcamentos.filter((o) => o.status === 'Aguardando aprovação').length + S.atendimentos.filter((a) => !a.resolvido).length;
  }

  function vistaResumo() {
    const teste = S.orcamentos.filter((o) => !o.historico);
    const hist = S.orcamentos.filter((o) => o.historico);
    const valor = teste.reduce((s, o) => s + o.total, 0);
    const fechados = teste.filter((o) => o.status === 'Fechado');
    const tempos = teste.map((o) => o.tempoResposta).filter((t) => t != null);
    const tMedio = tempos.length ? tempos.reduce((a, b) => a + b, 0) / tempos.length : null;
    const tHist = hist.reduce((a, o) => a + o.tempoResposta, 0) / (hist.length || 1);

    // ranking de produtos
    const rank = {};
    teste.forEach((o) => (o.linhas || []).forEach((l) => {
      const nome = l.descricao.split(' · ').slice(0, 2).join(' · ');
      rank[nome] = (rank[nome] || 0) + l.total;
    }));
    const top = Object.entries(rank).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const max = top.length ? top[0][1] : 1;

    const atencao = atencaoHTML();
    return `
      <h2>Resumo de hoje</h2>
      <p class="lead">O que o robô fez no WhatsApp da JC. Faça pedidos na conversa ao lado e veja os números mudarem.</p>
      <dl class="indicadores">
        <div class="indicador"><dt>Orçamentos feitos</dt><dd>${teste.length}<small>${hist.length} de exemplo nos prints</small></dd></div>
        <div class="indicador"><dt>Valor orçado</dt><dd class="num">${brl(valor)}<small>soma dos orçamentos</small></dd></div>
        <div class="indicador"><dt>Pedidos fechados</dt><dd>${fechados.length}<small>${teste.length ? Math.round(fechados.length / teste.length * 100) : 0}% de conversão</small></dd></div>
        <div class="indicador"><dt>Tempo de resposta</dt><dd>${fmtTempo(tMedio)}<small class="${tMedio != null ? 'bom' : ''}">antes: ${fmtTempo(tHist)} em média</small></dd></div>
      </dl>
      <div class="duas-colunas">
        <div>
          <h3>Precisam de você</h3>
          ${atencao || '<ul class="lista"><li class="vazio">Nada pendente. O robô está dando conta sozinho.</li></ul>'}
        </div>
        <div>
          <h3>Produtos mais orçados</h3>
          <ul class="lista">${top.length ? top.map(([n, v]) => `
            <li><div class="barra-ranking"><span>${esc(n)}</span><i style="width:${Math.max(8, v / max * 100)}%"></i></div><strong class="num">${brl(v)}</strong></li>`).join('')
            : '<li class="vazio">Ainda sem orçamentos de teste.</li>'}</ul>
          <h3>Mensagens que o robô não entendeu</h3>
          <ul class="lista">${S.naoEntendidos.length ? S.naoEntendidos.slice(0, 5).map((n) => `<li><span>“${esc(n.texto)}”</span></li>`).join('')
            : '<li class="vazio">Nenhuma até agora. Esta lista ajuda a melhorar o robô toda semana.</li>'}</ul>
        </div>
      </div>`;
  }

  function atencaoHTML() {
    const aguardando = S.orcamentos.filter((o) => o.status === 'Aguardando aprovação');
    const abertos = S.atendimentos.filter((a) => !a.resolvido);
    return aguardando.map((o) => `
      <div class="atencao">
        <strong>Orçamento nº ${o.numero} aguardando sua aprovação</strong>
        <p>${esc(o.resumo)} · <span class="num">${brl(o.total)}</span></p>
        <div class="acoes">
          <button class="btn btn-amarelo btn-pequeno" data-acao="aprovar" data-num="${o.numero}">Aprovar e enviar</button>
          <button class="btn btn-pequeno" data-acao="ver" data-num="${o.numero}">Ver detalhes</button>
        </div>
      </div>`).join('') + abertos.map((a) => `
      <div class="atencao vermelho">
        <strong>Cliente pediu atendimento humano${a.numero ? ` · orç. nº ${a.numero}` : ''}</strong>
        <p>${esc(a.motivo)} · ${esc(a.quando)}</p>
        <form class="responder" data-acao="responder" data-id="${a.id}">
          <input type="text" placeholder="Responder como atendente…" aria-label="Resposta do atendente">
          <button class="btn btn-primario btn-pequeno" type="submit">Enviar</button>
        </form>
        <div class="acoes" style="margin-top:8px">
          <button class="btn btn-pequeno" data-acao="devolver" data-id="${a.id}">Devolver para o robô</button>
        </div>
      </div>`).join('');
  }

  function vistaOrcamentos() {
    const linhas = S.orcamentos.map((o) => {
      const aberto = S.aberto === o.numero;
      const det = aberto ? `
        <tr class="detalhe"><td colspan="6">
          ${o.linhas ? `<table class="itens-orc">${o.linhas.map((l) => `
            <tr><td>${String(l.qtd).replace('.', ',')} ${l.unidade}</td><td>${esc(l.descricao)}</td><td class="dir num">${brl(l.unit)}</td><td class="dir num"><strong>${brl(l.total)}</strong></td></tr>`).join('')}
            ${o.semPreco?.length ? `<tr><td colspan="4" style="color:var(--vermelho)">Sem preço cadastrado: ${esc(o.semPreco.join('; '))}</td></tr>` : ''}
            <tr><td colspan="3" class="dir">À vista / PIX</td><td class="dir num"><strong>${brl(o.totalVista)}</strong></td></tr>
          </table>` : `<p class="lead" style="margin:8px 0">Orçamento real tirado dos prints do WhatsApp (feito à mão pela equipe, resposta em ${fmtTempo(o.tempoResposta)}).</p>`}
          <div class="acoes">
            ${o.status === 'Aguardando aprovação' ? `<button class="btn btn-amarelo btn-pequeno" data-acao="aprovar" data-num="${o.numero}">Aprovar e enviar</button>` : ''}
            ${o.status !== 'Fechado' ? `<button class="btn btn-pequeno" data-acao="status" data-st="Fechado" data-num="${o.numero}">Marcar como fechado</button>` : ''}
            ${o.status !== 'Perdido' && o.status !== 'Fechado' ? `<button class="btn btn-pequeno" data-acao="status" data-st="Perdido" data-num="${o.numero}">Marcar como perdido</button>` : ''}
          </div>
        </td></tr>` : '';
      return `
        <tr class="clicavel ${aberto ? 'aberto' : ''}" data-acao="ver" data-num="${o.numero}" tabindex="0">
          <td class="num"><strong>${o.numero}</strong></td>
          <td>${esc(o.resumo)}<br><small style="color:var(--tinta-2)">${esc(o.cliente)}</small></td>
          <td class="col-opcional num">${esc(o.quando)}</td>
          <td class="col-opcional">${fmtTempo(o.tempoResposta)}</td>
          <td class="dir num"><strong>${brl(o.total)}</strong></td>
          <td>${etiqueta(o.status)}</td>
        </tr>${det}`;
    }).join('');
    return `
      <h2>Orçamentos</h2>
      <p class="lead">Tudo o que foi orçado pelo WhatsApp, com o status de cada um. Clique numa linha para ver os itens.</p>
      ${atencaoHTML()}
      <table>
        <thead><tr><th>Nº</th><th>Itens</th><th class="col-opcional">Quando</th><th class="col-opcional">Resposta</th><th class="dir">Total</th><th>Status</th></tr></thead>
        <tbody>${linhas}</tbody>
      </table>`;
  }

  const NOMES_CAT = { coluna: 'Colunas (preço por metro)', baldrame: 'Baldrames (preço por metro)', sapata: 'Sapatas', barra: 'Vergalhão em barra', arame: 'Arame', diverso: 'Serralheria e outros' };
  function nomeProduto(p) {
    if (p.cat === 'coluna' || p.cat === 'baldrame') return `${p.cat === 'coluna' ? 'Coluna' : 'Baldrame'} ${p.secao} · 4F 10 mm · estribo 4,2 c/${p.esp}`;
    if (p.cat === 'sapata') return `Sapata ${p.secao}`;
    return p.nome;
  }

  function vistaPrecos() {
    let cat = '';
    const linhas = S.catalogo.map((p, i) => {
      const titulo = p.cat !== cat ? `<tr class="cat-titulo"><td colspan="4">${NOMES_CAT[p.cat]}</td></tr>` : '';
      cat = p.cat;
      const valor = p.precoMetro ?? p.preco;
      const un = p.precoMetro != null ? 'por metro' : `por ${p.unidade}`;
      const fonte = p.fonte === 'print' ? `<span class="fonte-print" title="${esc(p.obs || '')}">Do print</span>` : '<span class="fonte-est">Estimado</span>';
      return `${titulo}<tr>
        <td>${esc(nomeProduto(p))}</td>
        <td class="col-opcional">${fonte}</td>
        <td class="dir"><input class="input-preco" type="number" step="0.001" min="0" value="${valor}" data-preco="${i}" aria-label="Preço de ${esc(nomeProduto(p))}"></td>
        <td style="color:var(--tinta-2);font-size:13px">${un}</td>
      </tr>`;
    }).join('');
    return `
      <h2>Tabela de preços</h2>
      <p class="lead">O robô só usa estes valores. Mudou o preço do aço? Ajuste aqui e o próximo orçamento já sai com o valor novo. Na versão final, dá para importar direto do Sistema Horus.</p>
      <form class="reajuste" id="form-reajuste">
        <div class="campo"><label for="reaj-pct">Reajuste em massa (%)</label><input id="reaj-pct" type="number" step="0.1" value="5"></div>
        <div class="campo"><label for="reaj-cat">Aplicar em</label>
          <select id="reaj-cat"><option value="todos">Todos os produtos</option>${Object.entries(NOMES_CAT).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
        </div>
        <button class="btn btn-primario" type="submit">Aplicar reajuste</button>
      </form>
      <table>
        <thead><tr><th>Produto</th><th class="col-opcional">Origem do preço</th><th class="dir">Preço (R$)</th><th></th></tr></thead>
        <tbody>${linhas}</tbody>
      </table>`;
  }

  function vistaConfig() {
    const c = S.config;
    return `
      <h2>Configurações da loja</h2>
      <p class="lead">Regras que o robô usa para responder. O dono ou a gerente pode mudar a qualquer momento, sem precisar de programador.</p>
      <form id="form-config">
        <div class="campos">
          <div class="campo"><label for="cf-entrega">Próxima data de entrega</label><input id="cf-entrega" name="proximaEntrega" value="${esc(c.proximaEntrega)}"><div class="ajuda">O robô responde "quando entrega?" com esta data.</div></div>
          <div class="campo"><label for="cf-desc">Desconto à vista / PIX (%)</label><input id="cf-desc" name="descontoVista" type="number" step="0.5" min="0" value="${c.descontoVista}"></div>
          <div class="campo"><label for="cf-val">Validade do orçamento (dias)</label><input id="cf-val" name="validadeDias" type="number" min="1" value="${c.validadeDias}"></div>
          <div class="campo"><label for="cf-esp">Estribo padrão (quando o cliente não fala)</label>
            <select id="cf-esp" name="espPadrao">${[15, 20, 25].map((v) => `<option value="${v}" ${c.espPadrao === v ? 'selected' : ''}>a cada ${v} cm</option>`).join('')}</select></div>
          <div class="campo largo"><label for="cf-parc">Condições de pagamento</label><input id="cf-parc" name="parcelamento" value="${esc(c.parcelamento)}"></div>
          <div class="campo largo"><label for="cf-hor">Horário de atendimento</label><input id="cf-hor" name="horario" value="${esc(c.horario)}"></div>
        </div>
        <label class="interruptor">
          <input type="checkbox" name="copiloto" ${c.copiloto ? 'checked' : ''}>
          <span><strong>Modo copiloto: um atendente aprova antes de enviar</strong>O robô monta o orçamento e ele fica esperando aprovação aqui no painel. Recomendado nas primeiras semanas do piloto.</span>
        </label>
        <div class="acoes" style="margin-top:20px"><button class="btn btn-primario" type="submit">Salvar configurações</button></div>
      </form>`;
  }

  function renderPainel() {
    const vistas = { resumo: vistaResumo, orcamentos: vistaOrcamentos, precos: vistaPrecos, config: vistaConfig };
    const pos = $('#vista').scrollTop;
    $('#vista').innerHTML = vistas[S.aba]();
    $('#vista').scrollTop = pos;
    document.querySelectorAll('.abas [data-aba]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.aba === S.aba)));
    const n = pendencias();
    const cont = $('#cont-atencao');
    cont.hidden = !n; cont.textContent = n;
  }

  // ------------------------------------------------------------------ ações
  function aprovar(numero) {
    const o = S.orcamentos.find((x) => x.numero === numero);
    if (!o) return;
    o.status = 'Enviado';
    o.tempoResposta = (Date.now() - (o.ts || Date.now())) / 1000;
    adicionarMensagem('robo', o.texto);
    salvar(); renderPainel();
    aviso(`Orçamento nº ${numero} aprovado e enviado ao cliente.`);
  }

  document.addEventListener('click', (ev) => {
    const alvo = ev.target.closest('[data-acao]');
    if (!alvo || alvo.tagName === 'FORM') return;
    const num = Number(alvo.dataset.num);
    const acao = alvo.dataset.acao;
    if (acao === 'aprovar') { ev.stopPropagation(); aprovar(num); }
    if (acao === 'ver') { S.aba = 'orcamentos'; S.aberto = S.aberto === num ? null : num; renderPainel(); }
    if (acao === 'status') {
      const o = S.orcamentos.find((x) => x.numero === num);
      if (o) { o.status = alvo.dataset.st; salvar(); renderPainel(); }
    }
    if (acao === 'devolver') {
      const a = S.atendimentos.find((x) => x.id === Number(alvo.dataset.id));
      if (a) a.resolvido = true;
      S.sessao.comAtendente = false;
      salvar(); renderPainel();
      aviso('Conversa devolvida para o robô.');
    }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.matches('tr.clicavel')) ev.target.click();
  });

  document.addEventListener('submit', (ev) => {
    const f = ev.target;
    if (f.id === 'form-msg') {
      ev.preventDefault();
      const campo = $('#campo-msg');
      enviarCliente(campo.value); campo.value = ''; campo.focus();
    }
    if (f.dataset.acao === 'responder') {
      ev.preventDefault();
      const txt = f.querySelector('input').value.trim();
      if (!txt) return;
      adicionarMensagem('atendente', txt);
      f.querySelector('input').value = '';
      salvar();
      aviso('Mensagem enviada ao cliente como atendente.');
    }
    if (f.id === 'form-reajuste') {
      ev.preventDefault();
      const pct = parseFloat($('#reaj-pct').value) || 0;
      const cat = $('#reaj-cat').value;
      let n = 0;
      S.catalogo.forEach((p) => {
        if (cat !== 'todos' && p.cat !== cat) return;
        if (p.precoMetro != null) p.precoMetro = Math.round(p.precoMetro * (1 + pct / 100) * 1000) / 1000;
        else p.preco = Motor.r2(p.preco * (1 + pct / 100));
        n++;
      });
      salvar(); renderPainel();
      aviso(`Reajuste de ${String(pct).replace('.', ',')}% aplicado em ${n} produtos.`);
    }
    if (f.id === 'form-config') {
      ev.preventDefault();
      const d = new FormData(f);
      Object.assign(S.config, {
        proximaEntrega: d.get('proximaEntrega').trim() || S.config.proximaEntrega,
        descontoVista: parseFloat(d.get('descontoVista')) || 0,
        validadeDias: parseInt(d.get('validadeDias'), 10) || 1,
        espPadrao: parseInt(d.get('espPadrao'), 10),
        parcelamento: d.get('parcelamento').trim(),
        horario: d.get('horario').trim(),
        copiloto: d.get('copiloto') === 'on'
      });
      salvar(); renderPainel();
      aviso('Configurações salvas. O robô já está usando as regras novas.');
    }
  });

  document.addEventListener('change', (ev) => {
    const i = ev.target.dataset?.preco;
    if (i == null) return;
    const p = S.catalogo[Number(i)];
    const v = parseFloat(ev.target.value);
    if (!(v >= 0)) { ev.target.value = p.precoMetro ?? p.preco; return; }
    if (p.precoMetro != null) p.precoMetro = v; else p.preco = v;
    salvar();
    aviso(`Preço atualizado: ${nomeProduto(p)}.`);
  });

  document.querySelectorAll('.abas [data-aba]').forEach((b) => b.addEventListener('click', () => { S.aba = b.dataset.aba; salvar(); renderPainel(); $('#vista').scrollTop = 0; }));
  document.querySelectorAll('.alternar [data-visao]').forEach((b) => b.addEventListener('click', () => {
    document.querySelector('.palco').dataset.visao = b.dataset.visao;
    document.querySelectorAll('.alternar [data-visao]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    if (b.dataset.visao === 'dono') renderPainel();
  }));

  $('#btn-audio').addEventListener('click', () => aviso('Na versão com IA (Gemini), o cliente pode mandar áudio e o robô entende igual texto.'));
  $('#btn-reiniciar').addEventListener('click', () => {
    if (!confirm('Apagar a conversa e os orçamentos de teste e voltar os preços ao original?')) return;
    S = estadoInicial(); salvar(); renderMensagens(); renderPainel();
    aviso('Demo reiniciada.');
  });

  $('#sugestoes').innerHTML = SUGESTOES.map((s) => `<button type="button" class="chip">${esc(s)}</button>`).join('');
  $('#sugestoes').addEventListener('click', (ev) => {
    const b = ev.target.closest('.chip');
    if (b) enviarCliente(b.textContent);
  });

  renderMensagens();
  renderPainel();

  // Modo apresentação: abra index.html#roteiro para ver uma conversa tocando sozinha.
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.has('aba')) { S.aba = hash.get('aba'); renderPainel(); }
  if (hash.has('dono')) document.querySelector('.alternar [data-visao="dono"]').click();
  if (hash.has('roteiro')) {
    S = estadoInicial();
    if (hash.has('aba')) S.aba = hash.get('aba');
    renderMensagens(); renderPainel();
    const roteiro = ['Bom dia', '14 colunas 9x14 de 3,20 m', 'Quando entrega?', '2 sapatas 50x50', 'estribo 20', '1'];
    let i = 0;
    const passo = () => {
      if (ocupado) return setTimeout(passo, 300);
      if (i < roteiro.length) { enviarCliente(roteiro[i++]); setTimeout(passo, 2200); }
    };
    setTimeout(passo, 600);
  }
})();
