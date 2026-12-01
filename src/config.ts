export interface Config {
  email: string;
  password: string;
  ewsUrl: string;
}

export const DEFAULT_EWS_URL = 'https://ex3.mail.ovh.net/EWS/Exchange.asmx';
const ALLOWED_HOST_SUFFIX = '.mail.ovh.net';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** Reads EWS_EMAIL, EWS_PASSWORD and EWS_URL. Never puts the password in an error. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const email = (env.EWS_EMAIL ?? '').trim();
  const password = env.EWS_PASSWORD ?? '';
  const rawUrl = (env.EWS_URL ?? '').trim() || DEFAULT_EWS_URL;

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ConfigError('Missing or invalid email address (EWS_EMAIL).');
  }
  if (!password) {
    throw new ConfigError('Missing password (EWS_PASSWORD).');
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ConfigError('Invalid Exchange server address (EWS_URL).');
  }
  if (url.protocol !== 'https:') {
    throw new ConfigError('The Exchange server address must use https.');
  }
  if (!url.hostname.toLowerCase().endsWith(ALLOWED_HOST_SUFFIX)) {
    throw new ConfigError(`The Exchange server must be an OVH host (*${ALLOWED_HOST_SUFFIX}).`);
  }

  return { email, password, ewsUrl: url.toString() };
}
