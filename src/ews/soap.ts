import { XMLParser } from 'fast-xml-parser';
import { EwsResponseError } from '../errors.js';

export const NS_MESSAGES = 'http://schemas.microsoft.com/exchange/services/2006/messages';
export const NS_TYPES = 'http://schemas.microsoft.com/exchange/services/2006/types';

export function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Wraps an inner body (using m: and t: prefixes) in a SOAP envelope. */
export function envelope(bodyXml: string): string {
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"' +
    ` xmlns:m="${NS_MESSAGES}" xmlns:t="${NS_TYPES}">` +
    '<soap:Header><t:RequestServerVersion Version="Exchange2013_SP1"/></soap:Header>' +
    `<soap:Body>${bodyXml}</soap:Body></soap:Envelope>`
  );
}

/** Elements that can repeat and must always be arrays. */
const ARRAY_TAGS = new Set([
  'Folder',
  'SearchFolder',
  'Message',
  'Item',
  'MeetingRequest',
  'MeetingResponse',
  'MeetingCancellation',
  'CalendarItem',
  'Contact',
  'Task',
  'PostItem',
  'String',
  'Mailbox',
  'FileAttachment',
  'ItemAttachment',
  'ExtendedProperty',
]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  htmlEntities: true, // Exchange writes CR and some characters as &#xD; / &#233;
  trimValues: true,
  isArray: (name) => ARRAY_TAGS.has(name) || /ResponseMessage$/.test(name),
});

export function parseSoap(xml: string): any {
  return parser.parse(xml);
}

/**
 * Returns the `<op>ResponseMessage` elements as an array.
 * Throws EwsResponseError on a SOAP Fault or a body that is not an EWS response.
 */
export function responseMessages(parsed: any, op: string): any[] {
  const body = parsed?.Envelope?.Body;
  if (!body) {
    throw new EwsResponseError('ErrorInvalidResponse', 'The server did not answer with a SOAP envelope.');
  }
  if (body.Fault) {
    const f = body.Fault;
    const code = f.detail?.ResponseCode ?? textOf(f.faultcode) ?? 'SoapFault';
    const message = f.detail?.Message ?? textOf(f.faultstring) ?? 'SOAP fault';
    throw new EwsResponseError(String(code).replace(/^.*:/, ''), String(message));
  }
  const msgs = body[`${op}Response`]?.ResponseMessages?.[`${op}ResponseMessage`];
  if (!msgs) {
    throw new EwsResponseError('ErrorInvalidResponse', `No ${op} response in the answer.`);
  }
  return Array.isArray(msgs) ? msgs : [msgs];
}

/** Throws EwsResponseError if the response message is not a success (warnings are accepted). */
export function assertSuccess(msg: any): void {
  if (msg?.['@_ResponseClass'] === 'Error') {
    throw new EwsResponseError(String(msg.ResponseCode ?? 'Error'), String(msg.MessageText ?? 'Exchange error'));
  }
}

/** Text content of a parsed node that may be a string or `{ '#text': ... }`. */
export function textOf(node: any): string | undefined {
  if (node === undefined || node === null) return undefined;
  if (typeof node === 'string') return node;
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (typeof node === 'object' && '#text' in node) return String(node['#text']);
  return undefined;
}

export function asArray<T>(x: T | T[] | undefined | null): T[] {
  if (x === undefined || x === null || x === '') return [];
  return Array.isArray(x) ? x : [x];
}
