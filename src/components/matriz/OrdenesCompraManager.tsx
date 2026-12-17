"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button, Card, EstadoBadge, EmptyState, Input, Select, Modal, FormField, formatMoney, Pagination } from "@/components/ui";
import { usePaginacion } from "@/components/usePaginacion";
import { ProductoCombobox } from "@/components/ProductoCombobox";
import { DiferenciaRecepcion } from "@/components/DiferenciaRecepcion";
import { costoRecepcion, type RecepcionCostos } from "@/lib/costosRecepcion";
import { REGLAS_OPERACION, type ReglasOperacion } from "@/lib/reglasOperacion";
import type { FiscalProducto } from "@/lib/fiscalProducto";
import { escaparCorte } from "@/lib/corteDiario";
import { EnviarWhatsAppControl } from "@/components/EnviarWhatsAppControl";
import { imprimirHTML } from "@/lib/print";
import { formatFechaLarga, ZONA_HORARIA_DEFAULT } from "@/lib/zonasHorarias";
import { MOTIVOS_RECHAZO, MOTIVO_RECHAZO_LABEL, type MotivoRechazo } from "@/lib/motivosRechazo";
import { EvidenciasRecepcion } from "@/components/matriz/EvidenciasRecepcion";
import { ProveedorCombobox } from "@/components/matriz/ProveedorCombobox";
import { FiltroMultiple, type OpcionFiltro } from "@/components/FiltroMultiple";
import { SkeletonTabla } from "@/components/Skeleton";
import { normalizar } from "@/lib/buscarProducto";
type Necesidad = {
  _id: string;
  productoId: string;
  nombreProducto: string;
  cantidadRequerida: number;
  motivo: "faltante_pedido" | "producto_nuevo" | "manual" | "agotado_venta" | "bajo_minimo";
};

type Proveedor = { _id: string; nombre: string; whatsapp?: string };
type Categoria = { _id: string; nombre: string };

type Empleado = { _id: string; nombre: string; puesto: string; whatsapp: string };

type ProductoOpcion = { _id: string; sku: string; nombre: string; unidad: "pieza" | "kg"; precioCompra: number; fiscal?: FiscalProducto; existenciaMatriz?: number; stockMaximo?: number; linea?: string; categoria?: string };

type CostoProveedor = { proveedorId: string; nombre: string; costoUnitario: number; esPrincipal: boolean };

async function cargarCostosProveedor(productoId: string): Promise<CostoProveedor[]> {
  const res = await fetch(`/api/productos/${productoId}/proveedores`);
  if (!res.ok) return [];
  const enlaces: {
    proveedorId: { _id: string; nombre: string } | string;
    costoUnitario: number;
    esPrincipal: boolean;
    activo: boolean;
  }[] = await res.json();
  return enlaces
    .filter((e) => e.activo)
    .map((e) => ({
      proveedorId: typeof e.proveedorId === "string" ? e.proveedorId : e.proveedorId._id,
      nombre: typeof e.proveedorId === "string" ? e.proveedorId : e.proveedorId.nombre,
      costoUnitario: e.costoUnitario,
      esPrincipal: e.esPrincipal,
    }));
}

type OrdenItem = {
  productoId: string;
  nombreProducto: string;
  cantidadRequerida: number | null;
  cantidadOrdenada: number;
  precioUnitario: number;
  cantidadRecibida: number | null;
  notaRecepcion?: string;
  necesidadId?: string | null;
  cantidadRechazada?: number;
  motivoRechazo?: MotivoRechazo | "";
  existenciaPrevia?: number | null;
};

type EstadoOrden = "borrador" | "solicitada" | "recibida" | "cancelada";

type Orden = {
  recepcionCostos?: RecepcionCostos | null;
  _id: string;
  folio: string;
  proveedorId: { _id: string; nombre: string; whatsapp?: string } | string;
  estado: EstadoOrden;
  items: OrdenItem[];
  createdAt: string;
  fechaSolicitud: string | null;
  fechaRecepcion: string | null;
  fechaCancelacion: string | null;
  avisoRecepcion?: { estado: string; errores: string[] } | null;
};

const AVISO_LABEL: Record<string, string> = {
  enviado: "Se avisó por WhatsApp a Compras y al proveedor.",
  parcial: "El aviso llegó solo a algunos destinatarios.",
  fallido: "No se pudo mandar el aviso por WhatsApp.",
  sin_destinatarios: "No se mandó aviso: falta el WhatsApp de Compras (Configuración → Alertas) o del proveedor.",
};

type Solicitud = {
  _id: string;
  nombreSugerido: string;
  descripcion: string;
  unidad: "pieza" | "kg";
  cantidadSugerida: number;
  estado: "pendiente" | "convertida";
  sucursalId: { nombre: string } | string;
};

const MOTIVO_LABEL: Record<string, string> = {
  faltante_pedido: "Faltante de pedido",
  producto_nuevo: "Producto nuevo",
  agotado_venta: "Agotado en piso",
  manual: "Agregado manual",
  bajo_minimo: "Bajo mínimo",
};

function nombreProveedor(orden: Orden) {
  return typeof orden.proveedorId === "string" ? orden.proveedorId : orden.proveedorId.nombre;
}

function whatsappProveedor(orden: Orden) {
  return typeof orden.proveedorId === "string" ? "" : (orden.proveedorId.whatsapp ?? "");
}

// Usa la cantidad recibida cuando ya se registró la recepción (puede ser
// menor o mayor a lo ordenado), para reflejar lo que realmente hay que pagar.
function montoLinea(item: OrdenItem) {
  const cantidad = item.cantidadRecibida ?? item.cantidadOrdenada;
  return cantidad * item.precioUnitario;
}

function totalOrden(orden: Orden) {
  if (orden.recepcionCostos) return orden.recepcionCostos.total;
  return orden.items.reduce((sum, i) => sum + montoLinea(i), 0);
}

function fechaRelevante(orden: Orden) {
  const fecha = orden.fechaRecepcion ?? orden.fechaCancelacion ?? orden.fechaSolicitud ?? orden.createdAt;
  return formatFechaLarga(fecha, ZONA_HORARIA_DEFAULT);
}

// Texto corto que acompaña al PDF adjunto por WhatsApp (el detalle completo
// va en el documento, no en el mensaje).
function resumenWhatsAppOrden(orden: Orden) {
  return [
    `*Orden de compra ${orden.folio}* — ${nombreProveedor(orden)}`,
    `Fecha: ${fechaRelevante(orden)} · Estado: ${orden.estado}`,
    `Total: ${formatMoney(totalOrden(orden))}`,
    "",
    "Se adjunta el detalle completo en PDF.",
  ].join("\n");
}

function htmlImprimibleOrden(orden: Orden) {
  if (orden.recepcionCostos) {
    const r = orden.recepcionCostos;
    const e = escaparCorte;
    return `<h1>Recepción de mercancía · Mercados Titos</h1><p>Orden: ${e(orden.folio)} · Fecha: ${e(fechaRelevante(orden))}</p><p>Proveedor: ${e(nombreProveedor(orden))}</p><p>Moneda: ${e(r.moneda)} · Tipo de cambio del proveedor: ${e(r.tipoCambio)}</p><p>Observaciones: ${e(r.observaciones)}</p><table><thead><tr><th>Clave / producto</th><th>Unidad</th><th>Cantidad</th><th>Costo</th><th>IVA</th><th>IEPS</th><th>Total</th></tr></thead><tbody>${r.detalle.map(i=>`<tr><td>${e(i.sku)} ${e(i.nombre)}</td><td>${e(i.unidad)}</td><td>${e(i.cantidad)}</td><td>${formatMoney(i.costo)}</td><td>${formatMoney(i.iva)}</td><td>${formatMoney(i.ieps)}</td><td>${formatMoney(i.total)}</td></tr>`).join("")}</tbody></table><p>Subtotal: ${formatMoney(r.subtotal)}<br>IVA: ${formatMoney(r.iva)}<br>IEPS: ${formatMoney(r.ieps)}<br>Servicio: ${formatMoney(r.servicio)}<br>Descuento: -${formatMoney(r.descuento)}<br><strong>Total ${e(r.moneda)}: ${formatMoney(r.total)}</strong></p><p>Comprobante interno de recepción, sin timbrado fiscal.</p>`;
  }
  const filas = orden.items
    .map(
      (i) => `
      <tr>
        <td>${i.nombreProducto}</td>
        <td>${i.cantidadOrdenada}</td>
        <td>${formatMoney(i.precioUnitario)}</td>
        <td>${formatMoney(montoLinea(i))}</td>
      </tr>`
    )
    .join("");

  return `
    <h1>Orden de compra ${orden.folio}</h1>
    <p class="subtitulo">${nombreProveedor(orden)} · estado ${orden.estado}</p>
    <table>
      <thead>
        <tr><th>Producto</th><th>Cantidad</th><th>Precio unit.</th><th>Subtotal</th></tr>
      </thead>
      <tbody>${filas}</tbody>
      <tfoot>
        <tr><td colspan="2"></td><td>Total</td><td>${formatMoney(totalOrden(orden))}</td></tr>
      </tfoot>
    </table>
  `;
}

function AgregarManualModal({
  productos,
  proveedores,
  onClose,
  onAgregar,
}: {
  productos: ProductoOpcion[];
  proveedores: Proveedor[];
  onClose: () => void;
  onAgregar: (proveedorId: string, productoId: string, cantidad: number) => void;
}) {
  const [productoId, setProductoId] = useState("");
  const [cantidad, setCantidad] = useState("");
  const [proveedorId, setProveedorId] = useState("");
  const [costos, setCostos] = useState<CostoProveedor[]>([]);

  useEffect(() => {
    if (!productoId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- limpia costos cuando se deselecciona el producto
      setCostos([]);
      return;
    }
    let cancelado = false;
    cargarCostosProveedor(productoId).then((c) => {
      if (cancelado) return;
      setCostos(c);
      const principal = c.find((x) => x.esPrincipal) ?? c[0];
      setProveedorId(principal ? principal.proveedorId : "");
    });
    return () => {
      cancelado = true;
    };
  }, [productoId]);

  return (
    <Modal open onClose={onClose} title="Agregar producto manualmente">
      <div className="space-y-3.5">
        <FormField label="Producto">
          <ProductoCombobox productos={productos} value={productoId} onChange={setProductoId} />
        </FormField>
        <FormField label="Cantidad">
          <Input type="number" min="1" value={cantidad} onChange={(e) => setCantidad(e.target.value)} />
        </FormField>
        <FormField label="Proveedor">
          <ProveedorCombobox ligados={costos} proveedores={proveedores} value={proveedorId} onChange={setProveedorId} />
        </FormField>
      </div>
      <div className="mt-5 flex justify-end">
        <Button
          variant="secondary"
          disabled={!productoId || !proveedorId || !cantidad}
          onClick={() => onAgregar(proveedorId, productoId, Number(cantidad))}
        >
          Agregar
        </Button>
      </div>
    </Modal>
  );
}

function ConvertirForm({
  solicitud,
  categorias,
  onConvertida,
}: {
  solicitud: Solicitud;
  categorias: Categoria[];
  onConvertida: () => void;
}) {
  const [sku, setSku] = useState("");
  const [categoria, setCategoria] = useState("");
  const [requierePesaje, setRequierePesaje] = useState(solicitud.unidad === "kg");
  const [precioCompra, setPrecioCompra] = useState("");
  const [precioVenta, setPrecioVenta] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);

    const res = await fetch(`/api/solicitudes-producto/${solicitud._id}/convertir`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku,
        categoria,
        requierePesaje,
        precioCompra: Number(precioCompra) || 0,
        precioVenta: Number(precioVenta) || 0,
      }),
    });

    setSaving(false);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "No se pudo convertir la solicitud");
      return;
    }

    onConvertida();
  }

  return (
    <form onSubmit={handleSubmit} className="mt-3 grid grid-cols-1 gap-2 rounded-lg bg-titos-green-100/40 p-3 sm:grid-cols-2">
      <Input placeholder="SKU nuevo" required value={sku} onChange={(e) => setSku(e.target.value)} />
      <Select value={categoria} onChange={(e) => setCategoria(e.target.value)}>
        <option value="">Selecciona una categoría</option>
        {categorias.map((c) => (
          <option key={c._id} value={c.nombre}>
            {c.nombre}
          </option>
        ))}
      </Select>
      <Input
        type="number"
        step="0.01"
        placeholder="Precio de compra"
        value={precioCompra}
        onChange={(e) => setPrecioCompra(e.target.value)}
      />
      <Input
        type="number"
        step="0.01"
        placeholder="Precio de venta"
        value={precioVenta}
        onChange={(e) => setPrecioVenta(e.target.value)}
      />
      <label className="col-span-full flex items-center gap-2 text-sm text-black/70">
        <input type="checkbox" checked={requierePesaje} onChange={(e) => setRequierePesaje(e.target.checked)} />
        Requiere pesaje (perecedero)
      </label>
      {error ? <p className="col-span-full text-sm text-red-600">{error}</p> : null}
      <div className="col-span-full">
        <Button type="submit" disabled={saving || !categoria} variant="secondary">
          {saving ? "Creando..." : "Dar de alta producto y generar necesidad de compra"}
        </Button>
      </div>
    </form>
  );
}

function OrdenModal({
  orden,
  productos,
  empleados,
  onClose,
  onUpdated,
}: {
  orden: Orden;
  productos: ProductoOpcion[];
  empleados: Empleado[];
  onClose: () => void;
  onUpdated: (orden: Orden) => void;
}) {
  const [items, setItems] = useState<OrdenItem[]>(orden.items);
  const [nuevoProductoId, setNuevoProductoId] = useState("");
  const [nuevaCantidad, setNuevaCantidad] = useState("");
  const [recepcion, setRecepcion] = useState<Record<string, string>>(() =>
    Object.fromEntries(orden.items.map((i) => [i.productoId, String(i.cantidadOrdenada)]))
  );
  const [notas, setNotas] = useState<Record<string, string>>({});
  // Devolución en el andén: cuánto se le regresa al proveedor y por qué.
  const [rechazos, setRechazos] = useState<Record<string, string>>({});
  const [motivos, setMotivos] = useState<Record<string, MotivoRechazo | "">>({});
  const [avisarProveedor, setAvisarProveedor] = useState(true);
  const [dejarAbiertoFaltante, setDejarAbiertoFaltante] = useState(true);
  const [resultadoRecepcion, setResultadoRecepcion] = useState<string | null>(null);
  const [moneda, setMoneda] = useState("MXN");
  const [tipoCambioProveedor, setTipoCambioProveedor] = useState("1");
  const [servicio, setServicio] = useState("0");
  const [descuentoRecepcion, setDescuentoRecepcion] = useState("0");
  const [observacionesRecepcion, setObservacionesRecepcion] = useState("");
  const [reglasCompra,setReglasCompra] = useState<ReglasOperacion>({...REGLAS_OPERACION});
  useEffect(()=>{let vigente=true;fetch("/api/configuracion").then(r=>r.ok?r.json():null).then(d=>{if(vigente&&d?.reglasOperacion)setReglasCompra(d.reglasOperacion);}).catch(()=>{});return()=>{vigente=false;};},[]);
  let resumenRecepcion: {subtotal:number;iva:number;ieps:number;total:number}|null=null;
  let avisoRecepcion="";
  if (orden.estado === "solicitada") {
    try {
      const detalle=items.map(i=>{
        const p=productos.find(p=>p._id===i.productoId);
        if(!p?.fiscal)throw new Error(`Faltan impuestos para ${i.nombreProducto}. Compras debe configurarlos.`);
        return costoRecepcion(Number(recepcion[i.productoId]),i.precioUnitario,p.fiscal,reglasCompra);
      });
      const suma=(campo:"subtotal"|"iva"|"ieps"|"total")=>detalle.reduce((s,i)=>s+Math.round(i[campo]*100),0)/100;
      resumenRecepcion={subtotal:suma("subtotal"),iva:suma("iva"),ieps:suma("ieps"),total:Math.round((suma("total")+Number(servicio)-Number(descuentoRecepcion))*100)/100};
    } catch(error) {avisoRecepcion=(error as Error).message;}
  }
  const [confirmandoCancelar, setConfirmandoCancelar] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const editable = orden.estado === "borrador";
  const total = orden.recepcionCostos?.total ?? items.reduce((sum, i) => sum + montoLinea(i), 0);

  function actualizarItem(productoId: string, campo: "cantidadOrdenada" | "precioUnitario", value: string) {
    setItems((prev) =>
      prev.map((i) => (i.productoId === productoId ? { ...i, [campo]: Number(value) || 0 } : i))
    );
  }

  function quitarItem(productoId: string) {
    setItems((prev) => prev.filter((i) => i.productoId !== productoId));
  }

  function agregarLinea() {
    const producto = productos.find((p) => p._id === nuevoProductoId);
    const cantidad = Number(nuevaCantidad);
    if (!producto || !cantidad || cantidad <= 0) return;
    if (items.some((i) => i.productoId === producto._id)) {
      // Si el producto ya está en la orden, se suma la cantidad a su línea.
      setItems((prev) =>
        prev.map((i) =>
          i.productoId === producto._id
            ? { ...i, cantidadOrdenada: (Number(i.cantidadOrdenada) || 0) + cantidad }
            : i
        )
      );
      setNuevoProductoId("");
      setNuevaCantidad("");
      return;
    }

    setItems((prev) => [
      ...prev,
      {
        productoId: producto._id,
        nombreProducto: producto.nombre,
        cantidadRequerida: null,
        cantidadOrdenada: cantidad,
        precioUnitario: producto.precioCompra ?? 0,
        cantidadRecibida: null,
      },
    ]);
    setNuevoProductoId("");
    setNuevaCantidad("");
  }

  async function guardarCambios() {
    setError(null);
    setSaving(true);
    const res = await fetch(`/api/ordenes-compra/${orden._id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    setSaving(false);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "No se pudieron guardar los cambios");
      return false;
    }

    const actualizado = await res.json();
    onUpdated(actualizado);
    return true;
  }

  async function solicitar() {
    const guardado = await guardarCambios();
    if (!guardado) return;

    const res = await fetch(`/api/ordenes-compra/${orden._id}/solicitar`, { method: "POST" });
    if (res.ok) onUpdated(await res.json());
  }

  async function confirmarRecepcion() {
    setSaving(true);
    setError(null);
    try {
      if (items.some((i) => !recepcion[i.productoId]?.trim())) throw new Error("Captura la cantidad recibida de cada producto; usa cero si no llegó.");
      const sinMotivo = items.find((i) => Number(rechazos[i.productoId] || 0) > 0 && !motivos[i.productoId]);
      if (sinMotivo) throw new Error(`Indica por qué se rechaza ${sinMotivo.nombreProducto}.`);
      const res = await fetch(`/api/ordenes-compra/${orden._id}/recibir`, {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({avisarProveedor,dejarAbiertoFaltante,financiero:{moneda,tipoCambio:Number(tipoCambioProveedor),servicio:Number(servicio),descuento:Number(descuentoRecepcion),observaciones:observacionesRecepcion},items: items.map((i) => ({productoId: i.productoId,costoUnitario:i.precioUnitario,
          cantidadRecibida: Number(recepcion[i.productoId]), notaRecepcion: notas[i.productoId] ?? "",
          cantidadRechazada: Number(rechazos[i.productoId] || 0), motivoRechazo: motivos[i.productoId] || ""}))}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo registrar la recepción");
      setItems(data.items);
      const avisos = [AVISO_LABEL[data.avisoRecepcion?.estado] ?? ""];
      const complementos: { folio: string; sucursalNombre: string }[] = data.segundaVuelta?.complementos ?? [];
      if (complementos.length) avisos.push(`Segunda vuelta lista para surtir: ${complementos.map((c) => `${c.folio} (${c.sucursalNombre})`).join(", ")}.`);
      if (data.remanenteFolio) avisos.push(`Lo que faltó quedó abierto en la orden ${data.remanenteFolio}.`);
      setResultadoRecepcion(avisos.filter(Boolean).join(" "));
      onUpdated({...data, proveedorId: orden.proveedorId});
    } catch (error) { setError((error as Error).message); }
    finally { setSaving(false); }
  }

  async function cancelarOrden() {
    const res = await fetch(`/api/ordenes-compra/${orden._id}/cancelar`, { method: "POST" });
    if (res.ok) onUpdated(await res.json());
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`${nombreProveedor(orden)} · ${orden.folio}`}
      size={orden.estado === "solicitada" || orden.estado === "recibida" ? "xl" : "md"}
      footer={
        <>
          <Button variant="ghost" onClick={() => imprimirHTML(`Orden ${orden.folio}`, (orden.recepcionCostos ? `<p>Recepción ${escaparCorte(orden.recepcionCostos.folio)} · ${escaparCorte(orden.recepcionCostos.sucursalNombre)}</p>` : "") + htmlImprimibleOrden(orden))}>
            Imprimir
          </Button>
          {editable ? (
            <>
              <Button variant="ghost" onClick={guardarCambios} disabled={saving || items.length === 0}>
                Guardar cambios
              </Button>
              <Button onClick={solicitar} disabled={saving || items.length === 0}>
                Solicitar al proveedor
              </Button>
            </>
          ) : null}
          {orden.estado === "solicitada" ? <Button onClick={confirmarRecepcion} disabled={saving}>{saving ? "Guardando..." : "Confirmar recepción"}</Button> : null}
          {(orden.estado === "borrador" || orden.estado === "solicitada") && !confirmandoCancelar ? (
            <Button variant="danger" onClick={() => setConfirmandoCancelar(true)}>
              Cancelar orden
            </Button>
          ) : null}
          {confirmandoCancelar ? (
            <>
              <span className="self-center text-sm text-black/60">¿Seguro que quieres cancelar esta orden?</span>
              <Button variant="ghost" onClick={() => setConfirmandoCancelar(false)}>
                No
              </Button>
              <Button variant="danger" onClick={cancelarOrden}>
                Sí, cancelar
              </Button>
            </>
          ) : null}
        </>
      }
    >
      <div className="mb-3 flex items-center gap-2">
        <EstadoBadge estado={orden.estado} />
        <span className="text-xs text-black/40">{fechaRelevante(orden)}</span>
      </div>

      {orden.estado === "solicitada" ? <p className="mb-3 text-sm text-black/70">Captura lo que se recibe y, si algo se le regresa al proveedor, cuánto y por qué. Revisa la existencia actual antes de aceptar de más. Confirmar cierra esta recepción; la cantidad ordenada se conserva.</p> : null}
      {error ? <p role="alert" className="mb-2 text-sm text-red-600">{error}</p> : null}
      {resultadoRecepcion ? <p role="status" className="mb-2 rounded-lg bg-titos-green-100 px-3 py-2 text-sm text-titos-green-900">{resultadoRecepcion}</p> : null}
      {orden.estado === "recibida" && !resultadoRecepcion && orden.avisoRecepcion && AVISO_LABEL[orden.avisoRecepcion.estado] ? <p className="mb-2 text-xs text-black/50">{AVISO_LABEL[orden.avisoRecepcion.estado]}</p> : null}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-black/10 text-black/50">
              <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Producto</th>
              <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Cantidad</th>
              <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Precio unit.</th>
              <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Subtotal</th>
              {orden.estado === "solicitada" ? <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Hay en CEDIS</th> : null}
              {orden.estado === "solicitada" ? <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Recibido</th> : null}
              {orden.estado === "recibida" ? <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Recibido</th> : null}
              {orden.estado === "solicitada" || orden.estado === "recibida" ? <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Se regresa</th> : null}
              {!editable ? <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Nota de recepción</th> : null}
              {editable ? <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium" /> : null}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.productoId} className="border-b border-black/5">
                <td className="max-w-[16rem] truncate px-2 py-1.5 font-medium" title={item.nombreProducto}>{item.nombreProducto}</td>
                <td className="px-2 py-1.5">
                  {editable ? (
                    <Input
                      type="number"
                      min="1"
                      value={item.cantidadOrdenada}
                      onChange={(e) => actualizarItem(item.productoId, "cantidadOrdenada", e.target.value)}
                      className="w-20"
                    />
                  ) : (
                    item.cantidadOrdenada
                  )}
                </td>
                <td className="px-2 py-1.5">
                  {editable || orden.estado === "solicitada" ? (
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      aria-label={`Costo de ${item.nombreProducto}`}
                      value={item.precioUnitario}
                      onChange={(e) => actualizarItem(item.productoId, "precioUnitario", e.target.value)}
                      className="w-24"
                    />
                  ) : (
                    formatMoney(orden.recepcionCostos?.detalle.find(i=>i.productoId===item.productoId)?.costo ?? item.precioUnitario)
                  )}
                </td>
                <td className="whitespace-nowrap px-2 py-1.5">
                  {formatMoney(orden.recepcionCostos?.detalle.find(i=>i.productoId===item.productoId)?.subtotal ?? montoLinea(item))}
                  {item.cantidadRecibida !== null && item.cantidadRecibida !== item.cantidadOrdenada ? (
                    <span className="ml-1 text-xs text-amber-600">(ajustado)</span>
                  ) : null}
                </td>
                {orden.estado === "solicitada" ? (() => {
                  // Control de existencia antes de recibir (el caso de las fresas:
                  // había 10 y llegan 30). Si con lo recibido se pasa del máximo,
                  // se sugiere cuánto aceptar y regresar el resto.
                  const producto = productos.find((p) => p._id === item.productoId);
                  const existencia = producto?.existenciaMatriz ?? 0;
                  const maximo = producto?.stockMaximo ?? 0;
                  const quedaria = existencia + Number(recepcion[item.productoId] || 0);
                  const excede = maximo > 0 && quedaria > maximo;
                  return (
                    <td className="whitespace-nowrap px-2 py-1.5 text-xs">
                      <span className="font-semibold">{existencia}</span>
                      {maximo > 0 ? <span className="text-black/40"> / máx {maximo}</span> : null}
                      {excede ? (
                        <p className="mt-1 max-w-48 whitespace-normal font-medium text-amber-800">
                          Sobreinventario: quedarían {quedaria}. Sugerido recibir {Math.max(0, maximo - existencia)}.
                        </p>
                      ) : null}
                    </td>
                  );
                })() : null}
                {orden.estado === "solicitada" ? (
                  <td className="px-2 py-1.5">
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      aria-label={`Cantidad recibida de ${item.nombreProducto}`}
                      value={recepcion[item.productoId] ?? ""}
                      onChange={(e) => setRecepcion((prev) => ({ ...prev, [item.productoId]: e.target.value }))}
                      className="w-20"
                    />
                    {/* Lo que se le regresa al proveedor sí llegó: no cuenta como faltante. */}
                    <DiferenciaRecepcion esperado={item.cantidadOrdenada - Number(rechazos[item.productoId] || 0)} recibido={recepcion[item.productoId]} referencia="lo ordenado" />
                  </td>
                ) : null}
                {orden.estado === "recibida" ? (
                  <td className="px-2 py-1.5">
                    {item.cantidadRecibida}
                    <DiferenciaRecepcion esperado={item.cantidadOrdenada - (item.cantidadRechazada ?? 0)} recibido={item.cantidadRecibida} referencia="lo ordenado" />
                    {item.existenciaPrevia != null ? <p className="mt-0.5 text-xs text-black/40">Había {item.existenciaPrevia} antes de recibir</p> : null}
                  </td>
                ) : null}
                {orden.estado === "solicitada" ? (
                  <td className="px-2 py-1.5">
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      aria-label={`Cantidad que se regresa de ${item.nombreProducto}`}
                      value={rechazos[item.productoId] ?? ""}
                      placeholder="0"
                      onChange={(e) => setRechazos((prev) => ({ ...prev, [item.productoId]: e.target.value }))}
                      className="w-20"
                    />
                    {Number(rechazos[item.productoId] || 0) > 0 ? (
                      <Select
                        value={motivos[item.productoId] ?? ""}
                        onChange={(e) => setMotivos((prev) => ({ ...prev, [item.productoId]: e.target.value as MotivoRechazo }))}
                        className="mt-1 w-44 text-xs"
                        aria-label={`Motivo del rechazo de ${item.nombreProducto}`}
                      >
                        <option value="">— Motivo —</option>
                        {MOTIVOS_RECHAZO.map((m) => (
                          <option key={m} value={m}>
                            {MOTIVO_RECHAZO_LABEL[m]}
                          </option>
                        ))}
                      </Select>
                    ) : null}
                  </td>
                ) : null}
                {orden.estado === "recibida" ? (
                  <td className="px-2 py-1.5 text-xs">
                    {item.cantidadRechazada ? (
                      <>
                        <span className="font-semibold text-red-700">{item.cantidadRechazada}</span>
                        <p className="text-black/50">{item.motivoRechazo ? MOTIVO_RECHAZO_LABEL[item.motivoRechazo] : ""}</p>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                ) : null}
                {!editable ? <td className="px-2 py-1.5">
                  {orden.estado === "solicitada" ? <textarea maxLength={1000}
                    aria-label={`Nota de recepción de ${item.nombreProducto}`}
                    placeholder="Faltante, daño u observación" value={notas[item.productoId] ?? ""}
                    onChange={(e) => setNotas((prev) => ({...prev, [item.productoId]: e.target.value}))}
                    className="min-w-44 rounded border border-black/20 p-2 text-sm focus-visible:outline-2 focus-visible:outline-titos-green-600" />
                    : <span className="block max-w-[16rem] truncate" title={item.notaRecepcion || undefined}>{item.notaRecepcion || "—"}</span>}
                </td> : null}
                {editable ? (
                  <td className="whitespace-nowrap px-2 py-1.5 text-right">
                    <button onClick={() => quitarItem(item.productoId)} className="text-xs text-red-500">
                      Quitar
                    </button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2} />
              <td className="px-2 pt-2 text-right text-xs font-semibold uppercase text-black/40">Total</td>
              <td className="whitespace-nowrap px-2 pt-2 font-semibold text-titos-green-900">{formatMoney(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {orden.recepcionCostos && <section className="mt-4 rounded border border-black/20 p-3">
        <h3 className="font-semibold">Recepción {orden.recepcionCostos.folio} · {orden.recepcionCostos.sucursalNombre}</h3>
        <p>Moneda: {orden.recepcionCostos.moneda} · Tipo de cambio: {orden.recepcionCostos.tipoCambio}</p>
        <p>Subtotal: {formatMoney(orden.recepcionCostos.subtotal)} · IVA: {formatMoney(orden.recepcionCostos.iva)} · IEPS: {formatMoney(orden.recepcionCostos.ieps)}</p>
        <p>Servicio: {formatMoney(orden.recepcionCostos.servicio)} · Descuento: {formatMoney(orden.recepcionCostos.descuento)}</p>
        <strong>Total: {formatMoney(orden.recepcionCostos.total)} {orden.recepcionCostos.moneda}</strong>
        <p className="whitespace-pre-wrap">{orden.recepcionCostos.observaciones}</p>
      </section>}
      {orden.estado === "solicitada" || orden.estado === "recibida" ? (
        <EvidenciasRecepcion ordenId={orden._id} editable={orden.estado === "solicitada"} productos={items.map((i) => ({ productoId: i.productoId, nombreProducto: i.nombreProducto }))} />
      ) : null}
      {orden.estado === "solicitada" ? (
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={avisarProveedor} onChange={(e) => setAvisarProveedor(e.target.checked)} />
          Si hay rechazos o faltantes, avisar también al proveedor por WhatsApp (a Compras se le avisa siempre)
        </label>
      ) : null}
      {orden.estado === "solicitada" ? (
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={dejarAbiertoFaltante} onChange={(e) => setDejarAbiertoFaltante(e.target.checked)} />
          Si llega incompleta, dejar abierto lo que faltó en una orden remanente (si se desmarca, lo faltante se cierra)
        </label>
      ) : null}
      {orden.estado === "solicitada" && <section className="mt-4 space-y-3 rounded border border-black/20 p-3">
        <h3 className="font-semibold">Costos de recepción</h3>
        {resumenRecepcion && <p aria-live="polite">Subtotal: {formatMoney(resumenRecepcion.subtotal)} · IVA: {formatMoney(resumenRecepcion.iva)} · IEPS: {formatMoney(resumenRecepcion.ieps)} · Total: {formatMoney(resumenRecepcion.total)} {moneda}</p>}
        {avisoRecepcion && <p role="status" className="text-amber-900">{avisoRecepcion}</p>}
        <p className="text-sm">Captura los costos en la moneda del proveedor. Los impuestos se toman del catálogo de productos y de las reglas en Configuración; no se pueden cambiar aquí.</p>
        <label className="block">Moneda del proveedor<select className="ml-2 rounded border p-2" value={moneda} onChange={e=>setMoneda(e.target.value)}><option value="MXN">Pesos</option><option value="USD">Dólares</option></select></label>
        {moneda === "USD" && <label className="block">Tipo de cambio del proveedor (MXN por USD)<Input type="number" min="0.0001" step="any" value={tipoCambioProveedor} onChange={e=>setTipoCambioProveedor(e.target.value)} /></label>}
        <label className="block">Costo de servicio sin impuestos<Input type="number" min="0" step="0.01" value={servicio} onChange={e=>setServicio(e.target.value)} /></label>
        <label className="block">Descuento sin impuestos<Input type="number" min="0" step="0.01" value={descuentoRecepcion} onChange={e=>setDescuentoRecepcion(e.target.value)} /></label>
        <label className="block">Observaciones para contrarrecibo<textarea className="block w-full rounded border p-2" maxLength={2000} value={observacionesRecepcion} onChange={e=>setObservacionesRecepcion(e.target.value)} /></label>
        <p className="text-sm">Al confirmar se guardan los importes y las reglas usadas. Si faltan impuestos en el catálogo o reglas en Configuración, se pedirá completarlos antes de registrar la entrada.</p>
      </section>}

      {editable ? (
        <div className="mt-4 flex flex-wrap items-end gap-2 rounded-lg bg-black/2 p-3">
          <div className="min-w-48 flex-1">
            <label className="mb-1 block text-xs text-black/50">Agregar otro producto</label>
            <ProductoCombobox productos={productos} value={nuevoProductoId} onChange={setNuevoProductoId} />
          </div>
          <div className="w-24">
            <label className="mb-1 block text-xs text-black/50">Cantidad</label>
            <Input type="number" min="1" value={nuevaCantidad} onChange={(e) => setNuevaCantidad(e.target.value)} />
          </div>
          <Button type="button" variant="ghost" onClick={agregarLinea} disabled={!nuevoProductoId || !nuevaCantidad}>
            Agregar línea
          </Button>
        </div>
      ) : null}

      <div className="mt-4 border-t border-black/5 pt-4">
        <EnviarWhatsAppControl
          documento={{ tipo: "orden-compra", id: orden._id }}
          caption={resumenWhatsAppOrden(orden)}
          destinatarios={[
            { id: "proveedor", label: `Proveedor: ${nombreProveedor(orden)}`, whatsapp: whatsappProveedor(orden) },
            ...empleados.map((e) => ({
              id: e._id,
              label: `${e.nombre}${e.puesto ? ` (${e.puesto})` : ""}`,
              whatsapp: e.whatsapp,
            })),
          ]}
        />
      </div>
    </Modal>
  );
}

const TABS = [
  { value: "por-ordenar", label: "Por ordenar" },
  { value: "ordenes", label: "Órdenes de compra" },
  { value: "solicitudes", label: "Solicitudes de producto nuevo" },
] as const;

const SIN_LINEA = "Sin línea";
const SIN_CATEGORIA = "Sin categoría";
const SIN_CLASIFICAR = { linea: SIN_LINEA, categoria: SIN_CATEGORIA };

/** Valores únicos con cuántas necesidades tiene cada uno, en orden alfabético. */
function contarOpciones(valores: string[]): OpcionFiltro[] {
  const cuentas = new Map<string, number>();
  for (const v of valores) cuentas.set(v, (cuentas.get(v) ?? 0) + 1);
  return [...cuentas].map(([valor, cuenta]) => ({ valor, cuenta })).sort((a, b) => a.valor.localeCompare(b.valor, "es"));
}

export function OrdenesCompraManager() {
  const searchParams = useSearchParams();
  const tabInicial = TABS.find((t) => t.value === searchParams.get("tab"))?.value ?? "por-ordenar";

  const [tab, setTab] = useState<(typeof TABS)[number]["value"]>(tabInicial);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sincroniza enlaces del buscador con la pestaña de la URL
    setTab(tabInicial);
  }, [tabInicial]);
  const [necesidades, setNecesidades] = useState<Necesidad[]>([]);
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [productos, setProductos] = useState<ProductoOpcion[]>([]);
  const [productosListos, setProductosListos] = useState(false);
  const [costosListos, setCostosListos] = useState(false);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [empleados, setEmpleados] = useState<Empleado[]>([]);
  const [ordenes, setOrdenes] = useState<Orden[]>([]);
  const [solicitudes, setSolicitudes] = useState<Solicitud[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [loading, setLoading] = useState(true);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [ordenModal, setOrdenModal] = useState<Orden | null>(null);
  const [manualModalAbierto, setManualModalAbierto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [costosPorProducto, setCostosPorProducto] = useState<Map<string, CostoProveedor[]>>(new Map());
  const [seleccion, setSeleccion] = useState<
    Map<string, Partial<{ proveedorId: string; cantidad: string; incluida: boolean }>>
  >(new Map());
  const [generandoOrdenes, setGenerandoOrdenes] = useState(false);
  const [mensajeGenerado, setMensajeGenerado] = useState<string | null>(null);

  // Los costos por proveedor de cada necesidad vienen en la misma respuesta
  // (antes era una petición por producto). El catálogo completo de productos
  // solo lo usan los modales y no cambia al generar órdenes: se carga una vez,
  // sin detener la pantalla.
  async function cargar() {
    setLoading(true);
    setErrorCarga(null);
    const [necRes, provRes, ordRes, solRes, empRes, catRes] = await Promise.all([
      fetch("/api/necesidades-compra?estado=pendiente").catch(() => null),
      fetch("/api/proveedores").catch(() => null),
      fetch("/api/ordenes-compra").catch(() => null),
      fetch("/api/solicitudes-producto").catch(() => null),
      fetch("/api/empleados").catch(() => null),
      fetch("/api/categorias").catch(() => null),
    ]);
    // Sin la lista de necesidades no se puede decir "no hay pendientes": se avisa.
    if (necRes?.ok) setNecesidades(await necRes.json());
    else setErrorCarga("No se pudieron cargar las necesidades pendientes. Recarga la página para intentarlo de nuevo.");
    const listaProveedores: Proveedor[] = provRes?.ok ? await provRes.json() : proveedores;
    setProveedores(listaProveedores);
    if (ordRes?.ok) setOrdenes(await ordRes.json());
    if (solRes?.ok) setSolicitudes(await solRes.json());
    if (empRes?.ok) setEmpleados(await empRes.json());
    if (catRes?.ok) setCategorias(await catRes.json());
    setLoading(false);
    cargarCostos(listaProveedores);
  }

  // Los costos por proveedor (para sugerir proveedor) llegan después y no
  // detienen la tabla; el nombre del proveedor se toma del catálogo.
  async function cargarCostos(listaProveedores: Proveedor[]) {
    setCostosListos(false);
    const res = await fetch("/api/necesidades-compra/costos").catch(() => null);
    if (!res?.ok) {
      setCostosListos(true);
      setErrorCarga("No se pudieron cargar los costos por proveedor; puedes elegir el proveedor a mano.");
      return;
    }
    const crudo: Record<string, [string, number, boolean][]> = await res.json();
    const nombres = new Map(listaProveedores.map((p) => [p._id, p.nombre]));
    const mapa = new Map<string, CostoProveedor[]>();
    for (const [productoId, lista] of Object.entries(crudo)) {
      const conNombre = lista
        .filter(([proveedorId]) => nombres.has(proveedorId))
        .map(([proveedorId, costoUnitario, esPrincipal]) => ({ proveedorId, nombre: nombres.get(proveedorId)!, costoUnitario, esPrincipal }));
      if (conNombre.length) mapa.set(productoId, conNombre);
    }
    setCostosPorProducto(mapa);
    setCostosListos(true);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial de datos al montar
    cargar();
    let vigente = true;
    fetch("/api/productos")
      .then((r) => (r.ok ? r.json() : []))
      .then((d: ProductoOpcion[]) => {
        if (!vigente) return;
        setProductos(d);
        setProductosListos(true);
      })
      .catch(() => {});
    return () => {
      vigente = false;
    };
  }, []);

  function costosDe(productoId: string): CostoProveedor[] {
    return costosPorProducto.get(productoId) ?? [];
  }

  function proveedorSugeridoId(productoId: string): string {
    const costos = costosDe(productoId);
    const principal = costos.find((c) => c.esPrincipal) ?? costos[0];
    return principal ? principal.proveedorId : "";
  }

  function proveedorSeleccionado(necesidad: Necesidad): string {
    return seleccion.get(necesidad._id)?.proveedorId ?? proveedorSugeridoId(necesidad.productoId);
  }

  function cantidadSeleccionada(necesidad: Necesidad): string {
    return seleccion.get(necesidad._id)?.cantidad ?? String(necesidad.cantidadRequerida);
  }

  function incluida(necesidad: Necesidad): boolean {
    return seleccion.get(necesidad._id)?.incluida ?? true;
  }

  function actualizarSeleccion(
    necesidadId: string,
    patch: Partial<{ proveedorId: string; cantidad: string; incluida: boolean }>
  ) {
    setSeleccion((prev) => {
      const next = new Map(prev);
      next.set(necesidadId, { ...next.get(necesidadId), ...patch });
      return next;
    });
  }

  /**
   * Elige proveedor para el renglón y lo guarda como el recomendado del
   * producto, para que la próxima vez ya aparezca sugerido.
   */
  async function elegirProveedor(necesidad: Necesidad, proveedorId: string) {
    actualizarSeleccion(necesidad._id, { proveedorId });
    if (!proveedorId) return;
    const res = await fetch(`/api/productos/${necesidad.productoId}/proveedores/principal`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ proveedorId }),
    }).catch(() => null);
    if (!res?.ok) {
      setError(`No se pudo guardar el proveedor recomendado de ${necesidad.nombreProducto}; la orden sí lo toma.`);
      return;
    }
    const costos = await cargarCostosProveedor(necesidad.productoId);
    setCostosPorProducto((prev) => new Map(prev).set(necesidad.productoId, costos));
  }

  async function generarOrdenes() {
    setError(null);
    setMensajeGenerado(null);

    // Solo lo que se ve con los filtros activos (búsqueda, línea, categoría) y
    // está marcado: así se puede armar el pedido de una marca a la vez.
    const items = necesidadesFiltradas
      .filter((n) => incluida(n))
      .map((n) => ({
        proveedorId: proveedorSeleccionado(n),
        productoId: n.productoId,
        cantidadOrdenada: Number(cantidadSeleccionada(n)) || 0,
        cantidadRequerida: n.cantidadRequerida,
        necesidadId: n._id,
      }))
      .filter((i) => i.proveedorId && i.cantidadOrdenada > 0);

    if (items.length === 0) {
      setError("Selecciona al menos un producto con proveedor y cantidad válidos");
      return;
    }

    setGenerandoOrdenes(true);
    const res = await fetch("/api/ordenes-compra/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    setGenerandoOrdenes(false);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "No se pudieron generar las órdenes de compra");
      return;
    }

    const data: { ordenes: unknown[] } = await res.json();
    setMensajeGenerado(
      `Se generaron/actualizaron ${data.ordenes.length} ${data.ordenes.length === 1 ? "orden" : "órdenes"} de compra.`
    );
    setSeleccion(new Map());
    cargar();
  }

  async function agregarProducto(payload: {
    proveedorId: string;
    productoId: string;
    nombreProducto: string;
    cantidadOrdenada: number;
    cantidadRequerida?: number;
    necesidadId?: string;
  }) {
    setError(null);
    const res = await fetch("/api/ordenes-compra", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "No se pudo agregar el producto a la orden");
      return;
    }

    cargar();
  }

  function agregarManual(proveedorId: string, productoId: string, cantidad: number) {
    const producto = productos.find((p) => p._id === productoId);
    if (!producto) return;

    agregarProducto({
      proveedorId,
      productoId: producto._id,
      nombreProducto: producto.nombre,
      cantidadOrdenada: cantidad,
    });
    setManualModalAbierto(false);
  }

  const ordenesOrdenadas = useMemo(
    () => [...ordenes].sort((a, b) => (a.estado === "borrador" ? -1 : b.estado === "borrador" ? 1 : 0)),
    [ordenes]
  );
  const { pagina: paginaOrdenes, paginacion: paginacionOrdenes } = usePaginacion(ordenesOrdenadas);

  // Con miles de necesidades, pintar todas (cada una con su lista de
  // proveedores) era lo que trababa la pestaña. Se pagina y se filtra por
  // búsqueda, línea (marca) y categoría. "Generar órdenes" toma todas las
  // marcadas que pasan los filtros, no solo la página visible.
  const [busquedaNecesidad, setBusquedaNecesidad] = useState("");
  const [lineasSel, setLineasSel] = useState<Set<string>>(new Set());
  const [categoriasSel, setCategoriasSel] = useState<Set<string>>(new Set());
  const clasificacionPorProducto = useMemo(
    () =>
      new Map(
        productos.map((p) => [p._id, { linea: p.linea?.trim() || SIN_LINEA, categoria: p.categoria?.trim() || SIN_CATEGORIA }])
      ),
    [productos]
  );
  // Las opciones de cada filtro cuentan lo que queda con el OTRO filtro puesto,
  // para no ofrecer combinaciones vacías.
  const opcionesLinea = useMemo(
    () => contarOpciones(necesidades.filter((n) => !categoriasSel.size || categoriasSel.has((clasificacionPorProducto.get(n.productoId) ?? SIN_CLASIFICAR).categoria)).map((n) => (clasificacionPorProducto.get(n.productoId) ?? SIN_CLASIFICAR).linea)),
    [necesidades, categoriasSel, clasificacionPorProducto]
  );
  const opcionesCategoria = useMemo(
    () => contarOpciones(necesidades.filter((n) => !lineasSel.size || lineasSel.has((clasificacionPorProducto.get(n.productoId) ?? SIN_CLASIFICAR).linea)).map((n) => (clasificacionPorProducto.get(n.productoId) ?? SIN_CLASIFICAR).categoria)),
    [necesidades, lineasSel, clasificacionPorProducto]
  );
  // Sin useMemo a mano: el React Compiler ya memoriza este cálculo.
  const qNecesidad = normalizar(busquedaNecesidad.trim());
  const necesidadesFiltradas = necesidades.filter((n) => {
    if (qNecesidad && !normalizar(n.nombreProducto).includes(qNecesidad)) return false;
    if (!lineasSel.size && !categoriasSel.size) return true;
    const c = clasificacionPorProducto.get(n.productoId) ?? SIN_CLASIFICAR;
    return (!lineasSel.size || lineasSel.has(c.linea)) && (!categoriasSel.size || categoriasSel.has(c.categoria));
  });
  const { pagina: paginaNecesidades, paginacion: paginacionNecesidades } = usePaginacion(
    necesidadesFiltradas,
    `${busquedaNecesidad}|${[...lineasSel].join(",")}|${[...categoriasSel].join(",")}`,
    50
  );
  const hayFiltro = !!busquedaNecesidad.trim() || lineasSel.size > 0 || categoriasSel.size > 0;
  const marcadas = necesidadesFiltradas.filter((n) => incluida(n)).length;

  const solicitudesPendientes = solicitudes.filter((s) => s.estado === "pendiente");

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-1 border-b border-black/10">
        {TABS.map((t) => (
          <button
            key={t.value}
            onClick={() => setTab(t.value)}
            className={`border-b-2 px-3 py-2 text-sm font-medium ${
              tab === t.value ? "border-titos-green-600 text-titos-green-700" : "border-transparent text-black/50"
            }`}
          >
            {t.label}
            {t.value === "por-ordenar" && necesidades.length > 0 ? ` (${necesidades.length})` : ""}
            {t.value === "solicitudes" && solicitudesPendientes.length > 0 ? ` (${solicitudesPendientes.length})` : ""}
          </button>
        ))}
      </div>

      {loading ? (
        <SkeletonTabla />
      ) : tab === "por-ordenar" ? (
        <div className="space-y-6">
          {errorCarga ? <p role="alert" className="text-sm text-red-600">{errorCarga}</p> : null}
          {error ? <p className="text-sm text-red-600">{error}</p> : null}
          {mensajeGenerado ? <p className="text-sm text-titos-green-700">{mensajeGenerado}</p> : null}

          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold text-titos-green-900">Necesidades pendientes ({necesidades.length})</h2>
                {necesidades.length > 0 ? (
                  <p className="text-xs text-black/50">
                    {hayFiltro
                      ? `${necesidadesFiltradas.length} con los filtros · ${marcadas} marcadas para generar órdenes`
                      : `${marcadas} de ${necesidades.length} marcadas para generar órdenes`}
                    {costosListos ? "" : " · cargando proveedores sugeridos…"}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  onClick={() => setManualModalAbierto(true)}
                  disabled={!productosListos}
                  title={productosListos ? undefined : "Cargando catálogo de productos…"}
                >
                  Agregar producto manualmente
                </Button>
                <Button
                  onClick={generarOrdenes}
                  disabled={generandoOrdenes || marcadas === 0 || !costosListos}
                  title={costosListos ? undefined : "Cargando proveedores sugeridos…"}
                >
                  {generandoOrdenes ? "Generando..." : `Generar órdenes de compra${hayFiltro ? ` (${marcadas})` : ""}`}
                </Button>
              </div>
            </div>
            {necesidades.length === 0 ? (
              <EmptyState message="No hay necesidades de compra pendientes por asignar a un proveedor." />
            ) : (
              <>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Input
                  type="search"
                  placeholder="Buscar producto…"
                  value={busquedaNecesidad}
                  onChange={(e) => setBusquedaNecesidad(e.target.value)}
                  className="max-w-sm"
                />
                <FiltroMultiple
                  etiqueta="Línea"
                  opciones={opcionesLinea}
                  seleccion={lineasSel}
                  onChange={setLineasSel}
                  disabled={!productosListos}
                  textoDeshabilitado="Cargando catálogo de productos…"
                />
                <FiltroMultiple
                  etiqueta="Categoría"
                  opciones={opcionesCategoria}
                  seleccion={categoriasSel}
                  onChange={setCategoriasSel}
                  disabled={!productosListos}
                  textoDeshabilitado="Cargando catálogo de productos…"
                />
                {hayFiltro ? (
                  <button
                    type="button"
                    onClick={() => {
                      setBusquedaNecesidad("");
                      setLineasSel(new Set());
                      setCategoriasSel(new Set());
                    }}
                    className="text-sm font-semibold text-black/50 hover:underline"
                  >
                    Quitar filtros
                  </button>
                ) : null}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-black/10 text-black/50">
                      <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium" />
                      <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Producto</th>
                      <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Motivo</th>
                      <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Proveedor sugerido</th>
                      <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Cantidad a pedir</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginaNecesidades.map((n) => {
                      const costos = costosDe(n.productoId);
                      const proveedorActual = proveedorSeleccionado(n);
                      return (
                        <tr key={n._id} className={`border-b border-black/5 ${!incluida(n) ? "opacity-50" : ""}`}>
                          <td className="px-2 py-1.5">
                            <input
                              type="checkbox"
                              checked={incluida(n)}
                              onChange={(e) => actualizarSeleccion(n._id, { incluida: e.target.checked })}
                            />
                          </td>
                          <td className="max-w-[16rem] truncate px-2 py-1.5 font-medium" title={n.nombreProducto}>{n.nombreProducto}</td>
                          <td className="whitespace-nowrap px-2 py-1.5 text-black/60">{MOTIVO_LABEL[n.motivo]}</td>
                          <td className="px-2 py-1.5">
                            <ProveedorCombobox
                              ligados={costos}
                              proveedores={proveedores}
                              value={proveedorActual}
                              onChange={(proveedorId) => elegirProveedor(n, proveedorId)}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <Input
                              type="number"
                              min="1"
                              value={cantidadSeleccionada(n)}
                              onChange={(e) => actualizarSeleccion(n._id, { cantidad: e.target.value })}
                              className="w-24"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {necesidadesFiltradas.length === 0 ? (
                  <p className="py-6 text-center text-sm text-black/50">Ningún producto coincide con la búsqueda.</p>
                ) : null}
              </div>
              <Pagination {...paginacionNecesidades} />
              </>
            )}
          </Card>
        </div>
      ) : tab === "ordenes" ? (
        ordenesOrdenadas.length === 0 ? (
          <EmptyState message="Todavía no se ha generado ninguna orden de compra." />
        ) : (
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-black/10 text-black/50">
                    <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Proveedor</th>
                    <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Folio</th>
                    <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Estado</th>
                    <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Productos</th>
                    <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Total</th>
                    <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Fecha</th>
                    <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {paginaOrdenes.map((o) => (
                    <tr key={o._id} className="border-b border-black/5">
                      <td className="max-w-[16rem] truncate px-2 py-1.5 font-medium" title={nombreProveedor(o)}>{nombreProveedor(o)}</td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-black/40">{o.folio}</td>
                      <td className="whitespace-nowrap px-2 py-1.5">
                        <EstadoBadge estado={o.estado} />
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-black/60">{o.items.length}</td>
                      <td className="whitespace-nowrap px-2 py-1.5 font-medium text-titos-green-900">{formatMoney(totalOrden(o))}</td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-black/40">{fechaRelevante(o)}</td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right">
                        <div className="inline-flex gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setOrdenModal(o)}
                            disabled={!productosListos}
                            title={productosListos ? undefined : "Cargando catálogo de productos…"}
                          >
                            Ver / Editar
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination {...paginacionOrdenes} />
          </Card>
        )
      ) : solicitudes.length === 0 ? (
        <EmptyState message="No hay solicitudes de producto nuevo." />
      ) : (
        <div className="space-y-3">
          {solicitudes.map((s) => (
            <Card key={s._id}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-medium">{s.nombreSugerido}</p>
                  <p className="text-xs text-black/40">
                    {typeof s.sucursalId === "string" ? s.sucursalId : s.sucursalId.nombre} · pide {s.cantidadSugerida}{" "}
                    {s.unidad}
                    {s.descripcion ? ` · ${s.descripcion}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <EstadoBadge estado={s.estado} />
                  {s.estado === "pendiente" ? (
                    <Button onClick={() => setAbierta(abierta === s._id ? null : s._id)} variant="ghost">
                      {abierta === s._id ? "Cerrar" : "Convertir"}
                    </Button>
                  ) : null}
                </div>
              </div>
              {abierta === s._id ? (
                <ConvertirForm
                  solicitud={s}
                  categorias={categorias}
                  onConvertida={() => {
                    setAbierta(null);
                    cargar();
                  }}
                />
              ) : null}
            </Card>
          ))}
        </div>
      )}

      {ordenModal ? (
        <OrdenModal
          orden={ordenModal}
          productos={productos}
          empleados={empleados}
          onClose={() => {
            setOrdenModal(null);
            cargar();
          }}
          onUpdated={(actualizado) => {
            setOrdenModal(actualizado);
            setOrdenes((prev) => prev.map((o) => (o._id === actualizado._id ? actualizado : o)));
          }}
        />
      ) : null}

      {manualModalAbierto ? (
        <AgregarManualModal
          productos={productos}
          proveedores={proveedores}
          onClose={() => setManualModalAbierto(false)}
          onAgregar={agregarManual}
        />
      ) : null}
    </div>
  );
}
