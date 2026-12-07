-- ============================================================================
-- SCRIPT DE VALIDACIÓN POST-MIGRACIÓN BLOQUEANTE: validate_migration_051.sql
-- MODULE: Cotizaciones (Verificación integral RBAC — Fase 03)
-- ============================================================================

DO $$
DECLARE
    v_mod_cot_id INTEGER;
    v_orden_taller INTEGER;
    v_orden_cot INTEGER;
    v_orden_fac INTEGER;
    v_cnt INTEGER;
    v_roles_cnt INTEGER;
    v_mig51_status TEXT;
BEGIN
    SELECT modulo_sistema_id, orden INTO v_mod_cot_id, v_orden_cot
    FROM admin.modulo_sistema WHERE codigo = 'COTIZACIONES' AND estado = 'ACTIVO';
    IF v_mod_cot_id IS NULL THEN
        RAISE EXCEPTION '[VALIDACIÓN 051 FALLIDA] Módulo COTIZACIONES no existe o está inactivo.';
    END IF;

    SELECT orden INTO v_orden_taller FROM admin.modulo_sistema WHERE codigo = 'TALLER';
    SELECT orden INTO v_orden_fac FROM admin.modulo_sistema WHERE codigo = 'FACTURACION';
    IF NOT (v_orden_taller < v_orden_cot AND v_orden_cot < v_orden_fac) THEN
        RAISE EXCEPTION '[VALIDACIÓN 051 FALLIDA] Posición incorrecta: TALLER(%), COTIZACIONES(%), FACTURACION(%).', v_orden_taller, v_orden_cot, v_orden_fac;
    END IF;

    SELECT COUNT(*) INTO v_cnt
    FROM admin.pantalla_sistema
    WHERE modulo_sistema_id = v_mod_cot_id
      AND activo = true
      AND codigo IN ('COTIZACIONES_CREAR','COTIZACIONES_CONSULTA','COTIZACIONES_REPORTE','COTIZACIONES_DETALLE');
    IF v_cnt <> 4 THEN
        RAISE EXCEPTION '[VALIDACIÓN 051 FALLIDA] Se esperaban 4 pantallas activas para COTIZACIONES; encontradas: %.', v_cnt;
    END IF;

    SELECT COUNT(*) INTO v_roles_cnt FROM admin.rol_funcional;
    SELECT COUNT(*) INTO v_cnt FROM admin.matriz_acceso_rol WHERE modulo_sistema_id = v_mod_cot_id;
    IF v_cnt <> v_roles_cnt THEN
        RAISE EXCEPTION '[VALIDACIÓN 051 FALLIDA] Cobertura incompleta en matriz_acceso_rol (% de % roles).', v_cnt, v_roles_cnt;
    END IF;

    SELECT COUNT(*) INTO v_cnt
    FROM admin.matriz_acceso_pantalla mp
    JOIN admin.pantalla_sistema ps ON ps.pantalla_id = mp.pantalla_id
    WHERE ps.modulo_sistema_id = v_mod_cot_id;
    IF v_cnt <> v_roles_cnt * 4 THEN
        RAISE EXCEPTION '[VALIDACIÓN 051 FALLIDA] Cobertura incompleta en matriz_acceso_pantalla (% de % registros esperados).', v_cnt, v_roles_cnt * 4;
    END IF;

    -- Confirmar Fail-Closed en roles no autorizados (4, 5, 9) y solo lectura en COTIZACIONES_CREAR (6, 7, 8)
    SELECT COUNT(*) INTO v_cnt
    FROM admin.matriz_acceso_pantalla mp
    JOIN admin.pantalla_sistema ps ON ps.pantalla_id = mp.pantalla_id
    WHERE ps.modulo_sistema_id = v_mod_cot_id
      AND mp.rol_funcional_id IN (4, 5, 9)
      AND (mp.puede_ver OR mp.puede_crear OR mp.puede_editar OR mp.puede_aprobar OR mp.puede_eliminar);
    IF v_cnt > 0 THEN
        RAISE EXCEPTION '[VALIDACIÓN 051 FALLIDA] Violación de mínimo privilegio: roles 4/5/9 poseen permisos en COTIZACIONES.';
    END IF;

    SELECT COUNT(*) INTO v_cnt
    FROM admin.matriz_acceso_pantalla mp
    JOIN admin.pantalla_sistema ps ON ps.pantalla_id = mp.pantalla_id
    WHERE ps.codigo = 'COTIZACIONES_CREAR'
      AND mp.rol_funcional_id IN (6, 7, 8)
      AND (mp.puede_ver OR mp.puede_crear);
    IF v_cnt > 0 THEN
        RAISE EXCEPTION '[VALIDACIÓN 051 FALLIDA] Roles de solo lectura (6/7/8) no deben acceder a COTIZACIONES_CREAR.';
    END IF;

    SELECT status INTO v_mig51_status
    FROM admin.schema_migrations
    WHERE migration_id = '051_rbac_modulo_cotizaciones.sql' AND sequence_number = 51;
    IF v_mig51_status IS DISTINCT FROM 'APPLIED' THEN
        RAISE EXCEPTION '[VALIDACIÓN 051 FALLIDA] Migración 051 no registrada como APPLIED (%).', COALESCE(v_mig51_status, 'AUSENTE');
    END IF;

    RAISE NOTICE '[VALIDACIÓN 051 OK] Todos los registros RBAC y políticas de mínimo privilegio verificados.';
END $$;
