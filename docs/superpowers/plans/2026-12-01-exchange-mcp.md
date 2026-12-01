# Extension Claude Desktop Exchange OVH — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Claude Desktop extension (`.mcpb`) that lets one AVERE/AVENCO colleague have Claude read, classify and sort their own OVH-hosted Exchange mailbox over EWS. It cannot send or delete mail.

**Architecture:** A local MCP server over stdio, written in TypeScript and bundled by esbuild into a single JS file that runs on the Node runtime built into Claude Desktop. It talks EWS SOAP directly through `fetch`, with Basic auth over HTTPS. Every EWS module takes an injected `SoapTransport`, so unit tests run on synthetic XML fixtures and never touch a real mailbox.

**Tech Stack:** TypeScript 5, Node ≥ 20, `@modelcontextprotocol/sdk`, `zod`, `fast-xml-parser`, `html-to-text`, `vitest`, `esbuild`, `@anthropic-ai/mcpb` (CLI, dev only).

**Spec:** `docs/superpowers/specs/2026-12-01-exchange-mcp-design.md`

## Global Constraints

- Repo root: `/Users/rcosta/Documents/Side-Projects/Avere/exchange-mcp`. Personal project: commit straight to `main`, no `git add -A`, never commit `node_modules/`, `server/` (build output) or `*.mcpb`.
- No tool may send, reply to, forward or draft mail, and no tool may delete. Moving mail into "Éléments supprimés" (`deleteditems`) or any of its subfolders is refused.
- Categories: only ones already in the mailbox's category list. The server never writes to that list.
- Batch operations take 1 to 100 unique ids (`MAX_BATCH = 100`).
- Search returns summaries only: a preview of at most 200 characters, `limit` defaults to 25 with a maximum of 50. `get_message` truncates the body at 20 000 characters and lists attachments (name, type, size) without their content.
- The password comes only from the `EWS_PASSWORD` env var. It must never appear in a log, an error message or a tool result, and it is sent only to the configured EWS URL.
- EWS URL: default `https://ex3.mail.ovh.net/EWS/Exchange.asmx`, which `EWS_URL` can override. The URL must be `https:` and its host must end in `.mail.ovh.net`, otherwise startup fails. (Claude's call: no runtime Autodiscover, so the password is never sent to any other host, including the Wix-hosted root domain.)
- EWS header: `RequestServerVersion Version="Exchange2013_SP1"`.
- Tool names, descriptions and error texts are in English, because Claude reads them. The manifest `display_name`, `description` and `user_config` titles are in French, because colleagues read them.
- Logs go to stderr only, since stdout is the MCP channel. They never include message bodies.

## Review Focus

1. **XML-special characters and accents in input** (`R&D`, `<urgent>`, `Été`). Search text, folder names and categories must be XML-escaped in every request, and the search must still work. Tested in Task 1 (`xmlEscape`) and Task 4 (restriction with `&`).
2. **Wrong or changed password.** A single clear `EwsAuthError` ("Exchange refused the email/password…"), with no retry loop and no password or `Authorization` header in the message. Tested in Task 1.
3. **Partial batches.** A mix of valid, unknown and already-moved ids returns per-id `ok` / `failed` and never fails the whole batch. Tested in Task 5.
4. **Empty category list.** A user who never created categories gets `[]` from `list_categories`. `set_categories` then refuses with "No categories exist in this mailbox; create them in the webmail or your mail client first". Tested in Task 6.
5. **Odd messages.** HTML-only body, empty body, a 2 MB newsletter, or a meeting invite or non-mail item inside a mail folder. `get_message` returns text, truncates and flags `bodyTruncated`, and `searchMessages` skips non-`Message` items without crashing. Tested in Task 4.

---

## File map

| File | Responsibility |
|---|---|
| `src/errors.ts` | Error classes |
| `src/config.ts` | Read and validate env |
| `src/ews/soap.ts` | Envelope, escaping, response parsing |
| `src/ews/transport.ts` | HTTP + Basic auth + timeout |
| `src/ews/folders.ts` | Folder tree, resolve, create, deleted-items guard |
| `src/ews/messages.ts` | Search, get message, restriction builder |
| `src/ews/mutations.ts` | Move, read state, flag |
| `src/ews/categories.ts` | Read category list, set categories |
| `src/text.ts` | HTML → text, truncation |
| `src/tools.ts` | MCP tool registration (zod schemas, annotations) |
| `src/server.ts` | Entry point (stdio) |
| `scripts/probe.ts` | Connection check, run by Reginald |
| `manifest.json`, `icon.png` | MCPB manifest and icon |
| `tests/**`, `tests/fixtures/*.xml` | Vitest tests, synthetic EWS responses |
| `docs/guide-installation.md` | One-page install and update guide (French) |

---

### Task 1: Scaffold, SOAP layer, transport, config

**Files:**
- Create: `package.json`, `tsconfig.json`, `.gitignore`, `vitest.config.ts`, `src/errors.ts`, `src/config.ts`, `src/ews/soap.ts`, `src/ews/transport.ts`
- Test: `tests/config.test.ts`, `tests/soap.test.ts`, `tests/transport.test.ts`

**Interfaces:**
- Produces:
  - `class EwsError extends Error`; subclasses `EwsAuthError`, `EwsHttpError(status: number)`, `EwsTimeoutError`, `EwsResponseError(code: string, message: string)`; `class ToolInputError extends Error`
  - `interface Config { email: string; password: string; ewsUrl: string }`; `loadConfig(env: Record<string, string | undefined>): Config`; `DEFAULT_EWS_URL`
  - `type SoapTransport = (bodyXml: string) => Promise<string>`. It takes the inner SOAP body and returns the raw response XML.
  - `createBasicTransport(cfg: Config, opts?: { fetchImpl?: typeof fetch; timeoutMs?: number }): SoapTransport` (default timeout 30 000 ms)
  - `xmlEscape(s: string): string`; `envelope(bodyXml: string): string`; `parseSoap(xml: string): any` (namespace prefixes removed, attributes as `@_name`); `responseMessages(parsed: any, op: string): any[]`. The last one returns the `<op>ResponseMessage` elements as an array and throws `EwsResponseError` on a SOAP Fault.

- [ ] **Step 1: Init the repo and tooling.** Run `git init -b main`. Write `package.json` (`"type": "module"`, scripts `test: vitest run`, `build: node build.mjs`, `probe: tsx scripts/probe.ts`, `pack: npm run build && mcpb pack`). Add dev deps `typescript vitest tsx esbuild @anthropic-ai/mcpb @types/node @types/html-to-text` and deps `@modelcontextprotocol/sdk zod fast-xml-parser html-to-text`. `.gitignore`: `node_modules/ server/ *.mcpb`.
- [ ] **Step 2: Write failing tests**

```ts
// tests/config.test.ts
it('defaults the EWS URL', () => expect(loadConfig({EWS_EMAIL:'a@avere.pro', EWS_PASSWORD:'x'}).ewsUrl).toBe('https://ex3.mail.ovh.net/EWS/Exchange.asmx'))
it('rejects missing password', () => expect(() => loadConfig({EWS_EMAIL:'a@avere.pro'})).toThrow(/password/i))
it('rejects a non-OVH host', () => expect(() => loadConfig({EWS_EMAIL:'a@avere.pro', EWS_PASSWORD:'x', EWS_URL:'https://evil.example/EWS/Exchange.asmx'})).toThrow(/mail\.ovh\.net/))
it('rejects http', () => expect(() => loadConfig({EWS_EMAIL:'a@avere.pro', EWS_PASSWORD:'x', EWS_URL:'http://ex3.mail.ovh.net/EWS/Exchange.asmx'})).toThrow(/https/))
it('error never contains the password', () => { try { loadConfig({EWS_EMAIL:'', EWS_PASSWORD:'S3cr3t!'}) } catch (e) { expect(String(e)).not.toContain('S3cr3t!') } })

// tests/soap.test.ts
it('escapes XML specials', () => expect(xmlEscape(`R&D <x> "q" 'a'`)).toBe('R&amp;D &lt;x&gt; &quot;q&quot; &apos;a&apos;'))
it('wraps body with Exchange2013_SP1 header', () => expect(envelope('<m:GetFolder/>')).toMatch(/RequestServerVersion Version="Exchange2013_SP1"[\s\S]*<m:GetFolder\/>/))
it('throws EwsResponseError on SOAP Fault', () => expect(() => responseMessages(parseSoap(fixture('fault.xml')), 'GetFolder')).toThrow(EwsResponseError))
it('returns response messages as array even for one', () => expect(responseMessages(parseSoap(fixture('getfolder-inbox.xml')), 'GetFolder')).toHaveLength(1))

// tests/transport.test.ts (fetchImpl stubbed)
it('sends Basic auth to the configured URL only', ...)   // asserts URL === cfg.ewsUrl and header === 'Basic ' + base64('a@avere.pro:pw')
it('maps 401 to EwsAuthError without leaking credentials', ...) // message matches /refused the email\/password/ and contains neither 'pw' nor 'Basic'
it('maps 500 without SOAP body to EwsHttpError(500)', ...)
it('returns body on 500 with SOAP Fault so responseMessages can raise it', ...)
it('maps abort to EwsTimeoutError', ...)          // fetchImpl never resolves, timeoutMs: 10
```

- [ ] **Step 3: Run `npm test`.** Expected: FAIL, because the modules don't exist yet.
- [ ] **Step 4: Implement the four modules** to the signatures above. `fixture(name)` is a test helper in `tests/helpers.ts` that reads `tests/fixtures/<name>`. Write `fault.xml` and `getfolder-inbox.xml` by hand, following the EWS 2013 response shape.
- [ ] **Step 5: Run `npm test`.** Expected: all PASS.
- [ ] **Step 6: Commit.** Stage the spec, the plan and the files above, then commit with `chore: scaffold exchange-mcp with EWS SOAP transport`.

---

### Task 2: Connection probe on Reginald's mailbox (gate)

**Files:**
- Create: `scripts/probe.ts`

**Interfaces:**
- Consumes: `createBasicTransport`, `envelope`, `parseSoap`, `responseMessages`, `DEFAULT_EWS_URL`

- [ ] **Step 1: Write `scripts/probe.ts`.** It asks for the email in the clear and the password with hidden input (readline with output muted). It then runs:
  1. a `GetFolder` on `inbox` with Basic auth, printing `OK` or the HTTP status;
  2. on a 401, the `WWW-Authenticate` scheme names only (Basic / NTLM / Negotiate);
  3. `ServerVersionInfo` (`MajorVersion`, `MinorVersion`, `Version`);
  4. the inbox `TotalCount` and `UnreadCount`.

  It is read-only and never prints the password or the Authorization header.
- [ ] **Step 2: Hand over to Reginald.** He runs it himself in his terminal. Claude never types or sees the password.

```bash
cd /Users/rcosta/Documents/Side-Projects/Avere/exchange-mcp && npm run probe
```

- [ ] **Step 3: Gate.** If the output shows `OK` and `MajorVersion ≥ 15`, continue. If Basic is refused and only NTLM is offered, **stop**: add an NTLM transport task (same `SoapTransport` signature) before Task 3, and tell Reginald. If the version is below 15, stop and replan, because `item:Preview` and `item:Flag` need 2013+.
- [ ] **Step 4: Commit** `scripts/probe.ts` with `chore: add read-only EWS connection probe`.

---

### Task 3: Folders

**Files:**
- Create: `src/ews/folders.ts`
- Test: `tests/folders.test.ts`, fixtures `findfolder-deep.xml`, `getfolder-deleteditems.xml`, `createfolder.xml`

**Interfaces:**
- Consumes: `SoapTransport`, `xmlEscape`, `envelope`, `parseSoap`, `responseMessages`, `ToolInputError`
- Produces:
  - `interface FolderInfo { id: string; parentId: string; name: string; path: string; total: number; unread: number }`
  - `listFolders(t: SoapTransport): Promise<FolderInfo[]>` does a `FindFolder Traversal="Deep"` from `msgfolderroot` and keeps only `FolderClass` `IPF.Note` (or unset). `path` is the ancestor names joined with `/`, for example `Boîte de réception/Clients/Dupont`.
  - `resolveFolder(t: SoapTransport, ref: string, folders?: FolderInfo[]): Promise<FolderInfo>` matches an exact id first, then the path case-insensitively. Otherwise it throws `ToolInputError("Folder not found: <ref>")`.
  - `deletedItemsId(t: SoapTransport): Promise<string>`
  - `isUnderDeletedItems(folder: FolderInfo, folders: FolderInfo[], deletedId: string): boolean`
  - `createFolder(t: SoapTransport, parentRef: string, name: string): Promise<FolderInfo>`

- [ ] **Step 1: Write failing tests**

```ts
it('builds paths and drops calendar/contacts', async () => { const f = await listFolders(stub('findfolder-deep.xml')); expect(f.map(x=>x.path)).toContain('Boîte de réception/Clients/R&D'); expect(f.some(x=>x.name==='Calendrier')).toBe(false) })
it('resolves by id then by path case-insensitively', ...)   // 'boîte de réception/clients' → Clients folder
it('throws ToolInputError for unknown folder', ...)
it('detects deleted items and its subfolders', ...)          // 'Éléments supprimés/Vieux' → true; 'Archives' → false
it('escapes folder name on create', async () => { const t = recording('createfolder.xml'); await createFolder(t, 'Boîte de réception', 'R&D <2026>'); expect(t.lastBody).toContain('R&amp;D &lt;2026&gt;') })
it('rejects empty or slash-containing folder names', ...)    // ToolInputError
```

`stub(name)` returns a transport that replies with the fixture. `recording(name)` does the same and also keeps `lastBody`. Both go in `tests/helpers.ts`.
- [ ] **Step 2: Run `npm test -- folders`.** Expected: FAIL.
- [ ] **Step 3: Implement `src/ews/folders.ts`.**
- [ ] **Step 4: Run `npm test`.** Expected: PASS.
- [ ] **Step 5: Commit** with `feat: folder tree, resolve and create`.

---

### Task 4: Search and read messages

**Files:**
- Create: `src/text.ts`, `src/ews/messages.ts`
- Test: `tests/text.test.ts`, `tests/messages.test.ts`, fixtures `finditem-page.xml` (3 messages plus 1 `MeetingRequest`), `getitem-html.xml`, `getitem-empty.xml`, `getitem-huge.xml` (generated in the test from a 2 MB string, not committed)

**Interfaces:**
- Consumes: `SoapTransport`, soap helpers, `resolveFolder`
- Produces:
  - `htmlToPlain(html: string): string`; `truncate(s: string, max: number): { text: string; truncated: boolean }`
  - `type FlagState = 'none' | 'flagged' | 'complete'`; `interface Address { name: string; email: string }`
  - `interface SearchParams { folder?: string; text?: string; from?: string; since?: string; until?: string; unread?: boolean; category?: string; flagged?: boolean; offset?: number; limit?: number }`. Dates are ISO `YYYY-MM-DD`. `folder` defaults to the inbox.
  - `interface MessageSummary { id: string; receivedAt: string; from: Address; subject: string; preview: string; categories: string[]; isRead: boolean; flag: FlagState; hasAttachments: boolean }`
  - `buildRestriction(p: SearchParams): string | null`
  - `searchMessages(t: SoapTransport, p: SearchParams): Promise<{ items: MessageSummary[]; total: number; nextOffset: number | null }>`
  - `interface MessageDetail extends MessageSummary { to: Address[]; cc: Address[]; body: string; bodyTruncated: boolean; attachments: { name: string; contentType: string; size: number }[] }`
  - `getMessage(t: SoapTransport, id: string): Promise<MessageDetail>`
  - Constants: `PREVIEW_MAX = 200`, `BODY_MAX = 20_000`, `LIMIT_DEFAULT = 25`, `LIMIT_MAX = 50`

Restriction mapping (Claude's call, so text and filters can be combined in one `FindItem`):
- `text`: `Or(Contains item:Subject, Contains item:Body)`, Substring, IgnoreCase
- `from`: `Or(Contains PR_SENDER_EMAIL_ADDRESS 0x0C1F, Contains PR_SENDER_NAME 0x0C1A)`, both String
- `since` / `until`: `IsGreaterThanOrEqualTo` / `IsLessThan` (until + 1 day) on `item:DateTimeReceived`
- `unread`: `IsEqualTo message:IsRead`
- `category`: `Contains item:Categories` (FullString, IgnoreCase)
- `flagged`: `IsEqualTo PR_FLAG_STATUS 0x1090 Integer` with value `2` (when true), or `Not(Exists …)` / `≠ 2` (when false)
- All of these are combined with `And`. The search is shallow, sorted by `DateTimeReceived` descending, with `IndexedPageItemView` (`offset`, `limit`).

- [ ] **Step 1: Write failing tests**

```ts
it('htmlToPlain strips tags and keeps links readable', () => expect(htmlToPlain('<p>Bonjour <a href="https://x">ici</a></p>')).toMatch(/Bonjour ici \[?https:\/\/x\]?/))
it('restriction escapes and combines', () => { const r = buildRestriction({ text: 'R&D', unread: true })!; expect(r).toContain('R&amp;D'); expect(r).toMatch(/<t:And>[\s\S]*IsRead/) })
it('no filters → null restriction', () => expect(buildRestriction({})).toBeNull())
it('limit is clamped to 50 and preview to 200', ...)
it('skips non-Message items', async () => expect((await searchMessages(stub('finditem-page.xml'), {})).items).toHaveLength(3))
it('nextOffset null on last page', ...)
it('HTML body becomes text', ...)
it('empty body gives empty string, not a crash', ...)
it('2 MB body is truncated to 20 000 chars with bodyTruncated true', ...)
it('attachments listed without content', ...)
```

- [ ] **Step 2: Run `npm test -- messages text`.** Expected: FAIL.
- [ ] **Step 3: Implement** `src/text.ts` (with `html-to-text`, `wordwrap: false`) and `src/ews/messages.ts`. `getMessage` asks for `BodyType` `Text` first, and runs `htmlToPlain` only if Exchange still returns HTML.
- [ ] **Step 4: Run `npm test`.** Expected: PASS.
- [ ] **Step 5: Commit** with `feat: search and read messages`.

---

### Task 5: Move, read state, flag

**Files:**
- Create: `src/ews/mutations.ts`
- Test: `tests/mutations.test.ts`, fixtures `moveitem-mixed.xml` (one Success, one `ErrorItemNotFound`), `updateitem-ok.xml`

**Interfaces:**
- Consumes: `SoapTransport`, soap helpers, `listFolders`, `resolveFolder`, `deletedItemsId`, `isUnderDeletedItems`, `FlagState`
- Produces:
  - `const MAX_BATCH = 100`; `assertBatch(ids: string[]): string[]`. It deduplicates the ids and throws `ToolInputError` if there are none or more than 100.
  - `interface BatchResult { ok: string[]; failed: { id: string; error: string }[] }`
  - `moveMessages(t: SoapTransport, ids: string[], target: string): Promise<BatchResult & { newIds: Record<string, string> }>`. It refuses a target under deleted items with `ToolInputError("Moving to Deleted Items is not allowed")` before sending anything.
  - `setReadState(t: SoapTransport, ids: string[], isRead: boolean): Promise<BatchResult>`
  - `setFlag(t: SoapTransport, ids: string[], state: FlagState): Promise<BatchResult>`. It uses `item:Flag/FlagStatus` (`NotFlagged` / `Flagged` / `Complete`).
  - Updates use `ConflictResolution="AlwaysOverwrite"` and `MessageDisposition="SaveOnly"`, and ids are sent without a ChangeKey.

- [ ] **Step 1: Write failing tests**

```ts
it('refuses deleted items and its subfolders without calling MoveItem', ...)  // transport records no MoveItem body
it('partial batch reports per-id ok/failed', async () => { const r = await moveMessages(stubSeq(['findfolder-deep.xml','getfolder-deleteditems.xml','moveitem-mixed.xml']), ['A','B'], 'Archives'); expect(r.ok).toEqual(['A']); expect(r.failed[0]).toMatchObject({ id: 'B', error: expect.stringMatching(/ItemNotFound/) }) })
it('returns new ids after move', ...)
it('rejects 101 ids and 0 ids', ...)
it('dedupes ids', ...)
it('setFlag sends Flagged/Complete/NotFlagged', ...)
it('no operation is named DeleteItem anywhere', () => expect(readFileSync('src/ews/mutations.ts','utf8')).not.toMatch(/DeleteItem|SendItem|CreateItem/))
```

`stubSeq` replies with the fixtures in order. It goes in `tests/helpers.ts`.
- [ ] **Step 2: Run `npm test -- mutations`.** Expected: FAIL.
- [ ] **Step 3: Implement `src/ews/mutations.ts`.**
- [ ] **Step 4: Run `npm test`.** Expected: PASS.
- [ ] **Step 5: Commit** with `feat: move, read state and flag with deleted-items guard`.

---

### Task 6: Categories

**Files:**
- Create: `src/ews/categories.ts`
- Test: `tests/categories.test.ts`, fixtures `getuserconfig-categories.xml` (base64 `XmlData` with 3 categories), `getuserconfig-notfound.xml` (`ErrorItemNotFound`), `getitem-categories.xml`

**Interfaces:**
- Consumes: `SoapTransport`, soap helpers, `assertBatch`, `BatchResult`
- Produces:
  - `interface Category { name: string; color: number }`
  - `listCategories(t: SoapTransport): Promise<Category[]>`. It runs `GetUserConfiguration` `Name="CategoryList"` on `DistinguishedFolderId calendar` with `UserConfigurationProperties` `XmlData`, decodes the base64 and reads each `<category name color>`. On `ErrorItemNotFound` it returns `[]`.
  - `normalizeCategories(requested: string[], master: Category[]): string[]`. It matches case-insensitively and returns the master's casing. An unknown name throws `ToolInputError("Unknown category: X. Available: A, B, C")`, and an empty master throws `ToolInputError` with the message from Review Focus 4.
  - `setCategories(t: SoapTransport, ids: string[], add: string[], remove: string[]): Promise<BatchResult>`. It reads the master list, normalizes, reads the current `item:Categories` of the ids in one `GetItem`, computes the new set per item, and runs `UpdateItem` `SetItemField item:Categories` (or `DeleteItemField` when the set is empty).

- [ ] **Step 1: Write failing tests**

```ts
it('decodes category list', async () => expect(await listCategories(stub('getuserconfig-categories.xml'))).toEqual([{name:'Client',color:7},{name:'Facture',color:1},{name:'À traiter',color:4}]))
it('no list → []', ...)
it('normalizes case to master casing', () => expect(normalizeCategories(['client','à traiter'], master)).toEqual(['Client','À traiter']))
it('unknown category lists available ones', () => expect(() => normalizeCategories(['Urgent'], master)).toThrow(/Available: Client, Facture, À traiter/))
it('empty master gives the create-first message', ...)
it('add+remove computes per-item set and escapes names', ...)
it('never writes the user configuration', () => expect(readFileSync('src/ews/categories.ts','utf8')).not.toMatch(/UpdateUserConfiguration|CreateUserConfiguration/))
```

- [ ] **Step 2: Run `npm test -- categories`.** Expected: FAIL.
- [ ] **Step 3: Implement `src/ews/categories.ts`.**
- [ ] **Step 4: Run `npm test`.** Expected: PASS.
- [ ] **Step 5: Commit** with `feat: read category list and set existing categories`.

---

### Task 7: MCP server, manifest, bundle

**Files:**
- Create: `src/tools.ts`, `src/server.ts`, `build.mjs`, `manifest.json`, `icon.png` (simple 256×256 envelope icon)
- Test: `tests/tools.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces: `registerTools(server: McpServer, t: SoapTransport): void`. The tools, their zod inputs and their annotations:

| Tool | Input | Annotations |
|---|---|---|
| `list_folders` | `{}` | readOnly |
| `search_messages` | `SearchParams` | readOnly |
| `get_message` | `{ id }` | readOnly |
| `list_categories` | `{}` | readOnly |
| `move_messages` | `{ ids: string[1..100], folder }` | destructive: false, idempotent: false |
| `create_folder` | `{ parent, name }` | destructive: false |
| `set_categories` | `{ ids, add?: string[], remove?: string[] }` (at least one non-empty) | destructive: false, idempotent: true |
| `set_read_state` | `{ ids, read: boolean }` | destructive: false, idempotent: true |
| `set_flag` | `{ ids, state: 'none'\|'flagged'\|'complete' }` | destructive: false, idempotent: true |

  Each tool returns `content: [{ type: 'text', text: JSON.stringify(result) }]`. A `ToolInputError` or `EwsError` becomes `isError: true` with `error.message`. Any other error becomes `isError: true` with `"Unexpected error"` and is logged to stderr without a body.
- `server.ts`: `loadConfig(process.env)` → `createBasicTransport` → `McpServer({ name: 'exchange-ovh', version })` → `registerTools` → `StdioServerTransport`. A config error is written to stderr and the process exits with code 1.
- `build.mjs`: esbuild bundles `src/server.ts` into `server/index.js` (`platform: node`, `target: node20`, `format: esm`, all deps bundled, with a banner for `createRequire` if a dep needs it).
- `manifest.json`: use the `manifest_version` that `npx @anthropic-ai/mcpb init` generates.
  - `name: "exchange-ovh"`, `display_name: "Messagerie Exchange (OVH)"`, `server.type: "node"`, `entry_point: "server/index.js"`.
  - `mcp_config`: `command: "node"`, `args: ["${__dirname}/server/index.js"]`, `env: { EWS_EMAIL: "${user_config.email}", EWS_PASSWORD: "${user_config.password}", EWS_URL: "${user_config.ews_url}" }`.
  - `user_config`:
    - `email`: string, required, title « Adresse e-mail »;
    - `password`: string, required, `sensitive: true`, title « Mot de passe de la messagerie »;
    - `ews_url`: string, optional, default `https://ex3.mail.ovh.net/EWS/Exchange.asmx`, title « Adresse du serveur (ne pas modifier) ».
  - `tools` lists the nine names, and `compatibility.platforms` is `["darwin","win32"]`.

- [ ] **Step 1: Write failing tests** that use the SDK's in-memory client/server pair with a stub transport:

```ts
it('exposes exactly the nine tools', async () => expect((await client.listTools()).tools.map(t=>t.name).sort()).toEqual(['create_folder','get_message','list_categories','list_folders','move_messages','search_messages','set_categories','set_flag','set_read_state']))
it('read tools are annotated readOnly', ...)
it('no tool name contains send, reply, forward, delete or draft', ...)
it('ToolInputError surfaces as isError with message', ...)
it('ids array over 100 is rejected by schema', ...)
it('manifest tool list matches registered tools', ...)
```

- [ ] **Step 2: Run `npm test -- tools`.** Expected: FAIL.
- [ ] **Step 3: Implement** `src/tools.ts`, `src/server.ts`, `build.mjs` and `manifest.json`.
- [ ] **Step 4: Run** `npm test && npm run build && npx mcpb validate manifest.json && npm run pack`. Expected: tests PASS, the manifest is valid, and `exchange-mcp.mcpb` is created. Check that the bundle doesn't need `node_modules`: `node server/index.js` with no env exits with code 1 and a config error on stderr.
- [ ] **Step 5: Commit** with `feat: MCP server, tools and MCPB manifest`, without the `.mcpb` or `server/`.

---

### Task 8: Live check on Reginald's mailbox and install guide

**Files:**
- Create: `docs/guide-installation.md`

- [ ] **Step 1: Install.** Reginald opens `exchange-mcp.mcpb` in Claude Desktop (Mac) and types his email and password himself in the extension settings.
- [ ] **Step 2: Read-only pass.** In Claude Desktop, ask Claude to list folders, search for unread mail from the last 7 days, open one message and list categories. Expected: real results, and accents in folder names display correctly.
- [ ] **Step 3: Ask Reginald before any write.** Once he agrees, create the folder `Boîte de réception/_Test Claude`. Move two messages he picks into it, set a category that already exists, flag one message and mark one as unread. Check in the OVH webmail that all of this shows up. Then move both messages back and set everything back.
- [ ] **Step 4: Negative checks.** Ask Claude to move a message to "Éléments supprimés", and expect a refusal. Ask it to set the category "Inexistante", and expect a refusal that lists the available categories. Ask it to send a mail, and expect no tool that can do it. Change the password in the settings to a wrong one, and expect one clear message with no loop.
- [ ] **Step 5: Write `docs/guide-installation.md`** in French, one page, for colleagues on Windows 11 and Mac. Cover: install Claude Desktop; open the `.mcpb` file; the "unsigned extension" warning and why accepting it is fine; type the email and password; three example requests ("trie mes mails non lus de la semaine", « range les factures dans le dossier Factures », etc.); what Claude cannot do (send, delete); categories must already exist and may not show in Apple Mail or eM Client; how to update (open the new `.mcpb`, which replaces the old one); how to remove it.
- [ ] **Step 6: Commit** the guide with `docs: guide d'installation pour les collaborateurs`.
