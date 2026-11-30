// Rollbit Plinko run, 27 Nov 2026. The collection plan (1,650 single-ball rounds at 0.10) plus the two blocks added
// for settlement checks: block M (4 clicks of 10 balls at 0.10) and block F (Low 9 at 0.15: 10 single balls,
// then 2 clicks of 10). Total 1,666 clicks, 1,720 balls, 173.50 staked.
//
// The tester pastes this in the console of the Plinko tab AFTER:
//   1. the passive recorder (rollbit-plinko-capture.console.js) is installed (window.__rbp exists), and
//   2. the tester has dropped ONE ball by hand with the game's own button (Low, 8 rows, 1 ball, bet 0.10).
// The last recorded bet is the template: this script sends the same request the game sends
// (POST /private/games/plinko {wager,n,board,interval,drop,balance,seed}), changing only board, n and wager.
// Progress is counted from the recorder's rows, so after a reload: paste the recorder, then this, and it carries on.
// It stops by itself before Degen so the tester can change the client seed by hand (see the message it shows).
// Every 25 clicks it asks the site for the nonce list (the same read the Nonces page makes), so the recorder keeps it.
// STOP button top right. Saves the recorder file (__rbp.save()) after every setting.
(async () => {
  const W = window;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  if (!W.__rbp) { console.log('[run] paste the recorder first'); return; }
  if (W.__rbpRun && W.__rbpRun.running) { console.log('[run] already running'); return; }
  const ST = W.__rbpRun = { running: true, stop: false };
  const PACE_MS = 1500, MAX_NET_LOSS = 40, NONCE_EVERY = 25;
  const SEED_A = 'pfrbplinko27nov2026a', SEED_B = 'pfrbplinko27nov2026b';

  const plan = [];                                                     // [board, balls per click, stake, clicks, block]
  for (const risk of [1, 2, 3]) for (let rows = 8; rows <= 16; rows++) plan.push([rows + '-' + risk, 1, 0.1, 50, 'main']);
  plan.push(['Degen', 1, 0.1, 100, 'main'], ['Extra Degen', 1, 0.1, 100, 'main'], ['Total Degen', 1, 0.1, 100, 'main']);
  plan.push(['8-3', 10, 0.1, 2, 'M'], ['16-1', 10, 0.1, 1, 'M'], ['Total Degen', 10, 0.1, 1, 'M']);
  plan.push(['9-1', 1, 0.15, 10, 'F'], ['9-1', 10, 0.15, 2, 'F']);
  const CLICKS = plan.reduce((s, p) => s + p[3], 0);                   // 1,666

  const parse = t => { try { return JSON.parse(t); } catch (e) { return null; } };
  const isBet = r => r.kind === 'http' && r.method === 'POST' && /\/private\/games\/plinko$/.test(String(r.url).split('?')[0]);
  const okBets = () => W.__rbp.rows().filter(isBet).map(r => ({ r, q: r.req && parse(r.req.body), a: r.res && parse(r.res.text) }))
    .filter(x => x.q && x.a && Array.isArray(x.a.balls));
  const key = (board, n, w) => board + '|' + n + '|' + Math.round(Number(w) * 100);
  const done = () => { const c = {}; for (const x of okBets()) { const k = key(x.q.board, x.q.n, x.q.wager); c[k] = (c[k] || 0) + 1; } return c; };

  const last = okBets().filter(x => !x.r.req.body_scrubbed).pop();
  if (!last) { console.log('[run] no hand bet recorded yet: drop one ball by hand (Low, 8 rows, 1 ball, 0.10) and paste again'); ST.running = false; return; }
  const tpl = last.q;
  const miss = ['wager', 'n', 'board', 'interval', 'drop', 'balance'].filter(k => !(k in tpl));   // seed is absent when the game has none set
  if (miss.length) { console.log('[run] the bet request lacks ' + miss.join(',') + ', report it', tpl); ST.running = false; return; }
  const url = String(last.r.url).split('?')[0];
  const noncesUrl = url.replace(/\/private\/games\/plinko$/, '/private/user/pf/nonces');
  const wagerAs = w => typeof tpl.wager === 'string' ? (w === 0.15 ? '0.15' : '0.1') : w;

  document.querySelectorAll('.rbprun').forEach(b => b.remove());
  const mk = (txt, bg, top) => { const b = document.createElement('button'); b.className = 'rbprun'; b.textContent = txt;
    b.style.cssText = `position:fixed;top:${top}px;right:8px;z-index:2147483647;padding:8px 12px;background:${bg};color:#fff;border:0;border-radius:6px;font:13px sans-serif;cursor:pointer`;
    document.body.appendChild(b); return b; };
  const status = mk('', '#333', 8), stopBtn = mk('STOP', '#c0392b', 46);
  stopBtn.onclick = () => { ST.stop = true; stopBtn.textContent = 'stopping...'; };
  const show = m => { const d = done(); const n = plan.reduce((s, p) => s + Math.min(d[key(p[0], p[1], p[2])] || 0, p[3]), 0);
    status.textContent = `rollbit ${n}/${CLICKS} ${m}`; console.log('[run] ' + status.textContent); };

  let startBal = null, lastBal = null, why = '', sinceNonces = 0;
  outer:
  for (const [board, n, stake, target, block] of plan) {
    const k = key(board, n, stake);
    let d = done()[k] || 0;
    if (d >= target) continue;
    if (board === 'Degen' && d === 0) {                                // the hand bet on Degen comes after the seed change
      why = `seed change before Degen: open "Nonces / Seed / PubKey", Update the client seed to ${SEED_B}, Submit, come back, ` +
            `pick Extreme "Degen", drop ONE ball by hand (bet 0.10, 1 ball), then paste this script again`;
      break outer;
    }
    show(`${block} ${board} x${n} at ${stake}: ${d}/${target}`);
    while (d < target) {
      if (ST.stop) { why = 'stopped by the tester'; break outer; }
      const body = JSON.stringify(Object.assign({}, tpl, { board, n, wager: wagerAs(stake) }));
      const seenIds = new Set();                                       // balls already answered: the answer also lists balls still dropping
      for (const x of okBets()) for (const b of x.a.balls) if (b && b.wager_id != null) seenIds.add(String(b.wager_id));
      let res, text;
      try { res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body }); text = await res.text(); }
      catch (e) { why = 'network error ' + e; break outer; }
      const a = parse(text);
      if (!res.ok || !a || !Array.isArray(a.balls)) { why = `answer ${res.status}: ${String(text).slice(0, 160)}`; break outer; }
      const mine = a.balls.filter(b => b.board_name === board && !seenIds.has(String(b.wager_id)));
      if (mine.length !== n) { why = `answer has ${mine.length} new balls on ${board}, expected ${n}, report it`; break outer; }
      const eb = Number(mine[mine.length - 1].estimated_balance);
      if (Number.isFinite(eb)) { if (startBal === null) startBal = eb + n * stake; lastBal = eb;
        if (startBal - eb > MAX_NET_LOSS) { why = `down more than ${MAX_NET_LOSS} this sitting`; break outer; } }
      await sleep(200);                                                // let the recorder store the answer
      const nd = done()[k] || 0;
      if (nd !== d + 1) { why = `recorder count ${nd}, expected ${d + 1}: run __rbp.stats(), report it`; break outer; }
      d = nd;
      if (++sinceNonces >= NONCE_EVERY) { sinceNonces = 0; try { await fetch(noncesUrl, { credentials: 'same-origin' }); } catch (e) {} }
      show(`${block} ${board} x${n} at ${stake}: ${d}/${target}` + (lastBal !== null ? `, balance ${lastBal.toFixed(2)}` : ''));
      await sleep(n > 1 ? PACE_MS * 4 : PACE_MS);
    }
    try { await fetch(noncesUrl, { credentials: 'same-origin' }); } catch (e) {}
    await sleep(300);
    console.log('[run] ' + W.__rbp.save());
  }
  const d = done(), left = plan.filter(p => (d[key(p[0], p[1], p[2])] || 0) < p[3]);
  if (!left.length) { console.log('[run] ' + W.__rbp.save()); show('DONE, report it'); }
  else show('STOPPED: ' + (why || 'unknown') + (why.startsWith('seed change') ? '' : '. Paste again to carry on.'));
  ST.running = false;
})();
