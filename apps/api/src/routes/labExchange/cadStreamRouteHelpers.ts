import { Readable } from "node:stream";
import { LAB_REVISION_STAGE_VALUES } from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

export const CAD_BINARY_CONTENT_TYPES = [
	"application/octet-stream",
	"model/stl",
	"model/ply",
	"model/obj",
	"application/dicom",
	"application/zip",
] as const;

export const cadUploadQuerySchema = z
	.object({
		fileName: z.string().trim().min(1).max(160).optional(),
		stage: z.enum(LAB_REVISION_STAGE_VALUES).optional(),
		comment: z.string().trim().max(500).optional(),
	})
	.strict();

export const cadDownloadQuerySchema = z
	.object({
		assetId: z.string().uuid().optional(),
	})
	.strict();

export function registerCadBinaryParsers(app: FastifyInstance): void {
	const toAdd = CAD_BINARY_CONTENT_TYPES.filter(
		(ct) => !app.hasContentTypeParser(ct),
	);
	if (toAdd.length > 0) {
		app.addContentTypeParser(toAdd, (_req, payload, done) => {
			done(null, payload);
		});
	}
}

export function extractReadableBodyStream(request: FastifyRequest): Readable {
	const body: unknown = request.body;
	if (body instanceof Readable) {
		return body;
	}
	return request.raw;
}

export function sanitizeContentDispositionFilename(rawName: string): string {
	const base = rawName.split(/[\\/]/).pop() ?? "model.stl";
	let cleaned = "";
	for (let i = 0; i < base.length; i += 1) {
		const ch = base[i] ?? "";
		const code = base.charCodeAt(i);
		if (code < 0x20 || code === 0x7f || ch === '"' || ch === "'" || ch === ";" || ch === "\\") {
			cleaned += "_";
		} else {
			cleaned += ch;
		}
	}
	const safe = cleaned.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 140);
	if (!safe || safe === "." || safe === ".." || safe.startsWith(".")) {
		return "model.stl";
	}
	return safe;
}

export function attachDownloadStreamAbortCleanup(
	request: FastifyRequest,
	reply: FastifyReply,
	stream: Readable,
): void {
	const cleanup = () => {
		if (!stream.destroyed && !stream.readableEnded) {
			stream.destroy();
		}
	};
	request.raw.once("aborted", cleanup);
	reply.raw.once("close", () => {
		if (!reply.raw.writableEnded) {
			cleanup();
		}
	});
}
