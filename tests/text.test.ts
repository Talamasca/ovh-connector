import { describe, it, expect } from 'vitest';
import { htmlToPlain, truncate } from '../src/text.js';

describe('text', () => {
  it('htmlToPlain strips tags and keeps links readable', () => {
    expect(htmlToPlain('<p>Bonjour <a href="https://x">ici</a></p>')).toMatch(/Bonjour ici \[?https:\/\/x\]?/);
  });

  it('htmlToPlain drops style and script content', () => {
    const out = htmlToPlain('<style>p{color:red}</style><script>alert(1)</script><p>Texte</p>');
    expect(out).toBe('Texte');
  });

  it('htmlToPlain does not wrap long lines', () => {
    const long = 'mot '.repeat(60).trim();
    expect(htmlToPlain(`<p>${long}</p>`)).toBe(long);
  });

  it('truncate keeps short text', () => {
    expect(truncate('abc', 5)).toEqual({ text: 'abc', truncated: false });
  });

  it('truncate cuts and flags long text', () => {
    expect(truncate('abcdef', 3)).toEqual({ text: 'abc', truncated: true });
  });
});
