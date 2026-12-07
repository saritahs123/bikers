/**
 * TEST AUTOMATIZADO INTEGRAL DE AISLAMIENTO DE AMBIENTES (SECCIÓN 4)
 * Archivo: scripts/test_isolation_guard.js
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');
const assert = require('assert');

function loadLocalTestDbUrl() {
  const envPath = path.resolve(process.cwd(), '.env.test.local');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const match = line.trim().match(/^DATABASE_URL=(.*)$/);
      if (match) return match[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  throw new Error('Se requiere .env.test.local con DATABASE_URL local para ejecutar las pruebas.');
}

function loadTsModule(relPath) {
  const fullPath = path.resolve(process.cwd(), relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  const mod = { exports: {} };
  const wrapper = new vm.Script(
    `(function(exports, require, module, __filename, __dirname) {\n${transpiled.outputText}\n})`,
    { filename: fullPath }
  );
  const fn = wrapper.runInThisContext();
  fn(mod.exports, require, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

function runValidatorCheck(name, envOverrides, expectBlock, expectedPattern) {
  process.stdout.write(`  [Pre-flight] ${name} ... `);
  try {
    const output = execSync('node scripts/validate_local_db.js', {
      env: { ...process.env, ...envOverrides },
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe']
    });
    if (expectBlock) {
      console.error(`FALLÓ (No bloqueó).\n${output}`);
      return false;
    }
    if (expectedPattern && !output.includes(expectedPattern)) {
      console.error(`FALLÓ (Patrón ausente: ${expectedPattern}).`);
      return false;
    }
    console.log('PASÓ');
    return true;
  } catch (err) {
    const output = (err.stdout || '') + (err.stderr || '');
    if (!expectBlock) {
      console.error(`FALLÓ (Bloqueo inesperado).\n${output}`);
      return false;
    }
    if (expectedPattern && !output.includes(expectedPattern)) {
      console.error(`FALLÓ (Mensaje no esperado).\n${output}`);
      return false;
    }
    console.log('PASÓ (Bloqueado)');
    return true;
  }
}

function testRuntimePolicy(resolvePolicy, name, env, expectError, expectedProps = {}) {
  process.stdout.write(`  [Runtime db.ts] ${name} ... `);
  try {
    const result = resolvePolicy(env);
    if (expectError) {
      console.error(`FALLÓ (Debió lanzar error, devolvió ${JSON.stringify(result)})`);
      return false;
    }
    for (const [k, v] of Object.entries(expectedProps)) {
      assert.strictEqual(result[k], v, `Esperado ${k}=${v}, obtenido ${result[k]}`);
    }
    console.log(`PASÓ (${result.mode}, SSL=${result.requireSsl})`);
    return true;
  } catch (err) {
    if (!expectError) {
      console.error(`FALLÓ (Error inesperado: ${err.message})`);
      return false;
    }
    if (expectedProps.messageIncludes && !err.message.includes(expectedProps.messageIncludes)) {
      console.error(`FALLÓ (Mensaje "${err.message}" no contiene "${expectedProps.messageIncludes}")`);
      return false;
    }
    console.log('PASÓ (Bloqueado por defecto)');
    return true;
  }
}

async function testExternalMocks() {
  console.log('\n[BLOQUE 3] Verificación de Bloqueo de Integraciones Externas en Local:');
  const prevEnv = { ...process.env };
  process.env.APP_ENV = 'test';
  process.env.DISABLE_EXTERNAL_SERVICES = 'true';
  process.env.ENABLE_SMS = 'false';
  process.env.ENABLE_EMAIL = 'false';
  process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';

  let ok = true;
  try {
    const emailMod = loadTsModule('src/lib/email.ts');
    const sesClient = emailMod.getSESClient();
    const emailRes = await sesClient.send({ input: {} });
    assert.ok(String(emailRes.MessageId).startsWith('mock-email-'), 'SES debe retornar mock-email-*');
    console.log(`  [Integración SES] Interceptado correctamente (${emailRes.MessageId})`);

    const smsMod = loadTsModule('src/lib/notifications/textBeeSmsService.ts');
    const smsRes = await smsMod.sendTextBeeSms({ recipient: '8090000000', message: 'Test' });
    assert.strictEqual(smsRes.success, true);
    assert.ok(String(smsRes.smsBatchId).startsWith('mock-batch-'), 'TextBee debe retornar mock-batch-*');
    console.log(`  [Integración TextBee SMS] Interceptado correctamente (${smsRes.smsBatchId})`);

    const s3Mod = loadTsModule('src/lib/storage/s3.ts');
    const uploadRes = await s3Mod.getPresignedUploadUrl({ key: 'development/1/taller/orden/1/test.jpg', contentType: 'image/jpeg' });
    assert.ok(uploadRes.uploadUrl.includes('/api/mock-storage/upload'), 'S3 upload debe usar mock-storage');
    const delRes = await s3Mod.deleteS3Object('development/1/taller/orden/1/test.jpg');
    assert.strictEqual(delRes, true);
    console.log(`  [Integración AWS S3] Interceptado correctamente (${uploadRes.uploadUrl})`);
  } catch (err) {
    console.error('  FALLÓ bloqueo de integraciones externas:', err);
    ok = false;
  } finally {
    process.env = prevEnv;
  }
  return ok;
}

function testNextDirectEnvPrecedence() {
  process.stdout.write('  [Precedencia Next.js] Validación .env.local en ejecución directa next dev ... ');
  const envLocal = fs.readFileSync(path.resolve(process.cwd(), '.env.local'), 'utf8');
  const hasTestAppEnv = /^APP_ENV=test$/m.test(envLocal);
  const hasLocalDb = /^DATABASE_URL=postgresql:\/\/bikers_test:[^@]+@127\.0\.0\.1:5432\/bikers_dbtest/m.test(envLocal);
  const hasProdHost = envLocal.includes('db.bikerrd.com') || envLocal.includes('amazonaws.com');
  if (hasTestAppEnv && hasLocalDb && !hasProdHost) {
    console.log('PASÓ (.env.local apunta exclusivamente a 127.0.0.1:5432/bikers_dbtest con APP_ENV=test)');
    return true;
  }
  console.error('FALLÓ (.env.local contiene configuración insegura)');
  return false;
}

async function main() {
  console.log('\n======================================================================');
  console.log('--- BATERÍA COMPLETA DE PRUEBAS DE AISLAMIENTO (SECCIÓN 4) ---');
  console.log('======================================================================\n');

  const localDbUrl = loadLocalTestDbUrl();
  let allPassed = true;

  console.log('[BLOQUE 1] Validación Pre-Flight (validate_local_db.js & package.json):');
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.strictEqual(pkg.scripts.dev, 'node scripts/start_test_server.js', 'npm run dev debe usar start_test_server.js');
  assert.strictEqual(pkg.scripts['dev:test'], 'node scripts/start_test_server.js', 'npm run dev:test debe usar start_test_server.js');
  console.log('  [package.json] Scripts "dev" y "dev:test" unificados hacia start_test_server.js ... PASÓ');

  allPassed = testNextDirectEnvPrecedence() && allPassed;

  allPassed = runValidatorCheck(
    'Configuración local legítima (127.0.0.1:5432/bikers_dbtest, APP_ENV=test)',
    { APP_ENV: 'test', DATABASE_URL: localDbUrl, VERCEL: '', VERCEL_ENV: '' },
    false,
    'current_database() confirmado: bikers_dbtest'
  ) && allPassed;

  allPassed = runValidatorCheck(
    'Bloqueo DATABASE_URL productiva (db.bikerrd.com:6432)',
    { APP_ENV: 'test', DATABASE_URL: 'postgresql://biker:dummy@db.bikerrd.com:6432/bikers?sslmode=verify-full' },
    true,
    '[BLOQUEO CRÍTICO DE SEGURIDAD]'
  ) && allPassed;

  allPassed = runValidatorCheck(
    'Bloqueo host AWS RDS (amazonaws.com)',
    { APP_ENV: 'test', DATABASE_URL: 'postgresql://biker:dummy@mydb.us-east-1.rds.amazonaws.com:5432/bikers' },
    true,
    '[BLOQUEO CRÍTICO DE SEGURIDAD]'
  ) && allPassed;

  allPassed = runValidatorCheck(
    'Bloqueo variable POSTGRES_URL heredada apuntando a producción',
    {
      APP_ENV: 'test',
      DATABASE_URL: localDbUrl,
      POSTGRES_URL: 'postgresql://biker:dummy@db.bikerrd.com:6432/bikers'
    },
    true,
    'Variable heredada POSTGRES_URL apunta a destino no autorizado'
  ) && allPassed;

  allPassed = runValidatorCheck(
    'Bloqueo APP_ENV inválido (APP_ENV=development)',
    { APP_ENV: 'development', DATABASE_URL: localDbUrl },
    true,
    '[BLOQUEO DE SEGURIDAD] Variable APP_ENV'
  ) && allPassed;

  console.log('\n[BLOQUE 2] Validación Política Explícita en Runtime (src/lib/db.ts):');
  const dbMod = loadTsModule('src/lib/db.ts');
  const resolvePolicy = dbMod.resolveDatabaseEnvironmentPolicy;

  allPassed = testRuntimePolicy(resolvePolicy, 'Local dev legítimo (APP_ENV=test, 127.0.0.1)', {
    NODE_ENV: 'development',
    APP_ENV: 'test',
    DATABASE_URL: 'postgresql://bikers_test:dummy@127.0.0.1:5432/bikers_dbtest?sslmode=disable',
  }, false, { mode: 'local-test', requireSsl: false }) && allPassed;

  allPassed = testRuntimePolicy(resolvePolicy, 'Local npm run build/start con APP_ENV=test + bikers_dbtest (DEBE PERMITIR LOCAL)', {
    NODE_ENV: 'production',
    APP_ENV: 'test',
    DATABASE_URL: 'postgresql://bikers_test:dummy@127.0.0.1:5432/bikers_dbtest?sslmode=disable',
  }, false, { mode: 'local-test', requireSsl: false }) && allPassed;

  allPassed = testRuntimePolicy(resolvePolicy, 'Local con NODE_ENV=production sin Vercel (DEBE BLOQUEAR)', {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://biker:dummy@db.bikerrd.com:6432/bikers?sslmode=verify-full',
  }, true, { messageIncludes: 'NODE_ENV=production por sí solo no autoriza' }) && allPassed;

  allPassed = testRuntimePolicy(resolvePolicy, 'Local con NODE_ENV=production + APP_ENV=production sin Vercel (DEBE BLOQUEAR)', {
    NODE_ENV: 'production',
    APP_ENV: 'production',
    DATABASE_URL: 'postgresql://biker:dummy@db.bikerrd.com:6432/bikers?sslmode=verify-full',
  }, true, { messageIncludes: 'Ambiente local no autorizado' }) && allPassed;

  allPassed = testRuntimePolicy(resolvePolicy, 'Local con DATABASE_URL productiva + APP_ENV=test (DEBE BLOQUEAR)', {
    NODE_ENV: 'development',
    APP_ENV: 'test',
    DATABASE_URL: 'postgresql://biker:dummy@db.bikerrd.com:6432/bikers?sslmode=verify-full',
  }, true, { messageIncludes: 'destino de producción o no autorizado' }) && allPassed;

  allPassed = testRuntimePolicy(resolvePolicy, 'Local con POSTGRES_URL heredada productiva (DEBE BLOQUEAR)', {
    NODE_ENV: 'development',
    APP_ENV: 'test',
    DATABASE_URL: 'postgresql://bikers_test:dummy@127.0.0.1:5432/bikers_dbtest',
    POSTGRES_URL: 'postgresql://biker:dummy@db.bikerrd.com:6432/bikers',
  }, true, { messageIncludes: 'Variable heredada POSTGRES_URL' }) && allPassed;

  allPassed = testRuntimePolicy(resolvePolicy, 'Ejecución con APP_ENV ausente en desarrollo (DEBE BLOQUEAR)', {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://bikers_test:dummy@127.0.0.1:5432/bikers_dbtest',
  }, true, { messageIncludes: 'APP_ENV="NO_DEFINIDO"' }) && allPassed;

  allPassed = testRuntimePolicy(resolvePolicy, 'Contradicción: VERCEL=1 sin VERCEL_ENV válido (DEBE BLOQUEAR)', {
    VERCEL: '1',
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://biker:dummy@db.bikerrd.com:6432/bikers',
  }, true, { messageIncludes: 'Configuración ambigua en Vercel' }) && allPassed;

  allPassed = testRuntimePolicy(resolvePolicy, 'Contradicción: VERCEL_ENV=production sin VERCEL=1 (DEBE BLOQUEAR)', {
    VERCEL_ENV: 'production',
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://biker:dummy@db.bikerrd.com:6432/bikers',
  }, true, { messageIncludes: 'Configuración contradictoria' }) && allPassed;

  allPassed = testRuntimePolicy(resolvePolicy, 'Contradicción: VERCEL=1 + VERCEL_ENV=production + APP_ENV=test (DEBE BLOQUEAR)', {
    VERCEL: '1',
    VERCEL_ENV: 'production',
    APP_ENV: 'test',
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://biker:dummy@db.bikerrd.com:6432/bikers',
  }, true, { messageIncludes: 'VERCEL_ENV="production" con APP_ENV="test"' }) && allPassed;

  allPassed = testRuntimePolicy(resolvePolicy, 'Vercel Development (vercel dev) con URL productiva (DEBE BLOQUEAR)', {
    VERCEL: '1',
    VERCEL_ENV: 'development',
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://biker:dummy@db.bikerrd.com:6432/bikers',
  }, true) && allPassed;

  allPassed = testRuntimePolicy(resolvePolicy, 'Vercel Production legítimo (DEBE AUTORIZAR con SSL estricto)', {
    VERCEL: '1',
    VERCEL_ENV: 'production',
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://biker:dummy@db.bikerrd.com:6432/bikers?sslmode=verify-full',
  }, false, { mode: 'vercel-production', requireSsl: true, host: 'db.bikerrd.com', port: 6432 }) && allPassed;

  allPassed = testRuntimePolicy(resolvePolicy, 'Vercel Preview legítimo (DEBE AUTORIZAR con SSL estricto)', {
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://biker:dummy@db.bikerrd.com:6432/bikers?sslmode=verify-full',
  }, false, { mode: 'vercel-preview', requireSsl: true, host: 'db.bikerrd.com', port: 6432 }) && allPassed;

  allPassed = (await testExternalMocks()) && allPassed;

  console.log('\n======================================================================');
  if (allPassed) {
    console.log('[RESULTADO FINAL] TODAS LAS PRUEBAS DE AISLAMIENTO Y POLÍTICA PASARON (100%).');
  } else {
    console.error('[RESULTADO FINAL] FALLARON ALGUNAS PRUEBAS.');
    process.exit(1);
  }
  console.log('======================================================================\n');
}

main().catch((err) => {
  console.error('Error fatal en test:', err);
  process.exit(1);
});
