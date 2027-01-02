import { createHash, timingSafeEqual, verify, type KeyObject } from "node:crypto";
import { PassThrough } from "node:stream";
import type { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { safeLogError } from "../../observability/logger.js";
import {
	type BinaryTunnelTransportContext,
	executeBinaryTunnelRequest,
	sendBinaryErrorResponse,
} from "./binaryTunnelExecutor.js";
import { decodeDcr1Frame } from "./dcr1FrameCodec.js";
import { isRouteAllowedForTunnel } from "./relaySecurity.js";
import {
	dcr1EndSchema,
	dcr1HeadSchema,
	FRAME_FLAG_ED25519_SIGNED,
	FrameType,
	type InboundBinaryStream,
	RELAY_CHUNK_SIZE_BYTES,
	type RelayLogLike,
} from "./relayTypes.js";

export interface Dcr1FrameDispatchContext extends BinaryTunnelTransportContext {
	readonly relayPublicKey: KeyObject | undefined;
	readonly inboundStreams: BoundedTtlMap<string, InboundBinaryStream>;
	readonly setLastError: (msg: string) => void;
	readonly log: () => RelayLogLike;
}

export async function handleInboundBinaryFrame(
	ctx: Dcr1FrameDispatchContext,
	rawBuf: Buffer,
): Promise<void> {
	const decoded = decodeDcr1Frame(rawBuf);
	if (!decoded.ok) {
		ctx.log().warn({ reason: decoded.reason }, "Dropped malformed DCR1 frame");
		return;
	}

	const isSigned = (decoded.flags & FRAME_FLAG_ED25519_SIGNED) !== 0;
	const requireSig = Boolean(ctx.config.requireSignedBinaryFrames || ctx.relayPublicKey);
	if (requireSig && (!isSigned || !ctx.relayPublicKey)) {
		ctx.setLastError("SECURITY_ERROR: Missing Ed25519 signature or verification key");
		await sendBinaryErrorResponse(
			ctx,
			decoded.streamId,
			401,
			"InvalidFrameSignature",
			"Подпись Ed25519 кадра отсутствует или не задан публичный ключ релея.",
		);
		return;
	}
	if (isSigned && ctx.relayPublicKey) {
		const valid = verify(null, decoded.signedInput, ctx.relayPublicKey, decoded.signature);
		if (!valid) {
			ctx.setLastError("SECURITY_ERROR: Invalid Ed25519 frame signature");
			const existing = ctx.inboundStreams.get(decoded.streamId);
			if (existing && !existing.completed) {
				existing.completed = true;
				existing.controller.abort(new Error("Invalid Ed25519 frame signature"));
				existing.bodyStream.destroy();
				ctx.inboundStreams.delete(decoded.streamId);
			}
			await sendBinaryErrorResponse(
				ctx,
				decoded.streamId,
				401,
				"InvalidFrameSignature",
				"Нарушена подпись Ed25519 входящего кадра облачного релея.",
			);
			return;
		}
	}

	if (decoded.frameType === FrameType.REQ_HEAD) {
		let headJson: unknown;
		try {
			headJson = JSON.parse(decoded.payload.toString("utf8"));
		} catch (err: unknown) {
			ctx.log().warn({ err: safeLogError(err) }, "Malformed JSON in DCR1 REQ_HEAD");
			return;
		}
		const parsedHead = dcr1HeadSchema.safeParse(headJson);
		if (!parsedHead.success) {
			await sendBinaryErrorResponse(
				ctx,
				decoded.streamId,
				400,
				"InvalidRequestHead",
				"Некорректный заголовок туннельного запроса.",
			);
			return;
		}
		const head = parsedHead.data;
		if (head.clinicId !== ctx.config.clinicId) {
			await sendBinaryErrorResponse(
				ctx,
				decoded.streamId,
				403,
				"ForbiddenTunnelClinic",
				"Идентификатор клиники в запросе туннеля не совпадает с текущей клиникой.",
			);
			return;
		}
		if (!isRouteAllowedForTunnel(head.url)) {
			await sendBinaryErrorResponse(
				ctx,
				decoded.streamId,
				403,
				"ForbiddenTunnelRoute",
				"Запрошенный маршрут не входит в список разрешённых для облачного туннеля.",
			);
			return;
		}

		const bodyStream = new PassThrough({ highWaterMark: 4 * RELAY_CHUNK_SIZE_BYTES });
		bodyStream.on("error", (streamErr: Error) => {
			ctx.log().warn(
				{ streamId: decoded.streamId, err: safeLogError(streamErr) },
				"Inbound relay PassThrough stream error",
			);
		});
		const controller = new AbortController();
		const entry: InboundBinaryStream = {
			streamId: decoded.streamId,
			bodyStream,
			controller,
			expectedSeq: 1,
			bytesReceived: 0,
			bodyHasher: createHash("sha256"),
			completed: false,
		};
		ctx.inboundStreams.set(decoded.streamId, entry);
		if (!head.hasBody) {
			bodyStream.end();
		}

		void executeBinaryTunnelRequest(ctx, head, entry).catch((err: unknown) => {
			ctx.log().warn(
				{ streamId: decoded.streamId, err: safeLogError(err) },
				"Binary tunnel request failed",
			);
		});
		return;
	}

	const active = ctx.inboundStreams.get(decoded.streamId);
	if (!active || active.completed) return;

	if (decoded.seq !== active.expectedSeq) {
		active.completed = true;
		active.controller.abort(new Error("Out-of-order DCR1 chunk"));
		active.bodyStream.destroy();
		ctx.inboundStreams.delete(decoded.streamId);
		return;
	}
	active.expectedSeq++;

	if (decoded.frameType === FrameType.REQ_CHUNK) {
		if (decoded.payload.byteLength > 0) {
			active.bytesReceived += decoded.payload.byteLength;
			active.bodyHasher.update(decoded.payload);
		}
		if (decoded.payload.byteLength > 0 && !active.bodyStream.destroyed) {
			const ok = active.bodyStream.write(decoded.payload);
			const wsRef = ctx.getWs();
			if (!ok && wsRef) {
				wsRef.pause();
				active.bodyStream.once("drain", () => {
					if (wsRef.readyState === wsRef.OPEN) {
						wsRef.resume();
					}
				});
			}
		}
		return;
	}

	if (decoded.frameType === FrameType.REQ_END) {
		let endJson: unknown;
		try {
			endJson = JSON.parse(decoded.payload.toString("utf8"));
		} catch (err: unknown) {
			ctx.log().warn({ err: safeLogError(err) }, "Malformed JSON in DCR1 REQ_END");
			active.bodyStream.destroy();
			return;
		}
		const parsedEnd = dcr1EndSchema.safeParse(endJson);
		if (!parsedEnd.success) {
			active.completed = true;
			active.integrityFailed = true;
			ctx.inboundStreams.delete(decoded.streamId);
			const schemaErr = new Error("Invalid REQ_END schema");
			active.controller.abort(schemaErr);
			active.bodyStream.destroy(schemaErr);
			await sendBinaryErrorResponse(
				ctx,
				decoded.streamId,
				400,
				"StreamIntegrityMismatch",
				"Некорректная контрольная метаинформация REQ_END потока.",
			);
			return;
		}
		const actualSha256 = active.bodyHasher.digest("hex");
		const expectedSha256 = parsedEnd.data.sha256.toLowerCase();
		const actualBuf = Buffer.from(actualSha256, "utf8");
		const expectedBuf = Buffer.from(expectedSha256, "utf8");
		const shaMatches =
			actualBuf.byteLength === expectedBuf.byteLength &&
			timingSafeEqual(actualBuf, expectedBuf);
		if (parsedEnd.data.totalBytes !== active.bytesReceived || !shaMatches) {
			ctx.log().warn(
				{
					streamId: decoded.streamId,
					expectedBytes: parsedEnd.data.totalBytes,
					actualBytes: active.bytesReceived,
				},
				"Rejected DCR1 REQ_END integrity mismatch (bytes or SHA-256)",
			);
			active.completed = true;
			active.integrityFailed = true;
			ctx.inboundStreams.delete(decoded.streamId);
			const integrityErr = new Error("Stream integrity verification failed on REQ_END");
			active.controller.abort(integrityErr);
			active.bodyStream.destroy(integrityErr);
			await sendBinaryErrorResponse(
				ctx,
				decoded.streamId,
				400,
				"StreamIntegrityMismatch",
				"Нарушена целостность переданного тела запроса (размер или SHA-256 не совпали).",
			);
			return;
		}
		active.completed = true;
		active.bodyStream.end();
		ctx.inboundStreams.delete(decoded.streamId);
		return;
	}

	if (decoded.frameType === FrameType.STREAM_ABORT) {
		active.completed = true;
		active.controller.abort(new Error("Stream aborted by cloud relay"));
		active.bodyStream.destroy();
		ctx.inboundStreams.delete(decoded.streamId);
	}
}
