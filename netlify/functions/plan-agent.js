const https = require('https');

// Guards against this endpoint being used as a free, open Claude proxy billed to our API key.
// Browsers always send Origin on a cross-site POST, so the allowlist stops other websites from
// calling it; size caps bound what any single request (including a scripted one, which can fake
// Origin) can cost. Extra origins can be added via ALLOWED_ORIGINS (comma-separated).
const DEFAULT_ORIGINS = [
  'https://battutahuna.com',
  'https://www.battutahuna.com',
  'https://staging.battutahuna.com',
];
const MAX_BODY_BYTES = 200 * 1024;
const MAX_MESSAGES = 40;
const MAX_SYSTEM_CHARS = 60000;
const MAX_MESSAGE_CHARS = 60000;

function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  const allowed = new Set(DEFAULT_ORIGINS);
  // Netlify sets these to this deploy's own URLs (production, branch deploy, deploy preview).
  for (const key of ['URL', 'DEPLOY_PRIME_URL', 'DEPLOY_URL']) {
    if (process.env[key]) allowed.add(process.env[key].replace(/\/$/, ''));
  }
  for (const o of (process.env.ALLOWED_ORIGINS || '').split(',')) {
    if (o.trim()) allowed.add(o.trim().replace(/\/$/, ''));
  }
  return allowed.has(origin);
}

function validMessages(messages) {
  return messages.length > 0 && messages.length <= MAX_MESSAGES && messages.every(m =>
    m && (m.role === 'user' || m.role === 'assistant') &&
    typeof m.content === 'string' && m.content.length <= MAX_MESSAGE_CHARS
  );
}

exports.handler = async function(event) {
  const origin = event.headers['origin'] || event.headers['Origin'] || '';
  if (!isAllowedOrigin(origin)) {
    return {
      statusCode: 403,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Origin not allowed' })
    };
  }

  if ((event.body || '').length > MAX_BODY_BYTES) {
    return {
      statusCode: 413,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Request too large' })
    };
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Method not allowed' })
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(event.body);
  } catch(e) {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Invalid JSON body: ' + e.message })
    };
  }

  const { messages, system } = parsed;

  if (!messages || !Array.isArray(messages) || !validMessages(messages) ||
      (system != null && (typeof system !== 'string' || system.length > MAX_SYSTEM_CHARS))) {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Missing or invalid messages array' })
    };
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'ANTHROPIC_API_KEY not set in environment' })
    };
  }

  const payload = JSON.stringify({
    model: 'claude-sonnet-4-6',
    max_tokens: 4000,
    system: system || '',
    messages
  });

  try {
    const result = await new Promise((resolve, reject) => {
      const req = https.request({
        hostname: 'api.anthropic.com',
        port: 443,
        path: '/v1/messages',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        timeout: 30000
      }, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(data), raw: data });
          } catch(e) {
            resolve({ status: res.statusCode, body: { error: 'Parse error', raw: data.slice(0, 500) }, raw: data });
          }
        });
      });

      req.on('error', reject);
      req.on('timeout', () => { req.destroy(); reject(new Error('Request timeout after 30s')); });
      req.write(payload);
      req.end();
    });

    // Always return the full response so client can see errors clearly
    return {
      statusCode: result.status,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': origin
      },
      body: JSON.stringify(result.body)
    };

  } catch(e) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: e.message })
    };
  }
};
