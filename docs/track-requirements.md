# Nym track: requirements checklist

Summarised from the BNB Privacy Hackathon page on HackQuest (read Dec 30, 2026).
Always re-check the live page before submitting: https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon

## Key facts

- **Track:** Nym — Network Privacy for Wallets, Apps and Agents
- **Prize:** $10,000 total (allocation between winners not announced yet)
- **Format:** online
- **Registration and submission close:** Jan 15, 2027 (the page shows 18:59; the timezone isn't stated, so treat the earliest reading as the deadline)
- **Winners announced:** Jan 22, 2027

## The challenge

Build a BNB Chain wallet, dApp or agent that sends its network traffic through the Nym mixnet, and show that the routing works.

Examples the organisers give: a BSC wallet or dApp routing its RPC traffic, a shielded-pool client that protects network metadata, or a BNB Chain agent that routes its RPC and API requests through the mixnet.

## Required Routing Report

- [x] List **every outbound flow** as mixnet or clearnet, with a reason for each clearnet exception
- [x] Compare the **source IP** an echo service sees with and without the mixnet
- [x] Show the **check that detects or prevents** an accidental bypass of the mixnet
- [x] Compare **latency for at least three real flows** with and without the mixnet

## Judging

| Criterion | Weight |
|---|---|
| Network-flow coverage | 30% |
| Routing report | 25% |
| End-to-end functionality on BNB Chain | 25% |
| Use of the BNB stack | 20% |

## Outside this track's scope

Grid trading, MEV-sensitive swaps, bulk uploads, B402 merchant-to-facilitator traffic, and on-chain address privacy.

## Every HackQuest submission needs

- [x] Project codebase (repo link)
- [x] App website
- [x] X post introducing the product
- [x] Video pitch

## Builder resources (from the track page)

- Nym mix-fetch: https://nym.com/docs/developers/mix-fetch
- Nym native smolmix (Rust): https://nym.com/docs/developers/smolmix
- Proving traffic went through the mixnet: https://nym.com/docs/developers/integrating#prove-the-traffic-went-through-the-mixnet
- Browser routing checks: https://nym.com/docs/developers/browser-routing
- BNB Smart Chain JSON-RPC: https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/
- BNB Chain network and tooling: https://docs.bnbchain.org/newl1/get-started/network-info/
