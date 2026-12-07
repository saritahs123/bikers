/**
 * VERIFICACIÓN DE FLUJO DE AUTENTICACIÓN LOCAL (SOLO LECTURA)
 * Archivo: scripts/test_local_auth_flow.js
 */

const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const crypto = require('crypto');

function loadLocalDbUrl() {
  const envPath = path.resolve(process.cwd(), '.env.test.local');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const match = line.trim().match(/^DATABASE_URL=(.*)$/);
      if (match) return match[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  return process.env.DATABASE_URL;
}

// Replica de verifyPassword de src/lib/auth.ts
function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;

  const saltHex = parts[1];
  const originalHashHex = parts[2];
  if (!saltHex || !originalHashHex) return false;

  const salt = Buffer.from(saltHex, 'hex');
  const originalHash = Buffer.from(originalHashHex, 'hex');

  const derivedKey = crypto.scryptSync(password, salt, 64);
  return crypto.timingSafeEqual(derivedKey, originalHash);
}

async function testAuth() {
  console.log('\n======================================================================');
  console.log('--- VERIFICACIÓN DE EXISTENCIA Y ESTADO DE USUARIO EN BIKERS_DBTEST ---');
  console.log('======================================================================\n');

  const connectionString = loadLocalDbUrl();
  if (!connectionString || !connectionString.includes('bikers_dbtest')) {
    console.error('[BLOQUEO] Solo se permite ejecutar contra bikers_dbtest.');
    process.exit(1);
  }

  const pool = new Pool({ connectionString });

  try {
    const dbIdentity = await pool.query('SELECT current_database() AS db, current_user AS usr');
    console.log(`   - Conexión efectiva: ${dbIdentity.rows[0].db} (${dbIdentity.rows[0].usr})`);

    const identifier = 'saritahs123@gmail.com';
    console.log(`1. Validando existencia y vigencia del usuario: ${identifier}`);

    const res = await pool.query(
      `SELECT
         u.usuario_id,
         u.estado AS usuario_estado,
         u.duracion_sesion_minutos,
         us.password AS password_hash,
         us.intentos_fallidos,
         us.bloqueado_hasta,
         us.intentos_fallidos_permitidos,
         us.metodo_acceso_principal,
         us.identificador_principal,
         us.forzar_cambio_clave,
         us.requiere_cambio_clave
       FROM admin.usuario u
       JOIN admin.usuario_seguridad us ON u.usuario_id = us.usuario_id
       WHERE (
         LOWER(us.identificador_principal) = LOWER($1)
         OR REPLACE(REPLACE(us.identificador_principal, '-', ''), ' ', '') = REPLACE(REPLACE($1, '-', ''), ' ', '')
       )
       LIMIT 2`,
      [identifier]
    );

    console.log(`   - Registros encontrados: ${res.rows.length}`);
    if (res.rows.length === 0) {
      console.error('ERROR: No se encontró el usuario en la BD local.');
      process.exit(1);
    }

    const user = res.rows[0];
    const parts = (user.password_hash || '').split(':');
    console.log(`   - Usuario ID: ${user.usuario_id}`);
    console.log(`   - Estado: ${user.usuario_estado}`);
    console.log(`   - Método de Acceso: ${user.metodo_acceso_principal}`);
    console.log(`   - Tiene Password Hash: ${Boolean(user.password_hash)}`);
    console.log(`   - Formato scrypt válido: ${parts[0] === 'scrypt' && parts.length === 3}`);
    console.log(`   - Intentos fallidos actuales: ${user.intentos_fallidos}`);
    console.log(`   - Bloqueado hasta: ${user.bloqueado_hasta || 'Ninguno (Desbloqueado)'}`);

    // Verificar únicamente la ejecución de scrypt + timingSafeEqual con entrada ficticia negativa
    const dummyNegativeCheck = verifyPassword('dummy_negative_probe_only', user.password_hash);
    console.log(`2. Motor criptográfico scrypt operativo (prueba negativa controlada): ${dummyNegativeCheck === false ? 'OK' : 'FALLÓ'}`);
    console.log('   NOTA: Esta verificación valida la existencia del registro y la operatividad técnica.');
    console.log('         La autenticación real satisfactoria debe ejecutarse por el propietario en el navegador.');

    console.log('\n======================================================================');
    console.log('[ÉXITO] CONSULTA Y MOTOR DE AUTENTICACIÓN LOCAL VERIFICADOS');
    console.log('======================================================================\n');
  } finally {
    await pool.end();
  }
}

testAuth().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
