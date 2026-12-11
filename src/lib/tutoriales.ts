// Validación de los datos de un tutorial que llegan del formulario.

export const PERMISO_TUTORIALES = "catalogos.administrar";

export type DatosTutorial = {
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

const texto = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

/** Devuelve los datos limpios o un mensaje de error para el usuario. */
export function leerTutorial(body: unknown): DatosTutorial | string {
  const b = (body ?? {}) as Record<string, unknown>;
  const titulo = texto(b.titulo, 160);
  const video = texto(b.video, 600);
  if (!titulo) return "El título es requerido";
  if (!video) return "La liga del video es requerida";
  try {
    const url = new URL(video);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error();
  } catch {
    return "La liga del video no es válida: debe empezar con https://";
  }
  const pasos = (Array.isArray(b.pasos) ? b.pasos : String(b.pasos ?? "").split("\n"))
    .map((p) => texto(p, 240))
    .filter(Boolean)
    .slice(0, 30);
  return {
    modulo: texto(b.modulo, 80) || "General",
    titulo,
    descripcion: texto(b.descripcion, 4000),
    video,
    duracion: texto(b.duracion, 20),
    para: texto(b.para, 80),
    pasos,
    orden: Number.isFinite(Number(b.orden)) ? Number(b.orden) : 0,
    activo: b.activo === undefined ? true : Boolean(b.activo),
  };
}
