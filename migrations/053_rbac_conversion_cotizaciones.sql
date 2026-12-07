-- ============================================================================
-- PROPUESTA — MIGRATION 053 (PENDIENTE DE APROBACIÓN DEFINITIVA PARA BIKERS_DBTEST)
-- UBICACIÓN ACTUAL: scripts/proposals/053_rbac_conversion_cotizaciones.sql
-- DESCRIPCIÓN (FASE 07.2):
--   1. Prevalidación bloqueante estricta de 050, 051, 052 y ausencia de secuencia 53.
--   2. Registra dos acciones RBAC independientes bajo el módulo COTIZACIONES:
--      - COTIZACIONES_CONVERTIR_FACTURA (/quotes/actions/convert-invoice)
--      - COTIZACIONES_CONVERTIR_ORDEN   (/quotes/actions/convert-work-order)
--   3. Las acciones tienen tipo='ACCION', permanecen ocultas en Sidebar y
--      preservadas por navigationSync.ts sin modificar permisos previos.
--   4. Matriz inicial propuesta por identidad nominal:
--      - Administrador General y Administrador de Empresa: puede_ver=true, puede_crear=true.
--      - Supervisor Comercial y demás roles: denegado inicialmente (false).
--   5. La ejecución efectiva exige además permiso de creación en el módulo destino.
-- MODELO TRANSACCIONAL: Compatible con migrationCore.js (sin BEGIN/COMMIT propios).
-- ============================================================================

DO $$
DECLARE
    v_mod_cot_id INTEGER;
    v_mig50 TEXT;
    v_mig51 TEXT;
    v_mig52 TEXT;
    v_mig53 TEXT;
    v_existing INTEGER;
    v_role_admin_gen INTEGER;
    v_role_admin_emp INTEGER;
BEGIN
    SELECT status INTO v_mig50 FROM admin.schema_migrations WHERE migration_id = '050_modulo_cotizaciones.sql';
    IF v_mig50 IS DISTINCT FROM 'APPLIED' THEN
        RAISE EXCEPTION '[BLOQUEO 053] 050_modulo_cotizaciones.sql debe estar APPLIED (actual: %).', COALESCE(v_mig50, 'AUSENTE');
    END IF;

    SELECT status INTO v_mig51 FROM admin.schema_migrations WHERE migration_id = '051_rbac_modulo_cotizaciones.sql';
    IF v_mig51 IS DISTINCT FROM 'APPLIED' THEN
        RAISE EXCEPTION '[BLOQUEO 053] 051_rbac_modulo_cotizaciones.sql debe estar APPLIED (actual: %).', COALESCE(v_mig51, 'AUSENTE');
    END IF;

    SELECT status INTO v_mig52 FROM admin.schema_migrations WHERE migration_id = '052_cotizaciones_correo_permisos_y_auditoria.sql';
    IF v_mig52 IS DISTINCT FROM 'APPLIED' THEN
        RAISE EXCEPTION '[BLOQUEO 053] 052_cotizaciones_correo_permisos_y_auditoria.sql debe estar APPLIED (actual: %).', COALESCE(v_mig52, 'AUSENTE');
    END IF;

    SELECT status INTO v_mig53 FROM admin.schema_migrations WHERE sequence_number = 53;
    IF v_mig53 IS NOT NULL THEN
        RAISE EXCEPTION '[BLOQUEO 053] La secuencia 53 ya figura registrada en admin.schema_migrations (%).', v_mig53;
    END IF;

    SELECT modulo_sistema_id INTO v_mod_cot_id
    FROM admin.modulo_sistema
    WHERE codigo = 'COTIZACIONES' AND estado = 'ACTIVO';
    IF v_mod_cot_id IS NULL THEN
        RAISE EXCEPTION '[BLOQUEO 053] Falta módulo activo COTIZACIONES en admin.modulo_sistema.';
    END IF;

    SELECT COUNT(*) INTO v_existing
    FROM admin.pantalla_sistema
    WHERE UPPER(codigo) IN ('COTIZACIONES_CONVERTIR_FACTURA', 'COTIZACIONES_CONVERTIR_ORDEN')
       OR ruta IN ('/quotes/actions/convert-invoice', '/quotes/actions/convert-work-order');
    IF v_existing > 0 THEN
        RAISE EXCEPTION '[BLOQUEO 053] Ya existe alguna pantalla/acción de conversión en admin.pantalla_sistema (% filas).', v_existing;
    END IF;

    SELECT rol_funcional_id INTO v_role_admin_gen
    FROM admin.rol_funcional
    WHERE UPPER(TRIM(TRANSLATE(nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) = 'ADMINISTRADOR GENERAL'
      AND estado = 'ACTIVO';

    SELECT rol_funcional_id INTO v_role_admin_emp
    FROM admin.rol_funcional
    WHERE UPPER(TRIM(TRANSLATE(nombre, 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou'))) = 'ADMINISTRADOR DE EMPRESA'
      AND estado = 'ACTIVO';

    IF v_role_admin_gen IS NULL OR v_role_admin_emp IS NULL THEN
        RAISE EXCEPTION '[BLOQUEO 053] Faltan roles nominales activos requeridos (AdminGeneral=%, AdminEmpresa=%).',
            v_role_admin_gen, v_role_admin_emp;
    END IF;
END $$;

DO $$
DECLARE
    v_mod_cot_id INTEGER;
    v_scr_fac_id INTEGER;
    v_scr_ot_id INTEGER;
    v_role RECORD;
    v_norm_role TEXT;
    v_allow BOOLEAN;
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
        'COTIZACIONES_CONVERTIR_FACTURA',
        'Convertir cotización a factura',
        '/quotes/actions/convert-invoice',
        'ACCION',
        6,
        true,
        clock_timestamp(),
        clock_timestamp()
    )
    RETURNING pantalla_id INTO v_scr_fac_id;

    INSERT INTO admin.pantalla_sistema (
        modulo_sistema_id, codigo, nombre, ruta, tipo, orden, activo, fecha_creacion, fecha_actualizacion
    ) VALUES (
        v_mod_cot_id,
        'COTIZACIONES_CONVERTIR_ORDEN',
        'Convertir cotización a orden de trabajo',
        '/quotes/actions/convert-work-order',
        'ACCION',
        7,
        true,
        clock_timestamp(),
        clock_timestamp()
    )
    RETURNING pantalla_id INTO v_scr_ot_id;

    FOR v_role IN SELECT rol_funcional_id, nombre FROM admin.rol_funcional ORDER BY rol_funcional_id LOOP
        v_norm_role := UPPER(TRIM(TRANSLATE(COALESCE(v_role.nombre, ''), 'ÁÉÍÓÚáéíóú', 'AEIOUaeiou')));
        v_allow := v_norm_role IN (
            'ADMINISTRADOR GENERAL',
            'ADMINISTRADOR DE EMPRESA'
        );

        INSERT INTO admin.matriz_acceso_pantalla (
            rol_funcional_id, pantalla_id,
            puede_ver, puede_crear, puede_editar, puede_inactivar,
            puede_exportar, puede_importar, puede_aprobar, puede_asignar,
            puede_mover, puede_cerrar, puede_reabrir, puede_eliminar,
            estado, fecha_creacion, fecha_actualizacion
        ) VALUES (
            v_role.rol_funcional_id,
            v_scr_fac_id,
            v_allow, v_allow,
            false, false, false, false, false, false, false, false, false, false,
            'ACTIVO',
            clock_timestamp(),
            clock_timestamp()
        );

        INSERT INTO admin.matriz_acceso_pantalla (
            rol_funcional_id, pantalla_id,
            puede_ver, puede_crear, puede_editar, puede_inactivar,
            puede_exportar, puede_importar, puede_aprobar, puede_asignar,
            puede_mover, puede_cerrar, puede_reabrir, puede_eliminar,
            estado, fecha_creacion, fecha_actualizacion
        ) VALUES (
            v_role.rol_funcional_id,
            v_scr_ot_id,
            v_allow, v_allow,
            false, false, false, false, false, false, false, false, false, false,
            'ACTIVO',
            clock_timestamp(),
            clock_timestamp()
        );
    END LOOP;
END $$;
