import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import StorageTab from "./StorageTab";
import { GB, MB, makeRetention, makeSettings } from "./testData";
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

describe("Storage backend", () => {
  it("switches the fields shown for each storage kind", async () => {
    const user = userEvent.setup();
    stubFetch((url) => {
      if (url === "/api/aerie/retention") return jsonResponse(makeRetention());
      throw new Error(`unexpected request ${url}`);
    });
    render(<StorageTab settings={makeSettings()} onSettingsChanged={async () => {}} />);

    expect(await screen.findByLabelText("Address")).toHaveValue("http://127.0.0.1:9186");
    expect(screen.getByLabelText("Bucket")).toHaveValue("aerie");
    expect(screen.getByLabelText("Access key")).toHaveAttribute("placeholder", "Saved, leave empty to keep");
    expect(screen.getByLabelText("Secret key")).toHaveAttribute("placeholder", "Saved, leave empty to keep");
    expect(screen.getByRole("switch", { name: "Bucket name in the path" })).toBeChecked();
    expect(screen.queryByLabelText("Client ID")).not.toBeInTheDocument();

    await chooseOption(user, "Storage", "Google Drive");
    expect(await screen.findByLabelText("Client ID")).toHaveValue("gid");
    expect(screen.getByLabelText("Client secret")).toHaveAttribute("placeholder", "Saved, leave empty to keep");
    expect(screen.getByLabelText("Folder ID")).toHaveValue("");
    expect(screen.queryByLabelText("Address")).not.toBeInTheDocument();
    expect(screen.queryByText("Aerie can store video here, but not play it back or delete it yet.")).not.toBeInTheDocument();

    await chooseOption(user, "Storage", "WebDAV (Nextcloud, NAS…)");
    expect(await screen.findByText("Aerie can store video here, but not play it back or delete it yet.")).toBeInTheDocument();
    expect(screen.getByLabelText("Address")).toHaveValue("");
    expect(screen.getByLabelText("User name")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toHaveAttribute("placeholder", "");

    await chooseOption(user, "Storage", "Disk of this server");
    expect(await screen.findByText("/mnt/disk1 (60.0 GB free of 100.0 GB)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Test and save" })).toBeEnabled();

    await chooseOption(user, "Storage", "Memory only, keep nothing");
    expect(await screen.findByText("Only the last moments of video exist, in memory. Nothing can be played back later.")).toBeInTheDocument();
  });

  it("shows an unknown storage type and disables disk when no disk is usable", async () => {
    stubFetch((url) => {
      if (url === "/api/aerie/retention") return jsonResponse(makeRetention());
      throw new Error(`unexpected request ${url}`);
    });
    render(<StorageTab settings={makeSettings({ storage: "http" })} onSettingsChanged={async () => {}} />);

    expect(await screen.findByText("Set in the configuration file")).toBeInTheDocument();
    expect(screen.getByText("This storage is set in the configuration file.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Test and save" })).toBeDisabled();

    cleanup();
    render(<StorageTab settings={makeSettings({ storage: "disk", disks: [], mesh: true })} onSettingsChanged={async () => {}} />);
    expect(await screen.findByText("No disks are offered yet. List folders in node.disks to choose one here.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Test and save" })).toBeDisabled();
  });

  it("validates required fields and confirms before changing storage", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/retention") return jsonResponse(makeRetention());
      if (url === "/api/aerie/settings/storage" && init?.method === "PUT") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url} ${init?.method}`);
    });
    const onSaved = vi.fn(async () => {});
    render(<StorageTab settings={makeSettings()} onSettingsChanged={onSaved} />);

    await screen.findByLabelText("Bucket");
    await chooseOption(user, "Storage", "Google Drive");
    const clientId = await screen.findByLabelText("Client ID");
    await user.clear(clientId);
    await user.click(screen.getByRole("button", { name: "Test and save" }));

    expect(await screen.findByText("Fill in: Client ID")).toBeInTheDocument();
    expect(calls(fetchMock, "/api/aerie/settings/storage", "PUT")).toHaveLength(0);

    await chooseOption(user, "Storage", "Memory only, keep nothing");
    await user.click(screen.getByRole("button", { name: "Test and save" }));

    expect(await screen.findByText("Change where video is stored?")).toBeInTheDocument();
    expect(
      screen.getByText(
        "New video goes to Memory only, keep nothing. What is stored in S3 (AWS, MinIO, R2, B2…) stays there, but History does not show it until you switch back.",
      ),
    ).toBeInTheDocument();
    expect(calls(fetchMock, "/api/aerie/settings/storage", "PUT")).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Test and save" })).toBeEnabled());

    await user.click(screen.getByRole("button", { name: "Test and save" }));
    const changeButton = await screen.findByRole("button", { name: "Change storage" });
    await user.click(changeButton);

    await waitFor(() => expect(calls(fetchMock, "/api/aerie/settings/storage", "PUT")).toEqual([{ type: "discard", prefix: "" }]));
    expect(onSaved).toHaveBeenCalled();
    expect(await screen.findByText("Saved. It works.")).toBeInTheDocument();
  });

  it("saves the same non-disk storage without asking and shows API errors", async () => {
    const user = userEvent.setup();
    let fail = false;
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/retention") return jsonResponse(makeRetention());
      if (url === "/api/aerie/settings/storage" && init?.method === "PUT") {
        if (fail) return jsonResponse({ message: "Set api.token to change settings here." }, 403, "Forbidden");
        return jsonResponse({ success: true });
      }
      throw new Error(`unexpected request ${url}`);
    });
    render(<StorageTab settings={makeSettings()} onSettingsChanged={async () => {}} />);

    const bucket = await screen.findByLabelText("Bucket");
    await user.clear(bucket);
    await user.type(bucket, "newbucket");
    await user.click(screen.getByRole("button", { name: "Test and save" }));

    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/storage", "PUT")).toEqual([
        {
          type: "s3",
          prefix: "",
          endpoint: "http://127.0.0.1:9186",
          bucket: "newbucket",
          path_style: true,
        },
      ]),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: /Test and save$/ })).toBeEnabled());

    fail = true;
    await user.click(screen.getByRole("button", { name: /Test and save$/ }));
    expect(await screen.findByText("Set api.token to change settings here.")).toBeInTheDocument();
  });
});

describe("File size", () => {
  it("explains the effect live, validates, and saves", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/retention") return jsonResponse(makeRetention());
      if (url === "/api/aerie/settings/files" && init?.method === "PUT") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url}`);
    });
    const onSaved = vi.fn(async () => {});
    render(<StorageTab settings={makeSettings()} onSettingsChanged={onSaved} />);

    expect(await screen.findByText("At the cameras' average rate a file fills in about 8 seconds. Busier cameras fill theirs sooner.")).toBeInTheDocument();

    const minSize = screen.getByLabelText("Smallest file to upload");
    await user.clear(minSize);
    expect(screen.getByText("Each recording of 5 seconds is one file.")).toBeInTheDocument();

    const wait = screen.getByLabelText("But wait at most");
    await user.clear(wait);
    await user.type(wait, "3");
    const cardEl = card("File size");
    await user.click(within(cardEl).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Wait must be a whole number between 5 and 3600 seconds.")).toBeInTheDocument();
    expect(calls(fetchMock, "/api/aerie/settings/files", "PUT")).toHaveLength(0);

    await user.clear(wait);
    await user.type(wait, "30");
    await user.type(minSize, "16");
    await user.click(within(cardEl).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/files", "PUT")).toEqual([{ min_size: 16 * MB, max_wait: 30 }]),
    );
    expect(onSaved).toHaveBeenCalled();
    expect(await screen.findByText("Saved and in use.")).toBeInTheDocument();
  });
});

describe("Retention", () => {
  it("previews what would be deleted and confirms before enabling", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/retention" && (!init || init.method === "GET")) return jsonResponse(makeRetention({ enabled: false, days: 30 }));
      if (url === "/api/aerie/retention/preview" && init?.method === "POST") {
        return jsonResponse({
          recordings: 12,
          bytes: 300_000_000,
          cameras: { front: 12 },
          until: "2026-12-10T00:00:00Z",
        });
      }
      if (url === "/api/aerie/retention" && init?.method === "PUT") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url} ${init?.method}`);
    });
    render(<StorageTab settings={makeSettings()} onSettingsChanged={async () => {}} />);

    const effect = await screen.findByText(/^Deletion is off\. With it on, 12 recordings \(300 MB\), up to .*would be deleted now\.$/);
    expect(effect.closest(".effect-box")).not.toHaveClass("deletes");

    const previews = calls(fetchMock, "/api/aerie/retention/preview", "POST");
    expect(previews[0]).toEqual({
      enabled: false,
      days: 30,
      quiet_days: 0,
      max_size: 0,
      min_free: 0,
      camera_days: {},
    });

    await user.click(screen.getByRole("switch", { name: "Delete old video automatically" }));
    await waitFor(
      () => {
        const box = screen.getByText(/^12 recordings \(300 MB\), up to .*would be deleted now\.$/);
        expect(box.closest(".effect-box")).toHaveClass("deletes");
      },
      { timeout: 2000 },
    );

    const retention = card("How long video is kept");
    await user.click(within(retention).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Delete old video permanently?")).toBeInTheDocument();
    expect(screen.getByText(/^12 recordings \(300 MB\), up to .*will be deleted within about five minutes\.$/)).toBeInTheDocument();
    expect(screen.getByText("The last hour is never deleted to make space.", { exact: false })).toBeInTheDocument();
    expect(calls(fetchMock, "/api/aerie/retention", "PUT")).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Turn on deletion" }));
    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/retention", "PUT")).toEqual([
        {
          settings: { enabled: true, days: 30, quiet_days: 0, max_size: 0, min_free: 0, camera_days: {} },
          confirmed: true,
        },
      ]),
    );
    expect(await screen.findByText("Saved. Old video is deleted within about five minutes.")).toBeInTheDocument();
  });

  it("saves disabled settings directly with confirmed false and validates numbers", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/retention" && (!init || init.method === "GET")) {
        return jsonResponse(makeRetention({ enabled: false, days: 30, max_size: 5 * GB, camera_days: { garden: 7 } }, { quota_total: 0, quota_used: 0 }));
      }
      if (url === "/api/aerie/retention/preview" && init?.method === "POST") {
        return jsonResponse({ recordings: 0, bytes: 0, cameras: {} });
      }
      if (url === "/api/aerie/retention" && init?.method === "PUT") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url} ${init?.method}`);
    });
    render(<StorageTab settings={makeSettings()} onSettingsChanged={async () => {}} />);

    expect(await screen.findByText("Deletion is off. With it on, nothing would be deleted yet.")).toBeInTheDocument();
    expect(screen.getByLabelText("Use at most")).toHaveValue("5");
    expect(screen.getByLabelText("Days for garden")).toHaveValue("7");
    // The free-space row is hidden without a quota or a saved minimum.
    expect(screen.queryByLabelText("Always leave free")).not.toBeInTheDocument();

    const days = screen.getByLabelText("Keep video for");
    await user.clear(days);
    await user.type(days, "1.5");
    const retention = card("How long video is kept");
    await user.click(within(retention).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Days must be a whole number of at least 1, or empty")).toBeInTheDocument();
    expect(calls(fetchMock, "/api/aerie/retention", "PUT")).toHaveLength(0);

    await user.clear(days);
    await user.type(days, "14");
    await user.click(within(retention).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/retention", "PUT")).toEqual([
        {
          settings: { enabled: false, days: 14, quiet_days: 0, max_size: 5 * GB, min_free: 0, camera_days: { garden: 7 } },
          confirmed: false,
        },
      ]),
    );
    expect(await screen.findByText("Saved. Nothing will be deleted.")).toBeInTheDocument();
    expect(screen.queryByText("Delete old video permanently?")).not.toBeInTheDocument();
  });

  it("shows the unmanaged note in place of the form when retention is unsupported", async () => {
    stubFetch((url) => {
      if (url === "/api/aerie/retention") {
        return jsonResponse({ message: "Aerie can only delete recordings from Google Drive, S3 and local disks." }, 501, "Not Implemented");
      }
      throw new Error(`unexpected request ${url}`);
    });
    render(<StorageTab settings={makeSettings()} onSettingsChanged={async () => {}} />);

    expect(await screen.findByText("Aerie can only delete recordings from Google Drive, S3 and local disks.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Keep video for")).not.toBeInTheDocument();
    // Backend and file size cards still render.
    expect(screen.getByText("Where recordings are stored")).toBeInTheDocument();
    expect(screen.getByText("File size")).toBeInTheDocument();
  });
});
