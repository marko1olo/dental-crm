import type { FastifyInstance } from "fastify";
import { combineAbortSignals } from "../../lib/outboundCircuitBreaker.js";
import { isRouteAllowedForTunnel, sanitizeTunnelHeaders } from "./relaySecurity.js";
import {
	type CloudRelayConfig,
	type RelayOutboundMessage,
	toTunnelHttpMethod,
	type TunnelHttpMethod,
	type TunnelRequestPayload,
} from "./relayTypes.js";

export interface JsonTunnelExecutorContext {
	readonly config: CloudRelayConfig;
	readonly app: FastifyInstance | undefined;
	readonly sendMessage: (msg: RelayOutboundMessage) => void;
}

export async function processJsonTunnelRequest(
	ctx: JsonTunnelExecutorContext,
	req: TunnelRequestPayload,
): Promise<void> {
	if (req.clinicId !== ctx.config.clinicId) {
		ctx.sendMessage({
			type: "HTTP_RESPONSE",
			id: req.id,
			statusCode: 403,
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				error: "ForbiddenTunnelClinic",
				message: "Идентификатор клиники в запросе туннеля не совпадает с текущей клиникой.",
			}),
		});
		return;
	}

	if (!isRouteAllowedForTunnel(req.url)) {
		ctx.sendMessage({
			type: "HTTP_RESPONSE",
			id: req.id,
			statusCode: 403,
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				error: "ForbiddenTunnelRoute",
				message: "Доступ через туннель разрешен только к порталу зуботехнической лаборатории.",
			}),
		});
		return;
	}

	const sanitizedHeaders = sanitizeTunnelHeaders(req.headers ?? {});

	try {
		let statusCode = 500;
		let responseHeaders: Record<string, string> = { "content-type": "application/json" };
		let responseBody: string | null = null;
		let isBase64 = false;

		if (ctx.app) {
			const injectMethod = toTunnelHttpMethod(req.method);
			if (!injectMethod) {
				ctx.sendMessage({
					type: "HTTP_RESPONSE",
					id: req.id,
					statusCode: 405,
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						error: "MethodNotAllowed",
						message: `Неподдерживаемый HTTP-метод туннеля: ${req.method}`,
					}),
				});
				return;
			}
			const injectOptions: {
				method: TunnelHttpMethod;
				url: string;
				headers?: Record<string, string>;
				payload?: string | Buffer;
			} = {
				method: injectMethod,
				url: req.url,
				headers: sanitizedHeaders,
			};

			if (req.body) {
				injectOptions.payload = req.isBase64 ? Buffer.from(req.body, "base64") : req.body;
			}

			const res = await ctx.app.inject(injectOptions);
			statusCode = res.statusCode;

			for (const [k, v] of Object.entries(res.headers)) {
				if (v !== undefined) {
					responseHeaders[k] = Array.isArray(v) ? v.join(", ") : String(v);
				}
			}

			const contentType = String(res.headers["content-type"] ?? "");
			if (
				contentType.includes("image/") ||
				contentType.includes("octet-stream") ||
				contentType.includes("model/") ||
				contentType.includes("application/pdf")
			) {
				responseBody = res.rawPayload.toString("base64");
				isBase64 = true;
			} else {
				responseBody = res.body;
			}
		} else {
			const defaultPort = process.env.API_PORT || process.env.PORT || "4100";
			const targetUrl = new URL(
				req.url,
				ctx.config.localBaseUrl || `http://127.0.0.1:${defaultPort}`,
			).toString();
			const { signal: timeoutSignal, cleanup: cleanupTimeout } = combineAbortSignals(
				ctx.config.requestTimeoutMs ?? 30_000,
			);
			const requestBody =
				req.body && req.method !== "GET" && req.method !== "HEAD"
					? req.isBase64
						? Buffer.from(req.body, "base64")
						: req.body
					: undefined;

			try {
				const res = await fetch(targetUrl, {
					method: req.method,
					headers: sanitizedHeaders,
					signal: timeoutSignal,
					...(requestBody !== undefined ? { body: requestBody } : {}),
				});
				statusCode = res.status;

				responseHeaders = {};
				res.headers.forEach((val, key) => {
					responseHeaders[key] = val;
				});

				const contentType = res.headers.get("content-type") || "";
				if (
					contentType.includes("image/") ||
					contentType.includes("octet-stream") ||
					contentType.includes("model/")
				) {
					const arrayBuffer = await res.arrayBuffer();
					responseBody = Buffer.from(arrayBuffer).toString("base64");
					isBase64 = true;
				} else {
					responseBody = await res.text();
				}
			} finally {
				cleanupTimeout();
			}
		}

		ctx.sendMessage({
			type: "HTTP_RESPONSE",
			id: req.id,
			statusCode,
			headers: responseHeaders,
			body: responseBody,
			isBase64,
		});
	} catch (err: unknown) {
		const errorMsg = err instanceof Error ? err.message : String(err);
		ctx.sendMessage({
			type: "HTTP_RESPONSE",
			id: req.id,
			statusCode: 502,
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				error: "LocalExecutionError",
				message: `Ошибка обработки запроса локальным Fastify: ${errorMsg}`,
			}),
		});
	}
}
