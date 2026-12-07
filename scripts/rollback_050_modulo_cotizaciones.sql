-- ============================================================================
-- SCRIPT DE REVERSIÓN MANUAL CONTROLADA: rollback_050_modulo_cotizaciones.sql
-- UBICACIÓN: scripts/rollback_050_modulo_cotizaciones.sql (FUERA DE migrations/)
-- MODULE: Cotizaciones (Reversión Segura de Migración 050 — Fase 02.1.1)
-- INVOCACIÓN SEGURA: psql --single-transaction (-1) -f scripts/rollback_050_modulo_cotizaciones.sql
-- NO UTILIZA DROP ... CASCADE. NO EJECUTA setval() NI RETROCEDE SECUENCIAS.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. VALIDACIÓN DE AMBIENTE Y BLOQUEO POR MIGRACIONES DEPENDIENTES
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_db TEXT := current_database();
    v_dep_count INTEGER := 0;
BEGIN
    IF v_db IN ('bikers', 'bikers_prod') AND current_setting('application_name', true) <> 'bikers-manual-rollback-authorized' THEN
        RAISE EXCEPTION
            '[BLOQUEO DE AMBIENTE] El rollback automático está restringido sobre la base "%". Para entornos productivos requiere sesión autorizada explícita.',
            v_db;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'admin' AND table_name = 'schema_migrations'
    ) THEN
        SELECT COUNT(*) INTO v_dep_count
        FROM admin.schema_migrations
        WHERE sequence_number > 50 AND status IN ('APPLIED', 'BASELINE');

        IF v_dep_count > 0 THEN
            RAISE EXCEPTION
                '[BLOQUEO DE ROLLBACK] Existen % migración(es) posterior(es) (sequence_number > 50) aplicadas en admin.schema_migrations. Revierta primero las migraciones dependientes.',
                v_dep_count;
        END IF;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. ADQUIRIR BLOQUEOS EXCLUSIVOS ANTES DE INSPECCIONAR DATOS COMERCIALES
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_tbl TEXT;
    v_cnt INTEGER;
    v_tables TEXT[] := ARRAY[
        'cotizacion_conversion',
        'cotizacion_historial',
        'cotizacion_detalle',
        'cotizaciones'
    ];
    v_used_num INTEGER := 0;
BEGIN
    -- Bloquear tablas existentes en ACCESS EXCLUSIVE antes de leer conteos para evitar condiciones de carrera
    FOREACH v_tbl IN ARRAY v_tables LOOP
        IF EXISTS (
            SELECT 1 FROM information_schema.tables
            WHERE table_schema = 'admin' AND table_name = v_tbl
        ) THEN
            EXECUTE format('LOCK TABLE admin.%I IN ACCESS EXCLUSIVE MODE', v_tbl);
            EXECUTE format('SELECT COUNT(*) FROM admin.%I', v_tbl) INTO v_cnt;
            IF v_cnt > 0 THEN
                RAISE EXCEPTION
                    '[BLOQUEO DE ROLLBACK] Existen % registro(s) en admin.% . Reversión cancelada para proteger datos comerciales.',
                    v_cnt, v_tbl;
            END IF;
        END IF;
    END LOOP;

    -- Bloquear y verificar numeradores COTIZACION / ID 17 usados
    LOCK TABLE admin.codigo_sistema IN SHARE ROW EXCLUSIVE MODE;
    SELECT COUNT(*) INTO v_used_num
    FROM admin.codigo_sistema
    WHERE (codigo_sistema_id = 17 OR UPPER(TRIM(tipo_transaccion)) = 'COTIZACION')
      AND COALESCE(ultimo_numero, 0) > 0;

    IF v_used_num > 0 THEN
        RAISE EXCEPTION
            '[BLOQUEO DE ROLLBACK] Existen % numerador(es) COTIZACION (ID 17) con consecutivos emitidos (ultimo_numero > 0). Reversión abortada para preservar consecutivos legales.',
            v_used_num;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. VERIFICAR PROCEDENCIA DE NUMERADORES Y ESTADO DE FUNCIÓN DE APROVISIONAMIENTO
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_mig50_exec_at TIMESTAMPTZ;
    v_deleted_rows INTEGER := 0;
    v_remaining_unverified INTEGER := 0;
    v_fn_def TEXT;
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'admin' AND table_name = 'schema_migrations'
    ) THEN
        SELECT executed_at INTO v_mig50_exec_at
        FROM admin.schema_migrations
        WHERE migration_id = '050_modulo_cotizaciones.sql'
          AND sequence_number = 50;
    END IF;

    -- Eliminar únicamente numeradores cuya procedencia pueda asociarse verificablemente a la migración 050
    IF v_mig50_exec_at IS NOT NULL THEN
        DELETE FROM admin.codigo_sistema
        WHERE codigo_sistema_id = 17
          AND tipo_transaccion = 'COTIZACION'
          AND prefijo = 'COT'
          AND es_catalogo = false
          AND COALESCE(ultimo_numero, 0) = 0
          AND fecha_creacion >= (v_mig50_exec_at - INTERVAL '10 minutes')
          AND fecha_creacion <= (v_mig50_exec_at + INTERVAL '10 minutes');

        GET DIAGNOSTICS v_deleted_rows = ROW_COUNT;
    END IF;

    SELECT COUNT(*) INTO v_remaining_unverified
    FROM admin.codigo_sistema
    WHERE codigo_sistema_id = 17 OR UPPER(TRIM(tipo_transaccion)) = 'COTIZACION';

    IF v_remaining_unverified > 0 THEN
        RAISE WARNING
            '[ROLLBACK CONSERVADOR] Se conservaron % numerador(es) ID 17/COTIZACION cuya procedencia exacta de migración 050 no pudo verificarse por marca de tiempo (% eliminados). Si desea removerlos manualmente tras auditoría, ejecute DELETE específico por empresa_id y codigo_sistema_id=17.',
            v_remaining_unverified, v_deleted_rows;
    END IF;

    -- Verificar que admin.provisionar_codigos_sistema_empresa no haya sido modificada posteriormente
    SELECT pg_get_functiondef(p.oid) INTO v_fn_def
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'admin'
      AND p.proname = 'provisionar_codigos_sistema_empresa'
      AND pg_get_function_identity_arguments(p.oid) = 'p_empresa_id integer';

    IF v_fn_def IS NOT NULL AND (
        v_fn_def LIKE '%FACTURA%' OR v_fn_def LIKE '%DEVOLUCION_VENTA%'
    ) THEN
        RAISE EXCEPTION
            '[BLOQUEO DE ROLLBACK] admin.provisionar_codigos_sistema_empresa contiene modificaciones ajenas a la migración 050. Abortando restauración de función.';
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. ELIMINAR TRIGGERS, FUNCIONES DEL MÓDULO, ÍNDICES Y TABLAS (SIN CASCADE)
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_cotizacion_conversion_integridad ON admin.cotizacion_conversion;
DROP TRIGGER IF EXISTS trg_cotizacion_historial_inmutable ON admin.cotizacion_historial;
DROP TRIGGER IF EXISTS trg_cotizacion_detalle_integridad ON admin.cotizacion_detalle;
DROP TRIGGER IF EXISTS trg_cotizaciones_proteccion ON admin.cotizaciones;

DROP FUNCTION IF EXISTS admin.fn_trg_cotizacion_conversion_integridad();
DROP FUNCTION IF EXISTS admin.fn_trg_cotizacion_historial_inmutable();
DROP FUNCTION IF EXISTS admin.fn_trg_cotizacion_detalle_integridad();
DROP FUNCTION IF EXISTS admin.fn_trg_cotizaciones_proteccion();

DROP INDEX IF EXISTS admin.idx_cotizacion_conversion_empresa;
DROP INDEX IF EXISTS admin.idx_cotizacion_historial_cotizacion;
DROP INDEX IF EXISTS admin.idx_cotizacion_detalle_empresa_cotizacion;
DROP INDEX IF EXISTS admin.idx_cotizacion_detalle_cotizacion_id;
DROP INDEX IF EXISTS admin.idx_cotizaciones_empresa_fecha_vencimiento;
DROP INDEX IF EXISTS admin.idx_cotizaciones_empresa_fecha_emision;
DROP INDEX IF EXISTS admin.idx_cotizaciones_empresa_cliente;
DROP INDEX IF EXISTS admin.idx_cotizaciones_empresa_estado;

-- Eliminación en orden estricto inverso de dependencias (sin CASCADE)
DROP TABLE IF EXISTS admin.cotizacion_conversion;
DROP TABLE IF EXISTS admin.cotizacion_historial;
DROP TABLE IF EXISTS admin.cotizacion_detalle;
DROP TABLE IF EXISTS admin.cotizaciones;
DROP TABLE IF EXISTS admin.estado_cotizacion;

-- ----------------------------------------------------------------------------
-- 5. RESTAURAR EXACTAMENTE admin.provisionar_codigos_sistema_empresa(integer)
--    AL ESTADO VERIFICADO PREVIO A 050 (IDs 5..10, 12, 13 — SECURITY INVOKER)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin.provisionar_codigos_sistema_empresa(p_empresa_id integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_periodo_actual CHAR(6);
BEGIN
    v_periodo_actual := TO_CHAR(CURRENT_TIMESTAMP AT TIME ZONE 'America/Santo_Domingo', 'YYYYMM');

    -- 5: ENTRADA_INVENTARIO
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        5, p_empresa_id, 'ENTRADA_INVENTARIO', 'EI', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 6: SALIDA_INVENTARIO
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        6, p_empresa_id, 'SALIDA_INVENTARIO', 'SI', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 7: AJUSTE_POSITIVO_INVENTARIO
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        7, p_empresa_id, 'AJUSTE_POSITIVO_INVENTARIO', 'API', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 8: AJUSTE_NEGATIVO_INVENTARIO
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        8, p_empresa_id, 'AJUSTE_NEGATIVO_INVENTARIO', 'ANI', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 9: TRANSFERENCIA_INVENTARIO
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        9, p_empresa_id, 'TRANSFERENCIA_INVENTARIO', 'TRFI', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 10: INVENTARIO_INCIAL
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        10, p_empresa_id, 'INVENTARIO_INCIAL', 'INVI', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 12: CONSUMO_REPUESTO_TALLER
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        12, p_empresa_id, 'CONSUMO_REPUESTO_TALLER', 'CRT', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;

    -- 13: DEVOLUCION_REPUESTO_TALLER
    INSERT INTO admin.codigo_sistema (
        codigo_sistema_id, empresa_id, tipo_transaccion, prefijo, periodo, ultimo_numero, longitud_numero, activo, es_catalogo
    ) VALUES (
        13, p_empresa_id, 'DEVOLUCION_REPUESTO_TALLER', 'DRT', v_periodo_actual, 0, 6, true, false
    ) ON CONFLICT (empresa_id, codigo_sistema_id) DO NOTHING;
END;
$function$;

-- ----------------------------------------------------------------------------
-- 6. ELIMINAR ÚNICAMENTE EL REGISTRO EXACTO DE LA MIGRACIÓN 050
-- ----------------------------------------------------------------------------
DELETE FROM admin.schema_migrations
WHERE migration_id = '050_modulo_cotizaciones.sql'
  AND sequence_number = 50;

COMMIT;
