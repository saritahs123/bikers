-- ============================================================================
-- PRUEBA SQL FUNCIONAL — PROPUESTA 057: AJUSTES COMERCIALES SUPERVISADOS DE TALLER
-- UBICACIÓN: scripts/proposals/test_cotizaciones_057_funcional.sql
-- EJECUCIÓN: Dentro de BEGIN ... ROLLBACK sobre la BD de ensayo únicamente.
-- ============================================================================

DO $$
DECLARE
    v_emp_id INTEGER := 1;
    v_cli_id INTEGER;
    v_usr_id INTEGER;
    v_est_borr INTEGER;
    v_est_emit INTEGER;
    v_est_aprob INTEGER;
    v_prod_id INTEGER;
    v_alm_id INTEGER;
    v_srv_id INTEGER;
    v_bike_id INTEGER;
    v_cot_id INTEGER;
    v_det_srv_id INTEGER;
    v_det_prod_id INTEGER;
    v_rec_id INTEGER;
    v_ot_id INTEGER;
    v_os_id INTEGER;
    v_op_id INTEGER;
    v_aj_id INTEGER;
    v_err BOOLEAN := false;
BEGIN
    SELECT c.cliente_id, b.bicicleta_id INTO v_cli_id, v_bike_id
    FROM admin.clientes c
    JOIN admin.bicicletas b ON b.cliente_id = c.cliente_id AND b.activo = true
    WHERE c.empresa_id = v_emp_id AND c.activo = true
    LIMIT 1;

    SELECT usuario_id INTO v_usr_id
    FROM admin.usuario
    WHERE empresa_id = v_emp_id AND estado = 'ACTIVO' AND rol_principal_id = 1
    LIMIT 1;

    SELECT estado_cotizacion_id INTO v_est_borr FROM admin.estado_cotizacion WHERE codigo = 'BORRADOR';
    SELECT estado_cotizacion_id INTO v_est_emit FROM admin.estado_cotizacion WHERE codigo = 'EMITIDA';
    SELECT estado_cotizacion_id INTO v_est_aprob FROM admin.estado_cotizacion WHERE codigo = 'APROBADA';
    SELECT tipo_servicio_id INTO v_srv_id FROM admin.tipo_servicio WHERE activo = true LIMIT 1;
    SELECT ep.producto_id, ep.almacen_id INTO v_prod_id, v_alm_id
    FROM admin.existencias_producto ep
    WHERE ep.empresa_id = v_emp_id AND (ep.cantidad_actual - ep.cantidad_reservada) >= 3
    LIMIT 1;

    INSERT INTO admin.cotizaciones (
        empresa_id, cliente_id, bicicleta_id, estado_cotizacion_id, codigo_cotizacion,
        fecha_emision, fecha_vencimiento, dias_vigencia,
        subtotal_bruto, descuento_manual, descuento_nivel, descuento_total, base_imponible,
        porciento_impuesto, impuesto_total, total, porciento_descuento_servicio, porciento_descuento_producto,
        activo, usuario_creacion
    ) VALUES (
        v_emp_id, v_cli_id, v_bike_id, v_est_borr, NULL,
        NULL, NULL, 15,
        1000, 0, 0, 0, 1000, 18, 180, 1180, 0, 0, true, v_usr_id
    ) RETURNING cotizacion_id INTO v_cot_id;

    INSERT INTO admin.cotizacion_detalle (
        empresa_id, cotizacion_id, orden_visual, tipo_linea, tipo_servicio_id,
        codigo, descripcion, cantidad, precio_unitario, importe_bruto,
        descuento_manual, descuento_nivel, descuento_total, subtotal_neto, costo_unitario
    ) VALUES (
        v_emp_id, v_cot_id, 1, 'SERVICIO', v_srv_id,
        'SRV-057', 'Servicio Test 057', 2, 200, 400, 0, 0, 0, 400, 0
    ) RETURNING cotizacion_detalle_id INTO v_det_srv_id;

    INSERT INTO admin.cotizacion_detalle (
        empresa_id, cotizacion_id, orden_visual, tipo_linea, producto_id, almacen_id,
        codigo, descripcion, cantidad, precio_unitario, importe_bruto,
        descuento_manual, descuento_nivel, descuento_total, subtotal_neto, costo_unitario
    ) VALUES (
        v_emp_id, v_cot_id, 2, 'PRODUCTO', v_prod_id, v_alm_id,
        'PRD-057', 'Producto Test 057', 3, 200, 600, 0, 0, 0, 600, 50
    ) RETURNING cotizacion_detalle_id INTO v_det_prod_id;

    UPDATE admin.cotizaciones
    SET estado_cotizacion_id = v_est_emit,
        codigo_cotizacion = 'COT-SQL057-001',
        fecha_emision = clock_timestamp(),
        fecha_vencimiento = clock_timestamp() + INTERVAL '15 days',
        snapshot_cliente = '{"nombre":"Cliente SQL 057"}'::jsonb,
        snapshot_empresa = '{"nombre":"Empresa SQL 057"}'::jsonb
    WHERE cotizacion_id = v_cot_id;

    UPDATE admin.cotizaciones
    SET estado_cotizacion_id = v_est_aprob
    WHERE cotizacion_id = v_cot_id;

    INSERT INTO admin.recepciones (
        codigo_recepcion, cliente_id, bicicleta_id, fecha_recepcion, estado_recepcion_id, recibido_por_usuario_id, usuario_creacion
    ) VALUES (
        'REC-SQL057-001', v_cli_id, v_bike_id, clock_timestamp(), 1, v_usr_id, v_usr_id
    ) RETURNING recepcion_id INTO v_rec_id;

    INSERT INTO admin.ordenes_trabajo (
        codigo_orden, recepcion_id, cliente_id, bicicleta_id, estado_orden_id, prioridad_orden_id,
        fecha_recepcion, subtotal_servicios, subtotal_productos, descuento_servicios, descuento_productos,
        subtotal_general, impuesto, total_orden, facturado, activo, usuario_registro,
        origen_cotizacion_id, cotizacion_codigo, porciento_desc_servicio_cotizado, porciento_desc_producto_cotizado, porciento_impuesto_cotizado
    ) VALUES (
        'OT-SQL057-001', v_rec_id, v_cli_id, v_bike_id, 5, 2,
        clock_timestamp(), 400, 600, 0, 0, 1000, 180, 1180, false, true, v_usr_id,
        v_cot_id, 'COT-SQL057-001', 0, 0, 18
    ) RETURNING orden_trabajo_id INTO v_ot_id;

    INSERT INTO admin.orden_servicios (
        orden_trabajo_id, codigo_servicio, tipo_servicio_id, estado_orden_servicio_id, estado_aprobacion_id,
        secuencia, usuario_id, cantidad, precio_unitario, porcentaje_descuento, valor_descuento, subtotal,
        activo, usuario_registro, cotizacion_detalle_id, origen_cotizacion,
        descuento_manual_cotizado, descuento_nivel_cotizado, precio_unitario_cotizado, cantidad_cotizada
    ) VALUES (
        v_ot_id, 'SRV-01', v_srv_id, 1, 1, 1, v_usr_id, 2, 200, 0, 0, 400,
        true, v_usr_id, v_det_srv_id, true, 0, 0, 200, 2
    ) RETURNING orden_servicio_id INTO v_os_id;

    INSERT INTO admin.orden_productos (
        orden_trabajo_id, producto_id, almacen_id, cantidad, precio_unitario,
        porcentaje_descuento, valor_descuento, subtotal, estado_aprobacion_id, utilizado,
        cotizacion_detalle_id, origen_cotizacion, descuento_manual_cotizado, descuento_nivel_cotizado,
        precio_unitario_cotizado, cantidad_cotizada
    ) VALUES (
        v_ot_id, v_prod_id, v_alm_id, 3, 200, 0, 0, 600, 1, false,
        v_det_prod_id, true, 0, 0, 200, 3
    ) RETURNING orden_producto_id INTO v_op_id;

    -- 1. Sin SET LOCAL autorizado, mutar cantidad debe fallar por INMUTABILIDAD 054
    v_err := false;
    BEGIN
        UPDATE admin.orden_productos SET cantidad = 1 WHERE orden_producto_id = v_op_id;
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
        v_err := true;
    END;
    IF NOT v_err THEN
        RAISE EXCEPTION 'Trigger 054/057 no bloqueó modificación directa sin autorización.';
    END IF;

    -- 2. Con SET LOCAL autorizado, aun así intentar alterar cantidad_cotizada debe fallar
    PERFORM set_config('app.taller_ajuste_supervisado', 'AUTHORIZED', true);
    v_err := false;
    BEGIN
        UPDATE admin.orden_productos
        SET cantidad_cotizada = 1, cantidad = 1, cantidad_ajustada = 1,
            motivo_ajuste_cotizacion = 'Intento indebido', usuario_ajuste_id = v_usr_id, fecha_ajuste = clock_timestamp()
        WHERE orden_producto_id = v_op_id;
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
        v_err := true;
    END;
    IF NOT v_err THEN
        RAISE EXCEPTION 'Trigger 057 permitió mutar cantidad_cotizada original.';
    END IF;

    v_err := false;
    BEGIN
        UPDATE admin.orden_servicios
        SET descuento_manual_cotizado = 5, descuento_nivel_cotizado = 5, precio_unitario_cotizado = 199
        WHERE orden_servicio_id = v_os_id;
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
        v_err := true;
    END;
    IF NOT v_err THEN
        RAISE EXCEPTION 'Trigger 057 permitió mutar descuentos o precio_unitario cotizado.';
    END IF;

    -- 2b. Producto consumido (utilizado = true) NO puede ajustarse ni excluirse directamente
    PERFORM set_config('app.taller_ajuste_supervisado', '', true);
    UPDATE admin.orden_productos SET utilizado = true WHERE orden_producto_id = v_op_id;
    PERFORM set_config('app.taller_ajuste_supervisado', 'AUTHORIZED', true);
    v_err := false;
    BEGIN
        UPDATE admin.orden_productos
        SET excluida_alcance = true, cantidad = 0, subtotal = 0, cantidad_ajustada = 0,
            descuento_manual_ajustado = 0, descuento_nivel_ajustado = 0,
            motivo_ajuste_cotizacion = 'Intento excluir consumido', usuario_ajuste_id = v_usr_id, fecha_ajuste = clock_timestamp()
        WHERE orden_producto_id = v_op_id;
    EXCEPTION WHEN OTHERS THEN
        v_err := true;
    END;
    IF NOT v_err THEN
        RAISE EXCEPTION 'Trigger/CHECK 057 permitió excluir un producto ya consumido.';
    END IF;
    PERFORM set_config('app.taller_ajuste_supervisado', '', true);
    UPDATE admin.orden_productos SET utilizado = false WHERE orden_producto_id = v_op_id;
    PERFORM set_config('app.taller_ajuste_supervisado', 'AUTHORIZED', true);

    -- 3. Con SET LOCAL autorizado, ajuste parcial válido + registro inmutable en bitácora funciona
    UPDATE admin.orden_productos
    SET cantidad = 1, subtotal = 200, cantidad_ajustada = 1,
        descuento_manual_ajustado = 0, descuento_nivel_ajustado = 0,
        motivo_ajuste_cotizacion = 'Cliente solo requirió 1 unidad', usuario_ajuste_id = v_usr_id, fecha_ajuste = clock_timestamp()
    WHERE orden_producto_id = v_op_id;

    INSERT INTO admin.orden_trabajo_ajuste_comercial (
        empresa_id, orden_trabajo_id, cotizacion_id, cotizacion_detalle_id,
        tipo_linea, orden_producto_id, tipo_ajuste,
        cantidad_cotizada, cantidad_anterior, cantidad_nueva, delta_cantidad, reserva_liberada,
        importe_original_cotizado, importe_anterior, importe_ajustado,
        motivo, usuario_autorizacion_id
    ) VALUES (
        v_emp_id, v_ot_id, v_cot_id, v_det_prod_id,
        'PRODUCTO', v_op_id, 'EXCLUSION_PARCIAL',
        3, 3, 1, -2, 2,
        600, 600, 200,
        'Cliente solo requirió 1 unidad', v_usr_id
    ) RETURNING ajuste_comercial_id INTO v_aj_id;

    -- 4. Verificar append-only en orden_trabajo_ajuste_comercial
    v_err := false;
    BEGIN
        DELETE FROM admin.orden_trabajo_ajuste_comercial WHERE ajuste_comercial_id = v_aj_id;
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
        v_err := true;
    END;
    IF NOT v_err THEN
        RAISE EXCEPTION 'Trigger append-only en bitácora no bloqueó DELETE.';
    END IF;

    -- 5. Verificar bloqueo de consumo sobre línea excluida
    UPDATE admin.orden_productos
    SET excluida_alcance = true, cantidad = 0, subtotal = 0, cantidad_ajustada = 0,
        descuento_manual_ajustado = 0, descuento_nivel_ajustado = 0,
        motivo_ajuste_cotizacion = 'Exclusión total test', usuario_ajuste_id = v_usr_id, fecha_ajuste = clock_timestamp()
    WHERE orden_producto_id = v_op_id;
    PERFORM set_config('app.taller_ajuste_supervisado', '', true);

    v_err := false;
    BEGIN
        UPDATE admin.orden_productos SET utilizado = true WHERE orden_producto_id = v_op_id;
    EXCEPTION WHEN OTHERS THEN
        v_err := true;
    END;
    IF NOT v_err THEN
        RAISE EXCEPTION 'No bloqueó consumir repuesto excluido del alcance.';
    END IF;

    RAISE NOTICE '[TEST 057 FUNCIONAL OK] Triggers 054/057, bitácora append-only y protección ante consumo excluido verificados.';
END $$;
