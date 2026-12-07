-- ============================================================================
-- MIGRATION: 051_rbac_modulo_cotizaciones.sql
-- MODULE: Cotizaciones (Integración RBAC y Navegación — Fase 03)
-- DESCRIPTION:
--   1. Registra el módulo independiente COTIZACIONES en admin.modulo_sistema en
--      orden 3 (entre TALLER=2 y FACTURACION=4), ajustando el orden numérico de
--      los módulos canónicos subsiguientes sin renombrar ni alterar permisos ajenos.
--   2. Registra las 4 pantallas del módulo en admin.pantalla_sistema:
--      - COTIZACIONES_CREAR    (/quotes/new)
--      - COTIZACIONES_CONSULTA (/quotes)
--      - COTIZACIONES_REPORTE  (/quotes/reports)
--      - COTIZACIONES_DETALLE  (/quotes/[id]) [no visible en Sidebar]
--   3. Inicializa políticas Fail-Closed en admin.matriz_acceso_rol y
--      admin.matriz_acceso_pantalla para todos los roles activos existentes,
--      aplicando principio de mínimo privilegio por rol sin sobrescribir permisos
--      preexistentes (ON CONFLICT DO NOTHING).
-- PRECAUCIÓN: No ejecutar en bikers_dbtest sin aprobación de la matriz RBAC por el propietario.
-- TRANSACTION MODEL: Envuelto atómicamente por migrationCore.js (sin BEGIN/COMMIT internos).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. PREVALIDACIÓN BLOQUEANTE DE ESTRUCTURA Y CONVENCIÓN RBAC
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_cnt INTEGER;
BEGIN
    SELECT COUNT(*) INTO v_cnt
    FROM information_schema.tables
    WHERE table_schema = 'admin'
      AND table_name IN (
        'modulo_sistema',
        'pantalla_sistema',
        'rol_funcional',
        'matriz_acceso_rol',
        'matriz_acceso_pantalla'
      );

    IF v_cnt <> 5 THEN
        RAISE EXCEPTION '[BLOQUEO 051] Faltan tablas fundamentales del esquema RBAC (% de 5 presentes).', v_cnt;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM admin.modulo_sistema
        WHERE codigo IN ('TALLER', 'FACTURACION')
    ) THEN
        RAISE EXCEPTION '[BLOQUEO 051] No se detectaron los módulos de referencia TALLER y FACTURACION.';
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 1. AJUSTAR ORDEN DE MÓDULOS CANÓNICOS SUBSIGUIENTES Y REGISTRAR COTIZACIONES
--    (TALLER=2, COTIZACIONES=3, FACTURACION=4, CRM=5, INVENTARIO=6,
--     REPORTES=7, CONFIGURACION=8, SEGURIDAD=9)
--    Nota: Solo renumera módulos canónicos cuya posición >= 3 para hacer espacio
--          exacto a COTIZACIONES sin renombrar ni inactivar módulos existentes.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_mod_cot_id INTEGER;
    v_next_mod_id INTEGER;
BEGIN
    SELECT modulo_sistema_id INTO v_mod_cot_id
    FROM admin.modulo_sistema
    WHERE UPPER(TRIM(codigo)) = 'COTIZACIONES'
       OR UPPER(TRANSLATE(TRIM(nombre), 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou')) = 'COTIZACIONES'
    LIMIT 1;

    -- Ajustar orden de módulos canónicos posteriores solo si aún están en posición <= 8 previa
    UPDATE admin.modulo_sistema SET orden = 9, fecha_actualizacion = clock_timestamp() WHERE codigo = 'SEGURIDAD'     AND orden = 8;
    UPDATE admin.modulo_sistema SET orden = 8, fecha_actualizacion = clock_timestamp() WHERE codigo = 'CONFIGURACION' AND orden = 7;
    UPDATE admin.modulo_sistema SET orden = 7, fecha_actualizacion = clock_timestamp() WHERE codigo = 'REPORTES'      AND orden = 6;
    UPDATE admin.modulo_sistema SET orden = 6, fecha_actualizacion = clock_timestamp() WHERE codigo = 'INVENTARIO'    AND orden = 5;
    UPDATE admin.modulo_sistema SET orden = 5, fecha_actualizacion = clock_timestamp() WHERE codigo = 'CRM'           AND orden = 4;
    UPDATE admin.modulo_sistema SET orden = 4, fecha_actualizacion = clock_timestamp() WHERE codigo = 'FACTURACION'   AND orden = 3;

    IF v_mod_cot_id IS NULL THEN
        SELECT COALESCE(MAX(modulo_sistema_id), 0) + 1 INTO v_next_mod_id
        FROM admin.modulo_sistema;

        INSERT INTO admin.modulo_sistema (
            modulo_sistema_id, codigo, nombre, orden, estado, fecha_creacion, fecha_actualizacion
        ) VALUES (
            v_next_mod_id, 'COTIZACIONES', 'COTIZACIONES', 3, 'ACTIVO', clock_timestamp(), clock_timestamp()
        );
    ELSE
        UPDATE admin.modulo_sistema
        SET orden = 3,
            estado = 'ACTIVO',
            fecha_actualizacion = clock_timestamp()
        WHERE modulo_sistema_id = v_mod_cot_id
          AND (orden <> 3 OR estado <> 'ACTIVO');
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. REGISTRAR LAS 4 PANTALLAS OFICIALES EN admin.pantalla_sistema
--    (Identificadores asignados dinámicamente mediante secuencia/DEFAULT)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_mod_cot_id INTEGER;
    v_seq_val BIGINT;
    v_max_id INTEGER;
BEGIN
    SELECT modulo_sistema_id INTO v_mod_cot_id
    FROM admin.modulo_sistema
    WHERE codigo = 'COTIZACIONES'
    LIMIT 1;

    IF v_mod_cot_id IS NULL THEN
        RAISE EXCEPTION '[BLOQUEO 051] No se pudo localizar el módulo COTIZACIONES tras su registro.';
    END IF;

    -- Sincronizar secuencia pantalla_sistema solo si estuviera rezagada respecto a MAX(pantalla_id)
    SELECT COALESCE(MAX(pantalla_id), 0) INTO v_max_id FROM admin.pantalla_sistema;
    SELECT last_value INTO v_seq_val FROM admin.pantalla_sistema_pantalla_id_seq;
    IF v_seq_val < v_max_id THEN
        PERFORM setval('admin.pantalla_sistema_pantalla_id_seq', v_max_id, true);
    END IF;

    -- Pantalla 1: Crear cotización (/quotes/new)
    IF NOT EXISTS (SELECT 1 FROM admin.pantalla_sistema WHERE codigo = 'COTIZACIONES_CREAR') THEN
        INSERT INTO admin.pantalla_sistema (
            modulo_sistema_id, codigo, nombre, ruta, tipo, orden, activo, fecha_creacion, fecha_actualizacion
        ) VALUES (
            v_mod_cot_id, 'COTIZACIONES_CREAR', 'Crear cotización', '/quotes/new', 'PANTALLA', 1, true, clock_timestamp(), clock_timestamp()
        );
    END IF;

    -- Pantalla 2: Consulta de cotizaciones (/quotes)
    IF NOT EXISTS (SELECT 1 FROM admin.pantalla_sistema WHERE codigo = 'COTIZACIONES_CONSULTA') THEN
        INSERT INTO admin.pantalla_sistema (
            modulo_sistema_id, codigo, nombre, ruta, tipo, orden, activo, fecha_creacion, fecha_actualizacion
        ) VALUES (
            v_mod_cot_id, 'COTIZACIONES_CONSULTA', 'Consulta de cotizaciones', '/quotes', 'PANTALLA', 2, true, clock_timestamp(), clock_timestamp()
        );
    END IF;

    -- Pantalla 3: Reporte de cotizaciones (/quotes/reports)
    IF NOT EXISTS (SELECT 1 FROM admin.pantalla_sistema WHERE codigo = 'COTIZACIONES_REPORTE') THEN
        INSERT INTO admin.pantalla_sistema (
            modulo_sistema_id, codigo, nombre, ruta, tipo, orden, activo, fecha_creacion, fecha_actualizacion
        ) VALUES (
            v_mod_cot_id, 'COTIZACIONES_REPORTE', 'Reporte de cotizaciones', '/quotes/reports', 'REPORTE', 3, true, clock_timestamp(), clock_timestamp()
        );
    END IF;

    -- Pantalla 4: Detalle de cotización (/quotes/[id]) — protegida, no visible en Sidebar
    IF NOT EXISTS (SELECT 1 FROM admin.pantalla_sistema WHERE codigo = 'COTIZACIONES_DETALLE') THEN
        INSERT INTO admin.pantalla_sistema (
            modulo_sistema_id, codigo, nombre, ruta, tipo, orden, activo, fecha_creacion, fecha_actualizacion
        ) VALUES (
            v_mod_cot_id, 'COTIZACIONES_DETALLE', 'Detalle de cotización', '/quotes/[id]', 'PANTALLA', 4, true, clock_timestamp(), clock_timestamp()
        );
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. ASIGNACIÓN DE PERMISOS PROPUESTA (MÍNIMO PRIVILEGIO + FAIL-CLOSED)
--    - Utiliza ON CONFLICT DO NOTHING para no sobrescribir permisos ya ajustados.
--    - Roles no incluidos explícitamente reciben todas las acciones en FALSE.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_mod_cot_id INTEGER;
    v_scr_crear_id INTEGER;
    v_scr_consulta_id INTEGER;
    v_scr_reporte_id INTEGER;
    v_scr_detalle_id INTEGER;
    v_role RECORD;
    v_next_mar_id INTEGER;
    v_seq_mp BIGINT;
    v_max_mp INTEGER;

    v_ver BOOLEAN;
    v_crear BOOLEAN;
    v_editar BOOLEAN;
    v_inactivar BOOLEAN;
    v_exportar BOOLEAN;
    v_importar BOOLEAN;
    v_aprobar BOOLEAN;
    v_asignar BOOLEAN;
    v_mover BOOLEAN;
    v_cerrar BOOLEAN;
    v_reabrir BOOLEAN;
    v_eliminar BOOLEAN;
BEGIN
    SELECT modulo_sistema_id INTO v_mod_cot_id FROM admin.modulo_sistema WHERE codigo = 'COTIZACIONES';
    SELECT pantalla_id INTO v_scr_crear_id    FROM admin.pantalla_sistema WHERE codigo = 'COTIZACIONES_CREAR';
    SELECT pantalla_id INTO v_scr_consulta_id FROM admin.pantalla_sistema WHERE codigo = 'COTIZACIONES_CONSULTA';
    SELECT pantalla_id INTO v_scr_reporte_id  FROM admin.pantalla_sistema WHERE codigo = 'COTIZACIONES_REPORTE';
    SELECT pantalla_id INTO v_scr_detalle_id  FROM admin.pantalla_sistema WHERE codigo = 'COTIZACIONES_DETALLE';

    SELECT COALESCE(MAX(matriz_acceso_rol_id), 0) INTO v_next_mar_id FROM admin.matriz_acceso_rol;

    SELECT COALESCE(MAX(matriz_pantalla_id), 0) INTO v_max_mp FROM admin.matriz_acceso_pantalla;
    SELECT last_value INTO v_seq_mp FROM admin.matriz_acceso_pantalla_matriz_pantalla_id_seq;
    IF v_seq_mp < v_max_mp THEN
        PERFORM setval('admin.matriz_acceso_pantalla_matriz_pantalla_id_seq', v_max_mp, true);
    END IF;

    -- 3.1 Matriz de Acceso por Módulo (admin.matriz_acceso_rol)
    FOR v_role IN SELECT rol_funcional_id, nombre FROM admin.rol_funcional ORDER BY rol_funcional_id LOOP
        v_ver := false; v_crear := false; v_editar := false; v_inactivar := false;
        v_exportar := false; v_importar := false; v_aprobar := false; v_asignar := false;
        v_mover := false; v_cerrar := false; v_reabrir := false; v_eliminar := false;

        IF v_role.rol_funcional_id = 1 THEN
            -- Rol 1: Administrador General
            v_ver := true; v_crear := true; v_editar := true; v_inactivar := true;
            v_exportar := true; v_importar := true; v_aprobar := true; v_asignar := true;
            v_mover := true; v_cerrar := true; v_reabrir := true; v_eliminar := true;
        ELSIF v_role.rol_funcional_id = 2 THEN
            -- Rol 2: Administrador de Empresa
            v_ver := true; v_crear := true; v_editar := true; v_inactivar := true;
            v_exportar := true; v_aprobar := true; v_cerrar := true; v_reabrir := true;
        ELSIF v_role.rol_funcional_id = 3 THEN
            -- Rol 3: Supervisor Comercial
            v_ver := true; v_crear := true; v_editar := true;
            v_exportar := true; v_aprobar := true; v_cerrar := true;
        ELSIF v_role.rol_funcional_id IN (6, 7, 8) THEN
            -- Roles 6 (Auditor), 7 (Analista Comercial), 8 (Consulta Ejecutiva): Solo lectura y exportación
            v_ver := true; v_exportar := true;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM admin.matriz_acceso_rol
            WHERE rol_funcional_id = v_role.rol_funcional_id AND modulo_sistema_id = v_mod_cot_id
        ) THEN
            v_next_mar_id := v_next_mar_id + 1;
            INSERT INTO admin.matriz_acceso_rol (
                matriz_acceso_rol_id, rol_funcional_id, modulo_sistema_id,
                puede_ver, puede_crear, puede_editar, puede_inactivar,
                puede_exportar, puede_importar, puede_aprobar, puede_asignar,
                puede_mover, puede_cerrar, puede_reabrir, puede_eliminar,
                estado, fecha_creacion, fecha_actualizacion
            ) VALUES (
                v_next_mar_id, v_role.rol_funcional_id, v_mod_cot_id,
                v_ver, v_crear, v_editar, v_inactivar,
                v_exportar, v_importar, v_aprobar, v_asignar,
                v_mover, v_cerrar, v_reabrir, v_eliminar,
                'ACTIVO', clock_timestamp(), clock_timestamp()
            )
            ON CONFLICT (rol_funcional_id, modulo_sistema_id) DO NOTHING;
        END IF;

        -- 3.2 Matriz de Acceso por Pantalla (admin.matriz_acceso_pantalla)
        -- A) COTIZACIONES_CREAR (/quotes/new) — Denegada para lectura pura (6, 7, 8) y roles sin acceso (4, 5, 9, 10+)
        INSERT INTO admin.matriz_acceso_pantalla (
            rol_funcional_id, pantalla_id,
            puede_ver, puede_crear, puede_editar, puede_inactivar,
            puede_exportar, puede_importar, puede_aprobar, puede_asignar,
            puede_mover, puede_cerrar, puede_reabrir, puede_eliminar,
            estado, fecha_creacion, fecha_actualizacion
        ) VALUES (
            v_role.rol_funcional_id, v_scr_crear_id,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3) THEN true ELSE false END,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3) THEN true ELSE false END,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3) THEN true ELSE false END,
            false,
            CASE WHEN v_role.rol_funcional_id IN (1, 2) THEN true ELSE false END,
            false,
            CASE WHEN v_role.rol_funcional_id = 1 THEN true ELSE false END,
            false, false, false, false,
            CASE WHEN v_role.rol_funcional_id = 1 THEN true ELSE false END,
            'ACTIVO', clock_timestamp(), clock_timestamp()
        )
        ON CONFLICT (rol_funcional_id, pantalla_id) DO NOTHING;

        -- B) COTIZACIONES_CONSULTA (/quotes)
        INSERT INTO admin.matriz_acceso_pantalla (
            rol_funcional_id, pantalla_id,
            puede_ver, puede_crear, puede_editar, puede_inactivar,
            puede_exportar, puede_importar, puede_aprobar, puede_asignar,
            puede_mover, puede_cerrar, puede_reabrir, puede_eliminar,
            estado, fecha_creacion, fecha_actualizacion
        ) VALUES (
            v_role.rol_funcional_id, v_scr_consulta_id,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3, 6, 7, 8) THEN true ELSE false END,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3) THEN true ELSE false END,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3) THEN true ELSE false END,
            CASE WHEN v_role.rol_funcional_id IN (1, 2) THEN true ELSE false END,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3, 6, 7, 8) THEN true ELSE false END,
            false,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3) THEN true ELSE false END,
            false, false,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3) THEN true ELSE false END,
            CASE WHEN v_role.rol_funcional_id IN (1, 2) THEN true ELSE false END,
            CASE WHEN v_role.rol_funcional_id = 1 THEN true ELSE false END,
            'ACTIVO', clock_timestamp(), clock_timestamp()
        )
        ON CONFLICT (rol_funcional_id, pantalla_id) DO NOTHING;

        -- C) COTIZACIONES_DETALLE (/quotes/[id]) — Oculta en Sidebar, protegida server-side
        INSERT INTO admin.matriz_acceso_pantalla (
            rol_funcional_id, pantalla_id,
            puede_ver, puede_crear, puede_editar, puede_inactivar,
            puede_exportar, puede_importar, puede_aprobar, puede_asignar,
            puede_mover, puede_cerrar, puede_reabrir, puede_eliminar,
            estado, fecha_creacion, fecha_actualizacion
        ) VALUES (
            v_role.rol_funcional_id, v_scr_detalle_id,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3, 6, 7, 8) THEN true ELSE false END,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3) THEN true ELSE false END,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3) THEN true ELSE false END,
            CASE WHEN v_role.rol_funcional_id IN (1, 2) THEN true ELSE false END,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3, 6, 7, 8) THEN true ELSE false END,
            false,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3) THEN true ELSE false END,
            false, false,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3) THEN true ELSE false END,
            CASE WHEN v_role.rol_funcional_id IN (1, 2) THEN true ELSE false END,
            CASE WHEN v_role.rol_funcional_id = 1 THEN true ELSE false END,
            'ACTIVO', clock_timestamp(), clock_timestamp()
        )
        ON CONFLICT (rol_funcional_id, pantalla_id) DO NOTHING;

        -- D) COTIZACIONES_REPORTE (/quotes/reports) — Solo lectura y exportación
        INSERT INTO admin.matriz_acceso_pantalla (
            rol_funcional_id, pantalla_id,
            puede_ver, puede_crear, puede_editar, puede_inactivar,
            puede_exportar, puede_importar, puede_aprobar, puede_asignar,
            puede_mover, puede_cerrar, puede_reabrir, puede_eliminar,
            estado, fecha_creacion, fecha_actualizacion
        ) VALUES (
            v_role.rol_funcional_id, v_scr_reporte_id,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3, 6, 7, 8) THEN true ELSE false END,
            false, false, false,
            CASE WHEN v_role.rol_funcional_id IN (1, 2, 3, 6, 7, 8) THEN true ELSE false END,
            false, false, false, false, false, false, false,
            'ACTIVO', clock_timestamp(), clock_timestamp()
        )
        ON CONFLICT (rol_funcional_id, pantalla_id) DO NOTHING;
    END LOOP;
END $$;
