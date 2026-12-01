import { describe, it, expect } from 'vitest';
import { createNtlmTransport, type Connection, type HttpResponse } from '../src/ews/transport.js';
import { EwsAuthError, EwsHttpError } from '../src/errors.js';
import type { Config } from '../src/config.js';
import { fixture, buildType2 } from './helpers.js';

const cfg: Config = { email: 'a@avere.pro', password: 'pw', ewsUrl: 'https://ex3.mail.ovh.net/EWS/Exchange.asmx' };
const TYPE2 = buildType2(Buffer.from('0123456789abcdef', 'hex'), Buffer.from('00000000', 'hex'));

type Call = { headers: Record<string, string>; body: string };

function fakeConnection(responses: HttpResponse[]) {
  const calls: Call[] = [];
  const state = { opened: [] as string[], closed: 0 };
  const connect = (url: string): Connection => {
    state.opened.push(url);
    let i = 0;
    return {
      post: async (headers, body) => {
        calls.push({ headers, body });
        return responses[i++];
      },
      close: () => {
        state.closed++;
      },
    };
  };
  return { connect, calls, state };
}

const challenge: HttpResponse = {
  status: 401,
  headers: { 'www-authenticate': ['Negotiate', 'NTLM ' + TYPE2.toString('base64')] },
  body: '',
};

describe('createNtlmTransport', () => {
  it('does the NTLM handshake on one connection and returns the SOAP answer', async () => {
    const f = fakeConnection([challenge, { status: 200, headers: {}, body: fixture('getfolder-inbox.xml') }]);
    const t = createNtlmTransport(cfg, { connect: f.connect });
    const out = await t('<m:GetFolder/>');
    expect(out).toContain('GetFolderResponse');
    expect(f.state.opened).toEqual([cfg.ewsUrl]);
    expect(f.state.closed).toBe(1);
    expect(f.calls).toHaveLength(2);
    const t1 = Buffer.from(f.calls[0].headers.authorization.replace(/^NTLM /, ''), 'base64');
    expect(t1.readUInt32LE(8)).toBe(1);
    const t3 = Buffer.from(f.calls[1].headers.authorization.replace(/^NTLM /, ''), 'base64');
    expect(t3.readUInt32LE(8)).toBe(3);
    expect(f.calls[1].body).toContain('<m:GetFolder/>');
  });

  it('maps a 401 after the Type 3 to EwsAuthError without credentials', async () => {
    const f = fakeConnection([challenge, { status: 401, headers: { 'www-authenticate': 'NTLM' }, body: '' }]);
    const err = await createNtlmTransport(cfg, { connect: f.connect })('<x/>').catch((e) => e);
    expect(err).toBeInstanceOf(EwsAuthError);
    expect(err.message).not.toContain('pw');
    expect(f.state.closed).toBe(1);
  });

  it('fails clearly when the server offers no NTLM challenge', async () => {
    const f = fakeConnection([{ status: 401, headers: { 'www-authenticate': 'Negotiate' }, body: '' }]);
    const err = await createNtlmTransport(cfg, { connect: f.connect })('<x/>').catch((e) => e);
    expect(err).toBeInstanceOf(EwsAuthError);
  });

  it('maps 500 without SOAP fault to EwsHttpError', async () => {
    const f = fakeConnection([challenge, { status: 500, headers: {}, body: 'oops' }]);
    const err = await createNtlmTransport(cfg, { connect: f.connect })('<x/>').catch((e) => e);
    expect(err).toBeInstanceOf(EwsHttpError);
  });

  it('closes the connection when the connection itself fails', async () => {
    const f = fakeConnection([]);
    const connect = (url: string): Connection => {
      const c = f.connect(url);
      return { ...c, post: async () => Promise.reject(new EwsHttpError(0, 'ECONNRESET')) };
    };
    await expect(createNtlmTransport(cfg, { connect })('<x/>')).rejects.toBeInstanceOf(EwsHttpError);
    expect(f.state.closed).toBe(1);
  });
});

describe('review fixes: auth latch', () => {
  it('after an auth failure, later calls fail fast without logging in again', async () => {
    const f = fakeConnection([challenge, { status: 401, headers: {}, body: '' }]);
    const t = createNtlmTransport(cfg, { connect: f.connect });
    await expect(t('<x/>')).rejects.toBeInstanceOf(EwsAuthError);
    await expect(t('<x/>')).rejects.toBeInstanceOf(EwsAuthError);
    expect(f.state.opened).toHaveLength(1);
  });

  it('a malformed NTLM challenge is an EwsError, not an unexpected error', async () => {
    const bad: HttpResponse = { status: 401, headers: { 'www-authenticate': 'NTLM AAAA' }, body: '' };
    const f = fakeConnection([bad]);
    const err = await createNtlmTransport(cfg, { connect: f.connect })('<x/>').catch((e) => e);
    expect(err).toBeInstanceOf(EwsHttpError);
  });
});
