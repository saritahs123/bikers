import type { QuoteCatalogsResponseDto } from "@/lib/quotes/quoteTypes";

export type QuoteCatalogProduct = QuoteCatalogsResponseDto["productos"][number];
export type QuoteCatalogWarehouse = QuoteCatalogsResponseDto["almacenes"][number];

export interface AssignedProductWarehouse {
  almacen_id: number;
  codigo: string;
  nombre: string;
  label: string;
  cantidad_disponible: number;
}

/**
 * Resuelve los almacenes asignados a un producto desde `stock_referencial` (`admin.existencias_producto`),
 * priorizando los que tienen stock positivo, mayor disponibilidad y menor `almacen_id`.
 */
export function getAssignedProductWarehouses(
  product: QuoteCatalogProduct | null | undefined,
  almacenes: QuoteCatalogWarehouse[]
): AssignedProductWarehouse[] {
  if (!product || !Array.isArray(product.stock_referencial) || product.stock_referencial.length === 0) {
    return [];
  }

  const warehouseMap = new Map<number, QuoteCatalogWarehouse>();
  for (const warehouse of almacenes) {
    warehouseMap.set(warehouse.almacen_id, warehouse);
  }

  const seenIds = new Set<number>();
  const resolved: AssignedProductWarehouse[] = [];

  for (const stock of product.stock_referencial) {
    if (seenIds.has(stock.almacen_id)) continue;
    seenIds.add(stock.almacen_id);

    const catalogWarehouse = warehouseMap.get(stock.almacen_id);
    const codigo = catalogWarehouse?.codigo?.trim() || "";
    const nombre = catalogWarehouse?.nombre?.trim() || stock.almacen_nombre;
    const label = codigo ? `${codigo} — ${nombre}` : nombre;

    resolved.push({
      almacen_id: stock.almacen_id,
      codigo,
      nombre,
      label,
      cantidad_disponible: Number(stock.cantidad_disponible || 0),
    });
  }

  resolved.sort((a, b) => {
    const aHasStock = a.cantidad_disponible > 0 ? 1 : 0;
    const bHasStock = b.cantidad_disponible > 0 ? 1 : 0;
    if (aHasStock !== bHasStock) return bHasStock - aHasStock;
    if (a.cantidad_disponible !== b.cantidad_disponible) {
      return b.cantidad_disponible - a.cantidad_disponible;
    }
    return a.almacen_id - b.almacen_id;
  });

  return resolved;
}

/**
 * Devuelve el `almacen_id` serializado por defecto para un producto según sus almacenes asignados.
 */
export function resolveDefaultProductWarehouseId(assigned: AssignedProductWarehouse[]): string {
  return assigned.length > 0 ? String(assigned[0].almacen_id) : "";
}
