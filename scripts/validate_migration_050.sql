-- ============================================================================
-- SCRIPT DE VALIDACIÓN POST-MIGRACIÓN BLOQUEANTE: validate_migration_050.sql
-- MODULE: Cotizaciones (Verificación integral Fase 02.1.1)
-- DESCRIPTION:
--   Ejecuta aserciones bloqueantes de SOLO LECTURA tras aplicar 050_modulo_cotizaciones.sql.
--   Lanza RAISE EXCEPTION descriptivo si falta cualquier objeto, trigger, secuencia,
--   constraint, índice, estado, privilegio efectivo, numerador o registro de migración.
-- ============================================================================

DO $$
DECLARE
    v_cnt INTEGER;
    v_empresas INTEGER;
    v_cot_nums INTEGER;
    v_prev_nums INTEGER;
    v_fn_def TEXT;
    v_mig_status TEXT;
    v_op_role TEXT;
BEGIN
    -- 1. Verificar existencia exacta de las 5 tablas nuevas
    SELECT COUNT(*) INTO v_cnt
    FROM information_schema.tables
    WHERE table_schema = 'admin'
      AND table_name IN (
        'estado_cotizacion', 'cotizaciones', 'cotizacion_detalle',
        'cotizacion_historial', 'cotizacion_conversion'
      );
    IF v_cnt <> 5 THEN
        RAISE EXCEPTION '[VALIDACIÓN 050 FALLIDA] Se esperaban 5 tablas en admin; encontradas: %.', v_cnt;
    END IF;

    -- 2. Verificar existencia de las 5 secuencias nuevas
    SELECT COUNT(*) INTO v_cnt
    FROM information_schema.sequences
    WHERE sequence_schema = 'admin'
      AND sequence_name IN (
        'estado_cotizacion_estado_cotizacion_id_seq',
        'cotizaciones_cotizacion_id_seq',
        'cotizacion_detalle_cotizacion_detalle_id_seq',
        'cotizacion_historial_cotizacion_historial_id_seq',
        'cotizacion_conversion_cotizacion_conversion_id_seq'
      );
    IF v_cnt <> 5 THEN
        RAISE EXCEPTION '[VALIDACIÓN 050 FALLIDA] Se esperaban 5 secuencias nuevas en admin; encontradas: %.', v_cnt;
    END IF;

    -- 3. Verificar los 7 estados oficiales
    SELECT COUNT(*) INTO v_cnt
    FROM admin.estado_cotizacion
    WHERE codigo IN ('BORRADOR', 'EMITIDA', 'APROBADA', 'RECHAZADA', 'VENCIDA', 'CONVERTIDA', 'ANULADA')
      AND activo = true;
    IF v_cnt <> 7 THEN
        RAISE EXCEPTION '[VALIDACIÓN 050 FALLIDA] Se esperaban 7 estados activos en admin.estado_cotizacion; encontrados: %.', v_cnt;
    END IF;

    -- 4. Verificar constraints críticos (impuesto, NaN/Infinity, FKs compuestas, conversión única, actor historial)
    SELECT COUNT(*) INTO v_cnt
    FROM pg_constraint
    WHERE conname IN (
        'uq_cotizaciones_empresa_id_cotizacion_id',
        'chk_cotizaciones_importes_finitos_positivos',
        'chk_cotizaciones_impuesto_calculo',
        'chk_cotizaciones_descuento_composicion',
        'chk_cotizaciones_base_imponible',
        'chk_cotizaciones_total',
        'fk_cotizacion_detalle_empresa_cotizacion',
        'fk_cotizacion_historial_empresa_cotizacion',
        'chk_cotizacion_historial_actor',
        'fk_cotizacion_conversion_empresa_cotizacion',
        'uq_cotizacion_conversion_cotizacion'
    );
    IF v_cnt <> 11 THEN
        RAISE EXCEPTION '[VALIDACIÓN 050 FALLIDA] Faltan constraints críticos esperados (% de 11 presentes).', v_cnt;
    END IF;

    -- 5. Verificar los 8 índices esperados
    SELECT COUNT(*) INTO v_cnt
    FROM pg_indexes
    WHERE schemaname = 'admin'
      AND indexname IN (
        'idx_cotizaciones_empresa_estado',
        'idx_cotizaciones_empresa_cliente',
        'idx_cotizaciones_empresa_fecha_emision',
        'idx_cotizaciones_empresa_fecha_vencimiento',
        'idx_cotizacion_detalle_cotizacion_id',
        'idx_cotizacion_detalle_empresa_cotizacion',
        'idx_cotizacion_historial_cotizacion',
        'idx_cotizacion_conversion_empresa'
      );
    IF v_cnt <> 8 THEN
        RAISE EXCEPTION '[VALIDACIÓN 050 FALLIDA] Se esperaban 8 índices nuevos; encontrados: %.', v_cnt;
    END IF;

    -- 6. Verificar los 4 triggers habilitados ('O' = Origin enabled)
    SELECT COUNT(*) INTO v_cnt
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'admin'
      AND NOT t.tgisinternal
      AND t.tgenabled IN ('O', 'A')
      AND t.tgname IN (
        'trg_cotizaciones_proteccion',
        'trg_cotizacion_detalle_integridad',
        'trg_cotizacion_historial_inmutable',
        'trg_cotizacion_conversion_integridad'
      );
    IF v_cnt <> 4 THEN
        RAISE EXCEPTION '[VALIDACIÓN 050 FALLIDA] Se esperaban 4 triggers activos; encontrados: %.', v_cnt;
    END IF;

    -- 7. Verificar privilegios efectivos para roles operativos presentes (biker / bikers_test)
    FOREACH v_op_role IN ARRAY ARRAY['biker', 'bikers_test'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_op_role) THEN
            IF NOT has_table_privilege(v_op_role, 'admin.cotizaciones', 'SELECT, INSERT, UPDATE')
               OR NOT has_table_privilege(v_op_role, 'admin.cotizacion_historial', 'SELECT, INSERT')
               OR NOT has_sequence_privilege(v_op_role, 'admin.cotizaciones_cotizacion_id_seq', 'USAGE') THEN
                RAISE EXCEPTION '[VALIDACIÓN 050 FALLIDA] Privilegios operativos mínimos ausentes para rol %.', v_op_role;
            END IF;

            -- Si el rol NO es dueño de estado_cotizacion ni de historial, validar aislamiento estricto
            IF v_op_role <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'admin.estado_cotizacion'::regclass) THEN
                IF has_sequence_privilege(v_op_role, 'admin.estado_cotizacion_estado_cotizacion_id_seq', 'USAGE') THEN
                    RAISE EXCEPTION '[VALIDACIÓN 050 FALLIDA] Rol operativo % recibió USAGE innecesario sobre secuencia de estado_cotizacion.', v_op_role;
                END IF;
            END IF;

            IF v_op_role <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'admin.cotizacion_historial'::regclass) THEN
                IF has_table_privilege(v_op_role, 'admin.cotizacion_historial', 'UPDATE, DELETE, TRUNCATE') THEN
                    RAISE EXCEPTION '[VALIDACIÓN 050 FALLIDA] Rol operativo % posee permisos destructivos sobre cotizacion_historial.', v_op_role;
                END IF;
            END IF;
        END IF;
    END LOOP;

    -- 8. Verificar numerador ID 17 ('COTIZACION') por empresa y preservación de anteriores (1..16)
    SELECT COUNT(*) INTO v_empresas FROM admin.empresa;
    SELECT COUNT(*) INTO v_cot_nums
    FROM admin.codigo_sistema
    WHERE codigo_sistema_id = 17 AND tipo_transaccion = 'COTIZACION' AND prefijo = 'COT' AND es_catalogo = false AND activo = true;

    IF v_cot_nums <> v_empresas THEN
        RAISE EXCEPTION '[VALIDACIÓN 050 FALLIDA] Numerador COTIZACION (ID 17) presente en % de % empresa(s).', v_cot_nums, v_empresas;
    END IF;

    SELECT COUNT(*) INTO v_prev_nums
    FROM admin.codigo_sistema
    WHERE codigo_sistema_id < 17;
    IF v_prev_nums = 0 THEN
        RAISE EXCEPTION '[VALIDACIÓN 050 FALLIDA] No se detectaron numeradores previos (< 17). Posible pérdida accidental.';
    END IF;

    -- 9. Verificar actualización limpia de provisionar_codigos_sistema_empresa
    SELECT pg_get_functiondef(p.oid) INTO v_fn_def
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'admin'
      AND p.proname = 'provisionar_codigos_sistema_empresa'
      AND pg_get_function_identity_arguments(p.oid) = 'p_empresa_id integer';

    IF v_fn_def NOT LIKE '%COTIZACION%' OR v_fn_def NOT LIKE '%DEVOLUCION_REPUESTO_TALLER%' THEN
        RAISE EXCEPTION '[VALIDACIÓN 050 FALLIDA] admin.provisionar_codigos_sistema_empresa no preserva los códigos previos junto con COTIZACION.';
    END IF;

    -- 10. Verificar registro en admin.schema_migrations
    SELECT status INTO v_mig_status
    FROM admin.schema_migrations
    WHERE migration_id = '050_modulo_cotizaciones.sql' AND sequence_number = 50;

    IF v_mig_status IS DISTINCT FROM 'APPLIED' THEN
        RAISE EXCEPTION '[VALIDACIÓN 050 FALLIDA] Registro de migración 050 en admin.schema_migrations inválido (status=%).', COALESCE(v_mig_status, 'AUSENTE');
    END IF;

    RAISE NOTICE '[VALIDACIÓN 050 OK] Todas las comprobaciones bloqueantes de post-migración pasaron exitosamente.';
END $$;

-- Consultas de evidencia de solo lectura
SELECT c.relname AS tabla, pg_get_userbyid(c.relowner) AS propietario
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'admin'
  AND c.relname IN ('estado_cotizacion', 'cotizaciones', 'cotizacion_detalle', 'cotizacion_historial', 'cotizacion_conversion')
ORDER BY c.relname;

SELECT cs.empresa_id, cs.codigo_sistema_id, cs.tipo_transaccion, cs.prefijo, cs.ultimo_numero, cs.activo
FROM admin.codigo_sistema cs
WHERE cs.codigo_sistema_id = 17
ORDER BY cs.empresa_id;
