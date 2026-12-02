/**
 * Structured JSON logger for the standalone stateless Edge Relay service.
 * Outputs NDJSON to stdout/stderr without console.log calls.
 */

export interface RelayLogger {
	debug: (meta: Record<string, unknown>, message: string) => void;
	info: (meta: Record<string, unknown>, message: string) => void;
	warn: (meta: Record<string, unknown>, message: string) => void;
	error: (meta: Record<string, unknown>, message: string) => void;
}

export function serializeRelayError(err: unknown): Record<string, unknown> {
	if (err instanceof Error) {
		return {
			name: err.name,
			message: err.message,
		};
	}
	return { message: String(err) };
}

function writeLog(
	level: "debug" | "info" | "warn" | "error",
	service: string,
	meta: Record<string, unknown>,
	message: string,
): void {
	const line = JSON.stringify({
		ts: new Date().toISOString(),
		level,
		service,
		msg: message,
		...meta,
	});
	if (level === "error" || level === "warn") {
		process.stderr.write(`${line}\n`);
		return;
	}
	process.stdout.write(`${line}\n`);
}

export function createRelayLogger(service = "cloud-relay", silent = false): RelayLogger {
	if (silent) {
		const noop = (): void => {};
		return { debug: noop, info: noop, warn: noop, error: noop };
	}
	return {
		debug: (meta, message) => writeLog("debug", service, meta, message),
		info: (meta, message) => writeLog("info", service, meta, message),
		warn: (meta, message) => writeLog("warn", service, meta, message),
		error: (meta, message) => writeLog("error", service, meta, message),
	};
}
