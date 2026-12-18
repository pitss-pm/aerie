// Face choices for the Events "Face" filter. The face library is optional
// here: when GET /api/aerie/faces fails or returns nobody, the filter is
// hidden instead of showing a broken control.
import { useEffect, useState } from "react";
import { api } from "../../api";

export type FaceOption = { id: string; name: string };

export function useFaceOptions(): { faces: FaceOption[]; loading: boolean } {
  const [faces, setFaces] = useState<FaceOption[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    api<{ people?: unknown } | null>("/api/aerie/faces")
      .then((data) => {
        if (!alive) return;
        const list = Array.isArray(data?.people) ? data.people : [];
        const out: FaceOption[] = [];
        const seen = new Set<string>();
        for (const raw of list) {
          const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
          const id = typeof r.id === "string" ? r.id.trim() : "";
          if (!id || seen.has(id)) continue;
          const rawName = typeof r.name === "string" ? r.name.trim() : "";
          const known = r.known === true && rawName !== "";
          seen.add(id);
          out.push({ id, name: known ? rawName : "Unknown" });
        }
        setFaces(out);
      })
      .catch(() => {
        if (alive) setFaces([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  return { faces, loading };
}
