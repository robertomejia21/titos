"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, CirclePlay, Copy, ExternalLink, Plus } from "lucide-react";
import { Button, Card, EmptyState, FormField, FormGrid, Input } from "@/components/ui";
import { Modal } from "@/components/Modal";
import { SkeletonTabla } from "@/components/Skeleton";

type Tutorial = {
  _id: string;
  modulo: string;
  titulo: string;
  descripcion: string;
  video: string;
  duracion: string;
  para: string;
  pasos: string[];
  orden: number;
  activo: boolean;
};

type Borrador = Omit<Tutorial, "_id" | "pasos" | "orden"> & { pasos: string };

const VACIO: Borrador = { modulo: "", titulo: "", descripcion: "", video: "", duracion: "", para: "", pasos: "", activo: true };

const CLASE_TEXTAREA =
  "w-full rounded-lg border border-black/10 bg-white px-3 py-2 text-sm outline-none focus:border-titos-green-500 focus:ring-2 focus:ring-titos-green-100";

/** ¿La página de Tutoriales puede reproducir esta liga dentro de la página? */
function servicioVideo(url: string): string | null {
  try {
    const host = new URL(url).hostname.replace(/^www\.|^m\./, "");
    if (host === "youtu.be" || host.endsWith("youtube.com")) return "YouTube";
    if (host.endsWith("vimeo.com")) return "Vimeo";
    if (host === "drive.google.com") return "Google Drive";
    if (host.endsWith("loom.com")) return "Loom";
    if (/\.(mp4|webm|mov)$/i.test(new URL(url).pathname)) return "Video";
  } catch {}
  return null;
}

function TutorialModal({
  tutorial,
  modulos,
  onClose,
  onGuardado,
}: {
  tutorial: Tutorial | null;
  modulos: string[];
  onClose: () => void;
  onGuardado: () => void;
}) {
  const [datos, setDatos] = useState<Borrador>(() =>
    tutorial ? { ...tutorial, pasos: tutorial.pasos.join("\n") } : VACIO
  );
  const [saving, setSaving] = useState(false);
  const [eliminando, setEliminando] = useState(false);
  const [confirmandoEliminar, setConfirmandoEliminar] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cambiar = <K extends keyof Borrador>(campo: K, valor: Borrador[K]) => setDatos((d) => ({ ...d, [campo]: valor }));
  const servicio = datos.video.trim() ? servicioVideo(datos.video.trim()) : null;

  async function guardar() {
    setError(null);
    setSaving(true);
    const res = await fetch(tutorial ? `/api/tutoriales/${tutorial._id}` : "/api/tutoriales", {
      method: tutorial ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...datos, pasos: datos.pasos.split("\n") }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const data = await res?.json().catch(() => ({}));
      setError(data?.error || "No se pudo guardar el tutorial");
      return;
    }
    onGuardado();
  }

  async function eliminar() {
    if (!tutorial) return;
    setEliminando(true);
    const res = await fetch(`/api/tutoriales/${tutorial._id}`, { method: "DELETE" }).catch(() => null);
    setEliminando(false);
    if (!res?.ok) {
      setError("No se pudo eliminar el tutorial");
      return;
    }
    onGuardado();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={tutorial ? "Editar tutorial" : "Nuevo tutorial"}
      icon={CirclePlay}
      size="lg"
      footer={
        <>
          {tutorial ? (
            confirmandoEliminar ? (
              <Button variant="danger" onClick={eliminar} disabled={eliminando} className="mr-auto">
                {eliminando ? "Eliminando..." : "Sí, eliminar"}
              </Button>
            ) : (
              <Button variant="ghost" onClick={() => setConfirmandoEliminar(true)} className="mr-auto text-red-600">
                Eliminar
              </Button>
            )
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={guardar} disabled={saving || !datos.titulo.trim() || !datos.video.trim()}>
            {saving ? "Guardando..." : "Guardar"}
          </Button>
        </>
      }
    >
      <div className="space-y-3.5">
        <FormField label="Título">
          <Input value={datos.titulo} onChange={(e) => cambiar("titulo", e.target.value)} placeholder="Cómo hacer una venta" />
        </FormField>
        <FormField label="Liga del video">
          <Input
            value={datos.video}
            onChange={(e) => cambiar("video", e.target.value)}
            placeholder="https://youtu.be/…"
            inputMode="url"
          />
          <p className="mt-1 text-xs text-black/50">
            {datos.video.trim()
              ? servicio
                ? `Se reproduce dentro de la página (${servicio}).`
                : "Esta liga se abrirá en otra pestaña. Para verlo dentro de la página usa YouTube, Vimeo, Google Drive o Loom."
              : "YouTube (de preferencia “No listado”), Vimeo, Google Drive (compartido con cualquiera que tenga el enlace) o Loom."}
          </p>
        </FormField>
        <FormGrid>
          <FormField label="Módulo">
            <Input
              value={datos.modulo}
              onChange={(e) => cambiar("modulo", e.target.value)}
              placeholder="Punto de venta"
              list="tutoriales-modulos"
            />
            <datalist id="tutoriales-modulos">
              {modulos.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </FormField>
          <FormField label="Para quién (opcional)">
            <Input value={datos.para} onChange={(e) => cambiar("para", e.target.value)} placeholder="Cajeros" />
          </FormField>
          <FormField label="Duración (opcional)">
            <Input value={datos.duracion} onChange={(e) => cambiar("duracion", e.target.value)} placeholder="4:10" />
          </FormField>
          <FormField label="Visible">
            <label className="flex h-[38px] items-center gap-2 text-sm">
              <input type="checkbox" checked={datos.activo} onChange={(e) => cambiar("activo", e.target.checked)} />
              Mostrar en la página de Tutoriales
            </label>
          </FormField>
        </FormGrid>
        <FormField label="Descripción">
          <textarea
            rows={3}
            className={CLASE_TEXTAREA}
            value={datos.descripcion}
            onChange={(e) => cambiar("descripcion", e.target.value)}
            placeholder="Qué se aprende en el video"
          />
        </FormField>
        <FormField label="Pasos (opcional, uno por renglón)">
          <textarea
            rows={4}
            className={CLASE_TEXTAREA}
            value={datos.pasos}
            onChange={(e) => cambiar("pasos", e.target.value)}
            placeholder={"Escanea o escribe el SKU\nRevisa el total\nCobra en efectivo o tarjeta"}
          />
        </FormField>
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
      </div>
    </Modal>
  );
}

export function TutorialesManager() {
  const [tutoriales, setTutoriales] = useState<Tutorial[]>([]);
  const [loading, setLoading] = useState(true);
  const [editando, setEditando] = useState<Tutorial | null | "nuevo">(null);
  const [moviendo, setMoviendo] = useState(false);
  const [ligaCopiada, setLigaCopiada] = useState(false);

  // Liga pública (no pide login) para compartir con quien aún no tiene usuario.
  async function copiarLiga() {
    const liga = `${window.location.origin}/tutoriales`;
    try {
      await navigator.clipboard.writeText(liga);
      setLigaCopiada(true);
      setTimeout(() => setLigaCopiada(false), 2000);
    } catch {
      // Sin permiso de portapapeles: se muestra para copiarla a mano.
      window.prompt("Copia la liga de los tutoriales:", liga);
    }
  }

  async function cargar() {
    const res = await fetch("/api/tutoriales?todos=1").catch(() => null);
    if (res?.ok) setTutoriales(await res.json());
    setLoading(false);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial de datos al montar
    cargar();
  }, []);

  const modulos = useMemo(() => [...new Set(tutoriales.map((t) => t.modulo).filter(Boolean))].sort(), [tutoriales]);

  // Sube o baja un tutorial intercambiando su orden con el vecino.
  async function mover(i: number, delta: -1 | 1) {
    const a = tutoriales[i];
    const b = tutoriales[i + delta];
    if (!a || !b || moviendo) return;
    setMoviendo(true);
    const ordenA = a.orden === b.orden ? b.orden + delta : b.orden;
    await Promise.all([
      fetch(`/api/tutoriales/${a._id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orden: ordenA }) }),
      fetch(`/api/tutoriales/${b._id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orden: a.orden }) }),
    ]).catch(() => null);
    await cargar();
    setMoviendo(false);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-black/60">
          Lo que agregues aquí aparece en el botón <strong>Tutoriales</strong> del menú, para todos los puestos.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" onClick={copiarLiga} title="Liga pública: se abre sin iniciar sesión">
            {ligaCopiada ? <Check className="mr-1.5 inline h-4 w-4 text-green-600" /> : <Copy className="mr-1.5 inline h-4 w-4" />}
            {ligaCopiada ? "¡Liga copiada!" : "Copiar liga"}
          </Button>
          <Button variant="ghost" onClick={() => window.open("/presentacion/index.html", "tutoriales-titos", "noopener,noreferrer")}>
            <ExternalLink className="mr-1.5 inline h-4 w-4" />
            Ver la página
          </Button>
          <Button onClick={() => setEditando("nuevo")}>
            <Plus className="mr-1.5 inline h-4 w-4" />
            Nuevo tutorial
          </Button>
        </div>
      </div>

      {loading ? (
        <SkeletonTabla />
      ) : tutoriales.length === 0 ? (
        <EmptyState message="Todavía no hay tutoriales. Agrega el primero con “Nuevo tutorial”." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-black/10 text-black/50">
                  <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Orden</th>
                  <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Título</th>
                  <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Módulo</th>
                  <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Para</th>
                  <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Video</th>
                  <th className="whitespace-nowrap px-2 py-1.5 text-xs font-medium">Estado</th>
                  <th className="px-2 py-1.5" />
                </tr>
              </thead>
              <tbody>
                {tutoriales.map((t, i) => (
                  <tr key={t._id} className={`border-b border-black/5 ${t.activo ? "" : "opacity-50"}`}>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      <button
                        type="button"
                        aria-label="Subir"
                        disabled={i === 0 || moviendo}
                        onClick={() => mover(i, -1)}
                        className="rounded p-1 text-black/50 hover:bg-black/5 disabled:opacity-30"
                      >
                        <ArrowUp className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="Bajar"
                        disabled={i === tutoriales.length - 1 || moviendo}
                        onClick={() => mover(i, 1)}
                        className="rounded p-1 text-black/50 hover:bg-black/5 disabled:opacity-30"
                      >
                        <ArrowDown className="h-4 w-4" />
                      </button>
                    </td>
                    <td className="max-w-[20rem] truncate px-2 py-1.5 font-medium" title={t.titulo}>
                      {t.titulo}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-black/60">{t.modulo}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-black/60">{t.para || "—"}</td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      <a href={t.video} target="_blank" rel="noopener noreferrer" className="text-titos-green-700 hover:underline">
                        {servicioVideo(t.video) ?? "Liga"} ↗
                      </a>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-xs">{t.activo ? "Visible" : "Oculto"}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right">
                      <Button variant="ghost" size="sm" onClick={() => setEditando(t)}>
                        Editar
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {editando ? (
        <TutorialModal
          tutorial={editando === "nuevo" ? null : editando}
          modulos={modulos}
          onClose={() => setEditando(null)}
          onGuardado={() => {
            setEditando(null);
            cargar();
          }}
        />
      ) : null}
    </div>
  );
}
