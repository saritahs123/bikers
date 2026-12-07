-- ============================================================================
-- ROLLBACK PROTEGIDO — PROPUESTA 055: OPTIMIZACIÓN DE ÍNDICES DE COTIZACIONES
-- UBICACIÓN: scripts/proposals/rollback_055_optimizacion_indices_cotizaciones.sql
-- ============================================================================

DROP INDEX IF EXISTS admin.idx_cotizaciones_empresa_fecha_creacion;

ANALYZE admin.cotizaciones;

DELETE FROM admin.schema_migrations
WHERE migration_id = '055_optimizacion_indices_cotizaciones.sql'
   OR sequence_number = 55;
