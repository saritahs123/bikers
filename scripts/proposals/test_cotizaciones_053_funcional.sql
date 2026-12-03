-- ============================================================================
-- PRUEBA FUNCIONAL SQL (ENSAYO): test_cotizaciones_053_funcional.sql
-- ============================================================================
DO $$
DECLARE
    v_cnt_ok INTEGER;
    v_cnt_bad INTEGER;
BEGIN
    IF current_database() = 'bikers_dbtest' THEN
        RAISE EXCEPTION '[BLOQUEO TEST 053] Solo ejecutar en base de ensayo.';
    END IF;

    SELECT COUNT(*) INTO v_cnt_ok
    FROM admin.matriz_acceso_pantalla mp
    JOIN admin.pantalla_sistema ps ON ps.pantalla_id = mp.pantalla_id
    JOIN admin.rol_funcional rf ON rf.rol_funcional_id = mp.rol_funcional_id
    WHERE ps.codigo IN ('COTIZACIONES_CONVERTIR_FACTURA', 'COTIZACIONES_CONVERTIR_ORDEN')
      AND rf.rol_funcional_id IN (1, 2)
      AND mp.puede_ver = true AND mp.puede_crear = true;

    IF v_cnt_ok <> 4 THEN
        RAISE EXCEPTION 'FAIL 053: Se esperaban 4 concesiones (2 roles x 2 acciones), encontradas %.', v_cnt_ok;
    END IF;

    SELECT COUNT(*) INTO v_cnt_bad
    FROM admin.matriz_acceso_pantalla mp
    JOIN admin.pantalla_sistema ps ON ps.pantalla_id = mp.pantalla_id
    WHERE ps.codigo IN ('COTIZACIONES_CONVERTIR_FACTURA', 'COTIZACIONES_CONVERTIR_ORDEN')
      AND mp.rol_funcional_id NOT IN (1, 2)
      AND (mp.puede_ver OR mp.puede_crear OR mp.puede_editar OR mp.puede_aprobar OR mp.puede_cerrar);

    IF v_cnt_bad > 0 THEN
        RAISE EXCEPTION 'FAIL 053: Existen roles no administrativos con permisos (%).', v_cnt_bad;
    END IF;

    RAISE NOTICE '[TEST FUNCIONAL 053 OK] Matriz RBAC de conversiones validada.';
END $$;
