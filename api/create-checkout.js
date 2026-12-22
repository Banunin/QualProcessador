'use strict';

const { randomUUID } = require('crypto');
const { SITE_URL, lerPost, emailValido, linha } = require('../lib/protecao');

const PRODUCTS = {
  winformatkit_plus: { title: 'WinFormatKit Plus', priceCents: 1599 },
  winformatkit_pro: { title: 'WinFormatKit Pro', priceCents: 3099 }
};

function getHandle() {
  return String(process.env.INFINITEPAY_HANDLE || '')
    .trim()
    .replace(/^\$/, '');
}

const ALVOS = ['geral', 'qualprocessador', 'upscendra', 'winformatkit'];

module.exports = async (req, res) => {
  const handle = getHandle();

  // Diagnóstico seguro: permite confirmar pela URL se a variável chegou à Function,
  // sem revelar a InfiniteTag nem qualquer outro valor.
  if (req.method === 'GET') {
    return res.status(200).json({
      provider: 'InfinitePay',
      configured: Boolean(handle),
      environment: process.env.VERCEL_ENV || 'unknown'
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = lerPost(req, res, 'checkout', 10, 10 * 60 * 1000);
  if (!body) return undefined;

  if (!handle) {
    return res.status(503).json({
      error: 'INFINITEPAY_HANDLE não está disponível neste deployment.',
      code: 'INFINITEPAY_HANDLE_MISSING'
    });
  }

  try {
    let title;
    let priceCents;

    if (body.product === 'support') {
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount < 2 || amount > 10000) {
        return res.status(400).json({ error: 'Valor inválido', code: 'INVALID_AMOUNT' });
      }
      priceCents = Math.round(amount * 100);
      const target = ALVOS.includes(body.target) ? body.target : 'geral';
      title = `Apoio ao QualProcessador (${target})`;
    } else if (typeof body.product === 'string' && Object.hasOwn(PRODUCTS, body.product)) {
      ({ title, priceCents } = PRODUCTS[body.product]);
    } else {
      return res.status(400).json({ error: 'Produto inválido', code: 'INVALID_PRODUCT' });
    }

    const orderNsu = `qp-${body.product}-${Date.now()}-${randomUUID().slice(0, 8)}`;
    const payload = {
      handle,
      redirect_url: `${SITE_URL}/apoiar`,
      order_nsu: orderNsu,
      items: [{
        quantity: 1,
        price: priceCents,
        description: title
      }]
    };

    const name = linha(body.name, 100);
    const email = linha(body.email, 160);
    if (email && !emailValido(email)) return res.status(400).json({ error: 'E-mail inválido', code: 'INVALID_EMAIL' });
    if (name || email) {
      payload.customer = {};
      if (name) payload.customer.name = name;
      if (email) payload.customer.email = email;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);

    let ipResponse;
    try {
      ipResponse = await fetch('https://api.checkout.infinitepay.io/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeout);
    }

    const data = await ipResponse.json().catch(() => ({}));

    if (!ipResponse.ok || !data.url) {
      console.error('create-checkout:', ipResponse.status, String(data.message || data.error || data.detail || '').slice(0, 300));
      return res.status(502).json({
        error: 'A InfinitePay recusou a criação do checkout. Tente novamente em instantes.',
        code: 'INFINITEPAY_CHECKOUT_REJECTED'
      });
    }

    return res.status(200).json({ checkoutUrl: data.url, orderNsu });
  } catch (error) {
    console.error('create-checkout:', error && error.message);
    const isTimeout = error && error.name === 'AbortError';
    return res.status(500).json({
      error: isTimeout
        ? 'A InfinitePay demorou demais para responder. Tente novamente.'
        : 'Erro interno ao criar checkout InfinitePay.',
      code: isTimeout ? 'INFINITEPAY_TIMEOUT' : 'CHECKOUT_INTERNAL_ERROR'
    });
  }
};
