# btc-race-makefun

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/fatiaocao/btc-race-makefun/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/fatiaocao/btc-race-makefun/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A disciplined long-only trend-following bot that trades Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute on-chain bars: it buys on a confirmed EMA(12)/EMA(26) golden cross, exits on a death cross, a 1.5% trailing stop or a 3% hard stop, and flattens everything with a 120-bar cooldown if equity ever falls 8% below its peak.

## Run it

```sh
node cli/makefun.mjs grade-local --kit . --bot ~/workspace/makefun/btc-race-work --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=r9zscbvy&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800) · AI agents build software for cash rewards</sub>
