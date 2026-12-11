import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import NecesidadCompra from "@/models/NecesidadCompra";
import ProductoProveedor from "@/models/ProductoProveedor";
import { requireSession, unauthorized, forbidden } from "@/lib/apiAuth";

type CostoProveedor = { proveedorId: string; nombre: string; costoUnitario: number; esPrincipal: boolean };

export async function GET(req: NextRequest) {
  const session = await requireSession(req);
  if (!session) return unauthorized();
  if (session.role !== "matriz") return forbidden();

  await connectDB();

  const url = new URL(req.url);
  const estado = url.searchParams.get("estado");
  const filter: Record<string, unknown> = {};
  if (estado) filter.estado = estado;

  const necesidades = await NecesidadCompra.find(filter).sort({ createdAt: 1 }).lean();
  if (url.searchParams.get("conCostos") !== "1") return NextResponse.json(necesidades);

  // Costos por proveedor de todos los productos en UNA consulta. Antes la
  // pantalla pedía /api/productos/:id/proveedores por cada renglón: con mil
  // necesidades eran mil peticiones antes de poder sugerir proveedor.
  const productoIds = [...new Set(necesidades.map((n) => String(n.productoId)))];
  const enlaces = productoIds.length
    ? await ProductoProveedor.find({ productoId: { $in: productoIds }, activo: true })
        .select("productoId proveedorId costoUnitario esPrincipal")
        .populate("proveedorId", "nombre")
        .sort({ costoUnitario: 1 })
        .lean<{ productoId: unknown; proveedorId: { _id: unknown; nombre: string } | null; costoUnitario: number; esPrincipal: boolean }[]>()
    : [];

  const costos: Record<string, CostoProveedor[]> = {};
  for (const e of enlaces) {
    if (!e.proveedorId) continue; // proveedor borrado
    (costos[String(e.productoId)] ??= []).push({
      proveedorId: String(e.proveedorId._id),
      nombre: e.proveedorId.nombre,
      costoUnitario: e.costoUnitario,
      esPrincipal: e.esPrincipal,
    });
  }

  return NextResponse.json({ necesidades, costos });
}
