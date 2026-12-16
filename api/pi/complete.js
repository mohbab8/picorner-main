// POST /api/pi/complete  -  Env: PI_SECRET_KEY (Mainnet app API key)
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });
  const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
  const { paymentId, txid } = body;
  if (!/^[A-Za-z0-9_-]+$/.test(paymentId || '') || !txid) return res.status(400).json({ error: 'Missing paymentId or txid' });
  const KEY = (process.env.PI_SECRET_KEY || process.env.PI_API_KEY || '').replace(/[^\x20-\x7E]/g, '').trim();
  if (!KEY) return res.status(500).json({ error: 'PI_SECRET_KEY is not configured' });
  try {
    const r = await fetch(`https://api.minepi.com/v2/payments/${paymentId}/complete`, {
      method: 'POST',
      headers: { Authorization: `Key ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ txid })
    });
    const data = await r.json().catch(() => ({}));
    return res.status(r.status).json(r.ok ? { completed: true } : { error: data });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
