// Pi Corner (Mainnet) - listings API. Route: /api/ads
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (server only, never in index.html)

const clean = v => (v || '').replace(/[^\x20-\x7E]/g, '').trim();
const TABLE = 'pc_listings', BUCKET = 'pc-photos';
const UNITS = ['uVisit', 'uHour', 'uDay', 'uJob'];

function sb(path, opts = {}) {
  const url = clean(process.env.SUPABASE_URL).replace(/\/$/, '');
  const key = clean(process.env.SUPABASE_SERVICE_ROLE_KEY);
  const headers = { apikey: key, 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  return fetch(url + path, { ...opts, headers });
}

async function piUser(token) {
  if (!token) return null;
  const r = await fetch('https://api.minepi.com/v2/me', { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.uid && u.username ? u : null;
}

const text = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const num = (v, min, max) => (v === null || v === '' || v === undefined || !isFinite(+v) || +v < min || +v > max) ? null : +v;
const key = v => /^[a-z]{1,20}$/.test(v) ? v : null;

function validate(kind, d) {
  const phone = text(d.phone, 20);
  const digits = phone.replace(/\D/g, '').length;
  if (digits < 7 || digits > 15) return null;
  const base = { phone, city: text(d.city, 60), area: text(d.area, 60), lat: num(d.lat, -90, 90), lng: num(d.lng, -180, 180) };
  if (!base.city) return null;
  if (kind === 'ad') {
    const x = { ...base, title: text(d.title, 80), desc: text(d.desc, 1000), cat: key(d.cat) || 'othergoods',
      cond: d.cond === 'new' ? 'new' : 'used', price: num(d.price, 0.0000001, 1e9) };
    return x.title && x.price !== null ? x : null;
  }
  const x = { ...base, name: text(d.name, 60), headline: text(d.headline, 80), bio: text(d.bio, 1200),
    services: (Array.isArray(d.services) ? d.services : []).filter(key).slice(0, 10),
    years: num(d.years, 0, 60) || 0, avail: text(d.avail, 60), areas: text(d.areas, 120),
    price: num(d.price, 0, 1e9), unit: UNITS.includes(d.unit) ? d.unit : 'uVisit', wa: !!d.wa };
  return x.name && x.headline && x.bio && x.services.length ? x : null;
}

async function uploadPhotos(list) {
  const urls = [];
  for (const s of (Array.isArray(list) ? list : []).slice(0, 4)) {
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(s);
    if (!m || m[1].length > 700000) throw new Error('bad photo');
    const name = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.jpg`;
    const r = await sb(`/storage/v1/object/${BUCKET}/${name}`, {
      method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: Buffer.from(m[1], 'base64')
    });
    if (!r.ok) throw new Error('upload failed: ' + await r.text());
    urls.push(`${clean(process.env.SUPABASE_URL).replace(/\/$/, '')}/storage/v1/object/public/${BUCKET}/${name}`);
  }
  return urls;
}

const out = r => ({ ...r.data, id: r.id, owner: r.owner, createdAt: Date.parse(r.created_at) });

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (!clean(process.env.SUPABASE_URL) || !clean(process.env.SUPABASE_SERVICE_ROLE_KEY))
      return res.status(500).json({ error: 'Supabase env vars missing' });

    if (req.method === 'GET') {
      const r = await sb(`/rest/v1/${TABLE}?select=id,kind,owner,data,created_at&hidden=eq.false&order=created_at.desc&limit=300`);
      if (!r.ok) throw new Error(await r.text());
      const rows = await r.json();
      return res.status(200).json({
        ads: rows.filter(x => x.kind === 'ad').map(out),
        providers: rows.filter(x => x.kind === 'svc').map(out)
      });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const user = await piUser(body.accessToken);
    if (!user) return res.status(401).json({ error: 'auth' });
    const id = /^[0-9a-f-]{36}$/.test(body.id) ? body.id : null;

    if (body.action === 'feedback') {
      const message = text(body.message, 1000);
      if (message.length < 5) return res.status(400).json({ error: 'invalid' });
      const since = new Date(Date.now() - 864e5).toISOString();
      const recent = await sb(`/rest/v1/pc_feedback?select=id&owner_uid=eq.${encodeURIComponent(user.uid)}&created_at=gte.${since}`);
      if (!recent.ok) throw new Error(await recent.text());
      if ((await recent.json()).length >= 5) return res.status(429).json({ error: 'limit' });
      const r = await sb('/rest/v1/pc_feedback', { method: 'POST', body: JSON.stringify({ username: user.username, owner_uid: user.uid, message }) });
      if (!r.ok) throw new Error(await r.text());
      return res.status(200).json({ ok: true });
    }

    if (body.action === 'create') {
      const kind = body.kind === 'svc' ? 'svc' : 'ad';
      const data = validate(kind, body.data || {});
      if (!data) return res.status(400).json({ error: 'invalid' });
      const since = new Date(Date.now() - 864e5).toISOString();
      const recent = await sb(`/rest/v1/${TABLE}?select=id&owner_uid=eq.${encodeURIComponent(user.uid)}&created_at=gte.${since}`);
      if (!recent.ok) throw new Error(await recent.text());
      if ((await recent.json()).length >= 10) return res.status(429).json({ error: 'limit' });
      data.photos = await uploadPhotos(body.data.photos);
      if (kind === 'ad' && !data.photos.length) return res.status(400).json({ error: 'invalid' });
      const r = await sb(`/rest/v1/${TABLE}`, {
        method: 'POST', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ kind, owner: user.username, owner_uid: user.uid, data })
      });
      if (!r.ok) throw new Error(await r.text());
      return res.status(200).json({ item: out((await r.json())[0]) });
    }

    if (body.action === 'delete' && id) {
      // the owner_uid filter means users can only delete their own posts
      const r = await sb(`/rest/v1/${TABLE}?id=eq.${id}&owner_uid=eq.${encodeURIComponent(user.uid)}`, { method: 'DELETE', headers: { Prefer: 'return=representation' } });
      if (!r.ok) throw new Error(await r.text());
      // remove the photos of the deleted post; a failure here only leaves unused files behind
      const names = (await r.json()).flatMap(x => (x.data && x.data.photos) || []).map(u => u.split('/').pop());
      if (names.length) {
        const d = await sb(`/storage/v1/object/${BUCKET}`, { method: 'DELETE', body: JSON.stringify({ prefixes: names }) });
        if (!d.ok) console.error('photo delete failed', await d.text());
      }
      return res.status(200).json({ ok: true });
    }

    if (body.action === 'report' && id) {
      const r = await sb('/rest/v1/rpc/pc_report', { method: 'POST', body: JSON.stringify({ p_id: id, p_uid: user.uid }) });
      if (!r.ok) throw new Error(await r.text());
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'bad request' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'server' });
  }
}
