import { Pool, PoolConfig, PoolClient, QueryResultRow } from "pg";

const globalForPg = globalThis as typeof globalThis & {
  __bikersPgPool?: Pool;
};

const normalizePem = (value?: string) =>
  value?.replace(/\\n/g, "\n").trim();

export type DatabaseEnvironmentMode =
  | "vercel-production"
  | "vercel-preview"
  | "local-test";

export interface DatabaseEnvironmentPolicy {
  mode: DatabaseEnvironmentMode;
  host: string;
  port: number;
  database: string;
  requireSsl: boolean;
}

const ALLOWED_LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const INHERITED_URL_VARS = [
  "POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL_NON_POOLING",
  "DATABASE_URL_UNPOOLED",
] as const;

function parseDbUrlOrThrow(rawUrl: string, varName: string): { host: string; port: number; database: string } {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`[BLOQUEO CRÍTICO DE SEGURIDAD] Formato inválido en ${varName}.`);
  }
  const host = (url.hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  const port = Number.parseInt(url.port || "5432", 10);
  const database = (url.pathname || "").replace(/^\//, "");
  return { host, port, database };
}

function isProductionDestination(host: string, port: number, database: string): boolean {
  return (
    host.includes("amazonaws.com") ||
    host.includes("bikerrd.com") ||
    port === 6432 ||
    port === 59083 ||
    database === "bikers" ||
    database === "bikers_prod"
  );
}

/**
 * Evaluates and enforces the explicit environment authorization policy before
 * initializing the PostgreSQL pool. Defaults to DENY on ambiguous or contradictory settings.
 * NODE_ENV=production alone NEVER authorizes production DB connections.
 */
export function resolveDatabaseEnvironmentPolicy(
  env: Record<string, string | undefined> = process.env
): DatabaseEnvironmentPolicy {
  const connectionString = env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("[BLOQUEO CRÍTICO DE SEGURIDAD] La variable DATABASE_URL no está configurada.");
  }

  const { host, port, database } = parseDbUrlOrThrow(connectionString, "DATABASE_URL");
  const isVercelFlag = env.VERCEL === "1";
  const vercelEnv = (env.VERCEL_ENV || "").trim().toLowerCase();
  const appEnv = (env.APP_ENV || "").trim().toLowerCase();

  // 1. Bloquear configuraciones ambiguas o contradictorias de Vercel
  if (isVercelFlag && !["production", "preview", "development"].includes(vercelEnv)) {
    throw new Error(
      `[BLOQUEO CRÍTICO DE SEGURIDAD] Configuración ambigua en Vercel: VERCEL=1 con VERCEL_ENV="${vercelEnv || "NO_DEFINIDO"}". Bloqueado por defecto.`
    );
  }

  if (!isVercelFlag && (vercelEnv === "production" || vercelEnv === "preview")) {
    throw new Error(
      `[BLOQUEO CRÍTICO DE SEGURIDAD] Configuración contradictoria: VERCEL_ENV="${vercelEnv}" sin VERCEL="1". Ejecución local bloqueada por defecto.`
    );
  }

  // 2. Autorización explícita para Vercel Cloud (Production / Preview únicamente)
  const isVercelCloud = isVercelFlag && (vercelEnv === "production" || vercelEnv === "preview");
  if (isVercelCloud) {
    if (appEnv === "test") {
      throw new Error(
        `[BLOQUEO CRÍTICO DE SEGURIDAD] Configuración contradictoria: VERCEL_ENV="${vercelEnv}" con APP_ENV="test".`
      );
    }

    if (ALLOWED_LOCAL_HOSTS.has(host) || database === "bikers_dbtest") {
      throw new Error(
        `[BLOQUEO CRÍTICO DE SEGURIDAD] Configuración contradictoria en Vercel (${vercelEnv}): DATABASE_URL apunta a destino local (${host}/${database}).`
      );
    }

    return {
      mode: vercelEnv === "production" ? "vercel-production" : "vercel-preview",
      host,
      port,
      database,
      requireSsl: true,
    };
  }

  // 3. Cualquier ejecución fuera de Vercel Production/Preview (incluye local dev, local build/start, NODE_ENV=production local y vercel dev)
  //    requiere estrictamente APP_ENV="test" y destino exclusivo 127.0.0.1:5432/bikers_dbtest.
  if (appEnv !== "test") {
    throw new Error(
      `[BLOQUEO CRÍTICO DE SEGURIDAD] Ambiente local no autorizado (APP_ENV="${appEnv || "NO_DEFINIDO"}", NODE_ENV="${env.NODE_ENV || "NO_DEFINIDO"}"). NODE_ENV=production por sí solo no autoriza conexiones externas o productivas fuera de Vercel. Ejecute con "npm run dev" o "npm run dev:test" (APP_ENV=test).`
    );
  }

  if (
    !ALLOWED_LOCAL_HOSTS.has(host) ||
    port !== 5432 ||
    database !== "bikers_dbtest" ||
    isProductionDestination(host, port, database)
  ) {
    throw new Error(
      `[BLOQUEO CRÍTICO DE SEGURIDAD] Intento de conexión a destino de producción o no autorizado (${host}:${port}/${database}) en ambiente local. Solo se permite 127.0.0.1:5432/bikers_dbtest con APP_ENV=test.`
    );
  }

  // 4. Bloquear variables heredadas peligrosas (POSTGRES_URL*, PGHOST, PGPORT, PGDATABASE) en entorno local
  for (const key of INHERITED_URL_VARS) {
    const val = env[key];
    if (!val) continue;
    const inherited = parseDbUrlOrThrow(val, key);
    if (
      !ALLOWED_LOCAL_HOSTS.has(inherited.host) ||
      inherited.port !== 5432 ||
      inherited.database !== "bikers_dbtest" ||
      isProductionDestination(inherited.host, inherited.port, inherited.database)
    ) {
      throw new Error(
        `[BLOQUEO CRÍTICO DE SEGURIDAD] Variable heredada ${key} apunta a destino no autorizado (${inherited.host}:${inherited.port}/${inherited.database}) en ambiente local.`
      );
    }
  }

  const pgHost = (env.PGHOST || "").trim().toLowerCase();
  const pgPort = env.PGPORT ? Number.parseInt(env.PGPORT, 10) : 5432;
  const pgDb = (env.PGDATABASE || "").trim();
  if (
    (pgHost && (!ALLOWED_LOCAL_HOSTS.has(pgHost) || pgHost.includes("amazonaws.com") || pgHost.includes("bikerrd.com"))) ||
    (env.PGPORT && pgPort !== 5432) ||
    (pgDb && pgDb !== "bikers_dbtest")
  ) {
    throw new Error(
      `[BLOQUEO CRÍTICO DE SEGURIDAD] Variables PG* heredadas (PGHOST/PGPORT/PGDATABASE) apuntan fuera de 127.0.0.1:5432/bikers_dbtest.`
    );
  }

  return {
    mode: "local-test",
    host,
    port,
    database,
    requireSsl: false,
  };
}

const createPool = (): Pool => {
  const connectionString = process.env.DATABASE_URL as string;
  const policy = resolveDatabaseEnvironmentPolicy(process.env);
  const isTestEnv = policy.mode === "local-test";

  const configuredMax = Number.parseInt(
    process.env.DB_POOL_MAX || (isTestEnv ? "5" : "2"),
    10
  );

  const poolConfig: PoolConfig = {
    connectionString,
    max:
      Number.isInteger(configuredMax) && configuredMax > 0
        ? configuredMax
        : (isTestEnv ? 5 : 2),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: true,
    application_name: isTestEnv
      ? "bikers-test-local-pg18"
      : `bikers-${policy.mode}`,
  };

  const ca = normalizePem(process.env.DATABASE_SSL_CA);
  const certificate = normalizePem(process.env.DATABASE_SSL_CERT);
  const privateKey = normalizePem(process.env.DATABASE_SSL_KEY);

  // En Vercel (Production/Preview), validación SSL estricta obligatoria.
  // En modo test local, la conexión se realiza sin SSL a 127.0.0.1.
  if (policy.requireSsl) {
    poolConfig.ssl = {
      rejectUnauthorized: true,
      ...(ca ? { ca } : {}),
      ...(certificate ? { cert: certificate } : {}),
      ...(privateKey ? { key: privateKey } : {}),
    };
  }

  const pool = new Pool(poolConfig);

  pool.on("error", (error) => {
    console.error("Unexpected PostgreSQL pool error:", {
      code: (error as { code?: string }).code,
      message: error.message,
    });
  });

  return pool;
};

export const getPool = (): Pool => {
  if (!globalForPg.__bikersPgPool) {
    globalForPg.__bikersPgPool = createPool();
  }

  return globalForPg.__bikersPgPool;
};

export const query = async <T = QueryResultRow>(
  sql: string,
  parameters: unknown[] = []
): Promise<T[]> => {
  try {
    const result = await getPool().query(sql, parameters);
    return result.rows as unknown as T[];
  } catch (error: unknown) {
    const databaseError = error as {
      code?: string;
      message?: string;
    };

    console.error("Database Query Error:", {
      code: databaseError.code,
      message: databaseError.message,
    });

    throw error;
  }
};

export async function withTransaction<T>(
  callback: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
