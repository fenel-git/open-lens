# Open Lens — recorded clean rebuild

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/fenel-git/open-lens/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/fenel-git/open-lens/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

An offline protocol research desk for Make.fun's `token-radar-01` frozen snapshot. This implementation was written afresh from the published contract and input data in native recorded agent sessions. It does not reuse the former entry's implementation or manufacture missing logs. Conditional values are not token prices, FDV, issuance predictions, reward forecasts or transaction recommendations.

## Run

Node.js 22.18 or later; standard library only. No package installation, model call, network service, CDN asset or custom font is needed at runtime.

```sh
MAKEFUN_OUTPUT_DIR=/absolute/output \
  node main.ts --input /absolute/token-radar-01-kit/input/snapshot.json
```

Normal execution writes `board.json`, `data.js`, `dashboard/`, three genuine screenshots and `dossier.json`. The explicit `--no-dossier` flag is only for first local browser capture; normal execution refuses missing or invalid screenshots. Managed output must be outside this source repository.

```sh
TOKEN_RADAR_KIT=/absolute/token-radar-01-kit \
  OPENLENS_TEST_TMP=/absolute/scratch-outside-repository \
  npm test
TOKEN_RADAR_KIT=/absolute/token-radar-01-kit \
  node tests/rebuild-integration.mjs /absolute/output
OPENLENS_BROWSER_DIR=/absolute/new-browser-profile \
  CHROMIUM_BIN=/path/to/google-chrome \
  node tests/rebuild-browser.mjs /absolute/output
```

The browser command writes genuine screenshot captures into this repository's `screenshots/`; rebuild normally afterwards so the dossier includes those exact images. Keep generated outputs and test reports outside the repository.

## Data and valuation

- All 758 snapshot protocols appear once, ranked by positive conditional value. All 40 watchlist records are covered. Filters never rewrite global ranks.
- The mutually exclusive states are **183 research records**, **227 token-recorded references** and **348 review records**. Derivative/custodial/ambiguous records can remain under review even when a token is recorded. The default research view contains 36 watchlist records; the other 4 remain visible under review/all. Coverage 40/40 describes the complete board, not that narrower filter.
- `compileRadar()` forms connected groups through normalized token identifiers/symbols. One largest positive-TVL/priced representative per group is used; overlapping TVLs are not summed. Nonpositive recorded MCAP sentinels are preserved as input facts but excluded from model labels.
- The deterministic group split has **76 train / 25 selection / 26 holdout** groups. Candidates train on train only. The growth/tracked-time ridge model must improve selection median-log-error by more than 5%; holdout never chooses the model.
- TVL peer ratio wins selection: median factor error **2.922× on selection, 5.135× on holdout**. The expanded candidate measures **4.161× / 5.513×** respectively. These are errors on the sealed sample, not live predictive guarantees or an official grade.
- Empirical ranges use selection residuals and are descriptive, not guaranteed intervals. Same-category display peers (or an all-category fallback) exclude the row's whole token group; they are not the same thing as model-training sample size.
- Listing time is time tracked, not operating age or time without a token. Recorded-token survivor bias, missing tokenomics/issuance outcomes and snapshot selection bias limit the inference. The dashboard exposes those limits and the actual model source in `methodology.txt`.

## Five-step plans

Each record has a named, category-specific verification plan with assumed capital, TOTAL gas, active time, monitoring horizon and exit/risk text. CDP, basis, insurance, incentives, curators, RWA, custodial, derivative and reference/review records default to read-only, zero capital and zero gas.

Only research lending/DEX plans can describe an optional action, after independently verifying the named official live product, contracts, terms, risk and exit. They use at most **$10 already-held capital and $3 total assumed gas**, including approval, action and exit. There is no borrowing, leverage, forced bridge or invented campaign. Skip when the verified action cannot fit the cap. These figures are assumptions, not quoted fees or expected returns. No protocol transaction is executed by this program.

## Verified local results

The parent reran the actual integrated artifact, not just the workers' reported tests:

- `npm test` passes **20/20** unit tests, including filesystem-symlink defenses, malformed JPEG scans, unavailable calibration, independent model references and UI rendering.
- Chromium exercises real filtering, sorting, row selection, route reload, CSV download, methodology/audit views and token-reference separation; CSV is checked against every visible row (16 rows here), with no page network requests or JavaScript exceptions.
- All five detail steps are visible at 1440×1440 with 13.5px text. The last step remains reachable at 1440×900; mobile width is 390px without horizontal page overflow.
- Three real JPEGs are 1440×1440, each below 512KiB. Dashboard plus model text is **54,211 bytes**; dossier is **1,284,976 bytes** and matches the unchanged official builder byte-for-byte.
- Two fresh normal builds produce **10 byte-identical output files**.

These are local technical checks, not a house scorer or judge score. The final native transcript bundle and exact-commit preflight are separate gates and are not claimed complete here. No rebuilt entry has been uploaded or submitted; the former scored entry remains unchanged.

The initial public drand anchor and MIT LICENSE were created by the official kit before implementation writes. `vendor/makefun-board.ts` is unchanged official kit code (SHA-256 `9ca51b6e5cd84fe46cb0efa61e2ea99365a1fb0e21f2b75e6007f977f0dc326e`), not original implementation work.
