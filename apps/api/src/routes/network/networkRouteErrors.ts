import type { FastifyReply } from "fastify";
import { AccountingPeriodClosedError } from "../../services/finance/accountingPeriodsService.js";
import { NetworkDomainError } from "../../services/network/index.js";

/**
 * Единый маппер доменных исключений Multi-Branch HQ и клиринга в HTTP-ответы.
 */
export function handleNetworkRouteError(
	err: unknown,
	reply: FastifyReply,
): boolean {
	if (err instanceof NetworkDomainError) {
		reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
		});
		return true;
	}
	if (err instanceof AccountingPeriodClosedError) {
		reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
			periodMonth: err.periodMonth,
		});
		return true;
	}
	return false;
}
