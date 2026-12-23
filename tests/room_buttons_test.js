// 「部屋を作る」「部屋に入る」のボタンの確認（にせの PeerJS）。使い方は online_test.js と同じ。
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const URL = 'http://127.0.0.1:8765/index.html';
const fake = (who) => {
    try { sessionStorage.setItem('dc-pid', 'PID' + who); sessionStorage.setItem('dc-name', who); } catch (e) {}
  const bc = new BroadcastChannel('fakepeer'), peers = new Map(), conns = new Map(), rnd = () => Math.random().toString(36).slice(2);
  const ev = (o) => { const h = {}; o.on = (t, f) => { (h[t] = h[t] || []).push(f); return o; }; o.emit = (t, ...a) => (h[t] || []).slice().forEach((f) => { try { f(...a); } catch (e) { console.error('handler', e && e.stack || e); } }); };
  class Conn {
    constructor(owner, cid, remote) { ev(this); this.owner = owner; this.cid = cid; this.peer = remote; this.open = false; this.closed = false; conns.set(cid + '|' + owner.id, this); }
    send(d) { if (this.open) bc.postMessage({ q: 'data', cid: this.cid, to: this.peer, d: JSON.parse(JSON.stringify(d)) }); }
    close() { if (this.closed) return; this.closed = true; this.open = false; conns.delete(this.cid + '|' + this.owner.id); bc.postMessage({ q: 'close', cid: this.cid, to: this.peer }); setTimeout(() => this.emit('close'), 0); }
    remoteClose() { if (this.closed) return; this.closed = true; this.open = false; conns.delete(this.cid + '|' + this.owner.id); this.emit('close'); }
  }
  class Peer {
    constructor(id) {
      if (typeof id !== 'string') id = 'anon-' + rnd(); ev(this); this.id = id; this.destroyed = false; this.disconnected = false;
      const nonce = rnd(); let taken = peers.has(id); const f = (e) => { if (e.data.q === 'taken' && e.data.nonce === nonce) taken = true; };
      bc.addEventListener('message', f); bc.postMessage({ q: 'claim', id, nonce });
      setTimeout(() => { bc.removeEventListener('message', f); if (this.destroyed) return; if (taken) return this.emit('error', { type: 'unavailable-id' }); peers.set(id, this); this.emit('open', id); }, 120);
    }
    connect(to) { const c = new Conn(this, rnd(), to); bc.postMessage({ q: 'conn', to, from: this.id, cid: c.cid }); return c; }
    destroy() { if (this.destroyed) return; this.destroyed = true; if (peers.get(this.id) === this) peers.delete(this.id); [...conns.values()].filter((c) => c.owner === this).forEach((c) => c.close()); setTimeout(() => this.emit('close'), 0); }
    reconnect() {}
  }
  bc.addEventListener('message', (e) => {
    const m = e.data;
    if (m.q === 'claim') { if (peers.has(m.id)) bc.postMessage({ q: 'taken', nonce: m.nonce }); }
    else if (m.q === 'conn') { const p = peers.get(m.to); if (!p) return; const c = new Conn(p, m.cid, m.from); c.open = true; bc.postMessage({ q: 'conn-ok', cid: m.cid, to: m.from }); p.emit('connection', c); }
    else if (m.q === 'conn-ok') { const c = conns.get(m.cid + '|' + m.to); if (c && !c.closed) { c.open = true; c.emit('open'); } }
    else if (m.q === 'data') { const c = conns.get(m.cid + '|' + m.to); if (c && c.open) c.emit('data', m.d); }
    else if (m.q === 'close') { const c = conns.get(m.cid + '|' + m.to); if (c) c.remoteClose(); }
  });
  window.Peer = Peer;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [], ok = (c, msg) => { console.log(c ? '  ok:' : '  NG:', msg); if (!c) fails.push(msg); };
(async () => {
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 760 } }), errs = [];
  const open = async (who) => { const p = await ctx.newPage(); await p.addInitScript(fake, who); p.on('pageerror', (e) => errs.push(who + ': ' + e.message)); await p.goto(URL); await p.fill('#nm', who); return p; };
  const A = await open('A'); await A.screenshot({ path: '/tmp/start.png' });
  await A.click('#make'); await sleep(900);
  const code = await A.evaluate(() => net.room);
  ok(/^[A-HJ-NP-Z2-9]{6}$/.test(code || ''), '合言葉が空のまま「作る」で、合言葉が決まる: ' + code);
  ok(await A.evaluate(() => net.role) === 'host', '作った人が進行役');
  const B = await open('B'); await B.fill('#rm', code); await B.click('#join'); await sleep(1200);
  ok(await B.evaluate(() => net.role) === 'guest' && await A.evaluate(() => lobby.players.length) === 2, '「入る」で同じ部屋に入れる');
  await A.screenshot({ path: '/tmp/lobby.png' });
  const C = await open('C'); await C.fill('#rm', code); await C.click('#make'); await sleep(900);
  ok(await C.evaluate(() => net.status) === 'err' && await A.evaluate(() => lobby.players.length) === 2, '同じ合言葉で「作る」は、入らずに知らせる');
  await C.screenshot({ path: '/tmp/taken.png' });
  const D = await open('D'); await D.fill('#rm', 'ZZZZZZ'); await D.click('#join'); await sleep(11000);
  ok(await D.evaluate(() => net.status) === 'err' && await D.evaluate(() => net.role) !== 'host', 'ない部屋に「入る」は、作らずに知らせる');
  await D.screenshot({ path: '/tmp/none.png' });
  const E = await open('E'); await E.fill('#rm', ''); await E.click('#join'); await sleep(300);
  ok(await E.evaluate(() => !net.room), '合言葉なしの「入る」は進まない');
  ok(errs.length === 0, 'ページのエラーなし: ' + errs.join(' / '));
  console.log(JSON.stringify({ fails })); await b.close(); process.exit(fails.length ? 1 : 0);
})();
