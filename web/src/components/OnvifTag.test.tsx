import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import OnvifTag from "./OnvifTag";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

beforeEach(() => stubAntdEnvironment());

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("OnvifTag", () => {
  it("shows the tag for a camera that accepts the ONVIF login", async () => {
    const fetchMock = stubFetch(() => jsonResponse({ supported: true }));
    render(<OnvifTag camera="front door" />);
    expect(await screen.findByText("ONVIF")).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/aerie/onvif/front%20door");
  });

  it("shows nothing for a camera that does not", async () => {
    const fetchMock = stubFetch(() => jsonResponse({ supported: false }));
    render(<OnvifTag camera="front" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByText("ONVIF")).toBeNull();
  });
});
