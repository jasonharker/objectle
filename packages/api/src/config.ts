import { resolve } from 'node:path';
import { dayOf } from '@objectle/shared/calendar';

export interface Config {
  signingKey: string;
  launchDate: string;
  contentDir: string;
  /** Postgres connection string for the Result counters, which every replica shares. */
  databaseUrl: string;
  clientDir: string | undefined;
  port: number;
  /** The metrics listener's port, which is not routed publicly. */
  metricsPort: number;
}

type Env = Record<string, string | undefined>;

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} must be set`);
  return value;
}

function tcpPort(env: Env, name: string, fallback: string): number {
  const port = env[name] ?? fallback;
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error(`${name} must be a TCP port number, 1-65535`);
  }
  return Number(port);
}

/**
 * Read the API's configuration from the environment; the signing key is a
 * secret, never a default. OBJECTLE_DATABASE_URL (a postgres:// connection
 * string, carrying a credential) is required: Result counters kept in memory
 * would differ per replica.
 */
export function loadConfig(env: Env): Config {
  const signingKey = required(env, 'OBJECTLE_SIGNING_KEY');
  if (signingKey.length < 32) throw new Error('OBJECTLE_SIGNING_KEY must be at least 32 characters');

  const launchDate = required(env, 'OBJECTLE_LAUNCH_DATE');
  if (dayOf(launchDate) === undefined) throw new Error('OBJECTLE_LAUNCH_DATE must be a YYYY-MM-DD Pacific date');

  const port = tcpPort(env, 'PORT', '8080');
  const metricsPort = tcpPort(env, 'OBJECTLE_METRICS_PORT', '9464');
  if (port === metricsPort) throw new Error(`PORT and OBJECTLE_METRICS_PORT must differ; both are ${port}`);

  return {
    signingKey,
    launchDate,
    contentDir: required(env, 'OBJECTLE_CONTENT_DIR'),
    databaseUrl: required(env, 'OBJECTLE_DATABASE_URL'),
    clientDir: env.OBJECTLE_CLIENT_DIR ? resolve(env.OBJECTLE_CLIENT_DIR) : undefined,
    port,
    metricsPort,
  };
}
