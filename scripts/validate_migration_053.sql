-- ============================================================================
-- VALIDACIÓN POST-MIGRACIÓN BLOQUEANTE: validate_migration_053.sql
-- ============================================================================

DO $$
DECLARE
    v_mod_cot_id INTEGER;
    v_scr_fac INTEGER;
    v_scr_ot INTEGER;
    v_roles_cnt INTEGER;
    v_mp_fac INTEGER;
    v_mp_ot INTEGER;
    v_allow_fac INTEGER;
    v_allow_ot INTEGER;
    v_deny_fac INTEGER;
    v_deny_ot INTEGER;
    v_mig53_status TEXT;
BEGIN
    SELECT modulo_sistema_id INTO v_mod_cot_id FROM admin.modulo_sistema WHERE codigo = 'COTIZACIONES' AND estado = 'ACTIVO';
    SELECT pantalla_id INTO v_scr_fac FROM admin.pantalla_sistema WHERE modulo_sistema_id = v_mod_cot_id AND codigo = 'COTIZACIONES_CONVERTIR_FACTURA' AND tipo = 'ACCION' AND ruta = '/quotes/actions/convert-invoice' AND activo = true;
    SELECT pantalla_id INTO v_scr_ot  FROM admin.pantalla_sistema WHERE modulo_sistema_id = v_mod_cot_id AND codigo = 'COTIZACIONES_CONVERTIR_ORDEN'   AND tipo = 'ACCION' AND ruta = '/quotes/actions/convert-work-order' AND activo = true;
    IF v_scr_fac IS NULL OR v_scr_ot IS NULL THEN
        RAISE EXCEPTION '[VALIDACIÓN 053 FALLIDA] Faltan acciones RBAC 053 (fac=%, ot=%).', v_scr_fac, v_scr_ot;
    END IF;

    SELECT COUNT(*) INTO v_roles_cnt FROM admin.rol_funcional;
    SELECT COUNT(*) INTO v_mp_fac FROM admin.matriz_acceso_pantalla WHERE pantalla_id = v_scr_fac;
    SELECT COUNT(*) INTO v_mp_ot  FROM admin.matriz_acceso_pantalla WHERE pantalla_id = v_scr_ot;
    IF v_mp_fac <> v_roles_cnt OR v_mp_ot <> v_roles_cnt THEN
        RAISE EXCEPTION '[VALIDACIÓN 053 FALLIDA] Cobertura de roles incompleta (fac=%, ot=%, roles=%).', v_mp_fac, v_mp_ot, v_roles_cnt;
    END IF;

    SELECT COUNT(*) INTO v_allow_fac
    FROM admin.matriz_acceso_pantalla mp
    JOIN admin.rol_funcional rf ON rf.rol_funcional_id = mp.rol_funcional_id
    WHERE mp.pantalla_id = v_scr_fac
      AND UPPER(TRIM(TRANSLATE(rf.nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) IN ('ADMINISTRADOR GENERAL', 'ADMINISTRADOR DE EMPRESA')
      AND mp.puede_ver = true AND mp.puede_crear = true;

    SELECT COUNT(*) INTO v_allow_ot
    FROM admin.matriz_acceso_pantalla mp
    JOIN admin.rol_funcional rf ON rf.rol_funcional_id = mp.rol_funcional_id
    WHERE mp.pantalla_id = v_scr_ot
      AND UPPER(TRIM(TRANSLATE(rf.nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) IN ('ADMINISTRADOR GENERAL', 'ADMINISTRADOR DE EMPRESA')
      AND mp.puede_ver = true AND mp.puede_crear = true;

    IF v_allow_fac <> 2 OR v_allow_ot <> 2 THEN
        RAISE EXCEPTION '[VALIDACIÓN 053 FALLIDA] Roles autorizados incorrectos (fac=%, ot=%).', v_allow_fac, v_allow_ot;
    END IF;

    SELECT COUNT(*) INTO v_deny_fac
    FROM admin.matriz_acceso_pantalla mp
    JOIN admin.rol_funcional rf ON rf.rol_funcional_id = mp.rol_funcional_id
    WHERE mp.pantalla_id = v_scr_fac
      AND UPPER(TRIM(TRANSLATE(rf.nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) NOT IN ('ADMINISTRADOR GENERAL', 'ADMINISTRADOR DE EMPRESA')
      AND (mp.puede_ver OR mp.puede_crear OR mp.puede_editar OR mp.puede_aprobar OR mp.puede_cerrar);

    SELECT COUNT(*) INTO v_deny_ot
    FROM admin.matriz_acceso_pantalla mp
    JOIN admin.rol_funcional rf ON rf.rol_funcional_id = mp.rol_funcional_id
    WHERE mp.pantalla_id = v_scr_ot
      AND UPPER(TRIM(TRANSLATE(rf.nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) NOT IN ('ADMINISTRADOR GENERAL', 'ADMINISTRADOR DE EMPRESA')
      AND (mp.puede_ver OR mp.puede_crear OR mp.puede_editar OR mp.puede_aprobar OR mp.puede_cerrar);

    IF v_deny_fac > 0 OR v_deny_ot > 0 THEN
        RAISE EXCEPTION '[VALIDACIÓN 053 FALLIDA] Roles no autorizados poseen permisos sobre conversión (fac=%, ot=%).', v_deny_fac, v_deny_ot;
    END IF;

    SELECT status INTO v_mig53_status FROM admin.schema_migrations WHERE sequence_number = 53 AND status = 'APPLIED';
    IF v_mig53_status IS NULL THEN
        RAISE EXCEPTION '[VALIDACIÓN 053 FALLIDA] sequence_number=53 no figura como APPLIED.';
    END IF;

    RAISE NOTICE '[VALIDACIÓN 053 OK] Acciones RBAC de conversión y matriz de 11 roles confirmadas.';
END $$;
