import { describe, it, expect } from 'vitest';
import {
  listFolders,
  resolveFolder,
  protectedFolders,
  isUnder,
  createFolder,
} from '../src/ews/folders.js';
import { ToolInputError } from '../src/errors.js';
import { stub, stubSeq } from './helpers.js';

describe('folders', () => {
  it('builds paths and keeps only mail folders', async () => {
    const f = await listFolders(stub('findfolder-deep.xml'));
    expect(f.map((x) => x.path)).toContain('Boîte de réception/Clients/R&D');
    expect(f.some((x) => x.name === 'Calendrier')).toBe(false);
    expect(f.some((x) => x.name === 'Flux RSS')).toBe(false);
    expect(f.some((x) => x.name === 'Archives')).toBe(true); // no FolderClass = mail
    const inbox = f.find((x) => x.id === 'INBOX')!;
    expect(inbox).toMatchObject({ name: 'Boîte de réception', path: 'Boîte de réception', total: 120, unread: 7 });
  });

  it('asks for a deep traversal from msgfolderroot', async () => {
    const t = stubSeq(['findfolder-deep.xml']);
    await listFolders(t);
    expect(t.lastBody).toMatch(/Traversal="Deep"/);
    expect(t.lastBody).toMatch(/DistinguishedFolderId Id="msgfolderroot"/);
  });

  it('resolves by id then by path case-insensitively', async () => {
    const t = stub('findfolder-deep.xml');
    expect((await resolveFolder(t, 'CLIENTS')).name).toBe('Clients');
    expect((await resolveFolder(t, 'boîte de réception/clients')).id).toBe('CLIENTS');
    expect((await resolveFolder(t, ' Boîte de réception/Clients/ ')).id).toBe('CLIENTS');
  });

  it('throws ToolInputError for unknown folder', async () => {
    await expect(resolveFolder(stub('findfolder-deep.xml'), 'Nope')).rejects.toBeInstanceOf(ToolInputError);
  });

  it('detects deleted items and its subfolders', async () => {
    const folders = await listFolders(stub('findfolder-deep.xml'));
    const prot = await protectedFolders(stub('getfolder-deleteditems.xml'));
    expect(prot.map((p) => p.id)).toEqual(['DELETED', 'JUNK', 'OUTBOX']);
    const del = prot[0].id;
    const by = (p: string) => folders.find((f) => f.path === p)!;
    expect(isUnder(by('Éléments supprimés'), folders, del)).toBe(true);
    expect(isUnder(by('Éléments supprimés/Vieux'), folders, del)).toBe(true);
    expect(isUnder(by('Archives'), folders, del)).toBe(false);
  });

  it('escapes folder name on create and returns the new folder', async () => {
    const t = stubSeq(['findfolder-deep.xml', 'getfolder-deleteditems.xml', 'createfolder.xml']);
    const f = await createFolder(t, 'Boîte de réception', 'R&D <2026>');
    expect(t.lastBody).toContain('R&amp;D &lt;2026&gt;');
    expect(t.lastBody).toContain('FolderId Id="INBOX"');
    expect(f).toMatchObject({ id: 'NEW', parentId: 'INBOX', path: 'Boîte de réception/R&D <2026>', total: 0, unread: 0 });
  });

  it('rejects empty or slash-containing folder names', async () => {
    await expect(createFolder(stub('createfolder.xml'), 'Boîte de réception', '  ')).rejects.toBeInstanceOf(ToolInputError);
    await expect(createFolder(stub('createfolder.xml'), 'Boîte de réception', 'a/b')).rejects.toBeInstanceOf(ToolInputError);
  });

  it('refuses to create a folder inside deleted items', async () => {
    const t = stubSeq(['findfolder-deep.xml', 'getfolder-deleteditems.xml', 'createfolder.xml']);
    await expect(createFolder(t, 'Éléments supprimés', 'X')).rejects.toBeInstanceOf(ToolInputError);
    expect(t.bodies.some((b) => b.includes('CreateFolder'))).toBe(false);
  });
});
