import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AlertsCard from "./AlertsCard";
import { makeSettings } from "./testData";
import { jsonResponse, stubAntdEnvironment, stubFetch } from "../../test/helpers";
import type { AlertSettings } from "./types";

const savedAlerts: AlertSettings = {
  email: "admin@example.com",
  host: "mail.example.com",
  port: 587,
  username: "aerie@example.com",
  from: "Aerie <aerie@example.com>",
  ca: "",
  after: 600,
  has_password: true,
};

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

describe("AlertsCard", () => {
  it("shows the saved settings and whether a password is stored", () => {
    render(<AlertsCard settings={makeSettings({ alerts: savedAlerts })} />);

    expect(screen.getByText("Email alerts")).toBeInTheDocument();
    expect(screen.getByLabelText("Admin email")).toHaveValue("admin@example.com");
    expect(screen.getByLabelText("Mail server")).toHaveValue("mail.example.com");
    expect(screen.getByLabelText("Mail user")).toHaveValue("aerie@example.com");
    expect(screen.getByLabelText("Sender")).toHaveValue("Aerie <aerie@example.com>");
    expect(screen.getByLabelText("Port")).toHaveValue("587");
    expect(screen.getByLabelText("Email after")).toHaveValue("10");
    expect(screen.getByLabelText("Server certificate")).toHaveValue("");
    expect(screen.getByLabelText("Mail password")).toHaveValue("");
    expect(screen.getByText("One is stored. Empty keeps it.")).toBeInTheDocument();
  });

  it("uses empty defaults and says the password is not stored until one is saved", () => {
    render(<AlertsCard settings={makeSettings()} />);

    expect(screen.getByLabelText("Admin email")).toHaveValue("");
    expect(screen.getByLabelText("Mail server")).toHaveValue("");
    expect(screen.getByLabelText("Mail user")).toHaveValue("");
    expect(screen.getByLabelText("Sender")).toHaveValue("");
    expect(screen.getByLabelText("Port")).toHaveValue("465");
    expect(screen.getByLabelText("Email after")).toHaveValue("5");
    expect(screen.getByText("Of the mail user.")).toBeInTheDocument();
  });

  it("saves the settings in seconds, reloads the page and clears the password field", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/settings/alerts" && init?.method === "PUT") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url}`);
    });
    const onSaved = vi.fn(async () => {});
    render(<AlertsCard settings={makeSettings({ alerts: savedAlerts })} onSaved={onSaved} />);

    const email = screen.getByLabelText("Admin email");
    await user.clear(email);
    await user.type(email, "ops@example.com");
    const host = screen.getByLabelText("Mail server");
    await user.clear(host);
    await user.type(host, "smtp.example.com");
    const port = screen.getByLabelText("Port");
    await user.clear(port);
    await user.type(port, "465");
    const minutes = screen.getByLabelText("Email after");
    await user.clear(minutes);
    await user.type(minutes, "15");
    const password = screen.getByLabelText("Mail password");
    await user.type(password, "new-secret");
    const ca = screen.getByLabelText("Server certificate");
    await user.type(ca, "CERT");

    const alerts = card("Email alerts");
    await user.click(within(alerts).getByRole("button", { name: "Save alerts" }));

    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/alerts", "PUT")).toEqual([
        {
          email: "ops@example.com",
          host: "smtp.example.com",
          port: 465,
          username: "aerie@example.com",
          from: "Aerie <aerie@example.com>",
          ca: "CERT",
          password: "new-secret",
          after: 900,
        },
      ]),
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(password).toHaveValue("");
  });

  it("falls back to port 465 and five minutes when the number fields are cleared", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/settings/alerts" && init?.method === "PUT") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url}`);
    });
    render(<AlertsCard settings={makeSettings({ alerts: savedAlerts })} onSaved={async () => {}} />);

    await user.clear(screen.getByLabelText("Port"));
    await user.clear(screen.getByLabelText("Email after"));
    await user.click(within(card("Email alerts")).getByRole("button", { name: "Save alerts" }));

    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/alerts", "PUT")).toEqual([
        {
          email: "admin@example.com",
          host: "mail.example.com",
          port: 465,
          username: "aerie@example.com",
          from: "Aerie <aerie@example.com>",
          ca: "",
          password: "",
          after: 300,
        },
      ]),
    );
  });

  it("sends a test email with the current form without saving or calling onSaved", async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch((url, init) => {
      if (url === "/api/aerie/settings/alerts/test" && init?.method === "POST") return jsonResponse({ success: true });
      throw new Error(`unexpected request ${url}`);
    });
    const onSaved = vi.fn(async () => {});
    render(<AlertsCard settings={makeSettings({ alerts: savedAlerts })} onSaved={onSaved} />);

    const email = screen.getByLabelText("Admin email");
    await user.clear(email);
    await user.type(email, "test@example.com");
    const password = screen.getByLabelText("Mail password");
    await user.type(password, "temp-secret");
    await user.click(screen.getByRole("button", { name: "Send test email" }));

    await waitFor(() =>
      expect(calls(fetchMock, "/api/aerie/settings/alerts/test", "POST")).toEqual([
        {
          email: "test@example.com",
          host: "mail.example.com",
          port: 587,
          username: "aerie@example.com",
          from: "Aerie <aerie@example.com>",
          ca: "",
          password: "temp-secret",
          after: 600,
        },
      ]),
    );
    expect(onSaved).not.toHaveBeenCalled();
    expect(calls(fetchMock, "/api/aerie/settings/alerts", "PUT")).toHaveLength(0);
    expect(await screen.findByText("Test email sent.")).toBeInTheDocument();
    expect(password).toHaveValue("temp-secret");
  });

  it("shows the server's error and keeps the typed password when saving fails", async () => {
    const user = userEvent.setup();
    stubFetch((url, init) => {
      if (url === "/api/aerie/settings/alerts" && init?.method === "PUT")
        return jsonResponse({ message: "Enter the mail password again: the server or user has changed." }, 400);
      throw new Error(`unexpected request ${url}`);
    });
    const onSaved = vi.fn(async () => {});
    render(<AlertsCard settings={makeSettings({ alerts: savedAlerts })} onSaved={onSaved} />);

    const host = screen.getByLabelText("Mail server");
    await user.clear(host);
    await user.type(host, "other.example.com");
    const password = screen.getByLabelText("Mail password");
    await user.type(password, "typed-secret");
    await user.click(within(card("Email alerts")).getByRole("button", { name: "Save alerts" }));

    expect(await screen.findByText("Enter the mail password again: the server or user has changed.")).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
    expect(password).toHaveValue("typed-secret");
  });

  it("shows the server's error when the test email fails", async () => {
    const user = userEvent.setup();
    stubFetch((url, init) => {
      if (url === "/api/aerie/settings/alerts/test" && init?.method === "POST")
        return jsonResponse({ message: "The email could not be sent: connection refused" }, 400);
      throw new Error(`unexpected request ${url}`);
    });
    render(<AlertsCard settings={makeSettings({ alerts: savedAlerts })} onSaved={async () => {}} />);

    await user.click(screen.getByRole("button", { name: "Send test email" }));
    expect(await screen.findByText("The email could not be sent: connection refused")).toBeInTheDocument();
    expect(screen.queryByText("Test email sent.")).not.toBeInTheDocument();
  });
});
