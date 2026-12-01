import { describe, it, expect } from 'vitest';
import { xmlEscape, envelope, parseSoap, responseMessages } from '../src/ews/soap.js';
import { EwsResponseError } from '../src/errors.js';
import { fixture } from './helpers.js';

describe('soap', () => {
  it('escapes XML specials', () => {
    expect(xmlEscape(`R&D <x> "q" 'a'`)).toBe('R&amp;D &lt;x&gt; &quot;q&quot; &apos;a&apos;');
  });

  it('keeps accents untouched', () => {
    expect(xmlEscape('Été à traiter')).toBe('Été à traiter');
  });

  it('wraps body with Exchange2013_SP1 header', () => {
    expect(envelope('<m:GetFolder/>')).toMatch(/RequestServerVersion Version="Exchange2013_SP1"[\s\S]*<m:GetFolder\/>/);
  });

  it('throws EwsResponseError on SOAP Fault', () => {
    expect(() => responseMessages(parseSoap(fixture('fault.xml')), 'GetFolder')).toThrow(EwsResponseError);
  });

  it('returns response messages as array even for one', () => {
    const msgs = responseMessages(parseSoap(fixture('getfolder-inbox.xml')), 'GetFolder');
    expect(msgs).toHaveLength(1);
    expect(msgs[0]['@_ResponseClass']).toBe('Success');
  });

  it('throws on a non-SOAP answer', () => {
    expect(() => responseMessages(parseSoap('<html><body>Login</body></html>'), 'GetFolder')).toThrow(EwsResponseError);
  });
});

describe('review fixes: soap', () => {
  it('decodes numeric character references', () => {
    const p = parseSoap('<a><b>Ligne 1&#xD;\nR&amp;D &#233;t&#233; &#x1F600;</b></a>');
    expect(p.a.b).toBe('Ligne 1\r\nR&D été 😀');
  });
});
