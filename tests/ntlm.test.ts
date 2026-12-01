import { describe, it, expect } from 'vitest';
import {
  ntowfv2,
  ntlmv2Response,
  createType1,
  parseType2,
  createType3,
} from '../src/ews/ntlm.js';
import { buildType2 } from './helpers.js';

// MS-NLMP 4.2.4 (NTLMv2 authentication) test vectors.
const USER = 'User';
const DOMAIN = 'Domain';
const PASSWORD = 'Password';
const SERVER_CHALLENGE = Buffer.from('0123456789abcdef', 'hex');
const CLIENT_CHALLENGE = Buffer.from('aaaaaaaaaaaaaaaa', 'hex');
const TIME = Buffer.alloc(8);
const TARGET_INFO = Buffer.from(
  '02000c0044006f006d00610069006e0001000c005300650072007600650072000000000000',
  'hex',
).subarray(0, 36);

describe('NTLMv2 crypto (MS-NLMP 4.2.4)', () => {
  it('NTOWFv2', () => {
    expect(ntowfv2(PASSWORD, USER, DOMAIN).toString('hex')).toBe('0c868a403bfd7a93a3001ef22ef02e3f');
  });

  it('NTProofStr and LMv2', () => {
    const r = ntlmv2Response({
      password: PASSWORD,
      user: USER,
      domain: DOMAIN,
      serverChallenge: SERVER_CHALLENGE,
      clientChallenge: CLIENT_CHALLENGE,
      timestamp: TIME,
      targetInfo: TARGET_INFO,
    });
    expect(r.nt.subarray(0, 16).toString('hex')).toBe('68cd0ab851e51c96aabc927bebef6a1c');
    expect(r.lm.toString('hex')).toBe('86c35097ac9cec102554764a57cccc19aaaaaaaaaaaaaaaa');
  });
});

describe('NTLM messages', () => {
  it('Type 1 starts with the NTLMSSP signature and type 1', () => {
    const t1 = createType1();
    expect(t1.subarray(0, 8).toString('latin1')).toBe('NTLMSSP\0');
    expect(t1.readUInt32LE(8)).toBe(1);
  });

  it('parses a Type 2 challenge and its target info', () => {
    const t2 = buildType2(SERVER_CHALLENGE, TARGET_INFO);
    const parsed = parseType2(t2);
    expect(parsed.challenge.toString('hex')).toBe('0123456789abcdef');
    expect(parsed.targetInfo.equals(TARGET_INFO)).toBe(true);
  });

  it('rejects something that is not a Type 2', () => {
    expect(() => parseType2(createType1())).toThrow();
  });

  it('Type 3 carries the user in UTF-16 and the NT response', () => {
    const t2 = parseType2(buildType2(SERVER_CHALLENGE, TARGET_INFO));
    const t3 = createType3(t2, { user: 'reginald.costa@avere.pro', domain: '', password: 'pw' });
    expect(t3.subarray(0, 8).toString('latin1')).toBe('NTLMSSP\0');
    expect(t3.readUInt32LE(8)).toBe(3);
    const userLen = t3.readUInt16LE(36);
    const userOff = t3.readUInt32LE(40);
    expect(t3.subarray(userOff, userOff + userLen).toString('utf16le')).toBe('reginald.costa@avere.pro');
    const ntLen = t3.readUInt16LE(20);
    expect(ntLen).toBe(16 + 28 + TARGET_INFO.length + 4);
    // The password never appears in the message.
    expect(t3.includes(Buffer.from('pw', 'utf16le'))).toBe(false);
  });
});
