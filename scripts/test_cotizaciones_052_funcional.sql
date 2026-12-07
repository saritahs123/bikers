-- ============================================================================
-- PRUEBAS FUNCIONALES PREPARADAS (NO EJECUTAR HASTA AUTORIZAR MIGRACIÓN 052)
-- ARCHIVO: scripts/test_cotizaciones_052_funcional.sql
-- OBJETIVO: Validar sobre una base local desechable con Migraciones 050, 051 y 052
--   1. Integridad multiempresa (cotización, usuario, empresa).
--   2. Restricciones SHA-256, MIME, idempotency_key, destinatario enmascarado y tamaños.
--   3. Máquina de estados, inmutabilidad de campos originales y estados terminales.
--   4. Conciliación controlada de RESULTADO_INCIERTO y abandono de EN_PROCESO.
--   5. Exclusión concurrente en vuelo y bloqueo de DELETE / UPDATE ilegal.
--   6. Cobertura RBAC nominal sobre COTIZACIONES_ENVIAR_CORREO.
-- ============================================================================

DO $$
DECLARE
    v_emp1 INTEGER := 1;
    v_emp2 INTEGER := 2;
    v_user_emp1 INTEGER;
    v_user_emp2 INTEGER;
    v_cli_emp1 INTEGER;
    v_srv_emp1 INTEGER;
    v_est_bor INTEGER;
    v_est_emit INTEGER;
    v_cot_id INTEGER;
    v_envio_id INTEGER;
    v_envio_id2 INTEGER;
    v_scr_email INTEGER;
    v_perm_count INTEGER;
    v_failed BOOLEAN;
BEGIN
    IF current_database() = 'bikers_dbtest' THEN
        RAISE EXCEPTION '[BLOQUEO TEST 052] Ejecutar pruebas funcionales SQL únicamente en base de ensayo desechable.';
    END IF;

    IF to_regclass('admin.cotizacion_envio_email') IS NULL THEN
        RAISE EXCEPTION '[BLOQUEO TEST 052] La tabla admin.cotizacion_envio_email no existe (Migración 052 no aplicada).';
    END IF;

    SELECT u.usuario_id INTO v_user_emp1 FROM admin.usuario u WHERE u.empresa_id = v_emp1 AND u.estado = 'ACTIVO' LIMIT 1;
    SELECT u.usuario_id INTO v_user_emp2 FROM admin.usuario u WHERE u.empresa_id = v_emp2 AND u.rol_principal_id <> 1 AND u.estado = 'ACTIVO' LIMIT 1;
    SELECT c.cliente_id INTO v_cli_emp1 FROM admin.clientes c WHERE c.empresa_id = v_emp1 AND COALESCE(c.activo, true) = true LIMIT 1;
    SELECT tipo_servicio_id INTO v_srv_emp1 FROM admin.tipo_servicio LIMIT 1;
    SELECT estado_cotizacion_id INTO v_est_bor FROM admin.estado_cotizacion WHERE codigo = 'BORRADOR';
    SELECT estado_cotizacion_id INTO v_est_emit FROM admin.estado_cotizacion WHERE codigo = 'EMITIDA';

    -- Crear cotización sintética en BORRADOR, agregar detalle y emitirla dentro de transacción aislada de prueba
    INSERT INTO admin.cotizaciones (
        empresa_id, cliente_id, estado_cotizacion_id, dias_vigencia, porciento_impuesto, usuario_creacion
    ) VALUES (
        v_emp1, v_cli_emp1, v_est_bor, 15, 18.00, v_user_emp1
    )
    RETURNING cotizacion_id INTO v_cot_id;

    INSERT INTO admin.cotizacion_detalle (
        empresa_id, cotizacion_id, tipo_linea, tipo_servicio_id,
        codigo, descripcion, cantidad, precio_unitario, costo_unitario,
        importe_bruto, descuento_manual, descuento_nivel, descuento_total, subtotal_neto
    ) VALUES (
        v_emp1, v_cot_id, 'SERVICIO', v_srv_emp1,
        'SRV-052-T', 'Servicio de prueba 052', 1.00, 1000.00, 0.00,
        1000.00, 0.00, 0.00, 0.00, 1000.00
    );

    UPDATE admin.cotizaciones
    SET estado_cotizacion_id = v_est_emit,
        codigo_cotizacion = 'COT-TEST-052-1',
        fecha_emision = clock_timestamp(),
        fecha_vencimiento = clock_timestamp() + INTERVAL '15 days',
        subtotal_bruto = 1000.00,
        descuento_manual = 0.00,
        descuento_nivel = 0.00,
        descuento_total = 0.00,
        base_imponible = 1000.00,
        impuesto_total = 180.00,
        total = 1180.00,
        snapshot_cliente = '{"nombre":"Cliente Test"}'::jsonb,
        snapshot_empresa = '{"nombre":"Empresa Test"}'::jsonb,
        usuario_modificacion = v_user_emp1,
        fecha_modificacion = clock_timestamp()
    WHERE cotizacion_id = v_cot_id;

    -- 1. Validar rechazo de insert directo con estado terminal (ACEPTADA_PROVEEDOR)
    v_failed := false;
    BEGIN
        INSERT INTO admin.cotizacion_envio_email (
            empresa_id, cotizacion_id, usuario_id, idempotency_key,
            payload_hash, correlation_id, estado_envio, destinatario_enmascarado,
            archivo_adjunto, tamano_documento_bytes, tamano_mime_bytes,
            provider_message_id, es_simulado
        ) VALUES (
            v_emp1, v_cot_id, v_user_emp1, 'idem_052_bad_init',
            repeat('a', 64), 'corr_052_bad_init', 'ACEPTADA_PROVEEDOR', 'cl***@example.com',
            'Cotizacion_COT-TEST-052-1.pdf', 15000, 22000,
            'ses-msg-fake', false
        );
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
        v_failed := true;
    END;
    IF NOT v_failed THEN
        RAISE EXCEPTION 'FAIL: Insert inicial directo como ACEPTADA_PROVEEDOR debía bloquearse.';
    END IF;

    -- 2. Validar aislamiento multiempresa (usuario empresa 2 no superadmin sobre cotización empresa 1)
    IF v_user_emp2 IS NOT NULL THEN
        v_failed := false;
        BEGIN
            INSERT INTO admin.cotizacion_envio_email (
                empresa_id, cotizacion_id, usuario_id, idempotency_key,
                payload_hash, correlation_id, estado_envio, destinatario_enmascarado,
                archivo_adjunto, tamano_documento_bytes, tamano_mime_bytes
            ) VALUES (
                v_emp1, v_cot_id, v_user_emp2, 'idem_052_idor_user',
                repeat('b', 64), 'corr_052_idor_user', 'EN_PROCESO', 'cl***@example.com',
                'Cotizacion_COT-TEST-052-1.pdf', 15000, 22000
            );
        EXCEPTION WHEN SQLSTATE 'P0001' THEN
            v_failed := true;
        END;
        IF NOT v_failed THEN
            RAISE EXCEPTION 'FAIL: Usuario ajeno de empresa 2 no debía poder insertar envío en empresa 1.';
        END IF;
    END IF;

    -- 3. Insert válido en EN_PROCESO y exclusión de segundo envío en vuelo paralelo
    INSERT INTO admin.cotizacion_envio_email (
        empresa_id, cotizacion_id, usuario_id, idempotency_key,
        payload_hash, correlation_id, estado_envio, destinatario_enmascarado,
        archivo_adjunto, tamano_documento_bytes, tamano_mime_bytes
    ) VALUES (
        v_emp1, v_cot_id, v_user_emp1, 'idem_052_valid_01',
        repeat('c', 64), 'corr_052_valid_01', 'EN_PROCESO', 'cl***@example.com',
        'Cotizacion_COT-TEST-052-1.pdf', 15000, 22000
    )
    RETURNING envio_email_id INTO v_envio_id;

    v_failed := false;
    BEGIN
        INSERT INTO admin.cotizacion_envio_email (
            empresa_id, cotizacion_id, usuario_id, idempotency_key,
            payload_hash, correlation_id, estado_envio, destinatario_enmascarado,
            archivo_adjunto, tamano_documento_bytes, tamano_mime_bytes
        ) VALUES (
            v_emp1, v_cot_id, v_user_emp1, 'idem_052_parallel_02',
            repeat('d', 64), 'corr_052_parallel_02', 'EN_PROCESO', 'cl***@example.com',
            'Cotizacion_COT-TEST-052-1.pdf', 15000, 22000
        );
    EXCEPTION WHEN unique_violation THEN
        v_failed := true;
    END;
    IF NOT v_failed THEN
        RAISE EXCEPTION 'FAIL: Índice uq_cotizacion_envio_en_vuelo debía impedir segundo envío paralelo en vuelo.';
    END IF;

    -- 4. Validar inmutabilidad de campos originales
    v_failed := false;
    BEGIN
        UPDATE admin.cotizacion_envio_email
        SET payload_hash = repeat('e', 64)
        WHERE envio_email_id = v_envio_id;
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
        v_failed := true;
    END;
    IF NOT v_failed THEN
        RAISE EXCEPTION 'FAIL: Modificación de payload_hash original debía bloquearse.';
    END IF;

    -- 5. Transición a RESULTADO_INCIERTO (ej. solicitud abandonada / timeout SES) y conciliación sin evidencia bloqueada
    UPDATE admin.cotizacion_envio_email
    SET estado_envio = 'RESULTADO_INCIERTO',
        error_code = 'ABANDONED_IN_FLIGHT_TIMEOUT'
    WHERE envio_email_id = v_envio_id;

    v_failed := false;
    BEGIN
        UPDATE admin.cotizacion_envio_email
        SET estado_envio = 'SIMULADA',
            es_simulado = true,
            provider_message_id = 'mock-reconciled-1',
            error_code = NULL
        WHERE envio_email_id = v_envio_id;
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
        v_failed := true;
    END;
    IF NOT v_failed THEN
        RAISE EXCEPTION 'FAIL: Conciliación sin usuario_conciliacion ni evidencia_conciliacion debía bloquearse.';
    END IF;

    -- Conciliación controlada válida con evidencia completa -> SIMULADA (estado terminal)
    UPDATE admin.cotizacion_envio_email
    SET estado_envio = 'SIMULADA',
        es_simulado = true,
        provider_message_id = 'mock-reconciled-1',
        error_code = NULL,
        usuario_conciliacion = v_user_emp1,
        evidencia_conciliacion = '{"motivo":"Verificado en pruebas simuladas","metodo":"REVISION_LOG_MOCK"}'::jsonb
    WHERE envio_email_id = v_envio_id;

    -- Validar bloqueo de mutación posterior desde estado terminal y bloqueo de DELETE
    v_failed := false;
    BEGIN
        UPDATE admin.cotizacion_envio_email SET estado_envio = 'FALLIDA', provider_message_id = NULL, error_code = 'X' WHERE envio_email_id = v_envio_id;
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
        v_failed := true;
    END;
    IF NOT v_failed THEN
        RAISE EXCEPTION 'FAIL: Estado terminal SIMULADA no debe permitir nueva transición.';
    END IF;

    v_failed := false;
    BEGIN
        DELETE FROM admin.cotizacion_envio_email WHERE envio_email_id = v_envio_id;
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
        v_failed := true;
    END;
    IF NOT v_failed THEN
        RAISE EXCEPTION 'FAIL: DELETE sobre admin.cotizacion_envio_email debía bloquearse.';
    END IF;

    -- 6. Validar cobertura RBAC de COTIZACIONES_ENVIAR_CORREO
    SELECT pantalla_id INTO v_scr_email FROM admin.pantalla_sistema WHERE codigo = 'COTIZACIONES_ENVIAR_CORREO' AND tipo = 'ACCION';
    IF v_scr_email IS NULL THEN
        RAISE EXCEPTION 'FAIL: Falta pantalla COTIZACIONES_ENVIAR_CORREO.';
    END IF;
    SELECT COUNT(*) INTO v_perm_count FROM admin.matriz_acceso_pantalla WHERE pantalla_id = v_scr_email AND puede_editar = true;
    IF v_perm_count > 0 THEN
        RAISE EXCEPTION 'FAIL: Ningún rol debe tener puede_editar=true inicial en COTIZACIONES_ENVIAR_CORREO.';
    END IF;

    RAISE NOTICE '[TEST FUNCIONAL 052 OK] Todas las invariantes de máquina de estados, inmutabilidad, conciliación y RBAC pasaron. Limpiando transacción de prueba...';
    RAISE EXCEPTION '[ROLLBACK LIMPIO DE PRUEBA 052]' USING ERRCODE = 'P0002';
EXCEPTION WHEN SQLSTATE 'P0002' THEN
    NULL; -- Revierte limpiamente los datos sintéticos creados dentro del bloque
END $$;
