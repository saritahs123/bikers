-- ============================================================================
-- SCRIPT DE PRUEBAS FUNCIONALES POSITIVAS Y NEGATIVAS: test_cotizaciones_050_funcional.sql
-- MODULE: Cotizaciones (Post-Migración 050 — SOLO BASE DE ENSAYO DESECHABLE)
-- PRECAUCIÓN DE SEGURIDAD:
--   * NO EJECUTAR EN bikers_dbtest NI EN PRODUCCIÓN.
--   * Diseñado exclusivamente para ejecutarse en una base desechable (ej. bikers_rehearsal_db)
--     después de aplicar migrations/050_modulo_cotizaciones.sql.
--   * Envuelto en BEGIN ... ROLLBACK para aislar cada prueba funcional.
-- ============================================================================

BEGIN;

DO $$
DECLARE
    v_db TEXT := current_database();
    v_emp1 INTEGER;
    v_emp2 INTEGER;
    v_cli1 INTEGER;
    v_cli2 INTEGER;
    v_bici1 INTEGER;
    v_prod1 INTEGER;
    v_srv1 INTEGER;
    v_alm1 INTEGER;
    v_usr1 INTEGER;
    v_est_borrador INTEGER;
    v_est_emitida INTEGER;
    v_est_aprobada INTEGER;
    v_est_vencida INTEGER;
    v_est_convertida INTEGER;
    v_cot_id INTEGER;
    v_cot_codigo VARCHAR(50);
    v_caught BOOLEAN;
BEGIN
    IF v_db IN ('bikers', 'bikers_prod') THEN
        RAISE EXCEPTION '[BLOQUEO] Prohibido ejecutar pruebas funcionales en base de producción "%".', v_db;
    END IF;

    -- Obtener fixtures mínimos existentes en la base desechable
    SELECT empresa_id INTO v_emp1 FROM admin.empresa ORDER BY empresa_id LIMIT 1;
    SELECT empresa_id INTO v_emp2 FROM admin.empresa WHERE empresa_id <> v_emp1 ORDER BY empresa_id LIMIT 1;
    SELECT cliente_id INTO v_cli1 FROM admin.clientes WHERE empresa_id = v_emp1 ORDER BY cliente_id LIMIT 1;
    SELECT cliente_id INTO v_cli2 FROM admin.clientes WHERE empresa_id = v_emp2 ORDER BY cliente_id LIMIT 1;
    SELECT bicicleta_id INTO v_bici1 FROM admin.bicicletas WHERE cliente_id = v_cli1 ORDER BY bicicleta_id LIMIT 1;
    SELECT producto_id INTO v_prod1 FROM admin.productos WHERE empresa_id = v_emp1 ORDER BY producto_id LIMIT 1;
    SELECT almacen_id INTO v_alm1 FROM admin.almacenes WHERE empresa_id = v_emp1 ORDER BY almacen_id LIMIT 1;
    SELECT tipo_servicio_id INTO v_srv1 FROM admin.tipo_servicio ORDER BY tipo_servicio_id LIMIT 1;
    SELECT usuario_id INTO v_usr1 FROM admin.usuario WHERE empresa_id = v_emp1 ORDER BY usuario_id LIMIT 1;

    SELECT estado_cotizacion_id INTO v_est_borrador   FROM admin.estado_cotizacion WHERE codigo = 'BORRADOR';
    SELECT estado_cotizacion_id INTO v_est_emitida    FROM admin.estado_cotizacion WHERE codigo = 'EMITIDA';
    SELECT estado_cotizacion_id INTO v_est_aprobada   FROM admin.estado_cotizacion WHERE codigo = 'APROBADA';
    SELECT estado_cotizacion_id INTO v_est_vencida    FROM admin.estado_cotizacion WHERE codigo = 'VENCIDA';
    SELECT estado_cotizacion_id INTO v_est_convertida FROM admin.estado_cotizacion WHERE codigo = 'CONVERTIDA';

    -- ------------------------------------------------------------------------
    -- CASO 1 (POSITIVO): Creación en BORRADOR sin bicicleta, cantidades decimales,
    --                    productos + servicios, descuentos combinados y ITBIS 18%
    -- ------------------------------------------------------------------------
    INSERT INTO admin.cotizaciones (
        empresa_id, cliente_id, bicicleta_id, estado_cotizacion_id,
        dias_vigencia, porciento_impuesto, porciento_descuento_servicio, porciento_descuento_producto,
        usuario_creacion
    ) VALUES (
        v_emp1, v_cli1, NULL, v_est_borrador,
        15, 18.00, 10.00, 5.00, v_usr1
    ) RETURNING cotizacion_id INTO v_cot_id;

    -- Línea 1 (PRODUCTO): cant 1.50 * 100.00 = 150.00; manual 10.00 -> base 140.00; nivel 5% = 7.00 -> neto 133.00
    INSERT INTO admin.cotizacion_detalle (
        empresa_id, cotizacion_id, tipo_linea, producto_id, almacen_id,
        codigo, descripcion, cantidad, precio_unitario, costo_unitario,
        importe_bruto, descuento_manual, descuento_nivel, descuento_total, subtotal_neto
    ) VALUES (
        v_emp1, v_cot_id, 'PRODUCTO', v_prod1, v_alm1,
        'PRD-TEST', 'Repuesto Decimal', 1.50, 100.00, 60.00,
        150.00, 10.00, 7.00, 17.00, 133.00
    );

    -- Línea 2 (SERVICIO): cant 1.00 * 100.05 = 100.05; manual 0.00 -> base 100.05; nivel 10% = 10.01 (medio centavo .005 -> .01) -> neto 90.04
    INSERT INTO admin.cotizacion_detalle (
        empresa_id, cotizacion_id, tipo_linea, tipo_servicio_id,
        codigo, descripcion, cantidad, precio_unitario, costo_unitario,
        importe_bruto, descuento_manual, descuento_nivel, descuento_total, subtotal_neto
    ) VALUES (
        v_emp1, v_cot_id, 'SERVICIO', v_srv1,
        'SRV-TEST', 'Servicio Half-Cent', 1.00, 100.05, 0.00,
        100.05, 0.00, 10.01, 10.01, 90.04
    );

    -- Línea 3 (PRODUCTO con descuento manual 100%): 50.00 - 50.00 = 0.00 neto (nivel = 0.00)
    INSERT INTO admin.cotizacion_detalle (
        empresa_id, cotizacion_id, tipo_linea, producto_id, almacen_id,
        codigo, descripcion, cantidad, precio_unitario, costo_unitario,
        importe_bruto, descuento_manual, descuento_nivel, descuento_total, subtotal_neto
    ) VALUES (
        v_emp1, v_cot_id, 'PRODUCTO', v_prod1, v_alm1,
        'PRD-FREE', 'Promo 100%', 1.00, 50.00, 20.00,
        50.00, 50.00, 0.00, 50.00, 0.00
    );

    -- Actualizar cabecera e emitir:
    -- subtotal_bruto = 300.05; desc_manual = 60.00; desc_nivel = 17.01; desc_total = 77.01
    -- base_imponible = 223.04; ITBIS 18% = ROUND(223.04 * 0.18, 2) = 40.15; total = 263.19
    v_cot_codigo := admin.generar_codigo_sistema(v_emp1, 17);
    UPDATE admin.cotizaciones
    SET estado_cotizacion_id = v_est_emitida,
        codigo_cotizacion = v_cot_codigo,
        fecha_emision = clock_timestamp(),
        fecha_vencimiento = clock_timestamp() + INTERVAL '15 days',
        subtotal_bruto = 300.05,
        descuento_manual = 60.00,
        descuento_nivel = 17.01,
        descuento_total = 77.01,
        base_imponible = 223.04,
        impuesto_total = 40.15,
        total = 263.19,
        snapshot_cliente = '{"nombre":"Cliente Test"}'::jsonb,
        snapshot_empresa = '{"nombre":"Empresa Test"}'::jsonb,
        usuario_modificacion = v_usr1,
        fecha_modificacion = clock_timestamp()
    WHERE cotizacion_id = v_cot_id;

    -- ------------------------------------------------------------------------
    -- CASO 2 (NEGATIVO): Rechazar 'NaN'::numeric en importes/cantidades
    -- ------------------------------------------------------------------------
    v_caught := false;
    BEGIN
        INSERT INTO admin.cotizaciones (
            empresa_id, cliente_id, estado_cotizacion_id, subtotal_bruto, usuario_creacion
        ) VALUES (
            v_emp1, v_cli1, v_est_borrador, 'NaN'::numeric, v_usr1
        );
    EXCEPTION WHEN check_violation THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN RAISE EXCEPTION 'FALLO CASO 2: Se permitió NaN en admin.cotizaciones.'; END IF;

    -- ------------------------------------------------------------------------
    -- CASO 3 (NEGATIVO): Inmutabilidad comercial tras emitir + protección de detalles
    -- ------------------------------------------------------------------------
    v_caught := false;
    BEGIN
        UPDATE admin.cotizaciones SET total = 999.99 WHERE cotizacion_id = v_cot_id;
    EXCEPTION WHEN raise_exception OR check_violation THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN RAISE EXCEPTION 'FALLO CASO 3a: Se permitió alterar total de cotización emitida.'; END IF;

    v_caught := false;
    BEGIN
        DELETE FROM admin.cotizacion_detalle WHERE cotizacion_id = v_cot_id;
    EXCEPTION WHEN raise_exception THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN RAISE EXCEPTION 'FALLO CASO 3b: Se permitió eliminar detalles de cotización emitida.'; END IF;

    -- ------------------------------------------------------------------------
    -- CASO 4 (NEGATIVO): Aislamiento multitenant cruzado cliente de emp2 en cotización emp1
    -- ------------------------------------------------------------------------
    IF v_emp2 IS NOT NULL AND v_cli2 IS NOT NULL THEN
        v_caught := false;
        BEGIN
            INSERT INTO admin.cotizaciones (
                empresa_id, cliente_id, estado_cotizacion_id, usuario_creacion
            ) VALUES (v_emp1, v_cli2, v_est_borrador, v_usr1);
        EXCEPTION WHEN raise_exception THEN
            v_caught := true;
        END;
        IF NOT v_caught THEN RAISE EXCEPTION 'FALLO CASO 4: Se permitió cliente de otra empresa.'; END IF;
    END IF;

    -- ------------------------------------------------------------------------
    -- CASO 5 (POSITIVO + NEGATIVO): Actor de sistema en historial y append-only
    -- ------------------------------------------------------------------------
    INSERT INTO admin.cotizacion_historial (
        empresa_id, cotizacion_id, estado_anterior_id, estado_nuevo_id,
        tipo_evento, origen_actor, usuario_id, motivo
    ) VALUES (
        v_emp1, v_cot_id, v_est_emitida, v_est_vencida,
        'VENCIMIENTO_AUTOMATICO', 'SISTEMA', NULL, 'Expiración automática de prueba'
    );

    v_caught := false;
    BEGIN
        DELETE FROM admin.cotizacion_historial WHERE cotizacion_id = v_cot_id;
    EXCEPTION WHEN raise_exception THEN
        v_caught := true;
    END;
    IF NOT v_caught THEN RAISE EXCEPTION 'FALLO CASO 5: Se permitió borrar admin.cotizacion_historial.'; END IF;

    RAISE NOTICE '[TEST FUNCIONAL 050 OK] Todos los casos positivos y negativos pasaron exitosamente.';
END $$;

ROLLBACK;
