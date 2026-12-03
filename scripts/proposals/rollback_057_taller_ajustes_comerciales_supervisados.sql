-- ============================================================================
-- ROLLBACK PROTEGIDO — PROPUESTA 057: AJUSTES COMERCIALES SUPERVISADOS DE TALLER
-- UBICACIÓN: scripts/proposals/rollback_057_taller_ajustes_comerciales_supervisados.sql
-- ============================================================================

DO $$
DECLARE
    v_cnt_hist INTEGER := 0;
    v_cnt_os INTEGER := 0;
    v_cnt_op INTEGER := 0;
    v_scr_id INTEGER;
BEGIN
    IF to_regclass('admin.orden_trabajo_ajuste_comercial') IS NOT NULL THEN
        SELECT COUNT(*)::int INTO v_cnt_hist FROM admin.orden_trabajo_ajuste_comercial;
        IF v_cnt_hist > 0 THEN
            RAISE EXCEPTION '[ROLLBACK 057 BLOQUEADO] Existen % ajustes comerciales registrados en admin.orden_trabajo_ajuste_comercial.', v_cnt_hist;
        END IF;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'admin' AND table_name = 'orden_servicios' AND column_name = 'excluida_alcance'
    ) THEN
        SELECT COUNT(*)::int INTO v_cnt_os
        FROM admin.orden_servicios
        WHERE excluida_alcance = true OR cantidad_ajustada IS NOT NULL;
        IF v_cnt_os > 0 THEN
            RAISE EXCEPTION '[ROLLBACK 057 BLOQUEADO] Existen % servicios con ajustes comerciales aplicados.', v_cnt_os;
        END IF;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'admin' AND table_name = 'orden_productos' AND column_name = 'excluida_alcance'
    ) THEN
        SELECT COUNT(*)::int INTO v_cnt_op
        FROM admin.orden_productos
        WHERE excluida_alcance = true OR cantidad_ajustada IS NOT NULL;
        IF v_cnt_op > 0 THEN
            RAISE EXCEPTION '[ROLLBACK 057 BLOQUEADO] Existen % productos con ajustes comerciales aplicados.', v_cnt_op;
        END IF;
    END IF;

    DROP TRIGGER IF EXISTS trg_ot_ajuste_comercial_integridad ON admin.orden_trabajo_ajuste_comercial;
    DROP FUNCTION IF EXISTS admin.fn_trg_ajuste_comercial_integridad();
    DROP TABLE IF EXISTS admin.orden_trabajo_ajuste_comercial;

    -- Restaurar función exacta de inmutabilidad 054
    CREATE OR REPLACE FUNCTION admin.fn_trg_ot_linea_cotizada_guard()
    RETURNS TRIGGER
    LANGUAGE plpgsql
    AS $f054$
    DECLARE
        v_ot_cot_id INTEGER;
        v_det_cot_id INTEGER;
    BEGIN
        IF TG_OP = 'INSERT' THEN
            IF NEW.origen_cotizacion = true THEN
                SELECT origen_cotizacion_id INTO v_ot_cot_id
                FROM admin.ordenes_trabajo
                WHERE orden_trabajo_id = NEW.orden_trabajo_id;

                SELECT cotizacion_id INTO v_det_cot_id
                FROM admin.cotizacion_detalle
                WHERE cotizacion_detalle_id = NEW.cotizacion_detalle_id;

                IF v_ot_cot_id IS NULL OR v_det_cot_id IS DISTINCT FROM v_ot_cot_id THEN
                    RAISE EXCEPTION '[INTEGRIDAD 054] El detalle cotizado % no corresponde a la cotización origen de la orden %.',
                        NEW.cotizacion_detalle_id, NEW.orden_trabajo_id
                        USING ERRCODE = 'P0001';
                END IF;
            END IF;
            RETURN NEW;
        END IF;

        IF TG_OP = 'DELETE' THEN
            IF OLD.origen_cotizacion = true THEN
                RAISE EXCEPTION '[INMUTABILIDAD 054] No está permitido eliminar una línea de orden originada en una cotización aprobada.'
                    USING ERRCODE = 'P0001';
            END IF;
            RETURN OLD;
        END IF;

        IF TG_OP = 'UPDATE' AND OLD.origen_cotizacion = true THEN
            IF TG_TABLE_NAME = 'orden_servicios' THEN
                IF NEW.orden_trabajo_id IS DISTINCT FROM OLD.orden_trabajo_id
                   OR NEW.tipo_servicio_id IS DISTINCT FROM OLD.tipo_servicio_id
                   OR NEW.cantidad IS DISTINCT FROM OLD.cantidad
                   OR NEW.precio_unitario IS DISTINCT FROM OLD.precio_unitario
                   OR NEW.porcentaje_descuento IS DISTINCT FROM OLD.porcentaje_descuento
                   OR NEW.valor_descuento IS DISTINCT FROM OLD.valor_descuento
                   OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
                   OR NEW.activo IS DISTINCT FROM OLD.activo
                   OR NEW.cotizacion_detalle_id IS DISTINCT FROM OLD.cotizacion_detalle_id
                   OR NEW.origen_cotizacion IS DISTINCT FROM OLD.origen_cotizacion
                   OR NEW.descuento_manual_cotizado IS DISTINCT FROM OLD.descuento_manual_cotizado
                   OR NEW.descuento_nivel_cotizado IS DISTINCT FROM OLD.descuento_nivel_cotizado
                   OR NEW.precio_unitario_cotizado IS DISTINCT FROM OLD.precio_unitario_cotizado
                   OR NEW.cantidad_cotizada IS DISTINCT FROM OLD.cantidad_cotizada THEN
                    RAISE EXCEPTION '[INMUTABILIDAD 054] Las condiciones comerciales de un servicio cotizado (%) no pueden alterarse en la orden.', OLD.orden_servicio_id
                        USING ERRCODE = 'P0001';
                END IF;
            ELSIF TG_TABLE_NAME = 'orden_productos' THEN
                IF NEW.orden_trabajo_id IS DISTINCT FROM OLD.orden_trabajo_id
                   OR NEW.producto_id IS DISTINCT FROM OLD.producto_id
                   OR NEW.almacen_id IS DISTINCT FROM OLD.almacen_id
                   OR NEW.cantidad IS DISTINCT FROM OLD.cantidad
                   OR NEW.precio_unitario IS DISTINCT FROM OLD.precio_unitario
                   OR NEW.porcentaje_descuento IS DISTINCT FROM OLD.porcentaje_descuento
                   OR NEW.valor_descuento IS DISTINCT FROM OLD.valor_descuento
                   OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
                   OR NEW.cotizacion_detalle_id IS DISTINCT FROM OLD.cotizacion_detalle_id
                   OR NEW.origen_cotizacion IS DISTINCT FROM OLD.origen_cotizacion
                   OR NEW.descuento_manual_cotizado IS DISTINCT FROM OLD.descuento_manual_cotizado
                   OR NEW.descuento_nivel_cotizado IS DISTINCT FROM OLD.descuento_nivel_cotizado
                   OR NEW.precio_unitario_cotizado IS DISTINCT FROM OLD.precio_unitario_cotizado
                   OR NEW.cantidad_cotizada IS DISTINCT FROM OLD.cantidad_cotizada THEN
                    RAISE EXCEPTION '[INMUTABILIDAD 054] Las condiciones comerciales de un producto cotizado (%) no pueden alterarse en la orden.', OLD.orden_producto_id
                        USING ERRCODE = 'P0001';
                END IF;
            END IF;
            RETURN NEW;
        END IF;

        RETURN NEW;
    END;
    $f054$;

    DROP INDEX IF EXISTS admin.idx_orden_servicios_cotizada_alcance;
    ALTER TABLE admin.orden_servicios
        DROP CONSTRAINT IF EXISTS chk_os_ajuste_integridad,
        DROP COLUMN IF EXISTS excluida_alcance,
        DROP COLUMN IF EXISTS cantidad_ajustada,
        DROP COLUMN IF EXISTS descuento_manual_ajustado,
        DROP COLUMN IF EXISTS descuento_nivel_ajustado,
        DROP COLUMN IF EXISTS motivo_ajuste_cotizacion,
        DROP COLUMN IF EXISTS usuario_ajuste_id,
        DROP COLUMN IF EXISTS fecha_ajuste;

    DROP INDEX IF EXISTS admin.idx_orden_productos_cotizada_alcance;
    ALTER TABLE admin.orden_productos
        DROP CONSTRAINT IF EXISTS chk_op_no_consumido_y_excluido,
        DROP CONSTRAINT IF EXISTS chk_op_ajuste_integridad,
        DROP COLUMN IF EXISTS excluida_alcance,
        DROP COLUMN IF EXISTS cantidad_ajustada,
        DROP COLUMN IF EXISTS descuento_manual_ajustado,
        DROP COLUMN IF EXISTS descuento_nivel_ajustado,
        DROP COLUMN IF EXISTS motivo_ajuste_cotizacion,
        DROP COLUMN IF EXISTS usuario_ajuste_id,
        DROP COLUMN IF EXISTS fecha_ajuste;

    SELECT pantalla_id INTO v_scr_id
    FROM admin.pantalla_sistema
    WHERE UPPER(codigo) = 'TALLER_AJUSTE_COMERCIAL';

    IF v_scr_id IS NOT NULL THEN
        DELETE FROM admin.matriz_acceso_pantalla WHERE pantalla_id = v_scr_id;
        DELETE FROM admin.pantalla_sistema WHERE pantalla_id = v_scr_id;
    END IF;

    DELETE FROM admin.schema_migrations WHERE sequence_number = 57;

    RAISE NOTICE '[ROLLBACK 057 OK] Propuesta 057 revertida íntegramente preservando invariantes 054.';
END $$;
