import type { SoapTransport } from './transport.js';
import { xmlEscape, parseSoap, responseMessages, asArray, textOf } from './soap.js';
import { resolveSafeTarget } from './folders.js';
import type { FlagState } from './messages.js';
import { ToolInputError } from '../errors.js';

export const MAX_BATCH = 100;

export interface BatchResult {
  ok: string[];
  failed: { id: string; error: string }[];
}

/** Trims, drops blanks, dedupes; 1 to MAX_BATCH ids. */
export function assertBatch(ids: string[]): string[] {
  const unique = [...new Set(ids.map((i) => i.trim()).filter(Boolean))];
  if (unique.length === 0) throw new ToolInputError('Give at least one message id.');
  if (unique.length > MAX_BATCH) {
    throw new ToolInputError(`At most ${MAX_BATCH} messages per operation (got ${unique.length}).`);
  }
  return unique;
}

const itemIds = (ids: string[]) => ids.map((id) => `<t:ItemId Id="${xmlEscape(id)}"/>`).join('');

/** Pairs each id with its response message (same order), collecting per-id results. */
function collect(ids: string[], msgs: any[], onSuccess?: (id: string, msg: any) => void): BatchResult {
  const result: BatchResult = { ok: [], failed: [] };
  ids.forEach((id, i) => {
    const m = msgs[i];
    if (!m) {
      result.failed.push({ id, error: 'No answer from Exchange for this message.' });
    } else if (m['@_ResponseClass'] === 'Error') {
      result.failed.push({ id, error: `${textOf(m.ResponseCode) ?? 'Error'}: ${textOf(m.MessageText) ?? ''}`.trim() });
    } else {
      result.ok.push(id);
      onSuccess?.(id, m);
    }
  });
  return result;
}

export async function moveMessages(
  t: SoapTransport,
  ids: string[],
  target: string,
): Promise<BatchResult & { newIds: Record<string, string> }> {
  const list = assertBatch(ids);
  const { target: folder } = await resolveSafeTarget(t, target);
  const xml = await t(
    '<m:MoveItem>' +
      `<m:ToFolderId><t:FolderId Id="${xmlEscape(folder.id)}"/></m:ToFolderId>` +
      `<m:ItemIds>${itemIds(list)}</m:ItemIds>` +
      '<m:ReturnNewItemIds>true</m:ReturnNewItemIds>' +
      '</m:MoveItem>',
  );
  const newIds: Record<string, string> = {};
  const res = collect(list, responseMessages(parseSoap(xml), 'MoveItem'), (id, m) => {
    const kinds = Object.values(m.Items ?? {}) as any[];
    const newId = asArray<any>(kinds[0])[0]?.ItemId?.['@_Id'];
    if (newId) newIds[id] = String(newId);
  });
  return { ...res, newIds };
}

/** One UpdateItem with the same SetItemField applied to every id. */
async function updateAll(t: SoapTransport, ids: string[], setField: string): Promise<BatchResult> {
  const list = assertBatch(ids);
  const changes = list
    .map((id) => `<t:ItemChange><t:ItemId Id="${xmlEscape(id)}"/><t:Updates>${setField}</t:Updates></t:ItemChange>`)
    .join('');
  const xml = await t(
    `<m:UpdateItem ConflictResolution="AlwaysOverwrite" MessageDisposition="SaveOnly"><m:ItemChanges>${changes}</m:ItemChanges></m:UpdateItem>`,
  );
  return collect(list, responseMessages(parseSoap(xml), 'UpdateItem'));
}

export function setReadState(t: SoapTransport, ids: string[], isRead: boolean): Promise<BatchResult> {
  return updateAll(
    t,
    ids,
    `<t:SetItemField><t:FieldURI FieldURI="message:IsRead"/><t:Message><t:IsRead>${isRead}</t:IsRead></t:Message></t:SetItemField>`,
  );
}

const FLAG_STATUS: Record<FlagState, string> = { none: 'NotFlagged', flagged: 'Flagged', complete: 'Complete' };

export function setFlag(t: SoapTransport, ids: string[], state: FlagState): Promise<BatchResult> {
  const status = FLAG_STATUS[state];
  if (!status) throw new ToolInputError('Flag state must be none, flagged or complete.');
  const completeDate = state === 'complete' ? `<t:CompleteDate>${new Date().toISOString()}</t:CompleteDate>` : '';
  return updateAll(
    t,
    ids,
    `<t:SetItemField><t:FieldURI FieldURI="item:Flag"/><t:Message><t:Flag><t:FlagStatus>${status}</t:FlagStatus>${completeDate}</t:Flag></t:Message></t:SetItemField>`,
  );
}
