-- ============================================================================
-- PREVALIDACIÓN BLOQUEANTE: prevalidate_migration_054.sql (SOLO LECTURA)
-- ============================================================================
DO $$
DECLARE
    v_mig50 TEXT;
    v_mig51 TEXT;
    v_mig52 TEXT;
    v_mig53 TEXT;
    v_mig54_seq INTEGER;
    v_conflicts INTEGER;
BEGIN
    IF current_database() NOT IN (
        'bikers_cotizaciones_conversion_rehearsal',
        'bikers_cotizaciones_conversion_final_rehearsal',
        'bikers_cotizaciones_conversion_rollback_check',
        'bikers_dbtest'
    ) THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 054 BLOQUEADA] Base no autorizada: %.', current_database();
    END IF;

    SELECT status INTO v_mig50 FROM admin.schema_migrations WHERE migration_id = '050_modulo_cotizaciones.sql';
    SELECT status INTO v_mig51 FROM admin.schema_migrations WHERE migration_id = '051_rbac_modulo_cotizaciones.sql';
    SELECT status INTO v_mig52 FROM admin.schema_migrations WHERE migration_id = '052_cotizaciones_correo_permisos_y_auditoria.sql';
    SELECT status INTO v_mig53 FROM admin.schema_migrations WHERE sequence_number = 53 AND status = 'APPLIED';
    IF v_mig50 IS DISTINCT FROM 'APPLIED' OR v_mig51 IS DISTINCT FROM 'APPLIED' OR v_mig52 IS DISTINCT FROM 'APPLIED' OR v_mig53 IS DISTINCT FROM 'APPLIED' THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 054 FALLIDA] Requiere 050..053 APPLIED (50=%, 51=%, 52=%, 53=%).', v_mig50, v_mig51, v_mig52, v_mig53;
    END IF;

    SELECT COUNT(*) INTO v_mig54_seq FROM admin.schema_migrations WHERE sequence_number = 54;
    IF v_mig54_seq > 0 THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 054 FALLIDA] sequence_number=54 ya existe en schema_migrations.';
    END IF;

    SELECT COUNT(*) INTO v_conflicts
    FROM information_schema.columns
    WHERE table_schema = 'admin'
      AND (
        (table_name = 'cotizacion_conversion' AND column_name IN ('idempotency_key', 'payload_hash'))
        OR (table_name = 'facturas' AND column_name IN ('origen_cotizacion_id', 'importes_congelados'))
        OR (table_name = 'ordenes_trabajo' AND column_name = 'origen_cotizacion_id')
        OR (table_name IN ('orden_servicios', 'orden_productos') AND column_name IN ('origen_cotizacion', 'cotizacion_detalle_id'))
      );
    IF v_conflicts > 0 THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 054 FALLIDA] Columnas previas en conflicto (%).', v_conflicts;
    END IF;

    RAISE NOTICE '[PREVALIDACIÓN 054 OK] Prerrequisitos estructurales verificados.';
END $$;
