// Rollbit Plinko: PASSIVE capture. Paste into the DevTools console of the rollbit.com tab BEFORE the
// first bet (run sheet step 4: paste it on a page other than Plinko, then reach Plinko through the site's own
// menu, so the config request is recorded too).
//
// It sends nothing, changes no request and no response, and places no bet. It only wraps fetch,
// XMLHttpRequest and the site's socket so that a COPY of what the page itself exchanges is kept:
// the page's call goes to the original function with the original arguments, and the page gets the original
// result object.
//
// What it rests on: Rollbit's client code as saved on 15 Nov 2026 (version.txt 2.61.20), files in ../raw/
//   static__index-Cg9xMwdd.js
//     LA = fetch(`${ul}${t}`, {method, credentials:`same-origin`, headers:{"Content-Type":`application/json`},
//          body: JSON.stringify(r)})                      -> every API call is a same-origin fetch, JSON body
//     Pre=()=>V.get(`/private/user/pf/nonces`,{json:true})  Fre=()=>V.get(`/public/games/pf/publickey`)
//     Ire=()=>V.get(`/private/user/pf/seed`,{json:true})    Lre=e=>V.post(`/private/user/pf/seed`,{seed:e})
//     Ny=My.privateSocket||new ky(jy+`/private/ws`,!Sl); My.privateSocket=Ny   (My = globalThis)
//          -> the socket object is reachable as window.privateSocket
//     ky._onmessage: t=JSON.parse(...); this.emit(t.channel,t)   -> every socket message is JSON with a channel
//     ky.connect: binaryType=`arraybuffer`, each binary frame + [0,0,255,255] pushed into ONE raw inflate stream
//          -> frames are deflate-compressed with a shared context; a frame cannot be decoded on its own
//     Fy(`nonces`,({content:e})=>{...Eq(e)...})            -> new nonce records are pushed on channel "nonces"
//     Fy(`mywagers`, ...) content {game_name, bet, win, ts, ...}; Fy(`balanceupdate`, e => e.balance_id, e.amount)
//   static__plinko-BlOfLFsD.js
//     n.get(`/public/games/plinko/config`,{json:true})      board config, fetched when the game loads
//     n.get(`/private/games/plinko`,{json:true})            balls still dropping, fetched when the game loads
//     r={wager,n,board,interval,drop,balance,seed}; n.post(`/private/games/plinko`,r,{json:true})   the bet
//     .then(e=>{e.balls.forEach(...)})  ball fields read by the client: wager_id, finished, board_name,
//          starts_at, path, estimated_balance
//   static__provably-fair-CQfSwiZG.js: nonce record fields shown: nonce, game, bet, win, ts, request, random, proof
// NOT known (no player session had been captured when this was written): every other field of those answers. So the capture is
// broad: besides the URLs above it keeps any request whose URL matches URL_RE and any JSON/text answer whose
// body matches BODY_RE; everything else is only counted (method + path), never stored.
//
// Credentials are removed before anything is stored: header values (all except content-type / accept),
// query strings (only the parameter NAMES are kept), and any JSON value whose key looks like a credential or
// whose value looks like a bearer token / JWT. The page's own cookies are never read.
//
// Console commands:
//   __rbp.stats()   counts: requests seen/stored, socket messages per channel, bets, balls, nonce records
//   __rbp.rows()    the stored rows (array)
//   __rbp.save()    downloads rollbit-plinko-capture-<time>.json (all rows). Run after each block of the plan.
//   __rbp.reset()   forgets everything stored (only before the session starts)
// Rows are mirrored to localStorage['rbp-capture']. A full page reload removes the hooks: paste the script
// again (it picks the stored rows up and adds a marker row). Do not reload during a block.
(() => {
  const W = typeof window !== 'undefined' ? window : globalThis;
  if (W.__rbp) { console.log('[rbp] already installed', W.__rbp.stats()); return; }
  const LS = 'rbp-capture', TOOL = 'rollbit-plinko-capture', FORMAT = 1;
  const URL_RE = /plinko|\/pf\/|fair|seed|secret|config|nonce/i;
  const BODY_RE = /plinko|provably|"seed"|"nonce"|"proof"|"random"|"secret"|"server_seed"|"client_seed"/i;
  const FAIR_URL = /\/games\/plinko|\/pf\//i;                 // answers kept whole apart from credential keys
  const WS_KEEP = new Set(['nonces', 'mywagers', 'balanceupdate']);
  const WS_NEVER = new Set(['chat', 'ping', 'user', 'userstats', 'tip']);   // chatter and account profile: counted only
  const MAX_BODY = 2 * 1024 * 1024, PEEK = 300 * 1024;

  let S = null;
  try { const old = JSON.parse(W.localStorage.getItem(LS) || 'null'); if (old && old.tool === TOOL && old.format === FORMAT && Array.isArray(old.rows)) S = old; } catch (e) {}
  const resumed = !!S;
  if (!S) S = { tool: TOOL, format: FORMAT, capture_id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10),
                started: new Date().toISOString(), saved: null, page: '', hooks: {}, counts: {}, errors: [], rows: [] };
  S.page = (W.location && W.location.pathname) || '';
  S.hooks = { fetch: false, xhr: false, ws_send: false, ws_ctor: false, privateSocket: false, inflate: typeof W.DecompressionStream === 'function' };
  const C = S.counts = Object.assign({ http_seen: 0, http_stored: 0, ws_seen: {}, ws_stored: 0, persist_failed: 0 }, S.counts || {});
  const err = (where, e) => { if (S.errors.length < 50) S.errors.push(where + ': ' + (e && e.message || e)); };
  let persistT = 0, nextI = S.rows.reduce((m, r) => Math.max(m, r.i + 1), 0);
  const persist = () => { clearTimeout(persistT); persistT = setTimeout(() => { try { W.localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { C.persist_failed++; } }, 250); };
  const push = row => { row.i = nextI++; S.rows.push(row); persist(); return row; };

  // ---- credential scrubbing
  const CRED_WORDS = new Set(['token', 'tokens', 'jwt', 'auth', 'authorization', 'cookie', 'cookies', 'session', 'sessionid', 'sid',
    'pass' + 'word', 'passwd', 'pwd', 'csrf', 'xsrf', 'otp', 'totp', 'apikey', 'signature', 'bearer', 'credential', 'credentials',
    'recaptcha', 'captcha', 'fingerprint', 'e' + 'mail', 'phone']);
  const words = k => String(k).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const credKey = (k, fair) => {
    const w = words(k), j = w.join('');
    if (w.some(x => CRED_WORDS.has(x))) return true;
    if (/(api|access|private|secret|client)(key|secret)/.test(j) || /sessionid|authtoken|accesstoken|refreshtoken/.test(j)) return true;
    return !fair && /secret/.test(j);        // a bare "secret" is kept only in answers of the Plinko / fairness endpoints
  };
  const credVal = v => typeof v === 'string' && (/^bearer\s+\S/i.test(v) || /^eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*$/.test(v));
  function scrub(x, fair, st) {          // returns a scrubbed copy; st.n counts replacements
    if (Array.isArray(x)) return x.map(v => scrub(v, fair, st));
    if (x && typeof x === 'object') { const o = {}; for (const k of Object.keys(x)) { if (credKey(k, fair)) { o[k] = '[scrubbed]'; st.n++; } else o[k] = scrub(x[k], fair, st); } return o; }
    if (credVal(x)) { st.n++; return '[scrubbed]'; }
    return x;
  }
  function scrubText(t, fair) {          // JSON text: kept byte for byte unless something had to be scrubbed
    if (typeof t !== 'string') return { text: null, scrubbed: false };
    let j; try { j = JSON.parse(t); } catch (e) { return credVal(t.trim()) ? { text: '[scrubbed]', scrubbed: true } : { text: t, scrubbed: false }; }
    const st = { n: 0 }, c = scrub(j, fair, st);
    return st.n ? { text: JSON.stringify(c), scrubbed: true } : { text: t, scrubbed: false };
  }
  const HDR_OK = new Set(['content-type', 'accept', 'content-length']);
  function headersOf(h) {
    const o = {};
    try {
      const put = (k, v) => { k = String(k).toLowerCase(); o[k] = HDR_OK.has(k) ? String(v) : '[scrubbed]'; };
      if (!h) return o;
      if (typeof h.forEach === 'function' && !Array.isArray(h)) h.forEach((v, k) => put(k, v));
      else if (Array.isArray(h)) h.forEach(p => put(p[0], p[1]));
      else Object.keys(h).forEach(k => put(k, h[k]));
    } catch (e) {}
    return o;
  }
  function urlParts(u) {
    try { const x = new URL(String(u), (W.location && W.location.href) || 'https://rollbit.com/'); return { url: x.origin + x.pathname, query_keys: [...new Set([...x.searchParams.keys()])] }; }
    catch (e) { return { url: String(u).split(/[?#]/)[0], query_keys: [] }; }
  }

  // ---- HTTP rows
  const textual = ct => !ct || /json|text|octet-stream|javascript/i.test(ct);
  async function readCapped(res, max) {                    // res is a CLONE; reading it does not touch the page's copy
    if (!res.body || !res.body.getReader) { const t = await res.text(); return { text: t.slice(0, max), truncated: t.length > max }; }
    const rd = res.body.getReader(), td = new TextDecoder(); let out = '', n = 0, truncated = false;
    for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.byteLength; out += td.decode(value, { stream: true }); if (n > max) { truncated = true; try { rd.cancel(); } catch (e) {} break; } }
    return { text: out + td.decode(), truncated };
  }
  function storeHttp(meta, status, ct, body, truncated, why) {
    const fair = FAIR_URL.test(meta.url);
    const rq = scrubText(meta.reqBody, false), rs = scrubText(body, fair);
    C.http_stored++;
    return push({ t: meta.t, t_done: Date.now(), kind: 'http', via: meta.via, method: meta.method, url: meta.url, query_keys: meta.query_keys,
                  status, req: { headers: meta.reqHeaders, body: rq.text, body_scrubbed: rq.scrubbed },
                  res: { content_type: ct || null, text: rs.text, bytes: typeof body === 'string' ? body.length : null, truncated: !!truncated, scrubbed: rs.scrubbed },
                  why });
  }
  function onFetchDone(meta, res) {
    C.http_seen++;
    const ct = res.headers && res.headers.get ? res.headers.get('content-type') : null;
    const byUrl = URL_RE.test(meta.url);
    if (!byUrl && (!textual(ct) || /event-stream/i.test(ct || ''))) return;
    let clone; try { clone = res.clone(); } catch (e) { err('clone ' + meta.url, e); if (byUrl) storeHttp(meta, res.status, ct, null, false, 'url (body not readable)'); return; }
    readCapped(clone, byUrl ? MAX_BODY : PEEK).then(({ text, truncated }) => {
      if (byUrl) storeHttp(meta, res.status, ct, text, truncated, 'url');
      else if (!truncated && BODY_RE.test(text)) storeHttp(meta, res.status, ct, text, truncated, 'body');
    }).catch(e => { err('read ' + meta.url, e); if (byUrl) storeHttp(meta, res.status, ct, null, false, 'url (body not readable)'); });
  }
  const f0 = W.fetch;
  if (typeof f0 === 'function') {
    W.fetch = function (input, init) {
      const p = f0.apply(this, arguments);                 // the page's own call, untouched
      try {
        const isReq = typeof W.Request === 'function' && input instanceof W.Request;
        const meta = Object.assign({ t: Date.now(), via: 'fetch', method: String((init && init.method) || (isReq && input.method) || 'GET').toUpperCase(),
                                     reqHeaders: headersOf((init && init.headers) || (isReq && input.headers)), reqBody: null },
                                   urlParts(isReq ? input.url : input));
        if (init && typeof init.body === 'string') meta.reqBody = init.body;
        else if (init && init.body != null) meta.reqBody = '[body of type ' + Object.prototype.toString.call(init.body) + ' not stored]';
        p.then(res => { try { onFetchDone(meta, res); } catch (e) { err('fetch', e); } },
               e => { C.http_seen++; if (URL_RE.test(meta.url)) push({ t: meta.t, t_done: Date.now(), kind: 'http', via: 'fetch', method: meta.method, url: meta.url, query_keys: meta.query_keys, status: null, req: { headers: meta.reqHeaders, body: scrubText(meta.reqBody, false).text }, res: null, why: 'url', error: String(e && e.message || e).slice(0, 200) }); });
      } catch (e) { err('fetch wrap', e); }
      return p;                                            // the page gets the original promise
    };
    S.hooks.fetch = true;
  }
  const X = W.XMLHttpRequest;
  if (X && X.prototype) {
    const xm = new WeakMap(), open0 = X.prototype.open, send0 = X.prototype.send, set0 = X.prototype.setRequestHeader;
    X.prototype.open = function (method, url) { try { xm.set(this, Object.assign({ via: 'xhr', method: String(method).toUpperCase(), reqHeaders: {}, reqBody: null }, urlParts(url))); } catch (e) {} return open0.apply(this, arguments); };
    X.prototype.setRequestHeader = function (k, v) { try { const m = xm.get(this); if (m) Object.assign(m.reqHeaders, headersOf({ [k]: v })); } catch (e) {} return set0.apply(this, arguments); };
    X.prototype.send = function (body) {
      try {
        const m = xm.get(this);
        if (m) {
          m.t = Date.now(); if (typeof body === 'string') m.reqBody = body;
          this.addEventListener('loadend', () => { try {
            C.http_seen++;
            const ct = this.getResponseHeader ? this.getResponseHeader('content-type') : null;
            let text = null;
            if (this.responseType === '' || this.responseType === 'text') text = this.responseText;
            else if (this.responseType === 'json') text = JSON.stringify(this.response);
            const byUrl = URL_RE.test(m.url);
            if (byUrl) storeHttp(m, this.status, ct, text === null ? null : text.slice(0, MAX_BODY), text !== null && text.length > MAX_BODY, 'url');
            else if (text !== null && text.length <= PEEK && BODY_RE.test(text)) storeHttp(m, this.status, ct, text, false, 'body');
          } catch (e) { err('xhr', e); } });
        }
      } catch (e) { err('xhr wrap', e); }
      return send0.apply(this, arguments);
    };
    S.hooks.xhr = true;
  }

  // ---- socket messages (already decoded JSON objects with a channel)
  function onChannel(via, dir, url, msg) {
    const ch = msg && typeof msg === 'object' && typeof msg.channel === 'string' ? msg.channel : '(no channel)';
    const k = dir + ':' + ch; C.ws_seen[k] = (C.ws_seen[k] || 0) + 1;
    if (WS_NEVER.has(ch)) return;
    let keep = WS_KEEP.has(ch) || URL_RE.test(ch);
    if (!keep) { let t = ''; try { t = JSON.stringify(msg); } catch (e) {} keep = t.length <= PEEK && BODY_RE.test(t); }
    if (!keep) return;
    const st = { n: 0 };
    C.ws_stored++;
    push({ t: Date.now(), kind: 'ws', via, dir, url, channel: ch, msg: scrub(JSON.parse(JSON.stringify(msg)), ch === 'nonces', st), scrubbed: st.n > 0 });
  }
  // (1) the site's own socket object: window.privateSocket.emit(channel, message) is called for every decoded message
  function hookPrivate() {
    try {
      const ps = W.privateSocket;
      if (!ps || typeof ps.emit !== 'function' || ps.__rbp) return !!(ps && ps.__rbp);
      const emit0 = ps.emit;
      ps.emit = function (channel, payload) {
        try { if (payload && typeof payload === 'object' && typeof payload.channel === 'string') onChannel('privateSocket', 'in', urlParts(ps.url || '/private/ws').url, payload);
              else { const k = 'event:' + channel; C.ws_seen[k] = (C.ws_seen[k] || 0) + 1; } } catch (e) { err('emit', e); }
        return emit0.apply(this, arguments);
      };
      ps.__rbp = true; S.hooks.privateSocket = true; console.log('[rbp] hooked window.privateSocket'); persist();
      return true;
    } catch (e) { err('hookPrivate', e); return false; }
  }
  let tries = 0; const hp = setInterval(() => { if (hookPrivate() || ++tries > 300) clearInterval(hp); }, 1000); hookPrivate();
  // (2) fallback for sockets opened AFTER this script: raw frames of /private/ws, inflated in order when binary.
  //     Skipped for incoming messages while (1) is active, so a message is not stored twice.
  const isPriv = ws => /\/private\/ws/.test((ws && ws.url) || '');
  function jsonObjects(buf) {            // split concatenated JSON objects; returns [objects, rest]
    const out = []; let depth = 0, inStr = false, esc = false, start = -1;
    for (let i = 0; i < buf.length; i++) {
      const c = buf[i];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') { if (depth++ === 0) start = i; }
      else if (c === '}') { if (--depth === 0 && start >= 0) { try { out.push(JSON.parse(buf.slice(start, i + 1))); } catch (e) {} start = -1; } }
    }
    return [out, depth > 0 && start >= 0 ? buf.slice(start) : ''];
  }
  function attach(ws) {
    if (!isPriv(ws) || ws.__rbp) return; ws.__rbp = true;
    const url = urlParts(ws.url).url;
    let writer = null, buf = '';
    const feed = text => { buf += text; const [objs, rest] = jsonObjects(buf); buf = rest; objs.forEach(o => { if (!S.hooks.privateSocket) onChannel('socket', 'in', url, o); }); };
    if (S.hooks.inflate) {
      try {
        const ds = new W.DecompressionStream('deflate-raw'); writer = ds.writable.getWriter();
        const rd = ds.readable.getReader(), td = new TextDecoder();
        (async () => { try { for (;;) { const { done, value } = await rd.read(); if (done) break; feed(td.decode(value, { stream: true })); } } catch (e) { err('inflate', e); } })();
      } catch (e) { err('DecompressionStream', e); writer = null; }
    }
    ws.addEventListener('message', ev => { try {
      if (typeof ev.data === 'string') { feed(ev.data); return; }
      if (S.hooks.privateSocket) return;
      if (!writer) { C.ws_seen['in:(binary, not decoded)'] = (C.ws_seen['in:(binary, not decoded)'] || 0) + 1; return; }
      const a = new Uint8Array(ev.data instanceof ArrayBuffer ? ev.data : ev.data.buffer), b = new Uint8Array(a.length + 4);
      b.set(a); b.set([0, 0, 255, 255], a.length); writer.write(b).catch(e => err('inflate write', e));
    } catch (e) { err('ws message', e); } });
    console.log('[rbp] watching new socket', url);
  }
  const WS0 = W.WebSocket;
  if (WS0 && WS0.prototype) {
    const wsend0 = WS0.prototype.send;
    WS0.prototype.send = function (d) {
      try { if (isPriv(this) && typeof d === 'string') { let m = null; try { m = JSON.parse(d); } catch (e) {} if (m) onChannel('socket', 'out', urlParts(this.url).url, m); else { C.ws_seen['out:(not JSON)'] = (C.ws_seen['out:(not JSON)'] || 0) + 1; } } } catch (e) { err('ws send', e); }
      return wsend0.apply(this, arguments);                // the page's own frame, untouched
    };
    S.hooks.ws_send = true;
    try { W.WebSocket = new Proxy(WS0, { construct(t, a, nt) { const ws = Reflect.construct(t, a, nt); try { attach(ws); } catch (e) {} return ws; } }); S.hooks.ws_ctor = true; } catch (e) { err('ws ctor', e); }
  }

  // ---- console API
  const pathOf = r => { try { return new URL(r.url).pathname; } catch (e) { return r.url; } };
  function stats() {
    const bets = S.rows.filter(r => r.kind === 'http' && r.method === 'POST' && /\/private\/games\/plinko$/.test(pathOf(r)));
    let balls = 0; bets.forEach(r => { try { balls += JSON.parse(r.res.text).balls.length; } catch (e) {} });
    const has = (p, m) => S.rows.filter(r => r.kind === 'http' && pathOf(r) === p && (!m || r.method === m)).length;
    return { rows: S.rows.length, hooks: S.hooks, http_seen: C.http_seen, http_stored: C.http_stored, ws_seen: C.ws_seen, ws_stored: C.ws_stored,
             config_answers: has('/public/games/plinko/config'), public_key_answers: has('/public/games/pf/publickey'),
             seed_reads: has('/private/user/pf/seed', 'GET'), seed_changes: has('/private/user/pf/seed', 'POST'),
             nonce_lists: has('/private/user/pf/nonces'), nonces_pushed: S.rows.filter(r => r.kind === 'ws' && r.channel === 'nonces').length,
             bets: bets.length, balls_in_answers: balls, persist_failed: C.persist_failed, errors: S.errors.length };
  }
  W.__rbp = {
    S, stats, rows: () => S.rows,
    reset: () => { S.rows.length = 0; nextI = 0; S.errors.length = 0; S.started = new Date().toISOString(); S.capture_id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
                   C.http_seen = C.http_stored = C.ws_stored = C.persist_failed = 0; C.ws_seen = {}; persist(); return 'cleared'; },
    save: () => {
      S.saved = new Date().toISOString();
      const blob = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' });
      const a = W.document.createElement('a'); a.href = W.URL.createObjectURL(blob); a.download = 'rollbit-plinko-capture-' + Date.now() + '.json'; a.click();
      const s = stats(); return S.rows.length + ' rows saved (' + s.bets + ' bets, ' + s.balls_in_answers + ' balls, ' + (s.nonces_pushed) + ' nonces pushed, ' + s.nonce_lists + ' nonce lists)';
    },
  };
  if (resumed) push({ t: Date.now(), kind: 'marker', note: 'script pasted again; ' + (nextI) + ' earlier rows kept from localStorage', page: S.page });
  console.log('[rbp] installed' + (resumed ? ' (resumed, ' + S.rows.length + ' rows)' : '') + '. Passive: sends nothing. __rbp.stats() to look, __rbp.save() to download.');
})();
