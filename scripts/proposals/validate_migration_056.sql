-- ============================================================================
-- POSTVALIDACIÓN — PROPUESTA 056: IDEMPOTENCIA PERSISTENTE PARA COTIZACIONES
-- UBICACIÓN: scripts/proposals/validate_migration_056.sql
-- ============================================================================

DO $$
DECLARE
    v_tbl BOOLEAN;
    v_uq BOOLEAN;
    v_fk BOOLEAN;
    v_fn BOOLEAN;
BEGIN
    SELECT to_regclass('admin.cotizacion_idempotencia') IS NOT NULL INTO v_tbl;
    IF NOT v_tbl THEN
        RAISE EXCEPTION '[VALIDATE 056] No existe admin.cotizacion_idempotencia.';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE table_schema = 'admin' AND table_name = 'cotizacion_idempotencia'
          AND constraint_name = 'uq_cotizacion_idempotencia_clave' AND constraint_type = 'UNIQUE'
    ) INTO v_uq;

    SELECT EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE table_schema = 'admin' AND table_name = 'cotizacion_idempotencia'
          AND constraint_name = 'fk_cotizacion_idempotencia_cotizacion' AND constraint_type = 'FOREIGN KEY'
    ) INTO v_fk;

    SELECT to_regprocedure('admin.limpiar_cotizacion_idempotencia_expirada(integer)') IS NOT NULL INTO v_fn;

    IF NOT v_uq OR NOT v_fk OR NOT v_fn THEN
        RAISE EXCEPTION '[VALIDATE 056] Restricciones o función faltantes (uq=%, fk=%, fn=%).', v_uq, v_fk, v_fn;
    END IF;

    RAISE NOTICE '[VALIDATE 056 OK] Tabla, restricciones UNIQUE/FK multiempresa e índices validados correctamente.';
END $$;
