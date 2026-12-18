const https = require('https');

// `token` is a user's access token for Auth calls. Pass SERVICE instead for a database (rest/v1)
// write: it uses the server-only service role key, which bypasses Row-Level Security (falls back to
// the anon key until SUPABASE_SERVICE_ROLE_KEY is set). See supabase-proxy.js's dbKeyHeaders.
const SERVICE = Symbol('service');

function supabaseRequest(path, method, body, token) {
  return new Promise((resolve, reject) => {
    const url = new URL(process.env.SUPABASE_URL + path);
    const payload = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token === SERVICE) {
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
      headers['apikey'] = key;
      // New-style `sb_secret_...` keys are only valid as `apikey`, never as a Bearer token.
      if (key && key.startsWith('eyJ')) headers['Authorization'] = 'Bearer ' + key;
    } else {
      headers['apikey'] = process.env.SUPABASE_ANON_KEY;
      headers['Authorization'] = 'Bearer ' + (token || process.env.SUPABASE_ANON_KEY);
    }
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);

    const req = https.request({
      hostname: url.hostname,
      path: url.pathname + url.search,
      method, headers
    }, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
        catch(e) { resolve({ status: res.statusCode, body: data }); }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function handle(event) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-device-id'
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };

  const { action, email, token, deviceId } = JSON.parse(event.body || '{}');
  const deviceIdHeader = event.headers['x-device-id'];

  try {
    // ── SEND MAGIC LINK ───────────────────────────────────
    if (action === 'sendOtp') {
      const res = await supabaseRequest('/auth/v1/magiclink', 'POST', {
        email,
        options: { shouldCreateUser: true }
      });
      if (res.status !== 200 && res.status !== 204) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: res.body?.msg || res.body?.error_description || 'Failed to send link' }) };
      }
      return { statusCode: 200, headers, body: JSON.stringify({ sent: true }) };
    }

    // ── EXCHANGE TOKEN (magic link callback) ─────────────
    if (action === 'verifyOtp') {
      const res = await supabaseRequest('/auth/v1/verify', 'POST', {
        email, token, type: 'magiclink'
      });
      if (res.status !== 200 || !res.body?.access_token) {
        const errMsg = res.body?.error_description || res.body?.msg || res.body?.message || 'Invalid or expired link';
        return { statusCode: 400, headers, body: JSON.stringify({ error: errMsg }) };
      }
      return { statusCode: 200, headers, body: JSON.stringify({ session: res.body }) };
    }

    // ── GET USER FROM TOKEN ───────────────────────────────
    if (action === 'getUser') {
      const { accessToken } = JSON.parse(event.body || '{}');
      const res = await supabaseRequest('/auth/v1/user', 'GET', null, accessToken);
      if (res.status !== 200) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid token' }) };
      return { statusCode: 200, headers, body: JSON.stringify({ user: res.body }) };
    }

    // ── REFRESH SESSION ──────────────────────────────────
    // Access tokens expire (~1h). The client calls this with its refresh token when a request comes
    // back 401, and gets a fresh session to retry with.
    if (action === 'refresh') {
      const { refreshToken } = JSON.parse(event.body || '{}');
      if (!refreshToken) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing refresh token' }) };
      const res = await supabaseRequest('/auth/v1/token?grant_type=refresh_token', 'POST', { refresh_token: refreshToken });
      if (res.status === 200 && res.body?.access_token) {
        return { statusCode: 200, headers, body: JSON.stringify({ session: res.body }) };
      }
      // Supabase answers a dead/revoked refresh token with 400 (invalid_grant) or 401 -- only that
      // means "sign in again". Anything else (5xx, odd response) is a temporary failure, reported as
      // 503 so the client keeps its session and can try again later.
      if (res.status === 400 || res.status === 401) {
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'Session expired' }) };
      }
      return { statusCode: 503, headers, body: JSON.stringify({ error: 'Sign-in service unavailable' }) };
    }

    // ── SIGN OUT ─────────────────────────────────────────
    if (action === 'signOut') {
      if (token) await supabaseRequest('/auth/v1/logout', 'POST', {}, token);
      return { statusCode: 200, headers, body: JSON.stringify({ signedOut: true }) };
    }

    // ── MIGRATE DEVICE TRIPS TO USER ─────────────────────
    // The account trips get attached to comes from the verified access token, not a `userId` in the
    // body -- that used to let anyone attach another device's guest trips to any account.
    if (action === 'migrateTrips') {
      const { accessToken } = JSON.parse(event.body || '{}');
      const dId = deviceId || deviceIdHeader;
      if (!dId || !accessToken) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing accessToken or deviceId' }) };
      const userRes = await supabaseRequest('/auth/v1/user', 'GET', null, accessToken);
      const verifiedUserId = userRes.status === 200 ? userRes.body?.id : null;
      if (!verifiedUserId) return { statusCode: 401, headers, body: JSON.stringify({ error: 'Invalid token' }) };
      const res = await supabaseRequest(
        `/rest/v1/trips?user_id=eq.${encodeURIComponent(dId)}&auth_user_id=is.null`,
        'PATCH',
        { auth_user_id: verifiedUserId },
        SERVICE
      );
      return { statusCode: 200, headers, body: JSON.stringify({ migrated: true }) };
    }

    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Unknown action' }) };
  } catch(e) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: e.message }) };
  }
};

// Errors and 5xx answers go to Sentry when SENTRY_DSN is set (_shared/errors.ts).
exports.handler = require("./_shared/errors").withErrorReporting("auth-proxy", handle);
