/**
 * apps/api/src/core/sendLocalizedApiError.ts
 *
 * Canonical Fastify helper for emitting Structured API Errors (I18N-03 / BE-05).
 * Produces `{ ok: false, error: { code, params?, retryable?, recoveryAction?, message, fieldErrors?, issues? } }`
 * validated by `@dental/shared/errors` so web/mobile clients can localize by `code + params`
 * with seamless fallback to `message`.
 */

import {
	createStructuredApiErrorEnvelope,
	type ApiErrorRecoveryAction,
	type ApiFieldIssue,
	type StructuredApiErrorEnvelope,
	type StructuredApiErrorParams,
} from "@dental/shared/errors";
import type { FastifyReply } from "fastify";

export interface LocalizedErrorReplyLike {
	code(statusCode: number): LocalizedErrorReplyLike;
	send(payload: unknown): unknown;
}

export interface SendLocalizedApiErrorOptions {
	readonly code: string;
	readonly fallbackMessage: string;
	readonly params?: StructuredApiErrorParams | undefined;
	readonly retryable?: boolean | undefined;
	readonly recoveryAction?: ApiErrorRecoveryAction | undefined;
	readonly fieldErrors?: Readonly<Record<string, string>> | undefined;
	readonly issues?: readonly ApiFieldIssue[] | undefined;
}

/**
 * Pure builder for a validated StructuredApiErrorEnvelope.
 */
export function buildLocalizedApiErrorPayload(
	options: SendLocalizedApiErrorOptions,
): StructuredApiErrorEnvelope {
	return createStructuredApiErrorEnvelope({
		code: options.code,
		message: options.fallbackMessage,
		params: options.params,
		retryable: options.retryable,
		recoveryAction: options.recoveryAction,
		fieldErrors: options.fieldErrors,
		issues: options.issues,
	});
}

/**
 * Sends a structured, i18n-ready API error response through FastifyReply.
 */
export function sendLocalizedApiError<TReply extends FastifyReply | LocalizedErrorReplyLike>(
	reply: TReply,
	statusCode: number,
	options: SendLocalizedApiErrorOptions,
): ReturnType<TReply["send"]> {
	const safeStatus =
		Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599
			? statusCode
			: 500;
	const payload = buildLocalizedApiErrorPayload(options);
	return reply.code(safeStatus).send(payload) as ReturnType<TReply["send"]>;
}
