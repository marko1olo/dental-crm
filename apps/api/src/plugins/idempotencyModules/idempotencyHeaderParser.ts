/**
 * idempotencyHeaderParser.ts — Pure Request Header & Identity Parsers for Idempotency (Layer 1).
 */

import { createHash } from "node:crypto";
import { computePayloadHash } from "@dental/shared";
import type { FastifyRequest } from "fastify";
import { getRequestIdentity } from "../../security/identity.js";

/**
 * Computes a deterministic SHA-256 hash covering HTTP method, route/path, params,
 * query (canonical key order), and body (including raw Buffer bytes and stream metadata).
 * Prevents reusing the same Idempotency-Key with `{}` across two different endpoints or resources.
 */
export function computeRequestIdempotencyPayloadHash(
	request: FastifyRequest,
): string {
	const cleanPath = request.url.split("?")[0] || request.url;
	const routeUrl = request.routeOptions?.url ?? cleanPath;
	const bodyObj: unknown = request.body;
	const isStreamPayload =
		typeof bodyObj === "object" &&
		bodyObj !== null &&
		"pipe" in bodyObj &&
		typeof bodyObj.pipe === "function";

	const normalizedBody: unknown = Buffer.isBuffer(bodyObj)
		? {
				__binaryUpload: true,
				contentType: request.headers["content-type"] ?? "",
				sha256: createHash("sha256").update(bodyObj).digest("hex"),
			}
		: isStreamPayload
			? {
					__streamUpload: true,
					contentType: request.headers["content-type"] ?? "",
					contentLength: request.headers["content-length"] ?? "",
				}
			: (bodyObj ?? {});

	return computePayloadHash({
		method: request.method.toUpperCase(),
		routeUrl,
		path: cleanPath,
		params: request.params ?? {},
		query: request.query ?? {},
		body: normalizedBody,
	});
}

export function isValidUuid(id: string): boolean {
	return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
		id,
	);
}

/**
 * Extracts organization/tenant ID from Fastify request identity.
 * For authenticated requests, tenantId is strictly bound to session/token (user.organizationId or request.tenantId).
 * Disallows untrusted body/header overrides for authenticated users.
 */
export function extractTenantId(request: FastifyRequest): string | null {
	if (typeof request.tenantId === "string" && request.tenantId.trim()) {
		return request.tenantId.trim();
	}
	if (typeof request.user?.organizationId === "string" && request.user.organizationId.trim()) {
		return request.user.organizationId.trim();
	}
	try {
		const identity = getRequestIdentity(request);
		if (
			identity?.organizationId &&
			typeof identity.organizationId === "string" &&
			identity.organizationId.trim() &&
			(identity.verified || identity.userId !== null)
		) {
			return identity.organizationId.trim();
		}
	} catch (err) {
		request.log?.debug({ err }, "[IdempotencyHeaderParser] Could not resolve request identity");
	}

	return null;
}

function readNonEmptyStringField(obj: object, field: string): string | null {
	const value: unknown = Reflect.get(obj, field);
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Extracts idempotency key from request headers or body with case-insensitive normalization.
 */
export function extractIdempotencyKey(
	request: FastifyRequest,
	customHeader?: string,
): string | null {
	const headers =
		request.headers && typeof request.headers === "object" ? request.headers : null;
	if (headers) {
		if (customHeader) {
			const customLower = customHeader.toLowerCase();
			const customVal = headers[customLower];
			const valStr = Array.isArray(customVal) ? customVal[0] : customVal;
			if (typeof valStr === "string" && valStr.trim()) {
				return valStr.trim();
			}
			for (const [k, v] of Object.entries(headers)) {
				if (k.toLowerCase() === customLower) {
					const val = Array.isArray(v) ? v[0] : v;
					if (typeof val === "string" && val.trim()) {
						return val.trim();
					}
				}
			}
		}

		const standardVal =
			headers["x-idempotency-key"] ||
			headers["idempotency-key"] ||
			headers["x-idempotence-key"];
		const str = Array.isArray(standardVal) ? standardVal[0] : standardVal;
		if (typeof str === "string" && str.trim()) {
			return str.trim();
		}

		// Case-insensitive check over all request headers
		for (const [k, v] of Object.entries(headers)) {
			const lower = k.toLowerCase();
			if (
				lower === "x-idempotency-key" ||
				lower === "idempotency-key" ||
				lower === "x-idempotence-key"
			) {
				const val = Array.isArray(v) ? v[0] : v;
				if (typeof val === "string" && val.trim()) {
					return val.trim();
				}
			}
		}
	}

	// Fallback to request body fields (idempotencyKey or clientMutationId)
	if (request.body && typeof request.body === "object") {
		const bodyObj = request.body;
		return (
			readNonEmptyStringField(bodyObj, "idempotencyKey") ??
			readNonEmptyStringField(bodyObj, "idempotency_key") ??
			readNonEmptyStringField(bodyObj, "clientMutationId") ??
			readNonEmptyStringField(bodyObj, "client_mutation_id")
		);
	}

	return null;
}

export function extractPgErrorCode(error: unknown): string | null {
	if (!error || typeof error !== "object") return null;
	const code: unknown = Reflect.get(error, "code");
	if (typeof code === "string") return code;
	const cause: unknown = Reflect.get(error, "cause");
	if (cause) return extractPgErrorCode(cause);
	return null;
}
