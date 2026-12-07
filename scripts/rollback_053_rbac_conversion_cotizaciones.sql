-- ============================================================================
-- ROLLBACK PROTEGIDO: rollback_053_rbac_conversion_cotizaciones.sql
-- ============================================================================

BEGIN;

DO $$
DECLARE
    v_dep_migs INTEGER := 0;
    v_conv_rows INTEGER := 0;
    v_custom_perms INTEGER := 0;
    v_scr RECORD;
    v_mod_cot_id INTEGER;
BEGIN
    IF current_database() NOT IN (
        'bikers_cotizaciones_conversion_rehearsal',
        'bikers_cotizaciones_conversion_final_rehearsal',
        'bikers_cotizaciones_conversion_rollback_check',
        'bikers_dbtest'
    ) THEN
        RAISE EXCEPTION '[BLOQUEO ROLLBACK 053] Base de datos no autorizada: %.', current_database();
    END IF;

    SELECT COUNT(*) INTO v_dep_migs
    FROM admin.schema_migrations
    WHERE sequence_number > 53 AND status IN ('APPLIED', 'BASELINE');
    IF v_dep_migs > 0 THEN
        RAISE EXCEPTION '[BLOQUEO ROLLBACK 053] Existen % migración(es) posterior(es) (> 53) aplicadas.', v_dep_migs;
    END IF;

    SELECT COUNT(*) INTO v_conv_rows FROM admin.cotizacion_conversion;
    IF v_conv_rows > 0 THEN
        RAISE EXCEPTION '[BLOQUEO ROLLBACK 053] Existen % conversiones registradas en admin.cotizacion_conversion.', v_conv_rows;
    END IF;

    SELECT modulo_sistema_id INTO v_mod_cot_id FROM admin.modulo_sistema WHERE codigo = 'COTIZACIONES' LIMIT 1;
    LOCK TABLE admin.pantalla_sistema IN SHARE ROW EXCLUSIVE MODE;

    FOR v_scr IN
        SELECT pantalla_id, codigo, tipo, ruta
        FROM admin.pantalla_sistema
        WHERE codigo IN ('COTIZACIONES_CONVERTIR_FACTURA', 'COTIZACIONES_CONVERTIR_ORDEN')
    LOOP
        IF v_scr.tipo <> 'ACCION' OR (
            (v_scr.codigo = 'COTIZACIONES_CONVERTIR_FACTURA' AND v_scr.ruta <> '/quotes/actions/convert-invoice')
            OR (v_scr.codigo = 'COTIZACIONES_CONVERTIR_ORDEN' AND v_scr.ruta <> '/quotes/actions/convert-work-order')
        ) THEN
            RAISE EXCEPTION '[BLOQUEO ROLLBACK 053] Definición incompatible para % (% / %).', v_scr.codigo, v_scr.tipo, v_scr.ruta;
        END IF;

        SELECT COUNT(*) INTO v_custom_perms
        FROM admin.usuario_permiso_personalizado
        WHERE pantalla_id = v_scr.pantalla_id;
        IF v_custom_perms > 0 THEN
            RAISE EXCEPTION '[BLOQUEO ROLLBACK 053] Existen % permiso(s) personalizado(s) sobre %.', v_custom_perms, v_scr.codigo;
        END IF;

        DELETE FROM admin.matriz_acceso_pantalla WHERE pantalla_id = v_scr.pantalla_id;
        DELETE FROM admin.pantalla_sistema WHERE pantalla_id = v_scr.pantalla_id AND (v_mod_cot_id IS NULL OR modulo_sistema_id = v_mod_cot_id);
    END LOOP;

    DELETE FROM admin.schema_migrations
    WHERE sequence_number = 53 AND (migration_id LIKE '053_%' OR name LIKE '053_%');
END $$;

COMMIT;
