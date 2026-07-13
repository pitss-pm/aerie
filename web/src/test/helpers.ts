// Shared mocks for the unit tests: fetch answers and what Ant Design needs in jsdom.
import { vi } from "vitest";

// jsonResponse is what api() expects from fetch: a status, ok, headers and
// json(). Headers are read by the events pager for X-Total-Count.
export function jsonResponse(
  body: unknown,
  status = 200,
  statusText = "OK",
  headers: Record<string, string> = {},
): Response {
  const map: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) map[k.toLowerCase()] = v;
  const hs = { get: (name: string) => map[name.toLowerCase()] ?? null };
  return {
    status,
    ok: status >= 200 && status < 300,
    statusText,
    headers: hs,
    json: async () => body,
  } as unknown as Response;
}

// stubFetch installs a fetch whose answer is picked per URL and method.
export function stubFetch(answer: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return answer(url, init);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// stubAntdEnvironment fills in what jsdom lacks and Ant Design touches.
export function stubAntdEnvironment() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  // jsdom cannot compute pseudo-element styles; Ant Design only needs the element's.
  const computed = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element) => computed(element));
  // jsdom has no media playback; the player hooks call these on the video element.
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
}
