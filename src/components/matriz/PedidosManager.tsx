"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Check, IdCard, QrCode, Trash2 } from "lucide-react";
import { Button, Card, EstadoBadge, EmptyState, Input, Select, Modal, formatMoney, Pagination } from "@/components/ui";
import { usePaginacion } from "@/components/usePaginacion";
import { EnviarWhatsAppControl } from "@/components/EnviarWhatsAppControl";
import { imprimirHTML } from "@/lib/print";
import { fechaEnZona, formatFechaHora, sumarDias, ZONA_HORARIA_DEFAULT } from "@/lib/zonasHorarias";
import { useZonaHoraria } from "@/components/ZonaHorariaProvider";
import { categoriaLabel } from "@/lib/categorias";
import { montoLineaPedido } from "@/lib/montoPedido";
import { CRITERIO_LABEL, type CriterioProrrateo } from "@/lib/prorrateo";
import { ESTADO_CAJA_LABEL, ETAPA_CARGA_LABEL, estadoCaja, etapaDe, impedimentosPrecarga, puedeEditarCajas, type EstadoCaja, type EtapaCarga } from "@/lib/logistica";
import { AccionesCarga } from "@/components/matriz/AccionesCarga";
import { SkeletonTabla } from "@/components/Skeleton";

// Frutas y verduras y carnicería se surten directo, sin empacar en cajas selladas.
const CATEGORIAS_SIN_CAJAS = ["frutas_verduras", "carniceria"];

type Empleado = { _id: string; nombre: string; puesto: string; whatsapp: string; activo?: boolean };

/** Puestos que se proponen primero como surtidor (el resto del personal también se puede elegir). */
const PUESTOS_SURTIDOR = ["Surtidor", "Almacén", "Cargador"];

type Item = {
  productoId: string;
  nombreProducto: string;
  categoria: string;
  unidad: "pieza" | "kg";
  requierePesaje: boolean;
  precioVenta: number | null;
  cantidadPedida: number;
  cantidadAsignada: number | null;
  cantidadSurtida: number | null;
  pesoSurtidoKg: number | null;
  cantidadRecibida: number | null;
  notaRecepcion?: string;
  pesoRecibidoKg: number | null;
  cantidadComplementada?: number;
};

type CajaItem = { productoId: string; nombreProducto: string; cantidad: number };
type Caja = { numero: string; estado?: EstadoCaja; cincho1: string; cincho2: string; categoria: string; items: CajaItem[] };

type EmpleadoRef = { _id: string; nombre: string; whatsapp?: string } | string | null;

type Pedido = {
  _id: string;
  folio: string;
  estado: "pendiente" | "nivelado" | "surtido" | "recibido";
  vuelta?: number;
  pedidoOrigenId?: string | null;
  corte: string;
  fecha: string;
  sucursalId: { _id: string; nombre: string; whatsapp?: string } | string;
  repartidorId: EmpleadoRef;
  surtidorId?: EmpleadoRef;
  cargadorId?: EmpleadoRef;
  capturadoPorNombre?: string;
  carga?: { etapa?: EtapaCarga; fechaSalida?: string | null; salidaId?: string | null } | null;
  items: Item[];
  cajas: Caja[];
  surtidoEn?: string | null;
  surtidoPorId?: { _id: string; nombre: string } | string | null;
  recibidoEn?: string | null;
  recibidoPorId?: { _id: string; nombre: string } | string | null;
};

/** Viene poblado con el empleado; si quedó como string, ya no existe en Personal. */
function empleadoDe(valor: EmpleadoRef | undefined) {
  return valor && typeof valor !== "string" ? valor : null;
}

/** El chofer con el que salió (se amarra al arrancar la salida en el rol). */
const choferDe = (pedido: Pedido) => empleadoDe(pedido.repartidorId);

/** Viene poblado con el nombre; si quedó como string, el usuario ya no existe. */
function nombreUsuario(valor: Pedido["surtidoPorId"]) {
  return valor && typeof valor !== "string" ? valor.nombre : null;
}

const TABS = [
  { value: "pendiente", label: "Pendientes" },
  { value: "nivelado", label: "Nivelados (listos para surtir)" },
  { value: "carga", label: "Carga y salida" },
  { value: "segunda-vuelta", label: "Segundas vueltas" },
  { value: "historial", label: "Historial" },
] as const;

function VueltaBadge({ pedido }: { pedido: Pedido }) {
  return pedido.vuelta === 2 ? (
    <span className="ml-1 rounded bg-titos-orange-100 px-1 text-[11px] font-semibold text-titos-orange-700" title="Complemento de segunda vuelta">
      V2
    </span>
  ) : null;
}

type PedidoConFaltante = {
  _id: string;
  folio: string;
  sucursalNombre: string;
  estado: string;
  items: { productoId: string; nombreProducto: string; unidad: string; cantidadPedida: number; mandado: number; complementado: number; faltante: number; existenciaMatriz: number }[];
};

/**
 * Pedidos que quedaron cortos y lo que hay hoy para completarlos. Normalmente
 * la segunda vuelta se arma sola al recibir mercancía; esto es para verla y
 * para armarla a mano si hace falta.
 */
function SegundaVueltaPanel({ onArmada }: { onArmada: () => void }) {
  const [pedidos, setPedidos] = useState<PedidoConFaltante[] | null>(null);
  const [armando, setArmando] = useState<string | null>(null);
  const [resultado, setResultado] = useState<string | null>(null);

  async function cargar() {
    const res = await fetch("/api/operacion/segunda-vuelta");
    setPedidos(res.ok ? await res.json() : []);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial de faltantes
    cargar();
  }, []);

  async function armar(pedidoIds?: string[]) {
    setArmando(pedidoIds?.[0] ?? "todos");
    setResultado(null);
    const res = await fetch("/api/operacion/segunda-vuelta", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pedidoIds ? { pedidoIds } : {}),
    });
    setArmando(null);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setResultado(data.error || "No se pudo armar la segunda vuelta");
    const complementos: { folio: string; sucursalNombre: string }[] = data.complementos ?? [];
    const sinExistencia = data.sinExistencia?.length ? ` Siguen sin existencia: ${data.sinExistencia.join(", ")}.` : "";
    setResultado(
      complementos.length
        ? `Listo: ${complementos.map((c) => `${c.folio} (${c.sucursalNombre})`).join(", ")}. Ya aparecen en Nivelados para surtir.${sinExistencia}`
        : `No hay existencia para completar nada todavía.${sinExistencia}`
    );
    cargar();
    onArmada();
  }

  if (!pedidos) return <SkeletonTabla />;

  const conExistencia = pedidos.some((p) => p.items.some((i) => i.existenciaMatriz > 0));

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-3xl text-sm text-black/60">
            Cuando llega mercancía (orden de compra o entrada de inventario) el sistema arma solo el complemento de estos pedidos con el mismo criterio de
            prorrateo. El pedido original no cambia: el complemento sale con folio <strong>-V2</strong> en la segunda vuelta.
          </p>
          <Button onClick={() => armar()} disabled={!!armando || !conExistencia} title={conExistencia ? undefined : "No hay existencia de ningún faltante"}>
            {armando === "todos" ? "Armando..." : "Armar segunda vuelta con lo que hay"}
          </Button>
        </div>
        {resultado ? <p className="mt-2 text-sm text-titos-green-700">{resultado}</p> : null}
      </Card>
      {pedidos.length === 0 ? (
        <EmptyState message="No hay pedidos con faltante en los últimos días." />
      ) : (
        pedidos.map((p) => (
          <Card key={p._id} className="p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">
                {p.sucursalNombre} <span className="text-sm font-normal text-black/40">{p.folio}</span>
              </p>
              <Button size="sm" variant="ghost" onClick={() => armar([p._id])} disabled={!!armando || !p.items.some((i) => i.existenciaMatriz > 0)}>
                {armando === p._id ? "Armando..." : "Completar este pedido"}
              </Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-black/10 text-xs text-black/50">
                    <th className="px-2 py-1 font-medium">Producto</th>
                    <th className="px-2 py-1 text-right font-medium">Pidió</th>
                    <th className="px-2 py-1 text-right font-medium">1ª vuelta</th>
                    <th className="px-2 py-1 text-right font-medium">Complementado</th>
                    <th className="px-2 py-1 text-right font-medium">Falta</th>
                    <th className="px-2 py-1 text-right font-medium">Hay en CEDIS</th>
                  </tr>
                </thead>
                <tbody>
                  {p.items.map((i) => (
                    <tr key={i.productoId} className="border-b border-black/5">
                      <td className="px-2 py-1">{i.nombreProducto}</td>
                      <td className="px-2 py-1 text-right">{i.cantidadPedida}</td>
                      <td className="px-2 py-1 text-right">{i.mandado}</td>
                      <td className="px-2 py-1 text-right">{i.complementado || "—"}</td>
                      <td className="px-2 py-1 text-right font-semibold text-red-600">{i.faltante}</td>
                      <td className={`px-2 py-1 text-right ${i.existenciaMatriz > 0 ? "font-semibold text-titos-green-700" : "text-black/40"}`}>{i.existenciaMatriz}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ))
      )}
    </div>
  );
}

function categoriaDe(item: Item) {
  return item.categoria || "otros";
}

function nombreSucursal(pedido: Pedido) {
  return typeof pedido.sucursalId === "string" ? pedido.sucursalId : pedido.sucursalId.nombre;
}

function whatsappSucursal(pedido: Pedido) {
  return typeof pedido.sucursalId === "string" ? "" : (pedido.sucursalId.whatsapp ?? "");
}

function totalPedido(pedido: Pedido) {
  return pedido.items.reduce((sum, i) => sum + montoLineaPedido(i), 0);
}

// Texto corto que acompaña al PDF adjunto por WhatsApp (el detalle completo
// va en el documento, no en el mensaje).
function resumenWhatsAppPedido(pedido: Pedido, verMontos: boolean) {
  const surtidor = empleadoDe(pedido.surtidorId);
  const chofer = choferDe(pedido);

  return [
    `*Pedido ${pedido.folio}* — ${nombreSucursal(pedido)}`,
    `Corte: ${pedido.corte} · Estado: ${pedido.estado}`,
    ...(surtidor ? [`Surtidor: ${surtidor.nombre}`] : []),
    ...(chofer ? [`Chofer: ${chofer.nombre}`] : []),
    ...(verMontos ? [`Total: ${formatMoney(totalPedido(pedido))}`] : []),
    "",
    "Se adjunta el detalle completo en PDF.",
  ].join("\n");
}

function htmlImprimiblePedido(pedido: Pedido, verMontos: boolean) {
  const filas = pedido.items
    .map(
      (i) => `
      <tr>
        <td>${i.nombreProducto}${i.requierePesaje ? " (pesaje)" : ""}</td>
        <td>${i.cantidadPedida} ${i.unidad}</td>
        <td>${i.cantidadAsignada ?? "—"}</td>
        <td>${i.cantidadSurtida ?? "—"}${i.pesoSurtidoKg ? ` (${i.pesoSurtidoKg} kg)` : ""}</td>
        ${verMontos ? `<td>${formatMoney(i.precioVenta ?? 0)}</td><td>${formatMoney(montoLineaPedido(i))}</td>` : ""}
      </tr>`
    )
    .join("");

  const filasCajas = pedido.cajas
    .map(
      (c) => `
      <tr>
        <td>Caja ${c.numero}</td>
        <td>${categoriaLabel(c.categoria)}</td>
        <td>${c.items.map((i) => `${i.nombreProducto} (${i.cantidad})`).join(", ")}</td>
        <td>${c.cincho1 ? `${c.cincho1} / ${c.cincho2}` : ESTADO_CAJA_LABEL[estadoCaja(c)]}</td>
      </tr>`
    )
    .join("");

  const surtidor = empleadoDe(pedido.surtidorId);
  const chofer = choferDe(pedido);

  return `
    <h1>Pedido ${pedido.folio}</h1>
    <p class="subtitulo">${nombreSucursal(pedido)} · corte ${pedido.corte} · estado ${pedido.estado}${
      surtidor ? ` · surtidor: ${surtidor.nombre}` : ""
    }${chofer ? ` · chofer: ${chofer.nombre}` : ""}</p>
    <table>
      <thead>
        <tr><th>Producto</th><th>Pedido</th><th>Nivelado</th><th>Surtido</th>${verMontos ? "<th>Precio venta</th><th>Subtotal</th>" : ""}</tr>
      </thead>
      <tbody>${filas}</tbody>
      ${verMontos ? `<tfoot><tr><td colspan="4"></td><td>Total</td><td>${formatMoney(totalPedido(pedido))}</td></tr></tfoot>` : ""}
    </table>
    ${
      pedido.cajas.length > 0
        ? `<h1 style="margin-top:20px;font-size:16px;">Cajas</h1>
      <table>
        <thead><tr><th>Caja</th><th>Categoría</th><th>Contenido</th><th>Cinchos</th></tr></thead>
        <tbody>${filasCajas}</tbody>
      </table>`
        : ""
    }
  `;
}

const CLASE_ESTADO_CAJA: Record<EstadoCaja, string> = {
  armada: "bg-amber-100 text-amber-800",
  cerrada: "bg-sky-100 text-sky-800",
  sellada: "bg-titos-green-100 text-titos-green-700",
};

function FilaCaja({
  pedidoId,
  caja,
  editable,
  onActualizado,
  onEditarContenido,
}: {
  pedidoId: string;
  caja: Caja;
  editable: boolean;
  onActualizado: (pedido: Pedido) => void;
  onEditarContenido: (caja: Caja) => void;
}) {
  const estado = estadoCaja(caja);
  const [sellando, setSellando] = useState(false);
  const [cincho1, setCincho1] = useState("");
  const [cincho2, setCincho2] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function mover(cuerpo: Record<string, unknown>, metodo: "PATCH" | "DELETE" = "PATCH") {
    setEnviando(true);
    setError(null);
    const res = await fetch(`/api/pedidos/${pedidoId}/cajas/${encodeURIComponent(caja.numero)}`, {
      method: metodo,
      headers: { "Content-Type": "application/json" },
      body: metodo === "PATCH" ? JSON.stringify(cuerpo) : undefined,
    });
    setEnviando(false);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setError(data.error || "No se pudo actualizar la caja");
    setSellando(false);
    onActualizado(data);
  }

  return (
    <li className="rounded bg-black/2 px-2 py-1.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <span className="font-semibold">Caja {caja.numero}</span>{" "}
          <span className={`rounded-full px-1.5 py-0.5 font-semibold ${CLASE_ESTADO_CAJA[estado]}`}>{ESTADO_CAJA_LABEL[estado]}</span>
          {" — "}
          {caja.items.map((i) => `${i.nombreProducto} (${i.cantidad})`).join(", ")}
          {caja.cincho1 ? (
            <>
              {" · "}cinchos <span className="font-mono">{caja.cincho1}</span> / <span className="font-mono">{caja.cincho2}</span>
            </>
          ) : null}
        </span>
        {editable ? (
          <span className="flex flex-wrap gap-2">
            {estado === "armada" ? (
              <>
                <button onClick={() => onEditarContenido(caja)} disabled={enviando} className="font-medium text-titos-green-700">
                  Cambiar contenido
                </button>
                <button onClick={() => mover({ accion: "cerrar" })} disabled={enviando} className="font-medium text-titos-green-700">
                  Cerrar caja
                </button>
              </>
            ) : null}
            {estado !== "sellada" ? (
              <button onClick={() => setSellando((v) => !v)} disabled={enviando} className="font-medium text-titos-green-700">
                Sellar
              </button>
            ) : null}
            {estado !== "armada" ? (
              <button
                onClick={() => {
                  const motivo = window.prompt(`¿Por qué se reabre la caja ${caja.numero}? (opcional)`);
                  if (motivo !== null) mover({ accion: "reabrir", motivo });
                }}
                disabled={enviando}
                className="font-medium text-amber-700"
              >
                Reabrir para rearmar
              </button>
            ) : null}
            <button onClick={() => mover({}, "DELETE")} disabled={enviando} className="text-red-500">
              Quitar
            </button>
          </span>
        ) : null}
      </div>
      {sellando ? (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <Input value={cincho1} onChange={(e) => setCincho1(e.target.value)} placeholder="Cincho 1" className="w-28 py-1" aria-label="Cincho 1" />
          <Input value={cincho2} onChange={(e) => setCincho2(e.target.value)} placeholder="Cincho 2" className="w-28 py-1" aria-label="Cincho 2" />
          <Button size="sm" onClick={() => mover({ accion: "sellar", cincho1, cincho2 })} disabled={enviando || !cincho1 || !cincho2}>
            Guardar sello
          </Button>
        </div>
      ) : null}
      {error ? <p className="mt-1 text-red-600">{error}</p> : null}
    </li>
  );
}

function CajasCategoria({
  pedido,
  categoria,
  editable,
  onActualizado,
}: {
  pedido: Pedido;
  categoria: string;
  editable: boolean;
  onActualizado: (pedido: Pedido) => void;
}) {
  const itemsCategoria = pedido.items.filter((i) => categoriaDe(i) === categoria);
  const cajasCategoria = pedido.cajas.filter((c) => c.categoria === categoria);

  const [seleccion, setSeleccion] = useState<Record<string, string>>({});
  const [numeroCaja, setNumeroCaja] = useState("");
  const [cincho1, setCincho1] = useState("");
  const [cincho2, setCincho2] = useState("");
  // Número de la caja armada cuyo contenido se está cambiando; null = caja nueva.
  const [editando, setEditando] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function alternarProducto(item: Item) {
    setSeleccion((prev) => {
      const copia = { ...prev };
      if (item.productoId in copia) {
        delete copia[item.productoId];
      } else {
        copia[item.productoId] = String(item.cantidadSurtida ?? item.cantidadAsignada ?? "");
      }
      return copia;
    });
  }

  function limpiar() {
    setSeleccion({});
    setNumeroCaja("");
    setCincho1("");
    setCincho2("");
    setEditando(null);
  }

  function editarContenido(caja: Caja) {
    setEditando(caja.numero);
    setNumeroCaja(caja.numero);
    setSeleccion(Object.fromEntries(caja.items.map((i) => [i.productoId, String(i.cantidad)])));
    setError(null);
  }

  async function guardarCaja() {
    setError(null);
    const items = Object.entries(seleccion)
      .filter(([, cant]) => Number(cant) > 0)
      .map(([productoId, cant]) => {
        const item = itemsCategoria.find((i) => i.productoId === productoId)!;
        return { productoId, nombreProducto: item.nombreProducto, cantidad: Number(cant) };
      });

    if (items.length === 0 || !numeroCaja) {
      setError("Captura el número de caja y selecciona al menos un producto");
      return;
    }
    if (!editando && !!cincho1 !== !!cincho2) {
      setError("Para sellar de una vez captura los dos cinchos, o déjalos vacíos para sellar después");
      return;
    }

    setGuardando(true);
    const res = editando
      ? await fetch(`/api/pedidos/${pedido._id}/cajas/${encodeURIComponent(editando)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accion: "editar", items }),
        })
      : await fetch(`/api/pedidos/${pedido._id}/cajas`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ numero: numeroCaja, cincho1, cincho2, categoria, items }),
        });
    setGuardando(false);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "No se pudo guardar la caja");
      return;
    }

    onActualizado(await res.json());
    limpiar();
  }

  return (
    <div className="mt-4 rounded-lg border border-black/5 p-3">
      <p className="mb-2 text-sm font-semibold text-titos-green-900">Cajas</p>

      {cajasCategoria.length === 0 ? (
        <p className="mb-2 text-xs text-black/40">Todavía no se ha registrado ninguna caja de esta categoría.</p>
      ) : (
        <ul className="mb-3 space-y-1.5">
          {cajasCategoria.map((c) => (
            <FilaCaja key={c.numero} pedidoId={pedido._id} caja={c} editable={editable} onActualizado={onActualizado} onEditarContenido={editarContenido} />
          ))}
        </ul>
      )}

      {editable ? (
        <div className="rounded-lg bg-black/2 p-3">
          <p className="mb-1.5 text-xs font-medium text-black/50">
            {editando
              ? `Cambiar el contenido de la caja ${editando}`
              : "Nueva caja: selecciona qué lleva. Con los dos cinchos queda sellada; sin ellos queda armada para cerrar y sellar después."}
          </p>
          <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1.5">
            {itemsCategoria.map((item) => (
              <label key={item.productoId} className="flex items-center gap-1.5 text-sm text-black/70">
                <input type="checkbox" checked={item.productoId in seleccion} onChange={() => alternarProducto(item)} />
                {item.nombreProducto}
                {item.productoId in seleccion ? (
                  <Input
                    type="number"
                    min="1"
                    value={seleccion[item.productoId]}
                    onChange={(e) => setSeleccion((prev) => ({ ...prev, [item.productoId]: e.target.value }))}
                    className="w-16 py-1"
                  />
                ) : null}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-32">
              <label className="mb-1 block text-xs text-black/50">Número de caja</label>
              <Input value={numeroCaja} onChange={(e) => setNumeroCaja(e.target.value)} disabled={!!editando} />
            </div>
            {editando ? null : (
              <>
                <div className="w-32">
                  <label className="mb-1 block text-xs text-black/50">Cincho 1 (opcional)</label>
                  <Input value={cincho1} onChange={(e) => setCincho1(e.target.value)} />
                </div>
                <div className="w-32">
                  <label className="mb-1 block text-xs text-black/50">Cincho 2 (opcional)</label>
                  <Input value={cincho2} onChange={(e) => setCincho2(e.target.value)} />
                </div>
              </>
            )}
            <Button type="button" variant="ghost" onClick={guardarCaja} disabled={guardando}>
              {guardando ? "Guardando..." : editando ? "Guardar contenido" : cincho1 && cincho2 ? "Agregar caja sellada" : "Armar caja"}
            </Button>
            {editando ? (
              <Button type="button" variant="ghost" onClick={limpiar}>
                Cancelar
              </Button>
            ) : null}
          </div>
          {error ? <p className="mt-1.5 text-xs text-red-600">{error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function PedidoModal({
  pedido: pedidoInicial,
  empleados,
  verMontos,
  onClose,
  onRefrescar,
}: {
  pedido: Pedido;
  empleados: Empleado[];
  verMontos: boolean;
  onClose: () => void;
  onRefrescar: () => void;
}) {
  const zonaHoraria = useZonaHoraria();
  const [pedido, setPedido] = useState(pedidoInicial);
  const editable = pedido.estado === "nivelado";
  const cajasEditables = puedeEditarCajas(pedido);
  const etapa = etapaDe(pedido);

  const categorias = useMemo(
    () => Array.from(new Set(pedido.items.map(categoriaDe))),
    [pedido.items]
  );
  const [tabActiva, setTabActiva] = useState(categorias[0] ?? "");

  const [valores, setValores] = useState<Record<string, { cantidad: string; peso: string }>>(() =>
    Object.fromEntries(
      pedido.items.map((i) => [
        i.productoId,
        {
          cantidad: String(i.cantidadSurtida ?? i.cantidadAsignada ?? 0),
          peso: i.pesoSurtidoKg != null ? String(i.pesoSurtidoKg) : "",
        },
      ])
    )
  );
  const [guardandoCategoria, setGuardandoCategoria] = useState<string | null>(null);
  const [asignandoSurtidor, setAsignandoSurtidor] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Primero el personal de almacén; luego el resto, por si surte alguien más.
  const candidatosSurtidor = useMemo(
    () =>
      empleados
        .filter((e) => e.activo !== false)
        .sort((a, b) => Number(PUESTOS_SURTIDOR.includes(b.puesto)) - Number(PUESTOS_SURTIDOR.includes(a.puesto)) || a.nombre.localeCompare(b.nombre)),
    [empleados]
  );
  const surtidor = empleadoDe(pedido.surtidorId);
  const chofer = choferDe(pedido);
  const cargador = empleadoDe(pedido.cargadorId);

  async function asignarSurtidor(surtidorId: string) {
    setAsignandoSurtidor(true);
    setError(null);
    const res = await fetch(`/api/pedidos/${pedido._id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ surtidorId: surtidorId || null }),
    });
    setAsignandoSurtidor(false);
    const data = await res.json().catch(() => ({}));
    if (res.ok) setPedido(data);
    else setError(data.error || "No se pudo asignar al surtidor");
  }

  function actualizar(productoId: string, campo: "cantidad" | "peso", value: string) {
    setValores((prev) => ({
      ...prev,
      [productoId]: { ...prev[productoId], [campo]: value },
    }));
  }

  function itemsDeCategoria(cat: string) {
    return pedido.items.filter((i) => categoriaDe(i) === cat);
  }

  function categoriaCompleta(cat: string) {
    return itemsDeCategoria(cat).every((i) => i.cantidadSurtida !== null && i.cantidadSurtida !== undefined);
  }

  async function guardarCategoria(cat: string) {
    setError(null);
    setGuardandoCategoria(cat);

    const items = itemsDeCategoria(cat).map((item) => ({
      productoId: item.productoId,
      cantidadSurtida: Number(valores[item.productoId]?.cantidad) || 0,
      pesoSurtidoKg: valores[item.productoId]?.peso ? Number(valores[item.productoId].peso) : undefined,
    }));

    const res = await fetch(`/api/pedidos/${pedido._id}/surtir`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });

    setGuardandoCategoria(null);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "No se pudo guardar esta categoría");
      return;
    }

    const data = await res.json();
    setPedido(data.pedido);
    onRefrescar();
  }

  const total = pedido.items.reduce((sum, i) => sum + montoLineaPedido(i), 0);
  const completadas = categorias.filter(categoriaCompleta).length;

  return (
    <Modal
      open
      onClose={() => {
        onRefrescar();
        onClose();
      }}
      title={`${nombreSucursal(pedido)} · ${pedido.folio}${pedido.vuelta === 2 ? " · Segunda vuelta" : ""}`}
      footer={
        <div className="flex flex-wrap gap-2">
          <Link href={`/matriz/pedidos/folio/${pedido._id}`}>
            <Button variant="ghost">
              <span className="inline-flex items-center gap-1.5">
                <IdCard className="h-4 w-4" aria-hidden="true" /> Tarjeta digital
              </span>
            </Button>
          </Link>
          {pedido.estado !== "pendiente" ? (
            <Link href={`/matriz/pedidos/folio/${pedido._id}/etiquetas`}>
              <Button variant="ghost">
                <span className="inline-flex items-center gap-1.5">
                  <QrCode className="h-4 w-4" aria-hidden="true" /> Etiquetas QR
                </span>
              </Button>
            </Link>
          ) : null}
          <Button variant="ghost" onClick={() => imprimirHTML(`Pedido ${pedido.folio}`, htmlImprimiblePedido(pedido, verMontos))}>
            Imprimir
          </Button>
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <EstadoBadge estado={pedido.estado} />
        {pedido.estado === "surtido" || etapa !== "sin_cargar" ? (
          <span className="rounded-full bg-titos-green-100 px-2.5 py-0.5 text-xs font-semibold text-titos-green-700">{ETAPA_CARGA_LABEL[etapa]}</span>
        ) : null}
        <span className="text-xs text-black/40">corte {pedido.corte}</span>
        {editable ? (
          <span className="text-xs text-black/40">
            · {completadas}/{categorias.length} categorías guardadas
          </span>
        ) : null}
      </div>

      {/* Responsables del folio: los mismos que muestra su tarjeta digital. */}
      <div className="mb-3 grid grid-cols-1 gap-x-4 gap-y-0.5 rounded-lg bg-black/3 px-3 py-2 text-xs text-black/60 sm:grid-cols-2">
        <p>
          Capturó <strong>{pedido.capturadoPorNombre || (pedido.vuelta === 2 ? "Sistema (segunda vuelta)" : "—")}</strong>
        </p>
        <p>
          Surtió{" "}
          <strong>{nombreUsuario(pedido.surtidoPorId) ?? "—"}</strong>
          {pedido.surtidoEn ? ` el ${formatFechaHora(pedido.surtidoEn, zonaHoraria)}` : ""}
        </p>
        <p>
          Cargó <strong>{cargador?.nombre ?? "—"}</strong>
        </p>
        <p>
          Chofer <strong>{chofer?.nombre ?? "—"}</strong>
          {chofer ? "" : <span className="text-black/40"> (se confirma al salir en el rol)</span>}
        </p>
        {pedido.recibidoEn ? (
          <p>
            Recibió <strong>{nombreUsuario(pedido.recibidoPorId) ?? "—"}</strong> el {formatFechaHora(pedido.recibidoEn, zonaHoraria)}
          </p>
        ) : null}
      </div>

      {pedido.estado !== "pendiente" ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <label className="text-xs font-medium text-black/50" htmlFor="surtidor-asignado">
            Surtidor asignado:
          </label>
          {pedido.estado === "recibido" ? (
            <span className="text-sm text-black/70">{surtidor?.nombre ?? "— Sin asignar —"}</span>
          ) : (
            <Select id="surtidor-asignado" value={surtidor?._id ?? ""} onChange={(e) => asignarSurtidor(e.target.value)} disabled={asignandoSurtidor} className="w-64">
              <option value="">— Sin asignar —</option>
              {candidatosSurtidor.map((e) => (
                <option key={e._id} value={e._id}>
                  {e.nombre}
                  {e.puesto ? ` · ${e.puesto}` : ""}
                </option>
              ))}
            </Select>
          )}
          {candidatosSurtidor.length === 0 ? <span className="text-xs text-black/40">No hay personal dado de alta en Personal.</span> : null}
        </div>
      ) : null}

      {pedido.estado === "surtido" ? (
        <div className="mb-3 rounded-lg border border-black/5 p-3">
          <p className="mb-2 text-sm font-semibold text-titos-green-900">Carga y salida</p>
          <AccionesCarga
            pedidoId={pedido._id}
            etapa={etapa}
            impedimentos={impedimentosPrecarga(pedido)}
            fechaSalida={pedido.carga?.fechaSalida}
            salidaId={pedido.carga?.salidaId}
            onActualizado={(p) => {
              setPedido(p as Pedido);
              onRefrescar();
            }}
          />
        </div>
      ) : null}

      {error ? <p className="mb-2 text-sm text-red-600">{error}</p> : null}

      {categorias.length > 1 ? (
        <div className="mb-3 flex flex-wrap gap-1 border-b border-black/10">
          {categorias.map((cat) => (
            <button
              key={cat}
              onClick={() => setTabActiva(cat)}
              className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium capitalize transition-colors ${
                tabActiva === cat ? "border-titos-green-600 text-titos-green-700" : "border-transparent text-black/50"
              }`}
            >
              {categoriaCompleta(cat) ? (
                <span className="grid h-4 w-4 place-items-center rounded-full bg-titos-green-600 text-white">
                  <Check className="h-3 w-3" />
                </span>
              ) : null}
              {categoriaLabel(cat)}
            </button>
          ))}
        </div>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-black/10 text-black/50">
              <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Producto</th>
              <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Pedido</th>
              {pedido.estado !== "pendiente" ? <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Nivelado</th> : null}
              {verMontos ? <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Precio venta</th> : null}
              {editable ? <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Surtir cantidad</th> : null}
              {editable ? <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Peso (kg)</th> : null}
              {!editable && pedido.estado !== "pendiente" ? <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Surtido</th> : null}
              {pedido.estado === "recibido" ? <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Recibido</th> : null}
              {verMontos ? <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Subtotal</th> : null}
            </tr>
          </thead>
          <tbody>
            {itemsDeCategoria(tabActiva).map((item) => (
              <tr key={item.productoId} className="border-b border-black/5">
                <td className="whitespace-nowrap px-2 py-1.5 font-medium">
                  <span className="inline-block max-w-[16rem] truncate align-bottom" title={item.nombreProducto}>{item.nombreProducto}</span>
                  {item.notaRecepcion ? <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-normal text-amber-900" title={`Nota de recepción: ${item.notaRecepcion}`}>Nota de recepción</span> : null}
                  {item.requierePesaje ? <span className="ml-1 text-xs text-titos-orange-600">(pesaje)</span> : null}
                </td>
                <td className="whitespace-nowrap px-2 py-1.5">
                  {item.cantidadPedida} {item.unidad}
                </td>
                {pedido.estado !== "pendiente" ? (
                  <td className="whitespace-nowrap px-2 py-1.5">
                    {item.cantidadAsignada}
                    {item.cantidadAsignada !== item.cantidadPedida ? (
                      <span className="ml-1 text-xs text-amber-600">(nivelado)</span>
                    ) : null}
                  </td>
                ) : null}
                {verMontos ? <td className="whitespace-nowrap px-2 py-1.5">{formatMoney(item.precioVenta ?? 0)}</td> : null}
                {editable ? (
                  <td className="whitespace-nowrap px-2 py-1.5">
                    <Input
                      type="number"
                      min="0"
                      value={valores[item.productoId]?.cantidad ?? ""}
                      onChange={(e) => actualizar(item.productoId, "cantidad", e.target.value)}
                      className="w-20"
                    />
                  </td>
                ) : null}
                {editable ? (
                  <td className="whitespace-nowrap px-2 py-1.5">
                    {item.requierePesaje ? (
                      <Input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="kg"
                        value={valores[item.productoId]?.peso ?? ""}
                        onChange={(e) => actualizar(item.productoId, "peso", e.target.value)}
                        className="w-20"
                      />
                    ) : (
                      <span className="text-black/30">—</span>
                    )}
                  </td>
                ) : null}
                {!editable && pedido.estado !== "pendiente" ? (
                  <td className="whitespace-nowrap px-2 py-1.5">
                    {item.cantidadSurtida}
                    {item.pesoSurtidoKg ? ` (${item.pesoSurtidoKg} kg)` : ""}
                  </td>
                ) : null}
                {pedido.estado === "recibido" ? (
                  <td className="whitespace-nowrap px-2 py-1.5">
                    {item.cantidadRecibida}
                    {item.pesoRecibidoKg ? ` (${item.pesoRecibidoKg} kg)` : ""}
                  </td>
                ) : null}
                {verMontos ? <td className="whitespace-nowrap px-2 py-1.5 font-medium">{formatMoney(montoLineaPedido(item))}</td> : null}
              </tr>
            ))}
          </tbody>
          {verMontos ? (
            <tfoot>
              <tr>
                <td colSpan={pedido.estado === "pendiente" ? 3 : 4} />
                <td className="whitespace-nowrap px-2 pt-2 text-right text-xs font-semibold uppercase text-black/40">Total del pedido</td>
                <td className="whitespace-nowrap px-2 pt-2 font-semibold text-titos-green-900">{formatMoney(total)}</td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>

      {editable ? (
        <div className="mt-3 flex justify-end">
          <Button onClick={() => guardarCategoria(tabActiva)} disabled={guardandoCategoria === tabActiva} variant="secondary">
            {guardandoCategoria === tabActiva
              ? "Guardando..."
              : `Guardar ${categoriaLabel(tabActiva)}${categoriaCompleta(tabActiva) ? " ✓" : ""}`}
          </Button>
        </div>
      ) : null}

      {tabActiva && !CATEGORIAS_SIN_CAJAS.includes(tabActiva) ? (
        <CajasCategoria key={tabActiva} pedido={pedido} categoria={tabActiva} editable={cajasEditables} onActualizado={setPedido} />
      ) : null}

      <div className="mt-4 border-t border-black/5 pt-4">
        <EnviarWhatsAppControl
          documento={{ tipo: "pedido", id: pedido._id }}
          caption={resumenWhatsAppPedido(pedido, verMontos)}
          destinatarios={[
            { id: "sucursal", label: `Sucursal: ${nombreSucursal(pedido)}`, whatsapp: whatsappSucursal(pedido) },
            ...(surtidor ? [{ id: `surtidor-${surtidor._id}`, label: `Surtidor: ${surtidor.nombre}`, whatsapp: surtidor.whatsapp ?? "" }] : []),
            ...(chofer ? [{ id: `chofer-${chofer._id}`, label: `Chofer: ${chofer.nombre}`, whatsapp: chofer.whatsapp ?? "" }] : []),
          ]}
        />
      </div>
    </Modal>
  );
}

type SucursalCantidades = { pedido: number; asignado: number; stock?: number; consumoDiario?: number; sugerido?: number };

type FilaMatriz = {
  productoId: string;
  nombreProducto: string;
  categoria: string;
  existenciaMatriz: number;
  porSucursal: Record<string, SucursalCantidades>;
  pendienteCompra: number;
};

type MatrizData = {
  corte: string;
  cortesDisponibles: string[];
  sucursales: { _id: string; nombre: string }[];
  productos: FilaMatriz[];
  consumo?: { ventanaDias: number; diasCobertura: number };
};

function fechaISO(desplazamientoDias = 0) {
  // El día se cuenta en la zona de la operación, no en UTC.
  return sumarDias(fechaEnZona(new Date(), ZONA_HORARIA_DEFAULT), desplazamientoDias);
}

function claseBotonFecha(activo: boolean) {
  return `rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
    activo ? "bg-titos-green-600 text-white" : "bg-black/5 text-black/60 hover:bg-black/10"
  }`;
}

function SelectorFecha({ valor, onChange }: { valor: string; onChange: (corte: string) => void }) {
  const hoy = fechaISO(0);
  const ayer = fechaISO(-1);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={claseBotonFecha(valor === hoy)} onClick={() => onChange(hoy)}>
        Hoy
      </button>
      <button type="button" className={claseBotonFecha(valor === ayer)} onClick={() => onChange(ayer)}>
        Ayer
      </button>
      <input
        type="date"
        value={valor}
        onChange={(e) => e.target.value && onChange(e.target.value)}
        className="rounded-lg border border-black/10 bg-white px-3 py-1.5 text-sm outline-none focus:border-titos-green-500 focus:ring-2 focus:ring-titos-green-100"
      />
    </div>
  );
}

function MatrizPorProducto({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<MatrizData | null>(null);
  const [corteSeleccionado, setCorteSeleccionado] = useState(fechaISO(0));
  const [loading, setLoading] = useState(true);
  const { pagina: paginaProductos, paginacion: paginacionProductos } = usePaginacion(data?.productos ?? [], corteSeleccionado);

  async function cargar(corte: string) {
    setLoading(true);
    setCorteSeleccionado(corte);
    const res = await fetch(`/api/pedidos/matriz?corte=${encodeURIComponent(corte)}`);
    if (res.ok) setData(await res.json());
    setLoading(false);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial de datos al montar
    cargar(fechaISO(0));
  }, []);

  return (
    <Modal open onClose={onClose} title="Vista por producto" size="xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold text-titos-green-900">Corte {corteSeleccionado}</h3>
        <SelectorFecha valor={corteSeleccionado} onChange={cargar} />
      </div>

      {loading ? (
        <SkeletonTabla />
      ) : !data || data.productos.length === 0 ? (
        <EmptyState message="No hay pedidos nivelados en esta fecha. Ejecuta el Nivelador para generar esta vista." />
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-black/5">
            <table className="w-full border-separate border-spacing-0 text-left text-sm">
              <thead>
                <tr>
                  <th
                    rowSpan={2}
                    className="sticky left-0 z-10 border-b border-black/5 bg-titos-green-100/40 px-2 py-1.5 text-center align-bottom text-xs font-semibold uppercase tracking-wide text-titos-green-900"
                  >
                    Producto
                  </th>
                  <th
                    rowSpan={2}
                    className="border-b border-l border-black/5 bg-titos-green-100/70 px-2 py-1.5 text-center align-bottom text-xs font-semibold uppercase tracking-wide text-titos-green-900"
                  >
                    Inv. almacén
                  </th>
                  <th
                    colSpan={data.sucursales.length}
                    className="border-b border-l border-black/5 bg-titos-green-600 px-2 py-1.5 text-center text-xs font-semibold uppercase tracking-wide text-white"
                  >
                    Pedido / surtido
                  </th>
                  <th
                    rowSpan={2}
                    className="border-b border-l border-black/5 bg-titos-green-100/70 px-2 py-1.5 text-center align-bottom text-xs font-semibold uppercase tracking-wide text-titos-green-900"
                  >
                    Pendiente de compra
                  </th>
                </tr>
                <tr>
                  {data.sucursales.map((s) => (
                    <th
                      key={s._id}
                      className="border-b border-l border-black/5 bg-titos-green-100/40 px-2 py-1.5 text-center text-xs font-medium text-titos-green-700"
                    >
                      {s.nombre}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {paginaProductos.map((p) => (
                  <tr key={p.productoId} className="group">
                    <td className="sticky left-0 z-10 max-w-[16rem] truncate whitespace-nowrap bg-white px-2 py-1.5 font-medium text-black/80 group-hover:bg-black/1.5" title={p.nombreProducto}>
                      {p.nombreProducto}
                    </td>
                    <td className="border-l border-black/5 px-2 py-1.5 text-center group-hover:bg-black/1.5">
                      <span className="inline-flex min-w-9 items-center justify-center rounded-md bg-titos-green-100 px-2 py-0.5 text-xs font-semibold text-titos-green-700">
                        {p.existenciaMatriz}
                      </span>
                    </td>
                    {data.sucursales.map((s) => {
                      const cantidades = p.porSucursal[s._id];
                      const pedido = cantidades?.pedido ?? 0;
                      const asignado = cantidades?.asignado ?? 0;
                      const completo = asignado >= pedido;
                      return (
                        <td
                          key={s._id}
                          className="border-l border-black/5 px-2 py-1.5 text-center group-hover:bg-black/1.5"
                        >
                          {pedido > 0 ? (
                            <span className="inline-flex items-baseline gap-1 tabular-nums">
                              <span className="text-black/35">{pedido}</span>
                              <span className="text-black/15">/</span>
                              <span className={completo ? "font-semibold text-titos-green-700" : "font-semibold text-red-600"}>
                                {asignado}
                              </span>
                            </span>
                          ) : (
                            <span className="text-black/20">—</span>
                          )}
                          {/* Patrón de consumo: lo que tiene la tienda y lo que le alcanzaría para los días de cobertura. */}
                          {cantidades?.consumoDiario ? (
                            <span
                              className={`block text-[11px] tabular-nums ${pedido === 0 && (cantidades.sugerido ?? 0) > 0 ? "font-semibold text-amber-700" : "text-black/40"}`}
                              title={`Vende ${cantidades.consumoDiario}/día · tiene ${cantidades.stock ?? 0}`}
                            >
                              tiene {cantidades.stock ?? 0} · sugiere {cantidades.sugerido ?? 0}
                            </span>
                          ) : null}
                        </td>
                      );
                    })}
                    <td className="border-l border-black/5 px-2 py-1.5 text-center group-hover:bg-black/1.5">
                      {p.pendienteCompra > 0 ? (
                        <span className="inline-flex min-w-9 items-center justify-center rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                          {p.pendienteCompra}
                        </span>
                      ) : (
                        <span className="inline-flex items-center justify-center gap-1 whitespace-nowrap text-xs font-medium text-titos-green-600">
                          <Check className="h-3.5 w-3.5" /> cubierto
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination {...paginacionProductos} />
          <p className="mt-3 text-xs text-black/40">
            Cada celda de sucursal muestra <span className="font-medium text-black/60">pedido / surtido</span> tras
            ejecutar el Nivelador. En <span className="font-semibold text-red-600">rojo</span>, lo que no alcanzó a
            cubrirse con la existencia disponible. Abajo, lo que tiene la tienda y lo que se le sugiere según lo que vendió
            {data.consumo ? ` en los últimos ${data.consumo.ventanaDias} días, para ${data.consumo.diasCobertura} días de cobertura` : ""}; en{" "}
            <span className="font-semibold text-amber-700">ámbar</span>, tiendas que no lo pidieron pero lo venden.
          </p>
        </>
      )}
    </Modal>
  );
}

export function PedidosManager({ verMontos }: { verMontos: boolean }) {
  const searchParams = useSearchParams();
  const tabInicial = TABS.find((t) => t.value === searchParams.get("tab"))?.value ?? "pendiente";

  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [empleados, setEmpleados] = useState<Empleado[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<(typeof TABS)[number]["value"]>(tabInicial);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sincroniza enlaces del buscador con la pestaña de la URL
    setTab(tabInicial);
  }, [tabInicial]);
  const [nivelando, setNivelando] = useState(false);
  const [resultadoNivelador, setResultadoNivelador] = useState<string | null>(null);
  const [pedidoModal, setPedidoModal] = useState<Pedido | null>(null);
  const [matrizAbierta, setMatrizAbierta] = useState(false);
  const [aEliminar, setAEliminar] = useState<Pedido | null>(null);
  const [eliminando, setEliminando] = useState(false);
  const [errorEliminar, setErrorEliminar] = useState<string | null>(null);
  const [avisoEliminado, setAvisoEliminado] = useState<string | null>(null);

  async function eliminarPedido() {
    if (!aEliminar) return;
    setEliminando(true);
    setErrorEliminar(null);
    const res = await fetch(`/api/pedidos/${aEliminar._id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    setEliminando(false);
    if (!res.ok) {
      setErrorEliminar(data.error || "No se pudo eliminar el pedido");
      return;
    }
    setAvisoEliminado(`Se eliminó el pedido ${aEliminar.folio} y su mercancía asignada regresó a la existencia del CEDIS.`);
    setAEliminar(null);
    cargar();
  }

  async function cargar() {
    setLoading(true);
    const [pedidosRes, empleadosRes] = await Promise.all([fetch("/api/pedidos"), fetch("/api/empleados")]);
    if (pedidosRes.ok) setPedidos(await pedidosRes.json());
    if (empleadosRes.ok) setEmpleados(await empleadosRes.json());
    setLoading(false);
  }

  useEffect(() => {
    cargar();
  }, []);

  const visibles = useMemo(() => {
    if (tab === "segunda-vuelta") return [];
    if (tab === "historial") return pedidos.filter((p) => p.estado === "surtido" || p.estado === "recibido");
    if (tab === "carga") return pedidos.filter((p) => p.estado === "surtido" && etapaDe(p) !== "en_ruta");
    return pedidos.filter((p) => p.estado === tab);
  }, [pedidos, tab]);

  const { pagina: paginaPedidos, paginacion: paginacionPedidos } = usePaginacion(visibles, tab);

  const hayNivelados = useMemo(() => pedidos.some((p) => p.estado !== "pendiente"), [pedidos]);

  async function ejecutarNivelador() {
    setNivelando(true);
    setResultadoNivelador(null);
    const res = await fetch("/api/pedidos/nivelar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    setNivelando(false);

    if (!res.ok) {
      setResultadoNivelador(data.error || "No se pudo ejecutar el Nivelador");
      return;
    }

    const necesidades = data.necesidadesCompra?.length ?? 0;
    const criterio = data.criterio ? ` Criterio: ${CRITERIO_LABEL[data.criterio as CriterioProrrateo]}.` : "";
    setResultadoNivelador(
      `Nivelador ejecutado sobre ${data.procesados} pedido(s).${criterio}${
        necesidades > 0
          ? ` Se generaron ${necesidades} necesidad(es) de compra por faltante — revísalas en Órdenes de compra. Lo que falte se completa en la segunda vuelta en cuanto llegue.`
          : " Toda la demanda quedó cubierta."
      }`
    );
    cargar();
  }

  return (
    <div>
      <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="md:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-titos-green-900">Nivelador</h2>
              <p className="text-sm text-black/50">
                Reparte de forma proporcional y justa la existencia disponible entre todas las sucursales que pidieron
                el mismo producto, cuando la demanda supera lo que hay en almacén.
              </p>
            </div>
            <Button onClick={ejecutarNivelador} disabled={nivelando} className="shrink-0">
              {nivelando ? "Ejecutando..." : "Ejecutar Nivelador"}
            </Button>
          </div>
          {resultadoNivelador ? <p className="mt-3 text-sm text-titos-green-700">{resultadoNivelador}</p> : null}
        </Card>

        <Card className="bg-black/1.5 shadow-none">
          <div className="flex h-full flex-col justify-between gap-3">
            <div>
              <h3 className="text-sm font-medium text-black/70">Vista por producto</h3>
              <p className="mt-1 text-xs text-black/40">
                Consulta el comparativo de existencia, pedido y surtido por producto de un corte ya nivelado.
              </p>
            </div>
            <Button
              variant="ghost"
              onClick={() => setMatrizAbierta(true)}
              disabled={!hayNivelados}
              title={hayNivelados ? undefined : "Ejecuta el Nivelador para habilitar esta vista"}
              className="self-start"
            >
              Ver vista por producto
            </Button>
          </div>
        </Card>
      </div>

      <div className="mb-4 flex gap-1 border-b border-black/10">
        {TABS.map((t) => (
          <button
            key={t.value}
            onClick={() => setTab(t.value)}
            className={`border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
              tab === t.value ? "border-titos-green-600 text-titos-green-700" : "border-transparent text-black/50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {avisoEliminado ? (
        <p className="mb-3 rounded-lg bg-titos-green-100 px-3 py-2 text-sm text-titos-green-900">{avisoEliminado}</p>
      ) : null}
      {tab === "segunda-vuelta" ? (
        <SegundaVueltaPanel onArmada={cargar} />
      ) : loading ? (
        <SkeletonTabla />
      ) : visibles.length === 0 ? (
        <EmptyState message="No hay pedidos en esta vista." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-black/10 text-black/50">
                  <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Sucursal</th>
                  <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Folio</th>
                  <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Estado</th>
                  <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Corte</th>
                  <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Productos</th>
                  <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Surtidor</th>
                  <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Carga</th>
                  {verMontos ? <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Total</th> : null}
                  <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium" />
                </tr>
              </thead>
              <tbody>
                {paginaPedidos.map((p) => (
                  <tr key={p._id} className="border-b border-black/5">
                    <td className="max-w-[16rem] truncate px-2 py-1.5 font-medium" title={nombreSucursal(p)}>{nombreSucursal(p)}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-black/40">
                      {p.folio}
                      <VueltaBadge pedido={p} />
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      <EstadoBadge estado={p.estado} />
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-black/40">{p.corte}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-black/60">{p.items.length}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-black/60">{empleadoDe(p.surtidorId)?.nombre ?? "—"}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-black/60">
                      {p.estado === "surtido" || etapaDe(p) !== "sin_cargar" ? ETAPA_CARGA_LABEL[etapaDe(p)] : "—"}
                    </td>
                    {verMontos ? <td className="whitespace-nowrap px-2 py-1.5 font-medium text-titos-green-900">{formatMoney(totalPedido(p))}</td> : null}
                    <td className="whitespace-nowrap px-2 py-1.5 text-right">
                      <div className="inline-flex gap-1">
                        <Button variant="ghost" size="sm" onClick={() => setPedidoModal(p)}>
                          {p.estado === "nivelado" ? "Ver / Surtir" : tab === "carga" ? "Cargar" : "Ver detalle"}
                        </Button>
                        {p.estado === "nivelado" && etapaDe(p) !== "en_ruta" ? (
                          <button
                            type="button"
                            onClick={() => { setErrorEliminar(null); setAEliminar(p); }}
                            className="inline-flex items-center rounded-lg px-2 text-red-600 hover:bg-red-50"
                            aria-label={`Eliminar pedido ${p.folio}`}
                            title="Eliminar pedido"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        ) : null}
                        <Link href={`/matriz/pedidos/folio/${p._id}`} className="inline-flex items-center rounded-lg px-2 text-titos-green-700 hover:bg-titos-green-100" aria-label={`Tarjeta digital de ${p.folio}`} title="Tarjeta digital">
                          <IdCard className="h-4 w-4" aria-hidden="true" />
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination {...paginacionPedidos} />
        </Card>
      )}

      {pedidoModal ? (
        <PedidoModal
          pedido={pedidoModal}
          empleados={empleados}
          verMontos={verMontos}
          onClose={() => setPedidoModal(null)}
          onRefrescar={cargar}
        />
      ) : null}

      {matrizAbierta ? <MatrizPorProducto onClose={() => setMatrizAbierta(false)} /> : null}

      {aEliminar ? (
        <Modal
          open
          onClose={() => (eliminando ? undefined : setAEliminar(null))}
          title={`Eliminar pedido ${aEliminar.folio}`}
          icon={Trash2}
          footer={
            <>
              <Button variant="ghost" onClick={() => setAEliminar(null)} disabled={eliminando}>Cancelar</Button>
              <Button variant="danger" onClick={eliminarPedido} disabled={eliminando}>
                {eliminando ? "Eliminando..." : "Eliminar pedido"}
              </Button>
            </>
          }
        >
          <p className="text-sm text-black/70">
            ¿Eliminar el pedido <strong>{aEliminar.folio}</strong> de <strong>{nombreSucursal(aEliminar)}</strong>? Úsalo cuando la tienda lo cancela.
          </p>
          <ul className="mt-2 list-disc pl-5 text-sm text-black/60">
            <li>Lo que el Nivelador le asignó regresa a la existencia del CEDIS.</li>
            <li>Se quita de la salida del rol de entregas, si ya estaba programado.</li>
            <li>Esta acción no se puede deshacer.</li>
          </ul>
          {errorEliminar ? <p className="mt-3 text-sm text-red-600">{errorEliminar}</p> : null}
        </Modal>
      ) : null}
    </div>
  );
}
