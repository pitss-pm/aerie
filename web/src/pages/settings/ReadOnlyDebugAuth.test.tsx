import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { browserNav } from "../../api";
import { DebugView } from "./ReadOnlyViews";
import { makeConfig } from "./testData";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";

beforeEach(() => {
  stubAntdEnvironment();
  window.history.replaceState(null, "", "/aerie/#/settings?page=debug&camera=cam0");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("DebugView 401", () => {
  it("redirects through the shared single-flight login seam preserving next", async () => {
    const go = vi.spyOn(browserNav, "go").mockImplementation(() => {});
    stubFetch((url) => {
      if (url === "/api/version") return jsonResponse({ message: "unauthorized" }, 401, "Unauthorized");
      if (url === "/api/labels") return jsonResponse(["person"]);
      if (url === "/api/health") return jsonResponse({ status: "ok", node: "lab" });
      throw new Error(`unexpected request ${url}`);
    });
    render(<DebugView config={makeConfig()} configLoading={false} reloadConfig={() => {}} camera="cam0" />);

    await waitFor(() => expect(go).toHaveBeenCalledTimes(1));
    expect(go.mock.calls[0][0]).toBe(
      `/login?next=${encodeURIComponent("/aerie/#/settings?page=debug&camera=cam0")}`,
    );
  });
});
