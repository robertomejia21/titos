import { NextRequest, NextResponse } from "next/server";
import { isValidObjectId } from "mongoose";
import { connectDB } from "@/lib/db";
import Tutorial from "@/models/Tutorial";
import { requireSession, unauthorized, badRequest, notFound, puede, sinPermiso } from "@/lib/apiAuth";
import { PERMISO_TUTORIALES, leerTutorial } from "@/lib/tutoriales";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession(req);
  if (!session) return unauthorized();
  if (!puede(session, PERMISO_TUTORIALES)) return sinPermiso(PERMISO_TUTORIALES);

  const { id } = await params;
  if (!isValidObjectId(id)) return notFound("Tutorial no encontrado");

  const body = await req.json().catch(() => null);
  await connectDB();
  const actual = await Tutorial.findById(id).lean<Record<string, unknown> | null>();
  if (!actual) return notFound("Tutorial no encontrado");

  // Se valida el tutorial completo (lo guardado + lo que cambia), así un
  // cambio parcial como "ocultar" no se rechaza por campos que no venían.
  const datos = leerTutorial({ ...actual, ...(body ?? {}) });
  if (typeof datos === "string") return badRequest(datos);

  const tutorial = await Tutorial.findByIdAndUpdate(id, { $set: datos }, { returnDocument: "after" }).lean();
  return NextResponse.json(tutorial);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession(req);
  if (!session) return unauthorized();
  if (!puede(session, PERMISO_TUTORIALES)) return sinPermiso(PERMISO_TUTORIALES);

  const { id } = await params;
  if (!isValidObjectId(id)) return notFound("Tutorial no encontrado");

  await connectDB();
  const borrado = await Tutorial.findByIdAndDelete(id);
  if (!borrado) return notFound("Tutorial no encontrado");
  return NextResponse.json({ ok: true });
}
