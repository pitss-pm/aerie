// Small JSON client for the settings API. Unlike api(), it keeps the HTTP
// status so callers can tell a "still listing" 503 from a real failure.
import { redirectToLogin } from "../../api";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function request<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const r = await fetch(url, init);
  if (r.status === 401) {
    // Same seam as the rest of the shell: one redirect that keeps the
    // current page (including its Settings hash) as ?next=.
    redirectToLogin();
    throw new ApiError("Signed out", 401);
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    const message = data && typeof data === "object" && "message" in data ? String((data as { message?: unknown }).message) : "";
    throw new ApiError(message || "Something went wrong", r.status);
  }
  return data as T;
}
