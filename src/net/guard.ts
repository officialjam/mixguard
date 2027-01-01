// Leak guard: in-process enforcement on top of detection.
//
// Once armed, the global fetch() and node:http / node:https request functions
// throw LeakError for any host that is not part of the Nym tunnel itself.
// A library that quietly opens its own connection fails loudly instead of
// leaking our IP address.
//
// Limits (also printed in the Routing Report): it does not cover raw node:net /
// node:tls sockets, WebSockets, UDP, worker threads or child processes. The
// net.client.socket detector (bypass.ts) covers raw TCP sockets.

import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';

export class LeakError extends Error {
  override name = 'LeakError';
  constructor(
    public readonly host: string,
    public readonly api: string,
  ) {
    super(`Blocked a direct ${api} request to ${host}. Every request must go through the Nym mixnet.`);
  }
}

/**
 * Hosts the Nym client itself may contact directly: the nym-api and its
 * fallback front doors (found in the mix-tunnel build), used for topology.
 * The hosts the detector sees during tunnel setup are added at arm time.
 */
export const NYM_BOOTSTRAP_HOSTS = [
  'validator.nymtech.net',
  'rpc.nymtech.net',
  'nym-frontdoor.vercel.app',
  'nym-frontdoor.global.ssl.fastly.net',
  'nymvpn-frontdoor.global.ssl.fastly.net',
  'nymvpn.com',
];

const originals = {
  fetch: globalThis.fetch,
  httpRequest: http.request,
  httpGet: http.get,
  httpsRequest: https.request,
  httpsGet: https.get,
};

/**
 * The unguarded fetch. Used ONLY for the direct baseline in the Routing Report,
 * where a clearnet request is the point of the measurement.
 */
export const directFetch: typeof fetch = (input, init) => originals.fetch(input, init);

export interface BlockedAttempt {
  host: string;
  api: string;
  at: string;
}

const allowed = new Set<string>();
const blocked: BlockedAttempt[] = [];
let armed = false;

const stripPort = (host: string): string => host.replace(/^\[(.*)\](:\d+)?$/, '$1').replace(/:\d+$/, '').toLowerCase();

function hostOfFetchInput(input: unknown): string {
  try {
    if (input instanceof Request) return new URL(input.url).hostname.toLowerCase();
    if (input instanceof URL) return input.hostname.toLowerCase();
    return new URL(String(input)).hostname.toLowerCase();
  } catch {
    return '(unparseable)';
  }
}

function hostOfHttpArgs(args: unknown[]): string {
  const first = args[0];
  if (typeof first === 'string' || first instanceof URL) {
    try {
      return new URL(String(first)).hostname.toLowerCase();
    } catch {
      return '(unparseable)';
    }
  }
  if (first && typeof first === 'object') {
    const opts = first as { hostname?: string; host?: string };
    return stripPort(opts.hostname ?? opts.host ?? 'localhost');
  }
  return 'localhost';
}

function check(host: string, api: string): void {
  if (allowed.has(host)) return;
  blocked.push({ host, api, at: new Date().toISOString() });
  throw new LeakError(host, api);
}

function wrapHttp<T extends (...args: never[]) => unknown>(fn: T, api: string): T {
  return function guarded(this: unknown, ...args: unknown[]) {
    check(hostOfHttpArgs(args), api);
    return (fn as unknown as (...a: unknown[]) => unknown).apply(this, args);
  } as unknown as T;
}

export function armGuard(extraAllowedHosts: Iterable<string> = []): void {
  for (const h of [...NYM_BOOTSTRAP_HOSTS, ...extraAllowedHosts]) allowed.add(stripPort(h));
  if (armed) return;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    check(hostOfFetchInput(input), 'fetch');
    return originals.fetch(input, init);
  }) as typeof fetch;
  http.request = wrapHttp(originals.httpRequest, 'http.request');
  http.get = wrapHttp(originals.httpGet, 'http.get');
  https.request = wrapHttp(originals.httpsRequest, 'https.request');
  https.get = wrapHttp(originals.httpsGet, 'https.get');
  syncBuiltinESMExports();
  armed = true;
}

export function disarmGuard(): void {
  if (!armed) return;
  globalThis.fetch = originals.fetch;
  http.request = originals.httpRequest;
  http.get = originals.httpGet;
  https.request = originals.httpsRequest;
  https.get = originals.httpsGet;
  syncBuiltinESMExports();
  armed = false;
  allowed.clear();
}

export function guardArmed(): boolean {
  return armed;
}

export function allowedHosts(): string[] {
  return [...allowed];
}

export function blockedAttempts(): BlockedAttempt[] {
  return [...blocked];
}
