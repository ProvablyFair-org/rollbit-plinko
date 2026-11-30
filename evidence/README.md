# Source guide

This directory holds the sources the article cites. Every file is listed in [sources.json](sources.json) and the root [manifest](../manifest.json) with its SHA-256 hash. Publication, archive, download and capture dates are kept apart; exact times are given where recorded and left empty where not.

| Claim | Preserved evidence | What it shows |
|---|---|---|
| Single advertised 99.00% RTP | `advertising/provider-rtp-99.jpg`, `advertising/provider-plinko-card.json`; [archive](https://archive.ph/cNjgO) and `archives/tile_archive_2026-11-29.json` | The Plinko tile on 27 November 2026 with its hover panel open. The 30 November archive keeps the same "RTP 99.00%" text in its saved HTML; the hover panel stays hidden there |
| 1% statement and the Extreme exception | `blog/blog.json`, `blog/blog-house-edge.jpg`, `blog/2022-archive/` | Rollbit's Plinko announcement dated 22 November 2022; earliest inspected archive 24 November 2022 |
| Blog position | `blog/index-2026-11-29/`, `blog/page-nine-2026-11-30/` | The 29 November index and page nine saved on 30 November: the announcement sits behind more than 200 newer posts |
| Public controls and links | `disclosure/2026-11-30-public/` | Eight UTC-timestamped steps, logged out: Low, Medium, High, the three Degen modes, settings and the verification page. Chat column removed (other players' names) |
| Win chance panel | `disclosure/win-chance-panel-degen12-2026-11-30.png` | The game’s hover panel on Degen 12, 30 November 2026: the 48x bucket’s win chance (0.292969%, 12 in 4,096) and its profit on a $1 bet, with no return shown. The game’s own win chances and multipliers put Degen 12 at exactly 95% |
| Published verification code | `verifier/verifier.json`, `verifier-*.jpg`; walkthrough step 08 | The Verification Example, including its RTP line and its payout formula |
| In-game verification | `verifier/in-game-verification-nonce-1687.png`, `.txt` | Rollbit's Randomness Verification panel for nonce 1,687 on our test account, a bet placed after the 27 November session. It checks the random value only |
| High tables in 2022 | `2022/`; `history/official-launch-20221115.json`; `history/official-high16-20221119.*` | Rollbit's launch post of 15 November 2022, the High 8 verifier example in two archived app bundles (15 November and 4 December) and the full High 16 promotional table |
| All 30 tables in January 2023 | `2023-video/` | Original MP4, platform metadata, a frame of every board and crops of every payout strip (`2023-video/strips/`) |
| Total Degen and Degen in 2024 | `history/official-total16-*`, `history/official-degen12-*` | Complete tables in two dated official posts |
| Random-number change in April 2024 | `history/rollbit-vrf-announcement-20240402.json` and `.jpg` | Rollbit's VRF announcement, which includes Plinko; no paytable change |
| Reward terms | `rewards/`; `account/rakeback-5-percent-tooltip.png` | 5% of the house edge as standard rakeback, plus 10 percentage points in a new account's first 24 hours |
| Account | `account/` | Our test account on 29 November 2026: 1,740 bets, $194 wagered, $0.29 rakeback |
| 30 current boards | `current-boards/` | Logged-out screenshots of every board; the raw configuration is the calculation input |

## Historical comparisons

[transcriptions.json](history/transcriptions.json) records 35 comparisons: two archived High 8 examples, High 16 in 2022, all 30 boards in the January 2023 video and the two 2024 tables. [historical-comparison.json](../analysis/historical-comparison.json) gives the recomputed returns. Run `python3 source/independent/check_history.py` from the root.

In the video, all 21 Medium, High and Extreme tables match today's. Compression blurs a few 6, 8 and 9 glyphs: eight blurred values across six affected boards were reconstructed from the clearer opposite slot, since Plinko tables are symmetric. The Low tables match too, apart from one unresolved pair on Low 12 and one on Low 15, both consistent with today's values. The Medium 9 frame catches the row control mid-change (it still reads 8 while the strip shows ten buckets), and the cursor partly covers Low 15's row label; the strip itself identifies both boards.

These are dated observations, not a record of every day in between.

## Archive links

- [Plinko tile, archived 29 November 2026](https://archive.ph/cNjgO)
- [Announcement, 24 November 2022](https://web.archive.org/web/20221124133227/https://blog.rollbit.com/rollbit-plinko/)
- [Announcement, 6 June 2026](https://web.archive.org/web/20260606224419/https://blog.rollbit.com/rollbit-plinko/)
- [Launch bundle, 15 November 2022](https://web.archive.org/web/20221115182309id_/https://rollbit.com/static/js/main.b58dbf72.js)
- [December bundle, 4 December 2022](https://web.archive.org/web/20221204203022id_/https://rollbit.com/static/js/main.32d58879.js)
- [2022 promotional image, preserved 29 November 2026](https://web.archive.org/web/20261129183656/https://pbs.twimg.com/media/Fh5aYLwXoAApeYX?format=jpg&name=medium)
- [2023 MP4, preserved 29 November 2026](https://web.archive.org/web/20261129183806/https://video.twimg.com/ext_tw_video/1618218906493100032/pu/vid/1282x720/lPD-cWdpfULKL71d.mp4?tag=12)

Archive save receipts and the record of each save attempt are in `archives/`. The Wayback Machine could not save Rollbit's game pages (HTTP 451); the tile page is archived on archive.today instead. A requested November 2026 replay of the announcement redirected to the June 2026 capture, which is the date cited here.
