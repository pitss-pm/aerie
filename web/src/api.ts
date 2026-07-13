// The node's JSON API.

export async function apiWithMeta<T>(
  path: string,
  init?: RequestInit,
): Promise<{ data: T; headers?: Headers }> {
  const r = await fetch(path, init);
  if (r.status === 401) {
    location.href = "/login";
    throw new Error("Signed out");
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(data?.message || r.statusText);
  return { data: data as T, headers: r.headers };
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  return (await apiWithMeta<T>(path, init)).data;
}
