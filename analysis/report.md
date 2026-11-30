# Rollbit Plinko: served payout tables and live settlement

Session of 27 Nov 2026 (UTC 2026-11-27T13:29:20.173Z to 2026-11-27T15:36:36.063Z), one account.
Every figure below is produced by `source/verifier/scripts/check.js` from the files in `raw/`; `npm test` in
`source/verifier/` rebuilds this report and every other analysis file and fails if any byte differs.

## Results

1. **All 21 Medium, High and Extreme settings return materially less than 99%. The nine Low settings remain close to 99%.** Exact return per board, computed
   from the multipliers the game's config endpoint serves: Low 98.940430% to 99.023438%,
   Medium 97.929688% to 98.037109%, High 96.894531% to 97.089844%,
   Extreme 93.988953% to 95.000000%. Only 9-1 (Low, 9 rows, 99.023438%) reaches 99%.
   Rollbit's game tile shows 99.00% RTP (`evidence/advertising/`, archived at https://archive.ph/cNjgO). In exact terms 29 tables are below 99%, including eight Low tables within 0.06 points of it.
2. **Every live path and reported multiplier matches the served table.** 1740 balls from 1686 bet requests: 1740 of 1740 recorded
   multipliers equal the config entry for the slot, 1740 of 1740 paths rebuild from the VRF output with the
   operator's published rule, and 1686 of 1686 VRF proofs verify against the published public key.
3. **95 wins paid a cent short, separate from 30 half-cent truncations.** The 95 whole-cent cases total $0.95; the 30 half-cent cases total $0.15. All 1740 payouts match `floor(stake x multiplier x 100) / 100` in IEEE double precision, per ball: when the product lands just under a whole cent, the floor drops a cent. Rollbit's published verification code computes a single ball the same way (1680 of 1680 single-ball requests). For multi-ball drops it floors the drop's total once, while the game floors every ball: 3 of the 6 multi-ball drops were paid less than the published code gives. See `analysis/settlement-summary.json`.
   Applied to the whole table, that rule lowers the return at a 0.10 stake on 9 boards, most on
   14-1 (Low, 14 rows), from 98.961182% to 93.183594%. This is computed from the table and the
   observed rule, not measured from the run's results.
4. **Realized return of this run: paid 158.19 / staked 193.50 = 81.7519%.** Variance illustration only: with this number of rounds it says nothing about the tables.

## 1. The served tables

Source: `raw/configurations/plinko-config-2026-11-15.response-body.json`, the body of
`GET https://rollbit.com/public/games/plinko/config` (sha256 `84893f156670fef0b51aa0ad791cf1494fe4ee12605832b33628ad9d089e3d03`). The game requested the same
endpoint 2 times during this session; both answers are byte-identical to that file (`normalized/configurations.json`).

Return = sum over slots k of C(rows, k) x multiplier[k] / 2^rows, in exact fractions (`analysis/theoretical-rtp.json`).

| Rows | Low | Medium | High |
|---|---|---|---|
| 8 | 98.984375 | 97.968750 | 96.953125 |
| 9 | 99.023438 | 97.929688 | 96.914063 |
| 10 | 98.984375 | 97.988281 | 97.089844 |
| 11 | 98.994141 | 98.037109 | 96.894531 |
| 12 | 98.940430 | 97.973633 | 97.050781 |
| 13 | 98.979492 | 98.032227 | 97.004395 |
| 14 | 98.961182 | 98.024902 | 97.053223 |
| 15 | 98.952637 | 97.991943 | 97.000732 |
| 16 | 98.956299 | 98.009338 | 96.976013 |

| Extreme board | Rows | Return % |
|---|---|---|
| Degen | 12 | 95.000000 |
| Extra Degen | 14 | 94.973145 |
| Total Degen | 16 | 93.988953 |

Percentages are rounded to 6 decimals; the exact fractions are in the JSON file. "Medium" is the middle position
of the risk control; Rollbit's Plinko announcement names the three levels Low, Medium and High.

## 2. Live settlement

For each bet request the checker matched request i to nonce record i (nonces 1 to 1686, no gaps).
The link is confirmed three ways for all 1686 requests: the nonce record's bet equals the request's total stake
(1686), its win equals the sum of the request's ball payouts (1686), and its timestamp falls inside the
request's send/answer window (1686).

- **Proof** (`analysis/proof-results.ndjson`): `verify(publicKey, proof, toHex(request)) === random` with @roamin/ecvrf 0.2.0,
  the library named in Rollbit's in-game verification code (`evidence/verifier/in-game-verification-nonce-1687.txt`). 1686 of 1686 matched. The VRF message is the request string
  `<account id>|rollbit:plinko|<nonce>|<client seed>`.
- **Path** (`analysis/replay-results.ndjson`): for ball b and row i, BLAKE2b-256 of `random-b-i`, first 8 bytes little-endian,
  divided by 2^64 - 1, right when greater than 0.5. 1740 of 1740 recorded paths equal the rebuilt path, including the
  54 balls with a ball number above 0 from the 6 multi-ball requests.
- **Multiplier**: slot = number of right steps; 1740 of 1740 recorded multipliers equal the config.
- **Wallet** (`analysis/settlement-results.ndjson`): every balance update in the capture (1679 of 1679) equals the running
  balance opening - stakes + payouts after the latest request sent before it. 1679 of 1686 requests have such an update; the other
  7 have none in the capture and are marked unverifiable, while the next update still includes them. Opening balance
  80.18 (inferred from the first ball, see `sessions/`), closing 44.87.
- **State seen before the round**: the public key was read before the first round (1686 of 1686). The client seed was
  read before the round for 336 of 1686 requests (nonces 1351 onwards, after a seed change to
  "pfrbplinko27nov2026b"); for nonces 1 to 1350 the seed (empty) is known from the request
  strings and from a read after nonce 1350. The previous nonce record was seen before 1679 of 1686 requests. Rollbit's VRF output is fixed by its public key, the account id, the nonce and the client seed.

## 3. Whole-cent shortfalls and fractional-cent truncation

- stake 0.1 x 2.9: exact 0.29, paid 0.28: 1 ball
- stake 0.1 x 0.7: exact 0.07, paid 0.06: 58 balls
- stake 0.1 x 1.4: exact 0.14, paid 0.13: 27 balls
- stake 0.1 x 2.8: exact 0.28, paid 0.27: 8 balls
- stake 0.15 x 1.3: exact 0.195, paid 0.19: 10 balls
- stake 0.15 x 0.5: exact 0.075, paid 0.07: 14 balls
- stake 0.15 x 1.7: exact 0.255, paid 0.25: 6 balls
- stake 1 x 2.3: exact 2.3, paid 2.29: 1 ball

At a 0.10 stake the exact product on these multipliers is a whole cent (for example 0.1 x 2.8 = 0.28), but in IEEE
double precision 0.1 x 2.8 x 100 is 27.999999999999996, and the floor of that is 27. At a 0.15 stake the exact product
has a half cent (0.15 x 1.3 = 0.195), and it is floored to two decimals. At a 1 stake the same double-precision effect
pays 2.3 as 2.29 (1 x 2.3 x 100 is 229.99999999999997). 2.3 is the only multiplier on Medium 16 that this rule
pays short at a 1 stake. Across all 30 tables, the multipliers it pays 1 cent short at a 1 stake are:
2.3 (8-1, 13-1, 16-2); 5.1 (14-3, 15-3); 4.1 (16-1). Only Medium 16 was played at a 1 stake. Every other payout in the run equals
stake x multiplier exactly. Multi-ball requests are rounded ball by ball. Per stake:

- stake 0.1: paid below exact 94 of 94 balls where the float floor rule gives less than the exact product (1690 balls at this stake)
- stake 0.15: paid below exact 30 of 30 balls where the float floor rule gives less than the exact product (30 balls at this stake)
- stake 1: paid below exact 1 of 1 balls where the float floor rule gives less than the exact product (20 balls at this stake)

The 1 stake balls are 20 single-ball rounds on Medium 16 (16-2), played after all other rounds.

With that rule at a 0.10 stake, 9 boards return less than their table:
8-2 97.968750% -> 97.343750%, 10-1 98.984375% -> 98.789063%, 10-3 97.089844% -> 94.746094%, 11-1 98.994141% -> 94.482422%, 12-2 97.973633% -> 94.482422%, 13-1 98.979492% -> 98.947754%, 13-2 98.032227% -> 96.286621%, 14-1 98.961182% -> 93.183594%, 16-1 98.956299% -> 96.475830%.
At a 1 stake, Medium 16 returns 97.876038% instead of 98.009338%; at a 0.15 stake, Low 9 returns
95.677083% instead of 99.023438% (`analysis/theoretical-rtp.json`).

Rollbit's published verification code (`evidence/verifier/verifier.json`) prints a drop's payout as
`floor(sum(wager x multiplier) x 1e2) / 1e2`. For one ball that is the rule above, and all 1680 single-ball
requests match it. For the 6 multi-ball drops the game floors each ball instead, and 3 were paid less than the published code gives:

- 16-1, 10 balls at 0.1: published code 1.14, paid 1.11
- 9-1, 10 balls at 0.15: published code 1.47, paid 1.42
- 9-1, 10 balls at 0.15: published code 1.65, paid 1.60

## 4. Realized return

paid 158.19 / staked 193.50 = 81.7519% over 1740 balls. Variance illustration only; the return evidence is the exact table calculation in section 1.

## Coverage

All 30 boards got their planned allocation: 50 single-ball rounds at 0.10 per ordinary board, 100 per Extreme board.
36 more requests (90 balls) were played after the last board to test multi-ball requests and stakes of 0.15 and 1
(`analysis/exceptions.ndjson`, type `plan_variation`). Slots observed: 246 of 396
across all boards; the slots seen and not seen on each board are listed in `analysis/coverage.json`. Unobserved slots are covered
only by the table calculation.

## Account identifiers

The first field of every nonce request string is an account identifier (UUID), and the `balance` field of every bet
request is a balance identifier. Both are kept in `raw/` and `normalized/` because the VRF message contains the
first one and the proofs cannot be checked without it. They are not personal names.

## Not covered

- Other accounts, other regions, other currencies, and stakes other than 0.10, 0.15 and 1 (0.15 on Low 9 only, 1 on Medium 16 only).
- History before 15 November 2026: covered by the dated sources in `evidence/`, not by this session.
- Boards and slots not hit: 150 of 396 slots were never landed on in this run.
- Payout caps.
- Site exports of game history, verification history and wallet history: not in this package. The socket's
  `mywagers` feed is kept in `raw/history/` but carries no round id and was not reconciled.
