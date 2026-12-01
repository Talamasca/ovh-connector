import { request as httpsRequest, Agent } from 'node:https';
import type { Config } from '../config.js';
import { EwsAuthError, EwsHttpError, EwsTimeoutError } from '../errors.js';
import { envelope } from './soap.js';
import { createType1, parseType2, createType3 } from './ntlm.js';

/** Takes the inner SOAP body and returns the raw response XML. */
export type SoapTransport = (bodyXml: string) => Promise<string>;

export interface TransportOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/** Shared mapping of the final HTTP answer: 401/403 → auth error, SOAP faults pass through. */
function mapFinalResponse(status: number, text: string): string {
  if (status === 401 || status === 403) throw new EwsAuthError();
  if (status >= 200 && status < 300) return text;
  // EWS reports SOAP faults with HTTP 500; let the parser raise them.
  if (/<(\w+:)?Fault[\s>]/.test(text)) return text;
  throw new EwsHttpError(status);
}

/** Basic auth over fetch. OVH ex3 does not accept it; kept for servers that do. */
export function createBasicTransport(cfg: Config, opts: TransportOptions = {}): SoapTransport {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const auth = 'Basic ' + Buffer.from(`${cfg.email}:${cfg.password}`, 'utf8').toString('base64');

  return async (bodyXml: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetchImpl(cfg.ewsUrl, {
        method: 'POST',
        headers: { 'content-type': 'text/xml; charset=utf-8', accept: 'text/xml', authorization: auth },
        body: envelope(bodyXml),
        signal: controller.signal,
        redirect: 'error',
      });
    } catch (e: any) {
      if (e?.name === 'AbortError' || controller.signal.aborted) throw new EwsTimeoutError(timeoutMs);
      // Only the error class/code goes into the message: never the request.
      throw new EwsHttpError(0, String(e?.cause?.code ?? e?.name ?? 'network error'));
    } finally {
      clearTimeout(timer);
    }
    return mapFinalResponse(res.status, await res.text());
  };
}

// ---------------------------------------------------------------------------
// NTLM: the handshake authenticates one TCP connection, so both legs must use it.

export interface HttpResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** One kept-alive HTTP/1.1 connection to the EWS endpoint. */
export interface Connection {
  post(headers: Record<string, string>, body: string): Promise<HttpResponse>;
  close(): void;
}

export type ConnectionFactory = (url: string, timeoutMs: number) => Connection;

export interface NtlmOptions {
  connect?: ConnectionFactory;
  timeoutMs?: number;
}

/** Real connection: an https Agent limited to one kept-alive socket. */
export const httpsConnection: ConnectionFactory = (url, timeoutMs) => {
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  return {
    post: (headers, body) =>
      new Promise<HttpResponse>((resolve, reject) => {
        const data = Buffer.from(body, 'utf8');
        const req = httpsRequest(
          url,
          {
            method: 'POST',
            agent,
            headers: {
              'content-type': 'text/xml; charset=utf-8',
              accept: 'text/xml',
              'content-length': String(data.length),
              connection: 'keep-alive',
              ...headers,
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () =>
              resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }),
            );
            res.on('error', (e: any) => reject(new EwsHttpError(0, String(e?.code ?? 'response error'))));
          },
        );
        req.setTimeout(timeoutMs, () => req.destroy(new EwsTimeoutError(timeoutMs)));
        req.on('error', (e: any) =>
          reject(e instanceof EwsTimeoutError ? e : new EwsHttpError(0, String(e?.code ?? 'network error'))),
        );
        req.end(data);
      }),
    close: () => agent.destroy(),
  };
};

function ntlmChallenge(res: HttpResponse): Buffer | null {
  const raw = res.headers['www-authenticate'];
  const values = (Array.isArray(raw) ? raw : raw ? [raw] : []).flatMap((v) => v.split(/,\s*/));
  for (const v of values) {
    const m = /^NTLM\s+([A-Za-z0-9+/=]+)$/.exec(v.trim());
    if (m) return Buffer.from(m[1], 'base64');
  }
  return null;
}

/** NTLMv2 over a dedicated connection per request (two round trips). */
export function createNtlmTransport(cfg: Config, opts: NtlmOptions = {}): SoapTransport {
  const connect = opts.connect ?? httpsConnection;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cred = { user: cfg.email, domain: '', password: cfg.password };
  // After one refused login, stop trying: repeated failures could lock the account.
  // Changing the settings restarts the extension, which clears this.
  let authFailed = false;

  return async (bodyXml: string) => {
    if (authFailed) throw new EwsAuthError();
    const conn = connect(cfg.ewsUrl, timeoutMs);
    try {
      const r1 = await conn.post({ authorization: 'NTLM ' + createType1().toString('base64') }, '');
      const t2raw = r1.status === 401 ? ntlmChallenge(r1) : null;
      if (!t2raw) {
        if (r1.status === 401 || r1.status === 403) throw new EwsAuthError();
        throw new EwsHttpError(r1.status);
      }
      let t2;
      try {
        t2 = parseType2(t2raw);
      } catch {
        throw new EwsHttpError(0, 'invalid NTLM challenge from the server');
      }
      const t3 = createType3(t2, cred);
      const r2 = await conn.post({ authorization: 'NTLM ' + t3.toString('base64') }, envelope(bodyXml));
      return mapFinalResponse(r2.status, r2.body);
    } catch (e) {
      if (e instanceof EwsAuthError) authFailed = true;
      throw e;
    } finally {
      conn.close();
    }
  };
}

/** The transport the extension uses: OVH ex3 only accepts NTLM/Negotiate. */
export const createTransport = createNtlmTransport;
