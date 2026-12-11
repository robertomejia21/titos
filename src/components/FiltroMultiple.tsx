"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { normalizar } from "@/lib/buscarProducto";

export type OpcionFiltro = { valor: string; cuenta: number };

/**
 * Botón que abre una lista con casillas para elegir varios valores (líneas,
 * categorías…), con buscador para listas largas. Sin nada marcado no filtra.
 */
export function FiltroMultiple({
  etiqueta,
  opciones,
  seleccion,
  onChange,
  disabled = false,
  textoDeshabilitado,
}: {
  etiqueta: string;
  opciones: OpcionFiltro[];
  seleccion: Set<string>;
  onChange: (seleccion: Set<string>) => void;
  disabled?: boolean;
  textoDeshabilitado?: string;
}) {
  const [open, setOpen] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  const cajaRef = useRef<HTMLDivElement | null>(null);

  // Se cierra al hacer clic fuera.
  useEffect(() => {
    if (!open) return;
    function fuera(e: MouseEvent) {
      if (!cajaRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", fuera);
    return () => document.removeEventListener("mousedown", fuera);
  }, [open]);

  const visibles = useMemo(() => {
    const q = normalizar(busqueda);
    return q ? opciones.filter((o) => normalizar(o.valor).includes(q)) : opciones;
  }, [opciones, busqueda]);

  function alternar(valor: string) {
    const next = new Set(seleccion);
    if (next.has(valor)) next.delete(valor);
    else next.add(valor);
    onChange(next);
  }

  function marcarVisibles() {
    onChange(new Set([...seleccion, ...visibles.map((o) => o.valor)]));
  }

  const resumen =
    seleccion.size === 0 ? "Todas" : seleccion.size === 1 ? [...seleccion][0] : `${seleccion.size} seleccionadas`;

  return (
    <div ref={cajaRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        title={disabled ? textoDeshabilitado : undefined}
        onClick={() => setOpen((o) => !o)}
        className={`flex h-[38px] max-w-64 items-center gap-2 rounded-lg border px-3 text-sm disabled:cursor-not-allowed disabled:opacity-50 ${
          seleccion.size ? "border-titos-green-500 bg-titos-green-100 text-titos-green-900" : "border-black/10 bg-white"
        }`}
      >
        <span className="shrink-0 text-black/50">{etiqueta}:</span>
        <span className="truncate font-medium">{disabled && textoDeshabilitado ? "Cargando…" : resumen}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-black/40" />
      </button>
      {open ? (
        <div className="absolute left-0 z-30 mt-1 w-80 rounded-lg border border-black/10 bg-white shadow-lg">
          <div className="border-b border-black/5 p-2">
            <input
              autoFocus
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder={`Buscar ${etiqueta.toLowerCase()}…`}
              className="w-full rounded-md border border-black/10 px-2.5 py-1.5 text-sm outline-none focus:border-titos-green-500"
            />
            <div className="mt-2 flex justify-between text-xs">
              <button type="button" onClick={marcarVisibles} className="font-semibold text-titos-green-700 hover:underline">
                Marcar {busqueda ? "las mostradas" : "todas"}
              </button>
              <button
                type="button"
                onClick={() => onChange(new Set())}
                disabled={seleccion.size === 0}
                className="font-semibold text-black/50 hover:underline disabled:opacity-40"
              >
                Quitar filtro
              </button>
            </div>
          </div>
          <div className="max-h-72 overflow-y-auto py-1">
            {visibles.length === 0 ? (
              <p className="px-3 py-2 text-sm text-black/40">Sin coincidencias</p>
            ) : (
              visibles.map((o) => (
                <label key={o.valor} className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-titos-green-100">
                  <input type="checkbox" checked={seleccion.has(o.valor)} onChange={() => alternar(o.valor)} />
                  <span className="min-w-0 flex-1 truncate" title={o.valor}>
                    {o.valor}
                  </span>
                  <span className="shrink-0 text-xs text-black/40">{o.cuenta}</span>
                </label>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
