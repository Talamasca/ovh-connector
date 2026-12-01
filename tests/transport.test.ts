import { describe, it, expect } from 'vitest';
import { createBasicTransport } from '../src/ews/transport.js';
import { EwsAuthError, EwsHttpError, EwsTimeoutError } from '../src/errors.js';
import type { Config } from '../src/config.js';
import { fixture } from './helpers.js';

const cfg: Config = { email: 'a@avere.pro', password: 'pw', ewsUrl: 'https://ex3.mail.ovh.net/EWS/Exchange.asmx' };

function fakeFetch(status: number, body: string, calls: { url: string; init: RequestInit }[] = []): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(body, { status, headers: { 'content-type': 'text/xml' } });
  }) as typeof fetch;
}

describe('createBasicTransport', () => {
  it('sends Basic auth to the configured URL only', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const t = createBasicTransport(cfg, { fetchImpl: fakeFetch(200, fixture('getfolder-inbox.xml'), calls) });
    const out = await t('<m:GetFolder/>');
    expect(out).toContain('GetFolderResponse');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(cfg.ewsUrl);
    const headers = new Headers(calls[0].init.headers);
    expect(headers.get('authorization')).toBe('Basic ' + Buffer.from('a@avere.pro:pw').toString('base64'));
    expect(String(calls[0].init.body)).toContain('<m:GetFolder/>');
    expect(String(calls[0].init.body)).toContain('soap:Envelope');
  });

  it('maps 401 to EwsAuthError without leaking credentials', async () => {
    const t = createBasicTransport(cfg, { fetchImpl: fakeFetch(401, '') });
    const err = await t('<x/>').catch((e) => e);
    expect(err).toBeInstanceOf(EwsAuthError);
    expect(err.message).toMatch(/refused the email\/password/);
    expect(err.message).not.toContain('pw');
    expect(err.message).not.toContain('Basic');
  });

  it('maps 500 without SOAP body to EwsHttpError(500)', async () => {
    const t = createBasicTransport(cfg, { fetchImpl: fakeFetch(500, 'oops') });
    const err = await t('<x/>').catch((e) => e);
    expect(err).toBeInstanceOf(EwsHttpError);
    expect(err.status).toBe(500);
  });

  it('returns body on 500 with SOAP Fault so responseMessages can raise it', async () => {
    const t = createBasicTransport(cfg, { fetchImpl: fakeFetch(500, fixture('fault.xml')) });
    await expect(t('<x/>')).resolves.toContain('Fault');
  });

  it('maps abort to EwsTimeoutError', async () => {
    const never = ((_u: unknown, init?: RequestInit) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      })) as typeof fetch;
    const t = createBasicTransport(cfg, { fetchImpl: never, timeoutMs: 10 });
    await expect(t('<x/>')).rejects.toBeInstanceOf(EwsTimeoutError);
  });

  it('maps network failure to EwsHttpError without credentials', async () => {
    const boom = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    const t = createBasicTransport(cfg, { fetchImpl: boom });
    const err = await t('<x/>').catch((e) => e);
    expect(err).toBeInstanceOf(EwsHttpError);
    expect(err.message).not.toContain('pw');
  });
});
