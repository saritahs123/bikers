-- ============================================================================
-- PREVALIDACIÓN — PROPUESTA 055: OPTIMIZACIÓN DE ÍNDICES DE COTIZACIONES
-- UBICACIÓN: scripts/proposals/prevalidate_migration_055.sql
-- EJECUCIÓN: Solo lectura; compatible con verificación previa antes de aplicar 055.
-- ============================================================================

DO $$
DECLARE
    v_mig54 TEXT;
    v_mig55 TEXT;
    v_tbl_exists BOOLEAN;
    v_idx_exists BOOLEAN;
    v_col_cnt INT;
BEGIN
    SELECT status INTO v_mig54
    FROM admin.schema_migrations
    WHERE sequence_number = 54 AND status IN ('APPLIED', 'BASELINE');

    IF v_mig54 IS NULL THEN
        RAISE EXCEPTION '[PREVAL 055] Se requiere migración 054 aplicada/baseline previa.';
    END IF;

    SELECT status INTO v_mig55
    FROM admin.schema_migrations
    WHERE sequence_number = 55;

    IF v_mig55 IS NOT NULL THEN
        RAISE EXCEPTION '[PREVAL 055] La secuencia 55 ya figura registrada en admin.schema_migrations (%).', v_mig55;
    END IF;

    SELECT to_regclass('admin.cotizaciones') IS NOT NULL INTO v_tbl_exists;
    IF NOT v_tbl_exists THEN
        RAISE EXCEPTION '[PREVAL 055] No existe la tabla admin.cotizaciones.';
    END IF;

    SELECT COUNT(*)::int INTO v_col_cnt
    FROM information_schema.columns
    WHERE table_schema = 'admin'
      AND table_name = 'cotizaciones'
      AND column_name IN ('empresa_id', 'fecha_creacion', 'cotizacion_id');

    IF v_col_cnt <> 3 THEN
        RAISE EXCEPTION '[PREVAL 055] Columnas esperadas incompletas en admin.cotizaciones (% de 3).', v_col_cnt;
    END IF;

    SELECT EXISTS (
        SELECT 1
        FROM pg_indexes
        WHERE schemaname = 'admin'
          AND tablename = 'cotizaciones'
          AND indexname = 'idx_cotizaciones_empresa_fecha_creacion'
    ) INTO v_idx_exists;

    RAISE NOTICE '[PREVAL 055 OK] Tabla y columnas verificadas. idx_cotizaciones_empresa_fecha_creacion preexistente=%', v_idx_exists;
END $$;
