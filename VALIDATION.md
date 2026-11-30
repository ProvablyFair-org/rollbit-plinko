# Release validation

ProvablyFair.org · 30 November 2026

## Commands

| Command | What it checks |
|---|---|
| `python3 source/independent/check.py` | Rebuilds every numerical finding from `raw/events.ndjson` with its own VRF, BLAKE2b and exact arithmetic, checks the nonce 1,687 in-game verification exhibit, compares the payout formula in Rollbit's verification code and checks every file hash |
| `python3 source/independent/check_history.py` | Checks the 35 historical table transcriptions against the 2026 configuration and the hashes of the original MP4 and its 30 frames |
| `npm run setup && npm test` | Rebuilds all 24 Node-derived files byte for byte with the pinned `@roamin/ecvrf` and `string-hex`, rebuilds the capture from the event stream, then runs both Python checks |

Both Python checks passed on Python 3.13 on 30 November 2026.

## Results

- **1,686 / 1,686** VRF proofs verified by both implementations, plus the proof in Rollbit's in-game verification panel for nonce 1,687.
- **1,740 / 1,740** paths and table multipliers reproduced.
- **30 / 30** board allocations met; exact binomial RTPs recalculated.
- **21** Medium, High and Extreme settings materially below 99%; Low close to 99%.
- **1,679 / 1,679** wallet updates match the ledger. Seven requests have no separate update; the next update includes them.
- **193.50** staked, **158.19** paid, closing balance **44.87**, opening **80.18** inferred from the ledger.
- **95** whole-cent shortfalls ($0.95) and **30** half-cent truncations ($0.15). Rollbit's published payout formula matches all **1,680** single-ball requests; **3 of 6** multi-ball drops were paid less than it gives.
- **35** historical table comparisons: two 2022 High 8 examples, High 16 in 2022, all 30 boards in the January 2023 video and two 2024 tables. In the video, all 21 Medium, High and Extreme tables match, with eight blurred values reconstructed from their mirror slots; Low 12 and Low 15 each keep one unresolved pair, consistent with today's values.

The Python VRF code passes a published positive test vector and rejects the same proof under a different message. The Node checker fails on any proof, request-link, replay, wallet or allocation mismatch, as well as on any byte difference in its regenerated files.

## Inputs

| Input | SHA-256 |
|---|---|
| `raw/events.ndjson` | `c6bf12b191b1d8009b6fcff3a99e66ec9e0b6a10110201a7f1a15a26b2897a40` |
| Configuration response | `84893f156670fef0b51aa0ad791cf1494fe4ee12605832b33628ad9d089e3d03` |
| 2023 MP4 | `4b932b15ea1a602bb12197a1b5bc15c1f70958a1315e687d03af12a433f9f892` |

The recorder export can be rebuilt byte for byte from `raw/capture-header.json` and `raw/events.ndjson`. `SHA256SUMS.txt` covers every file in the package except itself, including this note and the manifest. Source dates and what each capture shows are recorded in `evidence/sources.json` and `evidence/README.md`.
