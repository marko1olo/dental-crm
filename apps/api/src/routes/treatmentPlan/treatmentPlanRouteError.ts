import type { FastifyReply } from "fastify";

export type TreatmentPlanRouteErrorCode =
	| "ValidationError"
	| "TreatmentPlanNotFound"
	| "PatientNotFound"
	| "StageNotFound"
	| "PlanAlreadyCompleted"
	| "PlanRejectedCannotApprove"
	| "PlanStatusConflict"
	| "PlanHasPaidInvoice"
	| "PlanHasCompletedItems"
	| "PlanTierHasCompletedItems"
	| "PlanTierHasPaidInvoice";

export interface TreatmentPlanRouteErrorOptions {
	readonly includeSuccessFalse?: boolean | undefined;
}

/**
 * Typed domain error for `defineTenantMutation` routes in `treatmentPlanRoutes.ts`.
 * Throwing it rolls back the PG18 transaction (including `idempotency_keys` and
 * in-memory idempotency lock) before `handleTreatmentPlanRouteError` sends the HTTP reply,
 * preventing ROT-058 `404` caching poisoning.
 */
export class TreatmentPlanRouteError extends Error {
	readonly statusCode: 400 | 404 | 409;
	readonly errorCode: TreatmentPlanRouteErrorCode;
	readonly includeSuccessFalse: boolean;

	constructor(
		statusCode: 400 | 404 | 409,
		errorCode: TreatmentPlanRouteErrorCode,
		message: string,
		options?: TreatmentPlanRouteErrorOptions,
	) {
		super(message);
		this.name = "TreatmentPlanRouteError";
		this.statusCode = statusCode;
		this.errorCode = errorCode;
		this.includeSuccessFalse = options?.includeSuccessFalse === true;
	}
}

export function handleTreatmentPlanRouteError(
	err: unknown,
	reply: FastifyReply,
): boolean {
	if (err instanceof TreatmentPlanRouteError) {
		reply.code(err.statusCode).send(
			err.includeSuccessFalse
				? {
						success: false,
						error: err.errorCode,
						message: err.message,
					}
				: {
						error: err.errorCode,
						message: err.message,
					},
		);
		return true;
	}
	return false;
}
