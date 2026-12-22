'use strict';

const { lerPost, emailValido, linha, escaparHtml } = require('../lib/protecao');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const body = lerPost(req, res, 'contato', 5, 10 * 60 * 1000);
  if (!body) return undefined;

  // Campo invisível para pessoas: só robôs preenchem. Responde "ok" para não ensinar o robô.
  if (body.website) return res.status(200).json({ ok: true });

  const nome = linha(body.nome, 100);
  const email = linha(body.email, 160);
  const assunto = linha(body.assunto || 'Contato pelo site', 140);
  const mensagem = String(body.mensagem || '').trim().slice(0, 1500);
  if (!nome || !email || !mensagem) return res.status(400).json({ error: 'Campos obrigatórios ausentes' });
  if (!emailValido(email)) return res.status(400).json({ error: 'E-mail inválido' });

  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.NOTIFICATION_EMAIL;
  const from = process.env.EMAIL_FROM || 'QualProcessador <contato@qualprocessador.com>';
  if (!apiKey || !to) return res.status(503).json({ error: 'E-mail ainda não configurado' });

  try {
    const html = `<p><strong>Nome:</strong> ${escaparHtml(nome)}</p><p><strong>E-mail:</strong> ${escaparHtml(email)}</p><p>${escaparHtml(mensagem).replace(/\r?\n/g, '<br>')}</p>`;
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], reply_to: email, subject: `[QualProcessador] ${assunto}`, html }),
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error(`Resend respondeu ${response.status}`);
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('contact:', error.message);
    return res.status(502).json({ error: 'Não foi possível enviar' });
  }
};
