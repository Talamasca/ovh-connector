import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SoapTransport } from '../src/ews/transport.js';

const FIXTURES = fileURLToPath(new URL('./fixtures/', import.meta.url));

export function fixture(name: string): string {
  return readFileSync(FIXTURES + name, 'utf8');
}

/** Transport that always answers with the same fixture. */
export function stub(name: string): SoapTransport {
  const xml = fixture(name);
  return async () => xml;
}

export type RecordingTransport = SoapTransport & { bodies: string[]; lastBody: string };

/** Transport that answers with the fixtures in order (the last one repeats) and records request bodies. */
export function stubSeq(names: string[]): RecordingTransport {
  const bodies: string[] = [];
  let i = 0;
  const t = (async (body: string) => {
    bodies.push(body);
    const name = names[Math.min(i, names.length - 1)];
    i++;
    return name.startsWith('<') ? name : fixture(name);
  }) as RecordingTransport;
  t.bodies = bodies;
  Object.defineProperty(t, 'lastBody', { get: () => bodies[bodies.length - 1] ?? '' });
  return t;
}

/** Transport that answers with one fixture and records request bodies. */
export function recording(name: string): RecordingTransport {
  return stubSeq([name]);
}
