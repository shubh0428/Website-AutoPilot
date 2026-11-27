export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortError());
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new AbortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export class AbortError extends Error {
  constructor(message = "Stopped by the kill switch") {
    super(message);
    this.name = "AbortError";
  }
}

/** Network errors are the only ones retried (spec section 22). */
export class RetryableError extends Error {
  override name = "RetryableError";
}
