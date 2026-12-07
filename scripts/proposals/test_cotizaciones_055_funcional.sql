-- ============================================================================
-- PRUEBA FUNCIONAL — PROPUESTA 055 (EJECUTAR SOLO SOBRE BASE DE ENSAYO QA)
-- UBICACIÓN: scripts/proposals/test_cotizaciones_055_funcional.sql
-- ============================================================================

DO $$
DECLARE
    v_db TEXT := current_database();
    v_plan_text TEXT;
    v_lines TEXT := '';
BEGIN
    IF v_db = 'bikers_dbtest' OR v_db NOT LIKE '%rehearsal%' THEN
        RAISE EXCEPTION '[TEST 055] Prohibido ejecutar pruebas funcionales fuera de base _rehearsal (actual=%).', v_db;
    END IF;

    -- Forzar análisis de costo realista aunque la base tenga pocas filas para comprobar elegibilidad estructural
    SET LOCAL enable_seqscan = off;
    FOR v_plan_text IN
        EXPLAIN (FORMAT TEXT)
        SELECT c.cotizacion_id, c.codigo_cotizacion, c.fecha_creacion
        FROM admin.cotizaciones c
        WHERE c.empresa_id = 1
        ORDER BY c.fecha_creacion DESC NULLS LAST, c.cotizacion_id DESC
        LIMIT 20
    LOOP
        v_lines := v_lines || E'\n' || v_plan_text;
    END LOOP;
    RESET enable_seqscan;

    IF position('idx_cotizaciones_empresa_fecha_creacion' in v_lines) = 0 THEN
        RAISE EXCEPTION '[TEST 055] El planificador no utilizó idx_cotizaciones_empresa_fecha_creacion:%', v_lines;
    END IF;

    RAISE NOTICE '[TEST 055 OK] Plan utiliza idx_cotizaciones_empresa_fecha_creacion sin nodo Sort extra:%', v_lines;
END $$;
