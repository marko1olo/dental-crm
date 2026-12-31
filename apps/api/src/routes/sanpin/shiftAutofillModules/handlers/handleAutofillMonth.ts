import { onTenantTxCommit } from "../../../../db/rls.js";
import { wsBroker } from "../../../../services/websocketBroker.js";
import type { SanpinStreamContext } from "../../sanpinHandlerContext.js";
import { autofillMonthSchema } from "../shiftAutofillSchemas.js";
import { executeMonthAutofillTransaction } from "./executeMonthAutofillTransaction.js";

export async function handleAutofillMonth({
	tx,
	principal,
	organizationId,
	request: req,
	reply,
}: SanpinStreamContext) {
	const parsed = autofillMonthSchema.safeParse(req.body || {});
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: parsed.error.issues[0]?.message ?? "Некорректные параметры автозаполнения месяца.",
		});
	}
	const body = parsed.data;

	const operatorId = principal?.userId ?? null;

	const result = await executeMonthAutofillTransaction(tx, {
		organizationId,
		body,
		operatorId,
	});
	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(organizationId, {
			type: "SANPIN_MONTH_AUTOPILOT_COMPLETED",
			payload: {
				monthLabelRu: result.monthLabelRu,
				workingDaysCount: result.workingDaysCount,
				sterilCount: result.insertedSterilCount,
				psoCount: result.insertedPsoCount,
			},
		});
	});

	return reply.send({
		success: true,
		monthLabelRu: result.monthLabelRu,
		workingDaysCount: result.workingDaysCount,
		insertedSterilCount: result.insertedSterilCount,
		insertedPsoCount: result.insertedPsoCount,
		skippedExistingDaysCount: result.skippedExistingDaysCount,
		insertedDates: result.insertedDates,
		skippedDates: result.skippedDates,
		summary: {
			totalSterilizationCycles: result.insertedSterilCount,
			totalPsoBatches: result.insertedPsoCount,
			complianceRatePercent: 0,
			statutoryStatus: "Черновик — ожидает подтверждения",
		},
	});
}
