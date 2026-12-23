// オンライン対戦の通し確認：にせの PeerJS（同じブラウザ内の BroadcastChannel）で、3台ぶん＋CPUの対戦を最後まで回す。
// 途中で、部屋に入った人の読み込み直し・離脱と復帰・部屋を作った人の読み込み直しをはさむ。
// 使い方：このフォルダの1つ上で `python3 -m http.server 8765` を動かしてから `node tests/online_test.js`
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const URL = 'http://127.0.0.1:8765/index.html?room=TESTRM';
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
const fails = [], ok = (c, msg) => { if (!c) { fails.push(msg); console.log('  NG:', msg); } };
(async () => {
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 760 } }), P = {}, errs = [];
  const open = async (who) => { const p = await ctx.newPage(); await p.addInitScript(fake, who); p.on('pageerror', (e) => errs.push(who + ': ' + e.message)); await p.goto(URL); P[who] = p; return p; };
  const st = (p) => p.evaluate(() => { const q = (s) => document.querySelector(s);
    if (!q('#over').hidden) return q('.fin') ? 'over' : q('#start') ? 'lobby-start' : q('#ready') ? 'lobby-ready' : q('.code') ? 'lobby' : 'overlay';
    if (q('#sheet.show')) return q('#gok') ? 'gok' : 'guess';
    if (q('#ok')) return 'ok'; if (q('#sub')) return 'sub';
    if (q('#act .btn.off')) return q('.seat.can') ? 'target' : q('.cd.tap') ? 'cards' : '?';
    if (q('#nx')) return 'next'; return 'wait'; });
  const act = async (p) => { const s = await st(p);
    const click = (sel) => p.evaluate((sel) => { const e = [...document.querySelectorAll(sel)]; if (e.length) e[Math.floor(Math.random() * e.length)].click(); }, sel);
    if (s === 'next') await click('#nx'); else if (s === 'ok') await click('#ok'); else if (s === 'gok') await click('#gok'); else if (s === 'sub') await click('#sub');
    else if (s === 'target') await click('.seat.can'); else if (s === 'guess') await click('.gc:not(:disabled)');
    else if (s === 'cards') await p.evaluate(() => { const e = [...document.querySelectorAll('.cd.tap')].filter((x) => x.querySelector('.num').textContent !== '10'); if (e.length) e[Math.floor(Math.random() * e.length)].click(); });
    return s; };
  const view = (p) => p.evaluate(() => VS && { tok: VS.tok, me: VS.me, turn: VS.turn, over: VS.over, deck: VS.deck.length, hands: VS.players.map((x) => x.hand.map((c) => c.v)), names: VS.players.map((x) => x.name), log: VS.log.length, res: VS.result });

  const A = await open('A'); await sleep(900);
  ok((await st(A)).startsWith('lobby'), 'A が部屋を作って待合にいる');
  const B = await open('B'), C = await open('C'); await sleep(1500);
  ok(await A.evaluate(() => lobby && lobby.players.length) === 3, '待合に3人いる');
  await B.click('#ready'); await C.click('#ready'); await sleep(500);
  await A.click('[data-t="4"]'); await sleep(300);
  ok(await st(A) === 'lobby-start', '全員の準備OKで「はじめる」が押せる');
  await A.click('#start'); await sleep(2500);
  let va = await view(A), vb = await view(B), vc = await view(C);
  ok(va && vb && vc, '3台とも盤面が出ている');
  ok(va.names.length === 4 && va.names.join() === vb.names.join(), '4人ぶんの席（1席はCPU）が同じ並び');
  ok([va.me, vb.me, vc.me].sort().join() === '0,1,2', '3人が別々の席');
  // ほかの人の手札の数字が届いていないこと
  ok(vb.hands.every((h, i) => i === vb.me || h.every((v) => v == null)), 'B には自分以外の手札の数字が届いていない');
  ok(vc.hands[vc.me].every((v) => v != null), 'C には自分の手札が見えている');

  let steps = 0, did = { reloadB: false, dropC: false, backC: false, reloadA: false }, cDown = false;
  while (steps++ < 2500) {
    for (const k of ['A', 'B', 'C']) { if (k === 'C' && cDown) continue; try { await act(P[k]); } catch (e) {} }
    await sleep(60);
    va = await view(P.A).catch(() => null); if (!va) continue;
    if (va.over) break;
    if (!did.reloadB && va.log > 6) { did.reloadB = true; await P.B.reload(); await sleep(1800); const v = await view(P.B); ok(v && v.me === vb.me, 'B が読み込み直しても同じ席にもどる'); }
    if (!did.dropC && va.log > 10) { did.dropC = true; cDown = true; await P.C.close(); await sleep(400); }
    if (did.dropC && !did.backC && va.log > 16) { did.backC = true; await open('C'); cDown = false; await sleep(1800); const v = await view(P.C); ok(v && v.me === vc.me, 'C が開き直しても同じ席にもどる'); }
    if (!did.reloadA && va.log > 22) { did.reloadA = true; const before = va.log; await P.A.reload(); for (let i = 0; i < 60; i++) { await sleep(500); if (await view(P.A).catch(() => null)) break; } await sleep(1500); const v = await view(P.A); const vb2 = await view(P.B); ok(vb2 && vb2.log >= (v ? v.log : 0) - 2, '部屋を作った人が読み込み直したあと、B もつながり直している'); ok(v && v.me === va.me && v.log >= before - 6, '部屋を作った人が読み込み直しても続きから再開する'); }
  }
  for (let i = 0; i < 30; i++) { vb = await view(P.B); if (vb && vb.over) break; await sleep(500); }
  va = await view(P.A); vb = await view(P.B); vc = cDown ? null : await view(P.C);
  ok(va && va.over, '最後まで進んだ（' + steps + '手ぶん）');
  ok(vb && vb.over && JSON.stringify(vb.res) === JSON.stringify(va.res), 'B も同じ結果を見ている');
  if (vc) ok(vc.over && JSON.stringify(vc.res) === JSON.stringify(va.res), 'C も同じ結果を見ている');
  await sleep(2000);
  ok(await st(P.A) === 'over' && await st(P.B) === 'over', '結果の画面が出ている');
  // 勝負のあと：部屋に入った人も「もう一度」を押せる。全員が押すと同じ席ではじまる
  const tok = va.tok, ups = ['A', 'B'].concat(cDown ? [] : ['C']);
  await P.B.click('#again'); await sleep(600);
  ok((await view(P.A)).over && (await P.A.evaluate(() => VS.again.length)) === 1, 'B の「もう一度」が A に伝わり、まだはじまらない');
  await P.A.screenshot({ path: '/home/claude/test/on-again.png' });
  for (const k of ups) if (k !== 'B') await P[k].click('#again');
  await sleep(2000);
  const na = await view(P.A), nb = await view(P.B);
  ok(na && !na.over && na.tok !== tok && nb && nb.tok === na.tok, '全員が押すと新しい勝負がはじまる');
  ok(na.me === va.me && nb.me === vb.me && na.names.join() === va.names.join(), '席はそのまま');
  for (let i = 0; i < 2500; i++) { for (const k of ups) { try { await act(P[k]); } catch (e) {} } await sleep(60); const v = await view(P.A).catch(() => null); if (v && v.over) break; }
  await sleep(2500);
  ok(await st(P.B) === 'over', '2回目も結果の画面が出る');
  await P.B.click('#chg'); await sleep(1000);
  ok((await st(P.A)).startsWith('lobby') && (await st(P.B)).startsWith('lobby'), '部屋に入った人の「変える」で、みんな待合にもどる');
  ok(errs.length === 0, 'ページのエラーなし: ' + errs.slice(0, 3).join(' / '));
  console.log(JSON.stringify({ did, steps, errs: errs.length, fails }));
  await P.A.screenshot({ path: '/home/claude/test/on-A.png' }); await P.B.screenshot({ path: '/home/claude/test/on-B.png' });
  await b.close(); process.exit(fails.length ? 1 : 0);
})();
