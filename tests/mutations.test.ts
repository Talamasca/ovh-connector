import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { assertBatch, moveMessages, setReadState, setFlag, MAX_BATCH } from '../src/ews/mutations.js';
import { ToolInputError } from '../src/errors.js';
import { stubSeq } from './helpers.js';

const MOVE_SEQ = ['findfolder-deep.xml', 'getfolder-deleteditems.xml', 'moveitem-mixed.xml'];

describe('assertBatch', () => {
  it('rejects 0 and 101 ids', () => {
    expect(() => assertBatch([])).toThrow(ToolInputError);
    expect(() => assertBatch(Array.from({ length: MAX_BATCH + 1 }, (_, i) => `id${i}`))).toThrow(ToolInputError);
  });

  it('accepts 100 ids', () => {
    expect(assertBatch(Array.from({ length: 100 }, (_, i) => `id${i}`))).toHaveLength(100);
  });

  it('dedupes ids and drops blanks', () => {
    expect(assertBatch(['A', 'A', ' ', 'B'])).toEqual(['A', 'B']);
  });
});

describe('moveMessages', () => {
  it('refuses deleted items without calling MoveItem', async () => {
    const t = stubSeq(MOVE_SEQ);
    await expect(moveMessages(t, ['A'], 'Éléments supprimés')).rejects.toThrow(/Deleted Items is not allowed/);
    expect(t.bodies.some((b) => b.includes('MoveItem'))).toBe(false);
  });

  it('refuses a subfolder of deleted items, by path or by id', async () => {
    await expect(moveMessages(stubSeq(MOVE_SEQ), ['A'], 'Éléments supprimés/Vieux')).rejects.toBeInstanceOf(ToolInputError);
    await expect(moveMessages(stubSeq(MOVE_SEQ), ['A'], 'OLD')).rejects.toBeInstanceOf(ToolInputError);
  });

  it('partial batch reports per-id ok/failed and new ids', async () => {
    const t = stubSeq(MOVE_SEQ);
    const r = await moveMessages(t, ['A', 'B'], 'Archives');
    expect(r.ok).toEqual(['A']);
    expect(r.failed).toEqual([{ id: 'B', error: expect.stringMatching(/ItemNotFound/) }]);
    expect(r.newIds).toEqual({ A: 'A-NEW' });
    expect(t.lastBody).toContain('<m:ToFolderId><t:FolderId Id="ARCH"/></m:ToFolderId>');
    expect(t.lastBody.match(/<t:ItemId /g)).toHaveLength(2);
  });
});

describe('setReadState / setFlag', () => {
  it('setReadState sends IsRead for each id', async () => {
    const t = stubSeq(['updateitem-ok.xml']);
    const r = await setReadState(t, ['A', 'B'], false);
    expect(r).toEqual({ ok: ['A', 'B'], failed: [] });
    expect(t.lastBody).toContain('ConflictResolution="AlwaysOverwrite"');
    expect(t.lastBody).toContain('MessageDisposition="SaveOnly"');
    expect(t.lastBody.match(/<t:IsRead>false<\/t:IsRead>/g)).toHaveLength(2);
  });

  it('setFlag sends Flagged/Complete/NotFlagged', async () => {
    for (const [state, status] of [
      ['flagged', 'Flagged'],
      ['complete', 'Complete'],
      ['none', 'NotFlagged'],
    ] as const) {
      const t = stubSeq(['updateitem-ok.xml']);
      await setFlag(t, ['A', 'B'], state);
      expect(t.lastBody).toContain(`<t:FlagStatus>${status}</t:FlagStatus>`);
      expect(t.lastBody).toContain('FieldURI="item:Flag"');
    }
  });

  it('reports ids without a response message as failed', async () => {
    const t = stubSeq(['updateitem-ok.xml']); // two responses
    const r = await setReadState(t, ['A', 'B', 'C'], true);
    expect(r.ok).toEqual(['A', 'B']);
    expect(r.failed).toEqual([{ id: 'C', error: expect.any(String) }]);
  });
});

describe('safety', () => {
  it('no operation sends, creates or deletes items', () => {
    expect(readFileSync('src/ews/mutations.ts', 'utf8')).not.toMatch(/DeleteItem|SendItem|CreateItem/);
  });
});

describe('review fixes: mutations', () => {
  it('MoveItem asks for the new ids', async () => {
    const t = stubSeq(MOVE_SEQ);
    await moveMessages(t, ['A', 'B'], 'Archives');
    expect(t.lastBody).toMatch(/<\/m:ItemIds><m:ReturnNewItemIds>true<\/m:ReturnNewItemIds><\/m:MoveItem>/);
  });

  it('refuses Junk and Outbox as targets', async () => {
    await expect(moveMessages(stubSeq(MOVE_SEQ), ['A'], 'Courrier indésirable')).rejects.toThrow(/not allowed/);
    await expect(moveMessages(stubSeq(MOVE_SEQ), ['A'], "Boîte d'envoi")).rejects.toThrow(/not allowed/);
  });

  it('fails closed when Deleted Items cannot be matched in the folder list', async () => {
    const t = stubSeq(['findfolder-deep.xml', 'getfolder-protected-mismatch.xml', 'moveitem-mixed.xml']);
    await expect(moveMessages(t, ['A'], 'Archives')).rejects.toBeInstanceOf(ToolInputError);
    expect(t.bodies.some((b) => b.includes('MoveItem'))).toBe(false);
  });
});
