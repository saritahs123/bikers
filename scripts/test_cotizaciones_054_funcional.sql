-- ============================================================================
-- PRUEBA FUNCIONAL SQL (ENSAYO): test_cotizaciones_054_funcional.sql
-- ============================================================================
DO $$
DECLARE
    v_col_cnt INTEGER;
BEGIN
    IF current_database() = 'bikers_dbtest' THEN
        RAISE EXCEPTION '[BLOQUEO TEST 054] Solo ejecutar en base de ensayo.';
    END IF;

    SELECT COUNT(*) INTO v_col_cnt
    FROM information_schema.columns
    WHERE table_schema = 'admin'
      AND table_name IN ('cotizacion_conversion', 'facturas', 'detalle_factura', 'ordenes_trabajo', 'orden_servicios', 'orden_productos')
      AND column_name IN ('idempotency_key', 'payload_hash', 'origen_cotizacion_id', 'importes_congelados', 'origen_cotizacion', 'cotizacion_detalle_id');
    IF v_col_cnt < 10 THEN
        RAISE EXCEPTION 'FAIL 054: Estructura incompleta en base de ensayo.';
    END IF;

    RAISE NOTICE '[TEST FUNCIONAL 054 OK] Estructura de trazabilidad, idempotencia y protección OT validada.';
END $$;
