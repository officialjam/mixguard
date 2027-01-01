// Bypass detector, following Nym's Routing Report guide:
// https://nym.com/docs/developers/routing-report#node-bypass-check
//
// Node.js publishes every new TCP client socket on the `net.client.socket`
// diagnostics channel. The native fetch, WebSocket, node:http and node:https all
// open sockets through node:net, so one subscriber sees all of them. mixFetch
// opens no socket per request: its traffic rides the tunnel's gateway connection.
//
// Each connection is tagged with the phase it opened in. After setup, a new
// connection to a host that the tunnel did not use during setup is a bypass.

import dc from 'node:diagnostics_channel';
import type { Socket } from 'node:net';

export interface ConnectionRecord {
  phase: string;
  host: string;
  port: number;
}

/** net.client.socket publishes every socket only from Node 22.17 / 24.2. Earlier versions can print a false PASS. */
export function nodeSupportsBypassCheck(version = process.versions.node): boolean {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  if (major === 22) return minor >= 17;
  if (major === 24) return minor >= 2;
  return major >= 25;
}

export class BypassDetector {
  private phase = 'setup';
  private readonly connections: ConnectionRecord[] = [];
  private udpCount: Record<string, number> = {};
  private running = false;

  private readonly onSocket = (message: unknown): void => {
    const socket = (message as { socket?: Socket }).socket;
    if (!socket) return;
    const openedIn = this.phase;
    let host: string | undefined;
    let recorded = false;
    // `lookup` gives the host name. It does not fire when the URL holds an IP address.
    socket.once('lookup', (_err: Error | null, _address: string, _family: number | string, name: string) => {
      host = name;
    });
    // One attempt per address family can fire for one socket. Record the first.
    socket.on('connectionAttempt', (ip: string, port: number) => {
      if (recorded) return;
      recorded = true;
      this.connections.push({ phase: openedIn, host: (host ?? ip).toLowerCase(), port });
    });
  };

  private readonly onUdp = (): void => {
    this.udpCount[this.phase] = (this.udpCount[this.phase] ?? 0) + 1;
  };

  /** Subscribe BEFORE setupMixTunnel(), or tunnel connections are missed. */
  start(): void {
    if (this.running) return;
    dc.subscribe('net.client.socket', this.onSocket);
    dc.subscribe('udp.socket', this.onUdp);
    this.running = true;
  }

  stop(): void {
    if (!this.running) return;
    dc.unsubscribe('net.client.socket', this.onSocket);
    dc.unsubscribe('udp.socket', this.onUdp);
    this.running = false;
  }

  setPhase(next: string): void {
    this.phase = next;
  }

  records(): ConnectionRecord[] {
    return [...this.connections];
  }

  udpSockets(phase: string): number {
    return this.udpCount[phase] ?? 0;
  }

  /** Hosts the tunnel itself connected to while it was being set up. */
  tunnelHosts(): Set<string> {
    return new Set(this.connections.filter((c) => c.phase === 'setup').map((c) => c.host));
  }

  /** Hosts contacted in `phase` that are neither tunnel hosts nor in `alsoAllowed`. */
  bypassHosts(phase: string, alsoAllowed: Iterable<string> = []): string[] {
    const ok = new Set([...this.tunnelHosts(), ...[...alsoAllowed].map((h) => h.toLowerCase())]);
    return [...new Set(this.connections.filter((c) => c.phase === phase && !ok.has(c.host)).map((c) => c.host))];
  }

  /** host:port → connection count, for one phase. */
  summary(phase: string): Array<{ endpoint: string; count: number }> {
    const counts = new Map<string, number>();
    for (const c of this.connections.filter((x) => x.phase === phase)) {
      const key = `${c.host}:${c.port}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].map(([endpoint, count]) => ({ endpoint, count }));
  }
}
