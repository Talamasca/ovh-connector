import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { listCategories, normalizeCategories, setCategories, type Category } from '../src/ews/categories.js';
import { ToolInputError } from '../src/errors.js';
import { stub, stubSeq } from './helpers.js';

const master: Category[] = [
  { name: 'Client', color: 7 },
  { name: 'Facture', color: 1 },
  { name: 'À traiter', color: 4 },
];

describe('listCategories', () => {
  it('decodes the category list', async () => {
    expect(await listCategories(stub('getuserconfig-categories.xml'))).toEqual(master);
  });

  it('reads CategoryList on the calendar folder', async () => {
    const t = stubSeq(['getuserconfig-categories.xml']);
    await listCategories(t);
    expect(t.lastBody).toMatch(/UserConfigurationName Name="CategoryList"[\s\S]*DistinguishedFolderId Id="calendar"/);
  });

  it('no list → []', async () => {
    expect(await listCategories(stub('getuserconfig-notfound.xml'))).toEqual([]);
  });
});

describe('normalizeCategories', () => {
  it('normalizes case to master casing', () => {
    expect(normalizeCategories(['client', 'à traiter'], master)).toEqual(['Client', 'À traiter']);
  });

  it('unknown category lists available ones', () => {
    expect(() => normalizeCategories(['Urgent'], master)).toThrow(/Unknown category: Urgent\. Available: Client, Facture, À traiter/);
  });

  it('empty master gives the create-first message', () => {
    expect(() => normalizeCategories(['Client'], [])).toThrow(
      'No categories exist in this mailbox; create them in the webmail or your mail client first',
    );
  });
});

describe('setCategories', () => {
  const SEQ = ['getuserconfig-categories.xml', 'getitem-categories.xml', 'updateitem-two.xml'];

  it('add+remove computes per-item sets', async () => {
    const t = stubSeq(SEQ);
    const r = await setCategories(t, ['A', 'B', 'C'], ['client'], ['facture']);
    const update = t.lastBody;
    // A: Facture removed, Ancienne kept (not in master but untouched), Client added
    expect(update).toMatch(/ItemId Id="A"[\s\S]*<t:String>Ancienne<\/t:String><t:String>Client<\/t:String>[\s\S]*ItemId Id="B"/);
    // B: Client added
    expect(update).toMatch(/ItemId Id="B"[\s\S]*<t:String>Client<\/t:String>/);
    expect(r.ok).toEqual(['A', 'B']);
    expect(r.failed).toEqual([{ id: 'C', error: expect.stringMatching(/ItemNotFound/) }]);
  });

  it('removing the last category deletes the field', async () => {
    // Remove-only: no need to read the category list.
    const t = stubSeq(['getitem-categories.xml', 'updateitem-two.xml']);
    await setCategories(t, ['A', 'B'], [], ['Facture', 'ancienne']);
    expect(t.bodies.some((b) => b.includes('GetUserConfiguration'))).toBe(false);
    expect(t.lastBody).toMatch(/ItemId Id="A"[\s\S]*DeleteItemField[\s\S]*item:Categories/);
  });

  it('escapes category names', async () => {
    const amp = [{ name: 'R&D', color: 1 }];
    expect(normalizeCategories(['r&d'], amp)).toEqual(['R&D']);
  });

  it('refuses an unknown category before touching any item', async () => {
    const t = stubSeq(SEQ);
    await expect(setCategories(t, ['A'], ['Urgent'], [])).rejects.toBeInstanceOf(ToolInputError);
    expect(t.bodies.some((b) => b.includes('UpdateItem'))).toBe(false);
  });

  it('requires something to add or remove', async () => {
    await expect(setCategories(stubSeq(SEQ), ['A'], [], [])).rejects.toBeInstanceOf(ToolInputError);
  });

  it('never writes the user configuration', () => {
    expect(readFileSync('src/ews/categories.ts', 'utf8')).not.toMatch(/UpdateUserConfiguration|CreateUserConfiguration/);
  });
});

describe('review fixes: categories', () => {
  it('decodes numeric references in category names', async () => {
    const xml = '<?xml version="1.0"?><categories><category name="Caf&#233;" color="1"/></categories>';
    const resp = readFileSync('tests/fixtures/getuserconfig-categories.xml', 'utf8').replace(
      /<t:XmlData>[^<]*<\/t:XmlData>/,
      `<t:XmlData>${Buffer.from(xml).toString('base64')}</t:XmlData>`,
    );
    expect(await listCategories(stubSeq([resp]))).toEqual([{ name: 'Café', color: 1 }]);
  });
});
