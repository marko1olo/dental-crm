/**
 * jsonCompression.ts — Fastify HTTP Compression Plugin (built-in node:zlib, zero extra npm deps).
 *
 * Compresses JSON responses > 1024 bytes using Brotli (quality 4) or Gzip (level 4)
 * on Node's libuv thread pool to cut Wi-Fi / LAN payload traffic 4x–8x with low CPU load
 * on 4 GB RAM clinic PCs.
 *
 * Must be registered AFTER `cacheHeadersPlugin`, `idempotencyPlugin`, and
 * `registerMedicalSecrecyPayloadStripping` so ETag calculation, idempotency replay caching,
 * and 152-FZ payload stripping always operate on the raw uncompressed JSON payload.
 */

import { promisify } from "node:util";
import { brotliCompress, constants as zlibConstants, gzip } from "node:zlib";
import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import fp from "fastify-plugin";

const brotliCompressAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

export const DEFAULT_COMPRESSION_THRESHOLD_BYTES = 1024;
export const MAX_COMPRESSIBLE_JSON_BYTES = 16 * 1024 * 1024;
export const DEFAULT_BROTLI_QUALITY = 4;
export const DEFAULT_GZIP_LEVEL = 4;

const JSON_CONTENT_TYPE_RE = /^application\/(?:[a-z0-9.+-]+\+)?json\b/i;
const NO_TRANSFORM_RE = /\bno-transform\b/i;
// BREACH hardening: never compress credential/token endpoints alongside default header-auth isolation.
const AUTH_PATH_PREFIX = "/api/auth/";

const BROTLI_OPTIONS = {
	params: {
		[zlibConstants.BROTLI_PARAM_QUALITY]: DEFAULT_BROTLI_QUALITY,
	},
} as const;

const GZIP_OPTIONS = {
	level: DEFAULT_GZIP_LEVEL,
} as const;

export type NegotiatedEncoding = "br" | "gzip" | null;

export interface JsonCompressionPluginOptions {
	thresholdBytes?: number | undefined;
	disabled?: boolean | undefined;
}

/**
 * Parses HTTP `Accept-Encoding` header honoring RFC 9110 q-values.
 * Explicitly rejects encodings with q=0. Prefers `br` on equal quality ties.
 */
export function negotiateJsonEncoding(
	acceptEncodingHeader: string | string[] | undefined,
): NegotiatedEncoding {
	if (!acceptEncodingHeader) return null;
	const raw = Array.isArray(acceptEncodingHeader)
		? acceptEncodingHeader.join(", ")
		: acceptEncodingHeader;
	if (!raw.trim()) return null;

	let brQ = 0;
	let gzipQ = 0;

	for (const part of raw.split(",")) {
		const segments = part.split(";");
		const coding = (segments[0] ?? "").trim().toLowerCase();
		if (coding !== "br" && coding !== "gzip") continue;

		let quality = 1;
		for (let i = 1; i < segments.length; i++) {
			const param = (segments[i] ?? "").trim().toLowerCase();
			if (param.startsWith("q=")) {
				const parsed = Number(param.slice(2).trim());
				quality = Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0;
				break;
			}
		}

		if (coding === "br") {
			brQ = Math.max(brQ, quality);
		} else {
			gzipQ = Math.max(gzipQ, quality);
		}
	}

	if (brQ <= 0 && gzipQ <= 0) return null;
	return brQ >= gzipQ ? "br" : "gzip";
}

function appendVaryAcceptEncoding(reply: FastifyReply): void {
	const existing = reply.getHeader("vary");
	if (existing === undefined) {
		reply.header("Vary", "Accept-Encoding");
		return;
	}
	const raw = Array.isArray(existing) ? existing.join(", ") : String(existing);
	if (raw.trim() === "*") return;
	const values = raw
		.split(",")
		.map((v) => v.trim())
		.filter((v) => v.length > 0);
	const hasAcceptEncoding = values.some((v) => v.toLowerCase() === "accept-encoding");
	if (!hasAcceptEncoding) {
		values.push("Accept-Encoding");
		reply.header("Vary", values.join(", "));
	}
}

function isCompressibleJsonContentType(header: string | number | string[] | undefined): boolean {
	if (!header) return false;
	const value = Array.isArray(header) ? header[0] ?? "" : String(header);
	return JSON_CONTENT_TYPE_RE.test(value.trim());
}

const jsonCompressionPluginAsync: FastifyPluginAsync<JsonCompressionPluginOptions> = async (
	app: FastifyInstance,
	opts: JsonCompressionPluginOptions = {},
) => {
	if (opts.disabled) {
		return;
	}

	const thresholdBytes = Math.max(
		0,
		opts.thresholdBytes ?? DEFAULT_COMPRESSION_THRESHOLD_BYTES,
	);

	app.addHook("onSend", async (request: FastifyRequest, reply: FastifyReply, payload) => {
		if (request.method === "HEAD") return payload;
		if (reply.raw.headersSent) return payload;

		const status = reply.statusCode;
		if (status === 204 || status === 304 || (status >= 100 && status < 200)) {
			return payload;
		}

		// Respect RFC 9110 Cache-Control: no-transform and skip auth endpoints (BREACH defense-in-depth)
		const cacheControl = reply.getHeader("cache-control");
		if (cacheControl !== undefined && NO_TRANSFORM_RE.test(String(cacheControl))) {
			return payload;
		}
		if (request.url.startsWith(AUTH_PATH_PREFIX)) {
			return payload;
		}

		// Never double-compress already encoded payloads
		const existingEncoding = reply.getHeader("content-encoding");
		if (
			existingEncoding !== undefined &&
			String(existingEncoding).trim().length > 0 &&
			String(existingEncoding).trim().toLowerCase() !== "identity"
		) {
			return payload;
		}

		// Strictly compress buffered JSON payloads (streams / SSE / NDJSON / DICOM / images / zip / pdf / wasm / onnx pass untouched)
		if (typeof payload !== "string" && !Buffer.isBuffer(payload)) {
			return payload;
		}

		if (!isCompressibleJsonContentType(reply.getHeader("content-type"))) {
			return payload;
		}

		const rawBuffer = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, "utf8");
		if (
			rawBuffer.byteLength <= thresholdBytes ||
			rawBuffer.byteLength > MAX_COMPRESSIBLE_JSON_BYTES
		) {
			return payload;
		}

		appendVaryAcceptEncoding(reply);

		const encoding = negotiateJsonEncoding(request.headers["accept-encoding"]);
		if (!encoding) {
			return payload;
		}

		const compressed =
			encoding === "br"
				? await brotliCompressAsync(rawBuffer, BROTLI_OPTIONS)
				: await gzipAsync(rawBuffer, GZIP_OPTIONS);

		// Skip if compression did not actually shrink the payload
		if (compressed.byteLength >= rawBuffer.byteLength) {
			return payload;
		}

		reply.header("Content-Encoding", encoding);
		reply.removeHeader("content-length");
		reply.header("Content-Length", String(compressed.byteLength));
		return compressed;
	});
};

export const jsonCompressionPlugin = fp(jsonCompressionPluginAsync, {
	name: "dente-json-compression-plugin",
	fastify: "5.x",
});
