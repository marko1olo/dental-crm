/**
 * SSOT helper for detecting aborted/cancelled fetch and async operations.
 */
export function isAbortError(
	error: unknown,
	signal?: AbortSignal | undefined,
): boolean {
	if (signal?.aborted === true) {
		return true;
	}
	if (typeof DOMException !== "undefined" && error instanceof DOMException) {
		return error.name === "AbortError";
	}
	if (error instanceof Error) {
		return error.name === "AbortError" || error.name === "CanceledError";
	}
	if (typeof error === "object" && error !== null && "name" in error) {
		return error.name === "AbortError" || error.name === "CanceledError";
	}
	return false;
}
