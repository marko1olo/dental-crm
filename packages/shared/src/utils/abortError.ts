/**
 * SSOT helper for detecting aborted/cancelled fetch and async operations.
 */
export interface IsAbortErrorOptions {
	/**
	 * When true, also treats errors whose message contains "aborted" (case-insensitive)
	 * as abort errors. Use only for HTTP/SSE transport layers (e.g. Node/undici),
	 * NOT as a default in UI handlers where a domain error like "Transaction aborted" must surface.
	 */
	readonly matchMessage?: boolean | undefined;
}

export function isAbortError(
	error: unknown,
	signal?: AbortSignal | undefined,
	options?: IsAbortErrorOptions | undefined,
): boolean {
	if (signal?.aborted === true) {
		return true;
	}
	if (typeof DOMException !== "undefined" && error instanceof DOMException) {
		return error.name === "AbortError";
	}
	if (error instanceof Error) {
		if (error.name === "AbortError" || error.name === "CanceledError") {
			return true;
		}
		if (options?.matchMessage === true && error.message.toLowerCase().includes("aborted")) {
			return true;
		}
		return false;
	}
	if (typeof error === "object" && error !== null) {
		if ("name" in error && (error.name === "AbortError" || error.name === "CanceledError")) {
			return true;
		}
		if (
			options?.matchMessage === true &&
			"message" in error &&
			typeof error.message === "string" &&
			error.message.toLowerCase().includes("aborted")
		) {
			return true;
		}
	}
	return false;
}
