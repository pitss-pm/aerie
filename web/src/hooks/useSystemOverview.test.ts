import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { useSystemOverview } from "./useSystemOverview";
import { jsonResponse, stubFetch } from "../test/helpers";
import { richOverview } from "../test/systemFixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useSystemOverview", () => {
  it("loads the overview and reloads on request", async () => {
    const fetchMock = stubFetch((url) => {
      if (url === "/api/aerie/overview") return jsonResponse(richOverview);
      throw new Error(`unexpected request ${url}`);
    });
    const { result } = renderHook(() => useSystemOverview(0));
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.overview?.node).toBe("lab"));
    expect(result.current.error).toBeUndefined();
    expect(result.current.loading).toBe(false);

    await act(async () => {
      result.current.reload();
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("keeps the error message when the overview cannot be read", async () => {
    stubFetch(() => {
      throw new Error("overview down");
    });
    const { result } = renderHook(() => useSystemOverview(0));
    await waitFor(() => expect(result.current.error).toBe("overview down"));
    expect(result.current.overview).toBeUndefined();
    expect(result.current.loading).toBe(false);
  });
});
