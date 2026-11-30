# Independent Python checker

Run from the package root with Python 3.9+: `python3 source/independent/check.py`.

No third-party modules or npm are needed. The input is `raw/events.ndjson`; the checker parses request/response decimal text exactly, links nonce records, implements the draft-05 secp256k1 VRF equations used by @roamin/ecvrf 0.2.0, reconstructs paths using Python's BLAKE2b, computes paytable fractions and checks the wallet ledger. It verifies an upstream positive vector and rejects the wrong message. It is a separate implementation from the Node checker. It also verifies the proof in Rollbit's in-game verification panel for nonce 1,687 (`evidence/verifier/`) and compares every drop with the payout formula in Rollbit's published verification code.

`--write` regenerates the deterministic result JSON. Normal mode compares the included results and the complete SHA-256 inventory, failing on any mismatch. Do not use Python's `-O` switch; the program refuses it because assertions are verification checks.

`check_history.py` checks the file hashes and every documented transcription against the 2026 configuration, including how blurred values in the 2023 video are settled by their mirror slot.

The VRF code follows the library's draft-05 secp256k1 suite; upstream references are in the script header.
