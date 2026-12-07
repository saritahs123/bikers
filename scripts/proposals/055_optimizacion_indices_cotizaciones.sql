-- ============================================================================
-- PROPUESTA — MIGRATION 055 (PENDIENTE DE APROBACIÓN EXPLÍCITA DEL PROPIETARIO)
-- UBICACIÓN ACTUAL: scripts/proposals/055_optimizacion_indices_cotizaciones.sql
-- DESCRIPCIÓN (FASE 09.1):
--   Crea el índice compuesto determinístico:
--     admin.idx_cotizaciones_empresa_fecha_creacion
--     ON admin.cotizaciones (empresa_id, fecha_creacion DESC NULLS LAST, cotizacion_id DESC)
--   para optimizar el listado principal (ORDER BY fecha_creacion DESC NULLS LAST, cotizacion_id DESC),
--   la paginación por clave (keyset), los filtros multiempresa por fecha_creacion
--   y los reportes comerciales sin introducir columnas adicionales ni redundar
--   con idx_cotizaciones_empresa_fecha_emision (fecha_emision es NULL en BORRADOR).
--
-- MODELO TRANSACCIONAL Y ESTRATEGIA DE DESPLIEGUE:
--   1. scripts/db_migrations.js -> migrationCore.js ejecuta cada archivo .sql dentro
--      de un bloque BEGIN...COMMIT. Por restricción de PostgreSQL (SQLSTATE 25001),
--      CREATE INDEX CONCURRENTLY NO puede ejecutarse dentro de un bloque transaccional.
--   2. Este script utiliza CREATE INDEX IF NOT EXISTS estándar (compatible con
--      migrationCore.js). En tablas <= 100k filas su construcción toma < 200 ms.
--   3. Para producción de alto tráfico con cero bloqueo de escrituras (SHARE lock):
--      un DBA puede ejecutar manualmente FUERA de transacción:
--        CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_cotizaciones_empresa_fecha_creacion
--        ON admin.cotizaciones (empresa_id, fecha_creacion DESC NULLS LAST, cotizacion_id DESC);
--      y posteriormente registrar/ejecutar esta migración de forma idempotente
--      (IF NOT EXISTS omitirá la reconstrucción sin bloquear lecturas ni escrituras).
-- ============================================================================

DO $$
DECLARE
    v_mig54 TEXT;
    v_mig55 TEXT;
BEGIN
    SELECT status INTO v_mig54
    FROM admin.schema_migrations
    WHERE sequence_number = 54 AND status IN ('APPLIED', 'BASELINE');

    IF v_mig54 IS NULL THEN
        RAISE EXCEPTION '[BLOQUEO 055] Requiere migración 054 aplicada previamente.';
    END IF;

    SELECT status INTO v_mig55
    FROM admin.schema_migrations
    WHERE sequence_number = 55;

    IF v_mig55 IS NOT NULL THEN
        RAISE EXCEPTION '[BLOQUEO 055] La secuencia 55 ya fue registrada (%).', v_mig55;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_cotizaciones_empresa_fecha_creacion
    ON admin.cotizaciones (empresa_id, fecha_creacion DESC NULLS LAST, cotizacion_id DESC);

COMMENT ON INDEX admin.idx_cotizaciones_empresa_fecha_creacion IS
    'Índice compuesto determinístico para listado paginado, orden estable (fecha_creacion DESC NULLS LAST, cotizacion_id DESC) y reportes multiempresa.';

ANALYZE admin.cotizaciones;
