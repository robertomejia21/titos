import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import Tutorial from "@/models/Tutorial";
import { requireSession, unauthorized, badRequest, puede, sinPermiso } from "@/lib/apiAuth";
import { PERMISO_TUTORIALES, leerTutorial } from "@/lib/tutoriales";

/**
 * Tutoriales activos, para cualquier usuario con sesión (la página de
 * Tutoriales es para todos los puestos). Con ?todos=1, quien los administra ve
 * también los ocultos.
 */
export async function GET(req: NextRequest) {
  const session = await requireSession(req);
  if (!session) return unauthorized();

  await connectDB();
  const todos = new URL(req.url).searchParams.get("todos") === "1" && puede(session, PERMISO_TUTORIALES);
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
