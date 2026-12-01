import { describe, it, expect } from 'vitest';
import {
  buildRestriction,
  searchMessages,
  getMessage,
  PREVIEW_MAX,
  BODY_MAX,
  LIMIT_MAX,
} from '../src/ews/messages.js';
import { ToolInputError } from '../src/errors.js';
import { fixture, stub, stubSeq } from './helpers.js';

describe('buildRestriction', () => {
  it('no filters → null restriction', () => {
    expect(buildRestriction({})).toBeNull();
  });

  it('escapes and combines', () => {
    const r = buildRestriction({ text: 'R&D', unread: true })!;
    expect(r).toContain('R&amp;D');
    expect(r).toMatch(/<t:And>[\s\S]*message:IsRead[\s\S]*<\/t:And>/);
    expect(r).toMatch(/item:Subject[\s\S]*item:Body/);
  });

  it('single filter has no And wrapper', () => {
    const r = buildRestriction({ unread: false })!;
    expect(r).not.toContain('<t:And>');
    expect(r).toContain('message:IsRead'); // unread: false → only read mail
    expect(r).toContain('<t:Constant Value="true"/>');
  });

  it('from searches sender email and name', () => {
    const r = buildRestriction({ from: 'martin' })!;
    expect(r).toContain('PropertyTag="0x0C1F"');
    expect(r).toContain('PropertyTag="0x0C1A"');
  });

  it('dates are local midnights and until is inclusive', () => {
    const r = buildRestriction({ since: '2026-11-01', until: '2026-11-30' })!;
    expect(r).toContain(`Value="${new Date(2026, 10, 1).toISOString()}"`);
    expect(r).toContain(`Value="${new Date(2026, 11, 1).toISOString()}"`);
    expect(r).toMatch(/IsGreaterThanOrEqualTo[\s\S]*IsLessThan/);
  });

  it('rejects malformed dates', () => {
    expect(() => buildRestriction({ since: '01/11/2026' })).toThrow(ToolInputError);
    expect(() => buildRestriction({ until: '2026-13-01' })).toThrow(ToolInputError);
  });

  it('category and flag filters', () => {
    const r = buildRestriction({ category: 'À traiter', flagged: true })!;
    expect(r).toMatch(/item:Categories[\s\S]*À traiter/);
    expect(r).toMatch(/PropertyTag="0x1090"[\s\S]*Value="2"/);
    expect(buildRestriction({ flagged: false })).toMatch(/<t:Not>[\s\S]*0x1090/);
  });
});

describe('searchMessages', () => {
  it('maps summaries', async () => {
    const r = await searchMessages(stub('finditem-page.xml'), {});
    expect(r.items).toHaveLength(4); // 3 messages + 1 meeting request
    expect(r.total).toBe(10);
    expect(r.nextOffset).toBe(4);
    const by = (id: string) => r.items.find((i) => i.id === id)!;
    const [m1, m2, m3] = [by('M1'), by('M2'), by('M3')];
    expect(m1).toMatchObject({
      id: 'M1',
      subject: 'Facture R&D novembre',
      receivedAt: '2026-11-30T09:00:00Z',
      from: { name: 'Compta', email: 'compta@fournisseur.fr' },
      categories: ['Facture'],
      isRead: false,
      flag: 'flagged',
      hasAttachments: true,
    });
    expect(m2.from).toEqual({ name: 'Paul Martin', email: 'paul.martin@avere.pro' }); // EX sender → SMTP
    expect(m3.categories).toEqual(['Client', 'À traiter']);
    expect(m3.flag).toBe('complete');
    expect(m1.preview.length).toBeLessThanOrEqual(PREVIEW_MAX);
  });

  it('nextOffset null on last page', async () => {
    expect((await searchMessages(stub('finditem-last.xml'), {})).nextOffset).toBeNull();
  });

  it('limit is clamped to 50, defaults to 25 and inbox is the default folder', async () => {
    const t = stubSeq(['finditem-last.xml']);
    await searchMessages(t, { limit: 500, offset: 20 });
    expect(t.lastBody).toContain(`MaxEntriesReturned="${LIMIT_MAX}"`);
    expect(t.lastBody).toContain('Offset="20"');
    expect(t.lastBody).toContain('DistinguishedFolderId Id="inbox"');
    await searchMessages(t, {});
    expect(t.lastBody).toContain('MaxEntriesReturned="25"');
  });

  it('searches the resolved folder, newest first', async () => {
    const t = stubSeq(['findfolder-deep.xml', 'finditem-last.xml']);
    await searchMessages(t, { folder: 'Boîte de réception/Clients', text: 'R&D' });
    expect(t.lastBody).toContain('FolderId Id="CLIENTS"');
    expect(t.lastBody).toContain('R&amp;D');
    expect(t.lastBody).toMatch(/FieldOrder Order="Descending"/);
  });
});

describe('getMessage', () => {
  it('asks for a text body and returns it', async () => {
    const t = stubSeq(['getitem-text.xml']);
    const m = await getMessage(t, 'M1');
    expect(t.lastBody).toContain('<t:BodyType>Text</t:BodyType>');
    expect(m.body).toBe('Bonjour,\nVoici la facture.');
    expect(m.bodyTruncated).toBe(false);
  });

  it('HTML body becomes text', async () => {
    const m = await getMessage(stub('getitem-html.xml'), 'M1');
    expect(m.body).toMatch(/Bonjour REGINALD|Bonjour Reginald/);
    expect(m.body).not.toContain('<p>');
  });

  it('empty body gives empty string, not a crash', async () => {
    const m = await getMessage(stub('getitem-empty.xml'), 'M1');
    expect(m.body).toBe('');
  });

  it('2 MB body is truncated to 20 000 chars with bodyTruncated true', async () => {
    const huge = fixture('getitem-text.xml').replace('Bonjour,\nVoici la facture.', 'a'.repeat(2_000_000));
    const m = await getMessage(stubSeq([huge]), 'M1');
    expect(m.body.length).toBe(BODY_MAX);
    expect(m.bodyTruncated).toBe(true);
  });

  it('attachments listed without content, recipients mapped', async () => {
    const m = await getMessage(stub('getitem-html.xml'), 'M1');
    expect(m.attachments).toEqual([
      { name: 'facture.pdf', contentType: 'application/pdf', size: 52341 },
      { name: 'Mail joint', contentType: 'message/rfc822', size: 2048 },
    ]);
    expect(m.to).toEqual([
      { name: 'Reginald Costa', email: '' }, // EX legacy address hidden
      { name: 'Autre', email: 'autre@exemple.com' },
    ]);
    expect(m.cc).toEqual([]);
  });
});

describe('review fixes: messages', () => {
  it('search includes meeting requests with their kind, newest first', async () => {
    const r = await searchMessages(stub('finditem-page.xml'), {});
    expect(r.items.map((i) => i.id)).toEqual(['M1', 'MR1', 'M2', 'M3']);
    expect(r.items.find((i) => i.id === 'MR1')).toMatchObject({ kind: 'MeetingRequest', subject: 'Invitation' });
    expect(r.items.find((i) => i.id === 'M1')!.kind).toBe('Message');
  });

  it('from also searches the sender SMTP address (internal senders)', () => {
    expect(buildRestriction({ from: 'paul@avere.pro' })).toContain('PropertyTag="0x5D01"');
  });

  it('get_message body has no numeric references left', async () => {
    const m = await getMessage(stub('getitem-numeric-refs.xml'), 'M1');
    expect(m.body).toBe('Ligne 1\r\nR&D été 😀');
  });
});
