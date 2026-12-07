/**
 * VALIDACIÓN ESTRICTA DE BASE DE DATOS LOCAL DE PRUEBAS (POSTGRESQL 18)
 * Archivo: scripts/validate_local_db.js
 * Proyecto: Ride Lab — Bikers' Fort Core
 *
 * Propósito:
 * Garantizar que el entorno local de desarrollo y pruebas apunte única y exclusivamente
 * a la instancia local PostgreSQL 18 (127.0.0.1:5432 / bikers_dbtest) y que el esquema 'admin'
 * esté íntegro antes de permitir que la aplicación se inicie.
 *
 * Bloquea de inmediato si detecta AWS RDS, PgBouncer (6432), túneles o hosts no locales.
 */

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

// Función auxiliar para cargar variables desde .env.test.local o .env.local si no están en process.env
function loadTestEnv() {
  const envTestPath = path.resolve(process.cwd(), '.env.test.local');
  const envLocalPath = path.resolve(process.cwd(), '.env.local');

  const targetPath = fs.existsSync(envTestPath) ? envTestPath : (fs.existsSync(envLocalPath) ? envLocalPath : null);

  if (targetPath) {
    const lines = fs.readFileSync(targetPath, 'utf8').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const match = trimmed.match(/^([A-Za-z0-9_]+)=(.*)$/);
      if (match) {
        const key = match[1];
        let val = match[2].trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (!process.env[key]) {
          process.env[key] = val;
        }
      }
    }
  }
}

async function validateLocalDatabase() {
  loadTestEnv();

  console.log('\n======================================================================');
  console.log('--- VALIDACIÓN DE SEGURIDAD: AISLAMIENTO DE AMBIENTE LOCAL ---');
  console.log('======================================================================\n');

  // 1. Validar presencia de APP_ENV
  const appEnv = process.env.APP_ENV;
  if (appEnv !== 'test') {
    console.error('**********************************************************************');
    console.error(`[BLOQUEO DE SEGURIDAD] Variable APP_ENV inválida o ausente: "${appEnv || 'NO_DEFINIDA'}".`);
    console.error('El desarrollo local debe ejecutarse estrictamente con APP_ENV="test".');
    console.error('Asegúrese de definir APP_ENV=test en .env.local o .env.test.local.');
    console.error('**********************************************************************\n');
    process.exit(1);
  }

  // 2. Validar presencia de DATABASE_URL y ausencia de variables heredadas peligrosas
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('[BLOQUEO CRÍTICO] La variable DATABASE_URL no está configurada.');
    process.exit(1);
  }

  const inheritedUrlVars = [
    'POSTGRES_URL',
    'POSTGRES_PRISMA_URL',
    'POSTGRES_URL_NON_POOLING',
    'DATABASE_URL_UNPOOLED'
  ];
  for (const varName of inheritedUrlVars) {
    const val = process.env[varName];
    if (val) {
      let inheritedUrl;
      try {
        inheritedUrl = new URL(val);
      } catch {
        console.error(`[BLOQUEO CRÍTICO DE SEGURIDAD] Variable heredada ${varName} tiene formato inválido.`);
        process.exit(1);
      }
      const inhHost = (inheritedUrl.hostname || '').toLowerCase();
      const inhPort = parseInt(inheritedUrl.port || '5432', 10);
      const inhDb = (inheritedUrl.pathname || '').replace(/^\//, '');
      if (
        !['127.0.0.1', 'localhost', '::1'].includes(inhHost) ||
        inhPort !== 5432 ||
        inhDb !== 'bikers_dbtest' ||
        inhHost.includes('amazonaws.com') ||
        inhHost.includes('bikerrd.com')
      ) {
        console.error(`[BLOQUEO CRÍTICO DE SEGURIDAD] Variable heredada ${varName} apunta a destino no autorizado (${inhHost}:${inhPort}/${inhDb}).`);
        process.exit(1);
      }
    }
  }

  if (process.env.VERCEL === '1' || process.env.VERCEL_ENV === 'production' || process.env.VERCEL_ENV === 'preview') {
    console.error(`[BLOQUEO CRÍTICO DE SEGURIDAD] Configuración contradictoria detectada (VERCEL=${process.env.VERCEL}, VERCEL_ENV=${process.env.VERCEL_ENV}) en ambiente local.`);
    process.exit(1);
  }

  // 3. Análisis estricto de URL sin exponer credenciales
  let urlObj;
  try {
    urlObj = new URL(connectionString);
  } catch (err) {
    console.error('[BLOQUEO CRÍTICO] Formato inválido en DATABASE_URL.');
    process.exit(1);
  }

  const hostname = (urlObj.hostname || '').toLowerCase();
  const port = parseInt(urlObj.port || '5432', 10);
  const dbName = (urlObj.pathname || '').replace(/^\//, '');
  const username = decodeURIComponent(urlObj.username || '');

  // 4. DETECCIÓN PREVENTIVA DE PRODUCCIÓN (AWS RDS / PgBouncer / Túneles)
  if (
    hostname.includes('amazonaws.com') ||
    hostname.includes('bikerrd.com') ||
    port === 6432 ||
    port === 59083 ||
    dbName === 'bikers' ||
    dbName === 'bikers_prod'
  ) {
    console.error('\n**********************************************************************');
    console.error('[BLOQUEO CRÍTICO DE SEGURIDAD] ¡DETECCIÓN DE CONFIGURACIÓN DE PRODUCCIÓN!');
    console.error('**********************************************************************');
    console.error('Se detectó un intento de conexión hacia la infraestructura de producción:');
    console.error(`   - Host detectado:   ${hostname}`);
    console.error(`   - Puerto detectado: ${port}`);
    console.error(`   - BD detectada:     ${dbName}`);
    console.error('\nPor directiva estricta de seguridad, el desarrollo local NUNCA debe conectarse');
    console.error('a la base de datos de producción (AWS RDS / PgBouncer).');
    console.error('El inicio del servidor ha sido cancelado preventivamente.\n');
    console.error('Solución: Configure .env.local con la base de datos de pruebas local:');
    console.error('   DATABASE_URL=postgresql://bikers_test:[PASSWORD]@127.0.0.1:5432/bikers_dbtest?sslmode=disable');
    console.error('   APP_ENV=test');
    console.error('**********************************************************************\n');
    process.exit(1);
  }

  // 5. Validaciones de destino local
  const allowedHosts = ['127.0.0.1', 'localhost', '::1'];
  if (!allowedHosts.includes(hostname)) {
    console.error(`[BLOQUEO DE SEGURIDAD] Host no permitido para desarrollo local: "${hostname}".`);
    console.error('El ambiente local solo puede conectarse a 127.0.0.1 o localhost.\n');
    process.exit(1);
  }

  if (port !== 5432) {
    console.error(`[BLOQUEO DE SEGURIDAD] Puerto no autorizado para desarrollo local: ${port}.`);
    console.error('PostgreSQL local debe usar exclusivamente el puerto estándar 5432.\n');
    process.exit(1);
  }

  if (dbName !== 'bikers_dbtest') {
    console.error(`[BLOQUEO DE SEGURIDAD] Base de datos no autorizada: "${dbName}".`);
    console.error('El ambiente local DEBE apuntar exclusivamente a "bikers_dbtest".\n');
    process.exit(1);
  }

  // 6. Mostrar en consola los parámetros verificados SIN exponer credenciales
  console.log('[CONFIGURACIÓN DE AMBIENTE VERIFICADA]');
  console.log(`   - Ambiente (APP_ENV): ${appEnv}`);
  console.log(`   - Host:               ${hostname} (Local seguro)`);
  console.log(`   - Puerto:             ${port}`);
  console.log(`   - Base de Datos:      ${dbName}`);
  console.log(`   - Usuario BD:         ${username}`);

  // 7. Conexión efectiva a PostgreSQL local
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 5000,
    ssl: false
  });

  try {
    await client.connect();
    console.log('[OK] Conexión establecida con el motor PostgreSQL local.');

    // 8. Validar versión del motor
    const verRes = await client.query('SELECT version()');
    const versionStr = verRes.rows[0]?.version || '';
    console.log(`[INFO] Versión del Servidor: ${versionStr.split(',')[0]}`);

    // 9. Validar mediante consulta SELECT current_database() que la conexión efectiva es bikers_dbtest
    const identityRes = await client.query('SELECT current_database() AS db, current_user AS usr');
    const currentDb = identityRes.rows[0]?.db;
    const currentUser = identityRes.rows[0]?.usr;

    if (currentDb !== 'bikers_dbtest') {
      console.error(`[BLOQUEO CRÍTICO] current_database() retornó "${currentDb}" en lugar de "bikers_dbtest".`);
      await client.end();
      process.exit(1);
    }
    console.log(`[OK] current_database() confirmado: ${currentDb}`);
    console.log(`[OK] current_user confirmado:       ${currentUser}`);

    // 10. Validar existencia del esquema 'admin'
    const schRes = await client.query(
      "SELECT schema_name FROM information_schema.schemata WHERE schema_name = 'admin'"
    );
    if (!schRes.rows || schRes.rows.length === 0) {
      console.error('[BLOQUEO CRÍTICO] El esquema "admin" no existe en la base bikers_dbtest.');
      await client.end();
      process.exit(1);
    }
    console.log('[OK] Esquema "admin" confirmado.');

    // 11. Validar tablas en admin
    const tablesRes = await client.query(
      "SELECT count(*) AS total FROM information_schema.tables WHERE table_schema = 'admin'"
    );
    const tableCount = parseInt(tablesRes.rows[0]?.total || '0', 10);
    console.log(`[OK] Tablas activas en esquema "admin": ${tableCount} tablas.`);

    // 12. Validar empresas configuradas
    const empRes = await client.query("SELECT * FROM admin.empresa ORDER BY empresa_id");
    console.log('\n[INFO] Empresas configuradas en la base local:');
    for (const emp of empRes.rows) {
      const name = emp.nombre_empresa || emp.nombre_comercial || emp.nombre || emp.razon_social || `Empresa #${emp.empresa_id}`;
      const rnc = emp.rnc || emp.identificacion_fiscal || 'N/A';
      console.log(`   - ID ${emp.empresa_id}: ${name} (RNC: ${rnc})`);
    }

    await client.end();

    console.log('\n======================================================================');
    console.log('[ÉXITO] AISLAMIENTO LOCAL CONFIRMADO: LISTO PARA INICIAR NEXT.JS');
    console.log('======================================================================\n');
    return true;
  } catch (connErr) {
    console.error('\n[ERROR DE CONEXIÓN A POSTGRESQL LOCAL]:', connErr.message);
    console.error('Verifique que el servicio PostgreSQL local esté activo en el puerto 5432 y que');
    console.error('las credenciales locales sean válidas.\n');
    try { await client.end(); } catch {}
    process.exit(1);
  }
}

if (require.main === module) {
  validateLocalDatabase();
}

module.exports = { validateLocalDatabase };
