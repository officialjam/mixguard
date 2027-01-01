// The only way MixGuard talks to the network: a fetch() that goes through the
// Nym mixnet, refuses plain HTTP, and fails closed when the tunnel is down.

import { mixFetch } from '@nymproject/mix-fetch';
import { assertTunnelReady } from '../tunnel/tunnel.js';
import { labelFromRequest, recordFlow } from './flows.js';

export class InsecureUrlError extends Error {
  override name = 'InsecureUrlError';
}

const urlOf = (input: string | URL | Request): URL =>
  new URL(input instanceof Request ? input.url : input instanceof URL ? input.href : input);

export const privateFetch: typeof fetch = async (input, init) => {
  const url = urlOf(input);
  if (url.protocol !== 'https:') {
    // The exit gateway can read plain HTTP in full, so it is never allowed.
    throw new InsecureUrlError(`Refusing ${url.protocol}// request to ${url.host}: only https is allowed through the mixnet.`);
  }
  await assertTunnelReady();

  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  // mix-fetch defaults to a browser-style Accept header, which makes some APIs answer with HTML.
  if (!headers.has('accept')) headers.set('accept', 'application/json, text/plain;q=0.9, */*;q=0.8');

  const label = labelFromRequest(url, init?.body);
  const t0 = performance.now();
  try {
    const res = await mixFetch(input, { ...init, headers });
    recordFlow(url.host, label, 'mixnet', performance.now() - t0, res.ok);
    return res;
  } catch (err) {
    recordFlow(url.host, label, 'mixnet', performance.now() - t0, false);
    throw err;
  }
};
