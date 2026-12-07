"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Input } from "@/components/ui";
import { buscarProducto } from "@/lib/buscarProducto";

type ProductoOpcion = {
  _id: string;
  sku: string;
  nombre: string;
  alias?: string[];
};

export function ProductoCombobox({
  productos,
  value,
  onChange,
  placeholder = "Buscar producto por nombre, SKU o alias...",
  limpiarAlSeleccionar = false,
}: {
  productos: ProductoOpcion[];
  value: string;
  onChange: (productoId: string) => void;
  placeholder?: string;
  /** Deja la casilla vacía tras elegir, para capturar varios productos seguidos. */
  limpiarAlSeleccionar?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [noEncontrado, setNoEncontrado] = useState(false);
  // Opción resaltada con las flechas del teclado (-1 = ninguna).
  const [activo, setActivo] = useState(-1);
  const listaRef = useRef<HTMLDivElement | null>(null);
  const blurTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  const seleccionado = useMemo(() => productos.find((p) => p._id === value) ?? null, [productos, value]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sincroniza el texto visible cuando el valor cambia desde fuera del combobox
    setQuery(seleccionado ? `${seleccionado.nombre} (${seleccionado.sku})` : "");
  }, [seleccionado]);

  useEffect(() => {
    return () => {
      if (blurTimeout.current) clearTimeout(blurTimeout.current);
    };
  }, []);

  const resultados = useMemo(() => {
    const q = query.trim().toLowerCase();
    const coincidencias = q
      ? productos.filter(
          (p) =>
            p.nombre.toLowerCase().includes(q) ||
            p.sku.toLowerCase().includes(q) ||
            p.alias?.some((a) => a.toLowerCase().includes(q))
        )
      : productos;
    return coincidencias.slice(0, 8);
  }, [productos, query]);

  function handleChange(text: string) {
    setQuery(text);
    setOpen(true);
    setNoEncontrado(false);
    setActivo(-1);
    if (value) onChange("");
  }

  function seleccionar(p: ProductoOpcion) {
    onChange(p._id);
    setQuery(limpiarAlSeleccionar ? "" : `${p.nombre} (${p.sku})`);
    setOpen(false);
    setNoEncontrado(false);
    setActivo(-1);
  }

  function mover(delta: number) {
    if (resultados.length === 0) return;
    setOpen(true);
    setNoEncontrado(false);
    setActivo((prev) => {
      const siguiente = prev < 0 ? (delta > 0 ? 0 : resultados.length - 1) : (prev + delta + resultados.length) % resultados.length;
      listaRef.current?.children[siguiente]?.scrollIntoView({ block: "nearest" });
      return siguiente;
    });
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      mover(e.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (e.key === "Escape" && open) {
      e.stopPropagation();
      setOpen(false);
      setActivo(-1);
      return;
    }
    if (e.key !== "Enter") return;
    e.preventDefault();
    // Si se eligió una opción con las flechas, Enter la toma.
    const resaltado = open && activo >= 0 ? resultados[activo] : undefined;
    if (resaltado) {
      seleccionar(resaltado);
      return;
    }
    // Igual que en la caja: Enter toma el SKU (o alias) exacto, p. ej. "1" → el producto con SKU 1.
    const { exacto } = buscarProducto(productos, query);
    if (exacto) {
      seleccionar(exacto);
    } else {
      setNoEncontrado(true);
      setOpen(true);
    }
  }

  function handleFocus() {
    if (blurTimeout.current) clearTimeout(blurTimeout.current);
    setOpen(true);
  }

  function handleBlur() {
    blurTimeout.current = setTimeout(() => setOpen(false), 150);
  }

  return (
    <div className="relative">
      <Input
        value={query}
        onChange={(e) => handleChange(e.target.value)}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        autoComplete="off"
      />
      {open ? (
        noEncontrado && /^\d+$/.test(query.trim()) ? (
          <div className="absolute z-10 mt-1 w-full rounded-lg border border-black/10 bg-white p-3 text-sm text-black/40 shadow-lg">
            No se encontró ningún producto con el SKU {query.trim()}
          </div>
        ) : resultados.length > 0 ? (
          <div ref={listaRef} className="absolute z-10 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-black/10 bg-white shadow-lg">
            {resultados.map((p, i) => (
              <button
                type="button"
                key={p._id}
                onMouseDown={(e) => {
                  e.preventDefault();
                  seleccionar(p);
                }}
                onMouseEnter={() => setActivo(i)}
                className={`block w-full px-3 py-2 text-left text-sm hover:bg-titos-green-100 ${i === activo ? "bg-titos-green-100" : ""}`}
              >
                {p.nombre} <span className="text-black/40">({p.sku})</span>
              </button>
            ))}
          </div>
        ) : query.trim() ? (
          <div className="absolute z-10 mt-1 w-full rounded-lg border border-black/10 bg-white p-3 text-sm text-black/40 shadow-lg">
            Sin coincidencias
          </div>
        ) : null
      ) : null}
    </div>
  );
}
