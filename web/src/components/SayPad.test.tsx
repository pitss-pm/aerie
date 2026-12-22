import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SayPad, { clearSayStatus } from "./SayPad";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../test/helpers";

const ready = { available: true, voices: ["en", "hi"], max_length: 300 };

beforeEach(() => {
  stubAntdEnvironment();
  clearSayStatus();
});

afterEach(() => {
  cleanup();
  clearSayStatus();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openPad(user: ReturnType<typeof userEvent.setup>) {
  render(<SayPad camera="front" title="Front" />);
  await user.click(screen.getByRole("button", { name: "Speak through Front" }));
  return screen.findByLabelText("Text for Front");
}

describe("SayPad", () => {
  it("posts the text and the chosen voice to the camera when Speak is pressed", async () => {
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/say" && (!init || init.method === "GET")) return jsonResponse(ready);
      if (url === "/api/aerie/say/front" && init?.method === "POST") return jsonResponse({});
      return jsonResponse({ message: "Not Found" }, 404, "Not Found");
    });
    const user = userEvent.setup();
    const box = await openPad(user);

    await user.type(box, "Hello there");
    await user.click(screen.getByRole("combobox", { name: "Voice" }));
    const hindi = (await screen.findAllByText("Hindi")).find((el) => el.closest(".ant-select-item-option"));
    if (!hindi) throw new Error("Hindi option not found");
    await user.click(hindi);
    await user.click(screen.getByRole("button", { name: "Speak" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Sent to the camera."));
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(post?.[0]).toBe("/api/aerie/say/front");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ text: "Hello there", voice: "hi" });
  });

  it("shows the server's error message when speaking fails", async () => {
    stubFetch((url, init) => {
      if (url === "/api/aerie/say" && (!init || init.method === "GET")) return jsonResponse(ready);
      if (url === "/api/aerie/say/front" && init?.method === "POST")
        return jsonResponse({ message: "The camera did not take the sound." }, 500, "Internal Server Error");
      return jsonResponse({ message: "Not Found" }, 404, "Not Found");
    });
    const user = userEvent.setup();
    const box = await openPad(user);

    await user.type(box, "Hello");
    await user.click(screen.getByRole("button", { name: "Speak" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("The camera did not take the sound."));
  });

  it("says so when the server cannot make speech", async () => {
    stubFetch((url) => {
      if (url === "/api/aerie/say") return jsonResponse({ available: false, voices: [], max_length: 0 });
      return jsonResponse({ message: "Not Found" }, 404, "Not Found");
    });
    const user = userEvent.setup();
    render(<SayPad camera="front" title="Front" />);
    await user.click(screen.getByRole("button", { name: "Speak through Front" }));

    expect(await screen.findByText(/This server cannot make speech/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Text for Front")).toBeNull();
    expect(screen.queryByRole("button", { name: "Speak" })).toBeNull();
  });
});
