# Rollbit Plinko: evidence and reproduction

ProvablyFair.org · 30 November 2026

Rollbit's Plinko tile advertises **99.00% RTP** ([archived](https://archive.ph/cNjgO)). All **21 Medium, High and Extreme settings** return materially less: about 98%, 97% and 93.99–95%. The nine Low settings are close to 99% (98.940430–99.023438%). These are exact paytable calculations under Rollbit's 50/50 path model, before settlement rounding or rewards.

We placed **1,740 live bets** across all 30 settings on 27 November 2026. Every recorded path and multiplier matched. Both checkers verify all **1,686 VRF proofs**, recalculate every return and reconcile the wallet updates. The session's win/loss total is not used as an RTP estimate.

Rollbit's own January 2023 video shows the same tables: all 21 Medium, High and Extreme tables match today's, with eight blurred values read from their mirror slots.

Read [the article](REPORT.md), [calculated results](analysis/report.md), [claim-to-file map](claims/claims.md) and [source guide](evidence/README.md).

## Verify without npm or an account

Python 3.9 or later, standard library only:

```sh
python3 source/independent/check.py
python3 source/independent/check_history.py
```

The first command rebuilds the numerical findings from `raw/events.ndjson` with its own secp256k1 VRF code, `hashlib` BLAKE2b and exact fractions. It compares them with `analysis/independent-results.json` and checks every file hash. The second checks each historical transcription against today's tables, plus the hashes of the original MP4 and its 30 frames. Neither connects to Rollbit or places bets.

## Rebuild with Node and Python

Node 18+ and Python 3.9+:

```sh
npm run setup
npm run build
npm test
```

`setup` installs the two pinned Node dependencies from the lockfile, which needs a package registry. `build` regenerates every derived file, the manifest and the hashes. `test` rebuilds and compares them byte for byte, then runs both Python checkers. Run the checks against the included hashes before changing anything.

## What is included

| Path | Contents |
|---|---|
| `raw/capture/` | The recorder export of the session, unchanged |
| `raw/events.ndjson` | Lossless event stream; the independent checker's numerical input |
| `raw/configurations/` | The configuration response and both identical reads during play |
| `normalized/`, `sessions/` | Per-ball records, proofs and session details |
| `analysis/` | Exact RTPs, replay, coverage, settlement, independent results and historical comparisons |
| `evidence/` | Tile and its archive, blog, verification page and in-game verification, dated sources, the 2023 video with 30 frames and strip crops, rewards terms, account screenshots and the public walkthrough |
| `source/verifier/` | Node checker using the VRF library named in Rollbit's verification code |
| `source/independent/` | Separate Python verification and historical comparison |
| `source/collector/` | Browser scripts used to collect the session; the runners place real wagers and are not needed for verification |
| `manifest.json`, `SHA256SUMS.txt` | File inventory and SHA-256 checksums |

## Notes

- **2023 video:** the original MP4 and a frame of every board are included, with crops of every payout strip in `evidence/2023-video/strips/`. All 30 tables are transcribed in `evidence/history/transcriptions.json`. Where the video blurs a 6, 8 or 9, the clear value in the mirror slot settles it. That resolves every blurred value except one pair on Low 12 and one on Low 15, which are consistent with today's tables.
- **Settlement:** 95 wins were paid a cent short, $0.95 in total. Each ball is paid `floor(stake x multiplier x 100) / 100` in floating point, which drops a cent when the product lands just under a whole cent. Rollbit's published verification code does the same for a single ball. On multi-ball drops the game floors every ball, while the published code floors the drop's total once; 3 of 6 ten-ball drops were paid less than the published code gives. Separately, 30 half-cent results were truncated to the cent ($0.15). The headline returns are before rounding.
- **Account:** our test account, opened 27 November 2026, shows 1,740 bets, $194 wagered and $0.29 rakeback. Exact stakes total $193.50.
- **Rewards:** Rollbit lists rakeback at 5% of the house edge, plus 10 percentage points in a new account's first 24 hours. $0.29 is 15% of a 1% edge on $193.50. At the standard 5% of the advertised 1% edge, rakeback adds 0.05 percentage points to each board.
- **`persist_failed: 1472`:** these are failed browser-storage backup writes, not failed bets. The saved capture holds all 1,686 requests and 1,740 balls, nonces run without gaps, and the header plus event stream rebuild it byte for byte.
- **Client seed:** the first 1,350 bets used Rollbit's default empty client seed. Rollbit's VRF output is fixed by its public key, the account id, the nonce and the client seed, and every proof verifies.
- **Walkthrough:** eight timestamped steps from 30 November cover Low, Medium, High, the three Degen modes, the settings panel and the verification page. The chat column is removed from the screenshots and page text because it shows other players' names.
- **Dates:** publication, archive, download and capture dates are kept apart in `evidence/sources.json`. Exact times are given where recorded and left empty where not.

## Corrections and licensing

Corrections: [audit@provablyfair.org](mailto:audit@provablyfair.org).

Code: MIT. Original research data and text: CC BY 4.0. Third-party evidence keeps its original rights; see [LICENSE](LICENSE). The account identifiers in the VRF messages stay in the dataset so the proofs can be checked.
