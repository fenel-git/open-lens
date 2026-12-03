// Open Lens: frozen-snapshot research, not a prediction of token issuance.
import { createHash } from 'node:crypto';

export interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot { as_of: string; source: string; floor_usd: number; watchlist: string[]; protocols: Protocol[] }
interface Group { id: string; slugs: string[]; representative: Protocol }
const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const positive = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const identity = (value: string | null): string | null => typeof value === 'string' && value.trim() && value.trim() !== '-' ? value.trim().toLowerCase() : null;

/** Join ALL recorded identities before discarding unpriced records: missing caps can connect groups. */
export function groupReferences(protocols: Protocol[]): Group[] {
  const rows = [...protocols].sort((a, b) => order(a.slug, b.slug));
  const parents = rows.map((_, i) => i);
  const root = (i: number): number => {
    while (parents[i] !== i) { parents[i] = parents[parents[i]]; i = parents[i]; }
    return i;
  };
  const seen = new Map<string, number>();
  rows.forEach((p, i) => {
    for (const [prefix, value] of [['gecko', p.gecko_id], ['symbol', p.symbol]]) {
      const normal = identity(value);
      if (!normal) continue;
      const key = `${prefix}:${normal}`;
      if (seen.has(key)) parents[root(i)] = root(seen.get(key)!);
      else seen.set(key, i);
    }
  });
  const components = new Map<number, Protocol[]>();
  rows.forEach((p, i) => {
    const key = root(i);
    if (!components.has(key)) components.set(key, []);
    components.get(key)!.push(p);
  });
  const groups = [];
  for (const members of components.values()) {
    const eligible = members.filter(p => positive(p.tvl_usd) && positive(p.mcap_usd));
    if (!eligible.length) continue;
    eligible.sort((a, b) => b.tvl_usd - a.tvl_usd || b.mcap_usd! - a.mcap_usd! || order(a.slug, b.slug));
    const tokens = [...new Set(members.flatMap(p => [identity(p.gecko_id) && `g:${identity(p.gecko_id)}`, identity(p.symbol) && `s:${identity(p.symbol)}`]).filter((v): v is string => Boolean(v)))].sort(order);
    groups.push({id: tokens.length ? tokens.join('|') : `slug:${members[0].slug}`, slugs: members.map(p => p.slug), representative: eligible[0]});
  }
  return groups.sort((a, b) => order(a.id, b.id));
}

const BASELINE = 'TVL peer ratio';
const EXTENDED = 'TVL + growth + tracked time';
const IMPROVEMENT_MARGIN = 0.05; // Declared before looking at selection or holdout.
const clip = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const median = (values: number[]): number | null => {
  if (!values.length) return null;
  const a = [...values].sort((x, y) => x - y);
  return a.length % 2 ? a[a.length >> 1] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
};
const quantile = (values: number[], q: number): number | null => {
  if (!values.length) return null;
  const a = [...values].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.ceil(a.length * q) - 1)];
};

/** Stable hash-order 60/20/20, at TOKEN GROUP level, never protocol or input order. */
export function partitionGroups(groups: Group[]) {
  const keyed = groups.map(g => ({g, key: createHash('sha256').update(`open-lens/split/1:${g.id}`).digest('hex')}));
  keyed.sort((a, b) => order(a.key, b.key) || order(a.g.id, b.g.id));
  const sorted = keyed.map(k => k.g), n = sorted.length;
  const train = n < 3 ? n : Math.max(1, Math.floor(n * 0.6));
  const selection = n < 3 ? 0 : Math.max(1, Math.floor(n * 0.2));
  return {train: sorted.slice(0, train), selection: sorted.slice(train, train + selection), test: sorted.slice(train + selection)};
}

export function driversFor(p: Protocol, asOf: string) {
  const as = Date.parse(`${asOf}T00:00:00Z`);
  const listed = p.listed_at === null ? NaN : Date.parse(`${p.listed_at}T00:00:00Z`);
  const ageMissing = !Number.isFinite(listed) || listed > as;
  const growthMissing = typeof p.change_7d !== 'number' || !Number.isFinite(p.change_7d);
  return {tvl: p.tvl_usd, growth: growthMissing ? null : p.change_7d, listingDays: ageMissing ? null : Math.floor((as - listed) / 86400000), growthMissing, ageMissing};
}

/** Fixed transforms; missing values carry indicators, not invented observations. */
function features(p: Protocol, asOf: string): number[] {
  const d = driversFor(p, asOf);
  return [1, Math.log(Math.max(1, p.tvl_usd) / 1e8), clip(d.growth ?? 0, -80, 100) / 100,
    Math.log1p((d.listingDays ?? 0) / 365), Number(d.growthMissing), Number(d.ageMissing)];
}

/** Tiny fixed-penalty ridge solve. Intercept is unpenalized; no hyperparameter search. */
function ridge(rows: Protocol[], asOf: string): number[] {
  const width = 6;
  const matrix = Array.from({length: width}, () => Array(width + 1).fill(0) as number[]);
  const targets = rows.map(p => Math.log(p.mcap_usd! / p.tvl_usd));
  const low = quantile(targets, 0.05) ?? 0, high = quantile(targets, 0.95) ?? 0;
  rows.forEach((p, i) => {
    const x = features(p, asOf), y = clip(targets[i], low, high);
    for (let a = 0; a < width; a++) {
      for (let b = 0; b < width; b++) matrix[a][b] += x[a] * x[b];
      matrix[a][width] += x[a] * y;
    }
  });
  for (let i = 0; i < width; i++) matrix[i][i] += i === 0 ? 1e-9 : 8;
  for (let i = 0; i < width; i++) {
    let pivot = i;
    for (let j = i + 1; j < width; j++) if (Math.abs(matrix[j][i]) > Math.abs(matrix[pivot][i])) pivot = j;
    [matrix[i], matrix[pivot]] = [matrix[pivot], matrix[i]];
    const divisor = matrix[i][i];
    for (let k = i; k <= width; k++) matrix[i][k] /= divisor;
    for (let j = 0; j < width; j++) if (j !== i) {
      const factor = matrix[j][i];
      for (let k = i; k <= width; k++) matrix[j][k] -= factor * matrix[i][k];
    }
  }
  return matrix.map(row => row[width]);
}

export function buildModel(snapshot: Snapshot) {
  const groups = groupReferences(snapshot.protocols);
  const partitions = partitionGroups(groups);
  const training = partitions.train.map(g => g.representative);
  const intercept = median(training.map(p => Math.log(p.mcap_usd! / p.tvl_usd))) ?? 0;
  const coefficients = ridge(training, snapshot.as_of);
  const predictWith = (p: Protocol, name: string) => {
    const logRatio = name === EXTENDED ? features(p, snapshot.as_of).reduce((s, x, i) => s + x * coefficients[i], 0) : intercept;
    return clip(Math.exp(clip(Math.log(Math.max(1, p.tvl_usd)) + logRatio, 0, Math.log(1e14))), 1, 1e14);
  };
  const errors = (gs: Group[], name: string) => gs.map(g => Math.abs(Math.log(predictWith(g.representative, name) / g.representative.mcap_usd!)));
  const metricsFor = (gs: Group[], name: string) => {
    const logError = median(errors(gs, name));
    return {n: gs.length, medianLogError: logError, medianFactorError: logError === null ? null : Math.exp(logError)};
  };
  const metrics = [BASELINE, EXTENDED].map(model => ({model, selection: metricsFor(partitions.selection, model), holdout: metricsFor(partitions.test, model)}));
  const [base, added] = metrics;
  const selectedModel = added.selection.n >= 5 && added.selection.medianLogError! < base.selection.medianLogError! * (1 - IMPROVEMENT_MARGIN) ? EXTENDED : BASELINE;
  const errorFactor = quantile(errors(partitions.selection, selectedModel), 0.8);
  const validation = {
    method: 'Token-identity connected components; one largest positive-TVL/MCAP representative; fixed hash 60/20/20 group split.',
    groupCount: groups.length,
    split: {train: training.length, selection: partitions.selection.length, test: partitions.test.length},
    selectedModel, metrics,
    notes: [
      'Both candidates fit TRAIN only. Added complexity requires at least 5 selection groups and >5% lower selection median absolute natural-log error. Holdout never tunes, selects or refits.',
      'TVL baseline = TVL times exp(TRAIN median log(MCAP/TVL)). Extended ridge predicts log(MCAP/TVL) from log TVL, clipped 7d growth [-80,100]%, log tracked time and missingness; penalty 8; TRAIN targets winsorized at 5/95%.',
      'Median factor error = exp(median absolute log error); 1 is exact, 3 means a typical threefold miss in either direction. Each group counts once.',
      'Ranges use the selected model\'s selection-set 80th-percentile absolute log error symmetrically. Descriptive peer-error range only, not a guaranteed interval; model selection can bias it.',
      'Survivor bias: only recorded token market caps and snapshot survivors are observable; tokenomics, dilution, issuance outcomes and failure rates are absent. No probability or date of issuance is estimated.',
      'Listing days measure time tracked by DefiLlama, not operating age or time without a token. Grouping avoids duplicate token leakage, not category mismatch or causal confounding.',
      ...(training.length ? [] : ['No priced comparable: TVL identity fallback is untrained; error metrics and empirical calibration are unavailable.']),
    ],
    fit: {baselineLogRatio: intercept, ridgeCoefficients: coefficients, improvementMargin: IMPROVEMENT_MARGIN, rangeFactor: errorFactor === null ? null : Math.exp(errorFactor)},
    groups: Object.entries(partitions).flatMap(([split, gs]) => gs.map(g => ({id: g.id, slugs: g.slugs, representative: g.representative.slug, split}))),
  };
  return {groups, partitions, validation, errorFactor: errorFactor === null ? null : Math.exp(errorFactor), predict: (p: Protocol, name = selectedModel) => predictWith(p, name)};
}

export type Status = 'research' | 'reference' | 'review';

export function statusFor(p: Protocol): Status {
  const derivative = /Bridge|Staking|Restaking|Restaked|Wrapper|CEX|CeDeFi|Crypto Card|Anchor BTC|Decentralized BTC/i.test(p.category ?? '')
    || /\b(wrapped|staked|staking|restaked)\b/i.test(p.name)
    || /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i.test(p.name)
    || /\s(v\d+(\.\d+)?|\d+\.\d+)$/i.test(p.name);
  if (derivative || !p.category) return 'review';
  return identity(p.gecko_id) || identity(p.symbol) || positive(p.mcap_usd) ? 'reference' : 'research';
}

const validDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0,10) === value;

/** Fail closed on inconsistent input. Nothing is silently dropped to make coverage look better. */
export function validateSnapshot(snapshot: Snapshot) {
  if (!snapshot || !validDay(snapshot.as_of)) throw new Error('Invalid as_of date');
  if (typeof snapshot.source !== 'string' || !snapshot.source.trim()) throw new Error('Missing snapshot source');
  if (!positive(snapshot.floor_usd) || !Number.isSafeInteger(snapshot.floor_usd)) throw new Error('Invalid floor_usd');
  if (!Array.isArray(snapshot.protocols) || !snapshot.protocols.length || !Array.isArray(snapshot.watchlist)) throw new Error('Snapshot needs protocols and watchlist arrays');
  const slugs = new Set<string>();
  for (const p of snapshot.protocols) {
    if (!p || typeof p.slug !== 'string' || !/^\S{1,128}$/.test(p.slug)) throw new Error('Invalid protocol slug');
    if (slugs.has(p.slug)) throw new Error(`Duplicate protocol slug: ${p.slug}`);
    slugs.add(p.slug);
    if (typeof p.name !== 'string' || !p.name.trim()) throw new Error(`Missing name: ${p.slug}`);
    if (!positive(p.tvl_usd) || !Number.isSafeInteger(p.tvl_usd)) throw new Error(`Invalid TVL: ${p.slug}`);
    if (p.mcap_usd !== null && !Number.isSafeInteger(p.mcap_usd)) throw new Error(`Invalid mcap_usd: ${p.slug}`);
    if (p.change_7d !== null && (typeof p.change_7d !== 'number' || !Number.isFinite(p.change_7d))) throw new Error(`Invalid change_7d growth: ${p.slug}`);
    if (p.listed_at !== null && !validDay(p.listed_at)) throw new Error(`Invalid listed_at date: ${p.slug}`);
    if (!Array.isArray(p.chains) || p.chains.some(c => typeof c !== 'string' || !c.trim())) throw new Error(`Invalid chains: ${p.slug}`);
    for (const field of ['category','gecko_id','symbol'] as const) if (p[field] !== null && (typeof p[field] !== 'string' || !p[field]!.trim())) throw new Error(`Invalid ${field}: ${p.slug}`);
  }
  const seen = new Set<string>();
  for (const slug of snapshot.watchlist) {
    if (!slugs.has(slug)) throw new Error(`Unknown watchlist slug missing from protocols: ${slug}`);
    if (seen.has(slug)) throw new Error(`Duplicate watchlist slug: ${slug}`);
    seen.add(slug);
  }
}

export function compileRadar(snapshot: Snapshot) {
  validateSnapshot(snapshot);
  const model = buildModel(snapshot), watchlist = new Set(snapshot.watchlist);
  const counts = {research: 0, reference: 0, review: 0};
  const rows = snapshot.protocols.map(p => {
    const status = statusFor(p);
    counts[status]++;
    // Peers explain scale, not extra observations used to fit or tune the model.
    const otherGroups = model.groups.filter(g => !g.slugs.includes(p.slug));
    const categoryGroups = otherGroups.filter(g => g.representative.category === p.category);
    const pool = categoryGroups.length >= 3 ? categoryGroups : otherGroups;
    const peers = [...pool].sort((a, b) => Math.abs(Math.log(a.representative.tvl_usd / p.tvl_usd)) - Math.abs(Math.log(b.representative.tvl_usd / p.tvl_usd)) || order(a.id, b.id))
      .slice(0, 5).map(g => { const q = g.representative; return {slug: q.slug, name: q.name, tvl_usd: q.tvl_usd, mcap_usd: q.mcap_usd}; });
    const implied = clip(Math.round(model.predict(p)), 1, 1e14), factor = model.errorFactor;
    return {...p, chains: [...p.chains], status, watchlist: watchlist.has(p.slug), implied_value_usd: implied,
      rangeLow: factor === null ? null : Math.max(1, Math.floor(implied / factor)),
      rangeHigh: factor === null ? null : Math.min(1e14, Math.ceil(implied * factor)),
      peerCount: pool.length, peers, drivers: driversFor(p, snapshot.as_of), ...makePlan(p, status)};
  }).sort((a, b) => b.implied_value_usd - a.implied_value_usd || order(a.slug, b.slug)).map((p, i) => ({...p, rank: i + 1}));
  return {
    meta: {asOf: snapshot.as_of, source: snapshot.source, floorUsd: snapshot.floor_usd, modelLabel: model.validation.selectedModel,
      disclaimer: 'Conditional snapshot-derived token-value scenario, not a live price, FDV, launch prediction or investment advice. Recorded market cap is separate. No token recorded is not proof no token exists; no reward or campaign is verified.'},
    rows,
    audit: {inputCount: snapshot.protocols.length, watchlistCount: watchlist.size, coveredCount: rows.filter(r => r.watchlist).length, counts,
      notes: ['Every snapshot protocol is shown, including the entire watchlist; status groups are mutually exclusive. Watchlist inclusion does not certify a tokenless product.',
        'Research = no token recorded and no obvious derivative/custodial flag. Reference = a token record. Review = derivative, custody, versioned or unclassified record, even if it records a token.',
        'Recorded market caps never replace conditional estimates. Nonpositive MCAP sentinel values are preserved from the source but excluded from training/peers and are not meaningful prices. Global ranks stay fixed when the display is filtered or sorted.',
        'Peers: one actual priced token-group representative each; exclude the row\'s entire own group. Same-category pool if at least 3 exist, otherwise all categories; up to 5 nearest by log TVL. Peer count is the full eligible display pool, not a sample-size claim for the model.',
        'Snapshot has no product URLs, contracts, campaign or fee data. Plans therefore require independent official verification; optional actions only for research Lending/DEX rows, with already-held assets and a hard assumed total budget.']},
    validation: model.validation,
  };
}

/** A category selects questions to verify, never an assertion that an interface or reward exists. */
export function makePlan(p: Protocol, status: Status) {
  const name = p.name, category = p.category ?? 'Unclassified';
  const chain = p.chains[0] ?? 'an unverified chain';
  const conditional = status === 'research' && ['Lending', 'Dexs'].includes(category);
  let checks: string, paper: string, risks: string;
  if (/CDP|Stablecoin Issuer|Dual-Token Stablecoin|Algo-Stables|Collateral Management/i.test(category)) {
    checks = 'Read collateral ratio rules, debt ceilings, peg/redemption mechanics, oracle dependencies and liquidation penalties; do not open debt or mint.';
    paper = 'Write a paper stress test for a 20% collateral fall and a peg break; record the liquidation threshold and redemption/exit restriction, without signing.';
    risks = 'Collateral, peg, oracle, liquidation and redemption risk; no debt or minting.';
  } else if (/Basis Trading|Derivatives|Options|Synthetics|Leveraged Farming/i.test(category)) {
    checks = 'Read funding-rate history, basis exposure, margin/liquidation rules, counterparties and settlement dates; the snapshot has none of these terms.';
    paper = 'Model a funding reversal and basis widening on paper; record settlement, margin and unwind costs. Do not place derivatives, hedge legs or leveraged positions.';
    risks = 'Funding reversal, basis divergence, settlement, liquidation and counterparty risk.';
  } else if (category === 'Insurance') {
    checks = 'Read coverage exclusions, claim terms, waiting periods, premium obligations and adjudication authority; identify exactly what event is insured.';
    paper = 'Write a hypothetical claim and check it against exclusions and claim terms; record cancellation and capital-lock terms. Do not buy cover or underwrite.';
    risks = 'Coverage exclusions, discretionary claims, locked underwriting capital and counterparty risk.';
  } else if (category === 'Governance Incentives' || category === 'Farm') {
    checks = 'Verify an actual official live campaign, its eligibility, start/end dates, reward asset, vesting and claim costs; a category or TVL is not evidence of one.';
    paper = 'Record campaign terms and expiry only if independently verified; otherwise mark unavailable. Do not buy votes, lock tokens or assume an incentive allocation.';
    risks = 'Unverified campaign, eligibility, expiry, governance capture and reward-token price risk.';
  } else if (/Risk Curators|Onchain Capital Allocator/i.test(category)) {
    checks = 'Read the curator mandate and identify the host vault, underlying exposures, delegated powers, fees, audit scope and withdrawal queue; a curator need not have its own app.';
    paper = 'Map one documented host vault to its mandate, curator limits and emergency/withdrawal path in a notebook; do not approve a vault, delegate or deposit.';
    risks = 'Curator discretion, underlying vault exposure, admin powers, concentration and withdrawal delays.';
  } else if (/RWA|Uncollateralized Lending|OTC Marketplace/i.test(category)) {
    checks = 'Read issuer/legal entity, jurisdiction, investor eligibility/KYC, custody, asset reports and redemption notice periods; verify who owes the underlying claim.';
    paper = 'Document a redemption request timeline and default waterfall from actual terms; record legal recourse and transfer restrictions. Do not buy or deposit.';
    risks = 'Issuer default, jurisdiction, eligibility, custody, stale asset marks and restricted redemption.';
  } else if (/CEX|CeDeFi|Crypto Card Issuer/i.test(category)) {
    checks = 'Read custodial account terms, jurisdiction/KYC, proof-of-reserves limitations, withdrawal limits and freeze/insolvency clauses; do not open or fund an account.';
    paper = 'Write down the custodian, withdrawal approval process, fees and dispute route from published terms; do not disclose identity documents or deposit funds.';
    risks = 'Custodial loss, insolvency, frozen withdrawals, jurisdiction and privacy risk.';
  } else if (/Stak|Restak|Bridge|Wrapper|Anchor BTC|Decentralized BTC/i.test(category)) {
    checks = 'Trace the underlying asset, custody/bridge trust assumptions, slashing, depeg and withdrawal/unbonding queue; distinguish a receipt from a potential new protocol token.';
    paper = 'Map the documented receipt-to-underlying redemption and exit delay; record slashing/admin powers. Do not bridge, stake, restake or buy a wrapped asset.';
    risks = 'Slashing, bridge/custody failure, receipt depeg, admin keys and exit queues.';
  } else if (category === 'Lending') {
    checks = 'Verify that the named protocol actually offers a live official supply market: check chain/contracts, asset risk, caps, oracle/admin powers, available withdrawal liquidity and supply-only terms.';
    paper = 'If every check passes, optionally supply at most $10 of an asset already held, then withdraw; no borrowing or leverage. Simulate first; skip if entry plus exit cannot fit the total gas budget.';
    risks = 'Smart-contract, supplied-asset depeg, oracle/admin and withdrawal-liquidity risk; no borrowing.';
  } else if (category === 'Dexs') {
    checks = 'Verify a live official pool and route for assets already held, correct chain/contracts, pool liquidity, token taxes, price impact, slippage and the reverse exit quote; do not assume every DEX has a swap UI.';
    paper = 'If verified, optionally swap at most $10 once, with a 0.5% slippage ceiling and a quoted reverse exit; no LP or leverage. Skip taxed/illiquid assets or a total gas budget breach.';
    risks = 'Smart-contract, MEV, slippage, token tax, price movement and unavailable reverse route.';
  } else if (/Yield|Liquidity Manager|Indexes|Reserve Currency|DOR/i.test(category)) {
    checks = 'Read the documented strategy and underlying assets, leverage, manager/admin permissions, fee waterfall, losses and withdrawal queue; headline TVL is not a yield guarantee.';
    paper = 'Map one documented strategy to its underlying risks, loss scenario, fees and exit gate in a notebook. Do not deposit, allocate, approve or assume points.';
    risks = 'Strategy loss, hidden leverage, manager/admin powers, asset depeg and withdrawal gates.';
  } else if (/Chain|Payments|Privacy|Prediction Market|AI|NFT|Launchpad|Token Locker|Collateral Markets/i.test(category)) {
    checks = 'Verify the actual product in official documentation: network/payment/security role, permissions, assets at risk, fee schedule and exit restrictions; a chain label does not prove an app or campaign.';
    paper = 'Map the documented user flow and trust boundaries without connecting a wallet; record how an existing user exits and which keys or counterparties can block them.';
    risks = 'Unverified product terms, network/security, key/counterparty and asset-exit risk.';
  } else {
    checks = 'Treat the product as unverified. Establish its actual function, custody, permissions and exit terms in official documentation before considering any wallet interaction.';
    paper = 'Write an unanswered-questions checklist for product function, admin keys, funds flow and exit; keep all activity read-only until the ambiguity is resolved.';
    risks = 'Unverified or ambiguous product, permissions, custody and exit risk.';
  }
  const plan = {
    mode: conditional ? 'conditional' : 'read-only', capitalUsd: conditional ? 10 : 0, gasUsd: conditional ? 3 : 0,
    activeMinutes: conditional ? 35 : 25, monitorDays: 7,
    assumption: conditional ? 'Budget assumption, not live fees: at most $10 already-held capital and $3 TOTAL gas including approvals, action and exit. Skip if unavailable; no bridge or leverage.' : 'Read-only assumption: $0 capital, $0 total gas, no wallet signatures; 25 active minutes and a 7-day review window. No live campaign verified.',
    risks,
  };
  const role = status === 'reference' ? 'A token is recorded; this is a reference study, not a tokenless farming prospect.' : status === 'review' ? 'Ambiguous/derivative record: resolve identity before treating it as an opportunity.' : 'No token is recorded here; that is not proof none exists or that one will launch.';
  return {plan, farm_steps: [
    `${name}: Spend 5 minutes locating official documentation and contracts through independently verified canonical sources. Snapshot category: ${category}; first recorded chain: ${chain}, not proof of a live interface. ${role}`,
    `${name}: Spend 10 minutes on product checks. ${checks}`,
    `${name}: Spend 5 minutes checking token records and any actual official live campaign, eligibility and expiry. If official terms cannot be verified, mark unknown and skip; the frozen snapshot does not establish rewards or a live campaign.`,
    `${name}: ${conditional ? paper : `Keep capital $0 and gas $0; no signatures. ${['Lending', 'Dexs'].includes(category) ? 'Document the verified market/route and exit terms only; do not transact on a reference or review record.' : paper}`}`,
    `${name}: Reserve ${conditional ? '15' : '5'} minutes for the record and exit review; revisit after 7 days. ${conditional ? 'Total assumed budget: $10 capital, $3 gas across approval, entry and exit; withdraw/unwind and revoke residual approvals within that cap, or skip the action entirely.' : 'Total assumed budget: $0 capital, $0 gas; close the read-only study without a wallet action.'} Stop on changed terms or unresolved risk. ${risks}`,
  ]};
}
