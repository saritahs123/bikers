-- ============================================================================
-- PREVALIDACIÓN — PROPUESTA 057: AJUSTES COMERCIALES SUPERVISADOS DE TALLER
-- UBICACIÓN: scripts/proposals/prevalidate_migration_057.sql
-- ============================================================================

DO $$
DECLARE
    v_mig54 TEXT;
    v_mig55 TEXT;
    v_mig56 TEXT;
    v_mig57 TEXT;
    v_mod_taller_id INTEGER;
    v_existing_screen INTEGER;
    v_existing_cols INTEGER;
    v_role_admin_gen INTEGER;
    v_role_admin_emp INTEGER;
BEGIN
    SELECT status INTO v_mig54 FROM admin.schema_migrations WHERE sequence_number = 54 AND status IN ('APPLIED', 'BASELINE');
    SELECT status INTO v_mig55 FROM admin.schema_migrations WHERE sequence_number = 55 AND status IN ('APPLIED', 'BASELINE');
    SELECT status INTO v_mig56 FROM admin.schema_migrations WHERE sequence_number = 56 AND status IN ('APPLIED', 'BASELINE');

    IF v_mig54 IS NULL OR v_mig55 IS NULL OR v_mig56 IS NULL THEN
        RAISE EXCEPTION '[PREVAL 057] Requiere 054, 055 y 056 aplicadas/baseline (54=%, 55=%, 56=%).',
            v_mig54, v_mig55, v_mig56;
    END IF;

    SELECT status INTO v_mig57 FROM admin.schema_migrations WHERE sequence_number = 57;
    IF v_mig57 IS NOT NULL THEN
        RAISE EXCEPTION '[PREVAL 057] La secuencia 57 ya está registrada (%).', v_mig57;
    END IF;

    SELECT modulo_sistema_id INTO v_mod_taller_id
    FROM admin.modulo_sistema
    WHERE UPPER(codigo) = 'TALLER' AND estado = 'ACTIVO'
    LIMIT 1;
    IF v_mod_taller_id IS NULL THEN
        RAISE EXCEPTION '[PREVAL 057] Módulo TALLER no encontrado o inactivo.';
    END IF;

    SELECT COUNT(*)::int INTO v_existing_screen
    FROM admin.pantalla_sistema
    WHERE UPPER(codigo) = 'TALLER_AJUSTE_COMERCIAL'
       OR ruta = '/workshop/actions/commercial-adjustment';
    IF v_existing_screen > 0 THEN
        RAISE EXCEPTION '[PREVAL 057] Ya existe pantalla/acción TALLER_AJUSTE_COMERCIAL.';
    END IF;

    IF to_regclass('admin.orden_trabajo_ajuste_comercial') IS NOT NULL THEN
        RAISE EXCEPTION '[PREVAL 057] La tabla admin.orden_trabajo_ajuste_comercial ya existe.';
    END IF;

    SELECT COUNT(*)::int INTO v_existing_cols
    FROM information_schema.columns
    WHERE table_schema = 'admin'
      AND table_name IN ('orden_servicios', 'orden_productos')
      AND column_name IN ('excluida_alcance', 'cantidad_ajustada', 'descuento_manual_ajustado', 'descuento_nivel_ajustado');
    IF v_existing_cols > 0 THEN
        RAISE EXCEPTION '[PREVAL 057] Columnas de ajuste 057 ya existen (%).', v_existing_cols;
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
        RAISE EXCEPTION '[PREVAL 057] Faltan roles nominales activos (AdminGeneral=%, AdminEmpresa=%).',
            v_role_admin_gen, v_role_admin_emp;
    END IF;

    RAISE NOTICE '[PREVAL 057 OK] Prerrequisitos verificados para TALLER_AJUSTE_COMERCIAL, extensión de OT y admin.orden_trabajo_ajuste_comercial.';
END $$;
