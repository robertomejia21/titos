import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import Tutorial from "@/models/Tutorial";
import { requireSession, unauthorized, badRequest, puede, sinPermiso } from "@/lib/apiAuth";
import { PERMISO_TUTORIALES, leerTutorial } from "@/lib/tutoriales";

/**
 * Tutoriales activos. Es pública (sin sesión) para que alguien pueda aprender
 * el sistema antes de que le den usuario; el proxy la deja pasar solo en GET.
 * Con ?todos=1, quien los administra (con sesión) ve también los ocultos.
 */
export async function GET(req: NextRequest) {
  const session = await requireSession(req);

  await connectDB();
  const todos = !!session && new URL(req.url).searchParams.get("todos") === "1" && puede(session, PERMISO_TUTORIALES);
  const tutoriales = await Tutorial.find(todos ? {} : { activo: true })
    .sort({ orden: 1, createdAt: 1 })
    .lean();
  return NextResponse.json(tutoriales);
}

export async function POST(req: NextRequest) {
  const session = await requireSession(req);
  if (!session) return unauthorized();
  if (!puede(session, PERMISO_TUTORIALES)) return sinPermiso(PERMISO_TUTORIALES);

  const datos = leerTutorial(await req.json().catch(() => null));
  if (typeof datos === "string") return badRequest(datos);

  await connectDB();
  // Sin orden explícito, va al final.
  if (!datos.orden) {
    const ultimo = await Tutorial.findOne().sort({ orden: -1 }).select("orden").lean<{ orden?: number } | null>();
    datos.orden = (ultimo?.orden ?? 0) + 1;
  }
  const tutorial = await Tutorial.create(datos);
  return NextResponse.json(tutorial, { status: 201 });
}
