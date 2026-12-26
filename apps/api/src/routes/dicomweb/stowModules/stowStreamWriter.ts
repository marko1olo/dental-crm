import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { stripMultipartWrapperFromBuffer } from "../../dicomwebHelpers.js";

const stowJsonBodySchema = z
	.object({
		fileBase64: z.string().optional(),
		data: z.array(z.number()).optional(),
	})
	.passthrough();

export class DicomPayloadTooLargeError extends Error {
	readonly statusCode = 413;
	constructor(message: string) {
		super(message);
		this.name = "DicomPayloadTooLargeError";
	}
}

async function writeSyncBufferPayload(targetPath: string, buf: Buffer, maxBytes: number): Promise<number> {
	if (buf.length > maxBytes) {
		throw new DicomPayloadTooLargeError(`Размер файла превышает лимит ${Math.round(maxBytes / (1024 * 1024))} МБ`);
	}
	await fs.writeFile(targetPath, buf);
	return buf.length;
}

export interface StowStreamRequestLike {
	readonly headers: Pick<FastifyRequest["headers"], "content-type">;
	readonly body: unknown;
	readonly raw: NodeJS.ReadableStream;
	readonly log: {
		debug: (obj: unknown, msg?: string) => void;
	};
}

export async function streamDicomPayloadToDisk(
	request: StowStreamRequestLike,
	targetPath: string,
	maxBytes = 2 * 1024 * 1024 * 1024,
): Promise<{ bytesWritten: number }> {
	await fs.mkdir(path.dirname(targetPath), { recursive: true });
	const contentType = String(request.headers["content-type"] || "");
	const isMultipart = contentType.includes("multipart");

	if (Buffer.isBuffer(request.body)) {
		const buf = isMultipart ? stripMultipartWrapperFromBuffer(request.body) : request.body;
		return { bytesWritten: await writeSyncBufferPayload(targetPath, buf, maxBytes) };
	}
	const parsedBody = stowJsonBodySchema.safeParse(request.body);
	if (parsedBody.success) {
		const bodyObj = parsedBody.data;
		if (typeof bodyObj.fileBase64 === "string") {
			const b64 = bodyObj.fileBase64.replace(/^data:.*?;base64,/u, "");
			const estimatedDecodedBytes = Math.ceil((b64.length * 3) / 4);
			if (estimatedDecodedBytes > maxBytes) {
				throw new DicomPayloadTooLargeError(`Размер файла превышает лимит ${Math.round(maxBytes / (1024 * 1024))} МБ`);
			}
			return { bytesWritten: await writeSyncBufferPayload(targetPath, Buffer.from(b64, "base64"), maxBytes) };
		}
		if (Array.isArray(bodyObj.data)) {
			return { bytesWritten: await writeSyncBufferPayload(targetPath, Buffer.from(bodyObj.data), maxBytes) };
		}
	}

	const isStreamLike = (val: unknown): val is NodeJS.ReadableStream =>
		val !== null && typeof val === "object" && "pipe" in val && typeof val.pipe === "function";

	const sourceStream = isStreamLike(request.body)
		? request.body
		: request.raw;

	const writeStream = createWriteStream(targetPath);
	let bytesWritten = 0;

	if (!isMultipart) {
		const sizeLimiter = new Transform({
			transform(chunk: Buffer, _encoding, cb) {
				bytesWritten += chunk.length;
				if (bytesWritten > maxBytes) return cb(new DicomPayloadTooLargeError(`Лимит ${Math.round(maxBytes / (1024 * 1024))} МБ`));
				cb(null, chunk);
			},
		});
		try {
			await pipeline(sourceStream, sizeLimiter, writeStream);
		} catch (err) {
			try {
				await fs.unlink(targetPath);
			} catch (unlinkErr) {
				request.log.debug({ err: unlinkErr, targetPath }, "Best-effort DICOM stream temp unlink failed");
			}
			throw err;
		}
		return { bytesWritten };
	}

	const MAX_PART_HEADER_BYTES = 64 * 1024;
	let headersStripped = false;
	let headerBuffer: Buffer = Buffer.alloc(0);
	const multipartStripper = new Transform({
		transform(chunk: Buffer, _encoding, cb) {
			bytesWritten += chunk.length;
			if (bytesWritten > maxBytes) return cb(new DicomPayloadTooLargeError(`Лимит ${Math.round(maxBytes / (1024 * 1024))} МБ`));
			if (!headersStripped) {
				const remainingForHeader = MAX_PART_HEADER_BYTES + 4 - headerBuffer.length;
				const headProbeChunk =
					chunk.length > remainingForHeader
						? chunk.subarray(0, Math.max(0, remainingForHeader))
						: chunk;
				const combinedHead =
					headerBuffer.length === 0
						? headProbeChunk
						: Buffer.concat([headerBuffer, headProbeChunk]);
				const endCrLf = combinedHead.indexOf("\r\n\r\n");
				const endLf = combinedHead.indexOf("\n\n");
				const hasCrLf = endCrLf !== -1 && (endLf === -1 || endCrLf <= endLf);
				const headerEnd = hasCrLf ? endCrLf : endLf;
				const delimLen = hasCrLf ? 4 : 2;
				if (headerEnd !== -1 && headerEnd <= MAX_PART_HEADER_BYTES) {
					headersStripped = true;
					const offsetInChunk = headerEnd + delimLen - headerBuffer.length;
					const payload = chunk.subarray(Math.max(0, offsetInChunk));
					headerBuffer = Buffer.alloc(0);
					return payload.length > 0 ? cb(null, payload) : cb();
				}
				if (headerBuffer.length + chunk.length > MAX_PART_HEADER_BYTES) {
					return cb(new Error("Заголовки multipart-части превысили лимит 64 КБ"));
				}
				headerBuffer = combinedHead;
				return cb();
			}
			cb(null, chunk);
		},
	});

	try {
		await pipeline(sourceStream, multipartStripper, writeStream);
	} catch (err) {
		try {
			await fs.unlink(targetPath);
		} catch (unlinkErr) {
			request.log.debug({ err: unlinkErr, targetPath }, "Best-effort multipart DICOM temp unlink failed");
		}
		throw err;
	}

	try {
		const stat = await fs.stat(targetPath);
		if (stat.size > 256) {
			const tailSize = Math.min(stat.size, 1024);
			const tailBuf = Buffer.alloc(tailSize);
			const fd = await fs.open(targetPath, "r+");
			try {
				await fd.read(tailBuf, 0, tailSize, stat.size - tailSize);
				let lastBoundary = tailBuf.lastIndexOf("\r\n--");
				if (lastBoundary === -1) {
					lastBoundary = tailBuf.lastIndexOf("\n--");
				}
				if (lastBoundary !== -1) await fd.truncate(stat.size - (tailSize - lastBoundary));
			} finally {
				await fd.close();
			}
		}
	} catch (boundaryErr) {
		request.log.debug({ err: boundaryErr, targetPath }, "Non-fatal multipart trailing boundary trim skipped");
	}

	return { bytesWritten };
}
