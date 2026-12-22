import type { FastifyReply } from "fastify";
import { AccountingPeriodClosedError } from "../finance/accountingPeriodsService.js";

export type LabExchangeErrorCode =
	| "PartnerNotFound"
	| "PartnerInactive"
	| "PartnerTokenNotFound"
	| "PartnerTokenUnauthorized"
	| "PartnerTokenForbidden"
	| "LabOrderNotFound"
	| "AppointmentNotFound"
	| "SettlementActNotFound"
	| "BankTransactionNotFound"
	| "BankTransactionAlreadyMatched"
	| "InvalidSettlementState"
	| "InvalidWarrantyCost"
	| "InvalidStageTransition"
	| "InvalidCadFile"
	| "CadFileNotFound"
	| "CadFileTooLarge"
	| "SettlementPeriodConflict"
	| "BadRequest";

export class LabExchangeDomainError extends Error {
	public readonly statusCode: number;
	public readonly code: LabExchangeErrorCode;

	constructor(
		statusCode: number,
		code: LabExchangeErrorCode,
		message: string,
	) {
		super(message);
		this.name = "LabExchangeDomainError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

export function sendLabExchangeErrorReply(
	reply: FastifyReply,
	err: unknown,
): FastifyReply | null {
	if (err instanceof LabExchangeDomainError) {
		return reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
		});
	}
	if (err instanceof AccountingPeriodClosedError) {
		return reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
			periodMonth: err.periodMonth,
		});
	}
	return null;
}
