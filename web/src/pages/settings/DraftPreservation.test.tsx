import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Settings from "../Settings";
import { makeDiscovery, makeRetention, makeSettings } from "./testData";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";

// A fresh parse of the server state gives new object identities, like real
// fetch responses do; drafts must survive reloads whose saved values are equal.
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function card(title: string): HTMLElement {
  const el = screen.getByText(title).closest(".ant-card");
  if (!el) throw new Error(`no card for ${title}`);
  return el as HTMLElement;
}

function statefulFetch() {
  const server = { settings: makeSettings(), retention: makeRetention() };
  const fetchMock = stubFetch((url, init) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url === "/api/aerie/settings" && method === "GET") return jsonResponse(clone(server.settings));
    if (url === "/api/aerie/retention" && method === "GET") return jsonResponse(clone(server.retention));
    if (url === "/api/aerie/retention/preview" && method === "POST") {
      return jsonResponse({ recordings: 0, bytes: 0, cameras: {} });
    }
    if (url === "/api/aerie/discovery" && method === "GET") return jsonResponse(makeDiscovery());
    if (url === "/api/aerie/settings/storage" && method === "PUT") {
      server.settings.storage = body.type;
      server.settings.kinds = server.settings.kinds.map((k) =>
        k.type === body.type ? { ...k, ...body, has: k.has } : k,
      );
      return jsonResponse({ success: true });
    }
    if (url === "/api/aerie/settings/files" && method === "PUT") {
      server.settings.files = { ...body };
      return jsonResponse({ success: true });
    }
    if (url === "/api/aerie/settings/memory" && method === "PUT") {
      server.settings.memory = { ...body };
      return jsonResponse({ success: true });
    }
    if (url === "/api/aerie/settings/recording" && method === "PUT") {
      server.settings.recording = { ...body };
      server.settings.recording_mixed = false;
      return jsonResponse({ success: true });
    }
    if (url === "/api/aerie/retention" && method === "PUT") {
      server.retention.settings = body.settings;
      return jsonResponse({ success: true });
    }
    throw new Error(`unexpected request ${method} ${url}`);
  });
  return { server, fetchMock };
}

beforeEach(() => {
  stubAntdEnvironment();
  window.history.replaceState(null, "", "/aerie/#/settings");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("sibling drafts while saving a card", () => {
  it("saving the backend card keeps unsaved file-size and retention drafts and the dirty guard", async () => {
    const user = userEvent.setup();
    const { server } = statefulFetch();
    render(<Settings />);

    const backend = await screen.findByText("Where recordings are stored").then((el) => el.closest(".ant-card") as HTMLElement);
    const bucket = within(backend).getByLabelText("Bucket");
    await user.clear(bucket);
    await user.type(bucket, "draft-bucket");

    const minSize = screen.getByLabelText("Smallest file to upload");
    await user.clear(minSize);
    await user.type(minSize, "16");

    const days = screen.getByLabelText("Keep video for");
    await user.clear(days);
    await user.type(days, "45");

    await user.click(within(backend).getByRole("button", { name: "Test and save" }));
    await waitFor(() => expect(server.settings.kinds.find((k) => k.type === "s3")?.bucket).toBe("draft-bucket"));
    expect(await within(backend).findByText("Saved. It works.")).toBeInTheDocument();

    // The backend card resets to the server response; sibling drafts survive
    // the fresh settings and retention objects returned by the reload.
    await waitFor(() => expect(within(backend).getByLabelText("Bucket")).toHaveValue("draft-bucket"));
    expect(screen.getByLabelText("Smallest file to upload")).toHaveValue("16");
    expect(screen.getByLabelText("Keep video for")).toHaveValue("45");

    // Still dirty: leaving asks first.
    await user.click(screen.getByRole("tab", { name: "Features" }));
    expect(await screen.findByText("You have unsaved changes.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByLabelText("Smallest file to upload")).toHaveValue("16");
    expect(screen.getByLabelText("Keep video for")).toHaveValue("45");

    // Saving the files card resets that card's own draft and clears its dirty
    // flag; the retention draft is still unsaved.
    const files = card("File size");
    await user.click(within(files).getByRole("button", { name: "Save" }));
    expect(await within(files).findByText("Saved and in use.")).toBeInTheDocument();
    expect(screen.getByLabelText("Smallest file to upload")).toHaveValue("16");

    const retention = card("How long video is kept");
    await user.click(within(retention).getByRole("button", { name: "Save" }));
    expect(await within(retention).findByText("Saved. Nothing will be deleted.")).toBeInTheDocument();
    expect(screen.getByLabelText("Keep video for")).toHaveValue("45");

    // Every card is saved now, so switching views no longer prompts.
    await user.click(screen.getByRole("tab", { name: "Features" }));
    expect(await screen.findByText("Work that can be switched off")).toBeInTheDocument();
  });

  it("saving the memory card keeps the unsaved recording draft, and saving recording clears the signal", async () => {
    const user = userEvent.setup();
    const { server } = statefulFetch();
    render(<Settings />);

    await user.click(await screen.findByRole("tab", { name: "Memory" }));
    const memory = await screen.findByText("Memory for video").then((el) => el.closest(".ant-card") as HTMLElement);

    const hot = screen.getByLabelText("Keep in memory for");
    await user.clear(hot);
    await user.type(hot, "300");
    const percent = screen.getByLabelText("Share of free memory");
    await user.clear(percent);
    await user.type(percent, "60");

    await user.click(within(memory).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.settings.memory.percent).toBe(60));
    expect(await within(memory).findByText("Saved and in use.")).toBeInTheDocument();
    // The recording draft typed in the sibling card is still there.
    expect(screen.getByLabelText("Keep in memory for")).toHaveValue("300");

    // Still dirty for the recording card.
    await user.click(screen.getByRole("tab", { name: "Features" }));
    expect(await screen.findByText("You have unsaved changes.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    const recordings = card("Recordings");
    await user.click(within(recordings).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.settings.recording.hot_window).toBe(300));
    expect(await within(recordings).findByText("Saved. The cameras are reconnecting.")).toBeInTheDocument();
    expect(screen.getByLabelText("Keep in memory for")).toHaveValue("300");

    // Saved recording values now match, so the dirty guard is clear.
    await user.click(screen.getByRole("tab", { name: "Features" }));
    expect(await screen.findByText("Work that can be switched off")).toBeInTheDocument();
  });

  it("saving the files card keeps an unsaved backend draft", async () => {
    const user = userEvent.setup();
    statefulFetch();
    render(<Settings />);

    const backend = await screen.findByText("Where recordings are stored").then((el) => el.closest(".ant-card") as HTMLElement);
    const bucket = within(backend).getByLabelText("Bucket");
    await user.clear(bucket);
    await user.type(bucket, "unsaved-bucket");

    const files = card("File size");
    const minSize = within(files).getByLabelText("Smallest file to upload");
    await user.clear(minSize);
    await user.type(minSize, "16");
    await user.click(within(files).getByRole("button", { name: "Save" }));
    expect(await within(files).findByText("Saved and in use.")).toBeInTheDocument();

    // The files values changed (saved), but the backend form is a sibling draft.
    expect(within(backend).getByLabelText("Bucket")).toHaveValue("unsaved-bucket");
  });

  it("does not wipe the memory form when the server only echoes the same memory settings", async () => {
    const user = userEvent.setup();
    statefulFetch();
    render(<Settings />);
    await user.click(await screen.findByRole("tab", { name: "Memory" }));
    const memory = await screen.findByText("Memory for video").then((el) => el.closest(".ant-card") as HTMLElement);

    // Edit only the recording card, then save it: the reload's fresh memory
    // object is equal, so an unsaved memory draft must survive.
    const min = within(memory).getByLabelText("Always allow");
    await user.clear(min);
    await user.type(min, "32");

    const recordings = card("Recordings");
    const segment = within(recordings).getByLabelText("Length of one recording");
    await user.clear(segment);
    await user.type(segment, "10");
    await user.click(within(recordings).getByRole("button", { name: "Save" }));
    expect(await within(recordings).findByText("Saved. The cameras are reconnecting.")).toBeInTheDocument();
    expect(within(memory).getByLabelText("Always allow")).toHaveValue("32");
  });
});
