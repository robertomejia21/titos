"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { FileSpreadsheet, FileDown, PencilLine, Upload, RefreshCw, Download } from "lucide-react";
import { Button, Card, Input, FormField, EmptyState, Pagination, formatMoney } from "@/components/ui";
import { usePaginacion } from "@/components/usePaginacion";
import { ProductoCombobox } from "@/components/ProductoCombobox";
import { ZONA_HORARIA_DEFAULT } from "@/lib/zonasHorarias";

type Producto = {
  _id: string;
  sku: string;
  nombre: string;
  alias?: string[];
  precioVenta: number;
  /** Ausente cuando el perfil no tiene acceso al costo. */
  precioCompra?: number;
  unidad: string;
};

/** null = la celda venía vacía y ese dato no se cambia. NaN = valor inválido. */
type FilaImportada = { codigo: string; precio: number | null; costo: number | null };

type ResultadoImportacion = {
  actualizados: number;
  preciosCambiados?: number;
  costosCambiados?: number;
  noEncontrados: string[];
  invalidos: string[];
  sinCambio: string[];
};

type CambioPrecio = {
  _id: string;
  sku: string;
  nombre: string;
  categoria: string;
  unidad: string;
  precioAnterior: number;
  precioNuevo: number;
  costoAnterior: number | null;
  costoNuevo: number | null;
  origen: "excel" | "manual";
  fecha: string;
};

function aInputLocal(fecha: Date) {
  const offset = fecha.getTimezoneOffset() * 60000;
  return new Date(fecha.getTime() - offset).toISOString().slice(0, 16);
}

const COL_SKU = "SKU";
const COL_PRODUCTO = "Producto";
const COL_PRECIO_ACTUAL = "Precio venta actual";
const COL_COSTO_ACTUAL = "Costo actual";
const COL_PRECIO_NUEVO = "Precio venta nuevo";
const COL_COSTO_NUEVO = "Costo nuevo";

const BOM = String.fromCharCode(0xfeff);

function normalizar(texto: string) {
  return texto.replace(BOM, "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();
}

/**
 * Ubica las columnas por su encabezado, sin importar mayúsculas ni acentos.
 * Acepta la plantilla ("SKU", "Precio venta nuevo", "Costo nuevo") y archivos
 * hechos a mano ("Código", "Precio", "Nuevo Precio", "Costo"). Las columnas de
 * referencia "... actual" se ignoran.
 */
function detectarColumnas(encabezados: string[]) {
  const columnas = encabezados.map((original) => ({ original, h: normalizar(original) }));
  const candidatas = columnas.filter((c) => !c.h.includes("actual") && !c.h.includes("anterior"));
  const esCosto = (h: string) => h.includes("costo") || (h.includes("precio") && h.includes("compra"));
  const elegir = (lista: typeof columnas) => lista.find((c) => c.h.includes("nuevo"))?.original ?? lista[0]?.original;

  const colCodigo = columnas.find((c) => c.h === "sku" || c.h.includes("codigo") || c.h.includes("sku"))?.original;
  const colPrecio = elegir(candidatas.filter((c) => c.h.includes("precio") && !esCosto(c.h)));
  const colCosto = elegir(candidatas.filter((c) => esCosto(c.h)));
  return { colCodigo, colPrecio, colCosto };
}

/** Celda vacía → null (no se cambia); con texto → número (NaN si no es válido). */
function leerImporte(valor: unknown): number | null {
  if (typeof valor === "number") return valor;
  const texto = String(valor ?? "").replace(/[$\s]/g, "");
  if (!texto) return null;
  // Excel en español exporta "45,50" o "1.234,50": el separador decimal es el
  // último de los dos que aparezca; una coma seguida de 1-2 dígitos también lo es.
  const ultimaComa = texto.lastIndexOf(",");
  const ultimoPunto = texto.lastIndexOf(".");
  const comaDecimal = ultimaComa > ultimoPunto && (ultimoPunto >= 0 || /,\d{1,2}$/.test(texto));
  return Number(comaDecimal ? texto.replace(/\./g, "").replace(",", ".") : texto.replace(/,/g, ""));
}

const esImporteValido = (n: number | null) => n === null || (Number.isFinite(n) && n > 0);

function filaValida(f: FilaImportada) {
  return esImporteValido(f.precio) && esImporteValido(f.costo) && (f.precio !== null || f.costo !== null);
}

/** NaN se volvería null en JSON y el servidor lo tomaría como "sin cambio". */
function aEnvio(n: number | null) {
  if (n === null) return undefined;
  return Number.isFinite(n) ? n : "invalido";
}

function guardarLibro(filas: Record<string, string | number>[], encabezados: string[], nombreArchivo: string) {
  const hoja = XLSX.utils.json_to_sheet(filas, { header: encabezados });
  hoja["!cols"] = encabezados.map((h) => ({ wch: h === COL_PRODUCTO ? 42 : Math.max(14, h.length + 2) }));
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, "Precios");
  XLSX.writeFile(libro, nombreArchivo);
}

function CeldaCambio({ nuevo, actual }: { nuevo: number | null; actual: number | undefined }) {
  if (nuevo === null) {
    return <td className="whitespace-nowrap px-2 py-1.5 text-right text-black/30">sin cambio</td>;
  }
  if (!esImporteValido(nuevo)) {
    return <td className="whitespace-nowrap px-2 py-1.5 text-right text-red-600">inválido</td>;
  }
  return (
    <td className="whitespace-nowrap px-2 py-1.5 text-right">
      {actual !== undefined && actual !== nuevo ? (
        <span className="mr-1.5 text-xs text-black/40 line-through">{formatMoney(actual)}</span>
      ) : null}
      <span className="font-medium">{formatMoney(nuevo)}</span>
    </td>
  );
}

export function ActualizacionPreciosManager() {
  // --- Importación desde Excel ---
  const [archivoNombre, setArchivoNombre] = useState<string | null>(null);
  const [filas, setFilas] = useState<FilaImportada[]>([]);
  const [filasOmitidas, setFilasOmitidas] = useState(0);
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null);
  const [importando, setImportando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoImportacion | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // --- Actualización manual ---
  const [productos, setProductos] = useState<Producto[]>([]);
  const [productoId, setProductoId] = useState("");
  const [nuevoPrecio, setNuevoPrecio] = useState("");
  const [nuevoCosto, setNuevoCosto] = useState("");
  const [guardandoManual, setGuardandoManual] = useState(false);
  const [mensajeManual, setMensajeManual] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);

  // --- Exportación por periodo ---
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [cambios, setCambios] = useState<CambioPrecio[]>([]);
  const [cargandoCambios, setCargandoCambios] = useState(false);

  const cargarProductos = useCallback(async () => {
    const res = await fetch("/api/productos");
    if (res.ok) setProductos(await res.json());
  }, []);

  const consultarCambios = useCallback(async (desdeLocal: string, hastaLocal: string) => {
    if (!desdeLocal || !hastaLocal) return;
    setCargandoCambios(true);
    const params = new URLSearchParams({
      desde: new Date(desdeLocal).toISOString(),
      hasta: new Date(hastaLocal).toISOString(),
    });
    const res = await fetch(`/api/actualizacion-precios?${params.toString()}`);
    if (res.ok) setCambios(await res.json());
    setCargandoCambios(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial del catálogo y del periodo con la hora local
    cargarProductos();
    // Periodo por default: la última hora
    const ahora = new Date();
    const haceUnaHora = new Date(ahora.getTime() - 60 * 60 * 1000);
    const d = aInputLocal(haceUnaHora);
    const h = aInputLocal(ahora);
    setDesde(d);
    setHasta(h);
    consultarCambios(d, h);
  }, [cargarProductos, consultarCambios]);

  const puedeVerCosto = productos.some((p) => p.precioCompra !== undefined);

  /** Plantilla con todo el catálogo y sus valores actuales como referencia. */
  function descargarPlantillaCatalogo() {
    const encabezados = puedeVerCosto
      ? [COL_SKU, COL_PRODUCTO, COL_COSTO_ACTUAL, COL_PRECIO_ACTUAL, COL_COSTO_NUEVO, COL_PRECIO_NUEVO]
      : [COL_SKU, COL_PRODUCTO, COL_PRECIO_ACTUAL, COL_PRECIO_NUEVO];
    const filasPlantilla = productos.map((p) => ({
      [COL_SKU]: p.sku,
      [COL_PRODUCTO]: p.nombre,
      [COL_PRECIO_ACTUAL]: p.precioVenta,
      ...(puedeVerCosto ? { [COL_COSTO_ACTUAL]: p.precioCompra ?? 0 } : {}),
    }));
    guardarLibro(filasPlantilla, encabezados, "plantilla-precios-con-catalogo.xlsx");
  }

  /** Plantilla vacía: solo los encabezados y una fila de ejemplo. */
  function descargarPlantillaVacia(formato: "xlsx" | "csv") {
    const encabezados = puedeVerCosto ? [COL_SKU, COL_COSTO_NUEVO, COL_PRECIO_NUEVO] : [COL_SKU, COL_PRECIO_NUEVO];
    if (formato === "xlsx") {
      guardarLibro([], encabezados, "plantilla-precios.xlsx");
      return;
    }
    // BOM para que Excel abra bien los acentos del CSV
    const csv = BOM + encabezados.join(",") + "\r\n";
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "plantilla-precios.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function leerArchivo(file: File) {
    setErrorArchivo(null);
    setResultado(null);
    setFilas([]);
    setFilasOmitidas(0);
    setArchivoNombre(file.name);

    try {
      // raw: true en CSV (no convierte celdas) para que los SKU numéricos no pierdan los ceros a la izquierda
      const esCsv = file.name.toLowerCase().endsWith(".csv");
      const workbook = esCsv ? XLSX.read(await file.text(), { type: "string", raw: true }) : XLSX.read(await file.arrayBuffer());
      const hoja = workbook.Sheets[workbook.SheetNames[0]];
      const registros = XLSX.utils.sheet_to_json<Record<string, unknown>>(hoja, { defval: "" });

      if (registros.length === 0) {
        setErrorArchivo("El archivo está vacío.");
        return;
      }

      const { colCodigo, colPrecio, colCosto } = detectarColumnas(Object.keys(registros[0]));
      if (!colCodigo || (!colPrecio && !colCosto)) {
        setErrorArchivo(
          'No se encontraron las columnas esperadas. El archivo debe tener una columna "SKU" y al menos una de "Precio venta nuevo" o "Costo nuevo". Usa la plantilla si tienes dudas.'
        );
        return;
      }
      if (colCosto && !puedeVerCosto) {
        setErrorArchivo("Tu perfil no puede modificar costos. Quita la columna de costo del archivo.");
        return;
      }

      const filasLeidas: FilaImportada[] = [];
      let omitidas = 0;
      for (const registro of registros) {
        const codigo = String(registro[colCodigo] ?? "").trim();
        if (!codigo) continue;
        const precio = colPrecio ? leerImporte(registro[colPrecio]) : null;
        const costo = colCosto ? leerImporte(registro[colCosto]) : null;
        // Filas de la plantilla sin nada capturado: se ignoran
        if (precio === null && costo === null) {
          omitidas++;
          continue;
        }
        filasLeidas.push({ codigo, precio, costo });
      }

      if (filasLeidas.length === 0) {
        setErrorArchivo(
          omitidas > 0
            ? 'Ninguna fila tiene capturado un precio o costo nuevo. Llena "Precio venta nuevo" y/o "Costo nuevo" solo en los productos que cambien.'
            : "No se encontraron filas con SKU."
        );
        return;
      }
      setFilas(filasLeidas);
      setFilasOmitidas(omitidas);
    } catch {
      setErrorArchivo("No se pudo leer el archivo. Verifica que sea un Excel (.xlsx) o CSV válido.");
    }
  }

  const productosPorSku = new Map(productos.map((p) => [p.sku.toLowerCase(), p]));
  const productosPorSkuSinCeros = new Map<string, Producto | null>();
  for (const p of productos) {
    if (!/^\d+$/.test(p.sku)) continue;
    const clave = p.sku.replace(/^0+/, "");
    // Si dos SKU empatan sin ceros es ambiguo: el servidor tampoco lo aplica
    productosPorSkuSinCeros.set(clave, productosPorSkuSinCeros.has(clave) ? null : p);
  }
  function productoPorCodigo(codigo: string) {
    const exacto = productosPorSku.get(codigo.toLowerCase());
    if (exacto || !/^\d+$/.test(codigo)) return exacto;
    return productosPorSkuSinCeros.get(codigo.replace(/^0+/, "")) ?? undefined;
  }
  const filasInvalidas = filas.filter((f) => !filaValida(f)).length;
  const filasCostoMayor = filas.filter((f) => {
    const p = productoPorCodigo(f.codigo);
    const precio = f.precio ?? p?.precioVenta;
    const costo = f.costo ?? p?.precioCompra;
    return filaValida(f) && precio !== undefined && costo !== undefined && costo > precio;
  }).length;

  async function aplicarImportacion() {
    setImportando(true);
    setErrorArchivo(null);

    const res = await fetch("/api/actualizacion-precios", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        origen: "excel",
        items: filas.map((f) => ({ codigo: f.codigo, precio: aEnvio(f.precio), costo: aEnvio(f.costo) })),
      }),
    });

    setImportando(false);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setErrorArchivo(data.error || "No se pudo aplicar la actualización");
      return;
    }

    setResultado(await res.json());
    setFilas([]);
    setFilasOmitidas(0);
    setArchivoNombre(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    cargarProductos();
    consultarCambios(desde, hasta);
  }

  const productoSeleccionado = productos.find((p) => p._id === productoId) ?? null;

  const puedeGuardarManual =
    !!productoSeleccionado &&
    (nuevoPrecio !== "" || nuevoCosto !== "") &&
    (nuevoPrecio === "" || Number(nuevoPrecio) > 0) &&
    (nuevoCosto === "" || Number(nuevoCosto) > 0);

  async function actualizarManual() {
    if (!productoSeleccionado) return;
    setMensajeManual(null);
    setGuardandoManual(true);

    const res = await fetch("/api/actualizacion-precios", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        origen: "manual",
        items: [{ productoId: productoSeleccionado._id, precio: nuevoPrecio || undefined, costo: nuevoCosto || undefined }],
      }),
    });

    setGuardandoManual(false);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setMensajeManual({ tipo: "error", texto: data.error || "No se pudo actualizar el precio" });
      return;
    }

    const data: ResultadoImportacion = await res.json();
    if (data.sinCambio.length > 0) {
      setMensajeManual({ tipo: "error", texto: "El producto ya tiene esos valores; no se registró ningún cambio." });
    } else if (data.invalidos.length > 0) {
      setMensajeManual({ tipo: "error", texto: "Captura importes válidos mayores a cero." });
    } else {
      const partes: string[] = [];
      if (nuevoPrecio) partes.push(`precio ${formatMoney(productoSeleccionado.precioVenta)} → ${formatMoney(Number(nuevoPrecio))}`);
      if (nuevoCosto) partes.push(`costo ${formatMoney(productoSeleccionado.precioCompra ?? 0)} → ${formatMoney(Number(nuevoCosto))}`);
      setMensajeManual({ tipo: "ok", texto: `${productoSeleccionado.nombre} actualizado: ${partes.join(", ")}.` });
      setProductoId("");
      setNuevoPrecio("");
      setNuevoCosto("");
      cargarProductos();
      consultarCambios(desde, hasta);
    }
  }

  // Cada consulta trae un arreglo nuevo: al cambiar regresa a la página 1.
  const { pagina: paginaCambios, paginacion: paginacionCambios } = usePaginacion(cambios, cambios);

  function descargarPdf() {
    const params = new URLSearchParams({
      desde: new Date(desde).toISOString(),
      hasta: new Date(hasta).toISOString(),
    });
    window.open(`/api/actualizacion-precios/pdf?${params.toString()}`, "_blank");
  }

  return (
    <div className="space-y-6">
      {/* Importar desde Excel / CSV */}
      <Card>
        <div className="mb-1 flex items-center gap-2">
          <FileSpreadsheet className="h-5 w-5 text-titos-green-700" />
          <h2 className="font-semibold text-titos-green-900">Actualización masiva (Excel o CSV)</h2>
        </div>
        <p className="mb-4 text-sm text-black/50">
          Sube un .xlsx o .csv con las columnas <span className="font-medium">SKU</span>,{" "}
          <span className="font-medium">Precio venta nuevo</span>
          {puedeVerCosto ? (
            <>
              {" "}y <span className="font-medium">Costo nuevo</span>
            </>
          ) : null}
          . Deja vacía la celda de lo que no cambie: solo se actualiza lo que venga capturado. La plantilla con catálogo
          trae todos los productos con sus valores actuales como referencia.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <Button variant="ghost" onClick={descargarPlantillaCatalogo} disabled={productos.length === 0}>
            <span className="flex items-center gap-1.5">
              <Download className="h-4 w-4" /> Plantilla con catálogo (.xlsx)
            </span>
          </Button>
          <Button variant="ghost" onClick={() => descargarPlantillaVacia("xlsx")}>
            <span className="flex items-center gap-1.5">
              <Download className="h-4 w-4" /> Plantilla vacía (.xlsx)
            </span>
          </Button>
          <Button variant="ghost" onClick={() => descargarPlantillaVacia("csv")}>
            <span className="flex items-center gap-1.5">
              <Download className="h-4 w-4" /> Plantilla vacía (.csv)
            </span>
          </Button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) leerArchivo(file);
            }}
            className="text-sm text-black/60 file:mr-3 file:rounded-lg file:border-0 file:bg-titos-green-100 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-titos-green-700 hover:file:bg-titos-green-100/70"
          />
          {filas.length > 0 ? (
            <Button onClick={aplicarImportacion} disabled={importando}>
              <span className="flex items-center gap-1.5">
                <Upload className="h-4 w-4" />
                {importando ? "Actualizando..." : `Aplicar actualización (${filas.length} productos)`}
              </span>
            </Button>
          ) : null}
        </div>

        {errorArchivo ? <p className="mt-3 text-sm text-red-600">{errorArchivo}</p> : null}

        {filas.length > 0 ? (
          <div className="mt-4">
            <p className="mb-2 text-xs font-medium text-black/40">
              Vista previa de {archivoNombre} — revisa antes de aplicar:
              {filasOmitidas > 0 ? ` (${filasOmitidas} filas sin cambios capturados se omitieron)` : ""}
              {filasInvalidas > 0 ? ` · ${filasInvalidas} con valores inválidos no se aplicarán` : ""}
              {filasCostoMayor > 0 ? ` · ${filasCostoMayor} con costo mayor al precio de venta` : ""}
            </p>
            <div className="max-h-72 overflow-auto rounded-lg border border-black/10">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-titos-green-100">
                  <tr className="text-titos-green-900">
                    <th className="px-2 py-1.5 text-xs font-medium">SKU</th>
                    <th className="px-2 py-1.5 text-xs font-medium">Producto</th>
                    <th className="px-2 py-1.5 text-right text-xs font-medium">Precio venta</th>
                    {puedeVerCosto ? <th className="px-2 py-1.5 text-right text-xs font-medium">Costo</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {filas.map((f, idx) => {
                    const producto = productoPorCodigo(f.codigo);
                    const precioFinal = f.precio ?? producto?.precioVenta;
                    const costoFinal = f.costo ?? producto?.precioCompra;
                    const costoMayor =
                      filaValida(f) && precioFinal !== undefined && costoFinal !== undefined && costoFinal > precioFinal;
                    return (
                      <tr key={idx} className={`border-b border-black/5 ${costoMayor ? "bg-amber-50" : ""}`}>
                        <td className="whitespace-nowrap px-2 py-1.5 font-mono text-xs">{f.codigo}</td>
                        <td className={`max-w-[18rem] truncate px-2 py-1.5 ${producto ? "" : "text-red-600"}`} title={producto?.nombre}>
                          {producto ? producto.nombre : "SKU no encontrado"}
                        </td>
                        <CeldaCambio nuevo={f.precio} actual={producto?.precioVenta} />
                        {puedeVerCosto ? <CeldaCambio nuevo={f.costo} actual={producto?.precioCompra} /> : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {resultado ? (
          <div className="mt-4 space-y-1 rounded-xl bg-titos-green-100 p-4 text-sm text-titos-green-900">
            <p className="font-semibold">
              Se actualizaron {resultado.actualizados} productos
              {resultado.preciosCambiados !== undefined
                ? ` (${resultado.preciosCambiados} precios de venta, ${resultado.costosCambiados ?? 0} costos)`
                : ""}
              .
            </p>
            {resultado.sinCambio.length > 0 ? (
              <p>{resultado.sinCambio.length} productos ya tenían esos valores: {resultado.sinCambio.join(", ")}</p>
            ) : null}
            {resultado.noEncontrados.length > 0 ? (
              <p className="text-red-700">SKU no encontrados: {resultado.noEncontrados.join(", ")}</p>
            ) : null}
            {resultado.invalidos.length > 0 ? (
              <p className="text-red-700">Con precio o costo inválido: {resultado.invalidos.join(", ")}</p>
            ) : null}
          </div>
        ) : null}
      </Card>

      {/* Actualización manual */}
      <Card>
        <div className="mb-1 flex items-center gap-2">
          <PencilLine className="h-5 w-5 text-titos-green-700" />
          <h2 className="font-semibold text-titos-green-900">Actualizar un producto</h2>
        </div>
        <p className="mb-4 text-sm text-black/50">
          Busca el producto por su código o nombre y captura el nuevo precio{puedeVerCosto ? " y/o el nuevo costo" : ""}.
        </p>

        <div className={`grid grid-cols-1 gap-3 sm:items-end ${puedeVerCosto ? "sm:grid-cols-[1fr_auto_auto_auto]" : "sm:grid-cols-[1fr_auto_auto]"}`}>
          <FormField label="Producto">
            <ProductoCombobox
              productos={productos}
              value={productoId}
              onChange={(id) => {
                setProductoId(id);
                setMensajeManual(null);
              }}
              placeholder="Buscar por código o nombre..."
            />
          </FormField>
          <FormField label={productoSeleccionado ? `Nuevo precio (actual: ${formatMoney(productoSeleccionado.precioVenta)})` : "Nuevo precio"}>
            <Input
              type="number"
              min="0.01"
              step="0.01"
              value={nuevoPrecio}
              onChange={(e) => setNuevoPrecio(e.target.value)}
              placeholder="0.00"
              className="sm:w-48"
              onKeyDown={(e) => {
                if (e.key === "Enter" && puedeGuardarManual) actualizarManual();
              }}
            />
          </FormField>
          {puedeVerCosto ? (
            <FormField label={productoSeleccionado ? `Nuevo costo (actual: ${formatMoney(productoSeleccionado.precioCompra ?? 0)})` : "Nuevo costo"}>
              <Input
                type="number"
                min="0.01"
                step="0.01"
                value={nuevoCosto}
                onChange={(e) => setNuevoCosto(e.target.value)}
                placeholder="0.00"
                className="sm:w-48"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && puedeGuardarManual) actualizarManual();
                }}
              />
            </FormField>
          ) : null}
          <Button
            onClick={actualizarManual}
            disabled={guardandoManual || !puedeGuardarManual}
            className="sm:mb-0.5"
          >
            {guardandoManual ? "Guardando..." : "Actualizar"}
          </Button>
        </div>

        {mensajeManual ? (
          <p className={`mt-3 text-sm font-medium ${mensajeManual.tipo === "ok" ? "text-titos-green-700" : "text-red-600"}`}>
            {mensajeManual.texto}
          </p>
        ) : null}
      </Card>

      {/* Exportar precios actualizados */}
      <Card>
        <div className="mb-1 flex items-center gap-2">
          <FileDown className="h-5 w-5 text-titos-green-700" />
          <h2 className="font-semibold text-titos-green-900">Exportar precios actualizados</h2>
        </div>
        <p className="mb-4 text-sm text-black/50">
          Elige el periodo de los cambios (por default la última hora) y descarga el PDF para enviarlo a las sucursales. El
          PDF solo incluye cambios de precio de venta; los cambios de costo se ven aquí.
        </p>

        <div className="flex flex-wrap items-end gap-3">
          <FormField label="Desde">
            <Input type="datetime-local" value={desde} onChange={(e) => setDesde(e.target.value)} />
          </FormField>
          <FormField label="Hasta">
            <Input type="datetime-local" value={hasta} onChange={(e) => setHasta(e.target.value)} />
          </FormField>
          <Button variant="ghost" onClick={() => consultarCambios(desde, hasta)} disabled={cargandoCambios || !desde || !hasta}>
            <span className="flex items-center gap-1.5">
              <RefreshCw className={`h-4 w-4 ${cargandoCambios ? "animate-spin" : ""}`} /> Consultar
            </span>
          </Button>
          <Button onClick={descargarPdf} disabled={cambios.length === 0 || !desde || !hasta}>
            <span className="flex items-center gap-1.5">
              <FileDown className="h-4 w-4" /> Descargar PDF ({cambios.length})
            </span>
          </Button>
        </div>

        <div className="mt-4">
          {cargandoCambios ? (
            <p className="py-6 text-center text-sm text-black/50">Consultando cambios...</p>
          ) : cambios.length === 0 ? (
            <EmptyState message="No hay precios actualizados en el periodo seleccionado." />
          ) : (
            <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-black/10 text-black/50">
                    <th className="px-2 py-1.5 text-xs font-medium">Código</th>
                    <th className="px-2 py-1.5 text-xs font-medium">Producto</th>
                    <th className="px-2 py-1.5 text-xs font-medium">Categoría</th>
                    <th className="px-2 py-1.5 text-right text-xs font-medium">Precio anterior</th>
                    <th className="px-2 py-1.5 text-right text-xs font-medium">Precio nuevo</th>
                    {puedeVerCosto ? <th className="px-2 py-1.5 text-right text-xs font-medium">Costo</th> : null}
                    <th className="px-2 py-1.5 text-xs font-medium">Origen</th>
                    <th className="px-2 py-1.5 text-xs font-medium">Fecha</th>
                  </tr>
                </thead>
                <tbody>
                  {paginaCambios.map((c) => (
                    <tr key={c._id} className="border-b border-black/5">
                      <td className="whitespace-nowrap px-2 py-1.5 font-mono text-xs">{c.sku}</td>
                      <td className="max-w-[16rem] truncate px-2 py-1.5 font-medium" title={c.nombre}>{c.nombre}</td>
                      <td className="whitespace-nowrap px-2 py-1.5 capitalize text-black/60">{c.categoria.replaceAll("_", " ")}</td>
                      {c.precioAnterior === c.precioNuevo ? (
                        <>
                          <td className="whitespace-nowrap px-2 py-1.5 text-right text-black/30">—</td>
                          <td className="whitespace-nowrap px-2 py-1.5 text-right text-black/50">{formatMoney(c.precioNuevo)}</td>
                        </>
                      ) : (
                        <>
                          <td className="whitespace-nowrap px-2 py-1.5 text-right text-black/50 line-through">{formatMoney(c.precioAnterior)}</td>
                          <td className="whitespace-nowrap px-2 py-1.5 text-right font-semibold text-titos-green-700">{formatMoney(c.precioNuevo)}</td>
                        </>
                      )}
                      {puedeVerCosto ? (
                        <td className="whitespace-nowrap px-2 py-1.5 text-right">
                          {c.costoNuevo !== null ? (
                            <>
                              <span className="mr-1.5 text-xs text-black/40 line-through">{formatMoney(c.costoAnterior ?? 0)}</span>
                              <span className="font-medium">{formatMoney(c.costoNuevo)}</span>
                            </>
                          ) : (
                            <span className="text-black/30">—</span>
                          )}
                        </td>
                      ) : null}
                      <td className="whitespace-nowrap px-2 py-1.5 text-black/50">{c.origen === "excel" ? "Excel" : "Manual"}</td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-black/50">
                        {new Intl.DateTimeFormat("es-MX", {
                          timeZone: ZONA_HORARIA_DEFAULT,
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        }).format(new Date(c.fecha))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination {...paginacionCambios} />
            </>
          )}
        </div>
      </Card>
    </div>
  );
}
