import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { loadConfig } from '../src/config.ts';

const env = {
  OBJECTLE_SIGNING_KEY: 'a-signing-key-from-the-secret-store',
  OBJECTLE_LAUNCH_DATE: '2027-03-01',
  OBJECTLE_CONTENT_DIR: '/content',
  OBJECTLE_DATABASE_URL: 'postgres://objectle@db.example/objectle',
};

/** The environment without `name`. */
const without = (name: keyof typeof env) => Object.fromEntries(Object.entries(env).filter(([key]) => key !== name));

describe('Configuration', () => {
  test('takes the signing key and Launch Date from the environment', () => {
    const config = loadConfig(env);
    expect(config.signingKey).toBe(env.OBJECTLE_SIGNING_KEY);
    expect(config.launchDate).toBe('2027-03-01');
    expect(config.contentDir).toBe('/content');
  });

  test('refuses to start without a signing key', () => {
    expect(() => loadConfig(without('OBJECTLE_SIGNING_KEY'))).toThrow(/OBJECTLE_SIGNING_KEY/);
  });

  test('refuses a signing key shorter than 32 characters', () => {
    expect(() => loadConfig({ ...env, OBJECTLE_SIGNING_KEY: 'short' })).toThrow(/OBJECTLE_SIGNING_KEY/);
  });

  test('refuses to start without a valid Launch Date', () => {
    expect(() => loadConfig(without('OBJECTLE_LAUNCH_DATE'))).toThrow(/OBJECTLE_LAUNCH_DATE/);
    expect(() => loadConfig({ ...env, OBJECTLE_LAUNCH_DATE: '1 March 2027' })).toThrow(/OBJECTLE_LAUNCH_DATE/);
  });

  test.each(['2027-02-30', '2027-02-29', '2027-13-01', '2027-04-31', '2027-00-10'])(
    'refuses a Launch Date that is not a calendar date (%s)',
    (launchDate) => {
      expect(() => loadConfig({ ...env, OBJECTLE_LAUNCH_DATE: launchDate })).toThrow(/OBJECTLE_LAUNCH_DATE/);
    },
  );

  test('accepts a leap day as the Launch Date', () => {
    expect(loadConfig({ ...env, OBJECTLE_LAUNCH_DATE: '2028-02-29' }).launchDate).toBe('2028-02-29');
  });

  test('refuses to start without a content directory', () => {
    expect(() => loadConfig(without('OBJECTLE_CONTENT_DIR'))).toThrow(/OBJECTLE_CONTENT_DIR/);
  });

  test('takes the Result counters’ Postgres connection string from the environment', () => {
    expect(loadConfig(env).databaseUrl).toBe(env.OBJECTLE_DATABASE_URL);
  });

  test('refuses to start without a Postgres connection string, rather than keep Result counters per replica', () => {
    expect(() => loadConfig(without('OBJECTLE_DATABASE_URL'))).toThrow(/OBJECTLE_DATABASE_URL/);
  });

  test('listens on PORT, 8080 by default, and serves the client from OBJECTLE_CLIENT_DIR if set', () => {
    expect(loadConfig(env)).toMatchObject({ port: 8080, clientDir: undefined });
    expect(loadConfig({ ...env, PORT: '3000', OBJECTLE_CLIENT_DIR: '/client' })).toMatchObject({
      port: 3000,
      clientDir: '/client',
    });
  });

  test.each(['', ' ', '8080.5', '80a', '0x50', '-1', '0', '65536', '1e3'])(
    'refuses a PORT that is not a TCP port (%j)',
    (port) => {
      expect(() => loadConfig({ ...env, PORT: port })).toThrow(/PORT/);
    },
  );

  test('serves metrics on OBJECTLE_METRICS_PORT, 9464 by default', () => {
    expect(loadConfig(env).metricsPort).toBe(9464);
    expect(loadConfig({ ...env, OBJECTLE_METRICS_PORT: '9100' }).metricsPort).toBe(9100);
  });

  test.each(['', '80a', '0', '65536'])('refuses an OBJECTLE_METRICS_PORT that is not a TCP port (%j)', (port) => {
    expect(() => loadConfig({ ...env, OBJECTLE_METRICS_PORT: port })).toThrow(/OBJECTLE_METRICS_PORT/);
  });

  test('refuses a PORT equal to OBJECTLE_METRICS_PORT', () => {
    expect(() => loadConfig({ ...env, PORT: '9100', OBJECTLE_METRICS_PORT: '9100' })).toThrow(/OBJECTLE_METRICS_PORT/);
    expect(() => loadConfig({ ...env, PORT: '9464' })).toThrow(/PORT/);
  });

  test('resolves a relative client directory against the working directory', () => {
    expect(loadConfig({ ...env, OBJECTLE_CLIENT_DIR: 'packages/client/dist' }).clientDir).toBe(
      resolve('packages/client/dist'),
    );
  });
});
