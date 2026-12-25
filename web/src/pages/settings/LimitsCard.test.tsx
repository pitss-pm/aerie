import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LimitsCard from "./LimitsCard";
import { makeSettings } from "./testData";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";

function calls(fetchMock: ReturnType<typeof stubFetch>, url: string, method: string) {
  return fetchMock.mock.calls
    .filter(([u, init]) => u === url && (init?.method ?? "GET") === method)
    .map(([, init]) => (init?.body ? JSON.parse(String(init.body)) : undefined));
}

beforeEach(() => {
  stubAntdEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Upload limits", () => {
  it("shows the saved limits and explains their effect", () => {
    render(<LimitsCard settings={makeSettings({ limits: { max_rate: 4_000_000, concurrency: 6 } })} onSaved={async () => {}} />);

    expect(screen.getByLabelText("Upload speed limit")).toHaveValue("4.0");
    expect(screen.getByLabelText("Uploads at once")).toHaveValue("6");
    expect(
      screen.getByText("At most 32 Mbit/s of your connection. The cameras record 2.00 MB a second."),
    ).toBeInTheDocument();
  });

  it("warns when the limit is below what the cameras record, and says when there is none", () => {
    render(<LimitsCard settings={makeSettings({ limits: { max_rate: 1_000_000, concurrency: 4 } })} onSaved={async () => {}} />);
    expect(
      screen.getByText(/^The cameras record 2\.00 MB a second, so this limit is too low to keep up/),
    ).toBeInTheDocument();

    cleanup();
    render(<LimitsCard settings={makeSettings()} onSaved={async () => {}} />);
    expect(screen.getByText("Uploads use as much of the connection as they can.")).toBeInTheDocument();
  });

  it("validates the speed and the number of uploads before saving", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch(() => {
      throw new Error("nothing should be saved");
    });
    render(<LimitsCard settings={makeSettings()} onSaved={async () => {}} />);

    const rate = screen.getByLabelText("Upload speed limit");
    await user.clear(rate);
    await user.type(rate, "0.05");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Speed limit must be between 0.1 and 10000 MB/s, or empty.")).toBeInTheDocument();

    await user.clear(rate); // empty is no limit
    const concurrency = screen.getByLabelText("Uploads at once");
    await user.clear(concurrency);
    await user.type(concurrency, "65");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Uploads at once must be a whole number between 1 and 64.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("saves the speed limit and the uploads at once", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/settings/upload-limits" && init?.method === "PUT") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url}`);
    });
    const onSaved = vi.fn(async () => {});
    render(<LimitsCard settings={makeSettings()} onSaved={onSaved} />);

    await user.type(screen.getByLabelText("Upload speed limit"), "2.5");
    const concurrency = screen.getByLabelText("Uploads at once");
    await user.clear(concurrency);
    await user.type(concurrency, "8");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/upload-limits", "PUT")).toEqual([
        { max_rate: 2_500_000, concurrency: 8 },
      ]));
    expect(onSaved).toHaveBeenCalled();
    expect(await screen.findByText("Saved and in use.")).toBeInTheDocument();
  });

  it("sends an untouched speed back exactly, and an emptied one as no limit", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/settings/upload-limits" && init?.method === "PUT") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url}`);
    });
    render(<LimitsCard settings={makeSettings({ limits: { max_rate: 1_234_567, concurrency: 4 } })} onSaved={async () => {}} />);

    // The field shows 1.23 MB/s, but changing only the count keeps the exact
    // saved rate.
    const concurrency = screen.getByLabelText("Uploads at once");
    await user.clear(concurrency);
    await user.type(concurrency, "6");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/upload-limits", "PUT")).toEqual([
        { max_rate: 1_234_567, concurrency: 6 },
      ]));
    // The card is usable again once the first save has finished.
    await waitFor(() => expect(screen.getByRole("button", { name: /Save/ })).toBeEnabled());

    await user.clear(screen.getByLabelText("Upload speed limit"));
    await user.click(screen.getByRole("button", { name: /Save/ }));
    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/upload-limits", "PUT")).toEqual([
        { max_rate: 1_234_567, concurrency: 6 },
        { max_rate: 0, concurrency: 6 },
      ]));
  });

  it("shows the server's message when saving fails", async () => {
    const user = userEvent.setup();
    stubFetch((url, init) => {
      if (url === "/api/aerie/settings/upload-limits" && init?.method === "PUT")
        return jsonResponse({ message: "Set api.token to change settings here." }, 403, "Forbidden");
      throw new Error(`unexpected request ${url}`);
    });
    render(<LimitsCard settings={makeSettings()} onSaved={async () => {}} />);

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Set api.token to change settings here.")).toBeInTheDocument();
  });
});
