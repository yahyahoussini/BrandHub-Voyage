// All configuration comes from environment variables. Nothing secret lives in the repository.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

function env(name: string, fallback?: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing environment variable ${name}`);
  }
  return value;
}

function bool(name: string, fallback: boolean): boolean {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

/** Reads TRUST_PROXY. Unset: one proxy in production, none elsewhere. true/yes/on count as one proxy, never as "trust anyone". */
export function proxyTrust(raw: string | undefined, production: boolean): false | number | string[] {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === '') return production ? 1 : false;
  if (['false', '0', 'no', 'off'].includes(value)) return false;
  if (['true', 'yes', 'on'].includes(value)) return 1;
  if (/^\d+$/.test(value)) return Math.min(Number(value), 10);
  return value.split(',').map((v) => v.trim()).filter(Boolean);
}

function list(name: string): string[] {
  return (process.env[name] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** A short key could be guessed: the server says so when it starts instead of opening the door with it. */
function bridgeKey(raw: string | undefined): string {
  const key = (raw ?? '').trim();
  if (key !== '' && key.length < 32) throw new Error('OS_BRIDGE_KEY must be at least 32 characters (openssl rand -hex 32), or empty to keep the shared back office out');
  return key;
}

/** The explicit environment variable, else the first candidate folder that exists (release layout first, then the repository). */
function dir(name: string, candidates: string[]): string {
  const explicit = process.env[name];
  if (explicit) return path.resolve(explicit);
  const resolved = candidates.map((c) => path.resolve(here, c));
  return resolved.find((c) => fs.existsSync(c)) ?? (resolved[0] as string);
}

export interface Config {
  env: 'development' | 'test' | 'production';
  host: string;
  port: number;
  databaseUrl: string;
  autoMigrate: boolean;
  /** Public host name of the agency application, e.g. voyage.brandhub.ma. Empty = any host. */
  agencyHost: string;
  /** Public host name of BrandHub's own back office, e.g. voyage.brandhubos.cloud. Empty = any host (development only). */
  consoleHost: string;
  /** IP addresses allowed to reach the back office. Empty = no IP restriction. */
  consoleAllowedIps: string[];
  /** One-time code that allows creating the first back-office administrator from the browser. Empty = disabled. */
  consoleSetupCode: string;
  /** Key of the one back office for every BrandHub product (modules/os-bridge). Empty = that door does not exist. */
  osBridgeKey: string;
  /** The only addresses that door answers. Empty = any address holding the key. */
  osBridgeAllowedIps: string[];
  /**
   * Which proxies may set X-Forwarded-For / -Host / -Proto. false: none (the server faces the internet).
   * A number: that many proxies in front (1 = nginx or Caddy on the same machine). A list: only those addresses.
   * Never `true`: that believes whatever a client writes in X-Forwarded-For.
   */
  trustProxy: false | number | string[];
  cookieSecure: boolean;
  sessionTtlHours: number;
  scryptN: number;
  migrationsDir: string;
  webDir: string;
  consoleDir: string;
  dataDir: string;
  logLevel: string;
}

let cached: Config | null = null;

export function loadConfig(): Config {
  if (cached) return cached;
  const nodeEnv = (process.env.NODE_ENV ?? 'development') as Config['env'];
  cached = {
    env: nodeEnv,
    host: env('HOST', '0.0.0.0'),
    port: Number(env('PORT', '8080')),
    databaseUrl: env('DATABASE_URL'),
    autoMigrate: bool('AUTO_MIGRATE', true),
    agencyHost: (process.env.AGENCY_HOST ?? '').toLowerCase(),
    consoleHost: (process.env.CONSOLE_HOST ?? '').toLowerCase(),
    consoleAllowedIps: list('CONSOLE_ALLOWED_IPS'),
    consoleSetupCode: process.env.CONSOLE_SETUP_CODE ?? '',
    osBridgeKey: bridgeKey(process.env.OS_BRIDGE_KEY),
    osBridgeAllowedIps: list('OS_BRIDGE_ALLOWED_IPS'),
    trustProxy: proxyTrust(process.env.TRUST_PROXY, nodeEnv === 'production'),
    cookieSecure: bool('COOKIE_SECURE', nodeEnv === 'production'),
    sessionTtlHours: Number(env('SESSION_TTL_HOURS', '12')),
    scryptN: Number(env('SCRYPT_N', nodeEnv === 'test' ? '1024' : '32768')),
    // Release: next to server.js. Repository: from dist/ or from src/core/.
    migrationsDir: dir('MIGRATIONS_DIR', ['migrations', '../../../db/migrations', '../../../../db/migrations']),
    webDir: dir('WEB_DIR', ['web', '../../web/dist', '../../../web/dist']),
    consoleDir: dir('CONSOLE_DIR', ['console', '../../console/dist', '../../../console/dist']),
    // Uploaded files. Production: DATA_DIR, else a data folder beside the server file. Development: var/data at the repository root (not committed).
    dataDir: process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve(here, nodeEnv === 'production' ? 'data' : '../../../../var/data'),
    logLevel: env('LOG_LEVEL', nodeEnv === 'test' ? 'silent' : 'info'),
  };
  return cached;
}

/** Tests change the environment between runs. */
export function resetConfig(): void {
  cached = null;
}
