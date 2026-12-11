import { Schema, model, models, type InferSchemaType } from "mongoose";

// Videotutoriales del sistema. Se administran en /matriz/tutoriales y se ven en
// la página de Tutoriales del menú (public/presentacion/index.html).
const TutorialSchema = new Schema(
  {
    modulo: { type: String, trim: true, default: "General" },
    titulo: { type: String, trim: true, required: true },
    descripcion: { type: String, trim: true, default: "" },
    /** Liga del video: YouTube, Vimeo, Google Drive, Loom o un .mp4. */
    video: { type: String, trim: true, required: true },
    duracion: { type: String, trim: true, default: "" },
    /** Para quién es (ej. "Cajeros"). */
    para: { type: String, trim: true, default: "" },
    pasos: { type: [String], default: [] },
    /** Orden dentro de la página (menor primero). */
    orden: { type: Number, default: 0 },
    activo: { type: Boolean, default: true },
  },
  { timestamps: true }
);

TutorialSchema.index({ activo: 1, orden: 1 });

export type Tutorial = InferSchemaType<typeof TutorialSchema> & { _id: string };

export default models.Tutorial || model("Tutorial", TutorialSchema);
