import type { SoapTransport } from './transport.js';
import { xmlEscape, parseSoap, responseMessages, assertSuccess, asArray, textOf } from './soap.js';
import { ToolInputError } from '../errors.js';

export interface FolderInfo {
  id: string;
  parentId: string;
  name: string;
  path: string;
  total: number;
  unread: number;
}

const FOLDER_PROPS =
  '<t:AdditionalProperties>' +
  '<t:FieldURI FieldURI="folder:ParentFolderId"/>' +
  '<t:FieldURI FieldURI="folder:FolderClass"/>' +
  '<t:FieldURI FieldURI="folder:DisplayName"/>' +
  '<t:FieldURI FieldURI="folder:TotalCount"/>' +
  '<t:FieldURI FieldURI="folder:UnreadCount"/>' +
  '</t:AdditionalProperties>';

/** Mail folders only: IPF.Note exactly, or no class at all (some migrated folders). */
function isMailFolder(folderClass: string | undefined): boolean {
  return !folderClass || folderClass === 'IPF.Note';
}

export async function listFolders(t: SoapTransport): Promise<FolderInfo[]> {
  const xml = await t(
    '<m:FindFolder Traversal="Deep">' +
      `<m:FolderShape><t:BaseShape>IdOnly</t:BaseShape>${FOLDER_PROPS}</m:FolderShape>` +
      '<m:ParentFolderIds><t:DistinguishedFolderId Id="msgfolderroot"/></m:ParentFolderIds>' +
      '</m:FindFolder>',
  );
  const msg = responseMessages(parseSoap(xml), 'FindFolder')[0];
  assertSuccess(msg);
  const raw = asArray<any>(msg.RootFolder?.Folders?.Folder);

  const all = raw.map((f) => ({
    id: String(f.FolderId?.['@_Id'] ?? ''),
    parentId: String(f.ParentFolderId?.['@_Id'] ?? ''),
    name: textOf(f.DisplayName) ?? '',
    folderClass: textOf(f.FolderClass),
    total: Number(textOf(f.TotalCount) ?? 0),
    unread: Number(textOf(f.UnreadCount) ?? 0),
  }));
  const byId = new Map(all.map((f) => [f.id, f]));

  // A folder is kept only if it and all its ancestors are mail folders.
  const pathOf = (id: string, seen = new Set<string>()): string | null => {
    const f = byId.get(id);
    if (!f) return '';
    if (seen.has(id) || !isMailFolder(f.folderClass)) return null;
    seen.add(id);
    const parent = pathOf(f.parentId, seen);
    if (parent === null) return null;
    return parent ? `${parent}/${f.name}` : f.name;
  };

  const out: FolderInfo[] = [];
  for (const f of all) {
    const path = pathOf(f.id);
    if (path) out.push({ id: f.id, parentId: f.parentId, name: f.name, path, total: f.total, unread: f.unread });
  }
  return out;
}

function normalizePath(p: string): string {
  return p
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)
    .join('/')
    .toLocaleLowerCase('fr');
}

/** Exact id first, then path (case-insensitive, tolerant to spaces and trailing slash). */
export async function resolveFolder(t: SoapTransport, ref: string, folders?: FolderInfo[]): Promise<FolderInfo> {
  const list = folders ?? (await listFolders(t));
  const r = ref.trim();
  const byId = list.find((f) => f.id === r);
  if (byId) return byId;
  const wanted = normalizePath(r);
  const byPath = list.find((f) => normalizePath(f.path) === wanted);
  if (byPath) return byPath;
  throw new ToolInputError(`Folder not found: ${ref}. Use list_folders to see the available paths.`);
}

/** Folders Claude must never move mail into: losing mail (trash, junk purge) or sending it (outbox). */
const PROTECTED = [
  { distinguished: 'deleteditems', label: 'Deleted Items', required: true },
  { distinguished: 'junkemail', label: 'Junk Email', required: false },
  { distinguished: 'outbox', label: 'Outbox', required: false },
] as const;

export interface ProtectedFolder {
  id: string;
  label: string;
  required: boolean;
}

export async function protectedFolders(t: SoapTransport): Promise<ProtectedFolder[]> {
  const xml = await t(
    '<m:GetFolder><m:FolderShape><t:BaseShape>IdOnly</t:BaseShape></m:FolderShape><m:FolderIds>' +
      PROTECTED.map((p) => `<t:DistinguishedFolderId Id="${p.distinguished}"/>`).join('') +
      '</m:FolderIds></m:GetFolder>',
  );
  const msgs = responseMessages(parseSoap(xml), 'GetFolder');
  const out: ProtectedFolder[] = [];
  PROTECTED.forEach((p, i) => {
    const m = msgs[i];
    const id = m && m['@_ResponseClass'] !== 'Error' ? asArray<any>(m.Folders?.Folder)[0]?.FolderId?.['@_Id'] : undefined;
    if (id) out.push({ id: String(id), label: p.label, required: p.required });
    else if (p.required) throw new ToolInputError(`Could not find the ${p.label} folder; changes are disabled for safety.`);
  });
  return out;
}

export function isUnder(folder: FolderInfo, folders: FolderInfo[], ancestorId: string): boolean {
  const byId = new Map(folders.map((f) => [f.id, f]));
  let cur: FolderInfo | undefined = folder;
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    if (cur.id === ancestorId) return true;
    seen.add(cur.id);
    cur = byId.get(cur.parentId);
  }
  return false;
}

/**
 * Resolves a target folder and refuses Deleted Items, Junk Email, Outbox and their subfolders.
 * Fails closed: if Deleted Items cannot be matched in the folder list, every target is refused.
 */
export async function resolveSafeTarget(
  t: SoapTransport,
  ref: string,
): Promise<{ target: FolderInfo; folders: FolderInfo[] }> {
  const folders = await listFolders(t);
  const target = await resolveFolder(t, ref, folders);
  for (const p of await protectedFolders(t)) {
    if (p.required && !folders.some((f) => f.id === p.id)) {
      throw new ToolInputError(`Could not locate the ${p.label} folder safely; moves are disabled.`);
    }
    if (isUnder(target, folders, p.id)) {
      throw new ToolInputError(`Moving to ${p.label} is not allowed`);
    }
  }
  return { target, folders };
}

export async function createFolder(t: SoapTransport, parentRef: string, name: string): Promise<FolderInfo> {
  const clean = name.trim();
  if (!clean || clean.includes('/') || clean.length > 255) {
    throw new ToolInputError('Folder name must be 1-255 characters and must not contain "/".');
  }
  const { target: parent } = await resolveSafeTarget(t, parentRef).catch((e) => {
    if (e instanceof ToolInputError && /^Moving to (.+) is not allowed$/.test(e.message)) {
      throw new ToolInputError(e.message.replace('Moving to', 'Creating folders inside'));
    }
    throw e;
  });
  const xml = await t(
    '<m:CreateFolder>' +
      `<m:ParentFolderId><t:FolderId Id="${xmlEscape(parent.id)}"/></m:ParentFolderId>` +
      `<m:Folders><t:Folder><t:FolderClass>IPF.Note</t:FolderClass><t:DisplayName>${xmlEscape(clean)}</t:DisplayName></t:Folder></m:Folders>` +
      '</m:CreateFolder>',
  );
  const msg = responseMessages(parseSoap(xml), 'CreateFolder')[0];
  assertSuccess(msg);
  const id = String(asArray<any>(msg.Folders?.Folder)[0]?.FolderId?.['@_Id'] ?? '');
  return { id, parentId: parent.id, name: clean, path: `${parent.path}/${clean}`, total: 0, unread: 0 };
}
