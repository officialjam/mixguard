# MixGuard: build plan

**BNB Privacy Hackathon, Nym track: Network Privacy for Wallets, Apps and Agents**
Working name: MixGuard (easy to change).
Plan written Dec 30, 2026. Deadline Jan 15, 2027. Our own target is to **submit on Jan 14** so we have a day of buffer.

---

## Progress (Dec 30)

- [x] Plan, track rules, research notes
- [x] Tunnel layer: fail-closed, live-state check, warm-up, config log
- [x] Leak guard (fetch / http / https throw) + `net.client.socket` bypass detector + flow registry
- [x] Checkup: one Multicall3 call, verified token/spender lists, risk rules
- [x] Approval discovery via `eth_getLogs` (catches unknown and plain-wallet spenders)
- [x] Approve / revoke: local signing, broadcast through the mixnet, mainnet refused by default
- [x] Telegram alerts and chat-ID helper
- [x] Routing Report generator: all 4 parts + deliberate leak test, IP redaction
- [x] Offline tests passing (31), typecheck clean
- [x] **Live runs on the Mac over the real mixnet (Dec 30):** spike PASS, mainnet checkup works, **Routing Report: all parts PASS** (`reports/ROUTING_REPORT.md`)
- [x] Self-healing tunnel start (fresh identity/gateway/exit, up to 3 tries, before anything is sent)
- [x] Approval discovery live: publicnode asks for an address, MixGuard retries with the tracked tokens and finds both approvals
- [x] Burner wallet funded (0.01 tBNB) and **`npm run demo` passed end to end on testnet (Dec 30)**: 3 transactions broadcast through the mixnet, phishing approval flagged CRITICAL, revoked, re-check clean. 28 requests, all through the mixnet.
  - approve (router): 0xe71973f7a9f10685ddb81d44a08bdfda7c5d2f6ce7a664b348c326e577232ca2
  - approve (simulated phishing): 0x59e92b2dfae9c3f08c7302b13e5981c65cbfbb9572e21f0a73e584a34201a99b
  - revoke: 0xc8b8378ed2d5d50a590a645137609fe12a61b00ab23b0956832e526c7e573ccf
- [ ] Public GitHub repo
- [ ] Telegram bot
- [ ] Landing page (`web/`), video, X post, submission

**Decisions taken (Dec 30):** MixGuard; revoke on testnet only (mainnet stays your call); solo; about 4 hours a day.

---

## 1. The idea in one line

A wallet security checkup for BNB Chain that never tells anyone who you are. It scans your wallets for risky token approvals, alerts you on Telegram, and lets you revoke an approval. Every request goes through the Nym mixnet, the app refuses to fall back to the open internet, and a built-in Routing Report proves it.

## 2. Why this problem

- Approval checkers and wallet dashboards send your wallet addresses to RPC nodes and APIs **from your own IP address**. The provider can log that IP next to every wallet you check, which ties your location and identity to all your holdings.
- That is exactly the information a drainer or a stalker wants. A security tool shouldn't create a new leak while it closes another.
- MixGuard does the same checkup, but the RPC node, Telegram and every other service see a Nym exit gateway's IP, not yours.

**What it does not hide (we say this openly, and Nym's docs ask us to):**
- The RPC node still sees which addresses we ask about and when. The mixnet hides who asked, not what was asked.
- On-chain activity, including a revoke transaction, is public by design.
- Telegram still sees the bot token and the message text.

## 3. Scope

### Must ship (MVP)

| # | Piece | Done when |
|---|---|---|
| 1 | **Private tunnel layer**: one module starts the Nym tunnel, warms it up and gives the app a `privateFetch`. **Fail-closed**: if the tunnel is down, requests fail and never fall back to the clearnet. It logs its resolved config at startup. | `npm run spike` passes, and a test proves no fallback when the tunnel is down |
| 2 | **Leak guard**: while the app runs, the global `fetch`, `http.request` and `https.request` are swapped for versions that throw, so a stray direct request crashes loudly. On top of that, the `net.client.socket` bypass detector from Nym's docs. | A deliberate-leak test is caught by both |
| 3 | **Checkup (read, BSC mainnet)**: BNB and BEP-20 balances for a token list, plus allowances to known spenders (PancakeSwap routers, Permit2 and others), batched through **Multicall3** so it takes 1–2 round trips. Flags unlimited and large approvals. | `mixguard checkup <address>` prints a risk table |
| 4 | **Revoke (write, BSC testnet)**: sign locally, broadcast `approve(spender, 0)` through the mixnet, wait for the receipt through the mixnet, print a BscScan link. | A testnet revoke tx hash we can show in the video |
| 5 | **Telegram alert**: send the checkup summary to your Telegram through the mixnet. | The message arrives and the report shows the flow as mixnet |
| 6 | **Routing Report generator**: `npm run report` writes `reports/ROUTING_REPORT.md` with all 4 required parts, hides your real IP, and includes the deliberate-leak run. | The report meets every item in `docs/track-requirements.md` |
| 7 | **App website**: a landing page with what it does, the latest Routing Report, the demo video and the repo link. | Live URL |

### Stretch (only if the MVP is done by Jan 10)
- **Browser dashboard with Content Security Policy enforcement.** The browser is the one runtime where Nym's docs describe real *enforcement*, not just detection. It would also double as the app website.
- **opBNB support**: the same checkup on opBNB (more "use of the BNB stack").
- **Split queries across 2 RPC providers** so no single provider sees your whole set of wallets.
- **`watch` mode**: rerun every N minutes and alert on new approvals.

### Out of scope (the track excludes these)
Grid trading, MEV-sensitive swaps, bulk uploads, B402 merchant traffic, on-chain address privacy. **No trading or swaps in this build.**

## 4. How we score (judging weights)

| Criterion | Weight | How MixGuard earns it |
|---|---|---|
| Network-flow coverage | 30% | Every app flow is mixnet: RPC reads, RPC writes, Telegram, and DNS (resolved inside the tunnel). The only clearnet flows are the two the tunnel itself needs. Fail-closed by design. |
| Routing report | 25% | Generated by one command, not written by hand. Covers all 4 parts, compares 3 echo services, measures latency as the median of 3 runs, and shows the guard catching a deliberate leak. |
| End-to-end on BNB Chain | 25% | A real read on mainnet plus a real write (revoke) on testnet, both through the mixnet, with tx hashes. |
| Use of the BNB stack | 20% | BSC mainnet and testnet, BEP-20, Multicall3, PancakeSwap spender list, BscScan links; opBNB as a stretch. |

**Our edge:** Nym's own docs include a sample report for a script that just reads BSC with viem over the mixnet. That's the baseline many entries will hit. We go further with a real product, a **write path**, a second service (Telegram), an **in-process guard** on top of detection, and a report that regenerates itself.

## 5. Architecture

```
 CLI:  checkup | revoke | watch | report
          │
 App:  checkup · revoke · notify (Telegram)
          │   every network call goes through ↓
 net/privateFetch ──── leak guard (direct fetch/http throws in app phase)
          │
 @nymproject/mix-fetch (pinned 3.1.2)
          │
 Nym mixnet, 3 mix layers → exit gateway (IPR) → BSC RPC / Telegram API

 Clearnet on purpose (the tunnel itself):
   • nym-api topology: validator.nymtech.net:443
   • entry gateway WebSocket (wss, usually port 9001)
```

**Planned layout**

```
bnb-privacy-hack/
├── PLAN.md                 ← this file
├── README.md
├── docs/
│   ├── track-requirements.md   Nym track rules as a checklist
│   └── nym-notes.md            facts from Nym and BNB docs we rely on
├── spikes/01-hello-mixnet.mjs  day-1 check: mixnet IP + BSC reads
├── src/
│   ├── tunnel/    setup, warm-up, fail-closed state, config log
│   ├── net/       privateFetch, leak guard, flow registry
│   ├── chain/     viem clients (bsc, bscTestnet), Multicall3, tokens + spenders
│   ├── checkup/   balances, allowances, risk rules
│   ├── revoke/    build, sign, broadcast, wait for receipt
│   ├── notify/    Telegram
│   ├── report/    the 4-part Routing Report generator
│   └── cli.ts
├── web/           landing page (and stretch: browser dashboard with CSP)
└── reports/       generated Routing Reports
```

**Stack:** Node.js 24.2+ (needed for the bypass check), TypeScript run with `tsx`, `viem` (its `http` transport takes `fetchFn: mixFetch`), `@nymproject/mix-fetch`. Pinned exact versions, because Nym says the mix-* API is still changing.

## 6. Outbound flows (draft of Report Part 1)

| Flow | Destination | Route | Why |
|---|---|---|---|
| Checkup reads (block number, balances, Multicall3 `eth_call`) | `bsc-dataseed.bnbchain.org:443` | mixnet | |
| Revoke: nonce, gas, `eth_sendRawTransaction`, receipt | `bsc-testnet-dataseed.bnbchain.org:443` | mixnet | |
| Telegram `sendMessage` | `api.telegram.org:443` | mixnet | |
| DNS for the hosts above | resolved inside the tunnel | mixnet | |
| Nym topology | `validator.nymtech.net:443` | clearnet | The tunnel needs it before it can send anything |
| Entry gateway | `wss://…:9001` (varies) | clearnet | Carries the mixnet packets; sees our IP, not our destinations |
| Echo service, direct side (report only) | `api.ipify.org` (+2 backups) | clearnet | Baseline for the source-IP check, run in a separate "baseline" phase |
| RPC latency baseline (report only) | same RPC hosts | clearnet | Direct timing for comparison, run **after** the app flows so a reused socket can't hide a leak |

## 7. Schedule

| Date | Work | Done when |
|---|---|---|
| **Dec 30–31** | Setup: Node 24, `npm i`, run the spike. Register on HackQuest (Nym track). Burner testnet wallet + tBNB. Telegram bot via @BotFather. | Spike prints PASS and two block numbers |
| **Jan 1–2** | `tunnel/` + `net/`: privateFetch, fail-closed, warm-up, config log, leak guard, flow registry | Leak test throws; tunnel-down test fails closed |
| **Jan 3–5** | `chain/` + `checkup/`: token and spender lists (verified addresses only), Multicall3 batching, risk rules, CLI output | `checkup` works on a real mainnet wallet |
| **Jan 6–7** | `revoke/` on testnet + `notify/` Telegram | Testnet revoke hash + Telegram message, both via mixnet |
| **Jan 8–9** | `report/`: all 4 parts, IP redaction, 3-run latency medians, deliberate-leak run | `npm run report` passes the checklist |
| **Jan 10** | **Feature freeze.** Decide on stretch goals only if everything above works. | |
| **Jan 10–11** | `web/` landing page + deploy; README with setup steps | Live URL |
| **Jan 12** | Final report runs, bug fixes, clean repo, no secrets in git history | |
| **Jan 13** | Record a ~3-minute video pitch. Write the X post / thread. | Video uploaded, post live |
| **Jan 14** | **Submit on HackQuest.** | Submitted |
| Jan 15 | Buffer only | |

## 8. Submission checklist (HackQuest + Nym track)

- [ ] Public GitHub repo with setup instructions
- [ ] App website URL
- [ ] X post introducing the product
- [ ] Video pitch
- [ ] Routing Report in the repo, covering all 4 parts (see `docs/track-requirements.md`)
- [ ] Working end-to-end on BNB Chain (mainnet read + testnet revoke)
- [ ] No real IP, private key or identifying wallet in anything public
- [ ] Submitted under the **Nym** track before the deadline

## 9. Risks and how we handle them

| Risk | Plan |
|---|---|
| Tunnel setup takes 4–30 s, and each Node process gets a new identity | Start it once, warm it up with a harmless request, show progress. Record the demo with a warm tunnel. |
| Each routed round trip is ~0.6–2.6 s (vs ~0.1 s direct) | Batch with Multicall3, avoid chains of dependent calls, small bounded concurrency |
| Public BSC endpoints are rate-limited and disable `eth_getLogs` | MVP doesn't need logs: allowances are read with `eth_call` against a known spender list |
| mix-fetch API changes between releases | Pin 3.1.2; read the changelog before any upgrade |
| A library opens its own connection around our fetch | The leak guard throws, and the bypass detector names the host |
| `mixFetch` abort doesn't cancel a request already in the tunnel | Never retry a `sendRawTransaction` on timeout without checking the nonce or receipt first |
| Faucet or tBNB problems | Get tBNB on day 1 |
| Leaking a private key | Burner key for testnet only, kept in `.env` (git-ignored). Never use a real wallet's key. |

## 10. Decisions for you

1. **Go with MixGuard?** The alternative is a private Telegram wallet-alert bot: simpler, but a less compelling story.
2. **Revoke demo: testnet only, or also one real mainnet revoke** on your own wallet? Mainnet costs a few cents of BNB and makes a stronger demo.
3. **Solo or team?**
4. **Hours per day** you can give this. The schedule assumes about 4.

## 11. Start here (today)

```bash
node -v                      # need v24.2.0 or newer (brew install node@24, or nvm install 24)
cd ~/Developer/bnb-privacy-hack
git init
npm install
npm run spike                # expect: PASS (IPs differ) + BSC mainnet and testnet block numbers
cp .env.example .env         # then fill it in; .env is git-ignored
```
