-- ============================================================================
-- SCRIPT DE PREVALIDACIÓN BLOQUEANTE (SOLO LECTURA): prevalidate_migration_050.sql
-- MODULE: Cotizaciones (Pre-Flight previo a migrations/050_modulo_cotizaciones.sql)
-- DESCRIPTION:
--   Ejecuta aserciones bloqueantes ESTRICTAMENTE DE SOLO LECTURA (sin DDL/DML)
--   para abortar si el esquema, referencias, funciones o numeradores no están
--   en condiciones seguras para aplicar la migración 050.
-- ============================================================================

DO $$
DECLARE
    v_db TEXT := current_database();
    v_user TEXT := current_user;
    v_sch_owner TEXT;
    v_cnt INTEGER;
    v_fn_def TEXT;
    v_fn_secdef BOOLEAN;
    v_fn_config TEXT[];
    v_mig50_status TEXT;
BEGIN
    RAISE NOTICE '[PREVALIDACIÓN 050] Base activa: %, Usuario: %', v_db, v_user;

    -- 1. Verificar esquema admin y propietario
    SELECT pg_get_userbyid(nspowner) INTO v_sch_owner
    FROM pg_namespace
    WHERE nspname = 'admin';

    IF v_sch_owner IS NULL THEN
        RAISE EXCEPTION '[PREVALIDACIÓN FALLIDA] No existe el esquema "admin".';
    END IF;

    -- 2. Verificar que las 5 tablas nuevas NO existan previamente
    SELECT COUNT(*) INTO v_cnt
    FROM information_schema.tables
    WHERE table_schema = 'admin'
      AND table_name IN (
        'estado_cotizacion', 'cotizaciones', 'cotizacion_detalle',
        'cotizacion_historial', 'cotizacion_conversion'
      );

    IF v_cnt > 0 THEN
        RAISE EXCEPTION '[PREVALIDACIÓN FALLIDA] Existen % tabla(s) previa(s) del módulo de Cotizaciones en esquema admin.', v_cnt;
    END IF;

    -- 3. Verificar existencia y tipo int4/integer de las 10 PKs referenciadas
    SELECT COUNT(*) INTO v_cnt
    FROM information_schema.columns
    WHERE table_schema = 'admin'
      AND udt_name = 'int4'
      AND (
        (table_name = 'empresa' AND column_name = 'empresa_id') OR
        (table_name = 'clientes' AND column_name = 'cliente_id') OR
        (table_name = 'bicicletas' AND column_name = 'bicicleta_id') OR
        (table_name = 'productos' AND column_name = 'producto_id') OR
        (table_name = 'tipo_servicio' AND column_name = 'tipo_servicio_id') OR
        (table_name = 'almacenes' AND column_name = 'almacen_id') OR
        (table_name = 'nivel_cliente' AND column_name = 'nivel_cliente_id') OR
        (table_name = 'usuario' AND column_name = 'usuario_id') OR
        (table_name = 'facturas' AND column_name = 'factura_id') OR
        (table_name = 'ordenes_trabajo' AND column_name = 'orden_trabajo_id')
      );

    IF v_cnt <> 10 THEN
        RAISE EXCEPTION '[PREVALIDACIÓN FALLIDA] Se esperaban 10 claves referenciadas tipo int4 en admin; encontradas: %.', v_cnt;
    END IF;

    -- 4. Verificar ausencia de colisiones en admin.codigo_sistema (ID 17, COTIZACION, COT)
    SELECT COUNT(*) INTO v_cnt
    FROM admin.codigo_sistema
    WHERE codigo_sistema_id = 17
       OR UPPER(TRIM(tipo_transaccion)) = 'COTIZACION'
       OR UPPER(TRIM(prefijo)) = 'COT';

    IF v_cnt > 0 THEN
        RAISE EXCEPTION '[PREVALIDACIÓN FALLIDA] Colisión detectada en admin.codigo_sistema para ID 17 / COTIZACION / COT (% fila(s)).', v_cnt;
    END IF;

    -- 5. Verificar presencia de admin.generar_codigo_sistema y provisionar_codigos_sistema_empresa
    IF NOT EXISTS (
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'admin' AND p.proname = 'generar_codigo_sistema'
    ) THEN
        RAISE EXCEPTION '[PREVALIDACIÓN FALLIDA] No existe admin.generar_codigo_sistema.';
    END IF;

    SELECT pg_get_functiondef(p.oid), p.prosecdef, p.proconfig
    INTO v_fn_def, v_fn_secdef, v_fn_config
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'admin'
      AND p.proname = 'provisionar_codigos_sistema_empresa'
      AND pg_get_function_identity_arguments(p.oid) = 'p_empresa_id integer';

    IF v_fn_def IS NULL OR v_fn_secdef IS TRUE OR v_fn_config IS NOT NULL THEN
        RAISE EXCEPTION '[PREVALIDACIÓN FALLIDA] admin.provisionar_codigos_sistema_empresa ausente o con atributos de seguridad inesperados.';
    END IF;

    -- 6. Verificar estado previo de migración 050 en admin.schema_migrations
    SELECT status INTO v_mig50_status
    FROM admin.schema_migrations
    WHERE migration_id = '050_modulo_cotizaciones.sql';

    IF v_mig50_status IN ('APPLIED', 'BASELINE') THEN
        RAISE EXCEPTION '[PREVALIDACIÓN FALLIDA] La migración 050_modulo_cotizaciones.sql ya figura como %.', v_mig50_status;
    END IF;

    RAISE NOTICE '[PREVALIDACIÓN 050 OK] Todas las comprobaciones bloqueantes de solo lectura pasaron exitosamente.';
END $$;

-- Consulta informativa de cierre (solo lectura)
SELECT current_database() AS database_activa,
       current_user AS usuario_activo,
       (SELECT COUNT(*) FROM admin.empresa) AS total_empresas,
       (SELECT MAX(sequence_number) FROM admin.schema_migrations WHERE status IN ('APPLIED', 'BASELINE')) AS ultima_migracion_aplicada;
