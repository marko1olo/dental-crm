import { resolveValidIanaTimeZone, todayDateKeyInTimeZone } from "@dental/shared";
import { onTenantTxCommit } from "../../../../db/rls.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../../../services/websocketBroker.js";
import { executeSterilizationConsumablesDeduction } from "../../sterilizationModules/sterilizationStockDeduction.js";
import type { SanpinStreamContext } from "../../sanpinHandlerContext.js";
import { autofillShiftSchema } from "../shiftAutofillSchemas.js";
import { executeShiftAutofillTransaction } from "./executeShiftAutofillTransaction.js";

export async function handleAutofillShift({
	principal,
	organizationId,
	runWriteTx,
	request: req,
	reply,
}: SanpinStreamContext) {
	const parsed = autofillShiftSchema.safeParse(req.body || {});
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: parsed.error.issues[0]?.message ?? "Некорректные параметры автозаполнения смены.",
		});
	}
	const body = parsed.data;
	const explicitDate = body.shiftDate || body.date || null;
	const resolvedUserId = principal?.userId ?? null;

	const { insertedPso, insertedSteril, todayStr } = await runWriteTx(async (tx) => {
		const effectiveToday =
			explicitDate ??
			todayDateKeyInTimeZone(resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx)));
		const result = await executeShiftAutofillTransaction(tx, {
			organizationId,
			body,
			operatorId: body.operatorId || resolvedUserId,
			todayStr: effectiveToday,
		});

		// Пакетное списание расходников стерилизации со склада клиники в единой транзакции (Мандаты 8e, 8n, 8bo)
		for (const steril of result.insertedSteril) {
			const cycleCount = steril.packagedItemsCount ?? body.packagedItemsCount ?? 1;
			await executeSterilizationConsumablesDeduction({
				organizationId,
				userId: resolvedUserId,
				count: Math.max(1, cycleCount),
				packagingType: steril.packagingType,
				indicatorType: steril.indicatorType,
				cycleNumber: steril.cycleNumber,
				barcode: steril.barcode,
				logger: req.log,
			}, tx);
		}

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(organizationId, {
				type: "SANPIN_SHIFT_AUTOPILOT_COMPLETED",
				payload: {
					date: effectiveToday,
					psoCount: result.insertedPso.length,
					sterilCount: result.insertedSteril.length,
				},
			});
		});

		return { ...result, todayStr: effectiveToday };
	});

	return reply.send({
		success: true,
		date: todayStr,
		batchCount: insertedPso.length,
		sterilCount: insertedSteril.length,
		summary: {
			totalPsoItems: insertedPso.reduce((acc, p) => acc + p.batchItemCount, 0),
			totalSterilizationCycles: insertedSteril.length,
		},
	});
}
