-- ============================================================================
-- PREVALIDACIÓN BLOQUEANTE: prevalidate_migration_052.sql (SOLO LECTURA)
-- MODULE: Cotizaciones (Propuesta 052 — Correo, Persistencia e Idempotencia)
-- ============================================================================

DO $$
DECLARE
    v_mig50 TEXT;
    v_mig51 TEXT;
    v_mig52_seq INTEGER;
    v_mod_cot_id INTEGER;
    v_col_emp_type TEXT;
    v_col_cot_type TEXT;
    v_col_usr_type TEXT;
    v_uq_cnt INTEGER;
    v_conflict_screens INTEGER;
    v_roles_match INTEGER;
BEGIN
    IF current_database() NOT IN ('bikers_dbtest', 'bikers_cotizaciones_rehearsal', 'bikers_cotizaciones_email_rehearsal') THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 052 BLOQUEADA] Base de datos no reconocida para pruebas controladas: %.', current_database();
    END IF;

    SELECT status INTO v_mig50 FROM admin.schema_migrations WHERE migration_id = '050_modulo_cotizaciones.sql';
    IF v_mig50 IS DISTINCT FROM 'APPLIED' THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 052 FALLIDA] 050_modulo_cotizaciones.sql debe estar APPLIED (actual: %).', COALESCE(v_mig50, 'AUSENTE');
    END IF;

    SELECT status INTO v_mig51 FROM admin.schema_migrations WHERE migration_id = '051_rbac_modulo_cotizaciones.sql';
    IF v_mig51 IS DISTINCT FROM 'APPLIED' THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 052 FALLIDA] 051_rbac_modulo_cotizaciones.sql debe estar APPLIED (actual: %).', COALESCE(v_mig51, 'AUSENTE');
    END IF;

    SELECT COUNT(*) INTO v_mig52_seq FROM admin.schema_migrations WHERE sequence_number = 52;
    IF v_mig52_seq > 0 THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 052 FALLIDA] El identificador de migración 52 ya está ocupado en schema_migrations.';
    END IF;

    SELECT modulo_sistema_id INTO v_mod_cot_id
    FROM admin.modulo_sistema
    WHERE codigo = 'COTIZACIONES' AND estado = 'ACTIVO';
    IF v_mod_cot_id IS NULL THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 052 FALLIDA] Módulo COTIZACIONES ausente o inactivo.';
    END IF;

    -- Compatibilidad estricta de tipos de FK
    SELECT data_type INTO v_col_emp_type FROM information_schema.columns WHERE table_schema='admin' AND table_name='empresa' AND column_name='empresa_id';
    SELECT data_type INTO v_col_cot_type FROM information_schema.columns WHERE table_schema='admin' AND table_name='cotizaciones' AND column_name='cotizacion_id';
    SELECT data_type INTO v_col_usr_type FROM information_schema.columns WHERE table_schema='admin' AND table_name='usuario' AND column_name='usuario_id';
    IF v_col_emp_type <> 'integer' OR v_col_cot_type <> 'integer' OR v_col_usr_type <> 'integer' THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 052 FALLIDA] Tipos incompatibles en FK (emp=%, cot=%, usr=%).',
            v_col_emp_type, v_col_cot_type, v_col_usr_type;
    END IF;

    -- Existencia de llave única compuesta (empresa_id, cotizacion_id) en admin.cotizaciones
    SELECT COUNT(*) INTO v_uq_cnt
    FROM pg_constraint c
    JOIN pg_attribute a1 ON a1.attrelid = c.conrelid AND a1.attnum = c.conkey[1]
    JOIN pg_attribute a2 ON a2.attrelid = c.conrelid AND a2.attnum = c.conkey[2]
    WHERE c.conrelid = 'admin.cotizaciones'::regclass
      AND c.contype IN ('p', 'u')
      AND array_length(c.conkey, 1) = 2
      AND a1.attname = 'empresa_id' AND a2.attname = 'cotizacion_id';
    IF v_uq_cnt < 1 THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 052 FALLIDA] Falta UNIQUE/PK (empresa_id, cotizacion_id) en admin.cotizaciones.';
    END IF;

    -- Verificar compatibilidad de catálogo de pantallas y ausencia de objetos previos incompatibles
    IF to_regclass('admin.cotizacion_envio_email') IS NOT NULL THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 052 FALLIDA] La tabla admin.cotizacion_envio_email ya existe previamente.';
    END IF;

    SELECT COUNT(*) INTO v_conflict_screens
    FROM admin.pantalla_sistema
    WHERE UPPER(codigo) = 'COTIZACIONES_ENVIAR_CORREO'
       OR ruta = '/quotes/actions/send-email';
    IF v_conflict_screens > 0 THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 052 FALLIDA] Conflicto de código/ruta para COTIZACIONES_ENVIAR_CORREO (% filas).', v_conflict_screens;
    END IF;

    -- Validar identidad nominal exacta de los 3 roles autorizados activos
    SELECT COUNT(*) INTO v_roles_match
    FROM admin.rol_funcional
    WHERE estado = 'ACTIVO'
      AND UPPER(TRIM(TRANSLATE(nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) IN (
          'ADMINISTRADOR GENERAL',
          'ADMINISTRADOR DE EMPRESA',
          'SUPERVISOR COMERCIAL'
      );
    IF v_roles_match <> 3 THEN
        RAISE EXCEPTION '[PREVALIDACIÓN 052 FALLIDA] Se esperaban exactamente 3 roles nominales activos compatibles; detectados: %.', v_roles_match;
    END IF;

    RAISE NOTICE '[PREVALIDACIÓN 052 OK] Prerrequisitos verificados para ejecutar 052.';
END $$;
