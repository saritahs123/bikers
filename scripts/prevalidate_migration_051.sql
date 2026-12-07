-- ============================================================================
-- SCRIPT DE PREVALIDACIÓN (SOLO LECTURA): prevalidate_migration_051.sql
-- MODULE: Cotizaciones (Pre-Flight previo a migrations/051_rbac_modulo_cotizaciones.sql)
-- ============================================================================

DO $$
DECLARE
    v_cnt INTEGER;
    v_mig50_status TEXT;
    v_mig51_status TEXT;
BEGIN
    SELECT status INTO v_mig50_status FROM admin.schema_migrations WHERE migration_id = '050_modulo_cotizaciones.sql';
    IF v_mig50_status IS DISTINCT FROM 'APPLIED' THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 051 FALLIDA] La migración 050_modulo_cotizaciones.sql debe estar APPLIED (actual: %).', COALESCE(v_mig50_status, 'AUSENTE');
    END IF;

    SELECT status INTO v_mig51_status FROM admin.schema_migrations WHERE migration_id = '051_rbac_modulo_cotizaciones.sql';
    IF v_mig51_status IN ('APPLIED', 'BASELINE') THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 051 FALLIDA] La migración 051 ya figura como %.', v_mig51_status;
    END IF;

    SELECT COUNT(*) INTO v_cnt FROM admin.modulo_sistema WHERE codigo = 'COTIZACIONES';
    IF v_cnt > 0 THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 051 FALLIDA] Ya existe un módulo COTIZACIONES en admin.modulo_sistema.';
    END IF;

    SELECT COUNT(*) INTO v_cnt FROM admin.pantalla_sistema WHERE codigo IN ('COTIZACIONES_CREAR','COTIZACIONES_CONSULTA','COTIZACIONES_REPORTE','COTIZACIONES_DETALLE');
    IF v_cnt > 0 THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 051 FALLIDA] Ya existen % pantalla(s) de COTIZACIONES en admin.pantalla_sistema.', v_cnt;
    END IF;

    RAISE NOTICE '[PREVALIDACIÓN 051 OK] Entorno listo para aplicar 051_rbac_modulo_cotizaciones.sql.';
END $$;

SELECT current_database() AS database_activa,
       (SELECT COUNT(*) FROM admin.rol_funcional) AS roles_totales,
       (SELECT MAX(sequence_number) FROM admin.schema_migrations WHERE status IN ('APPLIED','BASELINE')) AS ultima_migracion;
