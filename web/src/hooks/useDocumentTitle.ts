import { useEffect } from "react";

// useDocumentTitle sets the browser tab title while the page is mounted and
// restores the title that was there before on unmount. StrictMode's extra
// setup/cleanup cycle ends with the page title in place because the effect
// runs again after its cleanup.
export function useDocumentTitle(title: string) {
  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);
}
