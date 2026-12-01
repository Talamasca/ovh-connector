/**
 * Read-only connection check, run by a person in their own terminal:
 *   npm run probe
 * Asks for the email and the password (hidden), then reports which auth schemes the
 * server offers, whether Basic auth works, the Exchange version and the inbox counts.
 * Never prints the password or the Authorization header.
 */
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { loadConfig, DEFAULT_EWS_URL } from '../src/config.js';
import { createBasicTransport } from '../src/ews/transport.js';
import { envelope, parseSoap, responseMessages, assertSuccess } from '../src/ews/soap.js';

async function ask(question: string, hidden = false): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) process.stdout.write(chunk);
      cb();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer);
    });
    muted = hidden;
  });
}

async function main() {
  const url = process.env.EWS_URL || DEFAULT_EWS_URL;
  console.log(`Serveur : ${url}\n`);

  // 1. Which schemes does the server offer? (no credentials sent)
  const anon = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'text/xml; charset=utf-8' },
    body: envelope('<m:GetFolder><m:FolderShape><t:BaseShape>IdOnly</t:BaseShape></m:FolderShape><m:FolderIds><t:DistinguishedFolderId Id="inbox"/></m:FolderIds></m:GetFolder>'),
  });
  const schemes = (anon.headers.get('www-authenticate') ?? '')
    .split(/,\s*(?=[A-Za-z]+(?:\s|$))/)
    .map((s) => s.trim().split(/\s+/)[0])
    .filter(Boolean);
  console.log(`1. Sans identifiants : HTTP ${anon.status}. Méthodes proposées : ${schemes.join(', ') || '(aucune annoncée)'}`);

  const email = (await ask('Adresse e-mail : ')).trim();
  const password = await ask('Mot de passe (masqué) : ', true);
  const cfg = loadConfig({ EWS_EMAIL: email, EWS_PASSWORD: password, EWS_URL: url });
  const t = createBasicTransport(cfg);

  // 2. Basic auth + 3. version + 4. inbox counts
  try {
    const xml = await t(
      '<m:GetFolder><m:FolderShape><t:BaseShape>Default</t:BaseShape></m:FolderShape>' +
        '<m:FolderIds><t:DistinguishedFolderId Id="inbox"/></m:FolderIds></m:GetFolder>',
    );
    const parsed = parseSoap(xml);
    const msg = responseMessages(parsed, 'GetFolder')[0];
    assertSuccess(msg);
    console.log('2. Connexion Basic : OK');
    const v = parsed.Envelope?.Header?.ServerVersionInfo ?? {};
    console.log(`3. Version Exchange : Major ${v['@_MajorVersion']}, Minor ${v['@_MinorVersion']}, build ${v['@_MajorBuildNumber']}.${v['@_MinorBuildNumber']} (${v['@_Version']})`);
    const f = msg.Folders?.Folder?.[0] ?? {};
    console.log(`4. Boîte de réception : ${f.TotalCount} mails, ${f.UnreadCount} non lus`);
    const major = Number(v['@_MajorVersion']);
    console.log(major >= 15 ? '\n✅ Tout est bon pour la suite.' : '\n⚠️  Version antérieure à Exchange 2013 : à signaler.');
  } catch (e: any) {
    console.log(`2. Connexion Basic : ÉCHEC — ${e?.message ?? e}`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(`Erreur : ${e?.message ?? e}`);
  process.exitCode = 1;
});
