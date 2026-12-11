"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Input, formatMoney } from "@/components/ui";
import { normalizar } from "@/lib/buscarProducto";

export type OpcionProveedor = {
  proveedorId: string;
  nombre: string;
  /** Costo pactado con ese proveedor para el producto, si está ligado. */
  costoUnitario?: number;
  esPrincipal?: boolean;
};

const MAX_RESULTADOS = 40;

/**
 * Selector de proveedor que se busca escribiendo. Primero aparecen los
 * proveedores ligados al producto (con su costo y el recomendado marcado) y
 * después el resto del catálogo. Solo pinta unas cuantas opciones a la vez:
 * la tabla de "por ordenar" puede traer cientos de renglones.
 */
export function ProveedorCombobox({
  ligados,
  proveedores,
  value,
  onChange,
}: {
  ligados: OpcionProveedor[];
  proveedores: { _id: string; nombre: string }[];
  value: string;
  onChange: (proveedorId: string) => void;
}) {
  const opciones = useMemo<OpcionProveedor[]>(() => {
    const ids = new Set(ligados.map((l) => l.proveedorId));
    return [...ligados, ...proveedores.filter((p) => !ids.has(p._id)).map((p) => ({ proveedorId: p._id, nombre: p.nombre }))];
  }, [ligados, proveedores]);

  const seleccionado = opciones.find((o) => o.proveedorId === value) ?? null;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activo, setActivo] = useState(-1);
  const listaRef = useRef<HTMLDivElement | null>(null);
  const cajaRef = useRef<HTMLDivElement | null>(null);
  const blurTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  // La lista va en posición fija respecto a la pantalla: dentro de un modal o
  // de una tabla con scroll propio, una lista "absolute" queda recortada.
  const [posicion, setPosicion] = useState<{ top: number; left: number; width: number; arriba: boolean } | null>(null);

  useEffect(() => () => {
    if (blurTimeout.current) clearTimeout(blurTimeout.current);
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    function medir() {
      const r = cajaRef.current?.getBoundingClientRect();
      if (!r) return;
      // Si no cabe abajo (últimos renglones, parte baja del modal), se abre hacia arriba.
      const arriba = window.innerHeight - r.bottom < 300 && r.top > window.innerHeight - r.bottom;
      setPosicion({ top: arriba ? r.top - 4 : r.bottom + 4, left: r.left, width: r.width, arriba });
    }
    medir();
    window.addEventListener("scroll", medir, true);
    window.addEventListener("resize", medir);
    return () => {
      window.removeEventListener("scroll", medir, true);
      window.removeEventListener("resize", medir);
    };
  }, [open]);

  const resultados = useMemo(() => {
    const q = normalizar(query);
    const coincidencias = q ? opciones.filter((o) => normalizar(o.nombre).includes(q)) : opciones;
    return coincidencias.slice(0, MAX_RESULTADOS);
  }, [opciones, query]);

  function seleccionar(o: OpcionProveedor) {
    if (o.proveedorId !== value) onChange(o.proveedorId);
    setQuery("");
    setOpen(false);
    setActivo(-1);
  }

  function mover(delta: number) {
    if (resultados.length === 0) return;
    setOpen(true);
    setActivo((prev) => {
      const sig = prev < 0 ? (delta > 0 ? 0 : resultados.length - 1) : (prev + delta + resultados.length) % resultados.length;
      listaRef.current?.children[sig]?.scrollIntoView({ block: "nearest" });
      return sig;
    });
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      mover(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Escape" && open) {
      e.stopPropagation();
      setQuery("");
      setOpen(false);
      setActivo(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const elegido = open ? resultados[activo >= 0 ? activo : 0] : undefined;
      if (elegido) seleccionar(elegido);
    }
  }

  const etiqueta = seleccionado
    ? `${seleccionado.nombre}${seleccionado.costoUnitario != null ? ` — ${formatMoney(seleccionado.costoUnitario)}` : ""}`
    : "";

  return (
    <div ref={cajaRef} className="relative min-w-56">
      <Input
        value={open ? query : etiqueta}
        placeholder={open ? etiqueta || "Escribe el proveedor…" : "Sin proveedor asignado"}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActivo(-1);
        }}
        onFocus={(e) => {
          if (blurTimeout.current) clearTimeout(blurTimeout.current);
          setQuery("");
          setOpen(true);
          e.currentTarget.select();
        }}
        onBlur={() => {
          blurTimeout.current = setTimeout(() => {
            setOpen(false);
            setQuery("");
          }, 150);
        }}
        onKeyDown={handleKeyDown}
        autoComplete="off"
        title={etiqueta || undefined}
      />
      {open && posicion ? (
        <div
          ref={listaRef}
          style={{
            position: "fixed",
            left: posicion.left,
            width: Math.max(posicion.width, 288),
            ...(posicion.arriba ? { bottom: window.innerHeight - posicion.top } : { top: posicion.top }),
          }}
          className="z-[60] max-h-72 overflow-y-auto rounded-lg border border-black/10 bg-white shadow-lg"
        >
          {resultados.length === 0 ? (
            <p className="p-3 text-sm text-black/40">Ningún proveedor coincide</p>
          ) : (
            resultados.map((o, i) => (
              <button
                type="button"
                key={o.proveedorId}
                onMouseDown={(e) => {
                  e.preventDefault();
                  seleccionar(o);
                }}
                onMouseEnter={() => setActivo(i)}
                className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-titos-green-100 ${
                  i === activo ? "bg-titos-green-100" : ""
                } ${o.proveedorId === value ? "font-semibold text-titos-green-800" : ""}`}
              >
                <span className="truncate">
                  {o.esPrincipal ? "★ " : ""}
                  {o.nombre}
                </span>
                {o.costoUnitario != null ? <span className="shrink-0 text-xs text-black/50">{formatMoney(o.costoUnitario)}</span> : null}
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
