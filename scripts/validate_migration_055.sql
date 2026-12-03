-- ============================================================================
-- POSTVALIDACIÓN — PROPUESTA 055: OPTIMIZACIÓN DE ÍNDICES DE COTIZACIONES
-- UBICACIÓN: scripts/proposals/validate_migration_055.sql
-- ============================================================================

DO $$
DECLARE
    v_idxdef TEXT;
    v_valid BOOLEAN;
    v_ready BOOLEAN;
BEGIN
    SELECT i.indexdef, pg_idx.indisvalid, pg_idx.indisready
    INTO v_idxdef, v_valid, v_ready
    FROM pg_indexes i
    JOIN pg_class c ON c.relname = i.indexname
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = i.schemaname
    JOIN pg_index pg_idx ON pg_idx.indexrelid = c.oid
    WHERE i.schemaname = 'admin'
      AND i.tablename = 'cotizaciones'
      AND i.indexname = 'idx_cotizaciones_empresa_fecha_creacion';

    IF v_idxdef IS NULL THEN
        RAISE EXCEPTION '[VALIDATE 055] Índice idx_cotizaciones_empresa_fecha_creacion no encontrado.';
    END IF;

    IF NOT COALESCE(v_valid, false) OR NOT COALESCE(v_ready, false) THEN
        RAISE EXCEPTION '[VALIDATE 055] El índice existe pero no está válido/listo (valid=%, ready=%).', v_valid, v_ready;
    END IF;

    IF position('empresa_id, fecha_creacion DESC NULLS LAST, cotizacion_id DESC' in v_idxdef) = 0 THEN
        RAISE EXCEPTION '[VALIDATE 055] Definición inesperada del índice: %', v_idxdef;
    END IF;

    RAISE NOTICE '[VALIDATE 055 OK] Índice válido y activo: %', v_idxdef;
END $$;
