const https = require('https');

// `token` is a user's access token for Auth calls. Pass SERVICE instead for a database (rest/v1)
// write: it uses the server-only service role key, which bypasses Row-Level Security (falls back to
// the anon key until SUPABASE_SERVICE_ROLE_KEY is set). See supabase-proxy.js's dbKeyHeaders.
const SERVICE = Symbol('service');

function supabaseRequest(path, method, body, token, extraHeaders) {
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
    Object.assign(headers, extraHeaders || {});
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

// Saves the site language on an existing account (Supabase admin API, server-only key), so the
// sign-in email the hook writes next is in that language. A new account has none yet: Supabase
// saves the language from the sign-in request's `data` when it creates it.
async function rememberLanguage(email, language) {
  const list = await supabaseRequest(`/auth/v1/admin/users?filter=${encodeURIComponent(email)}&per_page=50`, 'GET', null, SERVICE);
  const user = (list.body?.users || []).find((u) => (u.email || '').toLowerCase() === email);
  if (!user || user.user_metadata?.language === language) return;
  await supabaseRequest(`/auth/v1/admin/users/${user.id}`, 'PUT', { user_metadata: { language } }, SERVICE);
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
    // ── SEND SIGN-IN EMAIL ────────────────────────────────
    // One email carries both a 6-digit code (typed into the app: works inside the iPhone home-screen
    // app, where a link would open Safari instead) and the link. Creates the account on first use.
    // Supabase hands the email to send-email.ts (its Send Email hook), which writes it in the
    // language saved on the account. Supabase only saves `data` when it creates an account, so an
    // existing account's language is updated here first (rememberLanguage).
    if (action === 'sendOtp') {
      if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'invalid_email' }) };
      }
      const { language } = JSON.parse(event.body || '{}');
      const lang = language === 'ar' ? 'ar' : 'en';
      // Best effort: if this fails, the email falls back to the profile's language, then English.
      await rememberLanguage(email.trim().toLowerCase(), lang).catch(() => {});
      const res = await supabaseRequest('/auth/v1/otp', 'POST', { email, create_user: true, data: { language: lang } });
      if (res.status !== 200 && res.status !== 204) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: res.body?.msg || res.body?.error_description || 'Failed to send link' }) };
      }
      return { statusCode: 200, headers, body: JSON.stringify({ sent: true }) };
    }

    // ── GOOGLE SIGN-IN ADDRESS ────────────────────────────
    // Where the browser goes to sign in with Google. Supabase sends it back to `redirectTo` with the
    // session in the address (#access_token=...), which session.ts's link handling picks up. Only
    // this site's own pages may be the return address.
    if (action === 'googleUrl') {
      const { redirectTo } = JSON.parse(event.body || '{}');
      let target;
      try { target = new URL(redirectTo); } catch { target = null; }
      const origin = target && target.origin;
      const allowed = origin && (require('./_shared/origins').isAllowedOrigin(origin) || /^https:\/\/[a-z0-9-]+--battuta-huna(-staging)?\.netlify\.app$/.test(origin));
      if (!allowed) return { statusCode: 400, headers, body: JSON.stringify({ error: 'bad_redirect' }) };
      const url = `${process.env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(target.href)}`;
      return { statusCode: 200, headers, body: JSON.stringify({ url }) };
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

    // ── CHECK THE 6-DIGIT CODE ────────────────────────────
    if (action === 'verifyCode') {
      const code = typeof token === 'string' ? token.replace(/\s/g, '') : '';
      if (typeof email !== 'string' || !/^\d{6,10}$/.test(code)) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'invalid_code' }) };
      }
      const res = await supabaseRequest('/auth/v1/verify', 'POST', { email, token: code, type: 'email' });
      if (res.status !== 200 || !res.body?.access_token) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'wrong_code' }) };
      }
      return { statusCode: 200, headers, body: JSON.stringify({ session: res.body }) };
    }

    // ── SAVE PROFILE (name, country, language, source, marketing consent) ──
    // The account comes from the verified access token. Consent is stored with the time it was
    // given or withdrawn, for the privacy policy.
    if (action === 'saveProfile') {
      const { accessToken, profile } = JSON.parse(event.body || '{}');
      if (!accessToken || !profile || typeof profile !== 'object') {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing accessToken or profile' }) };
      }
      const userRes = await supabaseRequest('/auth/v1/user', 'GET', null, accessToken);
      const user = userRes.status === 200 ? userRes.body : null;
      if (!user?.id) return { statusCode: 401, headers, body: JSON.stringify({ error: 'Invalid token' }) };
      const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
      const row = {
        user_id: user.id,
        email: user.email || null,
        // A typed name first; for Google sign-in, the name on the Google account.
        name: text(profile.name, 120) || text(user.user_metadata?.full_name, 120) || text(user.user_metadata?.name, 120),
        // Netlify's location for this request first; the browser-language guess only off Netlify.
        country: require('./_shared/geo').visitorCountry(event.headers) || text(profile.country, 8),
        language: profile.language === 'ar' ? 'ar' : profile.language === 'en' ? 'en' : undefined,
        first_source: text(profile.firstSource, 60),
        first_campaign: text(profile.firstCampaign, 120),
        signup_source: text(profile.signupSource, 40),
        updated_at: new Date().toISOString(),
      };
      if (typeof profile.marketingConsent === 'boolean') {
        row.marketing_consent = profile.marketingConsent;
        row.marketing_consent_at = row.updated_at;
      }
      Object.keys(row).forEach((k) => row[k] === undefined && delete row[k]);
      // Upsert: a returning traveller's existing values are only overwritten by ones sent now.
      const res = await supabaseRequest('/rest/v1/profiles?on_conflict=user_id', 'POST', row, SERVICE, {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      });
      if (res.status >= 300) return { statusCode: 502, headers, body: JSON.stringify({ error: 'Could not save profile' }) };
      return { statusCode: 200, headers, body: JSON.stringify({ saved: true }) };
    }

    // ── EMAIL SETTINGS (M9): trip emails on/off, ideas and offers on/off ──
    // Trip emails are on unless the address opted out (email_unsubscribes, also set by the unsubscribe
    // link); offers need marketing consent, stored with its time like at sign-up.
    if (action === 'getEmailSettings' || action === 'saveEmailSettings') {
      const { accessToken, tripEmails, offerEmails } = JSON.parse(event.body || '{}');
      const userRes = await supabaseRequest('/auth/v1/user', 'GET', null, accessToken);
      const user = userRes.status === 200 ? userRes.body : null;
      if (!user?.id || !user.email) return { statusCode: 401, headers, body: JSON.stringify({ error: 'Invalid token' }) };
      const email = user.email.trim().toLowerCase();
      const enc = encodeURIComponent;

      if (action === 'saveEmailSettings') {
        if (typeof tripEmails === 'boolean') {
          const res = tripEmails
            ? await supabaseRequest(`/rest/v1/email_unsubscribes?email=eq.${enc(email)}&list=eq.trips`, 'DELETE', null, SERVICE)
            : await supabaseRequest('/rest/v1/email_unsubscribes?on_conflict=email,list', 'POST', { email, list: 'trips' }, SERVICE, {
                Prefer: 'resolution=ignore-duplicates,return=minimal',
              });
          if (res.status >= 300) return { statusCode: 502, headers, body: JSON.stringify({ error: 'Could not save' }) };
        }
        if (typeof offerEmails === 'boolean') {
          const now = new Date().toISOString();
          const res = await supabaseRequest('/rest/v1/profiles?on_conflict=user_id', 'POST', {
            user_id: user.id, email: user.email, marketing_consent: offerEmails, marketing_consent_at: now, updated_at: now,
          }, SERVICE, { Prefer: 'resolution=merge-duplicates,return=minimal' });
          if (res.status >= 300) return { statusCode: 502, headers, body: JSON.stringify({ error: 'Could not save' }) };
          // Turning offers back on lifts an earlier unsubscribe from them.
          if (offerEmails) await supabaseRequest(`/rest/v1/email_unsubscribes?email=eq.${enc(email)}&list=eq.offers`, 'DELETE', null, SERVICE);
        }
      }

      const [optOuts, profile] = await Promise.all([
        supabaseRequest(`/rest/v1/email_unsubscribes?email=eq.${enc(email)}&select=list`, 'GET', null, SERVICE),
        supabaseRequest(`/rest/v1/profiles?user_id=eq.${enc(user.id)}&select=marketing_consent`, 'GET', null, SERVICE),
      ]);
      if (optOuts.status !== 200 || profile.status !== 200) return { statusCode: 502, headers, body: JSON.stringify({ error: 'Could not read' }) };
      const lists = (optOuts.body || []).map((r) => r.list);
      const consent = !!(profile.body || [])[0]?.marketing_consent;
      return { statusCode: 200, headers, body: JSON.stringify({ tripEmails: !lists.includes('trips'), offerEmails: consent && !lists.includes('offers') }) };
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
