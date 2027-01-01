# Routing Report: MixGuard

Generated 2026-12-30T22:39:28.218Z by `npm run report`. Node 25.2.1, @nymproject/mix-fetch 3.1.2.
Tunnel ready after **8048 ms** (set up once per process).

Configuration: failure policy **fail-closed**, cover traffic **on**, Poisson sending **on**, exit **automatic discovery**.

## Summary

| Part | Result |
| --- | --- |
| 1. Outbound flows | PASS |
| 2. Source IP | PASS |
| 3. Bypass check (app flows) | PASS |
| 3b. Deliberate leak caught by guard and detector | PASS |
| 4. Latency (3+ flows, mixnet vs direct) | PASS |

## 1. Outbound flows

| Flow | Destination | Route | Reason for clearnet |
| --- | --- | --- | --- |
| BSC mainnet RPC: eth_chainId, eth_blockNumber, eth_call | `bsc-dataseed.bnbchain.org` | mixnet |  |
| BSC testnet RPC: eth_getBalance, eth_gasPrice | `bsc-testnet-dataseed.bnbchain.org` | mixnet |  |
| Echo service (source-IP check): GET / | `api.ipify.org` | mixnet |  |
| DNS for the hosts above | `resolved inside the tunnel` | mixnet |  |
| Nym topology and exit discovery (nym-api) | `validator.nymtech.net:443` | clearnet | The tunnel itself: the client needs the topology before it can send a packet into the mixnet. |
| Nym entry gateway (WebSocket) | `nym-gateway-01.swisscryptonodes.ch:9001` | clearnet | The tunnel itself: carries the mixnet packets. Sees our IP, not our destinations. |
| Leak test: direct fetch() (report only) | `bsc-dataseed.bnbchain.org` | clearnet | Deliberate, to prove the guard blocks it. No socket is opened. |
| Leak test: raw TCP socket (report only) | `example.com:443` | clearnet | Deliberate, to prove the detector catches it. No data is sent. |
| Source-IP baseline (report only) | `api.ipify.org` | clearnet | Direct side of the source-IP comparison. Runs after the app flows. |
| Latency baseline (report only) | `bsc-dataseed.bnbchain.org, bsc-testnet-dataseed.bnbchain.org` | clearnet | Direct side of the latency comparison. Runs after the app flows. |

Every app request goes through `privateFetch`, which refuses plain `http://` and refuses to run while the tunnel is down. This table is generated from the flow registry that `privateFetch` writes, not written by hand.

## 2. Source IP seen by an echo service

Echo service: https://api.ipify.org

| Path | IP |
| --- | --- |
| Mixnet | 185.100.84.192 |
| Direct | 203.0.113.7 |

Result: **PASS**, the IPs differ.
The direct IP is replaced with the documentation address 203.0.113.7. The mixnet IP is a Nym exit gateway's address.

## 3. Bypass check

Two layers:

- **Enforcement (in-process guard).** After setup, the global `fetch` and `node:http` / `node:https` request functions throw for any host that is not part of the Nym tunnel.
- **Detection (`net.client.socket` diagnostics channel).** Every new TCP client socket is recorded with the phase it opened in. After setup, a connection to a host the tunnel did not use is a bypass.

Connections the tunnel made during setup:

| Endpoint | Connections |
| --- | --- |
| `validator.nymtech.net:443` (setup) | 3 |
| `nym-gateway-01.swisscryptonodes.ch:9001` (setup) | 2 |

New TCP connections while the app flows ran:

_None. All app traffic rode the existing gateway connection._

Result: **PASS**, no direct connection to a non-tunnel host, and the guard blocked nothing.
UDP sockets opened during the app flows: 0.

### 3b. Deliberate leak test

To prove both layers work, the report then makes two direct requests on purpose:

| Test | Expected | Result |
| --- | --- | --- |
| Direct `fetch()` to `bsc-dataseed.bnbchain.org` | Guard throws before any socket opens | PASS: blocked (LeakError) |
| Raw TCP socket to `example.com:443` (not covered by the guard) | Detector records the connection | PASS: detected |

### Limits of these checks

- The detector sees new TCP connections only. A reused keep-alive socket would not show, so the direct baseline runs **after** the app flows and the leak test uses a host the app never contacts.
- No UDP visibility beyond counting `node:dgram` sockets; operating-system DNS lookups do not show.
- Tunnel hosts (the nym-api and the entry gateway) are allowed after setup, so an app request to those hosts would not count as a bypass.
- One thread only. MixGuard keeps all network code on the main thread.
- The guard does not cover raw `node:net` / `node:tls` sockets or WebSockets; the detector does.

## 4. Latency

| Flow | Mixnet median ms | Direct median ms | Runs (mixnet / direct) |
| --- | --- | --- | --- |
| BSC mainnet: latest block (eth_blockNumber) | 741 | 313 | 741, 614, 749 / 1371, 297, 313 |
| BSC mainnet: full checkup in one Multicall3 eth_call (8 tokens × 7 spenders) | 13643 | 495 | 13415, 13643, 19929 / 598, 495, 323 |
| BSC testnet: balance (eth_getBalance) | 762 | 375 | 8150, 762, 721 / 1632, 375, 374 |
| BSC testnet: gas price (eth_gasPrice) | 804 | 387 | 804, 587, 885 / 378, 387, 388 |

Mixnet times include Sphinx mixing delays, Poisson sending and cover traffic, which are the privacy mechanism, not overhead to remove.

## What the destinations still see

- The RPC node sees which addresses are queried and when, but not who asked.
- Transactions are public on-chain by design.
- Telegram sees the bot token and message text.
- This report queries the sample address `0x000000000000000000000000000000000000dEaD`, not a personal wallet.
