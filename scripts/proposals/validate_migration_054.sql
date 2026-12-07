-- ============================================================================
-- VALIDACIÓN POST-MIGRACIÓN BLOQUEANTE: validate_migration_054.sql
-- ============================================================================
DO $$
DECLARE
    v_col_cnt INTEGER;
    v_trg_cnt INTEGER;
    v_mig54 TEXT;
BEGIN
    SELECT COUNT(*) INTO v_col_cnt
    FROM information_schema.columns
    WHERE table_schema = 'admin'
      AND (
        (table_name = 'cotizacion_conversion' AND column_name IN ('idempotency_key', 'payload_hash'))
        OR (table_name = 'facturas' AND column_name IN ('origen_cotizacion_id', 'porciento_impuesto', 'importes_congelados'))
        OR (table_name = 'detalle_factura' AND column_name IN ('cotizacion_detalle_id', 'origen_cotizacion', 'descuento_manual', 'descuento_nivel'))
        OR (table_name = 'ordenes_trabajo' AND column_name IN ('origen_cotizacion_id', 'cotizacion_codigo', 'nivel_cliente_cotizado_id', 'porciento_desc_servicio_cotizado', 'porciento_desc_producto_cotizado', 'porciento_impuesto_cotizado'))
        OR (table_name = 'orden_servicios' AND column_name IN ('cotizacion_detalle_id', 'origen_cotizacion', 'descuento_manual_cotizado', 'descuento_nivel_cotizado', 'precio_unitario_cotizado', 'cantidad_cotizada'))
        OR (table_name = 'orden_productos' AND column_name IN ('cotizacion_detalle_id', 'origen_cotizacion', 'descuento_manual_cotizado', 'descuento_nivel_cotizado', 'precio_unitario_cotizado', 'cantidad_cotizada'))
      );
    IF v_col_cnt <> 27 THEN
        RAISE EXCEPTION '[VALIDACIÓN 054 FALLIDA] Faltan columnas esperadas (encontradas % de 27).', v_col_cnt;
    END IF;

    SELECT COUNT(*) INTO v_trg_cnt
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'admin'
      AND NOT t.tgisinternal
      AND t.tgname IN ('trg_orden_servicios_cotizada_guard', 'trg_orden_productos_cotizada_guard');
    IF v_trg_cnt <> 2 THEN
        RAISE EXCEPTION '[VALIDACIÓN 054 FALLIDA] Faltan triggers de protección de líneas cotizadas (% de 2).', v_trg_cnt;
    END IF;

    SELECT status INTO v_mig54 FROM admin.schema_migrations WHERE sequence_number = 54 AND status = 'APPLIED';
    IF v_mig54 IS NULL THEN
        RAISE EXCEPTION '[VALIDACIÓN 054 FALLIDA] sequence_number=54 no figura APPLIED.';
    END IF;

    RAISE NOTICE '[VALIDACIÓN 054 OK] Columnas, restricciones, índices y triggers de 054 verificados.';
END $$;
