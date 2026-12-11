import { NextRequest, NextResponse } from "next/server";
import { isValidObjectId } from "mongoose";
import { connectDB } from "@/lib/db";
import ProductoProveedor from "@/models/ProductoProveedor";
import Producto from "@/models/Producto";
import Proveedor from "@/models/Proveedor";
import { requireSession, unauthorized, forbidden, badRequest, notFound } from "@/lib/apiAuth";

/**
 * Deja `proveedorId` como el proveedor recomendado (principal) del producto:
 * es el que se sugiere la próxima vez que haya que ordenarlo. Los demás
 * proveedores del producto dejan de ser principales.
 *
 * Si el producto todavía no estaba ligado a ese proveedor se crea el enlace
 * con el costo de compra del catálogo; si ya existía se respetan sus costos.
 */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession(req);
  if (!session) return unauthorized();
  if (session.role !== "matriz") return forbidden();

  const { id } = await params;
  const body = await req.json().catch(() => null);
  const proveedorId = String(body?.proveedorId ?? "");
  if (!isValidObjectId(id) || !isValidObjectId(proveedorId)) return badRequest("Producto o proveedor inválido");

  await connectDB();
  const [producto, proveedor] = await Promise.all([
    Producto.findById(id).select("precioCompra").lean<{ precioCompra?: number } | null>(),
    Proveedor.exists({ _id: proveedorId }),
  ]);
  if (!producto) return notFound("Producto no encontrado");
  if (!proveedor) return notFound("Proveedor no encontrado");

  const costo = Number(producto.precioCompra) || 0;
  await ProductoProveedor.updateOne(
    { productoId: id, proveedorId },
    {
      $set: { esPrincipal: true, activo: true },
      $setOnInsert: { costo, costoUnitario: costo, ivaPct: 0, iepsPct: 0 },
    },
    { upsert: true }
  );
  await ProductoProveedor.updateMany(
    { productoId: id, proveedorId: { $ne: proveedorId }, esPrincipal: true },
    { $set: { esPrincipal: false } }
  );

  return NextResponse.json({ ok: true });
}
