-- ============================================================================
-- PREVALIDACIÓN BLOQUEANTE: prevalidate_migration_053.sql (SOLO LECTURA)
-- MODULE: Cotizaciones (Propuesta 053 — RBAC Conversiones a Factura y OT)
-- ============================================================================

DO $$
DECLARE
    v_mig50 TEXT;
    v_mig51 TEXT;
    v_mig52 TEXT;
    v_mig53_seq INTEGER;
    v_mod_cot_id INTEGER;
    v_conflicts INTEGER;
    v_roles_match INTEGER;
BEGIN
    IF current_database() NOT IN (
        'bikers_cotizaciones_conversion_rehearsal',
        'bikers_cotizaciones_conversion_final_rehearsal',
        'bikers_cotizaciones_conversion_rollback_check',
        'bikers_dbtest'
    ) THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 053 BLOQUEADA] Base de datos no reconocida: %.', current_database();
    END IF;

    SELECT status INTO v_mig50 FROM admin.schema_migrations WHERE migration_id = '050_modulo_cotizaciones.sql';
    SELECT status INTO v_mig51 FROM admin.schema_migrations WHERE migration_id = '051_rbac_modulo_cotizaciones.sql';
    SELECT status INTO v_mig52 FROM admin.schema_migrations WHERE migration_id = '052_cotizaciones_correo_permisos_y_auditoria.sql';
    IF v_mig50 IS DISTINCT FROM 'APPLIED' OR v_mig51 IS DISTINCT FROM 'APPLIED' OR v_mig52 IS DISTINCT FROM 'APPLIED' THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 053 FALLIDA] Requiere 050, 051 y 052 APPLIED (50=%, 51=%, 52=%).', v_mig50, v_mig51, v_mig52;
    END IF;

    SELECT COUNT(*) INTO v_mig53_seq FROM admin.schema_migrations WHERE sequence_number = 53;
    IF v_mig53_seq > 0 THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 053 FALLIDA] sequence_number 53 ya existe en schema_migrations.';
    END IF;

    SELECT modulo_sistema_id INTO v_mod_cot_id
    FROM admin.modulo_sistema
    WHERE codigo = 'COTIZACIONES' AND estado = 'ACTIVO';
    IF v_mod_cot_id IS NULL THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 053 FALLIDA] Módulo COTIZACIONES ausente o inactivo.';
    END IF;

    SELECT COUNT(*) INTO v_conflicts
    FROM admin.pantalla_sistema
    WHERE UPPER(codigo) IN ('COTIZACIONES_CONVERTIR_FACTURA', 'COTIZACIONES_CONVERTIR_ORDEN')
       OR ruta IN ('/quotes/actions/convert-invoice', '/quotes/actions/convert-work-order');
    IF v_conflicts > 0 THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 053 FALLIDA] Conflicto previo de código/ruta en pantalla_sistema (%).', v_conflicts;
    END IF;

    SELECT COUNT(*) INTO v_roles_match
    FROM admin.rol_funcional
    WHERE estado = 'ACTIVO'
      AND UPPER(TRIM(TRANSLATE(nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) IN (
          'ADMINISTRADOR GENERAL',
          'ADMINISTRADOR DE EMPRESA'
      );
    IF v_roles_match <> 2 THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 053 FALLIDA] Faltan los 2 roles administrativos activos (% detectados).', v_roles_match;
    END IF;

    RAISE NOTICE '[PREVALIDACIÓN 053 OK] Prerrequisitos RBAC verificados.';
END $$;
