<img src="media/brand/mixguard-logo-512.png" width="88" alt="MixGuard logo">

# MixGuard

A wallet security checkup for BNB Chain that routes every request through the **Nym mixnet**, so the RPC node never learns who is checking which wallets.

Built for the **BNB Privacy Hackathon**, Nym track (Network Privacy for Wallets, Apps and Agents).

Website: **https://officialjam.github.io/mixguard/**

![What the BSC RPC sees with and without MixGuard](media/screenshots/cover.png)

## Why

Approval checkers and wallet dashboards send your wallet addresses to RPC nodes **from your own IP address**. The provider can log that IP next to every wallet you check, which ties your location to your holdings. MixGuard does the same security checkup without creating that leak.

## What it does

- **Checkup:** BNB and BEP-20 balances plus every token approval to known BNB Chain spenders (PancakeSwap routers, Permit2, position manager), read in **one Multicall3 call**.
- **Discovery:** with `--discover`, scans recent `Approval` events to catch approvals to **unknown** spenders, and checks whether each spender is a contract or a plain wallet (a common phishing sign).
- **Risk rating:** unlimited approvals, approvals covering your whole balance, unknown spenders, plain-wallet spenders.
- **Revoke:** signs `approve(spender, 0)` locally and broadcasts it through the mixnet.
- **Telegram alert:** sends the summary to your Telegram through the mixnet.
- **Routing Report:** `npm run report` proves where every request went.

## How the privacy works

| Layer | What it does |
|---|---|
| `privateFetch` | The only network path in the app. Goes through `@nymproject/mix-fetch`, refuses `http://`, and is **fail-closed**: if the tunnel is down, requests fail and nothing falls back to the open internet. |
| Leak guard | After setup, the global `fetch` and `node:http` / `node:https` request functions **throw** for any host that is not part of the Nym tunnel. |
| Bypass detector | Records every new TCP socket on Node's `net.client.socket` channel, so a connection that goes around the mixnet is named in the report. |
| Flow registry | Every request is recorded with its route, so Part 1 of the Routing Report is generated, not written by hand. |

What the mixnet does **not** hide: the RPC node still sees which addresses are queried (just not who asked), transactions are public on-chain, and Telegram sees the bot token and message. Passing multiple `--address` values in one checkup batches them into a single Multicall3 call, which tells the RPC those addresses were checked together; run one checkup per wallet if you want them kept unlinked.

## Testnet demo results

One run of `npm run demo` on BSC testnet, 30 Dec 2026. All 28 requests went through the Nym mixnet.

| Step | Transaction |
|---|---|
| Normal approval: unlimited WBNB to PancakeSwap v2 Router | [0xe719…2ca2](https://testnet.bscscan.com/tx/0xe71973f7a9f10685ddb81d44a08bdfda7c5d2f6ce7a664b348c326e577232ca2) |
| Simulated phishing approval: unlimited WBNB to a plain wallet | [0x59e9…a99b](https://testnet.bscscan.com/tx/0x59e92b2dfae9c3f08c7302b13e5981c65cbfbb9572e21f0a73e584a34201a99b) |
| MixGuard flags it CRITICAL and revokes it | [0xc8b8…3ccf](https://testnet.bscscan.com/tx/0xc8b8378ed2d5d50a590a645137609fe12a61b00ab23b0956832e526c7e573ccf) |

![The checkup flags the phishing approval as critical](media/screenshots/checkup.png)

![The revoke and the second checkup](media/screenshots/revoke.png)

The full [Routing Report](reports/ROUTING_REPORT.md) from the latest live run passes all four parts:

![Routing Report summary](media/screenshots/routing-report.png)

A 26-second launch clip is in [media/mixguard-launch.mp4](media/mixguard-launch.mp4).

## Setup

Needs **Node.js 24.2 or newer** (`node -v`).

```bash
npm install
cp .env.example .env        # fill in WATCH_ADDRESSES and, optionally, Telegram
npm test                    # offline tests
```

## Use

```bash
# Check a wallet on BSC mainnet (read only)
npm run mixguard -- checkup --address 0xYourWallet

# Also look for approvals to unknown spenders in recent blocks, and send the result to Telegram
npm run mixguard -- checkup --address 0xYourWallet --discover --notify

# Generate the Routing Report (reports/ROUTING_REPORT.md)
npm run report
```

### Testnet demo: catch and revoke a simulated phishing approval

```bash
npm run mixguard -- new-burner --save          # testnet burner wallet, written to .env
# fund it with a little test BNB on BSC testnet
npm run demo
```

`npm run demo` runs the whole story through one Nym tunnel: it creates a normal DEX approval and a simulated phishing approval (unlimited, to a plain wallet), finds both with the checkup, flags the phishing one CRITICAL, revokes it, and checks again. Every request and transaction goes through the mixnet.

Mainnet transactions are refused unless you set `ALLOW_MAINNET_WRITES=true` in `.env`.

### Telegram

1. Create a bot with @BotFather and put the token in `TELEGRAM_BOT_TOKEN`.
2. Send your bot any message, then run `npm run mixguard -- telegram-chats` and copy the ID into `TELEGRAM_CHAT_ID`.

## Project layout

```
src/tunnel/    Nym tunnel: setup, live state, fail-closed
src/net/       privateFetch, leak guard, bypass detector, flow registry
src/chain/     verified contract addresses, viem clients over the mixnet
src/checkup/   batched checkup, approval discovery, risk rules, output
src/revoke/    sign locally, broadcast through the mixnet, wait for receipt
src/notify/    Telegram
src/report/    Routing Report runner and renderer
test/          offline tests (node:test)
docs/          track rules and research notes
media/         logo, screenshots, launch clip
video/         Remotion source for the launch clip
web/           the project website (served by GitHub Pages from the gh-pages branch)
```

Contract addresses come from PancakeSwap's developer docs and token list, BNB Chain's docs and Chainlink's directory (see `src/chain/addresses.ts`). Every one is checksum-validated by the tests.

## Docs

- [PLAN.md](PLAN.md): idea, scope, schedule, risks
- [docs/track-requirements.md](docs/track-requirements.md): Nym track rules as a checklist
- [docs/nym-notes.md](docs/nym-notes.md): facts from the Nym and BNB docs this build relies on

## License

[MIT](LICENSE)
