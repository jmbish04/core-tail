/**
 * Safe fetch wrapper for API calls.
 * The session cookie carries the sign-in; a 401 sends the visitor to the
 * passcode page. Provides safe JSON parsing with descriptive errors.
 */
export async function apiFetch<T = any>(
  url: string,
  options?: RequestInit
): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(url, options);
  if (res.status === 401) {
    window.location.assign(
      `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
    );
  }
  const text = await res.text();

  let data: T;
  try {
    data = JSON.parse(text);
  } catch (err: any) {
    throw new Error(
      `JSON Parse Error on ${url}: ${err.message}. Raw response (first 500 chars): ${text.slice(0, 500)}`
    );
  }

  return { ok: res.ok, status: res.status, data };
}
