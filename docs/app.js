// Stadt Land Fluss – Client
{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm = s => String(s||'').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ');
const setH = (el,h) => { if (el && el._h !== h){ el._h = h; el.innerHTML = h; } };
const COLORS = ['#ffd23f','#ff8a65','#7fd1ff','#9be37a','#ffb3d9','#c9b6ff','#ffe08a','#80e0c8','#ffa94d','#b0c4ff'];
const colorOf = id => { let h=0; for (const c of String(id)) h=(h*31+c.charCodeAt(0))>>>0; return COLORS[h%COLORS.length]; };
const initial = n => esc((String(n||'?').trim()[0]||'?').toUpperCase());
const startsOk = (w, l) => { const n = norm(w); return n.length > 0 && n[0] === String(l).toLowerCase(); };
const EASY = 'ABCDEFGHIJKLMNOPRSTUVWZ';

const ls = {
  get(k){ try { return localStorage.getItem(k) } catch { return null } },
  set(k,v){ try { localStorage.setItem(k,v) } catch {} },
  del(k){ try { localStorage.removeItem(k) } catch {} }
};
let pid = ls.get('slf-pid');
if (!pid){ pid = Math.random().toString(36).slice(2,12); ls.set('slf-pid', pid); }
let session = null; try { session = JSON.parse(ls.get('slf-session')) } catch {}
let st = null;               // last state from server
let lastErr = '';
let builtKey = '', stopEnd = 0, draftT = 0;
// Öffentliche Nachrichten-Server (MQTT über verschlüsseltes WebSocket). Es werden beide
// gleichzeitig genutzt; fällt einer aus, läuft das Spiel über den anderen weiter.
const BROKERS = window.SLF_BROKERS || ['wss://broker.hivemq.com:8884/mqtt', 'wss://broker.emqx.io:8084/mqtt', 'wss://test.mosquitto.org:8081'];
const TOPIC = 'stadtlandfluss/v2/';
const rnd = () => Math.random().toString(36).slice(2, 12);
let tr = null;               // { send(m) } – Weg zum Spiel
let bus = null, gotState = false, joinT = 0, pingT = 0, hostT = 0, lastFromHost = 0, wakeLock = null;

/* ---------- Nachrichten-Bus ---------- */
function makeBus(subs, onIn){
  const seen = [], clients = [];
  for (const url of BROKERS){
    let c;
    try { c = mqtt.connect(url, { clientId:'slf_' + rnd(), reconnectPeriod:2000, connectTimeout:8000, clean:true, keepalive:20 }); }
    catch { continue; }
    c.ready = false;
    c.on('connect', () => { c.ready = false; c.subscribe(subs, { qos:1 }, err => { if (!err) { c.ready = true; busStatus(); } }); busStatus(); });
    c.on('close', () => { c.ready = false; busStatus(); }); c.on('offline', () => { c.ready = false; busStatus(); }); c.on('error', () => {});
    c.on('message', (topic, buf) => {
      let e; try { e = JSON.parse(buf.toString()); } catch { return; }
      if (!e || typeof e.id !== 'string' || seen.includes(e.id)) return;
      seen.push(e.id); if (seen.length > 400) seen.splice(0, 200);
      onIn(topic, e);
    });
    clients.push(c);
  }
  return {
    pub(topic, e){ e.id = rnd(); const s = JSON.stringify(e); for (const c of clients) if (c.connected) c.publish(topic, s, { qos:1 }); },
    up(){ return clients.some(c => c.connected && c.ready); },
    end(){ for (const c of clients) try { c.end(true); } catch {} }
  };
}
function busStatus(){
  if (!session || !bus) return;
  const el = $('#conn');
  if (bus.up()) { if (session.host || Date.now() - lastFromHost < 15000) el.classList.add('hide'); }
  else { el.textContent = 'Keine Internetverbindung – verbinde neu …'; el.classList.remove('hide'); }
}

function onMsg(m){
  if (!m || typeof m !== 'object') return;
  lastFromHost = Date.now();
  if (m.t === 'pong') { $('#conn').classList.add('hide'); return; }
  if (m.t === 'state'){
    st = m.s; lastErr = ''; gotState = true; clearTimeout(joinT);
    $('#conn').classList.add('hide');
    session = { code:st.code, name:(st.players.find(p=>p.id===pid)||{}).n || (session && session.name) || '', host:st.isHost };
    ls.set('slf-session', JSON.stringify(session));
    if (location.hash.slice(1) !== st.code) try { history.replaceState(null,'','#'+st.code) } catch {}
    if (st.ph === 'stop') stopEnd = Date.now() + st.left;
    if (st.isHost) hostPeer(st.code);
    render();
  } else if (m.t === 'err'){
    lastErr = m.m;
    if (m.gone || !st) dropSession();
    builtKey = ''; render();
  }
}
function dropSession(){
  session = null; st = null; gotState = false; ls.del('slf-session');
  clearTimeout(joinT); clearInterval(pingT); clearInterval(hostT);
  if (bus) bus.end();
  bus = null; tr = null;
  if (wakeLock) { try { wakeLock.release() } catch {} wakeLock = null; }
  $('#conn').classList.add('hide');
}

/* ---------- Host: dieses Handy ist der Raum ---------- */
const localSock = { local:true, send: m => setTimeout(() => onMsg(JSON.parse(JSON.stringify(m)))) };
function hostLocal(){ tr = { send: m => SLF.handle(localSock, m) }; }
function hostPeer(code){
  if (bus || typeof mqtt === 'undefined') return;
  const socks = new Map();   // pid → { sock, seen }
  const base = TOPIC + code;
  const sockFor = id => {
    let s = socks.get(id);
    if (!s){ s = { seen:0, sock:{ send: m => bus && bus.pub(base + '/down/' + id, { m }) } }; socks.set(id, s); }
    return s;
  };
  bus = makeBus([base + '/up'], (topic, e) => {
    const id = typeof e.pid === 'string' ? e.pid.slice(0, 24) : '';
    const m = e.m;
    if (!id || id === pid || !m || typeof m !== 'object') return;
    const s = sockFor(id); s.seen = Date.now();
    m.pid = id;
    if (m.t === 'ping'){
      if (!s.sock.room) SLF.handle(s.sock, { t:'join', pid:id, code, name:m.name });
      if (s.sock.room) s.sock.send({ t:'pong' });
      return;
    }
    try { SLF.handle(s.sock, m); } catch {}
  });
  clearInterval(hostT);
  hostT = setInterval(() => {
    for (const s of socks.values()) if (s.sock.room && Date.now() - s.seen > 15000) SLF.detach(s.sock);
    busStatus();
  }, 3000);
  keepAwake();
}
async function keepAwake(){
  try { if (!wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); } } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && session && session.host) keepAwake(); });

/* ---------- Mitspieler: über den Bus mit dem Host sprechen ---------- */
function joinPeer(code, name){
  if (typeof mqtt === 'undefined'){ lastErr = 'Verbindungsdienst konnte nicht geladen werden. Prüfe deine Internetverbindung.'; dropSession(); builtKey=''; render(); return; }
  if (bus) bus.end();
  const base = TOPIC + code;
  const nm = () => name || (session && session.name) || '';
  bus = makeBus([base + '/down/' + pid], (topic, e) => onMsg(e.m));
  tr = { send: m => bus && bus.pub(base + '/up', { pid, m }) };
  let lastJoin = 0;
  // Beitreten so lange wiederholen, bis der Host geantwortet hat
  const tryJoin = () => { if (bus && bus.up() && !gotState && Date.now() - lastJoin > 1500){ lastJoin = Date.now(); tr.send({ t:'join', pid, code, name:nm() }); } };
  clearInterval(pingT);
  lastFromHost = Date.now();
  pingT = setInterval(() => {
    if (bus && bus.up() && gotState) tr.send({ t:'ping', name:nm() });
    if (gotState && Date.now() - lastFromHost > 15000){
      $('#conn').textContent = 'Host antwortet nicht – ist die Seite beim Host noch offen?';
      $('#conn').classList.remove('hide');
    }
  }, 4000);
  const first = setInterval(() => { if (!bus || gotState) return clearInterval(first); tryJoin(); }, 250);
  clearTimeout(joinT);
  joinT = setTimeout(() => {
    if (gotState || !session) return;
    lastErr = (bus && bus.up()) ? 'Raum nicht gefunden. Stimmt der Code, und hat der Host die Seite offen?' : 'Keine Verbindung zum Internet möglich.';
    dropSession(); builtKey = ''; render();
  }, 15000);
}
function send(m){ if (tr) tr.send(m); }

/* ---------- actions ---------- */
function enter(code, name){
  ls.set('slf-name', name);
  if (code){
    session = { code, name, host:false };
    joinPeer(code, name);
  } else {
    SLF.clear();
    session = { code:'', name, host:true };
    hostLocal();
    send({ t:'create', pid, name });
  }
}
function leave(){
  send({ t:'leave' });
  if (session && session.host) SLF.clear();
  dropSession();
  try { history.replaceState(null,'',location.pathname) } catch {}
  builtKey = ''; render();
}
function readDraft(){ return [...document.querySelectorAll('.sheet input')].map(el => el.value.slice(0,40)); }
function sendDraft(){ clearTimeout(draftT); draftT = setTimeout(() => send({ t:'draft', w:readDraft() }), 300); }
function readCfg(){
  return {
    packs:[...document.querySelectorAll('input[name=pack]:checked')].map(i=>i.value),
    n:+$('#cfgN').value, R:+$('#cfgR').value, hard:$('#cfgHard').checked, slf:$('#cfgSlf').checked
  };
}
function link(){ return location.href.split('#')[0] + '#' + (st ? st.code : ''); }

/* ---------- rendering ---------- */
function screen(){
  if (!st) return session ? 'wait' : 'home';
  return st.ph === 'stop' ? 'play' : st.ph;
}
function render(){
  const sc = screen();
  const key = sc + ':' + (st ? st.code + st.r + st.isHost : '');
  $('#roomChip').classList.toggle('hide', !st);
  $('#roomChip').textContent = st ? 'Raum ' + st.code.toUpperCase() : '';
  $('#inviteBtn').classList.toggle('hide', !st);
  $('#leaveBtn').classList.toggle('hide', !session);
  if (key !== builtKey){ builtKey = key; build(sc); }
  fill(sc);
}

function plistHTML(mode){
  return st.players.map(pl => {
    let tag = pl.host ? 'Host' : '', cls = '';
    if (mode === 'play' && pl.done){ cls = 'done'; tag = 'fertig'; }
    if (!pl.online){ tag = 'offline'; }
    return `<li class="${cls}" style="${pl.online?'':'opacity:.5'}"><span class="av" style="background:${colorOf(pl.id)}">${initial(pl.n)}</span>${esc(pl.n)}${pl.id===pid?' <span class="tag">(du)</span>':''}${tag?` <span class="tag">${tag}</span>`:''}</li>`;
  }).join('');
}

function build(sc){
  const app = $('#app');
  if (sc === 'home' || sc === 'wait' && lastErr){
    const hc = (location.hash.slice(1).match(/^[a-z0-9]{4}$/i) || [''])[0];
    const name = ls.get('slf-name') || '';
    app.innerHTML = `
    <section class="hero">
      <div>
        <h2>Ein Buchstabe. Alle Handys. Wer ist am schnellsten?</h2>
        <p class="mut">Erstelle einen Raum, lass deine Freunde den QR-Code scannen und spielt live gegeneinander. Wer zuerst fertig ist, ruft Stopp – dann bleiben allen anderen noch 10 Sekunden.</p>
      </div>
      <div class="tiles" aria-hidden="true">${'STADTLAND'.split('').map(l=>`<div class="tile">${l}</div>`).join('')}</div>
    </section>
    <div class="grid2">
      <form class="card" id="joinForm">
        <h3>Spiel beitreten</h3>
        <div><label class="f" for="jCode">Raumcode</label><input type="text" id="jCode" maxlength="4" autocomplete="off" autocapitalize="characters" placeholder="z. B. K7XF" value="${esc(hc.toUpperCase())}"></div>
        <div><label class="f" for="jName">Dein Name</label><input type="text" id="jName" maxlength="20" autocomplete="nickname" value="${esc(name)}"></div>
        <p class="err ${lastErr?'':'hide'}" id="jErr">${esc(lastErr)}</p>
        <button class="btn sun" type="submit">Beitreten</button>
      </form>
      <form class="card" id="hostForm">
        <h3>Neues Spiel erstellen</h3>
        <p class="mut">Du bist Host: du wählst Kategorien und Runden und startest das Spiel. Du spielst selbst mit.</p>
        <div><label class="f" for="hName">Dein Name</label><input type="text" id="hName" maxlength="20" autocomplete="nickname" value="${esc(name)}"></div>
        <p class="err hide" id="hErr"></p>
        <button class="btn" type="submit">Raum erstellen</button>
      </form>
    </div>`;
    if (hc) setTimeout(() => (name ? $('#joinForm button') : $('#jName')).focus(), 50);
    $('#joinForm').onsubmit = e => {
      e.preventDefault();
      const c = $('#jCode').value.trim().toLowerCase(), n = $('#jName').value.trim(), er = $('#jErr');
      if (!/^[a-z0-9]{4}$/.test(c)){ er.textContent = 'Der Raumcode hat 4 Zeichen.'; er.classList.remove('hide'); return; }
      if (!n){ er.textContent = 'Bitte gib deinen Namen ein.'; er.classList.remove('hide'); return; }
      lastErr = ''; enter(c, n); builtKey = ''; render();
    };
    $('#hostForm').onsubmit = e => {
      e.preventDefault();
      const n = $('#hName').value.trim();
      if (!n){ const er = $('#hErr'); er.textContent = 'Bitte gib deinen Namen ein.'; er.classList.remove('hide'); return; }
      lastErr = ''; enter('', n); builtKey = ''; render();
    };
    return;
  }
  if (sc === 'wait'){
    app.innerHTML = `<div class="card" style="max-width:560px;margin:0 auto;text-align:center">
      <h2>Verbinde …</h2><p class="mut">Einen Moment, das Spiel wird geladen.</p>
      <button class="btn line" id="waitBack" type="button">Abbrechen</button></div>`;
    $('#waitBack').onclick = leave;
    return;
  }
  if (sc === 'lobby'){
    const c = st.cfg;
    app.innerHTML = `
    <div class="lobby">
      <div class="card">
        <div class="qr" id="lobbyQr"></div>
        <div class="code">${esc(st.code.toUpperCase())}</div>
        <p class="mut small" style="text-align:center">Mit der Handykamera scannen – kein Account, keine App.</p>
        ${st.isHost ? '<p class="hint">Dein Handy ist der Raum: Lass diese Seite während des Spiels offen und den Bildschirm an.</p>' : ''}
        <button class="btn line" id="copyLink" type="button">Link kopieren</button>
      </div>
      <div class="card">
        <h2>${st.isHost ? 'Warte auf Mitspieler' : 'Du bist drin!'}</h2>
        <p class="mut" id="lobbyInfo"></p>
        <ul class="players" id="plist"></ul>
        ${st.isHost ? `
        <h3 style="margin-top:8px">Kategorien</h3>
        <label class="sw"><input type="checkbox" id="cfgSlf" ${c.slf?'checked':''}> Stadt, Land, Fluss in jeder Runde fest dabei</label>
        <div class="pks">${st.packs.map(p=>`<label class="pk"><input type="checkbox" name="pack" value="${esc(p.k)}" ${c.packs.includes(p.k)?'checked':''}>${esc(p.n)}</label>`).join('')}</div>
        <p class="mut small" id="packHint"></p>
        <div class="row">
          <div><label class="f" for="cfgN">Kategorien pro Runde</label><select id="cfgN">${[4,5,6,7,8].map(n=>`<option ${n===c.n?'selected':''}>${n}</option>`).join('')}</select></div>
          <div><label class="f" for="cfgR">Runden</label><select id="cfgR">${[3,5,8,10].map(n=>`<option ${n===c.R?'selected':''}>${n}</option>`).join('')}</select></div>
        </div>
        <label class="sw"><input type="checkbox" id="cfgHard" ${c.hard?'checked':''}> Schwere Buchstaben (Q, X, Y)</label>
        <button class="btn sun" id="startBtn" type="button">Spiel starten</button>` : `<p class="mut">Der Host startet gleich das Spiel. Lass diese Seite offen.</p>`}
      </div>
    </div>`;
    drawQr($('#lobbyQr'));
    $('#copyLink').onclick = copyLink;
    if (st.isHost){
      const hint = () => { const cfg = readCfg(); const n = st.packs.filter(p=>cfg.packs.includes(p.k)).reduce((a,p)=>a+p.count,0); $('#packHint').textContent = n + ' Kategorien im Topf – jede Runde wird neu gemischt.'; return cfg; };
      app.querySelectorAll('.card input, .card select').forEach(el => el.onchange = () => send({ t:'cfg', cfg:hint() }));
      hint();
      $('#startBtn').onclick = () => { send({ t:'cfg', cfg:readCfg() }); send({ t:'start' }); };
    }
    return;
  }
  if (sc === 'play'){
    app.innerHTML = `
    <div class="board">
      <div class="lb">
        <div class="letter pop" id="letter">${esc(st.letter)}</div>
        <div class="meta">Runde ${st.r} von ${st.R}</div>
        <div class="small">Alles mit „${esc(st.letter)}“</div>
      </div>
      <div>
        <div id="banner"></div>
        <form class="sheet" id="sheet" autocomplete="off">
          ${st.cats.map((c,i)=>`<div><label class="f" for="f${i}">${esc(c)}</label><input type="text" id="f${i}" maxlength="40" autocapitalize="sentences" enterkeyhint="next"></div>`).join('')}
        </form>
        <h3 style="margin:28px 0 10px">Mitspieler</h3>
        <ul class="players" id="plist"></ul>
      </div>
    </div>
    <div class="stopbar"><button class="stop" id="stopBtn" type="button">Stopp!</button></div>`;
    const inputs = [...document.querySelectorAll('.sheet input')];
    inputs.forEach((el,i) => {
      el.value = (st.draft && st.draft[i]) || '';
      el.oninput = sendDraft;
      el.onkeydown = e => { if (e.key === 'Enter'){ e.preventDefault(); (inputs[i+1] || el).focus(); } };
    });
    $('#sheet').onsubmit = e => e.preventDefault();
    $('#stopBtn').onclick = () => {
      clearTimeout(draftT);
      send({ t: st.ph === 'play' ? 'stop' : 'submit', w: readDraft() });
    };
    spinLetter(st.letter);
    if (!st.sent) setTimeout(() => inputs[0]?.focus({ preventScroll:true }), 950);
    return;
  }
  if (sc === 'vote'){
    app.innerHTML = `
      <h2>Was zählt nicht?</h2>
      <p class="mut" style="margin-top:8px">Buchstabe <b>${esc(st.letter)}</b> · Tippe bei fragwürdigen Antworten auf „Zählt nicht“. Die Mehrheit der anderen entscheidet.</p>
      <div class="cats" id="votes"></div>
      <div class="actions" id="voteActions"></div>`;
    $('#votes').onclick = e => { const b = e.target.closest('[data-k]'); if (b) send({ t:'vote', key:b.dataset.k }); };
    $('#voteActions').onclick = e => { if (e.target.id === 'scoreBtn') send({ t:'score' }); };
    return;
  }
  if (sc === 'score' || sc === 'end'){
    const last = sc === 'end' || st.r >= st.R;
    app.innerHTML = sc === 'end' ? `
      <h2 style="text-align:center">Gewonnen hat <span id="winner"></span></h2>
      <div class="podium" id="podium"></div>
      <div class="card"><h3>Endstand</h3><ul class="bars" id="bars"></ul></div>
      <div class="actions">${st.isHost ? `<button class="btn sun" id="againBtn" type="button">Nochmal spielen</button>` : `<p class="mut">Der Host kann eine neue Partie starten.</p>`}</div>`
    : `
      <h2>Runde ${st.r} von ${st.R}: Punkte</h2>
      <div class="grid2" style="margin-top:20px">
        <div class="card"><h3>Gesamtstand</h3><ul class="bars" id="bars"></ul></div>
        <div class="card"><h3>Diese Runde</h3><div id="recap"></div></div>
      </div>
      <p class="mut small" style="margin-top:14px">20 Punkte: nur du hast etwas in der Kategorie · 10: eigene Antwort · 5: jemand hat dasselbe · 0: leer, falscher Buchstabe oder abgelehnt</p>
      <div class="actions">${st.isHost ? `<button class="btn sun" id="nextBtn" type="button">${last ? 'Zum Ergebnis' : 'Nächste Runde'}</button>` : `<p class="mut">Gleich geht's weiter …</p>`}</div>`;
    if (st.isHost && sc === 'score') $('#nextBtn').onclick = () => send({ t:'next' });
    if (st.isHost && sc === 'end') $('#againBtn').onclick = () => send({ t:'lobby' });
    return;
  }
}

function fill(sc){
  if (!st) return;
  if (sc === 'lobby'){
    setH($('#plist'), plistHTML('lobby'));
    const n = st.players.length;
    $('#lobbyInfo').textContent = n === 1 ? 'Noch niemand da. Zeig deinen Freunden den QR-Code.' : `${n} Spieler im Raum.`;
    if (st.isHost) $('#startBtn').textContent = n > 1 ? 'Spiel starten' : 'Allein starten';
    return;
  }
  if (sc === 'play'){
    setH($('#plist'), plistHTML('play'));
    const sb = $('#stopBtn'), inRound = st.inRound;
    sb.disabled = st.sent || !inRound;
    sb.textContent = st.sent ? 'Abgegeben' : (st.ph === 'stop' ? 'Fertig – abgeben' : 'Stopp!');
    document.querySelectorAll('.sheet input').forEach(el => el.disabled = st.sent || !inRound);
    const left = Math.max(0, Math.ceil((stopEnd - Date.now()) / 1000));
    let b = '';
    if (st.ph === 'stop') b = st.sent
      ? `<div class="banner calm"><span>${esc(st.by)} hat Stopp gerufen. Deine Antworten sind abgegeben – warte auf die anderen.</span></div>`
      : `<div class="banner hot"><span>${esc(st.by)} hat Stopp gerufen!</span><span class="n">${left} s</span></div>`;
    else if (st.sent) b = `<div class="banner calm"><span>Abgegeben. Warte auf die anderen …</span></div>`;
    setH($('#banner'), b);
    return;
  }
  if (sc === 'vote'){
    const ids = Object.keys(st.ans || {});
    const names = Object.fromEntries(st.players.map(p => [p.id, p.n]));
    const need = Math.floor((ids.length - 1) / 2) + 1;
    setH($('#votes'), st.cats.map((c, ci) => `
      <div class="card"><h3>${esc(c)}</h3><ul class="ans">${ids.map(id => {
        const w = st.ans[id][ci] || '', key = id + ':' + ci;
        const ok = startsOk(w, st.letter);
        const voters = st.votes[key] || [], cnt = voters.length, mineOn = voters.includes(pid);
        const out = ok && ids.length > 1 && cnt * 2 > ids.length - 1;
        const note = !w.trim() ? '' : (!ok ? `Fängt nicht mit ${esc(st.letter)} an` : (out ? 'Abgelehnt' : (cnt ? `${cnt} von ${need} Stimmen dagegen` : '')));
        const btn = (id !== pid && ok && ids.includes(pid)) ? `<button class="vb ${mineOn?'on':''}" type="button" data-k="${esc(key)}" aria-pressed="${mineOn}">Zählt nicht</button>` : '';
        return `<li class="${(!ok && w.trim()) || out ? 'out' : ''}"><div><div class="who">${esc(names[id] || st.nm[id] || '?')}${id===pid?' (du)':''}</div><div class="w ${w.trim()?'':'empty'}">${w.trim()?esc(w):'–'}</div>${note?`<div class="note">${note}</div>`:''}</div>${btn}</li>`;
      }).join('')}</ul></div>`).join(''));
    setH($('#voteActions'), st.isHost
      ? `<button class="btn sun" id="scoreBtn" type="button">Punkte vergeben</button><span class="mut small">Wenn alle abgestimmt haben</span>`
      : `<p class="mut">Der Host vergibt die Punkte, sobald alle abgestimmt haben.</p>`);
    return;
  }
  if (sc === 'score' || sc === 'end'){
    const sc2 = st.sc || {}, nm = st.nm || {};
    const ids = Object.keys(sc2).sort((a,b) => sc2[b] - sc2[a]);
    const max = Math.max(1, ...ids.map(i => sc2[i]));
    setH($('#bars'), ids.map((id,i) => {
      const plus = st.rp && st.rp[id] ? st.rp[id].reduce((a,b)=>a+b,0) : null;
      return `<li><span class="rk">${i+1}.</span><div class="tr"><div class="fl" style="width:${Math.max(4, sc2[id]/max*100)}%"></div><span class="nm">${esc(nm[id]||'?')}</span></div><span class="tot">${sc2[id]|0}${sc==='score'&&plus!==null?`<span class="plus">+${plus}</span>`:''}</span></li>`;
    }).join(''));
    if (sc === 'score'){
      const ans = st.ans || {};
      setH($('#recap'), `<ul class="ans">${Object.keys(ans).map(id => {
        const pts = (st.rp && st.rp[id]) || [];
        return `<li style="grid-template-columns:1fr"><div class="who">${esc(nm[id]||'?')}</div>${st.cats.map((c,ci)=>`<div style="display:flex;justify-content:space-between;gap:10px"><span><span class="mut small">${esc(c)}:</span> ${ans[id][ci]&&ans[id][ci].trim()?esc(ans[id][ci]):'–'}</span><span class="pts ${pts[ci]?'':'z'}">${pts[ci]|0}</span></div>`).join('')}</li>`;
      }).join('')}</ul>`);
    } else {
      $('#winner').textContent = ids.length ? (nm[ids[0]] || '?') : '–';
      setH($('#podium'), [1,0,2].map(i => ids[i] ? `<div class="pod p${i+1}"><div class="nm">${esc(nm[ids[i]]||'?')}</div><div class="sc">${sc2[ids[i]]|0} Punkte</div><div class="blk">${i+1}</div></div>` : '<div></div>').join(''));
    }
  }
}

/* ---------- letter spin ---------- */
let spinT = 0;
function spinLetter(final){
  clearInterval(spinT);
  const el = $('#letter'); if (!el) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches){ el.textContent = final; return; }
  let n = 0;
  spinT = setInterval(() => {
    if (++n > 14){ clearInterval(spinT); el.textContent = final; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); return; }
    el.textContent = EASY[Math.floor(Math.random() * EASY.length)];
  }, 60);
}

/* ---------- QR & invite ---------- */
function drawQr(el){
  if (!el) return;
  try { const q = qrcode(0, 'M'); q.addData(link()); q.make(); el.innerHTML = q.createSvgTag({ cellSize:4, margin:2, scalable:true }); }
  catch { el.textContent = 'QR-Code nicht verfügbar'; }
}
function toast(t){ const el = $('#toast'); el.textContent = t; el.classList.remove('hide'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.add('hide'), 2200); }
function copyLink(){
  if (navigator.clipboard) navigator.clipboard.writeText(link()).then(() => toast('Link kopiert'), () => toast(link()));
  else toast(link());
}
$('#inviteBtn').onclick = () => { drawQr($('#invQr')); $('#invCode').textContent = st.code.toUpperCase(); $('#inv').showModal(); };
$('#invClose').onclick = () => $('#inv').close();
$('#invCopy').onclick = copyLink;
let leaveArmed = false;
$('#leaveBtn').onclick = () => {
  if (st && st.isHost && st.players.length > 1 && !leaveArmed){ leaveArmed = true; toast('Nochmal tippen zum Verlassen – jemand anderes wird Host.'); setTimeout(() => leaveArmed = false, 3000); return; }
  leave();
};

/* ---------- boot ---------- */
const h = location.hash.slice(1).toLowerCase();
if (session && h && h !== session.code) { session = null; ls.del('slf-session'); }
if (session && session.host && !SLF.restore(session.code)) { session = null; ls.del('slf-session'); }
render();
if (session && session.code){
  if (session.host){ hostLocal(); send({ t:'join', pid, code:session.code, name:session.name }); }
  else joinPeer(session.code, session.name);
}
setInterval(() => { if (st && st.ph === 'stop') fill('play'); }, 250);
}
