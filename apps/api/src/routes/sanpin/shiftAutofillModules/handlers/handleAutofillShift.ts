import { resolveValidIanaTimeZone, todayDateKeyInTimeZone } from "@dental/shared";
import { onTenantTxCommit } from "../../../../db/rls.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../../../services/websocketBroker.js";
import { executeSterilizationConsumablesDeduction } from "../../sterilizationModules/sterilizationStockDeduction.js";
import type { SanpinStreamContext } from "../../sanpinHandlerContext.js";
import { autofillShiftSchema } from "../shiftAutofillSchemas.js";
import { executeShiftAutofillTransaction } from "./executeShiftAutofillTransaction.js";

export async function handleAutofillShift({
	tx,
	principal,
	organizationId,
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

	const todayStr =
		explicitDate ??
		todayDateKeyInTimeZone(resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx)));
	const result = await executeShiftAutofillTransaction(tx, {
		organizationId,
		body,
		operatorId: body.operatorId || resolvedUserId,
		todayStr,
	});
	const { insertedSteril } = result;

	// Пакетное списание расходников стерилизации со склада клиники в единой транзакции (Мандаты 8e, 8n, 8bo)
	for (const steril of insertedSteril) {
		const rawCycleCount = steril.packagedItemsCount ?? body.packagedItemsCount;
		const cycleCount =
			typeof rawCycleCount === "number" && Number.isFinite(rawCycleCount) && rawCycleCount > 0
				? Math.floor(rawCycleCount)
				: 0;
		const packagingType = steril.packagingType ?? null;
		const shouldDeduct =
			(cycleCount > 0 && (packagingType !== null || Boolean(steril.indicatorType))) ||
			(steril.status !== "draft" && packagingType !== null && Boolean(steril.indicatorType));
		if (!shouldDeduct) {
			continue;
		}
		await executeSterilizationConsumablesDeduction({
			organizationId,
			userId: resolvedUserId,
			count: cycleCount,
			packagingType,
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
				date: todayStr,
				sterilCount: insertedSteril.length,
			},
		});
	});

	return reply.send({
		success: true,
		date: todayStr,
		sterilCount: insertedSteril.length,
		insertedDates: result.insertedDates,
		skippedDates: result.skippedDates,
		skippedCount: result.skippedDates.length,
		summary: {
			totalSterilizationCycles: insertedSteril.length,
		},
	});
}
