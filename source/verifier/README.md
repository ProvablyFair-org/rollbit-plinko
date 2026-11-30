# Node verifier

From the package root: `npm run setup`, `npm run build`, then `npm test`.

This checker uses pinned `@roamin/ecvrf` 0.2.0 and `string-hex` 1.0.0, plus an independently coded BLAKE2b-256 path implementation and exact rational paytable arithmetic. It reconstructs derived records from the unchanged final recorder export and checks the lossless `raw/events.ndjson` split.

`node source/verifier/scripts/check.js summary` prints numerical findings. `build` regenerates the Node outputs; `test` rebuilds and byte-compares them, checks substantive proof/path/wallet/coverage invariants, reconstructs the raw capture, and verifies every listed checksum. The root commands also run the separate Python checker and historical comparisons.

Account display details come from `evidence/account/context.json`. The collector scripts document how the session was collected; no verification command runs them.
