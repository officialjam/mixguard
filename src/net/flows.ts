// Flow registry: every request MixGuard makes is recorded here with its route,
// so Part 1 of the Routing Report is generated from what actually happened,
// not written by hand.

export type Route = 'mixnet' | 'clearnet';

export interface FlowRecord {
  host: string;
  label: string;
  route: Route;
  phase: string;
  count: number;
  errors: number;
  durationsMs: number[];
}

const flows = new Map<string, FlowRecord>();
let phase = 'app';

export function setFlowPhase(next: string): void {
  phase = next;
}

export function currentFlowPhase(): string {
  return phase;
}

export function recordFlow(host: string, label: string, route: Route, durationMs: number, ok: boolean): void {
  const key = `${phase}|${route}|${host}|${label}`;
  const existing = flows.get(key);
  const record = existing ?? { host, label, route, phase, count: 0, errors: 0, durationsMs: [] };
  record.count += 1;
  if (!ok) record.errors += 1;
  record.durationsMs.push(Math.round(durationMs));
  flows.set(key, record);
}

export function listFlows(): FlowRecord[] {
  return [...flows.values()];
}

export function resetFlows(): void {
  flows.clear();
}

/**
 * A short, safe label for a request. JSON-RPC calls are labelled by method,
 * Telegram calls by API method. Secrets in the URL (the bot token) never reach
 * the label.
 */
export function labelFromRequest(url: URL, body: unknown): string {
  if (url.hostname === 'api.telegram.org') {
    const method = url.pathname.split('/').filter(Boolean).pop() ?? 'request';
    return `telegram ${method}`;
  }
  const text = typeof body === 'string' ? body.trimStart() : '';
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(text);
      const calls = Array.isArray(parsed) ? parsed : [parsed];
      const methods = calls
        .map((c) => (c && typeof c === 'object' && 'method' in c ? String((c as { method: unknown }).method) : null))
        .filter((m): m is string => m !== null);
      if (methods.length > 0) {
        const unique = [...new Set(methods)];
        return Array.isArray(parsed) ? `batch[${methods.length}] ${unique.join(',')}` : unique[0]!;
      }
    } catch {
      // Not JSON-RPC. Fall through.
    }
  }
  return `GET ${url.pathname === '/' ? '/' : url.pathname.slice(0, 40)}`;
}
