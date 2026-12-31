'use strict';
/*
 * OrçaMetal — Resumo Semanal Executivo (Vercel Cron segunda-feira 08h BRT / disparo manual).
 *
 * Autorização (fail-closed):
 * - Authorization: Bearer <CRON_SECRET> (comparado com timingSafeEqual), OU
 * - Sessão de login HttpOnly com role='superadmin' (+ CSRF em POST).
 */
const DB = require('../lib/supabase.js');
const Auth = require('../lib/auth.js');
const WA = require('../lib/whatsappService.js');

async function autorizarRequisicao(req, res) {
  const cronSecret = String(process.env.CRON_SECRET || '').trim();
  const authHeader = String(req.headers?.authorization || '').trim();

  if (cronSecret && authHeader.startsWith('Bearer ')) {
    const tokenRecebido = authHeader.slice(7).trim();
    if (tokenRecebido && Auth.compararSeguro(tokenRecebido, cronSecret)) {
      return { ok: true, via: 'cron' };
    }
  }

  const hasCookie = String(req.headers?.cookie || '').includes(`${Auth.COOKIE_NAME}=`);
  if (!hasCookie) {
    return { ok: false, status: 401, erro: 'Não autorizado.' };
  }

  const check = await Auth.exigirAutenticacaoAsync(req, res, DB);
  if (check.configErro || check.servicoIndisponivel) {
    return { ok: false, status: 503, erro: 'Serviço de autenticação indisponível.' };
  }
  if (!check.ok || check.usuario?.role !== 'superadmin') {
    return { ok: false, status: 401, erro: 'Não autorizado.' };
  }

  if (req.method === 'POST' && !Auth.validarCsrf(req)) {
    return { ok: false, status: 403, erro: 'Origem da requisição não permitida.' };
  }

  return { ok: true, via: 'sessao', usuario: check.usuario };
}

function brl(v) {
  return (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function obterSegundaFeiraRef(data = new Date()) {
  const br = new Date(data.getTime() - 3 * 60 * 60 * 1000);
  const dia = br.getUTCDay();
  const offset = dia === 0 ? -6 : 1 - dia;
  br.setUTCDate(br.getUTCDate() + offset);
  return br.toISOString().slice(0, 10);
}

function formatarMensagemResumo(loja, m) {
  const topItem = m.itemMaisCotado
    ? `${m.itemMaisCotado.nome} (${m.itemMaisCotado.qtd}x)`
    : 'Sem itens cotados no período';

  const horasFmt = String(Number(m.horasEconomizadas || 0).toFixed(1)).replace('.', ',');

  return [
    `📊 *Resumo Semanal — ${loja.nome}*`,
    `Período: ${m.periodoInicio} a ${m.periodoFim}`,
    '',
    `• Orçamentos gerados: *${m.orcamentosGerados}*`,
    `• Prontos / enviados: *${m.orcamentosProntos}*`,
    `• Fechados: *${m.fechados}*`,
    `• Handoff (atendente): *${m.handoffs}*`,
    `• Horas economizadas: *${horasFmt} h* _(estim. 12 min/orç.)_`,
    `• Volume cotado: *${brl(m.volumeCotado)}*`,
    `• Item mais cotado: *${topItem}*`,
    '',
    '_Enviado automaticamente toda segunda-feira às 08h pelo OrçaMetal._'
  ].join('\n');
}

module.exports = async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) {
    return res.status(405).json({ erro: 'Método não permitido.' });
  }

  const auth = await autorizarRequisicao(req, res);
  if (!auth.ok) {
    return res.status(auth.status || 401).json({ erro: auth.erro || 'Não autorizado.' });
  }

  const isPreview = req.method === 'GET' && String(req.query?.preview || '') === '1';

  try {
    const body = req.method === 'POST'
      ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}))
      : {};

    const lojaIdAlvo = req.query?.loja_id || body.loja_id || null;
    const forcar = Boolean(body.forcar || req.query?.forcar === '1');
    const semanaRef = obterSegundaFeiraRef();

    if (isPreview) {
      const loja = lojaIdAlvo ? await DB.obterLoja({ id: lojaIdAlvo }) : await DB.obterLoja();
      if (!loja) return res.status(404).json({ erro: 'Loja não encontrada.' });
      const metricas = await DB.obterMetricasSemanais(loja.id, 7);
      const mensagem = formatarMensagemResumo(loja, metricas);
      return res.status(200).json({
        ok: true,
        preview: true,
        semanaRef,
        loja: { id: loja.id, slug: loja.slug, nome: loja.nome, donoWhatsapp: loja.dono_whatsapp || '' },
        metricas,
        mensagem
      });
    }

    const lojas = lojaIdAlvo
      ? [await DB.obterLoja({ id: lojaIdAlvo })].filter(Boolean)
      : (await DB.listarLojas()).filter((l) => l.ativo !== false);

    if (!lojas.length) {
      return res.status(404).json({ erro: 'Nenhuma loja ativa encontrada.' });
    }

    const resultados = [];
    for (const loja of lojas) {
      const destino = String(loja.dono_whatsapp || process.env.DONO_WHATSAPP || '').replace(/\D/g, '');
      if (!destino) {
        resultados.push({ loja: loja.nome, status: 'ignorado', motivo: 'Sem telefone do dono configurado.' });
        continue;
      }

      if (!forcar) {
        const jaEnviou = await DB.jaEnviouResumoSemana(loja.id, semanaRef);
        if (jaEnviou) {
          resultados.push({ loja: loja.nome, status: 'ignorado', motivo: `Resumo da semana ${semanaRef} já enviado.` });
          continue;
        }
      }

      const metricas = await DB.obterMetricasSemanais(loja.id, 7);
      const mensagem = formatarMensagemResumo(loja, metricas);

      try {
        await WA.enviarTexto(destino, mensagem, loja);
        await DB.registrarResumoSemanal(loja.id, {
          semana_ref: semanaRef,
          destinatario: destino,
          metricas,
          status: 'enviado'
        });
        resultados.push({ loja: loja.nome, status: 'enviado', metricas });
      } catch (err) {
        console.error('Erro ao enviar resumo semanal:', err.message);
        await DB.registrarResumoSemanal(loja.id, {
          semana_ref: semanaRef,
          destinatario: destino,
          metricas,
          status: 'erro',
          erro: 'Falha no envio ao provedor de WhatsApp.'
        });
        resultados.push({ loja: loja.nome, status: 'erro', erro: 'Falha no envio.' });
      }
    }

    return res.status(200).json({ ok: true, semanaRef, resultados });
  } catch (err) {
    console.error('Erro em /api/resumo-semanal:', err.message);
    return res.status(500).json({ erro: 'Erro interno ao processar resumo semanal.' });
  }
};
