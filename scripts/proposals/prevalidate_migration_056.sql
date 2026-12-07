-- ============================================================================
-- PREVALIDACIÓN — PROPUESTA 056: IDEMPOTENCIA PERSISTENTE PARA COTIZACIONES (H-03)
-- UBICACIÓN: scripts/proposals/prevalidate_migration_056.sql
-- ============================================================================

DO $$
DECLARE
    v_mig54 TEXT;
    v_mig56 TEXT;
    v_tbl_exists BOOLEAN;
BEGIN
    SELECT status INTO v_mig54
    FROM admin.schema_migrations
    WHERE sequence_number = 54 AND status IN ('APPLIED', 'BASELINE');

    IF v_mig54 IS NULL THEN
        RAISE EXCEPTION '[PREVAL 056] Se requiere migración 054 aplicada/baseline previa.';
    END IF;

    SELECT status INTO v_mig56
    FROM admin.schema_migrations
    WHERE sequence_number = 56;

    IF v_mig56 IS NOT NULL THEN
        RAISE EXCEPTION '[PREVAL 056] La secuencia 56 ya figura registrada en admin.schema_migrations (%).', v_mig56;
    END IF;

    SELECT to_regclass('admin.cotizacion_idempotencia') IS NOT NULL INTO v_tbl_exists;
    IF v_tbl_exists THEN
        RAISE EXCEPTION '[PREVAL 056] La tabla admin.cotizacion_idempotencia ya existe.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.table_constraints
        WHERE table_schema = 'admin'
          AND table_name = 'cotizaciones'
          AND constraint_name = 'uq_cotizaciones_empresa_id_cotizacion_id'
    ) THEN
        RAISE EXCEPTION '[PREVAL 056] Falta uq_cotizaciones_empresa_id_cotizacion_id en admin.cotizaciones.';
    END IF;

    RAISE NOTICE '[PREVAL 056 OK] Prerrequisitos verificados para crear admin.cotizacion_idempotencia.';
END $$;
