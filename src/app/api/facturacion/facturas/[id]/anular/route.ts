import { NextRequest, NextResponse } from "next/server";
import { getWorkshopSession, getScreenPermissions } from "@/lib/workshop-session";
import {
  anularFactura,
  AnularFacturaBody,
  AnulacionFacturaError,
} from "@/lib/billing/invoiceCancellationService";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, context: RouteParams) {
  const session = await getWorkshopSession();
  if (!session || !session.empresa_id || !session.usuario_id) {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: "Sesión no válida o expirada." },
      { status: 401 }
    );
  }

  const perms = await getScreenPermissions("FACTURACION_FACTURAS", session.usuario_id);
  if (!perms.puede_aprobar) {
    return NextResponse.json(
      { error: "FORBIDDEN", message: "No tienes permisos para anular facturas en el sistema. Se requiere el privilegio APROBAR." },
      { status: 403 }
    );
  }

  const { id } = await context.params;
  const facturaId = parseInt(id, 10);
  if (isNaN(facturaId) || facturaId <= 0) {
    return NextResponse.json(
      { error: "INVALID_ID", message: "Identificador de factura no válido." },
      { status: 400 }
    );
  }

  let body: AnularFacturaBody = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "BAD_REQUEST", message: "El cuerpo de la petición debe ser un objeto JSON válido." },
      { status: 400 }
    );
  }

  try {
    const result = await anularFactura(facturaId, session.empresa_id, session.usuario_id, body);
    return NextResponse.json(result);
  } catch (err: unknown) {
    if (err instanceof AnulacionFacturaError) {
      return NextResponse.json(
        { error: err.code, message: err.message, details: err.details },
        { status: err.statusCode }
      );
    }
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error("Error en POST /api/facturacion/facturas/[id]/anular:", err);

    if (errorMsg.includes("CATALOGO_DEV_VENTA_NO_CONFIGURADO")) {
      return NextResponse.json(
        {
          error: "CATALOGO_DEV_VENTA_NO_CONFIGURADO",
          message: "El tipo de movimiento DEV_VENTA no está configurado en el catálogo del sistema.",
          details: errorMsg
        },
        { status: 500 }
      );
    }

    if (errorMsg.includes("INVENTARIO_FACTURA_INCONSISTENTE")) {
      return NextResponse.json(
        {
          error: "INVENTARIO_FACTURA_INCONSISTENTE",
          message: "No se encontró la salida original de inventario de uno o más productos de la factura.",
          details: errorMsg
        },
        { status: 409 }
      );
    }

    return NextResponse.json(
      {
        error: "ERROR_ANULAR_FACTURA",
        message: "Ocurrió un error al anular la factura y procesar los reversos de inventario.",
        details: errorMsg
      },
      { status: 500 }
    );
  }
}
