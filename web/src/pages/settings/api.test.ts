import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, stubFetch } from "../../test/helpers";

async function freshModules() {
  return { api: await import("./api"), shell: await import("../../api") };
}

beforeEach(() => {
  vi.resetModules();
  window.history.replaceState(null, "", "/aerie/#/settings?tab=memory");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("settings API 401 handling", () => {
  it("redirects once to login and keeps the settings deep link in next", async () => {
    const { api, shell } = await freshModules();
    const go = vi.spyOn(shell.browserNav, "go").mockImplementation(() => {});
    stubFetch(() => jsonResponse({ message: "unauthorized" }, 401, "Unauthorized"));

    const results = await Promise.allSettled([
      api.request("/api/aerie/settings"),
      api.request("/api/aerie/retention"),
      api.request("/api/aerie/discovery"),
    ]);
    for (const result of results) {
      expect(result.status).toBe("rejected");
      if (result.status === "rejected") {
        expect(result.reason).toBeInstanceOf(api.ApiError);
        expect((result.reason as InstanceType<typeof api.ApiError>).status).toBe(401);
        expect((result.reason as Error).message).toBe("Signed out");
      }
    }
    expect(go).toHaveBeenCalledTimes(1);
    expect(go.mock.calls[0][0]).toBe(`/login?next=${encodeURIComponent("/aerie/#/settings?tab=memory")}`);
  });

  it("still reports other statuses with their server message", async () => {
    const { api } = await freshModules();
    const go = vi.spyOn((await freshModules()).shell.browserNav, "go").mockImplementation(() => {});
    stubFetch(() => jsonResponse({ message: "still listing" }, 503, "Service Unavailable"));
    await expect(api.request("/api/aerie/retention")).rejects.toThrow("still listing");
    expect(go).not.toHaveBeenCalled();
  });
});
