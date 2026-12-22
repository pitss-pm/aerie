import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Login from "./Login";
import { browserNav } from "../../api";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";

function renderLogin(query = "") {
  window.history.replaceState({}, "", `/login${query}`);
  return render(<Login />);
}

async function signIn(user: ReturnType<typeof userEvent.setup>, password = "secret-token") {
  await user.type(screen.getByLabelText("Password (API token)"), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

beforeEach(() => {
  stubAntdEnvironment();
  document.title = "Aerie";
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
});

describe("Login", () => {
  it("sets the page title", () => {
    renderLogin();
    expect(document.title).toBe("Sign in - Aerie");
  });

  it("posts the trimmed user and the password to /api/login", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch(() => jsonResponse({ success: true }));
    const replace = vi.spyOn(browserNav, "replace").mockImplementation(() => {});
    renderLogin();

    const userInput = screen.getByLabelText("User");
    await user.clear(userInput);
    await user.type(userInput, "  admin  ");
    await signIn(user);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/aerie/"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/login");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(init?.body))).toEqual({ user: "admin", password: "secret-token" });
  });

  it("follows a safe next path after sign in", async () => {
    const user = userEvent.setup();
    stubFetch(() => jsonResponse({ success: true }));
    const replace = vi.spyOn(browserNav, "replace").mockImplementation(() => {});
    renderLogin(`?next=${encodeURIComponent("/aerie/#/events")}`);

    await signIn(user);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/aerie/#/events"));
  });

  const unsafeNext = ["https://evil.example/", "//evil.example/after-login", "/\\evil.example/after-login", "/login"];
  it.each(unsafeNext)("falls back to /aerie/ for the unsafe next path %s", async (next) => {
    const user = userEvent.setup();
    stubFetch(() => jsonResponse({ success: true }));
    const replace = vi.spyOn(browserNav, "replace").mockImplementation(() => {});
    renderLogin(`?next=${encodeURIComponent(next)}`);

    await signIn(user);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/aerie/"));
  });

  const failures: Array<[number, unknown, string]> = [
    [401, null, "Login failed. Check the API token."],
    [429, null, "Too many attempts. Try again in a minute."],
    [500, { message: "the node is busy" }, "the node is busy"],
  ];
  it.each(failures)("shows the message for a %i response", async (status, body, message) => {
    const user = userEvent.setup();
    stubFetch(() => jsonResponse(body, status, "Error"));
    const replace = vi.spyOn(browserNav, "replace").mockImplementation(() => {});
    renderLogin();

    await signIn(user);

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(replace).not.toHaveBeenCalled();
  });

  it("shows a message when the node cannot be reached", async () => {
    const user = userEvent.setup();
    stubFetch(() => {
      throw new Error("offline");
    });
    renderLogin();

    await signIn(user);

    expect(await screen.findByRole("alert")).toHaveTextContent("The node cannot be reached.");
  });
});
