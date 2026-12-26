'use strict';
/*
 * FerroFlow — Biblioteca dos 5 Modelos One-Page parametrizados por JSON de loja.
 * Prontos para publicação estática na Vercel ou Cloudflare Pages (100% responsivo).
 */
const FerroFlowTemplates = (() => {
  const MODELOS = [
    { id: 'industrial-classico', nome: 'Industrial Clássico', desc: 'Hero escuro com grade metálica, chat IA e otimização Google.' },
    { id: 'catalogo-balcao', nome: 'Catálogo de Balcão', desc: 'Claro e direto com filtro por categoria e cotação item a item.' },
    { id: 'minimalista-arquitetonico', nome: 'Minimalista Arquitetônico', desc: 'Visual editorial pedra/grafite focado em alumínio e acabamento.' },
    { id: 'conversao-direta', nome: 'Conversão Direta', desc: 'Mini-montador de lista no topo que abre o WhatsApp pronto.' },
    { id: 'corporativo-b2b', nome: 'Corporativo B2B', desc: 'Institucional para construtoras, engenheiros e faturamento CNPJ.' }
  ];

  const WA_ICON = '<svg class="w-4 h-4 flex-shrink-0" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.52 3.48A11.86 11.86 0 0012.06 0C5.46 0 .1 5.36.1 11.96c0 2.1.55 4.16 1.6 5.97L0 24l6.24-1.64a11.92 11.92 0 005.82 1.49h.01c6.6 0 11.96-5.36 11.96-11.96 0-3.2-1.25-6.2-3.51-8.41z"/></svg>';

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function waLink(loja, msg) {
    const fone = String(loja.whatsapp || '5511930620698').replace(/\D/g, '');
    return `https://wa.me/${fone}?text=${encodeURIComponent(msg || `Olá! Vim pelo site da ${loja.nome} e gostaria de um orçamento.`)}`;
  }

  function headerComum(loja, bg = 'bg-white border-slate-200', txt = 'text-slate-900') {
    return `
      <header class="${bg} border-b">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-20 flex items-center justify-between gap-4">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-10 h-10 rounded-xl text-white flex items-center justify-center font-extrabold text-sm flex-shrink-0" style="background:${esc(loja.cores.primaria)}">
              ${esc(loja.sigla)}
            </div>
            <div class="truncate">
              <p class="text-base sm:text-lg font-extrabold tracking-tight leading-none ${txt}">${esc(loja.nome)}</p>
              <p class="text-[11px] sm:text-xs font-medium opacity-70 mt-1 ${txt}">${esc(loja.bairro)} · ${esc(loja.cidade)}</p>
            </div>
          </div>
          <a href="${waLink(loja)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-2 bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-xs sm:text-sm px-4 py-2.5 rounded-xl shadow-sm transition-colors">
            ${WA_ICON}<span class="hidden sm:inline">Orçamento no WhatsApp</span><span class="sm:hidden">WhatsApp</span>
          </a>
        </div>
      </header>`;
  }

  function footerComum(loja) {
    return `
      <footer class="text-white py-12" style="background:${esc(loja.cores.escura)}">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
          <div class="md:col-span-7 space-y-2.5">
            <p class="text-xl font-extrabold">${esc(loja.nome)}</p>
            <p class="text-sm text-slate-300 leading-relaxed">
              ${esc(loja.endereco)}<br/>
              WhatsApp: <strong class="text-white">${esc(loja.whatsappFormatado)}</strong><br/>
              Horário: ${esc(loja.horario)}
            </p>
          </div>
          <div class="md:col-span-5 flex flex-col sm:flex-row md:justify-end gap-3">
            <a href="${esc(loja.mapsUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center bg-white/10 hover:bg-white/20 border border-white/15 text-white font-semibold text-sm px-5 py-3 rounded-xl transition-colors">
              Abrir no Google Maps
            </a>
            <a href="${waLink(loja)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center gap-2 bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-sm px-5 py-3 rounded-xl transition-colors">
              ${WA_ICON}Falar no WhatsApp
            </a>
          </div>
        </div>
        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-8 pt-6 border-t border-white/10 text-xs text-slate-400 flex flex-col sm:flex-row justify-between gap-2">
          <span>© 2026 ${esc(loja.nome)} · Todos os direitos reservados.</span>
          <span>Site rápido criado com FerroFlow</span>
        </div>
      </footer>
      <a href="${waLink(loja)}" target="_blank" rel="noopener noreferrer" aria-label="Falar no WhatsApp" class="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-sm px-5 py-3.5 rounded-full shadow-2xl transition-colors">
        ${WA_ICON}<span class="hidden sm:inline">Orçamento</span>
      </a>`;
  }

  // Modelo 1: Industrial Clássico
  function renderIndustrialClassico(loja) {
    const gridStyle = `background-image:linear-gradient(to right,${loja.cores.grade} 1px,transparent 1px),linear-gradient(to bottom,${loja.cores.grade} 1px,transparent 1px);background-size:36px 36px;`;
    return `
      <div class="bg-[#F8FAFC] text-slate-900 min-h-screen flex flex-col">
        ${headerComum(loja)}
        <section class="relative text-white overflow-hidden" style="background:${esc(loja.cores.escura)}">
          <div class="absolute inset-0 pointer-events-none" style="${gridStyle}"></div>
          <div class="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div class="lg:col-span-7 space-y-6">
              <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-semibold text-white">
                ${esc(loja.avaliacaoGoogle)} · ${esc(loja.cidade)}
              </div>
              <h1 class="text-3xl sm:text-4xl lg:text-5xl font-extrabold leading-tight tracking-tight">${esc(loja.tagline)}</h1>
              <p class="text-slate-300 text-base sm:text-lg max-w-2xl leading-relaxed">${esc(loja.subtitulo)}</p>
              <div class="flex flex-col sm:flex-row gap-3 pt-2">
                <a href="${waLink(loja)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center gap-2 bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-sm sm:text-base px-6 py-3.5 rounded-xl shadow-lg transition-colors">
                  ${WA_ICON}Pedir orçamento no WhatsApp
                </a>
                <a href="${esc(loja.mapsUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center bg-white/10 hover:bg-white/20 border border-white/20 text-white font-semibold text-sm sm:text-base px-6 py-3.5 rounded-xl transition-colors">
                  Ver endereço no mapa
                </a>
              </div>
            </div>
            <div class="lg:col-span-5">
              <div class="bg-white/5 border border-white/15 rounded-2xl p-5 max-w-md mx-auto shadow-2xl">
                <div class="flex items-center justify-between pb-3 mb-3 border-b border-white/10">
                  <div class="flex items-center gap-3">
                    <div class="w-9 h-9 rounded-full bg-[#16A34A] text-white font-bold flex items-center justify-center text-xs">IA</div>
                    <div>
                      <p class="text-sm font-bold text-white leading-none">${esc(loja.nomeCurto)}</p>
                      <p class="text-[11px] text-emerald-400 mt-1">Atendimento IA online</p>
                    </div>
                  </div>
                  <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/10 text-slate-200">${esc(loja.chatExemplo.tag)}</span>
                </div>
                <div class="space-y-3 text-xs sm:text-sm">
                  <div class="bg-slate-700/80 text-slate-100 rounded-2xl rounded-tl-sm px-3.5 py-2.5 max-w-[90%]">${esc(loja.chatExemplo.cliente)}</div>
                  <div class="bg-[#16A34A] text-white rounded-2xl rounded-tr-sm px-3.5 py-2.5 ml-auto max-w-[92%] leading-relaxed">
                    <p class="font-bold">${esc(loja.chatExemplo.botTitulo)}</p>
                    <p class="text-emerald-50 text-xs mt-1 whitespace-pre-line">${esc(loja.chatExemplo.botTexto)}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
          <div class="max-w-2xl mb-8">
            <h2 class="text-2xl sm:text-3xl font-extrabold text-slate-900">Linhas de produtos prontas para orçamento</h2>
            <p class="text-sm sm:text-base text-slate-600 mt-1.5">Clique em qualquer categoria para chamar direto no WhatsApp da ${esc(loja.nomeCurto)}.</p>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            ${loja.categorias.map((c) => `
              <div class="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col justify-between shadow-sm">
                <div>
                  <h3 class="text-lg font-extrabold text-slate-900">${esc(c.titulo)}</h3>
                  <p class="text-sm text-slate-600 mt-2 leading-relaxed">${esc(c.desc)}</p>
                </div>
                <a href="${waLink(loja, c.msg)}" target="_blank" rel="noopener noreferrer" class="mt-5 inline-flex items-center justify-center bg-slate-50 hover:bg-[#16A34A] text-slate-800 hover:text-white border border-slate-200 hover:border-[#16A34A] font-bold text-sm py-2.5 rounded-xl transition-colors">
                  Cotar no WhatsApp
                </a>
              </div>
            `).join('')}
          </div>
        </section>

        <section class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-14">
          <div class="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div class="lg:col-span-5 space-y-2">
              <span class="inline-flex px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-700">Google otimizado</span>
              <h3 class="text-xl font-extrabold text-slate-900">${esc(loja.googleAntesDepois.titulo)}</h3>
              <p class="text-sm text-slate-600 leading-relaxed">${esc(loja.googleAntesDepois.descricao)}</p>
            </div>
            <div class="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div class="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2">
                <p class="text-xs font-bold text-slate-500 uppercase">Como está hoje</p>
                <p class="font-extrabold text-slate-900">${esc(loja.nome)}</p>
                <p class="text-xs text-rose-600 font-semibold">${esc(loja.googleAntesDepois.alertaAntes)}</p>
              </div>
              <div class="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 space-y-2">
                <p class="text-xs font-bold text-emerald-800 uppercase">Depois (com site)</p>
                <p class="font-extrabold text-slate-900">${esc(loja.nome)}</p>
                <p class="text-xs text-emerald-700 font-bold">${esc(loja.googleAntesDepois.badge)} · Botão Site + WhatsApp</p>
              </div>
            </div>
          </div>
        </section>
        ${footerComum(loja)}
      </div>`;
  }

  // Modelo 2: Catálogo de Balcão (com filtro interativo)
  function renderCatalogoBalcao(loja) {
    const todosItens = [];
    loja.categorias.forEach((c) => (c.itens || []).forEach((it) => todosItens.push({ ...it, cat: c.titulo })));
    return `
      <div class="bg-[#F8FAFC] text-slate-900 min-h-screen flex flex-col">
        ${headerComum(loja)}
        <section class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-6">
          <div class="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div class="max-w-2xl space-y-2">
              <h1 class="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">Catálogo rápido — ${esc(loja.nome)}</h1>
              <p class="text-sm sm:text-base text-slate-600">Escolha os itens ou filtre por categoria. Cada produto já abre o WhatsApp com a mensagem pronta para orçamento.</p>
            </div>
            <input type="text" id="cb-search" oninput="window._ffFiltrarCatalogo()" placeholder="Buscar item (ex.: coluna, metalon, tela...)" class="w-full lg:w-80 px-4 py-3 rounded-xl border border-slate-300 text-sm outline-none focus:border-slate-900" />
          </div>
          <div class="flex flex-wrap gap-2 mt-4" id="cb-cats">
            <button type="button" onclick="window._ffFiltrarCat('Todas')" data-cat="Todas" class="cb-cat-btn px-3.5 py-2 rounded-xl text-xs font-bold bg-[#0F172A] text-white">Todas</button>
            ${loja.categorias.map((c) => `<button type="button" onclick="window._ffFiltrarCat('${esc(c.titulo)}')" data-cat="${esc(c.titulo)}" class="cb-cat-btn px-3.5 py-2 rounded-xl text-xs font-bold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100">${esc(c.titulo)}</button>`).join('')}
          </div>
        </section>

        <section class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-16 flex-1 w-full">
          <div id="cb-grid" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            ${todosItens.map((it) => `
              <div class="cb-item bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between gap-4" data-cat="${esc(it.cat)}" data-nome="${esc((it.nome + ' ' + it.cat).toLowerCase())}">
                <div>
                  <span class="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600">${esc(it.cat)}</span>
                  <h3 class="text-base font-extrabold text-slate-900 mt-2.5">${esc(it.nome)}</h3>
                  <p class="text-sm text-slate-500 mt-1">Ref.: <strong class="text-slate-900">${esc(it.precoRef)}</strong> / ${esc(it.unidade)}</p>
                </div>
                <a href="${waLink(loja, `Olá! Gostaria de cotar: ${it.nome} (${it.unidade}) na ${loja.nome}.`)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center gap-2 bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold py-2.5 rounded-xl transition-colors">
                  ${WA_ICON}Cotar este item
                </a>
              </div>
            `).join('')}
          </div>
        </section>
        ${footerComum(loja)}
      </div>`;
  }

  // Modelo 3: Minimalista Arquitetônico
  function renderMinimalista(loja) {
    return `
      <div class="bg-[#FAF9F6] text-[#1C1917] min-h-screen flex flex-col">
        ${headerComum(loja, 'bg-[#FAF9F6] border-stone-200', 'text-stone-900')}
        <section class="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-24 space-y-8">
          <p class="text-xs font-bold uppercase tracking-[0.18em] text-stone-500">${esc(loja.bairro)} · ${esc(loja.cidade)}</p>
          <h1 class="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.08] text-stone-900 max-w-4xl">
            Precisão em aço, alumínio e ferragens para quem exige acabamento.
          </h1>
          <p class="text-base sm:text-xl text-stone-600 max-w-2xl leading-relaxed">${esc(loja.subtitulo)}</p>
          <div class="flex flex-wrap gap-4 pt-2">
            <a href="${waLink(loja)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-2 bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-sm px-7 py-3.5 rounded-full transition-colors">
              ${WA_ICON}Solicitar orçamento rápido
            </a>
            <a href="#min-linhas" class="inline-flex items-center border border-stone-300 hover:border-stone-900 text-stone-900 font-semibold text-sm px-7 py-3.5 rounded-full transition-colors">
              Ver linhas de materiais
            </a>
          </div>
        </section>

        <section id="min-linhas" class="border-t border-stone-200 max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-14 w-full">
          <div class="divide-y divide-stone-200">
            ${loja.categorias.map((c, idx) => `
              <div class="py-7 grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                <div class="md:col-span-1 text-xs font-bold text-stone-400">0${idx + 1}</div>
                <div class="md:col-span-4 font-bold text-lg text-stone-900">${esc(c.titulo)}</div>
                <div class="md:col-span-5 text-sm text-stone-600">${esc(c.desc)}</div>
                <div class="md:col-span-2 md:text-right">
                  <a href="${waLink(loja, c.msg)}" target="_blank" rel="noopener noreferrer" class="text-xs font-bold text-stone-900 underline underline-offset-4 hover:text-[#16A34A]">Cotar →</a>
                </div>
              </div>
            `).join('')}
          </div>
        </section>
        ${footerComum(loja)}
      </div>`;
  }

  // Modelo 4: Conversão Direta (mini-montador de pedido para WhatsApp)
  function renderConversaoDireta(loja) {
    const listaRapida = [];
    loja.categorias.forEach((c) => (c.itens || []).slice(0, 2).forEach((it) => listaRapida.push(it)));
    return `
      <div class="bg-[#F8FAFC] text-slate-900 min-h-screen flex flex-col">
        ${headerComum(loja)}
        <section class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start flex-1 w-full">
          <div class="lg:col-span-5 space-y-6">
            <span class="inline-flex px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-[#16A34A] border border-emerald-200">Resposta rápida no WhatsApp</span>
            <h1 class="text-3xl sm:text-4xl font-extrabold text-slate-900 leading-tight">Monte sua lista aqui e receba o orçamento na hora.</h1>
            <p class="text-sm sm:text-base text-slate-600 leading-relaxed">${esc(loja.entregaInfo)} Marque os materiais ao lado ou escreva sua lista livremente e abra direto no WhatsApp da <strong>${esc(loja.nome)}</strong>.</p>
            <div class="space-y-3 pt-2">
              ${loja.diferenciais.map((d) => `
                <div class="flex items-start gap-3">
                  <span class="w-5 h-5 rounded-full bg-emerald-100 text-[#16A34A] font-bold text-xs flex items-center justify-center mt-0.5 flex-shrink-0">✓</span>
                  <div>
                    <p class="text-sm font-bold text-slate-900">${esc(d.titulo)}</p>
                    <p class="text-xs text-slate-600">${esc(d.desc)}</p>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>

          <div class="lg:col-span-7 bg-white rounded-3xl border border-slate-200 shadow-lg p-6 sm:p-8 space-y-5">
            <h2 class="text-lg font-extrabold text-slate-900">Montador rápido de orçamento</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              ${listaRapida.slice(0, 6).map((it, i) => `
                <label class="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 hover:border-slate-400 cursor-pointer bg-slate-50">
                  <input type="checkbox" class="cd-item mt-0.5 w-4 h-4 accent-[#16A34A]" value="${esc(it.nome)}" />
                  <span class="text-xs font-semibold text-slate-800">${esc(it.nome)}<span class="block text-[11px] font-normal text-slate-500">${esc(it.precoRef)} / ${esc(it.unidade)}</span></span>
                </label>
              `).join('')}
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1.5">Quantidades / medidas / outros itens</label>
              <textarea id="cd-extra" rows="3" placeholder="Ex.: 10 colunas 9x14 de 3,20 m e 5 kg de arame recozido" class="w-full px-4 py-3 rounded-xl border border-slate-300 text-sm outline-none focus:border-slate-900"></textarea>
            </div>
            <button type="button" onclick="window._ffEnviarListaCD('${esc(loja.whatsapp)}', '${esc(loja.nome)}')" class="w-full inline-flex items-center justify-center gap-2 bg-[#16A34A] hover:bg-[#15803D] text-white font-extrabold text-sm sm:text-base py-4 rounded-xl shadow-md transition-colors">
              ${WA_ICON}Enviar lista pronta para o WhatsApp
            </button>
          </div>
        </section>
        ${footerComum(loja)}
      </div>`;
  }

  // Modelo 5: Corporativo B2B
  function renderCorporativoB2B(loja) {
    return `
      <div class="bg-[#F8FAFC] text-slate-900 min-h-screen flex flex-col">
        ${headerComum(loja, 'bg-[#0B2545] border-slate-800', 'text-white')}
        <section class="bg-[#0B2545] text-white py-16 sm:py-20">
          <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div class="lg:col-span-7 space-y-5">
              <h1 class="text-3xl sm:text-4xl lg:text-5xl font-extrabold leading-tight">Fornecimento técnico de ferro e aço para obras, construtoras e indústria.</h1>
              <p class="text-slate-300 text-base sm:text-lg max-w-2xl">${esc(loja.subtitulo)}</p>
              <div class="flex flex-wrap gap-3 pt-2">
                <a href="${waLink(loja, `Olá! Sou comprador/engenheiro e gostaria de uma cotação B2B na ${loja.nome}.`)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-2 bg-[#16A34A] hover:bg-[#15803D] text-white font-bold text-sm px-6 py-3.5 rounded-xl transition-colors">
                  ${WA_ICON}Cotação para obras / CNPJ
                </a>
              </div>
            </div>
            <div class="lg:col-span-5 grid grid-cols-2 gap-3">
              <div class="bg-white/10 border border-white/15 rounded-2xl p-5"><p class="text-2xl font-extrabold">24h</p><p class="text-xs text-slate-300 mt-1">Atendimento p/ cotações</p></div>
              <div class="bg-white/10 border border-white/15 rounded-2xl p-5"><p class="text-2xl font-extrabold">CNPJ</p><p class="text-xs text-slate-300 mt-1">Faturamento sob análise</p></div>
              <div class="bg-white/10 border border-white/15 rounded-2xl p-5"><p class="text-2xl font-extrabold">CA-50</p><p class="text-xs text-slate-300 mt-1">Padrão estrutural</p></div>
              <div class="bg-white/10 border border-white/15 rounded-2xl p-5"><p class="text-2xl font-extrabold">Gru/SP</p><p class="text-xs text-slate-300 mt-1">Entrega programada</p></div>
            </div>
          </div>
        </section>

        <section class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 flex-1 w-full">
          <h2 class="text-2xl font-extrabold text-slate-900 mb-6">Escopo de fornecimento</h2>
          <div class="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div class="divide-y divide-slate-100">
              ${loja.categorias.map((c) => `
                <div class="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h3 class="text-base font-extrabold text-slate-900">${esc(c.titulo)}</h3>
                    <p class="text-sm text-slate-600 mt-0.5">${esc(c.desc)}</p>
                  </div>
                  <a href="${waLink(loja, c.msg)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center px-4 py-2 rounded-xl border border-slate-200 hover:bg-[#0B2545] hover:text-white text-xs font-bold text-slate-800 whitespace-nowrap transition-colors">
                    Solicitar cotação
                  </a>
                </div>
              `).join('')}
            </div>
          </div>
        </section>
        ${footerComum(loja)}
      </div>`;
  }

  function renderModelo(loja, modeloId) {
    if (!loja) return '';
    if (modeloId === 'catalogo-balcao') return renderCatalogoBalcao(loja);
    if (modeloId === 'minimalista-arquitetonico') return renderMinimalista(loja);
    if (modeloId === 'conversao-direta') return renderConversaoDireta(loja);
    if (modeloId === 'corporativo-b2b') return renderCorporativoB2B(loja);
    return renderIndustrialClassico(loja);
  }

  // Helpers interativos usados pelos templates 2 e 4
  if (typeof window !== 'undefined') {
    window._ffCatAtiva = 'Todas';
    window._ffFiltrarCat = function (cat) {
      window._ffCatAtiva = cat;
      document.querySelectorAll('.cb-cat-btn').forEach((b) => {
        const isAt = b.getAttribute('data-cat') === cat;
        b.className = isAt
          ? 'cb-cat-btn px-3.5 py-2 rounded-xl text-xs font-bold bg-[#0F172A] text-white'
          : 'cb-cat-btn px-3.5 py-2 rounded-xl text-xs font-bold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100';
      });
      window._ffFiltrarCatalogo();
    };
    window._ffFiltrarCatalogo = function () {
      const q = (document.getElementById('cb-search')?.value || '').toLowerCase();
      document.querySelectorAll('.cb-item').forEach((el) => {
        const cat = el.getAttribute('data-cat');
        const nome = el.getAttribute('data-nome') || '';
        const okCat = window._ffCatAtiva === 'Todas' || cat === window._ffCatAtiva;
        const okTxt = !q || nome.includes(q);
        el.style.display = (okCat && okTxt) ? '' : 'none';
      });
    };
    window._ffEnviarListaCD = function (fone, nomeLoja) {
      const marcados = Array.from(document.querySelectorAll('.cd-item:checked')).map((i) => '• ' + i.value);
      const extra = (document.getElementById('cd-extra')?.value || '').trim();
      const partes = [`Olá! Gostaria de um orçamento na *${nomeLoja}*:`];
      if (marcados.length) partes.push(marcados.join('\n'));
      if (extra) partes.push(extra);
      if (partes.length === 1) partes.push('Poderia me ajudar com um orçamento?');
      window.open(`https://wa.me/${String(fone).replace(/\D/g, '')}?text=${encodeURIComponent(partes.join('\n\n'))}`, '_blank', 'noopener');
    };
  }

  return { MODELOS, renderModelo };
})();
