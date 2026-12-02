import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import Producto from "@/models/Producto";
import ActualizacionPrecio from "@/models/ActualizacionPrecio";
import { requireSession, unauthorized, forbidden, badRequest } from "@/lib/apiAuth";

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function rangoPeriodo(url: URL) {
  const ahora = new Date();
  const desdeParam = url.searchParams.get("desde");
  const hastaParam = url.searchParams.get("hasta");
  // Por default: la última hora
  const desde = desdeParam ? new Date(desdeParam) : new Date(ahora.getTime() - 60 * 60 * 1000);
  const hasta = hastaParam ? new Date(hastaParam) : ahora;
  if (Number.isNaN(desde.getTime()) || Number.isNaN(hasta.getTime())) return null;
  return { desde, hasta };
}

export async function GET(req: NextRequest) {
  const session = await requireSession(req);
  if (!session) return unauthorized();
  if (session.role !== "matriz") return forbidden();

  const rango = rangoPeriodo(new URL(req.url));
  if (!rango) return badRequest("Periodo inválido");

  await connectDB();
  const cambios = await ActualizacionPrecio.find({ createdAt: { $gte: rango.desde, $lte: rango.hasta } })
    .populate("productoId", "linea categoria anaquel unidad precioCompra activo")
    .sort({ createdAt: -1 })
    .lean();

  return NextResponse.json(
    cambios.map((c) => {
      const producto = (c.productoId ?? {}) as {
        linea?: string;
        categoria?: string;
        anaquel?: string;
        unidad?: string;
        precioCompra?: number;
      };
      return {
        _id: String(c._id),
        sku: c.sku,
        nombre: c.nombre,
        linea: producto.linea ?? "",
        categoria: producto.categoria ?? "",
        anaquel: producto.anaquel ?? "",
        unidad: producto.unidad ?? "",
        precioCompra: producto.precioCompra ?? null,
        precioAnterior: c.precioAnterior,
        precioNuevo: c.precioNuevo,
        costoAnterior: c.costoAnterior ?? null,
        costoNuevo: c.costoNuevo ?? null,
        origen: c.origen,
        fecha: c.createdAt,
      };
    })
  );
}

type ItemEntrada = { productoId?: string; codigo?: string; precio?: unknown; costo?: unknown };

/** Vacío/ausente = no se cambia; número > 0 = nuevo valor; cualquier otra cosa = inválido. */
function leerImporte(valor: unknown): number | null | "invalido" {
  if (valor === undefined || valor === null || valor === "") return null;
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? Number(n.toFixed(2)) : "invalido";
}

async function buscarPorCodigo(codigo: string) {
  const exacto = await Producto.findOne({ sku: new RegExp(`^${escapeRegExp(codigo)}$`, "i") });
  if (exacto || !/^\d+$/.test(codigo)) return exacto;
  // Excel quita los ceros a la izquierda de los códigos numéricos: se acepta
  // si hay un solo producto que coincide ignorándolos.
  const candidatos = await Producto.find({ sku: new RegExp(`^0*${codigo.replace(/^0+/, "")}$`) }).limit(2);
  return candidatos.length === 1 ? candidatos[0] : null;
}

export async function POST(req: NextRequest) {
  const session = await requireSession(req);
  if (!session) return unauthorized();
  if (session.role !== "matriz") return forbidden();

  const body = await req.json().catch(() => null);
  if (!body || !Array.isArray(body.items) || body.items.length === 0) {
    return badRequest("Debes enviar al menos un producto a actualizar");
  }
  const origen = body.origen === "excel" ? "excel" : "manual";
  if (body.items.length > 5000) return badRequest("Máximo 5000 productos por importación");

  // Mismo criterio que el catálogo (/api/productos): solo administración y
  // compras ven el costo, así que solo ellos lo pueden cambiar.
  const puedeCambiarCosto = !session.perfilDocumentoId || ["web-administrador", "web-compras"].includes(session.perfilDocumentoId);
  if (!puedeCambiarCosto && (body.items as ItemEntrada[]).some((i) => leerImporte(i.costo) !== null)) {
    return forbidden();
  }

  await connectDB();

  let actualizados = 0;
  let preciosCambiados = 0;
  let costosCambiados = 0;
  const noEncontrados: string[] = [];
  const invalidos: string[] = [];
  const sinCambio: string[] = [];

  for (const item of body.items as ItemEntrada[]) {
    const codigo = String(item.codigo ?? "").trim();
    const etiqueta = codigo || String(item.productoId ?? "");
    const precio = leerImporte(item.precio);
    const costo = leerImporte(item.costo);

    if (precio === "invalido" || costo === "invalido" || (precio === null && costo === null)) {
      invalidos.push(etiqueta);
      continue;
    }

    const producto = item.productoId ? await Producto.findById(item.productoId) : await buscarPorCodigo(codigo);

    if (!producto) {
      noEncontrados.push(etiqueta);
      continue;
    }

    const cambiaPrecio = precio !== null && producto.precioVenta !== precio;
    const cambiaCosto = costo !== null && producto.precioCompra !== costo;
    if (!cambiaPrecio && !cambiaCosto) {
      sinCambio.push(producto.sku);
      continue;
    }

    const precioAnterior = producto.precioVenta;
    const costoAnterior = producto.precioCompra;
    if (cambiaPrecio) producto.precioVenta = precio;
    if (cambiaCosto) producto.precioCompra = costo;
    await producto.save();

    await ActualizacionPrecio.create({
      productoId: producto._id,
      sku: producto.sku,
      nombre: producto.nombre,
      precioAnterior,
      precioNuevo: producto.precioVenta,
      costoAnterior: cambiaCosto ? costoAnterior : null,
      costoNuevo: cambiaCosto ? producto.precioCompra : null,
      origen,
      usuarioId: session.userId,
    });
    actualizados++;
    if (cambiaPrecio) preciosCambiados++;
    if (cambiaCosto) costosCambiados++;
  }

  return NextResponse.json({ actualizados, preciosCambiados, costosCambiados, noEncontrados, invalidos, sinCambio });
}
