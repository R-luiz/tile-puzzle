const game = 'https://puzzle.robinluiz.fr';
const day = 86400;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const baseHeaders = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' };
const reply = (status, headers = {}, body = null) => new Response(body, { status, headers: { ...baseHeaders, ...headers } });

async function collect(request, env) {
  if (request.method !== 'POST') return reply(405, { Allow: 'POST' });
  if (request.headers.get('Origin') !== game) return reply(403);
  const cors = { 'Access-Control-Allow-Origin': game, Vary: 'Origin' };
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'text/plain') return reply(415, cors);
  // The game sends a fixed-size string, never JSON, a timestamp, or photo metadata.
  if (request.headers.get('Content-Length') !== '36') return reply(400, cors);
  const id = await request.text();
  if (id.length !== 36 || !uuid.test(id)) return reply(400, cors);
  const { success } = await env.WRITES.limit({ key: request.headers.get('CF-Connecting-IP') || 'local' });
  if (!success) return reply(429, cors);
  await env.DB.prepare('INSERT INTO players(id, last_seen) VALUES (?, unixepoch()) ON CONFLICT(id) DO UPDATE SET last_seen = excluded.last_seen').bind(id).run();
  return reply(204, cors);
}

async function authorized(request, password) {
  if (!password) return false;
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Basic ') || header.length > 1024) return false;
  const encode = new TextEncoder();
  const digest = async text => new Uint8Array(await crypto.subtle.digest('SHA-256', encode.encode(text)));
  const [actual, expected] = await Promise.all([digest(header.slice(6)), digest(btoa('robin:' + password))]);
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= actual[i] ^ expected[i];
  return difference === 0;
}

function dashboard(counts, now) {
  const cards = [['En jeu maintenant', 'live', 'Dernières 2 minutes'], ['Sur 24 heures', 'daily', 'Dernières 24 heures'], ['Sur 7 jours', 'weekly', 'Derniers 7 jours'], ['Sur 30 jours', 'monthly', 'Derniers 30 jours']];
  return `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="30"><title>Fréquentation · Tile Puzzle</title>
<style>:root{color-scheme:dark;font:16px/1.5 system-ui;background:#1e1e28;color:#fff}main{max-width:58rem;margin:auto;padding:clamp(1rem,4vw,3rem)}header p,footer,small{color:#babccc}h1{margin:.2em 0}dl{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr));margin:2rem 0}dl div{background:#2c2c3c;border-radius:.7rem;padding:1.2rem}dd{margin:0;font-size:2.7rem;font-weight:700;font-variant-numeric:tabular-nums;color:#82d8ff}dt{font-weight:600}footer{font-size:.9rem}</style>
<main><header><small>TILE PUZZLE · TABLEAU PRIVÉ</small><h1>Fréquentation du jeu</h1><p>Navigateurs ayant joué au moins un coup valide pendant la période, hors refus de mesure.</p></header><dl>${cards.map(([label, key, period]) => `<div><dt>${label}</dt><dd>${counts[key]}</dd><small>${period}</small></div>`).join('')}</dl><footer>Actualisé à ${new Date(now * 1000).toISOString().slice(11,19)} UTC · mise à jour toutes les 30 secondes.<br>Un identifiant par navigateur, renouvelé après 30 jours. Ouvrir le menu ou laisser un onglet inactif ne compte pas.</footer></main></html>`;
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/move') return collect(request, env);
    if (pathname !== '/') return reply(404);
    if (request.method !== 'GET') return reply(405, { Allow: 'GET' });
    if (!await authorized(request, env.DASHBOARD_PASSWORD)) return reply(401, { 'WWW-Authenticate': 'Basic realm="Tile Puzzle", charset="UTF-8"' });
    const now = Math.floor(Date.now() / 1000);
    const counts = await env.DB.prepare(`SELECT COUNT(*) FILTER (WHERE last_seen >= ?) AS live,
      COUNT(*) FILTER (WHERE last_seen >= ?) AS daily, COUNT(*) FILTER (WHERE last_seen >= ?) AS weekly,
      COUNT(*) AS monthly FROM players WHERE last_seen >= ?`).bind(now - 120, now - day, now - 7 * day, now - 30 * day).first();
    return reply(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }, dashboard(counts, now));
  },
  async scheduled(_event, env) {
    await env.DB.prepare('DELETE FROM players WHERE last_seen < unixepoch() - 2592000').run();
  },
};
