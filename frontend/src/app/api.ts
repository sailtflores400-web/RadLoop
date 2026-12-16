export async function api<T = unknown>(
  path: string,
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  const csrf = document.cookie
    .split("; ")
    .find((s) => s.startsWith("csrf_token="))
    ?.slice(11);
  const r = await fetch("/api/v1/" + path, {
    signal,
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: body
      ? {
          "X-CSRF-Token": csrf || "",
          ...(!(body instanceof URLSearchParams)
            ? { "Content-Type": "application/json" }
            : {}),
        }
      : {},
    body:
      body instanceof URLSearchParams
        ? body
        : body
          ? JSON.stringify(body)
          : undefined,
  });
  if (!r.ok) throw r.status;
  return r.status === 204 ? (undefined as T) : r.json();
}
