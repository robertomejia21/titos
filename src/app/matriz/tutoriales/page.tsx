import { CirclePlay } from "lucide-react";
import { PageHeader } from "@/components/ui";
import { TutorialesManager } from "@/components/matriz/TutorialesManager";

export default function TutorialesPage() {
  return (
    <div>
      <PageHeader
        title="Tutoriales"
        description="Videotutoriales para que cada puesto aprenda a usar el sistema"
        icon={CirclePlay}
      />
      <TutorialesManager />
    </div>
  );
}
