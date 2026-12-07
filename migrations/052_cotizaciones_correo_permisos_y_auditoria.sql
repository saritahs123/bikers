-- ============================================================================
-- PROPUESTA CORREGIDA — MIGRATION 052 (NO EJECUTADA / PENDIENTE DE APROBACIÓN)
-- UBICACIÓN ACTUAL: scripts/proposals/052_cotizaciones_correo_permisos_y_auditoria.sql
-- DESCRIPCIÓN (FASE 06.1):
--   1. Prevalidación bloqueante estricta de estructura previa y roles reales por nombre.
--   2. Tabla transaccional admin.cotizacion_envio_email con integridad multiempresa,
--      restricciones SHA-256 / MIME / tamaños, máquina de estados por trigger,
--      inmutabilidad de solicitud original, bloqueo de DELETE/TRUNCATE y exclusión
--      concurrente (uq_cotizacion_envio_en_vuelo).
--   3. Registro de acción RBAC independiente COTIZACIONES_ENVIAR_CORREO (tipo='ACCION',
--      ruta='/quotes/actions/send-email') oculta del Sidebar y protegida contra
--      sobrescritura de navigationSync, otorgada por identidad nominal únicamente a
--      Administrador General, Administrador de Empresa y Supervisor Comercial
--      (edición de destinatario denegada inicialmente para todos).
--   4. Privilegios PostgreSQL mínimos sin ALL SEQUENCES ni DELETE/TRUNCATE operativo.
-- MODELO TRANSACCIONAL: Compatible con migrationCore.js (sin BEGIN/COMMIT propios).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. VERIFICACIÓN BLOQUEANTE DE PRERREQUISITOS Y NO-ENMASCARAMIENTO
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_mod_cot_id INTEGER;
    v_mig50 TEXT;
    v_mig51 TEXT;
    v_mig52 TEXT;
    v_has_uq_cot BOOLEAN;
    v_role_admin_gen INTEGER;
    v_role_admin_emp INTEGER;
    v_role_sup_com INTEGER;
    v_existing_screen_mod INTEGER;
BEGIN
    SELECT status INTO v_mig50 FROM admin.schema_migrations WHERE migration_id = '050_modulo_cotizaciones.sql';
    IF v_mig50 IS DISTINCT FROM 'APPLIED' THEN
        RAISE EXCEPTION '[BLOQUEO 052] Migración 050 debe estar APPLIED (estado: %).', COALESCE(v_mig50, 'AUSENTE');
    END IF;

    SELECT status INTO v_mig51 FROM admin.schema_migrations WHERE migration_id = '051_rbac_modulo_cotizaciones.sql';
    IF v_mig51 IS DISTINCT FROM 'APPLIED' THEN
        RAISE EXCEPTION '[BLOQUEO 052] Migración 051 debe estar APPLIED (estado: %).', COALESCE(v_mig51, 'AUSENTE');
    END IF;

    SELECT status INTO v_mig52 FROM admin.schema_migrations WHERE sequence_number = 52;
    IF v_mig52 IS NOT NULL THEN
        RAISE EXCEPTION '[BLOQUEO 052] Ya existe un registro de secuencia 52 en admin.schema_migrations (%).', v_mig52;
    END IF;

    SELECT modulo_sistema_id INTO v_mod_cot_id
    FROM admin.modulo_sistema
    WHERE codigo = 'COTIZACIONES' AND estado = 'ACTIVO';
    IF v_mod_cot_id IS NULL THEN
        RAISE EXCEPTION '[BLOQUEO 052] Falta el módulo activo COTIZACIONES en admin.modulo_sistema.';
    END IF;

    -- Verificar llave única compuesta (empresa_id, cotizacion_id) requerida para FK multiempresa
    SELECT EXISTS (
        SELECT 1
        FROM pg_constraint c
        JOIN pg_attribute a1 ON a1.attrelid = c.conrelid AND a1.attnum = c.conkey[1]
        JOIN pg_attribute a2 ON a2.attrelid = c.conrelid AND a2.attnum = c.conkey[2]
        WHERE c.conrelid = 'admin.cotizaciones'::regclass
          AND c.contype IN ('p', 'u')
          AND array_length(c.conkey, 1) = 2
          AND a1.attname = 'empresa_id'
          AND a2.attname = 'cotizacion_id'
    ) INTO v_has_uq_cot;
    IF NOT v_has_uq_cot THEN
        RAISE EXCEPTION '[BLOQUEO 052] admin.cotizaciones no posee llave única/primaria (empresa_id, cotizacion_id).';
    END IF;

    -- Verificar ausencia de tabla previa incompatible (no enmascarar con IF NOT EXISTS a ciegas)
    IF to_regclass('admin.cotizacion_envio_email') IS NOT NULL THEN
        RAISE EXCEPTION '[BLOQUEO 052] Ya existe admin.cotizacion_envio_email previo; aborte y verifique antes de continuar.';
    END IF;

    -- Verificar ausencia de colisión previa en pantalla_sistema
    SELECT modulo_sistema_id INTO v_existing_screen_mod
    FROM admin.pantalla_sistema
    WHERE UPPER(codigo) = 'COTIZACIONES_ENVIAR_CORREO'
       OR ruta = '/quotes/actions/send-email'
    LIMIT 1;
    IF v_existing_screen_mod IS NOT NULL THEN
        RAISE EXCEPTION '[BLOQUEO 052] Ya existe pantalla/acción con código COTIZACIONES_ENVIAR_CORREO o ruta /quotes/actions/send-email (módulo %).', v_existing_screen_mod;
    END IF;

    -- Resolver roles autorizados por identidad nominal normalizada (nunca asumir IDs ciegos)
    SELECT rol_funcional_id INTO v_role_admin_gen
    FROM admin.rol_funcional
    WHERE UPPER(TRIM(TRANSLATE(nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) = 'ADMINISTRADOR GENERAL'
      AND estado = 'ACTIVO';
    SELECT rol_funcional_id INTO v_role_admin_emp
    FROM admin.rol_funcional
    WHERE UPPER(TRIM(TRANSLATE(nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) = 'ADMINISTRADOR DE EMPRESA'
      AND estado = 'ACTIVO';
    SELECT rol_funcional_id INTO v_role_sup_com
    FROM admin.rol_funcional
    WHERE UPPER(TRIM(TRANSLATE(nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) = 'SUPERVISOR COMERCIAL'
      AND estado = 'ACTIVO';

    IF v_role_admin_gen IS NULL OR v_role_admin_emp IS NULL OR v_role_sup_com IS NULL THEN
        RAISE EXCEPTION '[BLOQUEO 052] Faltan roles nominales requeridos activos (AdminGeneral=%, AdminEmpresa=%, SupComercial=%).',
            v_role_admin_gen, v_role_admin_emp, v_role_sup_com;
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. TABLA TRANSACCIONAL DE ENVÍOS E IDEMPOTENCIA PERSISTENTE
-- ----------------------------------------------------------------------------
CREATE TABLE admin.cotizacion_envio_email (
    envio_email_id SERIAL PRIMARY KEY,
    empresa_id INTEGER NOT NULL REFERENCES admin.empresa(empresa_id) ON DELETE RESTRICT,
    cotizacion_id INTEGER NOT NULL,
    usuario_id INTEGER NOT NULL REFERENCES admin.usuario(usuario_id) ON DELETE RESTRICT,
    idempotency_key VARCHAR(128) NOT NULL,
    payload_hash CHAR(64) NOT NULL,
    correlation_id VARCHAR(64) NOT NULL,
    estado_envio VARCHAR(30) NOT NULL DEFAULT 'SOLICITADA',
    destinatario_enmascarado VARCHAR(255) NOT NULL,
    archivo_adjunto VARCHAR(160) NOT NULL,
    mime_type VARCHAR(80) NOT NULL DEFAULT 'application/pdf',
    tamano_documento_bytes INTEGER NOT NULL,
    tamano_mime_bytes INTEGER NOT NULL,
    provider_message_id VARCHAR(255),
    error_code VARCHAR(80),
    es_simulado BOOLEAN NOT NULL DEFAULT false,
    evidencia_conciliacion JSONB,
    usuario_conciliacion INTEGER REFERENCES admin.usuario(usuario_id) ON DELETE RESTRICT,
    fecha_creacion TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    fecha_actualizacion TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT fk_cotizacion_envio_email_cotizacion
        FOREIGN KEY (empresa_id, cotizacion_id)
        REFERENCES admin.cotizaciones(empresa_id, cotizacion_id)
        ON DELETE RESTRICT,
    CONSTRAINT uq_cotizacion_envio_email_idempotency
        UNIQUE (empresa_id, cotizacion_id, idempotency_key),
    CONSTRAINT uq_cotizacion_envio_email_correlation
        UNIQUE (correlation_id),
    CONSTRAINT chk_cotizacion_envio_idem_fmt
        CHECK (char_length(idempotency_key) BETWEEN 8 AND 128 AND idempotency_key ~ '^[A-Za-z0-9._:-]+$'),
    CONSTRAINT chk_cotizacion_envio_hash_sha256
        CHECK (payload_hash ~ '^[a-f0-9]{64}$'),
    CONSTRAINT chk_cotizacion_envio_corr_fmt
        CHECK (char_length(correlation_id) BETWEEN 8 AND 64 AND correlation_id ~ '^[A-Za-z0-9._:-]+$'),
    CONSTRAINT chk_cotizacion_envio_dest_mask
        CHECK (char_length(destinatario_enmascarado) BETWEEN 5 AND 255 AND destinatario_enmascarado ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    CONSTRAINT chk_cotizacion_envio_archivo_fmt
        CHECK (char_length(archivo_adjunto) BETWEEN 5 AND 160 AND archivo_adjunto ~ '^[A-Za-z0-9._-]+\.pdf$'),
    CONSTRAINT chk_cotizacion_envio_mime
        CHECK (mime_type = 'application/pdf'),
    CONSTRAINT chk_cotizacion_envio_tamanos
        CHECK (
            tamano_documento_bytes > 0
            AND tamano_documento_bytes <= 7340032
            AND tamano_mime_bytes > tamano_documento_bytes
            AND tamano_mime_bytes <= 10485760
        ),
    CONSTRAINT chk_cotizacion_envio_estado
        CHECK (estado_envio IN (
            'SOLICITADA',
            'EN_PROCESO',
            'ACEPTADA_PROVEEDOR',
            'FALLIDA',
            'RESULTADO_INCIERTO',
            'SIMULADA'
        )),
    CONSTRAINT chk_cotizacion_envio_coherencia_resultado
        CHECK (
            (estado_envio IN ('SOLICITADA', 'EN_PROCESO') AND provider_message_id IS NULL AND error_code IS NULL)
            OR
            (estado_envio = 'ACEPTADA_PROVEEDOR' AND es_simulado = false AND provider_message_id IS NOT NULL AND char_length(BTRIM(provider_message_id)) > 0 AND error_code IS NULL)
            OR
            (estado_envio = 'SIMULADA' AND es_simulado = true AND provider_message_id IS NOT NULL AND char_length(BTRIM(provider_message_id)) > 0 AND error_code IS NULL)
            OR
            (estado_envio = 'FALLIDA' AND provider_message_id IS NULL AND error_code IS NOT NULL AND char_length(BTRIM(error_code)) > 0)
            OR
            (estado_envio = 'RESULTADO_INCIERTO' AND error_code IS NOT NULL AND char_length(BTRIM(error_code)) > 0)
        )
);

COMMENT ON TABLE admin.cotizacion_envio_email IS 'Auditoría transaccional e idempotencia distribuida de envíos de cotizaciones por correo (Fase 06.1). No almacena cuerpos ni PDFs binarios; ACEPTADA_PROVEEDOR indica aceptación por SES, no entrega final.';

-- Índices operativos y de exclusión concurrente
CREATE UNIQUE INDEX uq_cotizacion_envio_en_vuelo
    ON admin.cotizacion_envio_email(empresa_id, cotizacion_id)
    WHERE estado_envio IN ('SOLICITADA', 'EN_PROCESO');

CREATE INDEX idx_cotizacion_envio_email_lookup
    ON admin.cotizacion_envio_email(empresa_id, cotizacion_id, fecha_creacion DESC);

CREATE INDEX idx_cotizacion_envio_email_conciliacion
    ON admin.cotizacion_envio_email(estado_envio, fecha_actualizacion DESC)
    WHERE estado_envio IN ('EN_PROCESO', 'RESULTADO_INCIERTO');

-- ----------------------------------------------------------------------------
-- 3. TRIGGERS DE INTEGRIDAD, MÁQUINA DE ESTADOS, INMUTABILIDAD Y AUDITORÍA
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin.fn_trg_cotizacion_envio_email_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_user_empresa INTEGER;
    v_user_rol INTEGER;
    v_user_estado TEXT;
    v_is_super BOOLEAN := false;
    v_has_extra_emp BOOLEAN := false;
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.fecha_creacion := clock_timestamp();
        NEW.fecha_actualizacion := NEW.fecha_creacion;

        IF NEW.estado_envio NOT IN ('SOLICITADA', 'EN_PROCESO') THEN
            RAISE EXCEPTION '[INTEGRIDAD 052] Toda solicitud nueva debe iniciar en SOLICITADA o EN_PROCESO (recibido: %).', NEW.estado_envio
                USING ERRCODE = 'P0001';
        END IF;

        -- Validar usuario activo e integridad multiempresa
        SELECT u.empresa_id, u.rol_principal_id, UPPER(COALESCE(u.estado, 'ACTIVO'))
        INTO v_user_empresa, v_user_rol, v_user_estado
        FROM admin.usuario u
        WHERE u.usuario_id = NEW.usuario_id;

        IF v_user_estado <> 'ACTIVO' THEN
            RAISE EXCEPTION '[SEGURIDAD 052] Usuario % inactivo o inexistente.', NEW.usuario_id
                USING ERRCODE = 'P0001';
        END IF;

        IF v_user_empresa <> NEW.empresa_id THEN
            SELECT EXISTS (
                SELECT 1 FROM admin.rol_funcional rf
                WHERE rf.rol_funcional_id = v_user_rol
                  AND UPPER(TRIM(TRANSLATE(rf.nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) = 'ADMINISTRADOR GENERAL'
                  AND rf.estado = 'ACTIVO'
            ) INTO v_is_super;

            IF to_regclass('admin.usuario_empresa') IS NOT NULL THEN
                EXECUTE 'SELECT EXISTS (SELECT 1 FROM admin.usuario_empresa WHERE usuario_id = $1 AND empresa_id = $2)'
                INTO v_has_extra_emp USING NEW.usuario_id, NEW.empresa_id;
            END IF;

            IF NOT v_is_super AND NOT v_has_extra_emp THEN
                RAISE EXCEPTION '[AISLAMIENTO 052] El usuario % no pertenece a la empresa %.', NEW.usuario_id, NEW.empresa_id
                    USING ERRCODE = 'P0001';
            END IF;
        END IF;

        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        -- Preservar inmutabilidad absoluta de identidad y datos originales de la solicitud
        IF NEW.envio_email_id IS DISTINCT FROM OLD.envio_email_id
           OR NEW.empresa_id IS DISTINCT FROM OLD.empresa_id
           OR NEW.cotizacion_id IS DISTINCT FROM OLD.cotizacion_id
           OR NEW.usuario_id IS DISTINCT FROM OLD.usuario_id
           OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
           OR NEW.payload_hash IS DISTINCT FROM OLD.payload_hash
           OR NEW.correlation_id IS DISTINCT FROM OLD.correlation_id
           OR NEW.destinatario_enmascarado IS DISTINCT FROM OLD.destinatario_enmascarado
           OR NEW.archivo_adjunto IS DISTINCT FROM OLD.archivo_adjunto
           OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
           OR NEW.tamano_documento_bytes IS DISTINCT FROM OLD.tamano_documento_bytes
           OR NEW.tamano_mime_bytes IS DISTINCT FROM OLD.tamano_mime_bytes
           OR NEW.fecha_creacion IS DISTINCT FROM OLD.fecha_creacion THEN
            RAISE EXCEPTION '[INMUTABILIDAD 052] No está permitido modificar datos originales de solicitud de envío %.', OLD.envio_email_id
                USING ERRCODE = 'P0001';
        END IF;

        NEW.fecha_actualizacion := clock_timestamp();

        IF NEW.estado_envio = OLD.estado_envio THEN
            RAISE EXCEPTION '[ESTADO 052] No se permiten actualizaciones redundantes sin transición válida en %.', OLD.estado_envio
                USING ERRCODE = 'P0001';
        END IF;

        -- Máquina de estados estricta
        IF OLD.estado_envio = 'SOLICITADA' THEN
            IF NEW.estado_envio NOT IN ('EN_PROCESO', 'FALLIDA', 'RESULTADO_INCIERTO') THEN
                RAISE EXCEPTION '[ESTADO 052] Transición inválida desde SOLICITADA hacia %.', NEW.estado_envio
                    USING ERRCODE = 'P0001';
            END IF;
        ELSIF OLD.estado_envio = 'EN_PROCESO' THEN
            IF NEW.estado_envio NOT IN ('ACEPTADA_PROVEEDOR', 'SIMULADA', 'FALLIDA', 'RESULTADO_INCIERTO') THEN
                RAISE EXCEPTION '[ESTADO 052] Transición inválida desde EN_PROCESO hacia %.', NEW.estado_envio
                    USING ERRCODE = 'P0001';
            END IF;
        ELSIF OLD.estado_envio IN ('ACEPTADA_PROVEEDOR', 'SIMULADA', 'FALLIDA') THEN
            RAISE EXCEPTION '[INMUTABILIDAD 052] El estado terminal % no admite modificaciones.', OLD.estado_envio
                USING ERRCODE = 'P0001';
        ELSIF OLD.estado_envio = 'RESULTADO_INCIERTO' THEN
            IF NEW.estado_envio NOT IN ('ACEPTADA_PROVEEDOR', 'SIMULADA', 'FALLIDA') THEN
                RAISE EXCEPTION '[ESTADO 052] RESULTADO_INCIERTO solo puede conciliarse hacia ACEPTADA_PROVEEDOR, SIMULADA o FALLIDA (recibido: %).', NEW.estado_envio
                    USING ERRCODE = 'P0001';
            END IF;
            IF NEW.usuario_conciliacion IS NULL
               OR NEW.evidencia_conciliacion IS NULL
               OR NOT (NEW.evidencia_conciliacion ? 'motivo')
               OR NOT (NEW.evidencia_conciliacion ? 'metodo') THEN
                RAISE EXCEPTION '[CONCILIACIÓN 052] Para conciliar RESULTADO_INCIERTO debe proporcionar usuario_conciliacion y evidencia_conciliacion (motivo y metodo).'
                    USING ERRCODE = 'P0001';
            END IF;
        END IF;

        RETURN NEW;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION '[INMUTABILIDAD 052] No está permitido eliminar registros de auditoría de envío de cotizaciones.'
            USING ERRCODE = 'P0001';
    END IF;

    RETURN NULL;
END;
$$;

CREATE TRIGGER trg_cotizacion_envio_email_guard
    BEFORE INSERT OR UPDATE OR DELETE ON admin.cotizacion_envio_email
    FOR EACH ROW
    EXECUTE FUNCTION admin.fn_trg_cotizacion_envio_email_guard();

-- ----------------------------------------------------------------------------
-- 4. ACCIÓN RBAC INDEPENDIENTE: COTIZACIONES_ENVIAR_CORREO
--    - tipo='ACCION', oculta en Sidebar, preservada por navigationSync.ts
--    - Solo Administrador General, Administrador de Empresa y Supervisor Comercial
--      obtienen envío permitido inicialmente (puede_ver/puede_crear=true).
--    - Modificación de destinatario (puede_editar) denegada para TODOS inicialmente.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_mod_cot_id INTEGER;
    v_scr_email_id INTEGER;
    v_role RECORD;
    v_norm_role TEXT;
    v_allow_send BOOLEAN;
    v_max_p INTEGER;
    v_seq_p BIGINT;
    v_max_mp INTEGER;
    v_seq_mp BIGINT;
BEGIN
    SELECT modulo_sistema_id INTO v_mod_cot_id
    FROM admin.modulo_sistema
    WHERE codigo = 'COTIZACIONES' AND estado = 'ACTIVO';

    SELECT COALESCE(MAX(pantalla_id), 0) INTO v_max_p FROM admin.pantalla_sistema;
    SELECT last_value INTO v_seq_p FROM admin.pantalla_sistema_pantalla_id_seq;
    IF v_seq_p < v_max_p THEN
        PERFORM setval('admin.pantalla_sistema_pantalla_id_seq', v_max_p, true);
    END IF;

    SELECT COALESCE(MAX(matriz_pantalla_id), 0) INTO v_max_mp FROM admin.matriz_acceso_pantalla;
    SELECT last_value INTO v_seq_mp FROM admin.matriz_acceso_pantalla_matriz_pantalla_id_seq;
    IF v_seq_mp < v_max_mp THEN
        PERFORM setval('admin.matriz_acceso_pantalla_matriz_pantalla_id_seq', v_max_mp, true);
    END IF;

    INSERT INTO admin.pantalla_sistema (
        modulo_sistema_id, codigo, nombre, ruta, tipo, orden, activo, fecha_creacion, fecha_actualizacion
    ) VALUES (
        v_mod_cot_id,
        'COTIZACIONES_ENVIAR_CORREO',
        'Enviar cotización por correo electrónico',
        '/quotes/actions/send-email',
        'ACCION',
        5,
        true,
        clock_timestamp(),
        clock_timestamp()
    )
    RETURNING pantalla_id INTO v_scr_email_id;

    FOR v_role IN SELECT rol_funcional_id, nombre FROM admin.rol_funcional ORDER BY rol_funcional_id LOOP
        v_norm_role := UPPER(TRIM(TRANSLATE(COALESCE(v_role.nombre, ''), 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou')));
        v_allow_send := v_norm_role IN (
            'ADMINISTRADOR GENERAL',
            'ADMINISTRADOR DE EMPRESA',
            'SUPERVISOR COMERCIAL'
        );

        INSERT INTO admin.matriz_acceso_pantalla (
            rol_funcional_id, pantalla_id,
            puede_ver, puede_crear, puede_editar, puede_inactivar,
            puede_exportar, puede_importar, puede_aprobar, puede_asignar,
            puede_mover, puede_cerrar, puede_reabrir, puede_eliminar,
            estado, fecha_creacion, fecha_actualizacion
        ) VALUES (
            v_role.rol_funcional_id,
            v_scr_email_id,
            v_allow_send,
            v_allow_send,
            false, -- Modificación de destinatario denegada inicialmente para TODOS los roles
            false, false, false, false, false, false, false, false, false,
            'ACTIVO',
            clock_timestamp(),
            clock_timestamp()
        );
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 5. PRIVILEGIOS POSTGRESQL DE MÍNIMO PRIVILEGIO SOBRE LOS NUEVOS OBJETOS
-- ----------------------------------------------------------------------------
REVOKE ALL ON admin.cotizacion_envio_email FROM PUBLIC;
REVOKE ALL ON SEQUENCE admin.cotizacion_envio_email_envio_email_id_seq FROM PUBLIC;

DO $$
DECLARE
    v_role_op TEXT;
BEGIN
    FOREACH v_role_op IN ARRAY ARRAY['biker', 'bikers_test'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role_op) THEN
            EXECUTE format('GRANT SELECT, INSERT ON admin.cotizacion_envio_email TO %I', v_role_op);
            EXECUTE format(
                'GRANT UPDATE (estado_envio, provider_message_id, error_code, es_simulado, evidencia_conciliacion, usuario_conciliacion, fecha_actualizacion) ON admin.cotizacion_envio_email TO %I',
                v_role_op
            );
            EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE admin.cotizacion_envio_email_envio_email_id_seq TO %I', v_role_op);

            IF v_role_op <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'admin.cotizacion_envio_email'::regclass) THEN
                EXECUTE format('REVOKE DELETE, TRUNCATE ON admin.cotizacion_envio_email FROM %I', v_role_op);
            END IF;
        END IF;
    END LOOP;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bikers_admin') THEN
        GRANT SELECT, INSERT, UPDATE ON admin.cotizacion_envio_email TO bikers_admin;
        GRANT USAGE, SELECT ON SEQUENCE admin.cotizacion_envio_email_envio_email_id_seq TO bikers_admin;
        IF 'bikers_admin' <> (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'admin.cotizacion_envio_email'::regclass) THEN
            REVOKE DELETE, TRUNCATE ON admin.cotizacion_envio_email FROM bikers_admin;
        END IF;
    END IF;
END $$;
