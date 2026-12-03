-- ============================================================================
-- ROLLBACK PROTEGIDO: rollback_054_cotizaciones_conversion_trazabilidad_y_taller.sql
-- ============================================================================
BEGIN;

DO $$
DECLARE
    v_dep_migs INTEGER := 0;
    v_in_use INTEGER := 0;
BEGIN
    IF current_database() NOT IN (
        'bikers_cotizaciones_conversion_rehearsal',
        'bikers_cotizaciones_conversion_final_rehearsal',
        'bikers_cotizaciones_conversion_rollback_check',
        'bikers_dbtest'
    ) THEN
        RAISE EXCEPTION '[BLOQUEO ROLLBACK 054] Base no autorizada: %.', current_database();
    END IF;

    SELECT COUNT(*) INTO v_dep_migs
    FROM admin.schema_migrations
    WHERE sequence_number > 54 AND status IN ('APPLIED', 'BASELINE');
    IF v_dep_migs > 0 THEN
        RAISE EXCEPTION '[BLOQUEO ROLLBACK 054] Existen % migraciones posteriores (> 54).', v_dep_migs;
    END IF;

    SELECT
      (SELECT COUNT(*) FROM admin.cotizacion_conversion WHERE idempotency_key IS NOT NULL OR payload_hash IS NOT NULL)
      + (SELECT COUNT(*) FROM admin.facturas WHERE origen_cotizacion_id IS NOT NULL OR importes_congelados = true)
      + (SELECT COUNT(*) FROM admin.detalle_factura WHERE origen_cotizacion = true OR cotizacion_detalle_id IS NOT NULL)
      + (SELECT COUNT(*) FROM admin.ordenes_trabajo WHERE origen_cotizacion_id IS NOT NULL)
      + (SELECT COUNT(*) FROM admin.orden_servicios WHERE origen_cotizacion = true OR cotizacion_detalle_id IS NOT NULL)
      + (SELECT COUNT(*) FROM admin.orden_productos WHERE origen_cotizacion = true OR cotizacion_detalle_id IS NOT NULL)
    INTO v_in_use;

    IF v_in_use > 0 THEN
        RAISE EXCEPTION '[BLOQUEO ROLLBACK 054] Existen % registro(s) con datos de trazabilidad/conversión de 054.', v_in_use;
    END IF;

    DROP TRIGGER IF EXISTS trg_facturas_cotizada_guard ON admin.facturas;
    DROP FUNCTION IF EXISTS admin.fn_trg_facturas_cotizada_guard();
    DROP TRIGGER IF EXISTS trg_orden_productos_cotizada_guard ON admin.orden_productos;
    DROP TRIGGER IF EXISTS trg_orden_servicios_cotizada_guard ON admin.orden_servicios;
    DROP FUNCTION IF EXISTS admin.fn_trg_ot_linea_cotizada_guard();

    DROP INDEX IF EXISTS admin.uq_cotizacion_conversion_empresa_idempotency_key;
    DROP INDEX IF EXISTS admin.uq_orden_productos_cotizacion_detalle;
    DROP INDEX IF EXISTS admin.uq_orden_servicios_cotizacion_detalle;
    DROP INDEX IF EXISTS admin.idx_detalle_factura_cotizacion_detalle;
    DROP INDEX IF EXISTS admin.idx_facturas_origen_cotizacion;

    ALTER TABLE admin.orden_productos
        DROP CONSTRAINT IF EXISTS chk_orden_productos_cot_integridad,
        DROP COLUMN IF EXISTS cantidad_cotizada,
        DROP COLUMN IF EXISTS precio_unitario_cotizado,
        DROP COLUMN IF EXISTS descuento_nivel_cotizado,
        DROP COLUMN IF EXISTS descuento_manual_cotizado,
        DROP COLUMN IF EXISTS origen_cotizacion,
        DROP COLUMN IF EXISTS cotizacion_detalle_id;

    ALTER TABLE admin.orden_servicios
        DROP CONSTRAINT IF EXISTS chk_orden_servicios_cot_integridad,
        DROP COLUMN IF EXISTS cantidad_cotizada,
        DROP COLUMN IF EXISTS precio_unitario_cotizado,
        DROP COLUMN IF EXISTS descuento_nivel_cotizado,
        DROP COLUMN IF EXISTS descuento_manual_cotizado,
        DROP COLUMN IF EXISTS origen_cotizacion,
        DROP COLUMN IF EXISTS cotizacion_detalle_id;

    ALTER TABLE admin.ordenes_trabajo
        DROP CONSTRAINT IF EXISTS chk_ot_cotizada_porcientos,
        DROP CONSTRAINT IF EXISTS uq_ordenes_trabajo_origen_cotizacion,
        DROP COLUMN IF EXISTS porciento_impuesto_cotizado,
        DROP COLUMN IF EXISTS porciento_desc_producto_cotizado,
        DROP COLUMN IF EXISTS porciento_desc_servicio_cotizado,
        DROP COLUMN IF EXISTS nivel_cliente_cotizado_id,
        DROP COLUMN IF EXISTS cotizacion_codigo,
        DROP COLUMN IF EXISTS origen_cotizacion_id;

    ALTER TABLE admin.detalle_factura
        DROP CONSTRAINT IF EXISTS chk_detalle_factura_descuentos_cot,
        DROP COLUMN IF EXISTS descuento_nivel,
        DROP COLUMN IF EXISTS descuento_manual,
        DROP COLUMN IF EXISTS origen_cotizacion,
        DROP COLUMN IF EXISTS cotizacion_detalle_id;

    ALTER TABLE admin.facturas
        DROP CONSTRAINT IF EXISTS chk_facturas_porciento_impuesto,
        DROP COLUMN IF EXISTS importes_congelados,
        DROP COLUMN IF EXISTS porciento_impuesto,
        DROP COLUMN IF EXISTS origen_cotizacion_id;

    ALTER TABLE admin.cotizacion_conversion
        DROP CONSTRAINT IF EXISTS chk_cotizacion_conversion_hash_sha256,
        DROP CONSTRAINT IF EXISTS chk_cotizacion_conversion_idem_fmt,
        DROP CONSTRAINT IF EXISTS uq_cotizacion_conversion_empresa_idem,
        DROP COLUMN IF EXISTS payload_hash,
        DROP COLUMN IF EXISTS idempotency_key;

    DELETE FROM admin.schema_migrations
    WHERE sequence_number = 54 AND (migration_id LIKE '054_%' OR name LIKE '054_%');
END $$;

COMMIT;
