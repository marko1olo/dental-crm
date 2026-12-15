import * as fs from "node:fs";
import * as https from "node:https";
import { CANONICAL_LAN_HTTPS_PORT } from "@dental/shared";
import type { FastifyInstance } from "fastify";

export interface LanTlsServerConfig {
	readonly enabled: boolean;
	readonly certPath: string | null;
	readonly keyPath: string | null;
	readonly caPath: string | null;
	readonly host: string;
	readonly port: number;
	readonly primaryPortIsTls: boolean;
	readonly missingConfigReason: string | null;
}

export interface LanTlsServerHandle {
	readonly server: https.Server;
	readonly host: string;
	readonly port: number;
	readonly close: () => Promise<void>;
}

/**
 * Resolves LAN HTTPS/WSS listener configuration from environment variables.
 * - Activates on `:4443` (or `DENTE_LAN_HTTPS_PORT`) whenever `DENTE_LAN_TLS_CERT_PATH` and
 *   `DENTE_LAN_TLS_KEY_PATH` are configured and `DENTE_LAN_HTTPS_ENABLED !== "0"`.
 * - Preserves `:4100` HTTP in dev/loopback when TLS paths are absent or when `API_PORT !== lanHttpsPort`.
 */
export function resolveLanTlsServerConfig(options?: {
	readonly primaryHost?: string | undefined;
	readonly primaryPort?: number | undefined;
}): LanTlsServerConfig {
	const primaryHost = options?.primaryHost ?? process.env.API_HOST ?? "0.0.0.0";
	const primaryPort =
		options?.primaryPort ?? (Number(process.env.API_PORT ?? 4100) || 4100);

	const rawHttpsPort = Number(
		process.env.DENTE_LAN_HTTPS_PORT ??
			process.env.LAN_HTTPS_PORT ??
			CANONICAL_LAN_HTTPS_PORT,
	);
	const port =
		Number.isInteger(rawHttpsPort) && rawHttpsPort >= 0
			? rawHttpsPort
			: CANONICAL_LAN_HTTPS_PORT;
	const host = process.env.DENTE_LAN_HTTPS_HOST?.trim() || primaryHost;
	const certPath = process.env.DENTE_LAN_TLS_CERT_PATH?.trim() || null;
	const keyPath = process.env.DENTE_LAN_TLS_KEY_PATH?.trim() || null;
	const caPath = process.env.DENTE_LAN_CA_CERT_PATH?.trim() || null;

	const explicitlyDisabled = process.env.DENTE_LAN_HTTPS_ENABLED === "0";
	const explicitlyRequested =
		process.env.DENTE_LAN_HTTPS_ENABLED === "1" ||
		process.env.DENTE_NODE_ROLE === "server_host";

	if (explicitlyDisabled) {
		return {
			enabled: false,
			certPath,
			keyPath,
			caPath,
			host,
			port,
			primaryPortIsTls: false,
			missingConfigReason: null,
		};
	}

	if (!certPath || !keyPath) {
		return {
			enabled: false,
			certPath,
			keyPath,
			caPath,
			host,
			port,
			primaryPortIsTls: false,
			missingConfigReason: explicitlyRequested
				? "DENTE_LAN_TLS_CERT_PATH and DENTE_LAN_TLS_KEY_PATH are required for LAN HTTPS"
				: null,
		};
	}

	return {
		enabled: true,
		certPath,
		keyPath,
		caPath,
		host,
		port,
		primaryPortIsTls: port > 0 && primaryPort === port,
		missingConfigReason: null,
	};
}

const registeredTlsClosers = new WeakMap<FastifyInstance, Set<() => Promise<void>>>();

/**
 * Registers an `onClose` lifecycle hook on `app` before `ready()`/`listen()` so any
 * LAN TLS companion server attached later is closed automatically on `app.close()`.
 */
export function registerLanTlsCloseHook(app: FastifyInstance): void {
	if (registeredTlsClosers.has(app)) return;
	const closers = new Set<() => Promise<void>>();
	registeredTlsClosers.set(app, closers);
	app.addHook("onClose", async () => {
		for (const closer of [...closers]) {
			await closer();
		}
		closers.clear();
	});
}

/**
 * Starts an HTTPS + WSS (`upgrade`) listener backed by the single initialized Fastify instance.
 * Automatically binds teardown to `registerLanTlsCloseHook(app)` when registered before `ready()`.
 */
export async function startLanTlsServer(
	app: FastifyInstance,
	config: LanTlsServerConfig,
): Promise<LanTlsServerHandle> {
	if (!config.certPath || !config.keyPath) {
		throw new Error("LAN TLS certPath and keyPath are required to start HTTPS listener");
	}

	const [certPem, keyPem] = await Promise.all([
		fs.promises.readFile(config.certPath, "utf8"),
		fs.promises.readFile(config.keyPath, "utf8"),
	]);

	const httpsServer = https.createServer(
		{
			cert: certPem,
			key: keyPem,
			minVersion: "TLSv1.2",
		},
		(req, res) => {
			app.routing(req, res);
		},
	);

	httpsServer.on("upgrade", (req, socket, head) => {
		if (app.server.listenerCount("upgrade") > 0) {
			app.server.emit("upgrade", req, socket, head);
			return;
		}
		socket.destroy();
	});

	httpsServer.on("clientError", (err, socket) => {
		if (Reflect.get(err, "code") === "ECONNRESET" || !socket.writable) {
			return;
		}
		socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
	});

	await new Promise<void>((resolve, reject) => {
		const onError = (err: Error) => {
			httpsServer.removeListener("listening", onListening);
			reject(err);
		};
		const onListening = () => {
			httpsServer.removeListener("error", onError);
			resolve();
		};
		httpsServer.once("error", onError);
		httpsServer.once("listening", onListening);
		httpsServer.listen(config.port, config.host);
	});

	const addr = httpsServer.address();
	const resolvedPort =
		addr && typeof addr === "object" && "port" in addr ? addr.port : config.port;

	let closePromise: Promise<void> | null = null;
	const close = (): Promise<void> => {
		if (closePromise) return closePromise;
		closePromise = new Promise<void>((resolve, reject) => {
			if (!httpsServer.listening) {
				resolve();
				return;
			}
			if (typeof httpsServer.closeAllConnections === "function") {
				httpsServer.closeAllConnections();
			}
			httpsServer.close((err) => {
				if (err && Reflect.get(err, "code") !== "ERR_SERVER_NOT_RUNNING") {
					reject(err);
					return;
				}
				resolve();
			});
		});
		return closePromise;
	};

	const closers = registeredTlsClosers.get(app);
	if (closers) {
		closers.add(close);
	}

	return {
		server: httpsServer,
		host: config.host,
		port: resolvedPort,
		close,
	};
}
