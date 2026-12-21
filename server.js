// TikTok Cafe bridge: TikTok LIVE events -> Server-Sent Events for the cafe scene.
// Read-only: needs only the public @username, never a password or session cookie.
// Run:  npm install && TIKTOK_USERNAME=gamal.manga npm start
// Test without being live:  npm run simulate   (then POST /simulate/gift etc.)
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 8787);
const USERNAME = (process.env.TIKTOK_USERNAME || 'gamal.manga').replace(/^@/, '');
const clients = new Set();
const recent = [];
let seq = 0;

function tierFor(coins) {
  if (coins >= 29999) return 'castle';      // Lion / Universe: club takeover
  if (coins >= 1000) return 'dj';           // Galaxy: DJ takeover
  if (coins >= 299) return 'vip';           // scarce timed VIP seat
  if (coins >= 199) return 'spark';         // spark gun fountain
  if (coins >= 100) return 'spotlight';     // dance spotlight
  if (coins >= 30) return 'table';          // table upgrade
  if (coins >= 5) return 'outfit';          // outfit / emote
  return 'drink';                           // Rose: drink + confetti
}

function emit(type, data) {
  const event = { id: ++seq, type, at: new Date().toISOString(), ...data };
  recent.push(event); if (recent.length > 100) recent.shift();
  const line = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of clients) res.write(line);
  console.log('[event]', type, data.user || '', data.gift || '', data.coins || '');
  return event;
}

// Gift streaks report running totals; only forward the delta, and the final repeatEnd.
const streaks = new Map();
function onGift(d) {
  const coinsEach = d.diamondCount || d.giftDetails?.diamondCount || 1;
  const key = `${d.uniqueId}:${d.giftId}`;
  const repeat = d.repeatCount || 1;
  const prev = streaks.get(key) || 0;
  const delta = Math.max(0, repeat - prev);
  if (d.repeatEnd) streaks.delete(key); else streaks.set(key, repeat);
  if (!delta && !d.repeatEnd) return;
  const coins = coinsEach * Math.max(delta, d.repeatEnd ? 0 : 1);
  if (coins > 0) emit('gift', {
    user: d.nickname || d.uniqueId, uniqueId: d.uniqueId,
    avatar: d.profilePictureUrl || null,
    gift: d.giftName || 'Gift', coins, tier: tierFor(coinsEach),
    combo: repeat,
  });
}

const likeCounts = new Map();
function onLike(d) {
  const n = (likeCounts.get(d.uniqueId) || 0) + (d.likeCount || 1);
  likeCounts.set(d.uniqueId, n);
  if (n >= 5 && n - (d.likeCount || 1) < 5) {
    emit('join', { user: d.nickname || d.uniqueId, uniqueId: d.uniqueId, avatar: d.profilePictureUrl || null, via: 'likes' });
  }
}

async function connectTikTok() {
  if (!USERNAME) { console.log('No TIKTOK_USERNAME set: simulator only.'); return; }
  let TikTokLiveConnection;
  try { ({ TikTokLiveConnection } = require('tiktok-live-connector')); }
  catch { console.log('Run `npm install` first to enable the real TikTok connection. Simulator still works.'); return; }
  const conn = new TikTokLiveConnection(USERNAME, { enableExtendedGiftInfo: true });
  conn.on('chat', d => {
    if (/^!join\b/i.test(d.comment || '')) emit('join', { user: d.nickname || d.uniqueId, uniqueId: d.uniqueId, avatar: d.profilePictureUrl || null, via: 'comment' });
    else emit('chat', { user: d.nickname || d.uniqueId, uniqueId: d.uniqueId, text: String(d.comment || '').slice(0, 120) });
  });
  conn.on('gift', onGift);
  conn.on('like', onLike);
  conn.on('follow', d => emit('join', { user: d.nickname || d.uniqueId, uniqueId: d.uniqueId, avatar: d.profilePictureUrl || null, via: 'follow' }));
  conn.on('share', d => emit('share', { user: d.nickname || d.uniqueId, uniqueId: d.uniqueId }));
  conn.on('member', d => emit('member', { user: d.nickname || d.uniqueId, uniqueId: d.uniqueId }));
  conn.on('streamEnd', () => { emit('streamEnd', {}); setTimeout(connectTikTok, 30000); });
  try {
    await conn.waitUntilLive(30);
    await conn.connect();
    console.log(`Connected to TikTok LIVE @${USERNAME}`);
    emit('connected', { username: USERNAME });
  } catch (e) {
    console.log('Not live yet or connect failed, retrying in 60s:', e.message);
    setTimeout(connectTikTok, 60000);
  }
}

const SIM = {
  join: () => emit('join', { user: 'مشاهد تجريبي', uniqueId: 'sim1', via: 'comment' }),
  rose: () => emit('gift', { user: 'مشاهد تجريبي', uniqueId: 'sim1', gift: 'Rose', coins: 1, tier: 'drink', combo: 1 }),
  spotlight: () => emit('gift', { user: 'داعم', uniqueId: 'sim2', gift: 'Hand Heart', coins: 100, tier: 'spotlight', combo: 1 }),
  vip: () => emit('gift', { user: 'داعم VIP', uniqueId: 'sim3', gift: 'Money Gun', coins: 500, tier: 'vip', combo: 1 }),
  dj: () => emit('gift', { user: 'نجم الليلة', uniqueId: 'sim4', gift: 'Galaxy', coins: 1000, tier: 'dj', combo: 1 }),
  castle: () => emit('gift', { user: 'الأسطورة', uniqueId: 'sim5', gift: 'Lion', coins: 29999, tier: 'castle', combo: 1 }),
};

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.url === '/admin' && req.method === 'POST') {
    // Host control from his phone -> relayed to viewer screen on any device via SSE.
    let body = '';
    req.on('data', c => { body += c; if (body.length > 200000) req.destroy(); });
    req.on('end', () => {
      try {
        const msg = JSON.parse(body || '{}');
        if (!msg.cmd) throw new Error('no cmd');
        emit('admin', { msg });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, clients: clients.size }));
      } catch (e) { res.writeHead(400); res.end('bad admin message'); }
    });
    return;
  }
  if (req.url === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify({ type: 'hello', username: USERNAME || null })}\n\n`);
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clients.delete(res); clearInterval(ping); });
    return;
  }
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, username: USERNAME || null, clients: clients.size, events: seq }));
  }
  const sim = req.url.match(/^\/simulate\/(\w+)$/);
  if (sim && SIM[sim[1]]) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(SIM[sim[1]]()));
  }
  if (req.url === '/' || req.url === '/cafe') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'public', 'cafe.html')));
  }
  if (req.url === '/control') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'public', 'control.html')));
  }
  res.writeHead(404); res.end('not found');
});

server.listen(PORT, () => {
  console.log(`Cafe bridge on http://localhost:${PORT}  (control panel + /events)`);
  connectTikTok();
});
