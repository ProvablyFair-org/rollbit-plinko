# Claims and reproducible evidence

ProvablyFair.org · 30 November 2026. All paths are relative to the package root.

| Claim | Evidence / check |
|---|---|
| Rollbit's Plinko tile shows 99.00% RTP | `evidence/advertising/` (27 November 2026 capture and tile HTML); [archived 29 November 2026](https://archive.ph/cNjgO), whose saved HTML has the same "RTP 99.00%" |
| All 21 Medium, High and Extreme tables are materially below 99%; Low is close to 99% | `analysis/theoretical-rtp.json`, exact fractions from the raw configuration |
| The configuration read twice during play equals the one captured on 15 November | `normalized/configurations.json`; SHA-256 `84893f156670fef0b51aa0ad791cf1494fe4ee12605832b33628ad9d089e3d03` |
| 1,686 requests, 1,740 distinct balls, nonces 1–1,686 without gaps | `raw/events.ndjson`, `normalized/rounds.ndjson`, `normalized/vrf.ndjson` |
| All 1,686 VRF proofs verify and all 1,740 paths and multipliers match | `analysis/proof-results.ndjson`, `analysis/replay-results.ndjson`; both offline checkers |
| 95 wins were paid a cent short ($0.95) by floating-point flooring | `analysis/settlement-summary.json`; `settlement_classification` in `analysis/settlement-results.ndjson` |
| Separately, 30 half-cent results were truncated to the cent ($0.15) | The same files, classification `fractional_cent_truncation` |
| Rollbit's published payout formula matches all 1,680 single-ball requests; 3 of 6 multi-ball drops were paid less than it gives | `published_verifier_formula` in `analysis/settlement-summary.json` and `analysis/independent-results.json`; the formula is in `evidence/verifier/verifier.json` |
| All 1,679 wallet updates match the ledger; seven requests have no separate update | `analysis/independent-results.json`, `analysis/settlement-results.ndjson` |
| All 30 board allocations are met; balls landed in 246 of 396 slots | `analysis/coverage.json`; the other 150 slots enter the table calculation |
| Our test account shows 1,740 bets, $194 wagered and $0.29 rakeback | `evidence/account/`; exact stakes total 193.50 |
| Matching High tables in 2022; all 21 Medium, High and Extreme tables in Rollbit's January 2023 video; Total Degen and Degen in 2024 | `evidence/history/transcriptions.json`, `analysis/historical-comparison.json`, `evidence/2023-video/` |
| No RTP figure or higher-edge warning beside the game's controls | `evidence/disclosure/2026-11-30-public/` |
| Rollbit's in-game verification checks the random value only | `evidence/verifier/in-game-verification-nonce-1687.png` and `.txt`; the proof is verified by `source/independent/check.py` |
| The game shows each bucket's win chance and profit, never the board's return; its own figures put Degen 12 at exactly 95% | `evidence/disclosure/win-chance-panel-degen12-2026-11-30.png`; Degen 12 multipliers in `raw/configurations/` |

## Commands

```sh
python3 source/independent/check.py
python3 source/independent/check_history.py
npm run setup
npm run build
npm test
```

The Node checker fails on any proof, request-link, replay, wallet or allocation failure and compares every regenerated file byte for byte. The Python checker rebuilds the numerical findings from the event stream on its own, passes a published VRF test vector, rejects a wrong message and checks every file hash. The history check compares each transcription with the 2026 configuration. `VALIDATION.md` lists the results.

## Limits

The RTPs come from the tables, not from the session's realized return. Payouts are checked separately from multipliers. The historical sources are dated observations, not a record of every day in between.
