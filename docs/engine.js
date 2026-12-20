// Stadt Land Fluss – Spiellogik. Läuft im Browser des Hosts.
window.SLF = (() => {
const STOP_SECS = 10;

const PACKS = {
  klassisch: { n: 'Klassisch', c: ['Stadt', 'Land', 'Fluss', 'Tier', 'Pflanze', 'Beruf', 'Vorname', 'Getränk', 'Essen', 'Obst oder Gemüse'] },
  alltag: { n: 'Alltag', c: ['Etwas im Kühlschrank', 'Etwas im Badezimmer', 'Kleidungsstück', 'Hobby', 'Sportart', 'Werkzeug', 'Musikinstrument', 'Süßigkeit', 'Möbelstück', 'Etwas Rundes'] },
  pop: { n: 'Popkultur', c: ['Film', 'Serie', 'Promi', 'Band oder Musiker', 'Videospiel', 'Marke', 'Automarke', 'Zeichentrickfigur', 'Song'] },
  locker: { n: 'Locker', c: ['Ausrede fürs Zuspätkommen', 'Etwas für den Urlaubskoffer', 'Geschenkidee', 'Etwas auf einer Party', 'Spitzname', 'Etwas zum Sammeln', 'Etwas, das Lärm macht', 'Etwas, das gute Laune macht'] },
  wissen: { n: 'Wissen', c: ['Hauptstadt', 'Körperteil', 'Farbe', 'Krankheit', 'Historische Person', 'Erfindung', 'Sehenswürdigkeit', 'Insel'] },
};
const PACK_INFO = Object.entries(PACKS).map(([k, p]) => ({ k, n: p.n, count: p.c.length }));
const SLF = ['Stadt', 'Land', 'Fluss'];
const EASY = 'ABCDEFGHIJKLMNOPRSTUVWZ', HARD = 'QXY';

const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, '').slice(0, n);
const norm = s => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const startsOk = (w, letter) => { const n = norm(w); return n.length > 0 && n[0] === letter.toLowerCase(); };


/* ---------------- Rooms ---------------- */
const rooms = new Map();

function newCode() {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s;
  do { s = ''; for (let i = 0; i < 4; i++) s += a[Math.floor(Math.random() * a.length)]; } while (rooms.has(s));
  return s;
}

function makeRoom(hostId) {
  const room = {
    code: newCode(), hostId, players: new Map(), ph: 'lobby', r: 0, r0: 0, R: 5,
    letter: '', cats: [], used: [], by: '', stopAt: 0, timer: null,
    cfg: { packs: ['klassisch', 'alltag', 'pop'], n: 6, R: 5, hard: false, slf: false },
    usedCats: [],
    ans: {}, votes: new Map(), sc: {}, nm: {}, rp: null, touched: Date.now(),
  };
  rooms.set(room.code, room);
  return room;
}

function addPlayer(room, id, name) {
  let p = room.players.get(id);
  if (!p) { p = { id, n: name, socks: new Set(), online: true, lastSeen: Date.now(), draft: [], sent: false, dr: 0 }; room.players.set(id, p); }
  p.n = name || p.n;
  room.nm[id] = p.n;
  return p;
}

function newRound(room) {
  const c = room.cfg;
  const all = (EASY + (c.hard ? HARD : '')).split('');
  let letters = all.filter(l => !room.used.includes(l));
  if (!letters.length) { room.used = []; letters = all; }
  room.letter = letters[Math.floor(Math.random() * letters.length)];
  room.used.push(room.letter);
  let pool = [];
  for (const k of c.packs) pool.push(...(PACKS[k]?.c || []));
  if (!pool.length) pool = PACKS.klassisch.c.slice();
  const fixed = c.slf ? SLF.slice() : [];
  pool = [...new Set(pool)].filter(x => !fixed.includes(x));
  // Kategorien erst wiederholen, wenn alle anderen einmal dran waren
  room.usedCats = (room.usedCats || []).filter(x => pool.includes(x));
  let fresh = shuffle(pool.filter(x => !room.usedCats.includes(x)));
  const need = Math.max(0, c.n - fixed.length);
  if (fresh.length < need) {
    const prev = new Set(room.cats);
    room.usedCats = fresh.slice();
    fresh = fresh.concat(shuffle(pool.filter(x => !fresh.includes(x) && !prev.has(x))), shuffle(pool.filter(x => !fresh.includes(x) && prev.has(x))));
  }
  const picked = fresh.slice(0, need);
  room.usedCats.push(...picked);
  room.cats = fixed.concat(picked);
  room.r++;
  room.ph = 'play'; room.by = ''; room.stopAt = 0; room.rp = null; room.ans = {}; room.votes = new Map();
  for (const p of room.players.values()) { p.draft = room.cats.map(() => ''); p.sent = false; p.dr = room.r; }
}

function lockAnswers(room) {
  clearTimeout(room.timer); room.timer = null;
  room.ans = {};
  for (const p of room.players.values()) {
    if (p.dr !== room.r) continue;
    room.ans[p.id] = room.cats.map((_, i) => clip(p.draft[i], 40));
  }
  room.ph = 'vote';
}

function isOut(room, key, owner) {
  const voters = Object.keys(room.ans).filter(id => id !== owner).length;
  const n = room.votes.get(key)?.size || 0;
  return voters > 0 && n * 2 > voters;
}

function scoreRound(room) {
  const rp = {};
  const ids = Object.keys(room.ans);
  ids.forEach(id => rp[id] = room.cats.map(() => 0));
  room.cats.forEach((_, ci) => {
    const valid = [];
    for (const id of ids) {
      const w = room.ans[id][ci] || '';
      if (!startsOk(w, room.letter) || isOut(room, id + ':' + ci, id)) continue;
      valid.push({ id, w: norm(w) });
    }
    for (const v of valid) rp[v.id][ci] = valid.length === 1 ? 20 : (valid.filter(o => o.w === v.w).length > 1 ? 5 : 10);
  });
  for (const id of ids) room.sc[id] = (room.sc[id] || 0) + rp[id].reduce((a, b) => a + b, 0);
  room.rp = rp;
  room.ph = 'score';
}

function stateFor(room, me) {
  const show = room.ph === 'vote' || room.ph === 'score';
  const isHost = me === room.hostId;
  const p = room.players.get(me);
  const votes = {};
  if (show) for (const [k, set] of room.votes) if (set.size) votes[k] = [...set];
  const players = [...room.players.values()]
    .filter(x => x.online || room.ph !== 'lobby')
    .map(x => ({ id: x.id, n: x.n, host: x.id === room.hostId, online: x.online, done: (room.ph === 'play' || room.ph === 'stop') && x.dr === room.r && x.sent }));
  return {
    code: room.code, ph: room.ph, r: room.r - room.r0, R: room.R, letter: room.letter, cats: room.cats, by: room.by,
    left: room.ph === 'stop' ? Math.max(0, room.stopAt + STOP_SECS * 1000 - Date.now()) : 0,
    me, isHost, players,
    draft: p && p.dr === room.r ? p.draft : null, sent: !!(p && p.dr === room.r && p.sent), inRound: !!(p && p.dr === room.r),
    ans: show ? room.ans : null, votes: show ? votes : null,
    sc: room.sc, nm: room.nm, rp: room.rp,
    cfg: isHost ? room.cfg : null, packs: isHost ? PACK_INFO : null,
  };
}

function broadcast(room) {
  room.touched = Date.now();
  persist(room);
  for (const p of room.players.values())
    for (const ws of p.socks) send(ws, { t: 'state', s: stateFor(room, p.id) });
}
const send = (ws, m) => { try { ws.send(m); } catch (e) {} };


function attach(ws, room, p) {
  detach(ws);
  ws.room = room; ws.pid = p.id;
  p.socks.add(ws); p.online = true; p.lastSeen = Date.now();
}
function detach(ws) {
  const room = ws.room; if (!room) return;
  const p = room.players.get(ws.pid);
  ws.room = null;
  if (!p) return;
  p.socks.delete(ws);
  if (!p.socks.size) { p.online = false; p.lastSeen = Date.now(); }
  broadcast(room);
}

function handle(ws, m) {
  const pid = clip(m.pid, 24);
  if (m.t === 'create') {
    if (!pid || !ws.local) return;
    const name = clip(m.name, 20).trim(); if (!name) return send(ws, { t: 'err', m: 'Bitte gib deinen Namen ein.' });
    const room = makeRoom(pid);
    attach(ws, room, addPlayer(room, pid, name));
    return broadcast(room);
  }
  if (m.t === 'join') {
    const room = rooms.get(clip(m.code, 8).toLowerCase());
    if (!room) return send(ws, { t: 'err', m: 'Diesen Raum gibt es nicht (mehr). Stimmt der Code?', gone: true });
    const name = clip(m.name, 20).trim();
    if (!pid) return;
    if (!name && !room.players.has(pid)) return send(ws, { t: 'err', m: 'Bitte gib deinen Namen ein.' });
    if (!room.players.has(pid) && room.players.size >= 20) return send(ws, { t: 'err', m: 'Der Raum ist voll.' });
    const p = addPlayer(room, pid, name);
    if ((room.ph === 'play' || room.ph === 'stop') && p.dr !== room.r) { p.draft = room.cats.map(() => ''); p.sent = false; p.dr = room.r; }
    attach(ws, room, p);
    return broadcast(room);
  }

  const room = ws.room; if (!room) return;
  const p = room.players.get(ws.pid); if (!p) return;
  const host = ws.pid === room.hostId;

  switch (m.t) {
    case 'leave': {
      p.socks.delete(ws); ws.room = null;
      room.players.delete(p.id);
      if (room.hostId === p.id) { for (const x of room.players.values()) for (const s of x.socks) send(s, { t: 'err', m: 'Der Host hat das Spiel beendet.', gone: true }); room.players.clear(); }
      if (!room.players.size) { clearTimeout(room.timer); rooms.delete(room.code); return; }
      return broadcast(room);
    }
    case 'cfg': {
      if (!host || room.ph !== 'lobby' && room.ph !== 'end') return;
      const c = m.cfg || {};
      room.cfg = {
        packs: Array.isArray(c.packs) ? c.packs.filter(k => PACKS[k]).slice(0, 10) : room.cfg.packs,
        n: Math.min(8, Math.max(4, Number(c.n) || 6)),
        R: [3, 5, 8, 10].includes(Number(c.R)) ? Number(c.R) : 5,
        hard: !!c.hard, slf: !!c.slf,
      };
      return broadcast(room);
    }
    case 'start': {
      if (!host || (room.ph !== 'lobby' && room.ph !== 'end')) return;
      room.sc = {}; room.r0 = room.r; room.R = room.cfg.R;
      for (const x of [...room.players.values()]) if (!x.online) room.players.delete(x.id);
      room.nm = {}; for (const x of room.players.values()) room.nm[x.id] = x.n;
      newRound(room);
      return broadcast(room);
    }
    case 'draft': case 'stop': case 'submit': {
      if ((room.ph !== 'play' && room.ph !== 'stop') || p.dr !== room.r || p.sent) return;
      if (Array.isArray(m.w)) p.draft = room.cats.map((_, i) => clip(m.w[i], 40));
      if (m.t === 'draft') return;
      p.sent = true;
      if (m.t === 'stop' && room.ph === 'play') {
        room.ph = 'stop'; room.by = p.n; room.stopAt = Date.now();
        room.timer = setTimeout(() => { lockAnswers(room); broadcast(room); }, STOP_SECS * 1000 + 600);
      }
      const inRound = [...room.players.values()].filter(x => x.dr === room.r && x.online);
      if (room.ph === 'stop' && inRound.every(x => x.sent)) lockAnswers(room);
      return broadcast(room);
    }
    case 'vote': {
      if (room.ph !== 'vote' || !(p.id in room.ans)) return;
      const key = clip(m.key, 40); const [owner, ci] = key.split(':');
      if (!(owner in room.ans) || owner === p.id || !(Number(ci) >= 0 && Number(ci) < room.cats.length)) return;
      let set = room.votes.get(key); if (!set) room.votes.set(key, set = new Set());
      if (set.has(p.id)) set.delete(p.id); else set.add(p.id);
      return broadcast(room);
    }
    case 'score': { if (!host || room.ph !== 'vote') return; scoreRound(room); return broadcast(room); }
    case 'next': {
      if (!host || room.ph !== 'score') return;
      if (room.r - room.r0 >= room.R) room.ph = 'end'; else newRound(room);
      return broadcast(room);
    }
    case 'lobby': { if (!host || room.ph !== 'end') return; room.ph = 'lobby'; room.sc = {}; room.rp = null; return broadcast(room); }
  }
}

function pickHost(room) {
  const next = [...room.players.values()].find(x => x.online) || room.players.values().next().value;
  if (next) room.hostId = next.id;
}


const KEY = 'slf-host-room';
function persist(room) {
  try {
    const o = { ...room, timer: null,
      players: [...room.players.values()].map(p => ({ ...p, socks: undefined, online: false })),
      votes: [...room.votes].map(([k, s]) => [k, [...s]]) };
    localStorage.setItem(KEY, JSON.stringify(o));
  } catch (e) {}
}
function restore(code) {
  let o; try { o = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
  if (!o || o.code !== code) return false;
  const room = { ...o, players: new Map(o.players.map(p => [p.id, { ...p, socks: new Set() }])), votes: new Map(o.votes.map(([k, a]) => [k, new Set(a)])), timer: null };
  if (room.ph === 'stop') {
    const left = room.stopAt + STOP_SECS * 1000 + 600 - Date.now();
    room.timer = setTimeout(() => { lockAnswers(room); broadcast(room); }, Math.max(0, left));
  }
  rooms.set(code, room);
  return true;
}
function clear() { rooms.clear(); try { localStorage.removeItem(KEY); } catch (e) {} }

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values())
    if (room.ph === 'lobby') for (const p of room.players.values())
      if (!p.online && p.id !== room.hostId && now - p.lastSeen > 60000) { room.players.delete(p.id); broadcast(room); }
}, 5000);

return { handle, detach, restore, clear };
})();
