-- ============================================================================
-- PRUEBA FUNCIONAL — PROPUESTA 056 (EJECUTAR SOLO SOBRE BASE DE ENSAYO QA)
-- UBICACIÓN: scripts/proposals/test_cotizaciones_056_funcional.sql
-- Verifica restricciones SHA-256, formato de clave, FK multiempresa, unicidad y TTL.
-- ============================================================================

DO $$
DECLARE
    v_db TEXT := current_database();
    v_emp INT := 1;
    v_cli INT;
    v_usr INT;
    v_est INT;
    v_cot_id INT;
    v_cot_emp2_id INT;
    v_hash CHAR(64) := repeat('a', 64);
    v_dup_blocked BOOLEAN := false;
    v_cross_tenant_blocked BOOLEAN := false;
    v_bad_hash_blocked BOOLEAN := false;
    v_deleted INT := 0;
BEGIN
    IF v_db = 'bikers_dbtest' OR v_db NOT LIKE '%rehearsal%' THEN
        RAISE EXCEPTION '[TEST 056] Prohibido ejecutar fuera de base _rehearsal (actual=%).', v_db;
    END IF;

    SELECT cliente_id INTO v_cli FROM admin.clientes WHERE empresa_id = 1 AND activo = true LIMIT 1;
    SELECT usuario_id INTO v_usr FROM admin.usuario WHERE empresa_id = 1 AND estado = 'ACTIVO' LIMIT 1;
    SELECT estado_cotizacion_id INTO v_est FROM admin.estado_cotizacion WHERE codigo = 'BORRADOR';

    INSERT INTO admin.cotizaciones (
        empresa_id, cliente_id, estado_cotizacion_id, dias_vigencia,
        subtotal_bruto, descuento_manual, descuento_nivel, descuento_total,
        base_imponible, porciento_impuesto, impuesto_total, total,
        porciento_descuento_servicio, porciento_descuento_producto, activo, usuario_creacion
    ) VALUES (
        v_emp, v_cli, v_est, 15,
        100, 0, 0, 0, 100, 18, 18, 118, 0, 0, true, v_usr
    ) RETURNING cotizacion_id INTO v_cot_id;

    -- 1. Inserción legítima
    INSERT INTO admin.cotizacion_idempotencia (
        empresa_id, usuario_id, tipo_operacion, idempotency_key, payload_hash, cotizacion_id, http_status, response_snapshot
    ) VALUES (
        v_emp, v_usr, 'CREAR_COTIZACION', 'idem_test_056_001', v_hash, v_cot_id, 201,
        jsonb_build_object('cotizacion_id', v_cot_id, 'estado', 'BORRADOR')
    );

    -- 2. Duplicado de clave en misma empresa + operación -> debe lanzar unique_violation (23505)
    BEGIN
        INSERT INTO admin.cotizacion_idempotencia (
            empresa_id, usuario_id, tipo_operacion, idempotency_key, payload_hash, cotizacion_id, http_status, response_snapshot
        ) VALUES (
            v_emp, v_usr, 'CREAR_COTIZACION', 'idem_test_056_001', repeat('b', 64), v_cot_id, 201, '{}'::jsonb
        );
    EXCEPTION WHEN unique_violation THEN
        v_dup_blocked := true;
    END;
    IF NOT v_dup_blocked THEN
        RAISE EXCEPTION '[TEST 056] No se bloqueó clave duplicada (unique_violation)!';
    END IF;

    -- 3. Referencia cross-tenant (empresa 2 apuntando a cotización de empresa 1) -> FK compuesta debe fallar (23503)
    BEGIN
        INSERT INTO admin.cotizacion_idempotencia (
            empresa_id, usuario_id, tipo_operacion, idempotency_key, payload_hash, cotizacion_id, http_status, response_snapshot
        ) VALUES (
            2, v_usr, 'CREAR_COTIZACION', 'idem_test_056_002', v_hash, v_cot_id, 201, '{}'::jsonb
        );
    EXCEPTION WHEN foreign_key_violation THEN
        v_cross_tenant_blocked := true;
    END;
    IF NOT v_cross_tenant_blocked THEN
        RAISE EXCEPTION '[TEST 056] No se bloqueó integridad multiempresa FK compuesta!';
    END IF;

    -- 4. Hash SHA-256 inválido -> CHECK constraint (23514)
    BEGIN
        INSERT INTO admin.cotizacion_idempotencia (
            empresa_id, usuario_id, tipo_operacion, idempotency_key, payload_hash, cotizacion_id, http_status, response_snapshot
        ) VALUES (
            v_emp, v_usr, 'EMITIR_COTIZACION', 'idem_test_056_003', 'not-a-sha256', v_cot_id, 200, '{}'::jsonb
        );
    EXCEPTION WHEN check_violation THEN
        v_bad_hash_blocked := true;
    END;
    IF NOT v_bad_hash_blocked THEN
        RAISE EXCEPTION '[TEST 056] No se bloqueó payload_hash inválido!';
    END IF;

    -- 5. Depuración por TTL expirado
    UPDATE admin.cotizacion_idempotencia
    SET fecha_creacion = clock_timestamp() - INTERVAL '48 hours',
        expira_en = clock_timestamp() - INTERVAL '24 hours'
    WHERE idempotency_key = 'idem_test_056_001';

    SELECT admin.limpiar_cotizacion_idempotencia_expirada(100) INTO v_deleted;
    IF v_deleted < 1 THEN
        RAISE EXCEPTION '[TEST 056] La función limpiar_cotizacion_idempotencia_expirada no depuró la fila vencida.';
    END IF;

    RAISE NOTICE '[TEST 056 OK] Unicidad (23505), FK multiempresa (23503), CHECK SHA-256 (23514) y TTL verificados.';
END $$;
