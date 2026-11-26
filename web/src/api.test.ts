import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, stubFetch } from "./test/helpers";

async function freshApi() {
  return import("./api");
}

beforeEach(() => {
  vi.resetModules();
  window.history.replaceState({}, "", "/aerie/");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("loginUrl", () => {
  it("keeps the current page in next and avoids login loops", async () => {
    const { loginUrl } = await freshApi();
    window.history.replaceState({}, "", "/aerie/#/events?x=1");
    expect(loginUrl()).toBe(`/login?next=${encodeURIComponent("/aerie/#/events?x=1")}`);
    expect(loginUrl("/aerie/#/settings?tab=memory")).toBe(
      `/login?next=${encodeURIComponent("/aerie/#/settings?tab=memory")}`,
    );
    expect(loginUrl("/login")).toBe("/login");
    expect(loginUrl("/login?next=%2Faerie%2F")).toBe("/login");
  });

  it("rejects next paths that leave the origin or hide a host in backslashes", async () => {
    const { loginUrl, safeNextPath } = await freshApi();
    expect(safeNextPath("/aerie/#/events")).toBe("/aerie/#/events");
    expect(safeNextPath("/aerie/#/settings?tab=memory")).toBe("/aerie/#/settings?tab=memory");
    for (const bad of [
      "/\\evil.example/after-login",
      "//evil.example/after-login",
      "https://evil.example/",
      "/\tevil.example",
      "/aerie/\nevil",
      "aerie/events",
      "",
      null,
      "/login",
      "/login?next=%2Faerie%2F",
    ]) {
      expect(safeNextPath(bad), String(bad)).toBeNull();
    }
    expect(loginUrl("/\\evil.example/after-login")).toBe("/login");
    expect(loginUrl("//evil.example/after-login")).toBe("/login");
  });
});

describe("redirectToLogin", () => {
  it("navigates once even when several requests fail together", async () => {
    const { redirectToLogin, browserNav } = await freshApi();
    const go = vi.spyOn(browserNav, "go").mockImplementation(() => {});
    redirectToLogin();
    redirectToLogin();
    redirectToLogin("/aerie/#/system");
    expect(go).toHaveBeenCalledTimes(1);
    expect(go.mock.calls[0][0]).toBe(`/login?next=${encodeURIComponent("/aerie/")}`);
  });

  it("does nothing when already on the login page", async () => {
    window.history.replaceState({}, "", "/login?next=%2Faerie%2F");
    const { redirectToLogin, browserNav } = await freshApi();
    const go = vi.spyOn(browserNav, "go").mockImplementation(() => {});
    redirectToLogin();
    expect(go).not.toHaveBeenCalled();
  });
});

describe("api", () => {
  it("returns JSON on success", async () => {
    const { api } = await freshApi();
    stubFetch(() => jsonResponse({ ok: true }));
    await expect(api<{ ok: boolean }>("/api/x")).resolves.toEqual({ ok: true });
  });

  it("sends a 401 to login once and throws Signed out", async () => {
    const { api, browserNav } = await freshApi();
    const go = vi.spyOn(browserNav, "go").mockImplementation(() => {});
    stubFetch(() => jsonResponse({ message: "unauthorized" }, 401, "Unauthorized"));
    const results = await Promise.allSettled([api("/api/a"), api("/api/b")]);
    expect(results.every((r) => r.status === "rejected")).toBe(true);
    for (const r of results) {
      if (r.status === "rejected") expect((r.reason as Error).message).toBe("Signed out");
    }
    expect(go).toHaveBeenCalledTimes(1);
    expect(String(go.mock.calls[0][0])).toMatch(/^\/login\?next=/);
  });

  it("throws the server's message for other errors, falling back to statusText", async () => {
    const { api } = await freshApi();
    stubFetch((url) => {
      if (url === "/api/message") return jsonResponse({ message: "the node is busy" }, 500, "Internal Server Error");
      if (url === "/api/plain") return jsonResponse(null, 503, "Service Unavailable");
      return jsonResponse({ message: "not found" }, 404, "Not Found");
    });
    await expect(api("/api/message")).rejects.toThrow("the node is busy");
    await expect(api("/api/plain")).rejects.toThrow("Service Unavailable");
    await expect(api("/api/other")).rejects.toThrow("not found");
  });

  it("does not fail a successful response without a JSON body", async () => {
    const { api } = await freshApi();
    stubFetch(
      () =>
        ({
          status: 204,
          ok: true,
          statusText: "No Content",
          json: async () => {
            throw new Error("no body");
          },
        }) as unknown as Response,
    );
    await expect(api("/api/delete", { method: "DELETE" })).resolves.toBeNull();
  });
});
