import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import NecesidadCompra from "@/models/NecesidadCompra";
import ProductoProveedor from "@/models/ProductoProveedor";
import { requireSession, unauthorized, forbidden } from "@/lib/apiAuth";

/**
 * Costos por proveedor de los productos con necesidad pendiente, para sugerir
 * proveedor en "Por ordenar". Va aparte de la lista de necesidades para que
 * esta nunca espere a los costos, y sin el nombre del proveedor (la pantalla ya
 * trae el catálogo de proveedores): con miles de necesidades, resolver los
 * nombres aquí hacía la respuesta lenta y pesada.
 *
 * Respuesta: { [productoId]: [proveedorId, costoUnitario, esPrincipal][] },
 * cada lista ordenada del más barato al más caro.
 */
export async function GET(req: NextRequest) {
  const session = await requireSession(req);
  if (!session) return unauthorized();
  if (session.role !== "matriz") return forbidden();

  await connectDB();

  const productoIds = await NecesidadCompra.distinct("productoId", { estado: "pendiente" });
  if (productoIds.length === 0) return NextResponse.json({});

  const enlaces = await ProductoProveedor.find({ productoId: { $in: productoIds }, activo: true })
    .select("productoId proveedorId costoUnitario esPrincipal -_id")
    .sort({ costoUnitario: 1 })
    .lean<{ productoId: unknown; proveedorId: unknown; costoUnitario: number; esPrincipal: boolean }[]>();

  const costos: Record<string, [string, number, boolean][]> = {};
  for (const e of enlaces) {
    (costos[String(e.productoId)] ??= []).push([String(e.proveedorId), e.costoUnitario, !!e.esPrincipal]);
  }
  return NextResponse.json(costos);
}
