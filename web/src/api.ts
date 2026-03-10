// The node's JSON API.

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init);
  if (r.status === 401) {
    location.href = "/login";
    throw new Error("Signed out");
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(data?.message || r.statusText);
  return data as T;
}
