// btc-race-makefun: a disciplined long-only trend follower for CBBTC 1-minute bars.
//
// Rules (all decided on a bar's close, filled at the next bar's open):
//   Entry  - EMA(12) above EMA(26), price above both EMAs, the fast-slow gap wider
//            than 5 bps of price, and the fast EMA already above the slow EMA on the
//            previous bar too (one-bar confirmation, so a single-bar flicker never
//            triggers an entry). One position only, full cash, long only.
//   Exit   - EMA(12) crosses back below EMA(26); or a trailing stop: the close falls
//            1.5% below the highest close since entry; or a hard stop: the position
//            is worth less than 97% of its cost. Any exit sells the whole position.
//   Breaker- if equity falls more than 8% below its running peak, flatten everything
//            and sit out for the next 120 bars (cooldown); re-entry only after the
//            cooldown ends and the entry signal is still present.
//   No signal -> hold cash. Flat bars are ordinary bars; a missing bar adds nothing.
//   Deterministic: no clock, no environment, no randomness; every run on the same
//   bars produces the same orders.
//
//   Entry uses EMA(12)/EMA(26) with a confirmation bar, a gap filter, a trailing
//   stop and a drawdown breaker. The house ema-cross baseline uses EMA(8)/EMA(21)
//   with a plain cross, a 50% take-profit and a 20% stop: this bot is a different
//   rule set, written from scratch here.

import { runBars, type BarsState, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const FAST_SPAN = 12;
const SLOW_SPAN = 26;
/** Entry needs the fast-slow gap wider than this share of the close (5 bps). */
const MIN_GAP_BPS = 5;
/** Trailing stop: exit when the close is this far below the post-entry peak (1.5%). */
const TRAIL_PCT = 0.015;
/** Hard stop: exit when the position is worth less than this share of its cost. */
const STOP_PCT = 0.97;
/** Breaker: flatten and cool down when equity is this far below its peak (8%). */
const BREAKER_PCT = 0.08;
/** Breaker cooldown, in bars. */
const COOLDOWN_BARS = 120;
const MAX_SLIPPAGE_BPS = 150;

/** A running exponential moving average over closes. */
class Ema {
  readonly span: number;
  readonly alpha: number;
  private seed: number[] = [];
  value: number | null = null;

  constructor(span: number) {
    this.span = span;
    this.alpha = 2 / (span + 1);
  }

  /** Feed one close; before the seed fills, the average is the mean of the closes seen. */
  update(close: number): void {
    if (this.value !== null) {
      this.value += this.alpha * (close - this.value);
      return;
    }
    this.seed.push(close);
    if (this.seed.length >= this.span) {
      let sum = 0;
      for (const x of this.seed) sum += x;
      this.value = sum / this.seed.length;
    }
  }
}

/** Per-symbol trend state, kept across batches. */
interface Trend {
  fast: Ema;
  slow: Ema;
  /** fast minus slow after the previous bar's close (null until both EMAs exist). */
  prevGap: number | null;
  /** Highest close seen while a position is held (null when flat). */
  entryPeak: number | null;
}

const trends = new Map<string, Trend>();

function trendFor(symbol: string): Trend {
  let t = trends.get(symbol);
  if (t === undefined) {
    t = { fast: new Ema(FAST_SPAN), slow: new Ema(SLOW_SPAN), prevGap: null, entryPeak: null };
    trends.set(symbol, t);
  }
  return t;
}

/** Peak equity seen so far, and the first bar seq at which entries are allowed again. */
let peakEquity: bigint | null = null;
let cooldownUntilSeq = -1;

await runBars({
  onBatch(state: BarsState, batch: Batch) {
    const symbol = SYMBOL;
    const held = state.positions.get(symbol);
    const t = trendFor(symbol);

    // Fold this batch's bar into the indicators (every bar, warm-up included).
    let close: number | null = null;
    let fresh = false;
    for (const bar of batch.bars) {
      if (bar.symbol !== symbol) continue;
      fresh = true;
      close = Number(bar.c);
      t.fast.update(close);
      t.slow.update(close);
    }
    const gap =
      t.fast.value !== null && t.slow.value !== null ? t.fast.value - t.slow.value : null;

    // Equity peak / breaker bookkeeping uses the account as reported this batch.
    if (peakEquity === null || state.equity > peakEquity) peakEquity = state.equity;
    const breakerHit =
      peakEquity !== null &&
      state.equity < peakEquity - (peakEquity * BigInt(Math.round(BREAKER_PCT * 10000))) / 10000n;

    const orders: Array<BuyInput | SellInput> = [];

    if (state.warmingUp || !fresh || close === null || gap === null) {
      // No trading during warm-up, on a bar-less batch, or before the EMAs exist.
      t.prevGap = gap;
      return orders;
    }

    if (held !== undefined) {
      // Track the post-entry peak for the trailing stop.
      if (t.entryPeak === null || close > t.entryPeak) t.entryPeak = close;
      const positionValue = state.value(symbol, held.qty);
      // While the fast EMA sits below the slow one by more than the entry's
      // deadband the trend is down: keep asking to exit every bar until the
      // sell fills (a rejected sell is re-sent, not lost). The deadband mirrors
      // the entry filter, so noise-level crossings around zero neither enter
      // nor exit a position.
      const trendDown = gap < -((close * MIN_GAP_BPS) / 10000);
      const trailingStop =
        t.entryPeak !== null && close < t.entryPeak * (1 - TRAIL_PCT);
      const hardStop = positionValue * 100n < held.cost * BigInt(Math.round(STOP_PCT * 100));
      if (trendDown || trailingStop || hardStop || breakerHit) {
        orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        t.entryPeak = null;
      }
      if (breakerHit) cooldownUntilSeq = state.seq + COOLDOWN_BARS;
    } else {
      t.entryPeak = null;
      const inCooldown = state.seq < cooldownUntilSeq;
      const gapWideEnough = gap > (close * MIN_GAP_BPS) / 10000;
      const confirmed = t.prevGap !== null && t.prevGap > 0;
      const priceAboveBoth =
        t.fast.value !== null && t.slow.value !== null && close > t.fast.value && close > t.slow.value;
      if (!inCooldown && !breakerHit && gap > 0 && gapWideEnough && confirmed && priceAboveBoth) {
        // Full cash, capped by the weight room (100% of equity here).
        let notional = state.cash;
        const room = state.weightRoom(symbol);
        if (notional > room) notional = room;
        const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
        if (notional >= minNotional) {
          orders.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      }
    }

    t.prevGap = gap;
    return orders;
  },
});
