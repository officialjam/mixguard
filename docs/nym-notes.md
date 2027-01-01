# Notes: Nym and BNB facts this build relies on

Collected Dec 30, 2026. Links point to the source of each point.

## mix-fetch (what we route with)

- `@nymproject/mix-fetch` is a `fetch()` replacement that sends HTTP(S) through the Nym mixnet. It runs in browsers and in **Node.js 22+**. Latest version on npm: **3.1.2** (it depends on `@nymproject/mix-tunnel` 0.3.7). Exports we use: `setupMixTunnel`, `mixFetch`, `mixGetUrl` (for ethers), `getTunnelState`, `disconnectMixTunnel`.
  https://nym.com/docs/developers/mix-fetch
- Path: our app → entry gateway (WebSocket) → 3 mix layers → **IPR exit gateway** → destination. The destination sees the exit's IP, not ours. TLS runs end to end, so the exit sees only the destination IP and port plus ciphertext. **Always use https.**
- Differences from normal `fetch`: no cookies, no HTTP cache, and **an abort rejects the promise but does not cancel the request inside the tunnel**. Never blindly retry a transaction broadcast after a timeout.
  https://nym.com/docs/developers/mix-fetch/guides
- mix-fetch always sends `Accept-Encoding: identity` (no compression), so responses are bigger. Set `Accept: application/json` for JSON-RPC.
- **viem:** `http(url, { fetchFn: mixFetch, timeout: 60_000 })`. Raise the timeout above viem's 10 s default.
- **ethers v6:** `request.getUrlFunc = mixGetUrl`, or `FetchRequest.registerGetUrl(mixGetUrl)` to route every ethers request in the process.
- Options: `preferredIpr` pins an exit. `disableCoverTraffic` / `disablePoissonTraffic` lower latency but weaken privacy against a network observer. **We leave both on** and say so in the report.

## Node.js specifics

- In Node, each process start gets a **new client identity**, so setup isn't faster on a second run. After `disconnectMixTunnel()` timers stay pending, so scripts must call `process.exit()`.
  https://nym.com/docs/developers/mix-tunnel/get-started
- The bypass check uses the `net.client.socket` diagnostics channel. It needs **Node 22.17+ or 24.2+**; older versions miss `node:https` sockets and can wrongly print PASS. Subscribe **before** `setupMixTunnel()`.
  https://nym.com/docs/developers/routing-report#node-bypass-check
- Limits of that check: it only sees **new TCP** connections (a reused keep-alive socket can hide a leak), no UDP, only one thread, and it detects but doesn't stop. That's why we add our own in-process guard that throws.

## Routing Report (what the judges want)

https://nym.com/docs/developers/routing-report

- Four parts: outbound flows, source IP, bypass check, latency.
- Two clearnet flows every report has: the nym-api (`validator.nymtech.net`) and the entry gateway WebSocket (usually port 9001).
- Source-IP check: ask one echo service through the mixnet and directly. Keep backups (`api.ipify.org`, `icanhazip.com`, `checkip.amazonaws.com`). **Replace our real IP with a documentation address such as `203.0.113.7` before sharing.**
- Run the direct baseline requests in their own "baseline" phase, **after** the app flows, so the bypass check doesn't count them and a reused socket can't hide a leak.
- Typical numbers from Nym's tests against BSC mainnet (Dec 2026): tunnel setup 4–30 s; first request to a host several seconds; later JSON-RPC calls ~0.6–2.6 s vs ~0.1 s direct.
- Nym's own sample report reads BSC with viem and ethers. **A plain RPC-routing script is the baseline, not a winning entry.**

## Integration advice we're following

https://nym.com/docs/developers/integrating

- Decide endpoint by endpoint; route anything that sees a user identifier (our wallet addresses) first.
- Count round trips per user action; restructure anything with more than one dependent routed call. Hence Multicall3.
- Warm up the tunnel with a harmless request before the user waits on it.
- Bound concurrency, but don't serialise everything.
- **Choose fail-open or fail-closed on purpose.** We choose fail-closed. Log the resolved config at startup even when privacy is off.
- DNS goes through the tunnel; the default resolver is a big public one (configurable with `dohEndpoints`).
- List what the destination still sees: timing, request content, and any identifier in the request.

## Exit policy

- Every exit applies the same deny-list: https://nymtech.net/.wellknown/network-requester/exit-policy.txt
- As read Dec 30, 2026: port **443 allowed**; **8545/8546 allowed** (via the 8081–9080 range); 9001 allowed; everything else not listed is rejected. Re-check before relying on a non-443 port.
  https://nym.com/docs/developers/exit-security

## BNB Chain endpoints

- Mainnet (chain ID 56): `https://bsc-dataseed.bnbchain.org`
- Testnet (chain ID 97): `https://bsc-testnet-dataseed.bnbchain.org` (port 443). Backup: `https://bsc-testnet-rpc.publicnode.com`
- Public BSC endpoints are rate-limited (around 8–10K requests per 5 minutes) and **disable `eth_getLogs`**.
  https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/
- Testnet faucet: https://testnet.bnbchain.org/faucet-smart
- Explorers: https://bscscan.com and https://testnet.bscscan.com
