// Tracks whether any editable Settings form has unsaved changes so the page
// can ask before a tab switch discards them. Outside the page (unit tests of
// one card) it does nothing.

import { createContext, useContext, useEffect } from "react";

export type UnsavedChangesRegistry = { setDirty: (key: string, dirty: boolean) => void };

export const UnsavedChangesContext = createContext<UnsavedChangesRegistry | null>(null);

export function useUnsavedChanges(key: string, dirty: boolean) {
  const registry = useContext(UnsavedChangesContext);
  useEffect(() => {
    if (!registry) return;
    registry.setDirty(key, dirty);
    return () => registry.setDirty(key, false);
  }, [registry, key, dirty]);
}
