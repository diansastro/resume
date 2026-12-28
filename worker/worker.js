/**
 * KarsaLabs — Contact form Worker
 * Verifikasi Cloudflare Turnstile → kirim email via EmailJS REST API.
 *
 * Secrets / vars (Workers → Settings → Variables, atau `wrangler secret put`):
 *   TURNSTILE_SECRET      Secret key Turnstile
 *   EMAILJS_SERVICE_ID    Service ID EmailJS
 *   EMAILJS_TEMPLATE_ID   Template ID EmailJS
 *   EMAILJS_PUBLIC_KEY    Public key EmailJS
 *   EMAILJS_PRIVATE_KEY   Private key EmailJS (Account → Security → API keys)
 *   TO_EMAIL              Email tujuan, mis. infomaskoding@gmail.com
 *   ALLOWED_ORIGIN        Origin situsmu, mis. https://karsalabs.id
 *
 * Di EmailJS: Account → Security → aktifkan "Allow EmailJS API for non-browser applications".
 */

const FIELDS = {            // field yang diizinkan + batas panjang
  from_name: 100, from_email: 150, company: 150,
  whatsapp: 40,   service: 80,     message: 3000, reply_to: 150,
};

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin':  env.ALLOWED_ORIGIN,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    };
    const reply = (status, body) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST')    return reply(405, { ok: false, error: 'method_not_allowed' });
    if (origin !== env.ALLOWED_ORIGIN) return reply(403, { ok: false, error: 'bad_origin' });

    let payload;
    try { payload = await request.json(); } catch { return reply(400, { ok: false, error: 'bad_json' }); }

    const token  = typeof payload?.token === 'string' ? payload.token : '';
    const params = payload?.params;
    if (!token || token.length > 2048 || typeof params !== 'object' || params === null)
      return reply(400, { ok: false, error: 'bad_request' });

    /* 1. Verifikasi Turnstile */
    const verify = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({
        secret:   env.TURNSTILE_SECRET,
        response: token,
        remoteip: request.headers.get('CF-Connecting-IP') || '',
      }),
    });
    const result = await verify.json().catch(() => ({}));
    if (!result.success) return reply(403, { ok: false, error: 'captcha_failed' });

    /* 2. Whitelist + potong panjang; to_email ditentukan SERVER, bukan klien */
    const clean = { to_email: env.TO_EMAIL };
    for (const [key, max] of Object.entries(FIELDS)) {
      clean[key] = String(params[key] ?? '-').slice(0, max);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean.from_email))
      return reply(400, { ok: false, error: 'bad_email' });

    /* 3. Kirim via EmailJS REST API */
    const send = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        service_id:      env.EMAILJS_SERVICE_ID,
        template_id:     env.EMAILJS_TEMPLATE_ID,
        user_id:         env.EMAILJS_PUBLIC_KEY,
        accessToken:     env.EMAILJS_PRIVATE_KEY,
        template_params: clean,
      }),
    });
    if (!send.ok) return reply(502, { ok: false, error: 'email_failed' });

    return reply(200, { ok: true });
  },
};
