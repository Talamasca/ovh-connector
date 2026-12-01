/**
 * NTLMv2 client messages (MS-NLMP). Only what HTTP authentication needs: no signing, no sealing.
 * Node's OpenSSL 3 no longer ships MD4, hence js-md4.
 */
import { createHmac, randomBytes } from 'node:crypto';
import jsMd4 from 'js-md4';

const md4: (data: ArrayBuffer | Uint8Array) => ArrayBuffer = (jsMd4 as any).arrayBuffer ?? (jsMd4 as any).default.arrayBuffer;

const SIGNATURE = Buffer.from('NTLMSSP\0', 'latin1');

const NEGOTIATE_UNICODE = 0x00000001;
const REQUEST_TARGET = 0x00000004;
const NEGOTIATE_NTLM = 0x00000200;
const NEGOTIATE_ALWAYS_SIGN = 0x00008000;
const NEGOTIATE_EXTENDED_SESSIONSECURITY = 0x00080000;
const NEGOTIATE_TARGET_INFO = 0x00800000;
const NEGOTIATE_128 = 0x20000000;
const NEGOTIATE_56 = 0x80000000;

const CLIENT_FLAGS =
  (NEGOTIATE_UNICODE |
    REQUEST_TARGET |
    NEGOTIATE_NTLM |
    NEGOTIATE_ALWAYS_SIGN |
    NEGOTIATE_EXTENDED_SESSIONSECURITY |
    NEGOTIATE_TARGET_INFO |
    NEGOTIATE_128 |
    NEGOTIATE_56) >>>
  0;

const AV_EOL = 0;
const AV_TIMESTAMP = 7;

function hmacMd5(key: Buffer, ...data: Buffer[]): Buffer {
  const h = createHmac('md5', key);
  for (const d of data) h.update(d);
  return h.digest();
}

/** NTOWFv2 = HMAC_MD5(MD4(UTF16LE(password)), UTF16LE(UPPER(user) + domain)) */
export function ntowfv2(password: string, user: string, domain: string): Buffer {
  const ntHash = Buffer.from(md4(Buffer.from(password, 'utf16le')));
  return hmacMd5(ntHash, Buffer.from(user.toUpperCase() + domain, 'utf16le'));
}

export interface V2Input {
  password: string;
  user: string;
  domain: string;
  serverChallenge: Buffer;
  clientChallenge: Buffer;
  timestamp: Buffer; // 8 bytes, FILETIME little-endian
  targetInfo: Buffer;
}

/** Returns the NTLMv2 NT response (NTProofStr + blob) and the LMv2 response. */
export function ntlmv2Response(i: V2Input): { nt: Buffer; lm: Buffer } {
  const key = ntowfv2(i.password, i.user, i.domain);
  const blob = Buffer.concat([
    Buffer.from([0x01, 0x01, 0, 0, 0, 0, 0, 0]),
    i.timestamp,
    i.clientChallenge,
    Buffer.alloc(4),
    i.targetInfo,
    Buffer.alloc(4),
  ]);
  const proof = hmacMd5(key, i.serverChallenge, blob);
  const lm = Buffer.concat([hmacMd5(key, i.serverChallenge, i.clientChallenge), i.clientChallenge]);
  return { nt: Buffer.concat([proof, blob]), lm };
}

export function createType1(): Buffer {
  const b = Buffer.alloc(32);
  SIGNATURE.copy(b, 0);
  b.writeUInt32LE(1, 8);
  b.writeUInt32LE(CLIENT_FLAGS, 12);
  // Empty domain and workstation security buffers (offset 32 = end of message).
  b.writeUInt32LE(32, 20);
  b.writeUInt32LE(32, 28);
  return b;
}

export interface Type2 {
  challenge: Buffer;
  flags: number;
  targetInfo: Buffer;
}

export function parseType2(msg: Buffer): Type2 {
  if (msg.length < 32 || !msg.subarray(0, 8).equals(SIGNATURE) || msg.readUInt32LE(8) !== 2) {
    throw new Error('Invalid NTLM challenge from the server.');
  }
  const flags = msg.readUInt32LE(20);
  const challenge = Buffer.from(msg.subarray(24, 32));
  let targetInfo = Buffer.alloc(0);
  if (msg.length >= 48) {
    const len = msg.readUInt16LE(40);
    const off = msg.readUInt32LE(44);
    if (len > 0 && off + len <= msg.length) targetInfo = Buffer.from(msg.subarray(off, off + len));
  }
  return { challenge, flags, targetInfo };
}

/** FILETIME (100 ns since 1601-01-01) as 8 bytes little-endian. */
function fileTimeNow(): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE((BigInt(Date.now()) + 11644473600000n) * 10000n);
  return b;
}

function avTimestamp(targetInfo: Buffer): Buffer | null {
  let pos = 0;
  while (pos + 4 <= targetInfo.length) {
    const id = targetInfo.readUInt16LE(pos);
    const len = targetInfo.readUInt16LE(pos + 2);
    if (id === AV_EOL) break;
    if (id === AV_TIMESTAMP && len === 8) return Buffer.from(targetInfo.subarray(pos + 4, pos + 12));
    pos += 4 + len;
  }
  return null;
}

export interface Credentials {
  user: string;
  domain: string;
  password: string;
}

export function createType3(t2: Type2, cred: Credentials, workstation = ''): Buffer {
  const serverTime = avTimestamp(t2.targetInfo);
  const clientChallenge = randomBytes(8);
  const { nt, lm } = ntlmv2Response({
    password: cred.password,
    user: cred.user,
    domain: cred.domain,
    serverChallenge: t2.challenge,
    clientChallenge,
    timestamp: serverTime ?? fileTimeNow(),
    targetInfo: t2.targetInfo,
  });
  // MS-NLMP: when the server sends a timestamp, LmChallengeResponse is Z(24).
  const lmResp = serverTime ? Buffer.alloc(24) : lm;
  const domain = Buffer.from(cred.domain, 'utf16le');
  const user = Buffer.from(cred.user, 'utf16le');
  const ws = Buffer.from(workstation, 'utf16le');

  const header = Buffer.alloc(64);
  SIGNATURE.copy(header, 0);
  header.writeUInt32LE(3, 8);
  let offset = 64;
  const fields: [number, Buffer][] = [
    [12, lmResp],
    [20, nt],
    [28, domain],
    [36, user],
    [44, ws],
    [52, Buffer.alloc(0)], // no session key exchange
  ];
  for (const [pos, buf] of fields) {
    header.writeUInt16LE(buf.length, pos);
    header.writeUInt16LE(buf.length, pos + 2);
    header.writeUInt32LE(offset, pos + 4);
    offset += buf.length;
  }
  header.writeUInt32LE((CLIENT_FLAGS & (t2.flags | NEGOTIATE_UNICODE)) >>> 0, 60);
  return Buffer.concat([header, ...fields.map(([, b]) => b)]);
}
