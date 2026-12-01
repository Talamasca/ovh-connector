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

/** Minimal server Type 2 message. */
export function buildType2(challenge: Buffer, targetInfo: Buffer): Buffer {
  const header = Buffer.alloc(48);
  header.write('NTLMSSP\0', 0, 'latin1');
  header.writeUInt32LE(2, 8);
  header.writeUInt16LE(0, 12); // target name len
  header.writeUInt16LE(0, 14);
  header.writeUInt32LE(48, 16);
  header.writeUInt32LE(0x00890215, 20); // flags incl. TARGET_INFO
  challenge.copy(header, 24);
  header.writeUInt16LE(targetInfo.length, 40);
  header.writeUInt16LE(targetInfo.length, 42);
  header.writeUInt32LE(48, 44);
  return Buffer.concat([header, targetInfo]);
}
