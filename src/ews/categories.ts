import { XMLParser } from 'fast-xml-parser';
import type { SoapTransport } from './transport.js';
import { xmlEscape, parseSoap, responseMessages, asArray, textOf } from './soap.js';
import { assertBatch, type BatchResult } from './mutations.js';
import { EwsResponseError, ToolInputError } from '../errors.js';

export interface Category {
  name: string;
  color: number;
}

const listParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  htmlEntities: true,
  isArray: (name) => name === 'category',
});

/** Reads the mailbox's category list (read-only). No list yet → []. */
export async function listCategories(t: SoapTransport): Promise<Category[]> {
  const xml = await t(
    '<m:GetUserConfiguration>' +
      '<m:UserConfigurationName Name="CategoryList"><t:DistinguishedFolderId Id="calendar"/></m:UserConfigurationName>' +
      '<m:UserConfigurationProperties>XmlData</m:UserConfigurationProperties>' +
      '</m:GetUserConfiguration>',
  );
  const msg = responseMessages(parseSoap(xml), 'GetUserConfiguration')[0];
  if (msg['@_ResponseClass'] === 'Error') {
    const code = textOf(msg.ResponseCode) ?? 'Error';
    if (code === 'ErrorItemNotFound') return [];
    throw new EwsResponseError(code, textOf(msg.MessageText) ?? 'Exchange error');
  }
  const b64 = textOf(msg.UserConfiguration?.XmlData);
  if (!b64) return [];
  const decoded = Buffer.from(b64, 'base64').toString('utf8').replace(/^﻿/, '');
  const parsed = listParser.parse(decoded);
  return asArray<any>(parsed?.categories?.category)
    .map((c) => ({ name: String(c['@_name'] ?? ''), color: Number(c['@_color'] ?? -1) }))
    .filter((c) => c.name);
}

const key = (s: string) => s.trim().toLocaleLowerCase('fr');

/** Maps requested names onto the master list (case-insensitive, master casing). */
export function normalizeCategories(requested: string[], master: Category[]): string[] {
  if (master.length === 0) {
    throw new ToolInputError(
      'No categories exist in this mailbox; create them in the webmail or your mail client first',
    );
  }
  const byKey = new Map(master.map((c) => [key(c.name), c.name]));
  const out: string[] = [];
  for (const r of requested) {
    const found = byKey.get(key(r));
    if (!found) {
      throw new ToolInputError(`Unknown category: ${r}. Available: ${master.map((c) => c.name).join(', ')}`);
    }
    if (!out.includes(found)) out.push(found);
  }
  return out;
}

export async function setCategories(
  t: SoapTransport,
  ids: string[],
  add: string[],
  remove: string[],
): Promise<BatchResult> {
  const list = assertBatch(ids);
  if (add.length === 0 && remove.length === 0) {
    throw new ToolInputError('Give at least one category to add or remove.');
  }
  // Adding requires an existing category; removing works on any name already on a message.
  const toAdd = add.length ? normalizeCategories(add, await listCategories(t)) : [];
  const toRemove = new Set(remove.map(key));

  const getXml = await t(
    '<m:GetItem><m:ItemShape><t:BaseShape>IdOnly</t:BaseShape><t:AdditionalProperties>' +
      '<t:FieldURI FieldURI="item:Categories"/></t:AdditionalProperties></m:ItemShape>' +
      `<m:ItemIds>${list.map((id) => `<t:ItemId Id="${xmlEscape(id)}"/>`).join('')}</m:ItemIds></m:GetItem>`,
  );
  const got = responseMessages(parseSoap(getXml), 'GetItem');

  const result: BatchResult = { ok: [], failed: [] };
  const changes: { id: string; xml: string }[] = [];
  list.forEach((id, i) => {
    const m = got[i];
    if (!m || m['@_ResponseClass'] === 'Error') {
      result.failed.push({ id, error: `${textOf(m?.ResponseCode) ?? 'Error'}: ${textOf(m?.MessageText) ?? 'not found'}` });
      return;
    }
    const item = asArray<any>((Object.values(m.Items ?? {}) as any[])[0])[0];
    const current = asArray<any>(item?.Categories?.String).map((c) => textOf(c) ?? '').filter(Boolean);
    const next = current.filter((c) => !toRemove.has(key(c)));
    for (const a of toAdd) if (!next.some((c) => key(c) === key(a))) next.push(a);

    const update = next.length
      ? '<t:SetItemField><t:FieldURI FieldURI="item:Categories"/><t:Message><t:Categories>' +
        next.map((c) => `<t:String>${xmlEscape(c)}</t:String>`).join('') +
        '</t:Categories></t:Message></t:SetItemField>'
      : '<t:DeleteItemField><t:FieldURI FieldURI="item:Categories"/></t:DeleteItemField>';
    changes.push({ id, xml: `<t:ItemChange><t:ItemId Id="${xmlEscape(id)}"/><t:Updates>${update}</t:Updates></t:ItemChange>` });
  });

  if (changes.length) {
    const updXml = await t(
      '<m:UpdateItem ConflictResolution="AlwaysOverwrite" MessageDisposition="SaveOnly"><m:ItemChanges>' +
        changes.map((c) => c.xml).join('') +
        '</m:ItemChanges></m:UpdateItem>',
    );
    const upd = responseMessages(parseSoap(updXml), 'UpdateItem');
    changes.forEach(({ id }, i) => {
      const m = upd[i];
      if (m && m['@_ResponseClass'] !== 'Error') result.ok.push(id);
      else result.failed.push({ id, error: `${textOf(m?.ResponseCode) ?? 'Error'}: ${textOf(m?.MessageText) ?? 'no answer'}` });
    });
  }
  // Keep the caller's order.
  result.ok.sort((a, b) => list.indexOf(a) - list.indexOf(b));
  result.failed.sort((a, b) => list.indexOf(a.id) - list.indexOf(b.id));
  return result;
}
