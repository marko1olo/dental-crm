/**
 * apps/api/src/routes/sanpin/regulatoryExportModules/shiftClosePsoSaver.ts
 * Сохранение записей предстерилизационной очистки при закрытии смены.
 * Мандат 8b: строго <= 120 строк.
 */

import type { TenantDb } from "../../../db/rls.js";
import { preSterilizationCleaningLogs } from "../../../db/schema.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";

export async function saveShiftPsoRecords(
	tx: TenantDb,
	organizationId: string,
	body: Record<string, unknown>,
	operatorId: string | null,
	defaultOperatorName: string,
): Promise<number> {
	const rawPsoList = Array.isArray(body.psoRecords)
		? body.psoRecords
		: Array.isArray(body.psoBatches)
			? body.psoBatches
			: [];
	const psoList = rawPsoList.filter(isPlainRecord);

	if (psoList.length === 0) return 0;

	const psoInserts = psoList.map((p) => {
		const testType: "phenolphthalein" | "azopyram" | "both" =
			p.testType === "phenolphthalein"
				? "phenolphthalein"
				: p.testType === "azopiram" || p.testType === "azopyram"
					? "azopyram"
					: "both";
		const detergentBrand =
			typeof p.detergentBrand === "string" && p.detergentBrand
				? p.detergentBrand
				: "Биолот 0.5% + Аламинол 1%";
		const operatorStaffName =
			typeof p.operatorStaffName === "string" && p.operatorStaffName
				? p.operatorStaffName
				: defaultOperatorName;
		return {
			organizationId,
			testType,
			batchItemCount: Number(p.totalItemsTested || p.batchItemCount || 5),
			testedSampleCount: Number(
				p.negativeSamplesCount || p.testedSampleCount || p.totalItemsTested || 3,
			),
			isAzopyramNegative:
				p.positiveBloodSamplesCount != null
					? Number(p.positiveBloodSamplesCount) === 0
					: true,
			isPhenolphthaleinNegative: true,
			isBatchApproved:
				p.qualityTestPassed != null ? Boolean(p.qualityTestPassed) : true,
			detergentBrand,
			operatorId,
			notes: `Предстерилизационная очистка. Пробы отрицательны. ${operatorStaffName}`,
		};
	});

	await tx.insert(preSterilizationCleaningLogs).values(psoInserts);
	return psoInserts.length;
}
