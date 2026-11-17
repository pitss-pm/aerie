import { StrictMode } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useDocumentTitle } from "./useDocumentTitle";

function Page({ title }: { title: string }) {
  useDocumentTitle(title);
  return null;
}

beforeEach(() => {
  document.title = "Aerie";
});

afterEach(() => {
  cleanup();
  document.title = "Aerie";
});

describe("useDocumentTitle", () => {
  it("sets the title while mounted and restores the previous one on unmount", () => {
    const view = render(<Page title="Events - Aerie" />);
    expect(document.title).toBe("Events - Aerie");
    view.unmount();
    expect(document.title).toBe("Aerie");
  });

  it("keeps the page title after a StrictMode remount and follows title changes", () => {
    const view = render(
      <StrictMode>
        <Page title="Review - Aerie" />
      </StrictMode>,
    );
    expect(document.title).toBe("Review - Aerie");
    view.rerender(
      <StrictMode>
        <Page title="Playback - Aerie" />
      </StrictMode>,
    );
    expect(document.title).toBe("Playback - Aerie");
    view.unmount();
    expect(document.title).toBe("Aerie");
  });
});
