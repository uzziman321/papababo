import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

const TRANSIENT_IDLE_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'EPIPE', '57P01', '57P02', '57P03']);

function isTransientIdleDisconnect(err: Error & { code?: string }): boolean {
  if (err.code && TRANSIENT_IDLE_CODES.has(err.code)) {
    return true;
  }
  return /connection terminated|terminating connection|socket hang up/i.test(err.message);
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env['SQL_HOST'],
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      max: 10,
      idleTimeoutMillis: 15_000,
      connectionTimeoutMillis: 20_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
      allowExitOnIdle: true,
    });

    global._postgresPool.on('error', (err: Error & { code?: string }) => {
      if (isTransientIdleDisconnect(err)) {
        // Expected when Cloud SQL closes an idle socket (e.g. scale-to-zero); pg.Pool auto-recycles it.
        console.log('SQL pool recycled an idle connection after database reset.');
        return;
      }
      console.warn('SQL pool idle client warning:', err.message);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });

export async function closePool(): Promise<void> {
  if (global._postgresPool) {
    const activePool = global._postgresPool;
    global._postgresPool = undefined;
    try {
      await activePool.end();
    } catch {
      // Ignore errors while draining on shutdown
    }
  }
}

export interface FormattedDatabaseError {
  isDatabaseError: boolean;
  status: number;
  clientMessage: string;
  logDetail: string;
}

function unwrapRootError(err: unknown): { code?: string; message: string; isDrizzleQuery: boolean } {
  let isDrizzleQuery = false;
  let current: unknown = err;
  let depth = 0;
  let lastCode: string | undefined;
  let lastMessage = '';

  while (current && depth < 6) {
    depth += 1;
    if (current instanceof Error) {
      if (/^Failed query:/i.test(current.message) || current.name === 'DrizzleQueryError') {
        isDrizzleQuery = true;
      }
      const withCode = current as Error & { code?: string; cause?: unknown };
      if (typeof withCode.code === 'string' && withCode.code) {
        lastCode = withCode.code;
      }
      if (!/^Failed query:/i.test(current.message) && current.message) {
        lastMessage = current.message;
      } else if (!lastMessage && current.message) {
        lastMessage = current.message;
      }
      if (withCode.cause && withCode.cause !== current) {
        current = withCode.cause;
        continue;
      }
      break;
    }
    if (typeof current === 'object' && current !== null) {
      const obj = current as { code?: unknown; message?: unknown; cause?: unknown };
      if (typeof obj.code === 'string' && obj.code) {
        lastCode = obj.code;
      }
      if (typeof obj.message === 'string' && obj.message) {
        lastMessage = obj.message;
      }
      if (obj.cause && obj.cause !== current) {
        current = obj.cause;
        continue;
      }
    }
    break;
  }

  return {
    code: lastCode,
    message: lastMessage || (err instanceof Error ? err.message : String(err)),
    isDrizzleQuery,
  };
}

const PG_SCHEMA_MISMATCH_CODES = new Set(['42703', '42P01']);
const PG_AUTH_PERM_CODES = new Set(['28P01', '28000', '42501']);
const PG_TRANSIENT_CODES = new Set([
  '57P01',
  '57P02',
  '57P03',
  '08001',
  '08006',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ENOENT',
]);

export function formatDatabaseError(err: unknown): FormattedDatabaseError {
  const { code, message, isDrizzleQuery } = unwrapRootError(err);
  const looksLikePgError =
    isDrizzleQuery ||
    Boolean(code && (PG_SCHEMA_MISMATCH_CODES.has(code) || PG_AUTH_PERM_CODES.has(code) || PG_TRANSIENT_CODES.has(code))) ||
    /column .* does not exist|relation .* does not exist|connection terminated|timeout exceeded when trying to connect/i.test(
      message,
    );

  const logDetail = code ? `[${code}] ${message}` : message;

  if (!looksLikePgError) {
    return {
      isDatabaseError: false,
      status: 500,
      clientMessage: 'Database query failed. Please try again later.',
      logDetail,
    };
  }

  if (
    (code && PG_SCHEMA_MISMATCH_CODES.has(code)) ||
    /column .* does not exist|relation .* does not exist/i.test(message)
  ) {
    return {
      isDatabaseError: true,
      status: 503,
      clientMessage:
        'The production database schema is out of date (missing phone/Telegram login columns or tables). Please update/sync the Cloud SQL production database schema when publishing the app.',
      logDetail,
    };
  }

  if (
    (code && PG_TRANSIENT_CODES.has(code)) ||
    /connection terminated|terminating connection|timeout exceeded|database system is starting/i.test(
      message,
    )
  ) {
    return {
      isDatabaseError: true,
      status: 503,
      clientMessage:
        'The database is waking up or temporarily unavailable. Please wait a few seconds and try again.',
      logDetail,
    };
  }

  if (code && PG_AUTH_PERM_CODES.has(code)) {
    return {
      isDatabaseError: true,
      status: 500,
      clientMessage:
        'Database authentication or permission error on the server. Please check Cloud SQL configuration and redeploy.',
      logDetail,
    };
  }

  return {
    isDatabaseError: true,
    status: 500,
    clientMessage: 'Database query failed. Please try again in a moment.',
    logDetail,
  };
}

