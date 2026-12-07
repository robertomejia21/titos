import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { connectDB } from "@/lib/db";
import Pedido from "@/models/Pedido";
import Producto from "@/models/Producto";
import MovimientoInventario from "@/models/MovimientoInventario";
import RolEntrega from "@/models/RolEntrega";
import Empleado from "@/models/Empleado";
import { requireSession, unauthorized, forbidden, badRequest, notFound } from "@/lib/apiAuth";
import { idONull } from "@/lib/operacionApi";
import { evento } from "@/lib/logistica";
import { cargarPedidoMatriz, POBLAR_PEDIDO, respuestaPedido } from "@/lib/cajasPedido";
import { puedeVerMontosTraspasos, sinMontos } from "@/lib/montosTraspasos";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession(req);
  if (!session) return unauthorized();

  const { id } = await params;
  await connectDB();

  const pedido = await Pedido.findById(id).populate(POBLAR_PEDIDO).lean();
  if (!pedido) return notFound("Pedido no encontrado");

  if (session.role === "sucursal" && String(pedido.sucursalId?._id ?? pedido.sucursalId) !== session.sucursalId) {
    return forbidden();
  }

  return NextResponse.json((await puedeVerMontosTraspasos(session)) ? pedido : sinMontos(pedido));
}

/** Asigna al surtidor del CEDIS (el chofer se confirma en el rol, al salir). */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { pedido, session, error } = await cargarPedidoMatriz(req, id);
  if (error) return error;

  const body = await req.json().catch(() => null);
  if (!body || !("surtidorId" in body)) return badRequest("No hay cambios para aplicar");
  const surtidorId = idONull(body.surtidorId);
  if (body.surtidorId && !surtidorId) return badRequest("Surtidor inválido");
  const surtidor = surtidorId ? await Empleado.findById(surtidorId).select("nombre").lean() : null;
  if (surtidorId && !surtidor) return badRequest("Ese surtidor ya no existe en Personal");
  if (pedido.estado === "recibido") return badRequest("El pedido ya se recibió en tienda");

  pedido.surtidorId = surtidorId;
  pedido.historial.push(evento(session, "surtidor", surtidor?.nombre ?? "Sin surtidor"));
  await pedido.save();

  return NextResponse.json(await respuestaPedido(pedido._id, session));
}

/**
 * Elimina un pedido ya nivelado (p. ej. la tienda lo canceló) y deshace lo que
 * el pedido movió:
 *   - regresa a existenciaMatriz lo que el Nivelador le había asignado,
 *   - borra los movimientos de surtido que se hayan capturado,
 *   - lo saca de las salidas del rol de entregas,
 *   - si es un complemento (2a vuelta), descuenta lo complementado del original.
 * Solo antes de salir a ruta, y si no tiene complementos colgando.
 */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { pedido, error } = await cargarPedidoMatriz(req, id);
  if (error) return error;

  if (pedido.estado !== "nivelado") return badRequest("Solo se pueden eliminar pedidos nivelados (todavía sin surtir por completo)");
  if (pedido.carga?.etapa === "en_ruta") return badRequest("El pedido ya salió a ruta: ya no se puede eliminar");
  const complementos = await Pedido.countDocuments({ pedidoOrigenId: pedido._id });
  if (complementos > 0) return badRequest("Este pedido tiene un complemento de segunda vuelta: elimina primero el complemento");

  type ItemDoc = { productoId: unknown; cantidadAsignada?: number | null };
  await mongoose.connection.transaction(async (s) => {
    for (const item of pedido.items as ItemDoc[]) {
      const asignada = item.cantidadAsignada ?? 0;
      if (asignada > 0) await Producto.updateOne({ _id: item.productoId }, { $inc: { existenciaMatriz: asignada } }, { session: s });
    }

    if (pedido.vuelta === 2 && pedido.pedidoOrigenId) {
      const origen = await Pedido.findById(pedido.pedidoOrigenId).session(s);
      if (origen) {
        for (const item of pedido.items as ItemDoc[]) {
          const renglon = origen.items.find((i: { productoId: unknown }) => String(i.productoId) === String(item.productoId));
          if (renglon) renglon.cantidadComplementada = Math.max(0, (renglon.cantidadComplementada ?? 0) - (item.cantidadAsignada ?? 0));
        }
        await origen.save({ session: s });
      }
    }

    await MovimientoInventario.deleteMany({ pedidoId: pedido._id }, { session: s });
    await RolEntrega.updateMany({ "salidas.pedidoIds": pedido._id }, { $pull: { "salidas.$[].pedidoIds": pedido._id } }, { session: s });
    await Pedido.deleteOne({ _id: pedido._id }, { session: s });
  });

  return NextResponse.json({ ok: true, folio: pedido.folio });
}
