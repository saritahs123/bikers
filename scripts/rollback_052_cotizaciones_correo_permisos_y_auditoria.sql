-- ============================================================================
-- ROLLBACK PROTEGIDO: rollback_052_cotizaciones_correo_permisos_y_auditoria.sql
-- UBICACIÓN: scripts/proposals/ (FUERA DE migrations/)
-- DESCRIPCIÓN:
--   Revierte de forma transaccional y estrictamente segura únicamente los objetos
--   creados por la propuesta 052, bloqueándose ante:
--   - Ambiente no autorizado.
--   - Migraciones posteriores (> 52) aplicadas.
--   - Registros históricos existentes en admin.cotizacion_envio_email.
--   - Permisos personalizados configurados sobre COTIZACIONES_ENVIAR_CORREO.
--   - Pantalla de origen ajena o incompatible.
--   Prohibido DROP CASCADE y reinicio de secuencias existentes.
-- ============================================================================

BEGIN;

DO $$
DECLARE
    v_dep_migs INTEGER := 0;
    v_send_rows INTEGER := 0;
    v_custom_perms INTEGER := 0;
    v_scr_id INTEGER;
    v_scr_tipo TEXT;
    v_scr_ruta TEXT;
    v_mod_cot_id INTEGER;
BEGIN
    IF current_database() NOT IN ('bikers_dbtest', 'bikers_cotizaciones_rehearsal', 'bikers_cotizaciones_email_rehearsal') THEN
        RAISE EXCEPTION '[BLOQUEO ROLLBACK 052] Base de datos no autorizada: %.', current_database();
    END IF;

    -- Bloqueo explícito de migraciones dependientes posteriores (> 52)
    SELECT COUNT(*) INTO v_dep_migs
    FROM admin.schema_migrations
    WHERE sequence_number > 52 AND status IN ('APPLIED', 'BASELINE');
    IF v_dep_migs > 0 THEN
        RAISE EXCEPTION '[BLOQUEO ROLLBACK 052] Existen % migración(es) posterior(es) (> 52) aplicadas.', v_dep_migs;
    END IF;

    -- Bloquear tabla y catálogo antes de validar datos
    IF to_regclass('admin.cotizacion_envio_email') IS NOT NULL THEN
        LOCK TABLE admin.cotizacion_envio_email IN ACCESS EXCLUSIVE MODE;
        SELECT COUNT(*) INTO v_send_rows FROM admin.cotizacion_envio_email;
        IF v_send_rows > 0 THEN
            RAISE EXCEPTION '[BLOQUEO ROLLBACK 052] Existen % registro(s) en admin.cotizacion_envio_email. No se permite eliminar historial auditado.', v_send_rows;
        END IF;
    END IF;

    SELECT modulo_sistema_id INTO v_mod_cot_id FROM admin.modulo_sistema WHERE codigo = 'COTIZACIONES' LIMIT 1;

    LOCK TABLE admin.pantalla_sistema IN SHARE ROW EXCLUSIVE MODE;
    SELECT pantalla_id, tipo, ruta INTO v_scr_id, v_scr_tipo, v_scr_ruta
    FROM admin.pantalla_sistema
    WHERE codigo = 'COTIZACIONES_ENVIAR_CORREO'
    LIMIT 1;

    IF v_scr_id IS NOT NULL THEN
        IF v_scr_tipo <> 'ACCION' OR v_scr_ruta <> '/quotes/actions/send-email' THEN
            RAISE EXCEPTION '[BLOQUEO ROLLBACK 052] La pantalla COTIZACIONES_ENVIAR_CORREO no coincide con la definición exacta de 052 (tipo=%, ruta=%).',
                v_scr_tipo, v_scr_ruta;
        END IF;

        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='admin' AND table_name='usuario_permiso_personalizado') THEN
            SELECT COUNT(*) INTO v_custom_perms
            FROM admin.usuario_permiso_personalizado
            WHERE pantalla_id = v_scr_id;
            IF v_custom_perms > 0 THEN
                RAISE EXCEPTION '[BLOQUEO ROLLBACK 052] Existen % permiso(s) personalizado(s) sobre COTIZACIONES_ENVIAR_CORREO.', v_custom_perms;
            END IF;
        END IF;

        DELETE FROM admin.matriz_acceso_pantalla WHERE pantalla_id = v_scr_id;
        DELETE FROM admin.pantalla_sistema WHERE pantalla_id = v_scr_id AND (v_mod_cot_id IS NULL OR modulo_sistema_id = v_mod_cot_id);
    END IF;

    -- Eliminar exclusivamente objetos de 052 en orden inverso (SIN CASCADE)
    DROP INDEX IF EXISTS admin.idx_cotizacion_envio_email_conciliacion;
    DROP INDEX IF EXISTS admin.idx_cotizacion_envio_email_lookup;
    DROP INDEX IF EXISTS admin.uq_cotizacion_envio_en_vuelo;
    DROP TRIGGER IF EXISTS trg_cotizacion_envio_email_guard ON admin.cotizacion_envio_email;
    DROP TABLE IF EXISTS admin.cotizacion_envio_email;
    DROP FUNCTION IF EXISTS admin.fn_trg_cotizacion_envio_email_guard();

    -- Limpiar únicamente el registro exacto en admin.schema_migrations
    DELETE FROM admin.schema_migrations
    WHERE sequence_number = 52
      AND (migration_id LIKE '052_%' OR name LIKE '052_%');
END $$;

COMMIT;
