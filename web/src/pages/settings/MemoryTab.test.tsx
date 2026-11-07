import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import MemoryTab, { needText } from "./MemoryTab";
import TogetherSummary from "./TogetherSummary";
import { MB, makeSettings } from "./testData";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";

async function chooseOption(user: ReturnType<typeof userEvent.setup>, label: string, option: string) {
  const combo = screen.getByLabelText(label);
  await user.click(combo);
  const matches = await screen.findAllByText(option);
  const item = matches.find((el) => el.closest(".ant-select-item-option"));
  if (!item) throw new Error(`option ${option} not found`);
  await user.click(item);
}

function card(title: string): HTMLElement {
  const el = screen.getByText(title).closest(".ant-card");
  if (!el) throw new Error(`no card for ${title}`);
  return el as HTMLElement;
}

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

describe("TogetherSummary", () => {
  it("waits for camera rates when none are known", () => {
    render(<TogetherSummary settings={makeSettings({ system: { ...makeSettings().system, rate: 0 } })} segment={5} hot={120} />);
    expect(screen.getByText("Waiting for camera data to estimate.")).toBeInTheDocument();
  });

  it("uses singular copy for one camera and plural copy for several", () => {
    const one = makeSettings({ cameras: [makeSettings().cameras[0]] });
    const { unmount } = render(<TogetherSummary settings={one} segment={5} hot={120} />);
    expect(screen.getByText("1 camera sends 2.00 MB a second, about 172.8 GB a day.")).toBeInTheDocument();
    unmount();
    render(<TogetherSummary settings={makeSettings()} segment={5} hot={120} />);
    expect(screen.getByText("2 cameras send 2.00 MB a second, about 172.8 GB a day.")).toBeInTheDocument();
  });

  it("describes the averages from rate, segment, hot window, file size and budget", () => {
    render(<TogetherSummary settings={makeSettings()} segment={5} hot={120} />);
    expect(screen.getByText("2 cameras send 2.00 MB a second, about 172.8 GB a day.")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Video reaches storage about 8 seconds after it was recorded, in files of about 8 MB: roughly 20,599 files a day. A crash can lose up to 8 seconds.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Keeping 2 minutes for instant playback needs about 257 MB of the 537 MB available.")).toBeInTheDocument();
    expect(screen.getByText("If storage cannot be reached, video is held for about 4 minutes before the oldest is lost.")).toBeInTheDocument();
  });
});

describe("needText", () => {
  it("is empty without a rate and explains a budget that is too small", () => {
    const noRate = makeSettings({ system: { ...makeSettings().system, rate: 0 } });
    expect(needText(noRate, 5, 120)).toBe("");

    const small = makeSettings({ system: { ...makeSettings().system, budget: 128 * MB } });
    expect(needText(small, 5, 120)).toMatch(/Only 134 MB is available for video, so about 1 minutes are kept\. Allow more memory above to keep it all\.$/);
    expect(needText(makeSettings(), 5, 120)).toBe(
      "The cameras send 2.0 MB a second, so 125 seconds need about 250 MB. The rest is kept for times when uploads are slow.",
    );
  });
});

describe("MemoryTab", () => {
  it("shows usage and saves memory limits, validating first", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/settings/memory" && init?.method === "PUT") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url}`);
    });
    const onSaved = vi.fn(async () => {});
    render(<MemoryTab settings={makeSettings()} onSaved={onSaved} />);

    expect(screen.getByText(/128 MB of 512 MB in use · 8\.0 GB in the system, 4\.0 GB free/)).toBeInTheDocument();
    expect(screen.getByText(/The cameras send 2\.0 MB a second, so 125 seconds need about 250 MB\./)).toBeInTheDocument();

    const memory = card("Memory for video");
    const min = screen.getByLabelText("Always allow");
    expect(min).toHaveValue("64");
    expect(screen.getByLabelText("Never more than")).toHaveValue("256");
    expect(screen.getByLabelText("Share of free memory")).toHaveValue("50");
    expect(screen.getByText("1 MB")).toBeInTheDocument();

    await user.clear(min);
    await user.type(min, "8");
    await user.click(within(memory).getByRole("button", { name: /Save$/ }));
    expect(await screen.findByText("Always allow must be a whole number of at least 16 MB.")).toBeInTheDocument();
    expect(calls(fetchMock, "/api/aerie/settings/memory", "PUT")).toHaveLength(0);

    await user.clear(min);
    await user.type(min, "32");
    const percent = screen.getByLabelText("Share of free memory");
    await user.clear(percent);
    await user.type(percent, "200");
    await user.click(within(memory).getByRole("button", { name: /Save$/ }));
    expect(await screen.findByText("Share of free memory must be a whole number between 1 and 95.")).toBeInTheDocument();

    await user.clear(percent);
    await user.type(percent, "60");
    const max = screen.getByLabelText("Never more than");
    await user.clear(max);
    await user.type(max, "128");
    await chooseOption(user, "Chunk size", "2 MB");
    await user.click(within(memory).getByRole("button", { name: /Save$/ }));

    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/memory", "PUT")).toEqual([
        { min: 32 * MB, max: 128 * MB, percent: 60, chunk: 2 * 1024 * 1024 },
      ]),
    );
    expect(onSaved).toHaveBeenCalled();
    expect(await screen.findByText("Saved and in use.")).toBeInTheDocument();

    // An empty maximum means no limit and is sent as zero.
    await user.clear(max);
    await waitFor(() => expect(within(memory).getByRole("button", { name: /Save$/ })).toBeEnabled());
    await user.click(within(memory).getByRole("button", { name: /Save$/ }));
    await waitFor(() => expect(calls(fetchMock, "/api/aerie/settings/memory", "PUT")).toHaveLength(2));
    expect(calls(fetchMock, "/api/aerie/settings/memory", "PUT")[1]).toMatchObject({ max: 0 });
  });

  it("saves recording settings, shows the mixed warning and updates the need hint live", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/settings/recording" && init?.method === "PUT") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url}`);
    });
    const onSaved = vi.fn(async () => {});
    render(<MemoryTab settings={makeSettings({ recording_mixed: true })} onSaved={onSaved} />);

    expect(screen.getByText("Cameras have different settings now. Saving gives all of them these.")).toBeInTheDocument();

    const recordings = card("Recordings");
    const segment = screen.getByLabelText("Length of one recording");
    expect(segment).toHaveValue("5");
    expect(screen.getByLabelText("Keep in memory for")).toHaveValue("120");

    await user.clear(segment);
    await user.type(segment, "1");
    await user.click(within(recordings).getByRole("button", { name: /Save$/ }));
    expect(await screen.findByText("Length of one recording must be a whole number between 2 and 600 seconds.")).toBeInTheDocument();

    await user.clear(segment);
    await user.type(segment, "10");
    const hot = screen.getByLabelText("Keep in memory for");
    await user.clear(hot);
    await user.type(hot, "300");

    expect(
      screen.getByText(/The cameras send 2\.0 MB a second, so 310 seconds need about 620 MB\. Only 537 MB is available for video, so about 4 minutes are kept\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Keeping 5 minutes for instant playback needs about/)).toBeInTheDocument();

    await user.click(within(recordings).getByRole("button", { name: /Save$/ }));
    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/recording", "PUT")).toEqual([{ segment: 10, hot_window: 300 }]),
    );
    expect(await screen.findByText("Saved. The cameras are reconnecting.")).toBeInTheDocument();
  });

  it("places the lowering hint above the chunk size row", () => {
    render(<MemoryTab settings={makeSettings()} onSaved={async () => {}} />);
    const hint = screen.getByText(
      "Lowering these uploads what is waiting in memory first, so no video is lost to the smaller buffer.",
    );
    const percent = screen.getByLabelText("Share of free memory");
    const chunk = screen.getByLabelText("Chunk size");
    expect(percent.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(hint.compareDocumentPosition(chunk) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("submits the memory, recording and per-camera cards with Enter", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/settings/memory" && init?.method === "PUT") return jsonResponse({ success: true });
      if (url === "/api/aerie/settings/recording" && init?.method === "PUT") return jsonResponse({ success: true });
      if (url === "/api/aerie/settings/cameras" && init?.method === "PUT") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url}`);
    });
    const onSaved = vi.fn(async () => {});
    render(<MemoryTab settings={makeSettings()} onSaved={onSaved} />);

    const min = screen.getByLabelText("Always allow");
    await user.clear(min);
    await user.type(min, "32{enter}");
    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/memory", "PUT")).toEqual([
        { min: 32 * MB, max: 256 * MB, percent: 50, chunk: 1024 * 1024 },
      ]),
    );
    expect(await screen.findByText("Saved and in use.")).toBeInTheDocument();

    const segment = screen.getByLabelText("Length of one recording");
    await user.clear(segment);
    await user.type(segment, "10{enter}");
    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/recording", "PUT")).toEqual([{ segment: 10, hot_window: 120 }]),
    );
    expect(await screen.findByText("Saved. The cameras are reconnecting.")).toBeInTheDocument();

    const keep = screen.getByLabelText("Seconds to keep for front");
    await user.clear(keep);
    await user.type(keep, "200{enter}");
    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/cameras", "PUT")).toEqual([
        [{ name: "front", hot_window: 200, max_pending: 0 }],
      ]),
    );
    expect(await screen.findByText("Saved.", { exact: true })).toBeInTheDocument();
  });

  it("shows per-camera usage and sends only changed rows", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/settings/cameras" && init?.method === "PUT") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url}`);
    });
    const onSaved = vi.fn(async () => {});
    render(<MemoryTab settings={makeSettings()} onSaved={onSaved} />);

    expect(screen.getByText("front")).toBeInTheDocument();
    expect(screen.getByText("garden")).toBeInTheDocument();
    expect(screen.getByText("2 MB")).toBeInTheDocument();
    expect(screen.getByText("Reconnecting")).toBeInTheDocument();
    expect(screen.getByText("Nothing")).toBeInTheDocument();
    expect(screen.getByLabelText("Seconds to keep for front")).toHaveValue("120");
    expect(screen.getByLabelText("Seconds to keep for garden")).toHaveValue("60");
    expect(screen.getByLabelText("Limit in MB for garden")).toHaveValue("16");

    const cameras = card("Memory for each camera");
    await user.click(within(cameras).getByRole("button", { name: /Save$/ }));
    expect(await screen.findByText("Nothing changed.")).toBeInTheDocument();
    expect(calls(fetchMock, "/api/aerie/settings/cameras", "PUT")).toHaveLength(0);

    const keep = screen.getByLabelText("Seconds to keep for front");
    await user.clear(keep);
    await user.type(keep, "0");
    await user.click(within(cameras).getByRole("button", { name: /Save$/ }));
    expect(await screen.findByText("Seconds to keep for front must be a whole number between 1 and 604800 seconds.")).toBeInTheDocument();

    // The backend accepts 1 second (its floor) even though the old UI demanded 5.
    await user.clear(keep);
    await user.type(keep, "1");
    const limit = screen.getByLabelText("Limit in MB for front");
    await user.type(limit, "4");
    await user.click(within(cameras).getByRole("button", { name: /Save$/ }));
    expect(await screen.findByText("Limit in MB for front must be a whole number of at least 16, or empty.")).toBeInTheDocument();

    await user.clear(limit);
    await user.type(limit, "32");
    await user.click(within(cameras).getByRole("button", { name: /Save$/ }));
    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/cameras", "PUT")).toEqual([
        [{ name: "front", hot_window: 1, max_pending: 32 * MB }],
      ]),
    );
    expect(onSaved).toHaveBeenCalled();
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  it("validates the per-camera limit against at least 1 MB and twice the smallest file", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/settings/cameras" && init?.method === "PUT") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url}`);
    });
    const onSaved = vi.fn(async () => {});
    // Smallest file empty -> the lower bound is 1 MB, so a 2 MB limit is valid.
    const empty = makeSettings({
      files: { min_size: 0, max_wait: 60 },
      cameras: [{ ...makeSettings().cameras[0], name: "solo", hot_window: 120, max_pending: 0 }],
    });
    const { unmount } = render(<MemoryTab settings={empty} onSaved={onSaved} />);
    const cameras = card("Memory for each camera");
    await expect(screen.findByText(/At least 1 MB and twice the smallest file \(1 MB now\)/)).resolves.toBeInTheDocument();
    const limit = screen.getByLabelText("Limit in MB for solo");
    await user.type(limit, "2");
    await user.click(within(cameras).getByRole("button", { name: /Save$/ }));
    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/cameras", "PUT")).toEqual([
        [{ name: "solo", hot_window: 120, max_pending: 2 * MB }],
      ]),
    );
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    unmount();

    // Smallest file 8 MB -> the bound is 16 MB; 10 MB is caught client-side
    // with the same number the backend's rule and the card copy use.
    const withFile = makeSettings({
      files: { min_size: 8 * MB, max_wait: 60 },
      cameras: [{ ...makeSettings().cameras[0], name: "solo", hot_window: 120, max_pending: 0 }],
    });
    render(<MemoryTab settings={withFile} onSaved={onSaved} />);
    const limit2 = screen.getByLabelText("Limit in MB for solo");
    await user.type(limit2, "10");
    await user.click(within(card("Memory for each camera")).getByRole("button", { name: /Save$/ }));
    expect(await screen.findByText("Limit in MB for solo must be a whole number of at least 16, or empty.")).toBeInTheDocument();
    expect(screen.getByText(/At least 1 MB and twice the smallest file \(16 MB now\)/)).toBeInTheDocument();
  });
});
