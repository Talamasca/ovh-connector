import type { SoapTransport } from './transport.js';
import { xmlEscape, parseSoap, responseMessages, assertSuccess, asArray, textOf } from './soap.js';
import { resolveFolder } from './folders.js';
import { ToolInputError } from '../errors.js';
import { htmlToPlain, truncate } from '../text.js';

export const PREVIEW_MAX = 200;
export const BODY_MAX = 20_000;
export const LIMIT_DEFAULT = 25;
export const LIMIT_MAX = 50;

export type FlagState = 'none' | 'flagged' | 'complete';

export interface Address {
  name: string;
  email: string;
}

export interface SearchParams {
  folder?: string;
  text?: string;
  from?: string;
  since?: string;
  until?: string;
  unread?: boolean;
  category?: string;
  flagged?: boolean;
  offset?: number;
  limit?: number;
}

export interface MessageSummary {
  id: string;
  /** EWS item kind: Message, MeetingRequest, MeetingResponse, MeetingCancellation, PostItem… */
  kind: string;
  receivedAt: string;
  from: Address;
  subject: string;
  preview: string;
  categories: string[];
  isRead: boolean;
  flag: FlagState;
  hasAttachments: boolean;
}

export interface MessageDetail extends MessageSummary {
  to: Address[];
  cc: Address[];
  body: string;
  bodyTruncated: boolean;
  attachments: { name: string; contentType: string; size: number }[];
}

// MAPI properties used for search and for the sender's SMTP address.
const PR_SENDER_EMAIL_ADDRESS = '<t:ExtendedFieldURI PropertyTag="0x0C1F" PropertyType="String"/>';
const PR_SENDER_NAME = '<t:ExtendedFieldURI PropertyTag="0x0C1A" PropertyType="String"/>';
const PR_FLAG_STATUS = '<t:ExtendedFieldURI PropertyTag="0x1090" PropertyType="Integer"/>';
const PR_SENDER_SMTP_ADDRESS = '<t:ExtendedFieldURI PropertyTag="0x5D01" PropertyType="String"/>';

const field = (uri: string) => `<t:FieldURI FieldURI="${uri}"/>`;
const constant = (v: string) => `<t:Constant Value="${xmlEscape(v)}"/>`;

function contains(prop: string, value: string, mode: 'Substring' | 'FullString' = 'Substring'): string {
  return `<t:Contains ContainmentMode="${mode}" ContainmentComparison="IgnoreCase">${prop}${constant(value)}</t:Contains>`;
}

function compare(op: string, prop: string, value: string): string {
  return `<t:${op}>${prop}<t:FieldURIOrConstant>${constant(value)}</t:FieldURIOrConstant></t:${op}>`;
}

/** Local midnight of a YYYY-MM-DD date, plus `addDays`. */
function localMidnight(date: string, addDays = 0): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const [y, mo, d] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [NaN, NaN, NaN];
  const dt = new Date(y, mo - 1, d + addDays);
  if (!m || mo < 1 || mo > 12 || d < 1 || d > 31 || Number.isNaN(dt.getTime())) {
    throw new ToolInputError(`Invalid date "${date}": use YYYY-MM-DD.`);
  }
  return dt.toISOString();
}

export function buildRestriction(p: SearchParams): string | null {
  const parts: string[] = [];
  if (p.text?.trim()) {
    const v = p.text.trim();
    parts.push(`<t:Or>${contains(field('item:Subject'), v)}${contains(field('item:Body'), v)}</t:Or>`);
  }
  if (p.from?.trim()) {
    const v = p.from.trim();
    parts.push(
      `<t:Or>${contains(PR_SENDER_EMAIL_ADDRESS, v)}${contains(PR_SENDER_SMTP_ADDRESS, v)}${contains(PR_SENDER_NAME, v)}</t:Or>`,
    );
  }
  if (p.since) parts.push(compare('IsGreaterThanOrEqualTo', field('item:DateTimeReceived'), localMidnight(p.since)));
  if (p.until) parts.push(compare('IsLessThan', field('item:DateTimeReceived'), localMidnight(p.until, 1)));
  if (p.unread !== undefined) parts.push(compare('IsEqualTo', field('message:IsRead'), String(!p.unread)));
  if (p.category?.trim()) parts.push(contains(field('item:Categories'), p.category.trim(), 'FullString'));
  if (p.flagged !== undefined) {
    const isFlagged = compare('IsEqualTo', PR_FLAG_STATUS, '2');
    parts.push(p.flagged ? isFlagged : `<t:Not>${isFlagged}</t:Not>`);
  }
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0] : `<t:And>${parts.join('')}</t:And>`;
}

const SUMMARY_PROPS =
  field('item:Subject') +
  field('item:DateTimeReceived') +
  field('message:From') +
  field('item:Preview') +
  field('item:Categories') +
  field('message:IsRead') +
  field('item:Flag') +
  field('item:HasAttachments') +
  PR_SENDER_SMTP_ADDRESS;

function mapAddress(mb: any): Address {
  const name = textOf(mb?.Name) ?? '';
  const routing = textOf(mb?.RoutingType);
  const raw = textOf(mb?.EmailAddress) ?? '';
  // Internal senders come as Exchange legacy addresses ("/O=…"): not useful to show.
  const email = routing === 'EX' || raw.startsWith('/') ? '' : raw;
  return { name, email };
}

function mapFlag(item: any): FlagState {
  switch (textOf(item?.Flag?.FlagStatus)) {
    case 'Flagged':
      return 'flagged';
    case 'Complete':
      return 'complete';
    default:
      return 'none';
  }
}

function senderSmtp(item: any): string | undefined {
  for (const p of asArray<any>(item?.ExtendedProperty)) {
    if (String(p?.ExtendedFieldURI?.['@_PropertyTag'] ?? '').toLowerCase() === '0x5d01') return textOf(p.Value);
  }
  return undefined;
}

function mapSummary(item: any, kind: string): MessageSummary {
  const from = mapAddress(asArray<any>(item?.From?.Mailbox)[0]);
  if (!from.email) from.email = senderSmtp(item) ?? '';
  return {
    id: String(item?.ItemId?.['@_Id'] ?? ''),
    kind,
    receivedAt: textOf(item?.DateTimeReceived) ?? '',
    from,
    subject: textOf(item?.Subject) ?? '',
    preview: truncate((textOf(item?.Preview) ?? '').replace(/\s+/g, ' ').trim(), PREVIEW_MAX).text,
    categories: asArray<any>(item?.Categories?.String).map((c) => textOf(c) ?? '').filter(Boolean),
    isRead: textOf(item?.IsRead) === 'true',
    flag: mapFlag(item),
    hasAttachments: textOf(item?.HasAttachments) === 'true',
  };
}

export async function searchMessages(
  t: SoapTransport,
  p: SearchParams,
): Promise<{ items: MessageSummary[]; total: number; nextOffset: number | null }> {
  const limit = Math.min(Math.max(Math.trunc(p.limit ?? LIMIT_DEFAULT), 1), LIMIT_MAX);
  const offset = Math.max(Math.trunc(p.offset ?? 0), 0);
  const restriction = buildRestriction(p);
  const folderXml = p.folder?.trim()
    ? `<t:FolderId Id="${xmlEscape((await resolveFolder(t, p.folder)).id)}"/>`
    : '<t:DistinguishedFolderId Id="inbox"/>';

  const xml = await t(
    '<m:FindItem Traversal="Shallow">' +
      `<m:ItemShape><t:BaseShape>IdOnly</t:BaseShape><t:AdditionalProperties>${SUMMARY_PROPS}</t:AdditionalProperties></m:ItemShape>` +
      `<m:IndexedPageItemView MaxEntriesReturned="${limit}" Offset="${offset}" BasePoint="Beginning"/>` +
      (restriction ? `<m:Restriction>${restriction}</m:Restriction>` : '') +
      `<m:SortOrder><t:FieldOrder Order="Descending">${field('item:DateTimeReceived')}</t:FieldOrder></m:SortOrder>` +
      `<m:ParentFolderIds>${folderXml}</m:ParentFolderIds>` +
      '</m:FindItem>',
  );
  const msg = responseMessages(parseSoap(xml), 'FindItem')[0];
  assertSuccess(msg);
  const root = msg.RootFolder ?? {};
  // The parser groups items by kind; flatten them and restore newest-first order.
  const items = Object.entries(root.Items ?? {})
    .flatMap(([kind, list]) => asArray<any>(list as any).map((it) => mapSummary(it, kind)))
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  const last = String(root['@_IncludesLastItemInRange']) === 'true';
  return {
    items,
    total: Number(root['@_TotalItemsInView'] ?? items.length),
    nextOffset: last ? null : Number(root['@_IndexedPagingOffset'] ?? offset + limit),
  };
}

const DETAIL_PROPS =
  SUMMARY_PROPS +
  field('message:ToRecipients') +
  field('message:CcRecipients') +
  field('item:Attachments') +
  field('item:Body');

export async function getMessage(t: SoapTransport, id: string): Promise<MessageDetail> {
  const xml = await t(
    '<m:GetItem>' +
      `<m:ItemShape><t:BaseShape>IdOnly</t:BaseShape><t:BodyType>Text</t:BodyType><t:AdditionalProperties>${DETAIL_PROPS}</t:AdditionalProperties></m:ItemShape>` +
      `<m:ItemIds><t:ItemId Id="${xmlEscape(id)}"/></m:ItemIds>` +
      '</m:GetItem>',
  );
  const msg = responseMessages(parseSoap(xml), 'GetItem')[0];
  assertSuccess(msg);
  // Any item kind (Message, MeetingRequest…): take the first one.
  const [kind, list] = Object.entries(msg.Items ?? {})[0] ?? ['Message', undefined];
  const item = asArray<any>(list as any)[0];
  if (!item) throw new ToolInputError(`Message not found: ${id}`);

  const bodyNode = item.Body;
  let body = textOf(bodyNode) ?? '';
  if (bodyNode?.['@_BodyType'] === 'HTML') body = htmlToPlain(body);
  const { text, truncated } = truncate(body.trim(), BODY_MAX);

  const attachments = [
    ...asArray<any>(item.Attachments?.FileAttachment),
    ...asArray<any>(item.Attachments?.ItemAttachment),
  ].map((a) => ({
    name: textOf(a.Name) ?? '',
    contentType: textOf(a.ContentType) ?? '',
    size: Number(textOf(a.Size) ?? 0),
  }));

  return {
    ...mapSummary(item, kind),
    to: asArray<any>(item.ToRecipients?.Mailbox).map(mapAddress),
    cc: asArray<any>(item.CcRecipients?.Mailbox).map(mapAddress),
    body: text,
    bodyTruncated: truncated,
    attachments,
  };
}
