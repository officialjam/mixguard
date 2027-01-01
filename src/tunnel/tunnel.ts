// The one place that owns the Nym tunnel.
//
// Fail-closed: requests are only allowed while the tunnel reports `ready`.
// Nothing in MixGuard falls back to the open internet when the tunnel is down.

import { setupMixTunnel, getTunnelState, disconnectMixTunnel } from '@nymproject/mix-fetch';

export type TunnelStatus = 'down' | 'starting' | 'ready' | 'failed';

export class TunnelDownError extends Error {
  override name = 'TunnelDownError';
  constructor(status: string) {
    super(
      `The Nym tunnel is ${status}. MixGuard is fail-closed, so it will not send this request over the open internet.`,
    );
  }
}

let status: TunnelStatus = 'down';
let setupMs: number | null = null;
let lastLiveCheck = 0;

export interface StartOptions {
  preferredIpr?: string;
  onProgress?: (elapsedMs: number) => void;
}

/** Brings the tunnel up once per process. Returns the setup time in ms. */
export async function startTunnel(opts: StartOptions = {}): Promise<number> {
  if (status === 'ready' && setupMs !== null) return setupMs;
  if (status === 'starting') throw new Error('The Nym tunnel is already starting.');
  status = 'starting';
  const t0 = performance.now();
  const ticker = opts.onProgress
    ? setInterval(() => opts.onProgress?.(Math.round(performance.now() - t0)), 5_000)
    : undefined;
  try {
    await setupMixTunnel(opts.preferredIpr ? { preferredIpr: opts.preferredIpr } : undefined);
    const live = await getTunnelState();
    if (live.state !== 'ready') throw new Error(`Tunnel came up in state "${live.state}"`);
    setupMs = Math.round(performance.now() - t0);
    status = 'ready';
    lastLiveCheck = Date.now();
    return setupMs;
  } catch (err) {
    status = 'failed';
    throw err;
  } finally {
    if (ticker) clearInterval(ticker);
  }
}

/** Throws TunnelDownError unless the tunnel is ready. Re-checks the live state at most every 2 s. */
export async function assertTunnelReady(): Promise<void> {
  if (status !== 'ready') throw new TunnelDownError(status);
  const now = Date.now();
  if (now - lastLiveCheck < 2_000) return;
  lastLiveCheck = now;
  const live = await getTunnelState();
  if (live.state !== 'ready') {
    status = live.state === 'failed' ? 'failed' : 'down';
    throw new TunnelDownError(live.state);
  }
}

export function tunnelStatus(): TunnelStatus {
  return status;
}

export function tunnelSetupMs(): number | null {
  return setupMs;
}

export async function stopTunnel(): Promise<void> {
  if (status === 'down') return;
  status = 'down';
  try {
    // A tunnel that failed half-way can hang on disconnect; don't wait more than 3 s.
    await Promise.race([disconnectMixTunnel(), new Promise((r) => setTimeout(r, 3_000))]);
  } catch {
    // Already gone. Nothing to do.
  }
}

/** Test hook: lets unit tests drive the fail-closed path without a real tunnel. */
export function __setStatusForTests(next: TunnelStatus): void {
  status = next;
}
