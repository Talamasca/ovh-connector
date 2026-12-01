import { describe, it, expect } from 'vitest';
import { loadConfig, DEFAULT_EWS_URL } from '../src/config.js';

const base = { EWS_EMAIL: 'a@avere.pro', EWS_PASSWORD: 'x' };

describe('loadConfig', () => {
  it('defaults the EWS URL', () => {
    expect(loadConfig(base).ewsUrl).toBe('https://ex3.mail.ovh.net/EWS/Exchange.asmx');
    expect(DEFAULT_EWS_URL).toBe('https://ex3.mail.ovh.net/EWS/Exchange.asmx');
  });

  it('treats an empty EWS_URL as the default', () => {
    expect(loadConfig({ ...base, EWS_URL: '' }).ewsUrl).toBe(DEFAULT_EWS_URL);
  });

  it('accepts another OVH host', () => {
    expect(loadConfig({ ...base, EWS_URL: 'https://ex4.mail.ovh.net/EWS/Exchange.asmx' }).ewsUrl).toBe(
      'https://ex4.mail.ovh.net/EWS/Exchange.asmx',
    );
  });

  it('rejects missing password', () => {
    expect(() => loadConfig({ EWS_EMAIL: 'a@avere.pro' })).toThrow(/password/i);
  });

  it('rejects missing or invalid email', () => {
    expect(() => loadConfig({ EWS_PASSWORD: 'x' })).toThrow(/email/i);
    expect(() => loadConfig({ EWS_EMAIL: 'not-an-email', EWS_PASSWORD: 'x' })).toThrow(/email/i);
  });

  it('rejects a non-OVH host', () => {
    expect(() => loadConfig({ ...base, EWS_URL: 'https://evil.example/EWS/Exchange.asmx' })).toThrow(/mail\.ovh\.net/);
  });

  it('rejects a host that only contains mail.ovh.net', () => {
    expect(() => loadConfig({ ...base, EWS_URL: 'https://mail.ovh.net.evil.example/EWS/Exchange.asmx' })).toThrow(
      /mail\.ovh\.net/,
    );
  });

  it('rejects http', () => {
    expect(() => loadConfig({ ...base, EWS_URL: 'http://ex3.mail.ovh.net/EWS/Exchange.asmx' })).toThrow(/https/);
  });

  it('error never contains the password', () => {
    try {
      loadConfig({ EWS_EMAIL: '', EWS_PASSWORD: 'S3cr3t!' });
      expect.unreachable();
    } catch (e) {
      expect(String(e)).not.toContain('S3cr3t!');
    }
  });

  it('trims the email', () => {
    expect(loadConfig({ ...base, EWS_EMAIL: '  a@avere.pro ' }).email).toBe('a@avere.pro');
  });
});
