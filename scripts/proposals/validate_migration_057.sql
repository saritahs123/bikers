-- ============================================================================
-- POSTVALIDACIÓN — PROPUESTA 057: AJUSTES COMERCIALES SUPERVISADOS DE TALLER
-- UBICACIÓN: scripts/proposals/validate_migration_057.sql
-- ============================================================================

DO $$
DECLARE
    v_scr_id INTEGER;
    v_col_cnt INTEGER;
    v_roles_cnt INTEGER;
    v_perm_admin INTEGER;
    v_perm_non_admin_allow INTEGER;
    v_trg_cnt INTEGER;
BEGIN
    SELECT pantalla_id INTO v_scr_id
    FROM admin.pantalla_sistema
    WHERE UPPER(codigo) = 'TALLER_AJUSTE_COMERCIAL'
      AND tipo = 'ACCION'
      AND activo = true;

    IF v_scr_id IS NULL THEN
        RAISE EXCEPTION '[VALIDATE 057] Falta acción activa TALLER_AJUSTE_COMERCIAL.';
    END IF;

    SELECT COUNT(*)::int INTO v_roles_cnt FROM admin.matriz_acceso_pantalla WHERE pantalla_id = v_scr_id;
    IF v_roles_cnt = 0 THEN
        RAISE EXCEPTION '[VALIDATE 057] Sin registros RBAC en matriz_acceso_pantalla para TALLER_AJUSTE_COMERCIAL.';
    END IF;

    SELECT COUNT(*)::int INTO v_perm_admin
    FROM admin.matriz_acceso_pantalla mp
    JOIN admin.rol_funcional rf ON rf.rol_funcional_id = mp.rol_funcional_id
    WHERE mp.pantalla_id = v_scr_id
      AND UPPER(TRIM(TRANSLATE(rf.nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) IN ('ADMINISTRADOR GENERAL', 'ADMINISTRADOR DE EMPRESA')
      AND mp.puede_editar = true
      AND mp.puede_aprobar = true;

    IF v_perm_admin <> 2 THEN
        RAISE EXCEPTION '[VALIDATE 057] Roles administrativos nominales incompletos (esperado 2, actual %).', v_perm_admin;
    END IF;

    SELECT COUNT(*)::int INTO v_perm_non_admin_allow
    FROM admin.matriz_acceso_pantalla mp
    JOIN admin.rol_funcional rf ON rf.rol_funcional_id = mp.rol_funcional_id
    WHERE mp.pantalla_id = v_scr_id
      AND UPPER(TRIM(TRANSLATE(rf.nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) NOT IN ('ADMINISTRADOR GENERAL', 'ADMINISTRADOR DE EMPRESA')
      AND (mp.puede_ver OR mp.puede_crear OR mp.puede_editar OR mp.puede_aprobar);

    IF v_perm_non_admin_allow > 0 THEN
        RAISE EXCEPTION '[VALIDATE 057] Se detectaron permisos abiertos por defecto en roles no administrativos (%).', v_perm_non_admin_allow;
    END IF;

    SELECT COUNT(*)::int INTO v_col_cnt
    FROM information_schema.columns
    WHERE table_schema = 'admin'
      AND table_name IN ('orden_servicios', 'orden_productos')
      AND column_name IN (
        'excluida_alcance', 'cantidad_ajustada', 'descuento_manual_ajustado',
        'descuento_nivel_ajustado', 'motivo_ajuste_cotizacion', 'usuario_ajuste_id', 'fecha_ajuste'
      );
    IF v_col_cnt <> 14 THEN
        RAISE EXCEPTION '[VALIDATE 057] Columnas esperadas incompletas en orden_servicios/orden_productos (% de 14).', v_col_cnt;
    END IF;

    IF to_regclass('admin.orden_trabajo_ajuste_comercial') IS NULL THEN
        RAISE EXCEPTION '[VALIDATE 057] Falta tabla admin.orden_trabajo_ajuste_comercial.';
    END IF;

    SELECT COUNT(*)::int INTO v_trg_cnt
    FROM information_schema.triggers
    WHERE trigger_schema = 'admin'
      AND (
        (event_object_table = 'orden_trabajo_ajuste_comercial' AND trigger_name = 'trg_ot_ajuste_comercial_integridad')
        OR (event_object_table IN ('orden_servicios', 'orden_productos') AND trigger_name IN ('trg_orden_servicios_cotizada_guard', 'trg_orden_productos_cotizada_guard'))
      );
    IF v_trg_cnt < 5 THEN
        RAISE EXCEPTION '[VALIDATE 057] Triggers de integridad esperados incompletos (%).', v_trg_cnt;
    END IF;

    RAISE NOTICE '[VALIDATE 057 OK] Acción RBAC (pantalla_id=%), 14 columnas en OT, bitácora y triggers validados correctamente.', v_scr_id;
END $$;
