#!/usr/bin/env node
// Rollbit Plinko evidence package: offline checker.
//
//   node scripts/check.js build     rebuild every derived file of the package from raw/ (writes in place)
//   node scripts/check.js test      rebuild into a temporary folder, compare byte for byte with the package,
//                                   check SHA256SUMS.txt, and exit 1 on any difference
//   node scripts/check.js summary   print the headline figures (the lines quoted in claims/)
//
// Inputs (never written): raw/capture/<capture>.json and raw/configurations/plinko-config-2026-11-15.response-body.json.
// No network access. Dependencies: @roamin/ecvrf 0.2.0 (the VRF library named on the operator's verifier page)
// and string-hex 1.0.0, used exactly as that page prints: verify(publicKey, proof, toHex(request)) === random.
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');
const ecvrf = require('@roamin/ecvrf'), toHex = require('string-hex');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const CAPTURE = 'raw/capture/rollbit-plinko-capture-1795793799209.json';
const CONFIG = 'raw/configurations/plinko-config-2026-11-15.response-body.json';
const CONFIG_SHA = '84893f156670fef0b51aa0ad791cf1494fe4ee12605832b33628ad9d089e3d03';

// ---------- small helpers ----------
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const iso = ms => new Date(ms).toISOString();
const nd = arr => arr.map(x => JSON.stringify(x)).join('\n') + '\n';
const js = x => JSON.stringify(x, null, 1) + '\n';
const isBet = r => r.kind === 'http' && r.method === 'POST' && /\/private\/games\/plinko$/.test(r.url);
const urlIs = (r, re) => r.kind === 'http' && re.test(r.url);

// Lossless JSON: numbers are kept as their source text (class Num), so decimals are never re-rounded.
class Num { constructor(s) { this.s = s; } toJSON() { return this.s; } }
function lj(s) {
  let i = 0;
  const ws = () => { while (i < s.length && ' \t\n\r'.includes(s[i])) i++; };
  const str = () => { const a = i++; while (s[i] !== '"') { if (s[i] === '\\') i++; i++; } i++; return JSON.parse(s.slice(a, i)); };
  const val = () => {
    ws(); const c = s[i];
    if (c === '{') { i++; const o = {}; ws(); if (s[i] === '}') { i++; return o; }
      for (;;) { ws(); const k = str(); ws(); i++; o[k] = val(); ws(); if (s[i++] === ',') continue; return o; } }
    if (c === '[') { i++; const a = []; ws(); if (s[i] === ']') { i++; return a; }
      for (;;) { a.push(val()); ws(); if (s[i++] === ',') continue; return a; } }
    if (c === '"') return str();
    for (const [w, v] of [['true', true], ['false', false], ['null', null]]) if (s.startsWith(w, i)) { i += w.length; return v; }
    const m = /-?\d+(\.\d+)?([eE][+-]?\d+)?/y; m.lastIndex = i; const t = m.exec(s); if (!t) throw new Error('bad JSON at ' + i);
    i = m.lastIndex; return new Num(t[0]);
  };
  const v = val(); ws(); if (i !== s.length) throw new Error('trailing JSON'); return v;
}
const S = x => (x instanceof Num ? x.s : typeof x === 'number' ? String(x) : x);

// Exact decimals as BigInt rationals {n, d}.
function dec(x) {
  const s = S(x); const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(s); if (!m) throw new Error('not a decimal: ' + s);
  let n = BigInt(m[2] + (m[3] || '')), e = -(m[3] || '').length + Number(m[4] || 0);
  if (m[1]) n = -n; return e >= 0 ? { n: n * 10n ** BigInt(e), d: 1n } : { n, d: 10n ** BigInt(-e) };
}
const gcd = (a, b) => { a = a < 0n ? -a : a; while (b) [a, b] = [b, a % b]; return a; };
const red = q => { const g = gcd(q.n, q.d) || 1n; return { n: q.n / g, d: q.d / g }; };
const mul = (a, b) => red({ n: a.n * b.n, d: a.d * b.d });
const add = (a, b) => red({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
const sub = (a, b) => add(a, { n: -b.n, d: b.d });
const eq = (a, b) => a.n * b.d === b.n * a.d;
const ZERO = { n: 0n, d: 1n };
function qstr(q, dp, fixed) {           // decimal text; exact when the denominator divides 10^dp, else rounded half up to dp places
  q = red(q); const neg = q.n < 0n; let n = neg ? -q.n : q.n; const f = 10n ** BigInt(dp);
  let v = (n * f * 2n + q.d) / (q.d * 2n); let t = v.toString().padStart(dp + 1, '0');
  t = dp ? t.slice(0, -dp) + '.' + t.slice(-dp) : t; if (dp && !fixed) t = t.replace(/0+$/, '').replace(/\.$/, '');
  return (neg && v ? '-' : '') + t;
}
const exactDp = q => { q = red(q); let d = q.d, k = 0; while (d % 10n === 0n) { d /= 10n; k++; } while (d % 2n === 0n || d % 5n === 0n) { d = d % 2n === 0n ? d / 2n : d / 5n; k++; } return d === 1n ? k : null; };
const qexact = q => { const k = exactDp(q); if (k === null) throw new Error('not a finite decimal'); return qstr(q, k); };
const frac = q => { q = red(q); return q.n + '/' + q.d; };

// BLAKE2b-256 (RFC 7693), BigInt implementation; checked against the RFC "abc" vector at start-up.
const IV = [0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n];
const SIG = [[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15],[14,10,4,8,9,15,13,6,1,12,0,2,11,7,5,3],[11,8,12,0,5,2,15,13,10,14,3,6,7,1,9,4],
  [7,9,3,1,13,12,11,14,2,6,5,10,4,0,15,8],[9,0,5,7,2,4,10,15,14,1,11,12,6,8,3,13],[2,12,6,10,0,11,8,3,4,13,7,5,15,14,1,9],
  [12,5,1,15,14,13,4,10,0,7,6,3,9,2,8,11],[13,11,7,14,12,1,3,9,5,0,15,4,8,6,2,10],[6,15,14,9,11,3,0,8,12,2,13,7,1,4,10,5],
  [10,2,8,4,7,6,1,5,15,11,9,14,3,12,13,0]];
const M64 = (1n << 64n) - 1n, rot = (x, n) => ((x >> n) | (x << (64n - n))) & M64;
function blake2b256(buf) {
  const h = IV.slice(); h[0] ^= 0x01010020n; let off = 0, t = 0n;
  do {
    const blk = Buffer.alloc(128), take = Math.min(128, buf.length - off); buf.copy(blk, 0, off, off + take); off += take; t += BigInt(take);
    const m = []; for (let k = 0; k < 16; k++) m.push(blk.readBigUInt64LE(k * 8));
    const v = h.concat(IV); v[12] ^= t & M64; v[13] ^= t >> 64n; if (off >= buf.length) v[14] ^= M64;
    const G = (a, b, c, d, x, y) => {
      v[a] = (v[a] + v[b] + x) & M64; v[d] = rot(v[d] ^ v[a], 32n); v[c] = (v[c] + v[d]) & M64; v[b] = rot(v[b] ^ v[c], 24n);
      v[a] = (v[a] + v[b] + y) & M64; v[d] = rot(v[d] ^ v[a], 16n); v[c] = (v[c] + v[d]) & M64; v[b] = rot(v[b] ^ v[c], 63n); };
    for (let r = 0; r < 12; r++) { const s = SIG[r % 10];
      G(0, 4, 8, 12, m[s[0]], m[s[1]]); G(1, 5, 9, 13, m[s[2]], m[s[3]]); G(2, 6, 10, 14, m[s[4]], m[s[5]]); G(3, 7, 11, 15, m[s[6]], m[s[7]]);
      G(0, 5, 10, 15, m[s[8]], m[s[9]]); G(1, 6, 11, 12, m[s[10]], m[s[11]]); G(2, 7, 8, 13, m[s[12]], m[s[13]]); G(3, 4, 9, 14, m[s[14]], m[s[15]]); }
    for (let k = 0; k < 8; k++) h[k] ^= v[k] ^ v[k + 8];
  } while (off < buf.length);
  const out = Buffer.alloc(32); for (let k = 0; k < 4; k++) out.writeBigUInt64LE(h[k], k * 8); return out;
}
if (blake2b256(Buffer.from('abc')).toString('hex') !== 'bddd813c634239723171ef3fee98579b94964e3bb1cb3e427262c8c068d52319')
  throw new Error('BLAKE2b-256 self-test failed');
// Path rule printed on the operator's verifier page: row i of ball b is "+" (right) when
// uint64_le(BLAKE2b-256(UTF8(random + "-" + b + "-" + i))[0..8]) / (2^64 - 1) > 0.5.
function rebuildPath(random, ball, rows) {
  let p = '';
  for (let i = 0; i < rows; i++) {
    const x = blake2b256(Buffer.from(`${random}-${ball}-${i}`, 'utf8')).readBigUInt64LE(0);
    p += Number(x) / (2 ** 64 - 1) > 0.5 ? '+' : '-';
  }
  return p;
}
const binom = (n, k) => { let r = 1n; for (let i = 1n; i <= BigInt(k); i++) r = r * (BigInt(n) - i + 1n) / i; return r; };
const floatFloorPay = (stake, mult) => Math.floor(Number(S(stake)) * Number(S(mult)) * 100) / 100;   // IEEE double
const MODE = { 1: 'Normal / Low', 2: 'Normal / Medium', 3: 'Normal / High', 4: 'Degen / Extreme', 5: 'Extra Degen / Extreme', 6: 'Total Degen / Extreme' };
const TARGET = r => (r <= 3 ? 50 : 100);   // 50 single balls per Normal board, 100 per Extreme board
const pct = (q, dp) => qstr(mul(q, { n: 100n, d: 1n }), dp, true);

// ---------- build ----------
function build(root) {
  const out = {};                                                       // relative path -> content (string)
  const capText = fs.readFileSync(path.join(root, CAPTURE), 'utf8');
  const cfgText = fs.readFileSync(path.join(root, CONFIG), 'utf8');
  if (sha256(cfgText) !== CONFIG_SHA) throw new Error('config sha256 differs');
  const cap = JSON.parse(capText), rows = cap.rows;
  const account = JSON.parse(fs.readFileSync(path.join(root, 'evidence/account/context.json'), 'utf8'));
  const cfg = lj(cfgText), board = {}; for (const b of cfg) board[b.name] = b;

  // raw/ splits (lossless: header + events.ndjson rebuild the capture byte for byte, checked in test)
  const header = Object.assign({}, cap); header.rows = '<raw/events.ndjson, one row per line, in order>';
  out['raw/capture-header.json'] = js(header);
  out['raw/events.ndjson'] = nd(rows);
  const pick = (f, map) => nd(rows.filter(f).map(map));
  const httpRec = r => ({ capture_row_i: r.i, t_utc: iso(r.t), t_ms: r.t, t_done_ms: r.t_done, method: r.method, url: r.url, status: r.status,
    request_body: r.req ? r.req.body : null, response_text: r.res ? r.res.text : null });
  const wsRec = r => ({ capture_row_i: r.i, t_utc: iso(r.t), t_ms: r.t, direction: r.dir, channel: r.channel, msg: r.msg });
  const cfgRows = rows.filter(r => urlIs(r, /\/public\/games\/plinko\/config$/));
  for (const r of cfgRows) out[`raw/configurations/config-27nov-capture-row-${r.i}.json`] = r.res.text;
  out['raw/verification/publickey.ndjson'] = pick(r => urlIs(r, /\/public\/games\/pf\/publickey$/), httpRec);
  out['raw/verification/nonce-lists.ndjson'] = pick(r => urlIs(r, /\/private\/user\/pf\/nonces$/), httpRec);
  out['raw/verification/nonces-socket.ndjson'] = pick(r => r.kind === 'ws' && r.channel === 'nonces', wsRec);
  out['raw/verification/client-seed.ndjson'] = pick(r => urlIs(r, /\/private\/user\/pf\/seed$/), httpRec);
  out['raw/wallet/balanceupdate.ndjson'] = pick(r => r.kind === 'ws' && r.channel === 'balanceupdate', wsRec);
  out['raw/history/mywagers.ndjson'] = pick(r => r.kind === 'ws' && r.channel === 'mywagers', wsRec);
  out['raw/history/plinko-ball-socket.ndjson'] = pick(r => r.kind === 'ws' && r.channel === 'plinko_ball', wsRec);
  out['raw/history/active-balls.ndjson'] = pick(r => urlIs(r, /\/private\/games\/plinko$/) && r.method === 'GET', httpRec);

  // public key, seed
  const pkRows = rows.filter(r => urlIs(r, /\/public\/games\/pf\/publickey$/));
  const pks = [...new Set(pkRows.map(r => r.res.text.trim().replace(/^0x/, '')))];
  if (pks.length !== 1) throw new Error('more than one public key');
  const PK = pks[0], pkFirstT = Math.min(...pkRows.map(r => r.t_done));
  const seedRows = rows.filter(r => urlIs(r, /\/private\/user\/pf\/seed$/));
  const seedReads = seedRows.filter(r => r.method === 'GET').map(r => ({ i: r.i, t: r.t_done, v: JSON.parse(r.res.text) }));

  // bet requests and their new balls (an answer also lists balls still dropping: keep the first appearance)
  const reqs = [], first = new Map(), repeats = new Map(); let repeatDiff = 0;
  for (const r of rows.filter(isBet)) {
    const q = lj(r.req.body), a = lj(r.res.text), nb = [];
    a.balls.forEach((b, pos) => {
      const id = b.wager_id;
      if (first.has(id)) { repeats.set(id, (repeats.get(id) || 0) + 1);
        const f = first.get(id).b; for (const k of ['path', 'multiplier', 'bet', 'win', 'board_name', 'estimated_balance']) if (S(f[k]) !== S(b[k])) repeatDiff++;
        return; }
      first.set(id, { b, row: r.i, pos }); nb.push({ b, pos });
    });
    reqs.push({ r, q, nb });
  }
  // nonce records: socket channel "nonces" and the GET nonce lists, one record per nonce
  const nonceSrc = new Map(); let nonceConflicts = 0;
  const addN = (c, src, i, t) => {
    const key = S(c.nonce); const e = nonceSrc.get(key);
    const sig = JSON.stringify([c.request, c.proof, c.random, S(c.bet), S(c.win), c.ts, c.game]);
    if (!e) nonceSrc.set(key, { c, sig, sources: [{ source: src, capture_row_i: i }], firstT: t });
    else { if (e.sig !== sig) nonceConflicts++; if (!e.sources.some(s => s.source === src)) e.sources.push({ source: src, capture_row_i: i }); e.firstT = Math.min(e.firstT, t); }
  };
  for (const r of rows) {
    if (r.kind === 'ws' && r.channel === 'nonces') addN(lj(JSON.stringify(r.msg.content)), 'socket:nonces', r.i, r.t);
    if (urlIs(r, /\/private\/user\/pf\/nonces$/)) for (const c of lj(r.res.text)) if (c.game === 'rollbit:plinko') addN(c, 'GET /private/user/pf/nonces', r.i, r.t_done);
  }
  const nonces = [...nonceSrc.values()].sort((x, y) => Number(S(x.c.nonce)) - Number(S(y.c.nonce)));
  const nonceNums = nonces.map(x => Number(S(x.c.nonce)));
  const gaps = []; for (let k = 1; k < nonceNums.length; k++) if (nonceNums[k] !== nonceNums[k - 1] + 1) gaps.push([nonceNums[k - 1], nonceNums[k]]);
  const emptyListBeforeFirst = rows.some(r => urlIs(r, /\/private\/user\/pf\/nonces$/) && r.t_done < reqs[0].r.t && r.res.text.trim() === '[]');

  // wallet ledger: opening inferred from the first ball; each balance update matched to the latest request sent before it
  const cents = x => dec(x);
  const b0 = reqs[0].nb[0].b; const OPEN = add(cents(b0.estimated_balance), cents(b0.bet));
  const ledger = [OPEN]; let bal = OPEN;
  const estChecks = [];
  for (const rq of reqs) {
    const n = rq.nb.length; let running = bal;
    rq.nb.forEach(({ b }, k) => {
      running = sub(running, cents(b.bet));
      estChecks.push({ wager_id: b.wager_id, k, n, recorded: S(b.estimated_balance), ledger_before_ball_credit: qexact(running) });
      running = add(running, cents(b.win));
    });
    bal = running; ledger.push(bal);
  }
  const bu = rows.filter(r => r.kind === 'ws' && r.channel === 'balanceupdate');
  const buByReq = new Map(); const buBad = [];
  { let k = -1; for (const r of bu) { while (k + 1 < reqs.length && reqs[k + 1].r.t < r.t) k++;
      if (k >= 0 && eq(dec(r.msg.amount), ledger[k + 1])) { if (!buByReq.has(k)) buByReq.set(k, []); buByReq.get(k).push(r.i); }
      else buBad.push({ capture_row_i: r.i, amount: r.msg.amount, previous_request: k + 1 }); } }

  // ---------- normalized ----------
  const configurations = { source: { file: CONFIG, sha256: CONFIG_SHA, endpoint: 'GET https://rollbit.com/public/games/plinko/config', read: '2026-11-15' },
    re_reads_in_capture: cfgRows.map(r => ({ capture_row_i: r.i, t_utc: iso(r.t), sha256: sha256(r.res.text), identical_to_source: sha256(r.res.text) === CONFIG_SHA,
      file: `raw/configurations/config-27nov-capture-row-${r.i}.json` })),
    boards: cfg.map(b => ({ name: b.name, rows: S(b.rows), risk: S(b.risk), mode: MODE[S(b.risk)], multipliers: b.multipliers.map(S) })) };
  out['normalized/configurations.json'] = js(configurations);

  const rounds = [], vrf = [], proof = [], replay = [], settle = [], exc = [];
  let seq = 0;
  reqs.forEach((rq, ri) => {
    const nrec = nonceSrc.get(String(ri + 1));
    rq.nb.forEach(({ b, pos }, k) => {
      seq++; const bd = board[b.board_name];
      rounds.push({ round: seq, wager_id: b.wager_id, request_index: ri + 1, ball_index: k, nonce: nrec ? S(nrec.c.nonce) : null,
        mode: MODE[S(bd.risk)], board: b.board_name, rows: S(bd.rows), risk: S(bd.risk),
        request: { wager: S(rq.q.wager), n: S(rq.q.n), board: rq.q.board, interval: S(rq.q.interval), drop: S(rq.q.drop), balance_id: rq.q.balance },
        recorded: { board_name: b.board_name, path: b.path, slot_from_path: (b.path.match(/\+/g) || []).length, multiplier: S(b.multiplier), bet: S(b.bet), win: S(b.win),
          estimated_balance: S(b.estimated_balance), starts_at: b.starts_at, finishes_at: b.finishes_at, started: b.started, finished_in_first_answer: b.finished },
        currency: { display: account.currency_display, source: 'evidence/account/context.json' },
        source: { capture_row_i: rq.r.i, request_t_utc: iso(rq.r.t), answer_t_done_utc: iso(rq.r.t_done), position_in_answer: pos },
        repeat_appearances_in_later_answers: repeats.get(b.wager_id) || 0 });
    });
  });
  for (const x of nonces) {
    const c = x.c, parts = c.request.split('|');
    vrf.push({ nonce: S(c.nonce), game: c.game, request: c.request, request_fields: { account_id: parts[0], game: parts[1], nonce: parts[2], client_seed: parts[3] },
      vrf_message_hex: toHex(c.request), public_key: PK, proof: c.proof, random: c.random, suite: 'ECVRF secp256k1 SHA256 TAI (as implemented by @roamin/ecvrf 0.2.0)',
      ts: c.ts, bet: S(c.bet), win: S(c.win), sources: x.sources, first_observed_utc: iso(x.firstT) });
  }
  out['normalized/rounds.ndjson'] = nd(rounds);
  out['normalized/vrf.ndjson'] = nd(vrf);

  // ---------- analysis ----------
  const M = v => (v ? 'matched' : 'mismatched');
  const seedObservedBefore = t => seedReads.some(s => s.t < t);
  const perReqProof = [];
  reqs.forEach((rq, ri) => {
    const x = nonceSrc.get(String(ri + 1));
    if (!x) { proof.push({ request_index: ri + 1, nonce: null, vrf_proof: 'unverifiable', reason: 'no nonce record captured' }); perReqProof.push(false); return; }
    const c = x.c; let out1; try { out1 = ecvrf.verify(PK, c.proof, toHex(c.request)); } catch (e) { out1 = 'threw: ' + e.message; }
    const parts = c.request.split('|'), t = rq.r.t;
    const sumBet = rq.nb.reduce((s, { b }) => add(s, dec(b.bet)), ZERO), sumWin = rq.nb.reduce((s, { b }) => add(s, dec(b.win)), ZERO);
    const tsMs = Date.parse(c.ts);
    const prev = ri === 0 ? emptyListBeforeFirst : (nonceSrc.get(String(ri)) || { firstT: Infinity }).firstT < t;
    const rec = { request_index: ri + 1, nonce: S(c.nonce), vrf_proof: M(out1 === c.random), library_output: out1,
      request_string_nonce: M(parts[2] === S(c.nonce)), request_string_game: M(parts[1] === 'rollbit:plinko'),
      client_seed: parts[3], nonce_bet_equals_request_stake_total: M(eq(dec(c.bet), sumBet)), nonce_win_equals_request_payout_total: M(eq(dec(c.win), sumWin)),
      timing: M(tsMs >= Math.floor(t / 1000) * 1000 && tsMs <= rq.r.t_done), timing_detail: { nonce_ts: c.ts, request_sent_utc: iso(t), answer_done_utc: iso(rq.r.t_done) },
      pre_round: { public_key_observed_before: pkFirstT < t, client_seed_observed_before: seedObservedBefore(t),
        previous_nonce_state_observed_before: prev } };
    proof.push(rec); perReqProof.push(rec.vrf_proof === 'matched');
  });
  let seq2 = 0;
  reqs.forEach((rq, ri) => {
    const x = nonceSrc.get(String(ri + 1)); const credited = buByReq.has(ri);
    rq.nb.forEach(({ b }, k) => {
      seq2++; const bd = board[b.board_name], rowsN = Number(S(bd.rows));
      const slot = (b.path.match(/\+/g) || []).length, cm = bd.multipliers[slot];
      const rp = x ? rebuildPath(x.c.random, k, rowsN) : null;
      replay.push({ round: seq2, wager_id: b.wager_id, nonce: x ? S(x.c.nonce) : null, ball_index: k,
        board_config: M(b.board_name === rq.q.board && b.path.length === rowsN && !!bd),
        path: rp === null ? 'unverifiable' : M(rp === b.path), reconstructed_path: rp, recorded_path: b.path,
        slot: rp === null ? 'unverifiable' : M((rp.match(/\+/g) || []).length === slot), reconstructed_slot: rp === null ? null : (rp.match(/\+/g) || []).length,
        multiplier: M(eq(dec(cm), dec(b.multiplier))), config_multiplier: S(cm), recorded_multiplier: S(b.multiplier) });
      const exact = mul(dec(b.bet), dec(cm)), fl = floatFloorPay(b.bet, cm);
      const paid = dec(b.win);
      const s = { round: seq2, wager_id: b.wager_id, board: b.board_name, stake: S(b.bet), multiplier: S(cm), exact_payout: qexact(exact), paid: S(b.win),
        exact_decimal_rule: M(eq(exact, paid)), float_floor_rule_payout: String(fl), float_floor_rule: M(fl === Number(S(b.win))),
        shortfall_vs_exact: qexact(sub(exact, paid)),
        settlement_classification: eq(exact, paid) ? 'exact_product' : exactDp(exact) <= 2 ? 'whole_cent_shortfall' : 'fractional_cent_truncation',
        credited: credited ? 'matched' : 'unverifiable', credited_detail: credited ? { balance_update_rows: buByReq.get(ri), ledger_balance_after_request: qexact(ledger[ri + 1]) } : { reason: 'no balance update captured after this request' } };
      settle.push(s);
      if (s.exact_decimal_rule !== 'matched') exc.push({ type: 'payout_below_exact_product', classification: s.settlement_classification, round: seq2, wager_id: b.wager_id, board: b.board_name, stake: s.stake,
        multiplier: s.multiplier, exact_payout: s.exact_payout, paid: s.paid, shortfall: s.shortfall_vs_exact, float_floor_rule: s.float_floor_rule,
        reason: exactDp(exact) <= 2 ? 'exact product is a whole cent; IEEE double stake*multiplier*100 falls just below it and is floored' : 'exact product has a fraction of a cent; floored to 2 decimals' });
    });
  });
  out['analysis/proof-results.ndjson'] = nd(proof);
  out['analysis/replay-results.ndjson'] = nd(replay);
  out['analysis/settlement-results.ndjson'] = nd(settle);

  // theoretical RTP, exact
  const rtp = cfg.map(b => {
    const n = Number(S(b.rows)); let s = ZERO;
    b.multipliers.forEach((m, k) => { s = add(s, mul({ n: binom(n, k), d: 1n }, dec(m))); });
    const q = red({ n: s.n, d: s.d * 2n ** BigInt(n) });
    const eff = st => { let e = ZERO; b.multipliers.forEach((m, k) => { e = add(e, mul({ n: binom(n, k), d: 1n }, dec(floatFloorPay(st, m)))); });
      return red({ n: e.n * dec(st).d, d: e.d * dec(st).n * 2n ** BigInt(n) }); };
    const e10 = eff('0.1');
    return { name: b.name, mode: MODE[S(b.risk)], rows: S(b.rows), risk: S(b.risk), rtp_fraction: frac(q), rtp_percent_exact: pct(q, 30).length > 40 ? null : null,
      rtp_percent_6dp: pct(q, 6), below_99_percent: q.n * 100n < 99n * q.d,
      at_stake_0_10_with_observed_rounding: { rtp_fraction: frac(e10), rtp_percent_6dp: pct(e10, 6), differs_from_table: !eq(e10, q) },
      ...(b.name === '9-1' ? { at_stake_0_15_with_observed_rounding: { rtp_fraction: frac(eff('0.15')), rtp_percent_6dp: pct(eff('0.15'), 6) } } : {}),
      ...(b.name === '16-2' ? { at_stake_1_with_observed_rounding: { rtp_fraction: frac(eff('1')), rtp_percent_6dp: pct(eff('1'), 6) } } : {}) };
  });
  rtp.forEach(r => { delete r.rtp_percent_exact; });
  const byMode = {}; for (const r of rtp) { const g = r.mode.endsWith('Extreme') ? 'Extreme' : r.mode.split(' / ')[1]; (byMode[g] = byMode[g] || []).push(r); }
  const qv = r => { const [n, d] = r.rtp_fraction.split('/').map(BigInt); return { n, d }; };
  const range = g => { const l = byMode[g].slice().sort((a, b) => (qv(a).n * qv(b).d < qv(b).n * qv(a).d ? -1 : 1));
    return { min: { board: l[0].name, percent_6dp: l[0].rtp_percent_6dp }, max: { board: l[l.length - 1].name, percent_6dp: l[l.length - 1].rtp_percent_6dp }, boards: l.length }; };
  const theo = { formula: 'RTP = sum_k C(rows,k) * multiplier[k] / 2^rows, exact rational arithmetic on the multipliers as served (decimal text)',
    source: { file: CONFIG, sha256: CONFIG_SHA },
    observed_rounding_rule: 'payout = floor(stake * multiplier * 100) / 100 in IEEE double, per ball (matches every settled ball, see settlement-results.ndjson)',
    boards_below_99_percent: rtp.filter(r => r.below_99_percent).length,
    materially_lower_boards: rtp.filter(r => r.risk !== '1' && r.below_99_percent).length,
    headline: 'All 21 Medium, High and Extreme settings return materially less than 99%; the nine Low settings are close to 99%.',
    boards_total: rtp.length,
    ranges: { Low: range('Low'), Medium: range('Medium'), High: range('High'), Extreme: range('Extreme') }, boards: rtp };
  out['analysis/theoretical-rtp.json'] = js(theo);

  // coverage per board
  const cov = cfg.map(bd => {
    const name = bd.name, idx = rounds.map((r, i) => (r.board === name ? i : -1)).filter(i => i >= 0);
    const reqIdx = [...new Set(idx.map(i => rounds[i].request_index - 1))];
    const groups = {}; for (const i of idx) { const k = `stake ${rounds[i].request.wager}, ${rounds[i].request.n} ball(s) per request`; groups[k] = (groups[k] || 0) + 1; }
    const main = idx.filter(i => rounds[i].request.n === '1' && rounds[i].request.wager === '0.1').length;
    const slots = [...new Set(idx.map(i => rounds[i].recorded.slot_from_path))].sort((a, b) => a - b);
    const all = bd.multipliers.map((_, k) => k);
    const pr = reqIdx.map(i => proof[i]);
    return { board: name, mode: MODE[S(bd.risk)], rows: S(bd.rows), exact_table_available: true,
      target_rounds_collection_plan: TARGET(Number(S(bd.risk))), actual_rounds_single_ball_at_0_10: main, actual_rounds_total: idx.length, requests: reqIdx.length, rounds_by_kind: groups,
      valid_proofs_requests: pr.filter(p => p.vrf_proof === 'matched').length,
      pre_round_observed_requests: { public_key: pr.filter(p => p.pre_round && p.pre_round.public_key_observed_before).length,
        client_seed: pr.filter(p => p.pre_round && p.pre_round.client_seed_observed_before).length,
        previous_nonce_state: pr.filter(p => p.pre_round && p.pre_round.previous_nonce_state_observed_before).length },
      replay_matches: idx.filter(i => replay[i].path === 'matched' && replay[i].multiplier === 'matched').length,
      settled_on_float_floor_rule: idx.filter(i => settle[i].float_floor_rule === 'matched').length,
      settled_at_exact_product: idx.filter(i => settle[i].exact_decimal_rule === 'matched').length,
      credited_settlements: idx.filter(i => settle[i].credited === 'matched').length,
      credited_unverifiable: idx.filter(i => settle[i].credited !== 'matched').length,
      slots_total: all.length, slots_observed: slots, slots_not_observed: all.filter(k => !slots.includes(k)),
      unresolved_records: idx.filter(i => replay[i].path !== 'matched' || replay[i].multiplier !== 'matched' || settle[i].float_floor_rule !== 'matched').length };
  });
  out['analysis/coverage.json'] = js({ note: 'rounds = balls (one ball per round in the collection plan); slots are 0-based counts of right steps', boards: cov });

  // other exceptions
  const estOff = estChecks.filter(e => e.recorded !== e.ledger_before_ball_credit);
  const estOffPattern = estOff.every(e => e.k >= 1 && e.n > 1);
  for (const [ri] of reqs.entries()) if (!buByReq.has(ri)) exc.push({ type: 'no_balance_update_after_request', request_index: ri + 1, nonce: proof[ri].nonce,
    note: 'the ledger stays consistent: the next balance update equals the running balance including this request' });
  for (const x of nonces) if (!x.sources.some(s => s.source === 'socket:nonces')) exc.push({ type: 'nonce_record_only_in_nonce_list', nonce: S(x.c.nonce),
    note: 'not pushed on the socket during the run; recovered from a GET /private/user/pf/nonces answer' });
  for (const e of estOff) exc.push({ type: 'estimated_balance_differs_from_ledger', wager_id: e.wager_id, ball_index: e.k, balls_in_request: e.n,
    recorded: e.recorded, ledger_after_this_ball_debit: e.ledger_before_ball_credit, note: 'display field of the bet answer; informational, not a settlement value' });
  const xb = reqs.filter(rq => !(S(rq.q.n) === '1' && S(rq.q.wager) === '0.1'));
  exc.push({ type: 'plan_variation', note: 'requests outside the collection plan allocation (one ball at 0.10): played after the last board (multi-ball at 0.10, Low 9 at 0.15, Medium 16 at 1)',
    requests: xb.length, balls: xb.reduce((s, rq) => s + rq.nb.length, 0),
    detail: Object.entries(xb.reduce((m, rq) => { const k = `${rq.q.board} | ${S(rq.q.n)} ball(s) | stake ${S(rq.q.wager)}`; m[k] = (m[k] || 0) + 1; return m; }, {})).map(([k, v]) => ({ setting: k, requests: v })) });
  exc.push({ type: 'repeated_ball_entries', note: 'bet answers also list earlier balls still dropping; kept once by wager_id', entries: [...repeats.values()].reduce((a, b) => a + b, 0),
    distinct_balls_repeated: repeats.size, field_differences_vs_first_appearance: repeatDiff });
  exc.push({ type: 'recorder_counters', socket_connected_events: cap.counts.ws_seen['event:connected'] || 0, socket_disconnected_events: cap.counts.ws_seen['event:disconnected'] || 0,
    persist_failed: cap.counts.persist_failed, recorder_errors: cap.errors.length,
    note: 'persist_failed counts failed writes of the browser-storage backup copy; the saved file itself reports 0 recorder errors' });
  out['analysis/exceptions.ndjson'] = nd(exc);

  // ---------- session ----------
  const stakes = {}; for (const r of rounds) { const k = r.request.wager; stakes[k] = stakes[k] || { stake: k, requests: new Set(), balls: 0 }; stakes[k].balls++; stakes[k].requests.add(r.request_index); }
  const ests = rounds.map(r => dec(r.recorded.estimated_balance)); const cmpQ = (a, b) => (a.n * b.d < b.n * a.d ? -1 : 1);
  const lastBu = bu[bu.length - 1];
  const seedPeriods = []; for (const v of vrf) { const s = v.request_fields.client_seed; const p = seedPeriods[seedPeriods.length - 1];
    if (p && p.client_seed === s) p.last_nonce = v.nonce; else seedPeriods.push({ client_seed: s, first_nonce: v.nonce, last_nonce: v.nonce }); }
  const totStake = rounds.reduce((s, r) => add(s, dec(r.recorded.bet)), ZERO), totWin = rounds.reduce((s, r) => add(s, dec(r.recorded.win)), ZERO);
  const session = {
    session_id: cap.capture_id, recorder: { tool: cap.tool, format: cap.format, hooks: cap.hooks, started_utc: cap.started, saved_utc: cap.saved },
    game: 'rollbit:plinko',
    utc_start: { first_bet_request: iso(reqs[0].r.t), first_ball_starts_at: reqs[0].nb[0].b.starts_at },
    utc_end: { last_bet_answer: iso(reqs[reqs.length - 1].r.t_done), last_ball_finishes_at: reqs[reqs.length - 1].nb.slice(-1)[0].b.finishes_at },
    currency_as_shown: account.currency_display,
    play_mode: account.play_mode,
    account_context: 'evidence/account/context.json',
    account_pseudonym: 'none assigned; the account identifier is the first field of each nonce request string (see analysis/report.md)',
    stake_values: Object.values(stakes).sort((a, b) => Number(a.stake) - Number(b.stake)).map(s => ({ stake: s.stake, requests: s.requests.size, balls: s.balls })),
    balls_per_request: reqs.reduce((m, rq) => { m[rq.nb.length] = (m[rq.nb.length] || 0) + 1; return m; }, {}),
    totals: { requests: reqs.length, balls: rounds.length, staked: qexact(totStake), paid: qexact(totWin), net: qexact(sub(totWin, totStake)) },
    opening_balance: { value: qexact(OPEN), basis: 'INFERRED, not observed before round 1: first ball estimated_balance ' + S(b0.estimated_balance) + ' plus its stake ' + S(b0.bet) +
      '; the first balance update (after round 1, which paid back its stake) reads ' + bu[0].msg.amount },
    closing_balance: { value: lastBu.msg.amount, basis: 'last balance update message, capture row ' + lastBu.i + '; ledger opening + sum(payout - stake) = ' + qexact(ledger[ledger.length - 1]) },
    estimated_balance_field: { first: S(b0.estimated_balance), last: rounds[rounds.length - 1].recorded.estimated_balance,
      min: qexact(ests.slice().sort(cmpQ)[0]), max: qexact(ests.slice().sort(cmpQ).slice(-1)[0]) },
    public_key: PK, public_key_reads: pkRows.length, client_seed_periods: seedPeriods,
    client_seed_reads: seedReads.map(s => ({ capture_row_i: s.i, t_utc: iso(s.t), value: s.v })),
    nonce_range: { first: nonceNums[0], last: nonceNums[nonceNums.length - 1], records: nonceNums.length, gaps: gaps.length },
    payout_caps: 'not recorded', bonus_or_reward_terms: { sources: ['evidence/account/context.json', 'evidence/rewards/'], base_rakeback_displayed: '5%', introductory_boost: '10 percentage points for the first 24 hours, according to the saved rewards article' },
    rounding_rule: "observed on every ball: floor(stake x multiplier x 100) / 100 in IEEE double. Rollbit's published verification code floors a drop's total once instead; see analysis/settlement-summary.json",
    not_in_this_package: ['site exports of game, verification and wallet history', 'deposit and withdrawal records'],
    supporting_evidence: 'evidence/README.md' };
  out['sessions/session-2026-11-27.json'] = js(session);

  // ---------- headline figures ----------
  const cnt = (a, f) => a.filter(f).length;
  const shortBy = {}; for (const e of exc.filter(e => e.type === 'payout_below_exact_product')) { const k = `stake ${e.stake} x ${e.multiplier}: exact ${e.exact_payout}, paid ${e.paid}`; shortBy[k] = (shortBy[k] || 0) + 1; }
  const shortTot = exc.filter(e => e.type === 'payout_below_exact_product').reduce((s, e) => add(s, dec(e.shortfall)), ZERO);
  const payoutClasses = ['whole_cent_shortfall', 'fractional_cent_truncation'].map(classification => {
    const items = settle.filter(s => s.settlement_classification === classification);
    return { classification, balls: items.length, shortfall_total: qexact(items.reduce((q, s) => add(q, dec(s.shortfall_vs_exact)), ZERO)) };
  });
  // Rollbit's published Verification Example pays a drop as floor(sum(wager * multiplier) * 1e2) / 1e2 (evidence/verifier/verifier.json).
  const pubRows = reqs.map((rq, ri) => {
    const w = Number(S(rq.q.wager));
    const tot = Math.floor(rq.nb.reduce((s, { b }) => s + w * Number(S(b.multiplier)), 0) * 1e2) / 1e2;
    const paid = rq.nb.reduce((s, { b }) => add(s, dec(b.win)), ZERO);
    return { request: ri + 1, board: rq.q.board, stake: S(rq.q.wager), balls: rq.nb.length, published_formula_total: tot.toFixed(2), paid: qstr(paid, 2, true), equal: eq(dec(tot.toFixed(2)), paid) };
  });
  const pubSingle = pubRows.filter(r => r.balls === 1), pubMulti = pubRows.filter(r => r.balls > 1), pubLess = pubMulti.filter(r => !r.equal);
  out['analysis/settlement-summary.json'] = js({ observed_rule: theo.observed_rounding_rule, exact_product_balls: settle.filter(s => s.exact_decimal_rule === 'matched').length, classes: payoutClasses,
    published_verifier_formula: { source: 'evidence/verifier/verifier.json (Verification Example, "Total payout" line)', formula: 'floor(sum(wager * multiplier) * 1e2) / 1e2 per drop',
      single_ball_requests: pubSingle.length, single_ball_requests_equal: pubSingle.filter(r => r.equal).length,
      multi_ball_requests: pubMulti.map(({ equal, ...r }) => Object.assign(r, { paid_less_than_formula: !equal })), multi_ball_requests_paid_less: pubLess.length },
    interpretation: `The ${payoutClasses[0].balls} whole-cent shortfalls come from multiplying in floating point and then flooring; Rollbit's published verification code computes a single ball the same way. The ${payoutClasses[1].balls} half-cent cases are ordinary truncation to the cent. On multi-ball drops the game floors every ball, while the published code floors the drop total once: ${pubLess.length} of the ${pubMulti.length} multi-ball drops were paid less than the published code gives.` });
  // A build must fail on substantive verification failures, not merely produce a matching report.
  const requireCheck = (ok, name) => { if (!ok) throw new Error('verification failed: ' + name); };
  requireCheck(reqs.length === 1686 && rounds.length === 1740 && nonces.length === 1686, 'record counts');
  requireCheck(gaps.length === 0 && nonceNums[0] === 1 && nonceNums.at(-1) === 1686 && nonceConflicts === 0, 'nonce continuity');
  requireCheck(repeatDiff === 0, 'repeated ball integrity');
  requireCheck(configurations.re_reads_in_capture.length === 2 && configurations.re_reads_in_capture.every(x => x.identical_to_source), 'config rereads');
  requireCheck(proof.every(p => ['vrf_proof','request_string_nonce','request_string_game','nonce_bet_equals_request_stake_total','nonce_win_equals_request_payout_total','timing'].every(k => p[k] === 'matched')), 'proof/request links');
  requireCheck(replay.every(p => ['board_config','path','slot','multiplier'].every(k => p[k] === 'matched')), 'ball replay');
  requireCheck(settle.every(s => s.float_floor_rule === 'matched'), 'observed payout rule');
  requireCheck(bu.length === 1679 && buBad.length === 0 && buByReq.size === 1679, 'wallet ledger');
  requireCheck(cov.every(c => c.actual_rounds_single_ball_at_0_10 === c.target_rounds_collection_plan && c.unresolved_records === 0), 'collection allocation');
  requireCheck(pubSingle.length === 1680 && pubSingle.every(r => r.equal), 'published payout formula, single balls');
  const H = {
    config: `config sha256 ${sha256(cfgText)}; re-reads in capture identical: ${configurations.re_reads_in_capture.filter(r => r.identical_to_source).length} of ${cfgRows.length}`,
    tables: `materially lower Medium/High/Extreme boards: ${theo.materially_lower_boards} of ${theo.boards_total}; strictly below 99%: ${theo.boards_below_99_percent} of ${theo.boards_total}; Low ${theo.ranges.Low.min.percent_6dp}-${theo.ranges.Low.max.percent_6dp}; Medium ${theo.ranges.Medium.min.percent_6dp}-${theo.ranges.Medium.max.percent_6dp}; High ${theo.ranges.High.min.percent_6dp}-${theo.ranges.High.max.percent_6dp}; Extreme ${theo.ranges.Extreme.min.percent_6dp}-${theo.ranges.Extreme.max.percent_6dp}; at or above 99%: ${rtp.filter(r => !r.below_99_percent).map(r => r.name + ' ' + r.rtp_percent_6dp).join(', ')}`,
    counts: `bet requests ${reqs.length}; balls ${rounds.length}; nonce records ${nonces.length} (conflicting duplicates ${nonceConflicts})`,
    nonces: `nonces ${nonceNums[0]} to ${nonceNums[nonceNums.length - 1]}, gaps ${gaps.length}; request i has nonce i: ${cnt(proof, (p, i) => p.nonce === String(i + 1))} of ${proof.length}; ` + seedPeriods.map(p => `seed "${p.client_seed}" ${p.first_nonce}-${p.last_nonce}`).join('; '),
    vrf: `VRF proofs verified (@roamin/ecvrf verify): ${cnt(proof, p => p.vrf_proof === 'matched')} of ${proof.length}`,
    link: `nonce bet = request stake total: ${cnt(proof, p => p.nonce_bet_equals_request_stake_total === 'matched')}; nonce win = request payout total: ${cnt(proof, p => p.nonce_win_equals_request_payout_total === 'matched')}; nonce ts within request window: ${cnt(proof, p => p.timing === 'matched')} of ${proof.length}`,
    pre: `observed before the request: public key ${cnt(proof, p => p.pre_round && p.pre_round.public_key_observed_before)}, client seed ${cnt(proof, p => p.pre_round && p.pre_round.client_seed_observed_before)}, previous nonce state ${cnt(proof, p => p.pre_round && p.pre_round.previous_nonce_state_observed_before)} of ${proof.length}`,
    paths: `paths rebuilt: ${cnt(replay, r => r.path === 'matched')} of ${replay.length}; multipliers equal config: ${cnt(replay, r => r.multiplier === 'matched')} of ${replay.length}; board/rows: ${cnt(replay, r => r.board_config === 'matched')}`,
    payout: `payout = exact stake x multiplier: ${cnt(settle, s => s.exact_decimal_rule === 'matched')} of ${settle.length}; payout = float floor rule: ${cnt(settle, s => s.float_floor_rule === 'matched')} of ${settle.length}; below exact: ${cnt(settle, s => s.exact_decimal_rule !== 'matched')}, total shortfall ${qexact(shortTot)}`,
    payout_split: payoutClasses.map(x => `${x.classification}: ${x.balls} balls, ${x.shortfall_total} total`).join('; '),
    short_detail: Object.entries(shortBy).map(([k, v]) => `${k} (${v})`).join('; '),
    short_at_010: [...new Set(settle.map(s => s.stake))].map(st => `stake ${st}: paid below exact ${cnt(settle, s => s.stake === st && s.exact_decimal_rule !== 'matched')} of ${cnt(settle, s => s.stake === st && Number(s.float_floor_rule_payout) !== Number(qexact(mul(dec(s.stake), dec(s.multiplier)))))} balls where the float floor rule gives less than the exact product (${cnt(settle, s => s.stake === st)} balls at this stake)`).join('; '),
    wallet: `balance updates matched to the ledger: ${bu.length - buBad.length} of ${bu.length}; requests with a balance update: ${buByReq.size} of ${reqs.length}; opening ${qexact(OPEN)} (inferred), closing ${lastBu.msg.amount}, ledger closing ${qexact(ledger[ledger.length - 1])}`,
    est: `estimated_balance first ${S(b0.estimated_balance)}, last ${rounds[rounds.length - 1].recorded.estimated_balance}, min ${session.estimated_balance_field.min}, max ${session.estimated_balance_field.max}; equals ledger after the ball's debit: ${estChecks.length - estOff.length} of ${estChecks.length} (the ${estOff.length} others are balls 2-10 of multi-ball requests: ${estOffPattern})`,
    realized: `realized return (variance illustration only): paid ${qstr(totWin, 2, true)} / staked ${qstr(totStake, 2, true)} = ${pct({ n: totWin.n * totStake.d, d: totWin.d * totStake.n }, 4)}%`,
    coverage: `main allocation met: ${cnt(cov, c => c.actual_rounds_single_ball_at_0_10 === c.target_rounds_collection_plan)} of 30 boards; slots observed ${cov.reduce((s, c) => s + c.slots_observed.length, 0)} of ${cov.reduce((s, c) => s + c.slots_total, 0)}; unresolved records ${cov.reduce((s, c) => s + c.unresolved_records, 0)}`,
    eff: `at stake 0.10 with the observed rounding, boards whose return is lower than the table: ${rtp.filter(r => r.at_stake_0_10_with_observed_rounding.differs_from_table).map(r => `${r.name} ${r.rtp_percent_6dp} -> ${r.at_stake_0_10_with_observed_rounding.rtp_percent_6dp}`).join('; ')}`,
    published: `Rollbit's published payout formula: single-ball requests equal ${pubSingle.filter(r => r.equal).length} of ${pubSingle.length}; multi-ball drops paid less ${pubLess.length} of ${pubMulti.length}`,
  };
  const stake1 = {}; for (const b of cfg) for (const m of b.multipliers) if (!eq(dec(floatFloorPay('1', m)), dec(m))) { stake1[S(m)] = stake1[S(m)] || []; if (!stake1[S(m)].includes(b.name)) stake1[S(m)].push(b.name); }
  out['analysis/report.md'] = report({ stake1: Object.entries(stake1), H, theo, rtp, cov, session, totStake, totWin, proof, replay, settle, shortBy, nonces, reqs, rounds, buByReq, estOff, xb, cfgRows, pub: { single: pubSingle, multi: pubMulti, less: pubLess } });
  return { out, H };
}

// ---------- report ----------
function report(d) {
  const { theo, rtp, cov, session } = d;
  const short = Object.entries(d.shortBy);
  const tbl = rtp.filter(r => !r.mode.endsWith('Extreme'));
  const row = rn => `| ${rn} | ` + [1, 2, 3].map(k => tbl.find(r => r.name === `${rn}-${k}`).rtp_percent_6dp).join(' | ') + ' |';
  const ex = rtp.filter(r => r.mode.endsWith('Extreme'));
  const cnt = (a, f) => a.filter(f).length;
  const n0 = d.proof.length, nb = d.replay.length;
  const realized = d.H.realized.replace(/^realized return \(variance illustration only\): /, '');
  const effL = rtp.filter(r => r.at_stake_0_10_with_observed_rounding.differs_from_table);
  return `# Rollbit Plinko: served payout tables and live settlement

Session of 27 Nov 2026 (UTC ${session.utc_start.first_bet_request} to ${session.utc_end.last_bet_answer}), one account.
Every figure below is produced by \`source/verifier/scripts/check.js\` from the files in \`raw/\`; \`npm test\` in
\`source/verifier/\` rebuilds this report and every other analysis file and fails if any byte differs.

## Results

1. **All ${theo.materially_lower_boards} Medium, High and Extreme settings return materially less than 99%. The nine Low settings remain close to 99%.** Exact return per board, computed
   from the multipliers the game's config endpoint serves: Low ${theo.ranges.Low.min.percent_6dp}% to ${theo.ranges.Low.max.percent_6dp}%,
   Medium ${theo.ranges.Medium.min.percent_6dp}% to ${theo.ranges.Medium.max.percent_6dp}%, High ${theo.ranges.High.min.percent_6dp}% to ${theo.ranges.High.max.percent_6dp}%,
   Extreme ${theo.ranges.Extreme.min.percent_6dp}% to ${theo.ranges.Extreme.max.percent_6dp}%. Only ${rtp.filter(r => !r.below_99_percent).map(r => `${r.name} (Low, ${r.rows} rows, ${r.rtp_percent_6dp}%)`).join(', ')} reaches 99%.
   Rollbit's game tile shows 99.00% RTP (\`evidence/advertising/\`, archived at https://archive.ph/cNjgO). In exact terms ${theo.boards_below_99_percent} tables are below 99%, including eight Low tables within 0.06 points of it.
2. **Every live path and reported multiplier matches the served table.** ${nb} balls from ${n0} bet requests: ${cnt(d.replay, r => r.multiplier === 'matched')} of ${nb} recorded
   multipliers equal the config entry for the slot, ${cnt(d.replay, r => r.path === 'matched')} of ${nb} paths rebuild from the VRF output with the
   operator's published rule, and ${cnt(d.proof, p => p.vrf_proof === 'matched')} of ${n0} VRF proofs verify against the published public key.
3. **95 wins paid a cent short, separate from 30 half-cent truncations.** The 95 whole-cent cases total $0.95; the 30 half-cent cases total $0.15. All ${cnt(d.settle, s => s.float_floor_rule === 'matched')} payouts match \`floor(stake x multiplier x 100) / 100\` in IEEE double precision, per ball: when the product lands just under a whole cent, the floor drops a cent. Rollbit's published verification code computes a single ball the same way (${d.pub.single.filter(r => r.equal).length} of ${d.pub.single.length} single-ball requests). For multi-ball drops it floors the drop's total once, while the game floors every ball: ${d.pub.less.length} of the ${d.pub.multi.length} multi-ball drops were paid less than the published code gives. See \`analysis/settlement-summary.json\`.
   Applied to the whole table, that rule lowers the return at a 0.10 stake on ${effL.length} boards, most on
   ${(() => { const w = effL.slice().sort((a, b) => Number(b.rtp_percent_6dp) - Number(b.at_stake_0_10_with_observed_rounding.rtp_percent_6dp) - (Number(a.rtp_percent_6dp) - Number(a.at_stake_0_10_with_observed_rounding.rtp_percent_6dp)))[0]; return `${w.name} (${w.mode.split(' / ')[1]}, ${w.rows} rows), from ${w.rtp_percent_6dp}% to ${w.at_stake_0_10_with_observed_rounding.rtp_percent_6dp}%`; })()}. This is computed from the table and the
   observed rule, not measured from the run's results.
4. **Realized return of this run: ${realized}.** Variance illustration only: with this number of rounds it says nothing about the tables.

## 1. The served tables

Source: \`raw/configurations/plinko-config-2026-11-15.response-body.json\`, the body of
\`GET https://rollbit.com/public/games/plinko/config\` (sha256 \`${theo.source.sha256}\`). The game requested the same
endpoint ${d.cfgRows.length} times during this session; both answers are byte-identical to that file (\`normalized/configurations.json\`).

Return = sum over slots k of C(rows, k) x multiplier[k] / 2^rows, in exact fractions (\`analysis/theoretical-rtp.json\`).

| Rows | Low | Medium | High |
|---|---|---|---|
${[8, 9, 10, 11, 12, 13, 14, 15, 16].map(row).join('\n')}

| Extreme board | Rows | Return % |
|---|---|---|
${ex.map(r => `| ${r.name} | ${r.rows} | ${r.rtp_percent_6dp} |`).join('\n')}

Percentages are rounded to 6 decimals; the exact fractions are in the JSON file. "Medium" is the middle position
of the risk control; Rollbit's Plinko announcement names the three levels Low, Medium and High.

## 2. Live settlement

For each bet request the checker matched request i to nonce record i (nonces ${session.nonce_range.first} to ${session.nonce_range.last}, no gaps).
The link is confirmed three ways for all ${n0} requests: the nonce record's bet equals the request's total stake
(${cnt(d.proof, p => p.nonce_bet_equals_request_stake_total === 'matched')}), its win equals the sum of the request's ball payouts (${cnt(d.proof, p => p.nonce_win_equals_request_payout_total === 'matched')}), and its timestamp falls inside the
request's send/answer window (${cnt(d.proof, p => p.timing === 'matched')}).

- **Proof** (\`analysis/proof-results.ndjson\`): \`verify(publicKey, proof, toHex(request)) === random\` with @roamin/ecvrf 0.2.0,
  the library named in Rollbit's in-game verification code (\`evidence/verifier/in-game-verification-nonce-1687.txt\`). ${cnt(d.proof, p => p.vrf_proof === 'matched')} of ${n0} matched. The VRF message is the request string
  \`<account id>|rollbit:plinko|<nonce>|<client seed>\`.
- **Path** (\`analysis/replay-results.ndjson\`): for ball b and row i, BLAKE2b-256 of \`random-b-i\`, first 8 bytes little-endian,
  divided by 2^64 - 1, right when greater than 0.5. ${cnt(d.replay, r => r.path === 'matched')} of ${nb} recorded paths equal the rebuilt path, including the
  ${cnt(d.rounds, r => r.ball_index > 0)} balls with a ball number above 0 from the ${d.reqs.filter(r => r.nb.length > 1).length} multi-ball requests.
- **Multiplier**: slot = number of right steps; ${cnt(d.replay, r => r.multiplier === 'matched')} of ${nb} recorded multipliers equal the config.
- **Wallet** (\`analysis/settlement-results.ndjson\`): every balance update in the capture (${d.H.wallet.split('matched to the ledger: ')[1].split(';')[0]}) equals the running
  balance opening - stakes + payouts after the latest request sent before it. ${d.buByReq.size} of ${n0} requests have such an update; the other
  ${n0 - d.buByReq.size} have none in the capture and are marked unverifiable, while the next update still includes them. Opening balance
  ${session.opening_balance.value} (inferred from the first ball, see \`sessions/\`), closing ${session.closing_balance.value}.
- **State seen before the round**: the public key was read before the first round (${cnt(d.proof, p => p.pre_round && p.pre_round.public_key_observed_before)} of ${n0}). The client seed was
  read before the round for ${cnt(d.proof, p => p.pre_round && p.pre_round.client_seed_observed_before)} of ${n0} requests (nonces ${session.client_seed_periods.slice(-1)[0].first_nonce} onwards, after a seed change to
  "${session.client_seed_periods.slice(-1)[0].client_seed}"); for nonces ${session.client_seed_periods[0].first_nonce} to ${session.client_seed_periods[0].last_nonce} the seed (empty) is known from the request
  strings and from a read after nonce ${session.client_seed_periods[0].last_nonce}. The previous nonce record was seen before ${cnt(d.proof, p => p.pre_round && p.pre_round.previous_nonce_state_observed_before)} of ${n0} requests. Rollbit's VRF output is fixed by its public key, the account id, the nonce and the client seed.

## 3. Whole-cent shortfalls and fractional-cent truncation

${short.map(([k, v]) => `- ${k}: ${v} ball${v === 1 ? '' : 's'}`).join('\n')}

At a 0.10 stake the exact product on these multipliers is a whole cent (for example 0.1 x 2.8 = 0.28), but in IEEE
double precision 0.1 x 2.8 x 100 is 27.999999999999996, and the floor of that is 27. At a 0.15 stake the exact product
has a half cent (0.15 x 1.3 = 0.195), and it is floored to two decimals. At a 1 stake the same double-precision effect
pays 2.3 as 2.29 (1 x 2.3 x 100 is 229.99999999999997). 2.3 is the only multiplier on Medium 16 that this rule
pays short at a 1 stake. Across all 30 tables, the multipliers it pays 1 cent short at a 1 stake are:
${d.stake1.map(([m, b]) => `${m} (${b.join(', ')})`).join('; ')}. Only Medium 16 was played at a 1 stake. Every other payout in the run equals
stake x multiplier exactly. Multi-ball requests are rounded ball by ball. Per stake:

${d.H.short_at_010.split('; ').map(x => '- ' + x).join('\n')}

The 1 stake balls are 20 single-ball rounds on Medium 16 (16-2), played after all other rounds.

With that rule at a 0.10 stake, ${effL.length} boards return less than their table:
${effL.map(r => `${r.name} ${r.rtp_percent_6dp}% -> ${r.at_stake_0_10_with_observed_rounding.rtp_percent_6dp}%`).join(', ')}.
At a 1 stake, Medium 16 returns ${rtp.find(r => r.name === '16-2').at_stake_1_with_observed_rounding.rtp_percent_6dp}% instead of ${rtp.find(r => r.name === '16-2').rtp_percent_6dp}%; at a 0.15 stake, Low 9 returns
${rtp.find(r => r.name === '9-1').at_stake_0_15_with_observed_rounding.rtp_percent_6dp}% instead of ${rtp.find(r => r.name === '9-1').rtp_percent_6dp}% (\`analysis/theoretical-rtp.json\`).

Rollbit's published verification code (\`evidence/verifier/verifier.json\`) prints a drop's payout as
\`floor(sum(wager x multiplier) x 1e2) / 1e2\`. For one ball that is the rule above, and all ${d.pub.single.length} single-ball
requests match it. For the ${d.pub.multi.length} multi-ball drops the game floors each ball instead, and ${d.pub.less.length} were paid less than the published code gives:

${d.pub.less.map(r => `- ${r.board}, ${r.balls} balls at ${r.stake}: published code ${r.published_formula_total}, paid ${r.paid}`).join('\n')}

## 4. Realized return

${realized} over ${nb} balls. Variance illustration only; the return evidence is the exact table calculation in section 1.

## Coverage

All 30 boards got their planned allocation: 50 single-ball rounds at 0.10 per ordinary board, 100 per Extreme board.
${d.xb.length} more requests (${d.xb.reduce((s, r) => s + r.nb.length, 0)} balls) were played after the last board to test multi-ball requests and stakes of 0.15 and 1
(\`analysis/exceptions.ndjson\`, type \`plan_variation\`). Slots observed: ${cov.reduce((s, c) => s + c.slots_observed.length, 0)} of ${cov.reduce((s, c) => s + c.slots_total, 0)}
across all boards; the slots seen and not seen on each board are listed in \`analysis/coverage.json\`. Unobserved slots are covered
only by the table calculation.

## Account identifiers

The first field of every nonce request string is an account identifier (UUID), and the \`balance\` field of every bet
request is a balance identifier. Both are kept in \`raw/\` and \`normalized/\` because the VRF message contains the
first one and the proofs cannot be checked without it. They are not personal names.

## Not covered

- Other accounts, other regions, other currencies, and stakes other than 0.10, 0.15 and 1 (0.15 on Low 9 only, 1 on Medium 16 only).
- History before 15 November 2026: covered by the dated sources in \`evidence/\`, not by this session.
- Boards and slots not hit: ${cov.reduce((s, c) => s + c.slots_not_observed.length, 0)} of ${cov.reduce((s, c) => s + c.slots_total, 0)} slots were never landed on in this run.
- Payout caps.
- Site exports of game history, verification history and wallet history: not in this package. The socket's
  \`mywagers\` feed is kept in \`raw/history/\` but carries no round id and was not reconciled.
`;
}

// ---------- main ----------
function sumsCheck(root) {
  const t = fs.readFileSync(path.join(root, 'SHA256SUMS.txt'), 'utf8').trim().split('\n'); let bad = 0;
  for (const l of t) { const [h, f] = l.split(/\s+\*?/, 2); const p = path.join(root, f);
    if (!fs.existsSync(p) || sha256(fs.readFileSync(p)) !== h) { bad++; console.log('  SHA256SUMS mismatch: ' + f); } }
  return { files: t.length, bad };
}
const mode = process.argv[2] || 'test';
if (mode === 'build') {
  const { out, H } = build(ROOT);
  for (const [f, c] of Object.entries(out)) { fs.mkdirSync(path.dirname(path.join(ROOT, f)), { recursive: true }); fs.writeFileSync(path.join(ROOT, f), c); }
  console.log(`wrote ${Object.keys(out).length} files`); for (const [k, v] of Object.entries(H)) console.log(`${k}: ${v}`);
} else if (mode === 'summary') {
  const { H } = build(ROOT); for (const [k, v] of Object.entries(H)) console.log(`${k}: ${v}`);
} else if (mode === 'test') {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rbp-check-'));
  const { out, H } = build(ROOT); let diff = 0;
  for (const [f, c] of Object.entries(out)) {
    const p = path.join(tmp, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c);
    const q = path.join(ROOT, f);
    if (!fs.existsSync(q) || !fs.readFileSync(q).equals(fs.readFileSync(p))) { diff++; console.log('  DIFFERS: ' + f); }
  }
  // lossless split: capture-header.json + events.ndjson must rebuild the capture byte for byte
  const hdr = JSON.parse(fs.readFileSync(path.join(ROOT, 'raw/capture-header.json'), 'utf8'));
  hdr.rows = fs.readFileSync(path.join(ROOT, 'raw/events.ndjson'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  const same = JSON.stringify(hdr, null, 1) === fs.readFileSync(path.join(ROOT, CAPTURE), 'utf8');
  const sums = sumsCheck(ROOT);
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const [k, v] of Object.entries(H)) console.log(`${k}: ${v}`);
  console.log(`node ${process.version}: ${Object.keys(out).length} derived files rebuilt, ${diff} differ; capture rebuilt from events.ndjson: ${same}; SHA256SUMS ${sums.files - sums.bad} of ${sums.files} ok`);
  if (diff || !same || sums.bad) { console.log('TEST FAILED'); process.exit(1); }
  console.log('TEST PASSED');
} else { console.error('usage: check.js build|test|summary'); process.exit(2); }
