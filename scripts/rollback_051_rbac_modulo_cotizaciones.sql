-- ============================================================================
-- SCRIPT DE REVERSIÓN CONTROLADA: rollback_051_rbac_modulo_cotizaciones.sql
-- UBICACIÓN: scripts/rollback_051_rbac_modulo_cotizaciones.sql (FUERA DE migrations/)
-- MODULE: Cotizaciones (Reversión de Seguridad RBAC — Migración 051)
-- DESCRIPTION:
--   Revierte exclusivamente los registros creados por 051_rbac_modulo_cotizaciones.sql
--   protegiendo configuraciones de seguridad posteriores, permisos ajenos y
--   migraciones dependientes.
-- ============================================================================

BEGIN;

-- 1. Bloquear si existen migraciones posteriores (> 51) o permisos personalizados posteriores
DO $$
DECLARE
    v_dep_migs INTEGER := 0;
    v_mod_cot_id INTEGER;
    v_custom_after INTEGER := 0;
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'admin' AND table_name = 'schema_migrations'
    ) THEN
        SELECT COUNT(*) INTO v_dep_migs
        FROM admin.schema_migrations
        WHERE sequence_number > 51 AND status IN ('APPLIED', 'BASELINE');

        IF v_dep_migs > 0 THEN
            RAISE EXCEPTION '[BLOQUEO ROLLBACK 051] Existen % migración(es) posterior(es) (> 51) aplicadas.', v_dep_migs;
        END IF;
    END IF;

    SELECT modulo_sistema_id INTO v_mod_cot_id
    FROM admin.modulo_sistema
    WHERE codigo = 'COTIZACIONES'
    LIMIT 1;

    IF v_mod_cot_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'admin' AND table_name = 'usuario_permiso_personalizado'
    ) THEN
        SELECT COUNT(*) INTO v_custom_after
        FROM admin.usuario_permiso_personalizado upp
        WHERE upp.modulo_sistema_id = v_mod_cot_id
           OR upp.pantalla_id IN (
               SELECT pantalla_id FROM admin.pantalla_sistema WHERE modulo_sistema_id = v_mod_cot_id
           );

        IF v_custom_after > 0 THEN
            RAISE EXCEPTION '[BLOQUEO ROLLBACK 051] Existen % permiso(s) personalizado(s) de usuario configurados para COTIZACIONES. Revóquelos manualmente antes de revertir.', v_custom_after;
        END IF;
    END IF;
END $$;

-- 2. Eliminar exclusivamente matrices, pantallas y módulo de COTIZACIONES (sin CASCADE)
DO $$
DECLARE
    v_mod_cot_id INTEGER;
    v_screen_ids INTEGER[];
BEGIN
    SELECT modulo_sistema_id INTO v_mod_cot_id
    FROM admin.modulo_sistema
    WHERE codigo = 'COTIZACIONES'
    LIMIT 1;

    IF v_mod_cot_id IS NOT NULL THEN
        SELECT ARRAY_AGG(pantalla_id) INTO v_screen_ids
        FROM admin.pantalla_sistema
        WHERE modulo_sistema_id = v_mod_cot_id
          AND codigo IN (
              'COTIZACIONES_CREAR',
              'COTIZACIONES_CONSULTA',
              'COTIZACIONES_REPORTE',
              'COTIZACIONES_DETALLE'
          );

        IF v_screen_ids IS NOT NULL THEN
            DELETE FROM admin.matriz_acceso_pantalla WHERE pantalla_id = ANY(v_screen_ids);
            DELETE FROM admin.pantalla_sistema WHERE pantalla_id = ANY(v_screen_ids);
        END IF;

        DELETE FROM admin.matriz_acceso_rol WHERE modulo_sistema_id = v_mod_cot_id;
        DELETE FROM admin.modulo_sistema WHERE modulo_sistema_id = v_mod_cot_id;
    END IF;

    -- Restaurar orden numérico previo de los módulos canónicos subsiguientes
    UPDATE admin.modulo_sistema SET orden = 3, fecha_actualizacion = clock_timestamp() WHERE codigo = 'FACTURACION'   AND orden = 4;
    UPDATE admin.modulo_sistema SET orden = 4, fecha_actualizacion = clock_timestamp() WHERE codigo = 'CRM'           AND orden = 5;
    UPDATE admin.modulo_sistema SET orden = 5, fecha_actualizacion = clock_timestamp() WHERE codigo = 'INVENTARIO'    AND orden = 6;
    UPDATE admin.modulo_sistema SET orden = 6, fecha_actualizacion = clock_timestamp() WHERE codigo = 'REPORTES'      AND orden = 7;
    UPDATE admin.modulo_sistema SET orden = 7, fecha_actualizacion = clock_timestamp() WHERE codigo = 'CONFIGURACION' AND orden = 8;
    UPDATE admin.modulo_sistema SET orden = 8, fecha_actualizacion = clock_timestamp() WHERE codigo = 'SEGURIDAD'     AND orden = 9;
END $$;

-- 3. Limpiar únicamente el registro exacto en admin.schema_migrations
DELETE FROM admin.schema_migrations
WHERE migration_id = '051_rbac_modulo_cotizaciones.sql'
  AND sequence_number = 51;

COMMIT;
