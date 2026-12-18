const https = require('https');
const crypto = require('crypto');
const { isShareToken, monthYearOnly, sharePreviewText } = require('../../src/lib/tripSharing');
const { slugify } = require('../../src/lib/slug');

// Database access uses the server-only service role key, which bypasses Row-Level Security -- so the
// tables can deny the public anon key entirely. Falls back to the anon key while
// SUPABASE_SERVICE_ROLE_KEY isn't set yet, so deploying this before the env var exists breaks nothing.
// Never expose this key to the client (no VITE_ prefix).
function dbKeyHeaders() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
  const headers = { 'apikey': key };
  // Legacy keys are JWTs and go in Authorization too; new-style `sb_secret_...` keys must only be
  // sent as `apikey` (Supabase rejects them as a Bearer token).
  if (key && key.startsWith('eyJ')) headers['Authorization'] = 'Bearer ' + key;
  return headers;
}

// Database errors seen during the current call. Supabase answers a rejected write (an unknown
// column, a broken constraint) with an error status, and every action used to reply 200 regardless
// -- so production silently saved no new places for months while the app marked cities as done.
// The handler below now fails the whole call if any request in it failed. Netlify runs one call at
// a time per function instance, so a module-level list is per call.
let dbErrors = [];

function request(method, path, body, prefer) {
  return new Promise((resolve, reject) => {
    const url = new URL(process.env.SUPABASE_URL + path);
    const payload = body ? JSON.stringify(body) : null;

    const options = {
      hostname: url.hostname,
      path: url.pathname + url.search,
      method,
      headers: {
        ...dbKeyHeaders(),
        'Content-Type': 'application/json',
        'Prefer': prefer ? `return=representation,${prefer}` : 'return=representation'
      }
    };
    if (payload) options.headers['Content-Length'] = Buffer.byteLength(payload);

    const req = https.request(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        let parsed;
        try { parsed = data ? JSON.parse(data) : null; } catch (e) { parsed = data; }
        if (res.statusCode >= 400) {
          dbErrors.push({ method, path: url.pathname, status: res.statusCode, message: parsed && parsed.message });
        }
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// The share fields the planner sees, and which only updateSharing may change.
const SHARE_FIELDS = ['share_token', 'is_public', 'share_show_dates', 'share_planner_name', 'share_language'];

// What a shared trip's page gets. Never the owner's device id or account, never the trip id (the
// share key stands in for it), and the exact dates only when the planner chose to show them.
const PUBLIC_TRIP_FIELDS = 'city,dates,duration,group_type,pace,budget,days,weather_tip,weather_tip_ar,status,created_at,share_show_dates,share_planner_name,share_language';

function newShareToken() {
  return crypto.randomBytes(16).toString('base64url');
}

// The name the planner typed for "planned by": no control or markup characters, 40 at most.
function cleanPlannerName(value) {
  if (typeof value !== 'string') return null;
  const name = value.replace(/[\u0000-\u001f<>"`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40).trim();
  return name || null;
}

// Every value interpolated into a PostgREST query string goes through this. Without it, a value
// like `x&auth_user_id=not.is.null` would inject extra filters (or `or=(...)` clauses) into the
// query -- e.g. widening a "my trips" lookup into "everyone's trips".
function enc(value) {
  return encodeURIComponent(value == null ? '' : String(value));
}

// Resolves the signed-in user from the request's `Authorization: Bearer <access token>` header by
// asking Supabase Auth -- never trust a user id sent in the request body, anyone can type one.
// Returns { userId } when the token is valid, { userId: null } when no token was sent (guest),
// { invalid: true } when Supabase actually rejected the token (expired/forged -- caller answers 401
// so the client refreshes), and { unavailable: true } when Supabase couldn't be asked at all
// (network error, timeout, 5xx -- caller answers 503, so a Supabase hiccup never signs anyone out).
function verifyUser(event) {
  const auth = event.headers['authorization'] || event.headers['Authorization'] || '';
  const match = /^Bearer\s+(.+)$/i.exec(auth);
  if (!match) return Promise.resolve({ userId: null });
  const token = match[1].trim();
  return new Promise((resolve) => {
    const url = new URL(process.env.SUPABASE_URL + '/auth/v1/user');
    const req = https.request({
      hostname: url.hostname,
      path: url.pathname,
      method: 'GET',
      headers: { 'apikey': process.env.SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + token }
    }, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        if (res.statusCode === 401 || res.statusCode === 403) return resolve({ invalid: true });
        try {
          const user = JSON.parse(data);
          if (res.statusCode === 200 && user?.id) return resolve({ userId: user.id });
        } catch (e) { /* fall through */ }
        resolve({ unavailable: true });
      });
    });
    req.setTimeout(8000, () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve({ unavailable: true }));
    req.end();
  });
}

// Maps a verifyUser() failure to the response to send, or null when the request may proceed.
function authFailure(auth, headers) {
  if (auth.invalid) return { statusCode: 401, headers, body: JSON.stringify({ error: 'Session expired' }) };
  if (auth.unavailable) return { statusCode: 503, headers, body: JSON.stringify({ error: 'Sign-in check unavailable, please try again' }) };
  return null;
}

// Who may change a trip. A trip in an account (auth_user_id set) belongs to that account: only a
// request with that user's verified token may change it. A guest trip (no account) belongs to the
// device that made it. Device ids are only ever trusted for guest trips.
//
// Verifies the caller, then applies a write to one trip they own. Replies 404 when no trip matched
// (not theirs, or gone), instead of reporting success for a write that changed nothing.
async function ownTripQuery(event, headers, deviceId, tripId) {
  if (!tripId || typeof tripId !== 'string') return { fail: { statusCode: 400, headers, body: JSON.stringify({ error: 'tripId required' }) } };
  const auth = await verifyUser(event);
  const authFail = authFailure(auth, headers);
  if (authFail) return { fail: authFail };
  const guestTrip = `and(auth_user_id.is.null,user_id.eq.${enc(deviceId)})`;
  const filter = auth.userId ? `or=(auth_user_id.eq.${enc(auth.userId)},${guestTrip})` : `or=(${guestTrip})`;
  return { path: `/rest/v1/trips?id=eq.${enc(tripId)}&${filter}` };
}

async function writeOwnTrip(event, headers, deviceId, tripId, method, body) {
  const own = await ownTripQuery(event, headers, deviceId, tripId);
  if (own.fail) return own.fail;
  const res = await request(method, own.path, body);
  if (res.status < 300 && Array.isArray(res.body) && res.body.length === 0) {
    return { statusCode: 404, headers, body: JSON.stringify({ error: 'Trip not found' }) };
  }
  return null;
}

async function handleRequest(event) {
  dbErrors = [];
  const result = await handle(event);
  if (dbErrors.length > 0 && result && result.statusCode < 300) {
    console.error('[supabase-proxy] database error', JSON.stringify(dbErrors));
    return { statusCode: 502, headers: result.headers, body: JSON.stringify({ error: 'Database request failed' }) };
  }
  return result;
};

async function handle(event) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, x-device-id, Authorization'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Supabase not configured' }) };
  }

  try {
    const { action, data } = JSON.parse(event.body || '{}');
    const deviceId = event.headers['x-device-id'] || 'anonymous';

    // ── GET SITE ─────────────────────────────────────
    if (action === 'getSite') {
      const { siteId, name, cityId } = data;
      let res;
      if (name && cityId) {
        // Look up by name + city — more reliable than ID
        res = await request('GET', `/rest/v1/sites?name=eq.${enc(name)}&city_id=eq.${enc(cityId)}&select=*`);
      } else {
        res = await request('GET', `/rest/v1/sites?id=eq.${enc(siteId)}&select=*`);
      }
      const rows = res.body;
      return { statusCode: 200, headers, body: JSON.stringify(rows?.[0] || null) };
    }

    // ── GET ACTIVITY ──────────────────────────────────
    // getSite only ever looks at the sites table -- an itinerary slot built from an activity
    // (a bar crawl, a market, etc.) has no row there at all, so SiteDetailModal falls back to
    // this when getSite comes back empty, same name+cityId lookup against activities instead.
    if (action === 'getActivity') {
      const { name, cityId } = data;
      const res = await request('GET', `/rest/v1/activities?name=eq.${enc(name)}&city_id=eq.${enc(cityId)}&select=*`);
      const rows = res.body;
      return { statusCode: 200, headers, body: JSON.stringify(rows?.[0] || null) };
    }

    // ── SAVE LONG DESCRIPTION ────────────────────────
    if (action === 'saveLongDescription') {
      const { siteId, name, cityId, longDescription, longDescriptionAr, kind } = data;
      const table = kind === 'activity' ? 'activities' : 'sites';
      const patch = { long_description: longDescription, review_status: 'ai_complete' };
      if (longDescriptionAr) patch.long_description_ar = longDescriptionAr;
      let res;
      if (name && cityId) {
        res = await request('PATCH', `/rest/v1/${enc(table)}?name=eq.${enc(name)}&city_id=eq.${enc(cityId)}`, patch);
      } else {
        res = await request('PATCH', `/rest/v1/${enc(table)}?id=eq.${enc(siteId)}`, patch);
      }
      return { statusCode: 200, headers, body: JSON.stringify({ saved: true }) };
    }

    // ── SAVE IMAGE URL ───────────────────────────────
    if (action === 'saveImageUrl') {
      const { name, cityId, imageUrl } = data;
      const res = await request('PATCH', `/rest/v1/sites?name=eq.${enc(name)}&city_id=eq.${enc(cityId)}`, { image_url: imageUrl, review_status: 'ai_complete' });
      return { statusCode: 200, headers, body: JSON.stringify({ saved: true }) };
    }

    // ── SAVE SITE META (must-see / visit duration backfill) ──
    if (action === 'saveSiteMeta') {
      const { name, cityId, mustSee, durationMinutes } = data;
      const res = await request('PATCH', `/rest/v1/sites?name=eq.${enc(name)}&city_id=eq.${enc(cityId)}`, { must_see: mustSee, duration_minutes: durationMinutes });
      return { statusCode: 200, headers, body: JSON.stringify({ saved: true }) };
    }

    // ── SAVE SITE TRANSLATION (Arabic backfill) ──────
    if (action === 'saveSiteTranslation') {
      const { name, cityId, nameAr, descriptionAr } = data;
      const res = await request('PATCH', `/rest/v1/sites?name=eq.${enc(name)}&city_id=eq.${enc(cityId)}`, { name_ar: nameAr, description_ar: descriptionAr });
      return { statusCode: 200, headers, body: JSON.stringify({ saved: true }) };
    }

    // ── SAVE ACTIVITY TRANSLATION (Arabic backfill) ──
    if (action === 'saveActivityTranslation') {
      const { name, cityId, nameAr, descriptionAr } = data;
      const res = await request('PATCH', `/rest/v1/activities?name=eq.${enc(name)}&city_id=eq.${enc(cityId)}`, { name_ar: nameAr, description_ar: descriptionAr });
      return { statusCode: 200, headers, body: JSON.stringify({ saved: true }) };
    }

    // ── GET CITY HERO ────────────────────────────────
    if (action === 'getCityHero') {
      const { cityId } = data;
      const res = await request('GET', `/rest/v1/cities?id=eq.${enc(cityId)}&select=hero_image_url,hero_image_credit_name,hero_image_credit_url`);
      const rows = res.body;
      return { statusCode: 200, headers, body: JSON.stringify(rows?.[0] || null) };
    }

    // ── GET CITY TIPS ────────────────────────────────
    if (action === 'getCityTips') {
      const { cityId } = data;
      const res = await request('GET', `/rest/v1/cities?id=eq.${enc(cityId)}&select=tips,country_id`);
      const rows = res.body;
      return { statusCode: 200, headers, body: JSON.stringify(rows?.[0] || null) };
    }

    // ── SAVE CITY TIPS ───────────────────────────────
    if (action === 'saveCityTips') {
      const { cityId, tips } = data;
      const res = await request('PATCH', `/rest/v1/cities?id=eq.${enc(cityId)}`, { tips });
      return { statusCode: 200, headers, body: JSON.stringify({ saved: true }) };
    }

    // ── SAVE WEATHER TIP ─────────────────────────────
    if (action === 'saveWeatherTip') {
      const { tripId, weatherTip, weatherTipAr } = data;
      const patch = { weather_tip: weatherTip };
      if (weatherTipAr) patch.weather_tip_ar = weatherTipAr;
      const res = await request('PATCH', `/rest/v1/trips?id=eq.${enc(tripId)}`, patch);
      return { statusCode: 200, headers, body: JSON.stringify({ saved: true }) };
    }

    // ── GET CITIES ───────────────────────────────────
    if (action === 'getCities') {
      const res = await request('GET', '/rest/v1/cities?select=*&order=name');
      return { statusCode: 200, headers, body: JSON.stringify(res.body) };
    }

    // ── GET SITES FOR CITY ───────────────────────────
    if (action === 'getSites') {
      const { cityId } = data;
      const res = await request('GET', `/rest/v1/sites?city_id=eq.${enc(cityId)}&select=*&order=name`);
      return { statusCode: 200, headers, body: JSON.stringify(res.body) };
    }

    // ── GET POPULAR DESTINATIONS (cached) ────────────
    if (action === 'getPopularDestinations') {
      const { originCityId } = data;
      const res = await request('GET', `/rest/v1/popular_destinations_cache?origin_city_id=eq.${enc(originCityId)}&select=destinations`);
      const rows = res.body;
      return { statusCode: 200, headers, body: JSON.stringify(rows?.[0] || null) };
    }

    // ── UPSERT POPULAR DESTINATIONS (AI generated) ───
    if (action === 'upsertPopularDestinations') {
      const res = await request('POST', '/rest/v1/popular_destinations_cache', data.row, 'resolution=merge-duplicates');
      return { statusCode: 200, headers, body: JSON.stringify(res.body) };
    }

    // ── UPSERT COUNTRY ───────────────────────────────
    if (action === 'upsertCountry') {
      const country = data.country;
      const res = await request('POST', '/rest/v1/countries', country, 'resolution=merge-duplicates');
      return { statusCode: 200, headers, body: JSON.stringify(res.body) };
    }

    // ── UPSERT CITY (AI generated) ───────────────────
    if (action === 'upsertCity') {
      const city = data.city;
      const res = await request('POST', '/rest/v1/cities', city, 'resolution=merge-duplicates');
      return { statusCode: 200, headers, body: JSON.stringify(res.body) };
    }

    // ── CITY GENERATION MARKERS ──────────────────────
    // When a city's places/activities were AI-generated. A city is generated once, even if that
    // pass came back short of the target count; without the marker every later trip re-ran the full
    // generation (about $0.14 a time on a short city). Returns nulls, not an error, if the columns
    // don't exist yet, so this can deploy before its migration.
    if (action === 'getCityGeneration') {
      const { cityId } = data;
      const res = await request('GET', `/rest/v1/cities?id=eq.${enc(cityId)}&select=sites_generated_at,activities_generated_at`);
      const row = Array.isArray(res.body) ? res.body[0] : null;
      return { statusCode: 200, headers, body: JSON.stringify(row || null) };
    }

    if (action === 'markCityGenerated') {
      const { cityId, kind } = data;
      const column = kind === 'activities' ? 'activities_generated_at' : 'sites_generated_at';
      const res = await request('PATCH', `/rest/v1/cities?id=eq.${enc(cityId)}`, { [column]: new Date().toISOString() });
      return { statusCode: res.status < 300 ? 200 : 500, headers, body: JSON.stringify({ ok: res.status < 300 }) };
    }

    // ── UPSERT SITE (AI generated) ───────────────────
    if (action === 'upsertSite') {
      const site = data.site;
      const res = await request('POST', '/rest/v1/sites', site, 'resolution=merge-duplicates');
      return { statusCode: 200, headers, body: JSON.stringify(res.body) };
    }

    // ── UPSERT SITES BATCH ───────────────────────────
    if (action === 'upsertSites') {
      const sites = data.sites;
      const res = await request('POST', '/rest/v1/sites', sites, 'resolution=merge-duplicates');
      return { statusCode: 200, headers, body: JSON.stringify(res.body) };
    }

    // ── GET ACTIVITIES FOR CITY ───────────────────────
    if (action === 'getActivities') {
      const { cityId } = data;
      const res = await request('GET', `/rest/v1/activities?city_id=eq.${enc(cityId)}&select=*&order=name`);
      return { statusCode: 200, headers, body: JSON.stringify(res.body) };
    }

    // ── UPSERT ACTIVITIES BATCH ───────────────────────
    if (action === 'upsertActivities') {
      const activities = data.activities;
      const res = await request('POST', '/rest/v1/activities', activities, 'resolution=merge-duplicates');
      return { statusCode: 200, headers, body: JSON.stringify(res.body) };
    }

    // ── CREATE DRAFT TRIP ────────────────────────────
    // auth_user_id is set from the verified token only -- otherwise anyone could plant trips in
    // someone else's account by sending their user id.
    if (action === 'createDraftTrip') {
      const auth = await verifyUser(event);
      const authFail = authFailure(auth, headers);
      if (authFail) return authFail;
      const { id, is_public, share_token, share_show_dates, share_planner_name, share_language, ...tripFields } = data.trip || {};
      const trip = { ...tripFields, user_id: deviceId, auth_user_id: auth.userId || null, status: 'planning' };
      const res = await request('POST', '/rest/v1/trips', trip);
      return { statusCode: 200, headers, body: JSON.stringify(res.body) };
    }

    // ── UPDATE TRIP STATUS ───────────────────────────
    if (action === 'updateTripStatus') {
      const { tripId, status, days, groupType, pace, budget } = data;
      const patch = {};
      if (status) patch.status = status;
      if (days) {
        if (!Array.isArray(days)) return { statusCode: 400, headers, body: JSON.stringify({ error: 'days must be a list' }) };
        patch.days = days;
      }
      if (groupType) patch.group_type = groupType;
      if (pace) patch.pace = pace;
      if (budget) patch.budget = budget;
      const fail = await writeOwnTrip(event, headers, deviceId, tripId, 'PATCH', patch);
      if (fail) return fail;
      return { statusCode: 200, headers, body: JSON.stringify({ updated: true }) };
    }

    // ── UPDATE SHARING (planner only) ─────────────────
    // { tripId, isPublic?, showDates?, plannerName?, language?, ensureKey? } -> { sharing }
    // Any call except turning sharing off gives the trip a share key if it has none, so the share
    // panel can show the link before anything is sent. Turning sharing off clears the key: the old
    // link stops working for good, and sharing again makes a new one.
    if (action === 'updateSharing') {
      const { tripId, isPublic, showDates, plannerName, language } = data || {};
      const own = await ownTripQuery(event, headers, deviceId, tripId);
      if (own.fail) return own.fail;
      const patch = {};
      if (typeof isPublic === 'boolean') patch.is_public = isPublic;
      if (isPublic === false) patch.share_token = null;
      if (typeof showDates === 'boolean') patch.share_show_dates = showDates;
      if (plannerName !== undefined) patch.share_planner_name = cleanPlannerName(plannerName);
      if (language === 'en' || language === 'ar') patch.share_language = language;
      if (isPublic !== false) {
        // Only fills an empty key, so a link already sent keeps working.
        await request('PATCH', `${own.path}&share_token=is.null`, { share_token: newShareToken() });
      }
      const res = Object.keys(patch).length > 0
        ? await request('PATCH', own.path, patch)
        : await request('GET', `${own.path}&select=${SHARE_FIELDS.join(',')}`);
      const row = Array.isArray(res.body) ? res.body[0] : null;
      if (!row) return { statusCode: 404, headers, body: JSON.stringify({ error: 'Trip not found' }) };
      const sharing = Object.fromEntries(SHARE_FIELDS.map((f) => [f, row[f] ?? null]));
      return { statusCode: 200, headers, body: JSON.stringify({ sharing }) };
    }

    // ── GET PUBLIC TRIP (read-only share view) ───────
    // By share key, and only while sharing is on, so a private, unshared or nonexistent trip all
    // return nothing alike. Returns only PUBLIC_TRIP_FIELDS.
    if (action === 'getPublicTrip') {
      const { shareToken } = data || {};
      if (!isShareToken(shareToken)) return { statusCode: 200, headers, body: 'null' };
      const res = await request('GET', `/rest/v1/trips?share_token=eq.${enc(shareToken)}&is_public=eq.true&select=${PUBLIC_TRIP_FIELDS}`);
      const trip = Array.isArray(res.body) ? res.body[0] : null;
      if (!trip) return { statusCode: 200, headers, body: 'null' };
      if (!trip.share_show_dates) trip.dates = monthYearOnly(trip.dates);
      return { statusCode: 200, headers, body: JSON.stringify(trip) };
    }

    // ── GET SHARE PREVIEW (link previews) ─────────────
    // The title, description and image WhatsApp and iMessage show for a shared link, in the language
    // the planner shared it in. Read by netlify/edge-functions/shared-trip-preview.ts.
    if (action === 'getSharePreview') {
      const { shareToken } = data || {};
      if (!isShareToken(shareToken)) return { statusCode: 200, headers, body: 'null' };
      const res = await request('GET', `/rest/v1/trips?share_token=eq.${enc(shareToken)}&is_public=eq.true&select=city,duration,days,share_planner_name,share_language`);
      const trip = Array.isArray(res.body) ? res.body[0] : null;
      if (!trip) return { statusCode: 200, headers, body: 'null' };
      const days = Array.isArray(trip.days) ? trip.days : [];
      const cityId = days.find((d) => d && d.cityId)?.cityId || slugify(trip.city || '');
      const hero = cityId ? await request('GET', `/rest/v1/cities?id=eq.${enc(cityId)}&select=hero_image_url`) : null;
      const image = (Array.isArray(hero?.body) && hero.body[0]?.hero_image_url) || null;
      const language = trip.share_language === 'ar' ? 'ar' : 'en';
      const text = sharePreviewText({ city: trip.city, duration: trip.duration, days, plannerName: trip.share_planner_name, language });
      return { statusCode: 200, headers, body: JSON.stringify({ ...text, image, language }) };
    }

    // ── GET TRIPS ────────────────────────────────────
    // The signed-in user comes from the verified access token, never from the request body (an
    // `authUserId` sent by the client is ignored -- it used to let anyone list anyone's trips).
    if (action === 'getTrips') {
      const auth = await verifyUser(event);
      const authFail = authFailure(auth, headers);
      if (authFail) return authFail;
      let query;
      if (auth.userId) {
        // Logged in — fetch by auth_user_id
        query = `/rest/v1/trips?auth_user_id=eq.${enc(auth.userId)}&select=*&order=created_at.desc`;
      } else {
        // Guest — fetch by device ID
        query = `/rest/v1/trips?user_id=eq.${enc(deviceId)}&select=*&order=created_at.desc`;
      }
      const res = await request('GET', query);
      return { statusCode: 200, headers, body: JSON.stringify(res.body) };
    }

    // ── SAVE TRIP ────────────────────────────────────
    if (action === 'saveTrip') {
      const auth = await verifyUser(event);
      const authFail = authFailure(auth, headers);
      if (authFail) return authFail;
      const { id, is_public, share_token, share_show_dates, share_planner_name, share_language, ...tripFields } = data.trip || {};
      const trip = { ...tripFields, user_id: deviceId, auth_user_id: auth.userId || null };
      const res = await request('POST', '/rest/v1/trips', trip);
      return { statusCode: 200, headers, body: JSON.stringify(res.body) };
    }

    // ── DELETE TRIP ──────────────────────────────────
    if (action === 'deleteTrip') {
      const { tripId } = data;
      const fail = await writeOwnTrip(event, headers, deviceId, tripId, 'DELETE');
      if (fail) return fail;
      return { statusCode: 200, headers, body: JSON.stringify({ deleted: true }) };
    }

    // ── UPDATE CITY HERO IMAGE ───────────────────────
    if (action === 'updateCityHero') {
      const { cityId, heroImageUrl, creditName, creditUrl } = data;
      const res = await request('PATCH', `/rest/v1/cities?id=eq.${enc(cityId)}`, {
        hero_image_url: heroImageUrl,
        hero_image_credit_name: creditName ?? null,
        hero_image_credit_url: creditUrl ?? null,
      });
      return { statusCode: 200, headers, body: JSON.stringify({ updated: true }) };
    }

    return { statusCode: 400, headers, body: JSON.stringify({ error: 'Unknown action' }) };

  } catch(e) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: e.message }) };
  }
};

// Errors and 5xx answers go to Sentry when SENTRY_DSN is set (_shared/errors.ts).
exports.handler = require("./_shared/errors").withErrorReporting("supabase-proxy", handleRequest);
