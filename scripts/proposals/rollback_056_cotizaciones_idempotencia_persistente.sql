-- ============================================================================
-- ROLLBACK PROTEGIDO — PROPUESTA 056: IDEMPOTENCIA PERSISTENTE PARA COTIZACIONES
-- UBICACIÓN: scripts/proposals/rollback_056_cotizaciones_idempotencia_persistente.sql
-- REGLA: Bloquea eliminación si existen registros activos no expirados en la tabla.
-- ============================================================================

DO $$
DECLARE
    v_active_cnt INT := 0;
BEGIN
    IF to_regclass('admin.cotizacion_idempotencia') IS NOT NULL THEN
        SELECT COUNT(*)::int INTO v_active_cnt
        FROM admin.cotizacion_idempotencia
        WHERE expira_en > clock_timestamp();

        IF v_active_cnt > 0 THEN
            RAISE EXCEPTION '[ROLLBACK 056 BLOQUEADO] Existen % claves de idempotencia vigentes. Respalde o depure antes de revertir.', v_active_cnt;
        END IF;
    END IF;
END $$;

DROP FUNCTION IF EXISTS admin.limpiar_cotizacion_idempotencia_expirada(INT);
DROP TABLE IF EXISTS admin.cotizacion_idempotencia;

DELETE FROM admin.schema_migrations
WHERE migration_id = '056_cotizaciones_idempotencia_persistente.sql'
   OR sequence_number = 56;
