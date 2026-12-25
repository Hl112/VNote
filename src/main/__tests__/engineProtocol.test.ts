import http from 'node:http';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_ENGINE_PORT,
  classifyEnginePort,
  engineHealthOk,
  engineHealthOkAt,
  engineHttpBase,
  engineWsUrl,
  findEnginePort,
  isVnoteEngineHealth,
  tcpPortOpen
} from '../localEngine/engineProtocol';

interface Closable {
  close: () => Promise<void>;
}

const closables: Closable[] = [];

afterEach(async () => {
  while (closables.length > 0) await closables.pop()!.close();
});

async function startHttp(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<{ port: number; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  let closed = false;
  const item = {
    port,
    close: async () => {
      if (closed) return;
      closed = true;
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };
  closables.push(item);
  return item;
}

async function startTcp(): Promise<{ port: number; close: () => Promise<void> }> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  let closed = false;
  const item = {
    port,
    close: async () => {
      if (closed) return;
      closed = true;
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };
  closables.push(item);
  return item;
}

/** Returns a port that was just free (listen + close), for tests that need a bindable port. */
async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

const ourHealth = (req: http.IncomingMessage, res: http.ServerResponse) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'vnote-local', version: '0.1.0', backends: { 'faster-whisper': true } }));
    return;
  }
  res.writeHead(404).end();
};

// Shape returned by the unrelated daemon that occupied port 8765 on the user's machine (HTTP 200, /health OK, WS 403).
const foreignHealth = (req: http.IncomingMessage, res: http.ServerResponse) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ ok: true, pid: 1234, version: '0.9.2', connected: true }));
};

describe('engine health identity', () => {
  it('only accepts VNote-local health payloads', () => {
    expect(isVnoteEngineHealth({ status: 'ok', service: 'vnote-local', version: '0.1.0' })).toBe(true);
    expect(isVnoteEngineHealth({ ok: true, version: '0.9.2', connected: true })).toBe(false);
    expect(isVnoteEngineHealth({ status: 'ok', service: 'other-engine' })).toBe(false);
    expect(isVnoteEngineHealth({ status: 'error', service: 'vnote-local' })).toBe(false);
    expect(isVnoteEngineHealth(null)).toBe(false);
    expect(isVnoteEngineHealth('ok')).toBe(false);
  });

  it('builds default URLs and honors a custom port', () => {
    expect(DEFAULT_ENGINE_PORT).toBe(8765);
    expect(engineHttpBase()).toBe('http://127.0.0.1:8765');
    expect(engineWsUrl()).toBe('ws://127.0.0.1:8765/ws/transcribe');
    expect(engineHttpBase(8766)).toBe('http://127.0.0.1:8766');
    expect(engineWsUrl(8770)).toBe('ws://127.0.0.1:8770/ws/transcribe');
  });
});

describe('port classification & automatic port selection', () => {
  it('treats a closed port as free and a VNote engine as ours', async () => {
    const closed = await freePort();
    expect(await tcpPortOpen(closed)).toBe(false);
    expect(await classifyEnginePort(closed)).toBe('free');

    const ours = await startHttp(ourHealth);
    expect(await tcpPortOpen(ours.port)).toBe(true);
    expect(await engineHealthOk(ours.port)).toBe(true);
    expect(await engineHealthOkAt(`http://127.0.0.1:${ours.port}`)).toBe(true);
    expect(await classifyEnginePort(ours.port)).toBe('ours');
    expect(await findEnginePort(ours.port, 5)).toEqual({ port: ours.port, reuse: true });
  });

  it('treats another app answering 200 on /health as foreign (regression: port 8765 daemon)', async () => {
    const foreign = await startHttp(foreignHealth);
    expect(await classifyEnginePort(foreign.port)).toBe('foreign');
    expect(await engineHealthOk(foreign.port)).toBe(false);
    expect(await engineHealthOkAt(`http://127.0.0.1:${foreign.port}`)).toBe(false);
  });

  it('treats a non-HTTP TCP listener as foreign without crashing', async () => {
    const tcp = await startTcp();
    expect(await tcpPortOpen(tcp.port)).toBe(true);
    expect(await classifyEnginePort(tcp.port)).toBe('foreign');
  });

  it('skips a foreign port and returns the next free port', async () => {
    const foreign = await startHttp(foreignHealth);
    const choice = await findEnginePort(foreign.port, 5);
    expect(choice).not.toBeNull();
    expect(choice!.reuse).toBe(false);
    expect(choice!.port).toBeGreaterThan(foreign.port);
    expect(choice!.port).toBeLessThanOrEqual(foreign.port + 5);
  });

  it('returns null when every scanned port is held by foreign apps', async () => {
    const foreign = await startHttp(foreignHealth);
    // Scan a single port (scan=0 means only the preferred port is tested).
    expect(await findEnginePort(foreign.port, 0)).toBeNull();
  });

  it('returns a free port for immediate use when the preferred port is free', async () => {
    const closed = await freePort();
    expect(await findEnginePort(closed, 0)).toEqual({ port: closed, reuse: false });
  });
});
