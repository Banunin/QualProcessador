'use strict';

// Proteções das rotas que aceitam POST (contato e checkout).
const { BASE_URL } = require('./ai-utils');

const SITE_URL = String(process.env.SITE_URL || BASE_URL).trim().replace(/\/+$/, '');
const TAMANHO_MAXIMO = 10 * 1024;
const visitas = new Map();

function hostDe(url) {
  try { return new URL(url).host; } catch (_) { return ''; }
}

// Navegadores sempre enviam Origin em POST; outro site não consegue falsificar esse cabeçalho.
function mesmaOrigem(req) {
  const origem = hostDe(req.headers.origin);
  if (!origem) return false;
  return origem === hostDe(SITE_URL) || origem === hostDe(BASE_URL) || origem === String(req.headers.host || '');
}

function ipDe(req) {
  return String(req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0] || 'desconhecido').trim();
}

// Limite por instância da função: segura rajadas, mas não substitui o Firewall da Vercel.
function excedeuLimite(req, rota, maximo, janelaMs) {
  const agora = Date.now();
  if (visitas.size > 5000) {
    for (const [chave, item] of visitas) if (item.fim <= agora) visitas.delete(chave);
    if (visitas.size > 5000) visitas.clear();
  }
  const chave = `${rota}:${ipDe(req)}`;
  const item = visitas.get(chave);
  if (!item || item.fim <= agora) {
    visitas.set(chave, { total: 1, fim: agora + janelaMs });
    return false;
  }
  item.total += 1;
  return item.total > maximo;
}

// Devolve o corpo já validado ou null, caso em que a resposta de erro já foi enviada.
function lerPost(req, res, rota, maximo, janelaMs) {
  const recusar = (status, error) => { res.status(status).json({ error }); return null; };
  res.setHeader('Cache-Control', 'no-store');
  if (!mesmaOrigem(req)) return recusar(403, 'Origem não permitida');
  if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return recusar(415, 'Envie os dados em JSON');
  if (Number(req.headers['content-length'] || 0) > TAMANHO_MAXIMO) return recusar(413, 'Mensagem grande demais');
  if (excedeuLimite(req, rota, maximo, janelaMs)) {
    res.setHeader('Retry-After', String(Math.ceil(janelaMs / 1000)));
    return recusar(429, 'Muitas tentativas. Espere alguns minutos.');
  }
  let corpo;
  try { corpo = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch (_) { corpo = null; }
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return recusar(400, 'Dados inválidos');
  return corpo;
}

function emailValido(email) {
  return email.length <= 160 && /^[^\s@<>"',;:\\()[\]]+@[^\s@<>"',;:\\()[\]]+\.[^\s@<>"',;:\\()[\]]{2,}$/.test(email);
}

// Uma linha só: impede injeção de cabeçalhos em assunto e nome.
function linha(valor, limite) {
  return String(valor || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, limite);
}

function escaparHtml(valor) {
  return String(valor || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

module.exports = { SITE_URL, lerPost, emailValido, linha, escaparHtml };
