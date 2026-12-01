import type { Config } from '../config.js';
import { EwsAuthError, EwsHttpError, EwsTimeoutError } from '../errors.js';
import { envelope } from './soap.js';

/** Takes the inner SOAP body and returns the raw response XML. */
export type SoapTransport = (bodyXml: string) => Promise<string>;

export interface TransportOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createBasicTransport(cfg: Config, opts: TransportOptions = {}): SoapTransport {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const auth = 'Basic ' + Buffer.from(`${cfg.email}:${cfg.password}`, 'utf8').toString('base64');

  return async (bodyXml: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetchImpl(cfg.ewsUrl, {
        method: 'POST',
        headers: {
          'content-type': 'text/xml; charset=utf-8',
          accept: 'text/xml',
          authorization: auth,
        },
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

    if (res.status === 401 || res.status === 403) throw new EwsAuthError();
    const text = await res.text();
    if (res.ok) return text;
    // EWS reports SOAP faults with HTTP 500; let the parser raise them.
    if (/<(\w+:)?Fault[\s>]/.test(text)) return text;
    throw new EwsHttpError(res.status);
  };
}
