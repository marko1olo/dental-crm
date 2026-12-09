/**
 * packages/shared/src/errors/structuredApiError.ts
 *
 * Canonical Structured API Error Contract (I18N-03 / BE-05).
 * Format: `{ ok: false, error: { code, params?, retryable?, recoveryAction?, message } }`
 *
 * Allows API routes to emit stable machine-readable error codes with interpolation params
 * while maintaining 100% backwards compatibility with existing fallback `message` strings.
 */

import { z } from "zod";
import type { ApiFieldIssue } from "./validationIssues.js";

export const API_ERROR_RECOVERY_ACTIONS = [
	"reopen_kkt_shift",
	"refresh_entity",
	"relogin",
	"retry_later",
	"contact_admin",
	"quarantine_fix",
	"none",
] as const;

export const apiErrorRecoveryActionSchema = z.enum(API_ERROR_RECOVERY_ACTIONS);
export type ApiErrorRecoveryAction = z.infer<typeof apiErrorRecoveryActionSchema>;

export const structuredApiErrorParamValueSchema = z.union([
	z.string(),
	z.number(),
	z.boolean(),
]);
export type StructuredApiErrorParamValue = z.infer<typeof structuredApiErrorParamValueSchema>;

export const structuredApiErrorParamsSchema = z.record(
	z.string().min(1).max(64),
	structuredApiErrorParamValueSchema,
);
export type StructuredApiErrorParams = z.infer<typeof structuredApiErrorParamsSchema>;

export const structuredApiFieldIssueSchema = z
	.object({
		path: z.string().min(1),
		code: z.string().min(1),
		message: z.string().min(1),
	})
	.strict();

export const structuredApiErrorCodeSchema = z
	.string()
	.min(2)
	.max(128)
	.regex(/^[A-Z][A-Z0-9_]*$/, "API error code must be UPPER_SNAKE_CASE");

export const structuredApiErrorBodySchema = z
	.object({
		code: structuredApiErrorCodeSchema,
		params: structuredApiErrorParamsSchema.optional(),
		retryable: z.boolean().optional(),
		recoveryAction: apiErrorRecoveryActionSchema.optional(),
		message: z.string().min(1),
		fieldErrors: z.record(z.string(), z.string()).optional(),
		issues: z.array(structuredApiFieldIssueSchema).optional(),
	})
	.strict();

export type StructuredApiErrorBody = z.infer<typeof structuredApiErrorBodySchema>;

export const structuredApiErrorEnvelopeSchema = z
	.object({
		ok: z.literal(false),
		error: structuredApiErrorBodySchema,
	})
	.strict();

export type StructuredApiErrorEnvelope = z.infer<typeof structuredApiErrorEnvelopeSchema>;

export const CANONICAL_API_ERROR_CODES = Object.freeze({
	APPOINTMENT_CONFLICT: "APPOINTMENT_CONFLICT",
	UNAUTHORIZED: "UNAUTHORIZED",
	FORBIDDEN: "FORBIDDEN",
	INVALID_PIN: "INVALID_PIN",
	SESSION_REVOKED: "SESSION_REVOKED",
	NOT_FOUND: "NOT_FOUND",
	VALIDATION_ERROR: "VALIDATION_ERROR",
	IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
	VERSION_CONFLICT: "VERSION_CONFLICT",
	KKT_SHIFT_EXPIRED: "KKT_SHIFT_EXPIRED",
	RATE_LIMITED: "RATE_LIMITED",
	INSUFFICIENT_STORAGE_DISK_GUARD: "INSUFFICIENT_STORAGE_DISK_GUARD",
	OUTBOX_SCHEMA_QUARANTINED: "OUTBOX_SCHEMA_QUARANTINED",
	INTERNAL_ERROR: "INTERNAL_ERROR",
} as const);

export type CanonicalApiErrorCode =
	(typeof CANONICAL_API_ERROR_CODES)[keyof typeof CANONICAL_API_ERROR_CODES];

export interface CreateStructuredApiErrorInput {
	readonly code: string;
	readonly message: string;
	readonly params?: StructuredApiErrorParams | undefined;
	readonly retryable?: boolean | undefined;
	readonly recoveryAction?: ApiErrorRecoveryAction | undefined;
	readonly fieldErrors?: Readonly<Record<string, string>> | undefined;
	readonly issues?: readonly ApiFieldIssue[] | undefined;
}

/**
 * Builds a validated canonical `{ ok: false, error: { ... } }` envelope.
 */
export function createStructuredApiErrorEnvelope(
	input: CreateStructuredApiErrorInput,
): StructuredApiErrorEnvelope {
	const normalizedCode = input.code.trim().toUpperCase();
	const trimmedMessage = input.message.trim() || normalizedCode;

	const body: StructuredApiErrorBody = {
		code: normalizedCode,
		message: trimmedMessage,
		...(input.params && Object.keys(input.params).length > 0
			? { params: { ...input.params } }
			: {}),
		...(input.retryable !== undefined ? { retryable: input.retryable } : {}),
		...(input.recoveryAction !== undefined
			? { recoveryAction: input.recoveryAction }
			: {}),
		...(input.fieldErrors && Object.keys(input.fieldErrors).length > 0
			? { fieldErrors: { ...input.fieldErrors } }
			: {}),
		...(input.issues && input.issues.length > 0
			? { issues: input.issues.map((item) => ({ ...item })) }
			: {}),
	};

	return structuredApiErrorEnvelopeSchema.parse({
		ok: false,
		error: body,
	});
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Extracts a structured API error body from either `{ ok: false, error: {...} }`
 * or `{ error: { code, message, ... } }` envelopes. Returns null for legacy string errors.
 */
export function parseStructuredApiError(payload: unknown): StructuredApiErrorBody | null {
	if (!isPlainRecord(payload)) return null;

	const envelopeParsed = structuredApiErrorEnvelopeSchema.safeParse(payload);
	if (envelopeParsed.success) {
		return envelopeParsed.data.error;
	}

	if ("error" in payload && isPlainRecord(payload.error)) {
		const bodyParsed = structuredApiErrorBodySchema.safeParse(payload.error);
		if (bodyParsed.success) {
			return bodyParsed.data;
		}
	}

	return null;
}

export function isStructuredApiErrorEnvelope(
	payload: unknown,
): payload is StructuredApiErrorEnvelope {
	return structuredApiErrorEnvelopeSchema.safeParse(payload).success;
}
