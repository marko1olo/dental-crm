import { createHash, type KeyObject } from "node:crypto";
import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { WebSocket } from "ws";
import type { z } from "zod";
import { combineAbortSignals } from "../../lib/outboundCircuitBreaker.js";
import { encodeDcr1Frame } from "./dcr1FrameCodec.js";
import { sanitizeTunnelHeaders } from "./relaySecurity.js";
import {
	type CloudRelayConfig,
	type dcr1HeadSchema,
	FrameType,
	type InboundBinaryStream,
	RELAY_CHUNK_SIZE_BYTES,
	toTunnelHttpMethod,
	WS_HIGH_WATER_BYTES,
} from "./relayTypes.js";

export interface BinaryTunnelTransportContext {
	readonly getWs: () => WebSocket | null;
	readonly config: CloudRelayConfig;
	readonly app: FastifyInstance | undefined;
	readonly privateKey: KeyObject | undefined;
}

export async function sendBinaryFrameWithBackpressure(
	ws: WebSocket | null,
	frame: Buffer,
	signal?: AbortSignal,
): Promise<void> {
	if (signal?.aborted) {
		throw new Error("Binary tunnel send aborted");
	}
	if (!ws || ws.readyState !== WebSocket.OPEN) {
		throw new Error("Cloud relay WebSocket is not open");
	}
	await new Promise<void>((resolve, reject) => {
		let settled = false;
		const onAbort = (): void => {
			if (settled) return;
			settled = true;
			reject(new Error("Cloud relay binary send aborted"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
		ws.send(frame, { binary: true }, (err) => {
			signal?.removeEventListener("abort", onAbort);
			if (settled) return;
			settled = true;
			if (err) {
				reject(err);
				return;
			}
			resolve();
		});
	});
	if (ws.bufferedAmount > WS_HIGH_WATER_BYTES) {
		await new Promise<void>((resolve) => {
			const timer = setTimeout(resolve, 2);
			timer.unref();
		});
	}
}

export async function sendBinaryErrorResponse(
	ctx: BinaryTunnelTransportContext,
	streamId: string,
	statusCode: number,
	error: string,
	message: string,
): Promise<void> {
	const payloadBytes = Buffer.from(JSON.stringify({ error, message }), "utf8");
	const headFrame = encodeDcr1Frame(
		FrameType.RES_HEAD,
		streamId,
		0,
		Buffer.from(
			JSON.stringify({
				id: streamId,
				statusCode,
				headers: { "content-type": "application/json" },
				hasBody: true,
				ts: Date.now(),
			}),
			"utf8",
		),
		ctx.privateKey,
	);
	const chunkFrame = encodeDcr1Frame(
		FrameType.RES_CHUNK,
		streamId,
		1,
		payloadBytes,
		ctx.privateKey,
	);
	const sha256 = createHash("sha256").update(payloadBytes).digest("hex");
	const endFrame = encodeDcr1Frame(
		FrameType.RES_END,
		streamId,
		2,
		Buffer.from(JSON.stringify({ totalBytes: payloadBytes.byteLength, sha256 }), "utf8"),
		ctx.privateKey,
	);
	const ws = ctx.getWs();
	await sendBinaryFrameWithBackpressure(ws, headFrame);
	await sendBinaryFrameWithBackpressure(ws, chunkFrame);
	await sendBinaryFrameWithBackpressure(ws, endFrame);
}

export async function streamResponseFrames(
	ctx: BinaryTunnelTransportContext,
	streamId: string,
	statusCode: number,
	headers: Record<string, string>,
	bodyChunks: AsyncIterable<Uint8Array> | null,
	signal: AbortSignal,
): Promise<void> {
	const chunkSize = Math.max(
		1024,
		Math.min(ctx.config.chunkSizeBytes ?? RELAY_CHUNK_SIZE_BYTES, RELAY_CHUNK_SIZE_BYTES),
	);
	let seq = 0;
	const headFrame = encodeDcr1Frame(
		FrameType.RES_HEAD,
		streamId,
		seq++,
		Buffer.from(
			JSON.stringify({
				id: streamId,
				statusCode,
				headers,
				hasBody: Boolean(bodyChunks),
				ts: Date.now(),
			}),
			"utf8",
		),
		ctx.privateKey,
	);
	await sendBinaryFrameWithBackpressure(ctx.getWs(), headFrame, signal);

	const hasher = createHash("sha256");
	let totalBytes = 0;

	if (bodyChunks) {
		for await (const rawChunk of bodyChunks) {
			if (signal.aborted) break;
			const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
			let offset = 0;
			while (offset < chunk.byteLength) {
				const end = Math.min(offset + chunkSize, chunk.byteLength);
				const slice = chunk.subarray(offset, end);
				hasher.update(slice);
				totalBytes += slice.byteLength;
				const chunkFrame = encodeDcr1Frame(
					FrameType.RES_CHUNK,
					streamId,
					seq++,
					slice,
					ctx.privateKey,
				);
				await sendBinaryFrameWithBackpressure(ctx.getWs(), chunkFrame, signal);
				offset = end;
			}
		}
	}

	const sha256 = hasher.digest("hex");
	const endFrame = encodeDcr1Frame(
		FrameType.RES_END,
		streamId,
		seq,
		Buffer.from(JSON.stringify({ totalBytes, sha256 }), "utf8"),
		ctx.privateKey,
	);
	await sendBinaryFrameWithBackpressure(ctx.getWs(), endFrame, signal);
}

export function resolveLocalHttpBaseUrl(
	app: FastifyInstance | undefined,
	config: CloudRelayConfig,
): string | null {
	const addr = app?.server?.address();
	if (addr && typeof addr === "object") {
		const host =
			addr.address === "::" || addr.address === "0.0.0.0" ? "127.0.0.1" : addr.address;
		return `http://${host}:${addr.port}`;
	}
	if (!app) {
		const defaultPort = process.env.API_PORT || process.env.PORT || "4100";
		return config.localBaseUrl || `http://127.0.0.1:${defaultPort}`;
	}
	return null;
}

export async function executeBinaryTunnelRequest(
	ctx: BinaryTunnelTransportContext,
	head: z.infer<typeof dcr1HeadSchema>,
	entry: InboundBinaryStream,
): Promise<void> {
	const injectMethod = toTunnelHttpMethod(head.method);
	if (!injectMethod) {
		await sendBinaryErrorResponse(
			ctx,
			head.id,
			405,
			"MethodNotAllowed",
			`Неподдерживаемый HTTP-метод туннеля: ${head.method}`,
		);
		return;
	}

	const sanitizedHeaders = sanitizeTunnelHeaders(head.headers);
	const timeoutMs = ctx.config.requestTimeoutMs ?? 60_000;
	const { signal: combinedSignal, cleanup: cleanupAbort } = combineAbortSignals(
		timeoutMs,
		entry.controller.signal,
	);
	const localBase = resolveLocalHttpBaseUrl(ctx.app, ctx.config);

	try {
		if (localBase) {
			const targetUrl = new URL(head.url, localBase);
			const requester = targetUrl.protocol === "https:" ? https.request : http.request;
			const upstreamRes = await new Promise<http.IncomingMessage>((resolve, reject) => {
				const clientReq = requester(
					targetUrl,
					{
						method: injectMethod,
						headers: sanitizedHeaders,
						signal: combinedSignal,
					},
					(res) => resolve(res),
				);
				clientReq.on("error", reject);
				if (head.hasBody && injectMethod !== "GET") {
					entry.bodyStream.pipe(clientReq);
					entry.bodyStream.on("error", (streamErr) => {
						clientReq.destroy(streamErr);
					});
				} else {
					clientReq.end();
				}
			});

			const responseHeaders: Record<string, string> = {};
			for (const [key, val] of Object.entries(upstreamRes.headers)) {
				if (val !== undefined) {
					responseHeaders[key] = Array.isArray(val) ? val.join(", ") : val;
				}
			}
			await streamResponseFrames(
				ctx,
				head.id,
				upstreamRes.statusCode ?? 200,
				responseHeaders,
				upstreamRes,
				combinedSignal,
			);
			return;
		}

		if (ctx.app) {
			const res = await ctx.app.inject({
				method: injectMethod,
				url: head.url,
				headers: sanitizedHeaders,
				...(head.hasBody ? { payload: entry.bodyStream } : {}),
			});
			const responseHeaders: Record<string, string> = {};
			for (const [k, v] of Object.entries(res.headers)) {
				if (v !== undefined) {
					responseHeaders[k] = Array.isArray(v) ? v.join(", ") : String(v);
				}
			}
			const raw = res.rawPayload;
			const bodyIterable = raw.byteLength > 0 ? Readable.from([raw]) : null;
			await streamResponseFrames(
				ctx,
				head.id,
				res.statusCode,
				responseHeaders,
				bodyIterable,
				combinedSignal,
			);
		}
	} catch (err: unknown) {
		if (entry.integrityFailed) {
			return;
		}
		const errorMsg = err instanceof Error ? err.message : String(err);
		await sendBinaryErrorResponse(
			ctx,
			head.id,
			502,
			"LocalExecutionError",
			`Ошибка обработки запроса локальным Fastify: ${errorMsg}`,
		);
	} finally {
		cleanupAbort();
	}
}
