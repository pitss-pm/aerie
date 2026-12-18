import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Faces from "./Faces";
import type { FaceDetail, PersonSummary } from "./types";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";

const NOW = new Date(2026, 11, 22, 12, 0, 0).getTime();
const SEC = NOW / 1000;

const alex: PersonSummary = {
  id: "p1",
  name: "Alex",
  known: true,
  face_count: 12,
  event_count: 5,
  first_seen: SEC - 3 * 86400,
  last_seen: SEC - 300,
  cameras: ["front_yard", "drive"],
  thumbnail_url: "/api/aerie/faces/p1/thumbnail.jpg",
};

const unknown: PersonSummary = {
  id: "c1",
  name: "",
  known: false,
  face_count: 2,
  event_count: 1,
  first_seen: SEC - 7200,
  last_seen: SEC - 30,
  cameras: ["front_yard"],
  thumbnail_url: "",
};

function makeDetail(person: PersonSummary = alex): FaceDetail {
  return {
    person,
    live: [{ camera: "front_yard", last_seen: SEC - 20, event_id: "ev-1", thumbnail_url: "/api/aerie/faces/p1/thumbnail.jpg" }],
    recordings: [
      {
        event_id: "ev-1",
        camera: "front_yard",
        start_time: SEC - 600,
        end_time: SEC - 582,
        score: 0.87,
        label: "person",
        thumbnail_url: "/api/aerie/events/ev-1/thumbnail.jpg",
        snapshot_url: "/api/aerie/events/ev-1/snapshot.jpg",
        clip_url: "/api/aerie/events/ev-1/clip.mp4",
        vod_url: "",
      },
    ],
  };
}

type ApiState = {
  people: PersonSummary[];
  listStatus: number;
  listMessage: string;
  details: Record<string, FaceDetail>;
  detailStatus: number;
  detailMessage: string;
  postStatus: number;
  postMessage: string;
  putStatus: number;
  putMessage: string;
  deleteStatus: number;
  deleteMessage: string;
  holdPost?: Promise<void>;
  listGets: number;
  detailGets: string[];
  requests: { method: string; url: string; body?: unknown }[];
};

function makeState(overrides: Partial<ApiState> = {}): ApiState {
  return {
    people: [alex, unknown],
    listStatus: 200,
    listMessage: "faces backend down",
    details: { p1: makeDetail(alex), c1: makeDetail(unknown) },
    detailStatus: 200,
    detailMessage: "person backend down",
    postStatus: 200,
    postMessage: "enroll refused",
    putStatus: 200,
    putMessage: "rename refused",
    deleteStatus: 200,
    deleteMessage: "delete refused",
    listGets: 0,
    detailGets: [],
    requests: [],
    ...overrides,
  };
}

function mockApi(state: ApiState) {
  return stubFetch(async (url, init) => {
    const method = init?.method ?? "GET";
    const body = init?.body && typeof init.body === "string" ? JSON.parse(String(init.body)) : undefined;
    if (method !== "GET") state.requests.push({ method, url, body });
    if (url === "/api/config") return jsonResponse({});
    if (url === "/api/aerie/faces" && method === "GET") {
      state.listGets += 1;
      if (state.listStatus !== 200) return jsonResponse({ message: state.listMessage }, state.listStatus, "Error");
      return jsonResponse({ people: state.people });
    }
    if (url === "/api/aerie/faces" && method === "POST") {
      if (state.holdPost) await state.holdPost;
      if (state.postStatus !== 200 && state.postStatus !== 201) {
        return jsonResponse({ message: state.postMessage }, state.postStatus, "Error");
      }
      const name = typeof body?.name === "string" ? body.name : "Person";
      const created: PersonSummary = {
        id: `new-${state.people.length + 1}`,
        name,
        known: true,
        face_count: 1,
        event_count: 0,
        first_seen: SEC,
        last_seen: SEC,
        cameras: [],
        thumbnail_url: "",
      };
      state.people = [...state.people, created];
      return jsonResponse({ success: true, person: created }, 201, "Created");
    }
    const match = /^\/api\/aerie\/faces\/([^/?]+)$/.exec(url);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === "GET") {
        state.detailGets.push(id);
        if (state.detailStatus !== 200) {
          return jsonResponse({ message: state.detailMessage }, state.detailStatus, "Error");
        }
        const detail = state.details[id];
        if (!detail) return jsonResponse({ message: "Person not found." }, 404, "Not Found");
        return jsonResponse(detail);
      }
      if (method === "PUT") {
        if (state.putStatus !== 200) return jsonResponse({ message: state.putMessage }, state.putStatus, "Error");
        const name = typeof body?.name === "string" ? body.name : "";
        state.people = state.people.map((p) => (p.id === id ? { ...p, name, known: name.trim() !== "" } : p));
        if (state.details[id]) {
          state.details[id] = {
            ...state.details[id],
            person: { ...state.details[id].person, name, known: name.trim() !== "" },
          };
        }
        return jsonResponse({ success: true });
      }
      if (method === "DELETE") {
        if (state.deleteStatus !== 200) return jsonResponse({ message: state.deleteMessage }, state.deleteStatus, "Error");
        state.people = state.people.filter((p) => p.id !== id);
        delete state.details[id];
        return jsonResponse({ success: true });
      }
    }
    throw new Error(`unexpected request ${method} ${url}`);
  });
}

function renderFaces(initial = "/faces") {
  return render(
    <MemoryRouter initialEntries={[initial]}>
      <Routes>
        <Route path="/faces" element={<Faces />} />
        <Route path="/faces/:personId" element={<Faces />} />
        <Route path="*" element={<div>Other route</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

// findPopconfirm returns the open confirmation that still has its action
// buttons (a previous popconfirm may still be playing its leave motion).
async function findPopconfirm() {
  return waitFor(() => {
    const pops = [...document.querySelectorAll<HTMLElement>(".ant-popconfirm:not(.ant-popover-hidden)")];
    const ready = pops.filter((p) =>
      [...p.querySelectorAll("button")].some((b) => (b.textContent ?? "").trim() === "Delete"),
    );
    expect(ready.length).toBeGreaterThan(0);
    return ready[ready.length - 1];
  });
}

function clickPopconfirmButton(pop: HTMLElement, label: string) {
  const button = [...pop.querySelectorAll("button")].find((b) => (b.textContent ?? "").trim() === label);
  expect(button).toBeTruthy();
  fireEvent.click(button as HTMLButtonElement);
}

async function confirmPopconfirm(user: ReturnType<typeof userEvent.setup>, title?: string) {
  const pop = await findPopconfirm();
  if (title) expect(pop).toHaveTextContent(title);
  clickPopconfirmButton(pop, "Delete");
  void user;
}

beforeEach(() => {
  stubAntdEnvironment();
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  document.title = "Aerie";
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Faces library", () => {
  it("shows a loading state then the hero, stats and person cards", async () => {
    const state = makeState();
    mockApi(state);
    const { unmount } = renderFaces();

    expect(document.title).toBe("Faces - Aerie");
    expect(screen.getByText("Loading face library…")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Face library" })).toBeInTheDocument();

    const library = await screen.findByRole("list", { name: "Face library" });
    expect(screen.queryByText("Loading face library…")).not.toBeInTheDocument();
    const stats = screen.getByLabelText("Face library summary");
    expect(within(stats).getByText("Known people").closest(".faces-stat")).toHaveTextContent("Known people1");
    expect(within(stats).getByText("Unknown clusters").closest(".faces-stat")).toHaveTextContent("Unknown clusters1");
    expect(within(stats).getByText("Faces indexed").closest(".faces-stat")).toHaveTextContent("Faces indexed14");
    expect(within(stats).getByText("Events indexed").closest(".faces-stat")).toHaveTextContent("Events indexed6");

    expect(within(library).getAllByRole("listitem")).toHaveLength(2);
    const alexCard = screen.getByRole("article", { name: "Person Alex" });
    expect(within(alexCard).getByRole("heading", { name: "Alex" })).toBeInTheDocument();
    expect(within(alexCard).getByText("Known")).toBeInTheDocument();
    expect(within(alexCard).getByText("12 faces")).toBeInTheDocument();
    expect(within(alexCard).getByText("5 events")).toBeInTheDocument();
    expect(within(alexCard).getByText("Last seen 5m ago")).toBeInTheDocument();
    expect(within(alexCard).getByText("Front Yard")).toBeInTheDocument();
    expect(within(alexCard).getByText("Drive")).toBeInTheDocument();
    expect(within(alexCard).getByRole("link", { name: "Open Alex" })).toHaveAttribute("href", "/faces?person=p1");
    const img = within(alexCard).getByRole("img", { name: "Alex face" });
    expect(img).toHaveAttribute("src", "/api/aerie/faces/p1/thumbnail.jpg");
    // A failed thumbnail falls back to the person icon.
    fireEvent.error(img);
    await waitFor(() => expect(within(alexCard).queryByRole("img")).not.toBeInTheDocument());
    expect(alexCard.querySelector(".faces-thumb-fallback")).toBeInTheDocument();

    const unknownCard = screen.getByRole("article", { name: "Person Unknown" });
    expect(within(unknownCard).getByRole("heading", { name: "Unknown" })).toBeInTheDocument();
    expect(within(unknownCard).getByText("Unknown", { selector: ".faces-badge" })).toBeInTheDocument();
    expect(within(unknownCard).getByText("2 faces")).toBeInTheDocument();
    expect(within(unknownCard).getByText("1 event")).toBeInTheDocument();
    expect(within(unknownCard).getByRole("img", { name: "Unknown face" })).toHaveAttribute(
      "src",
      "/api/aerie/faces/c1/thumbnail.jpg",
    );

    // Actions stay available on cards.
    expect(within(alexCard).getByRole("button", { name: "Rename Alex" })).toBeInTheDocument();
    expect(within(alexCard).getByRole("button", { name: "Delete Alex" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh faces" })).toBeInTheDocument();

    unmount();
    expect(document.title).toBe("Aerie");
  });

  it("shows an honest error with Try again and keeps data on a failed refresh", async () => {
    const user = userEvent.setup();
    const state = makeState({ listStatus: 500 });
    mockApi(state);
    renderFaces();

    expect(await screen.findByText("Faces could not be read")).toBeInTheDocument();
    expect(screen.getByText("faces backend down")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Face library" })).not.toBeInTheDocument();

    state.listStatus = 200;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list", { name: "Face library" })).toBeInTheDocument();
    expect(screen.queryByText("Faces could not be read")).not.toBeInTheDocument();

    state.listStatus = 503;
    state.listMessage = "faces busy";
    await user.click(screen.getByRole("button", { name: "Refresh faces" }));
    expect(await screen.findByText("Faces could not be refreshed. Showing the last answer.")).toBeInTheDocument();
    expect(screen.getByText("faces busy")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Face library" })).toBeInTheDocument();

    state.listStatus = 200;
    const refreshCard = screen.getByText("Faces could not be refreshed. Showing the last answer.").closest(".ant-alert") as HTMLElement;
    await user.click(within(refreshCard).getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(screen.queryByText("Faces could not be refreshed. Showing the last answer.")).not.toBeInTheDocument(),
    );
  });

  it("shows the empty state when no faces have been detected", async () => {
    const state = makeState({ people: [] });
    mockApi(state);
    renderFaces();

    expect(await screen.findByText("No faces detected yet")).toBeInTheDocument();
    expect(screen.getByText(/Faces appear here after detections with people are analysed/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Face library" })).not.toBeInTheDocument();
    // The hero stats still show zeros honestly.
    const stats = screen.getByLabelText("Face library summary");
    expect(within(stats).getByText("Faces indexed").closest(".faces-stat")).toHaveTextContent("Faces indexed0");
    expect(screen.getAllByRole("button", { name: "Add person" }).length).toBeGreaterThan(0);
  });

  it("searches by name and camera and clears the search", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderFaces();
    await screen.findByRole("list", { name: "Face library" });

    const search = screen.getByLabelText("Search faces");
    await user.type(search, "drive");
    expect(screen.getByRole("article", { name: "Person Alex" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Person Unknown" })).not.toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "unknown");
    expect(screen.queryByRole("article", { name: "Person Alex" })).not.toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Person Unknown" })).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "nobody");
    expect(screen.getByText(/No faces match/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(screen.getByRole("article", { name: "Person Alex" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Person Unknown" })).toBeInTheDocument();
  });

  it("opens a person from their card and returns to the library", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderFaces();
    await screen.findByRole("list", { name: "Face library" });

    await user.click(screen.getByRole("link", { name: "Open Alex" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Alex" })).toBeInTheDocument();
    expect(document.title).toBe("Faces - Aerie");
    expect(state.detailGets).toEqual(["p1"]);
    expect(screen.getByRole("heading", { level: 2, name: "Live streams" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Recordings" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Back to library/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Face library" })).toBeInTheDocument();
    expect(await screen.findByRole("list", { name: "Face library" })).toBeInTheDocument();
    // Returning re-reads the library so changes are fresh.
    expect(state.listGets).toBeGreaterThanOrEqual(2);
  });

  it("keeps a person deep link on reload and /faces/:id works too", async () => {
    const state = makeState();
    mockApi(state);
    const { unmount } = renderFaces("/faces?person=p1");
    expect(await screen.findByRole("heading", { level: 1, name: "Alex" })).toBeInTheDocument();
    expect(state.detailGets).toEqual(["p1"]);
    // A deep link does not need the list endpoint.
    expect(state.listGets).toBe(0);
    unmount();

    const state2 = makeState();
    mockApi(state2);
    renderFaces("/faces/c1");
    expect(await screen.findByRole("heading", { level: 1, name: "Unknown" })).toBeInTheDocument();
    expect(state2.detailGets).toEqual(["c1"]);
    expect(screen.getByText("Unknown", { selector: ".faces-badge" })).toBeInTheDocument();
  });

  it("keeps cards and actions available on a narrow viewport", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width: 640px"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const state = makeState();
    mockApi(state);
    renderFaces();
    await screen.findByRole("list", { name: "Face library" });
    expect(screen.getByRole("button", { name: "Add person" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Refresh faces" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Open Alex" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Open Unknown" })).toBeVisible();
  });
});

describe("Face enrollment", () => {
  function pngFile(name = "face.png") {
    return new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" });
  }

  it("validates, previews and enrolls a person with a photo and handles failures", async () => {
    const user = userEvent.setup({ applyAccept: false });
    const state = makeState();
    mockApi(state);
    renderFaces();
    await screen.findByRole("list", { name: "Face library" });

    await user.click(screen.getByRole("button", { name: "Add person" }));
    const dialog = await screen.findByRole("dialog");
    const submit = within(dialog).getByRole("button", { name: /Add person/ });
    const nameInput = within(dialog).getByLabelText("Name");
    const fileInput = within(dialog).getByLabelText("Face photo");

    // Empty name is rejected without a request.
    await user.click(submit);
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a name");
    expect(state.requests.filter((r) => r.method === "POST")).toHaveLength(0);

    // Wrong file type is rejected and explained.
    await user.upload(fileInput, new File(["hello"], "note.txt", { type: "text/plain" }));
    expect(await within(dialog).findByText("Choose a JPEG or PNG image.")).toBeInTheDocument();
    expect(within(dialog).queryByAltText("Selected face preview")).not.toBeInTheDocument();

    // A valid PNG is read into a data URL and previewed.
    await user.upload(fileInput, pngFile());
    const preview = await within(dialog).findByAltText("Selected face preview");
    expect(preview.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    expect(within(dialog).getByText("face.png")).toBeInTheDocument();
    // The photo can be removed again.
    await user.click(within(dialog).getByRole("button", { name: "Remove photo" }));
    expect(within(dialog).queryByAltText("Selected face preview")).not.toBeInTheDocument();
    await user.upload(fileInput, pngFile());
    await within(dialog).findByAltText("Selected face preview");

    await user.type(nameInput, "Sam");

    // A server error keeps the dialog open with the message.
    state.postStatus = 500;
    await user.click(submit);
    expect(await within(dialog).findByText("The person could not be added")).toBeInTheDocument();
    expect(within(dialog).getByText("enroll refused")).toBeInTheDocument();
    expect(screen.queryByText("Added Sam.")).not.toBeInTheDocument();

    // Success shows loading, posts the data URL and refreshes the library.
    state.postStatus = 201;
    let release: () => void = () => {};
    state.holdPost = new Promise<void>((resolve) => {
      release = resolve;
    });
    await user.click(submit);
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: /Add person/ }).className).toMatch(/ant-btn-loading/),
    );
    release();
    await waitFor(() => expect(screen.getByText("Added Sam.")).toBeInTheDocument());
    const post = state.requests.find((r) => r.method === "POST");
    expect(post).toEqual({
      method: "POST",
      url: "/api/aerie/faces",
      body: { name: "Sam", image: expect.stringMatching(/^data:image\/png;base64,/) },
    });
    expect(await screen.findByRole("article", { name: "Person Sam" })).toBeInTheDocument();
  });

  it("enrolls a person with just a name when no photo is chosen", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderFaces();
    await screen.findByRole("list", { name: "Face library" });

    await user.click(screen.getByRole("button", { name: "Add person" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "  Jo  ");
    await user.click(within(dialog).getByRole("button", { name: /Add person/ }));
    expect(await screen.findByText("Added Jo.")).toBeInTheDocument();
    expect(state.requests.find((r) => r.method === "POST")).toEqual({
      method: "POST",
      url: "/api/aerie/faces",
      body: { name: "Jo" },
    });
    expect(await screen.findByRole("article", { name: "Person Jo" })).toBeInTheDocument();
  });
});

describe("Renaming and deleting people", () => {
  it("renames a person, validates the name and surfaces server errors", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderFaces();
    await screen.findByRole("list", { name: "Face library" });

    await user.click(screen.getByRole("button", { name: "Rename Alex" }));
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByLabelText("Name");
    expect(input).toHaveValue("Alex");
    expect(within(dialog).getByText(/Renaming Alex updates how they appear/)).toBeInTheDocument();

    await user.clear(input);
    await user.click(within(dialog).getByRole("button", { name: "Save name" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter a name");
    expect(state.requests.filter((r) => r.method === "PUT")).toHaveLength(0);

    state.putStatus = 500;
    await user.type(input, "Alexandra");
    await user.click(within(dialog).getByRole("button", { name: "Save name" }));
    expect(await within(dialog).findByText("The person could not be renamed")).toBeInTheDocument();
    expect(within(dialog).getByText("rename refused")).toBeInTheDocument();

    state.putStatus = 200;
    await user.click(within(dialog).getByRole("button", { name: "Save name" }));
    await waitFor(() => expect(screen.getByText("Renamed to Alexandra.")).toBeInTheDocument());
    expect(state.requests.find((r) => r.method === "PUT")).toEqual({
      method: "PUT",
      url: "/api/aerie/faces/p1",
      body: { name: "Alexandra" },
    });
    expect(await screen.findByRole("article", { name: "Person Alexandra" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Person Alex" })).not.toBeInTheDocument();
  });

  it("names an unknown cluster through the same rename flow", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderFaces();
    await screen.findByRole("list", { name: "Face library" });

    await user.click(screen.getByRole("button", { name: "Rename Unknown" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Name this unknown cluster/)).toBeInTheDocument();
    const input = within(dialog).getByLabelText("Name");
    expect(input).toHaveValue("");
    await user.type(input, "Jordan");
    await user.click(within(dialog).getByRole("button", { name: "Save name" }));
    await waitFor(() => expect(screen.getByText("Renamed to Jordan.")).toBeInTheDocument());
    expect(state.requests.find((r) => r.method === "PUT")).toEqual({
      method: "PUT",
      url: "/api/aerie/faces/c1",
      body: { name: "Jordan" },
    });
    expect(await screen.findByRole("article", { name: "Person Jordan" })).toBeInTheDocument();
  });

  it("deletes a person after confirmation and reports failures honestly", async () => {
    const user = userEvent.setup();
    const state = makeState();
    mockApi(state);
    renderFaces();
    await screen.findByRole("list", { name: "Face library" });

    // Cancelling the confirmation keeps the person.
    await user.click(screen.getByRole("button", { name: "Delete Unknown" }));
    const pop = await findPopconfirm();
    expect(pop).toHaveTextContent("Delete Unknown?");
    clickPopconfirmButton(pop, "Cancel");
    expect(state.requests.filter((r) => r.method === "DELETE")).toHaveLength(0);

    // A failing delete leaves the card in place and shows the error.
    state.deleteStatus = 500;
    await user.click(screen.getByRole("button", { name: "Delete Unknown" }));
    await waitFor(() => {
      const open = [...document.querySelectorAll<HTMLElement>(".ant-popconfirm:not(.ant-popover-hidden)")];
      expect(open.some((p) => p.textContent?.includes("Delete Unknown?") && p.querySelectorAll("button").length > 0)).toBe(true);
    });
    const retryPop = [...document.querySelectorAll<HTMLElement>(".ant-popconfirm:not(.ant-popover-hidden)")].find((p) =>
      p.textContent?.includes("Delete Unknown?"),
    ) as HTMLElement;
    clickPopconfirmButton(retryPop, "Delete");
    expect(await screen.findByText("The person could not be deleted")).toBeInTheDocument();
    expect(screen.getByText("delete refused")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Person Unknown" })).toBeInTheDocument();

    // A successful delete removes the card and reloads the library.
    state.deleteStatus = 200;
    await user.click(screen.getByRole("button", { name: "Delete Alex" }));
    await confirmPopconfirm(user, "Delete Alex?");
    await waitFor(() => expect(screen.getByText("Deleted Alex.")).toBeInTheDocument());
    expect(state.requests.filter((r) => r.method === "DELETE").map((r) => r.url)).toEqual([
      "/api/aerie/faces/c1",
      "/api/aerie/faces/p1",
    ]);
    await waitFor(() => expect(screen.queryByRole("article", { name: "Person Alex" })).not.toBeInTheDocument());
    expect(screen.getByRole("article", { name: "Person Unknown" })).toBeInTheDocument();
    // The confirmation closes after confirming.
    await waitFor(() =>
      expect(
        [...document.querySelectorAll<HTMLElement>(".ant-popconfirm:not(.ant-popover-hidden)")].some((p) =>
          [...p.querySelectorAll("button")].some((b) => (b.textContent ?? "").trim() === "Delete"),
        ),
      ).toBe(false),
    );
  });
});
