// The node's JSON API.

// browserNav is the one place the UI changes the browser location for sign in,
// so tests can observe redirects without a real navigation.
export const browserNav = {
  go(url: string) {
    if (typeof window !== "undefined") window.location.href = url;
  },
};

let redirecting = false;

// loginUrl keeps the page the user was on so the login page can return there.
export function loginUrl(next?: string): string {
  const here =
    typeof window !== "undefined"
      ? window.location.pathname + window.location.search + window.location.hash
      : "";
  const target = next ?? here;
  if (!target || target.startsWith("/login")) return "/login";
  return `/login?next=${encodeURIComponent(target)}`;
}

// redirectToLogin sends the browser to /login once, even when several requests
// on the page fail with 401 at the same time.
export function redirectToLogin(next?: string) {
  if (typeof window === "undefined" || redirecting) return;
  if (window.location.pathname === "/login") return;
  redirecting = true;
  browserNav.go(loginUrl(next));
}

export async function apiWithMeta<T>(
  path: string,
  init?: RequestInit,
): Promise<{ data: T; headers?: Headers }> {
  const r = await fetch(path, init);
  if (r.status === 401) {
    redirectToLogin();
    throw new Error("Signed out");
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(data?.message || r.statusText);
  return { data: data as T, headers: r.headers };
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  return (await apiWithMeta<T>(path, init)).data;
}
