import net from 'node:net';

export const DEFAULT_ENGINE_PORT = 8765;
export const ENGINE_HOST = '127.0.0.1';
export const ENGINE_PORT_SCAN = 25;

export function engineHttpBase(port = DEFAULT_ENGINE_PORT): string {
  return `http://${ENGINE_HOST}:${port}`;
}

export function engineWsUrl(port = DEFAULT_ENGINE_PORT): string {
  return `ws://${ENGINE_HOST}:${port}/ws/transcribe`;
}

/** Our sidecar identifies itself as `{ status: 'ok', service: 'vnote-local', ... }` on /health. */
export function isVnoteEngineHealth(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const b = body as { service?: unknown; status?: unknown };
  return b.service === 'vnote-local' && b.status === 'ok';
}

/** True only when the base URL answers /health with VNote's own engine payload (other apps may also use /health). */
export async function engineHealthOkAt(httpBase: string, timeoutMs = 1200): Promise<boolean> {
  try {
    const base = httpBase.replace(/\/+$/, '');
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as unknown;
    return isVnoteEngineHealth(body);
  } catch {
    return false;
  }
}

/** True only when the port answers with VNote's own engine health payload (other apps may also use /health). */
export async function engineHealthOk(port = DEFAULT_ENGINE_PORT, timeoutMs = 1200): Promise<boolean> {
  return engineHealthOkAt(engineHttpBase(port), timeoutMs);
}

/** Raw TCP reachability check, independent of any HTTP semantics. */
export function tcpPortOpen(port: number, host = ENGINE_HOST, timeoutMs = 500): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const socket = net.connect({ host, port });
    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs, () => finish(true));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

export type EnginePortState = 'ours' | 'foreign' | 'free';

/**
 * Classifies a port:
 * - `ours`: in use by a VNote local engine (reuse it).
 * - `foreign`: in use by another application (must pick another port).
 * - `free`: nothing is listening (safe to bind).
 */
export async function classifyEnginePort(port: number): Promise<EnginePortState> {
  const open = await tcpPortOpen(port);
  if (!open) return 'free';
  const ours = await engineHealthOk(port, 900);
  return ours ? 'ours' : 'foreign';
}

export interface EnginePortChoice {
  port: number;
  /** True when an existing VNote engine was already listening on this port. */
  reuse: boolean;
}

/**
 * Picks the first usable port starting at `preferred`:
 * reuse an existing VNote engine, else the first free port, skipping ports held by other apps.
 */
export async function findEnginePort(
  preferred = DEFAULT_ENGINE_PORT,
  scan = ENGINE_PORT_SCAN
): Promise<EnginePortChoice | null> {
  for (let port = preferred; port <= preferred + scan; port++) {
    const state = await classifyEnginePort(port);
    if (state === 'ours') return { port, reuse: true };
    if (state === 'free') return { port, reuse: false };
  }
  return null;
}
