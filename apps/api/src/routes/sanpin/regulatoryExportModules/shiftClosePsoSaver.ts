/**
 * apps/api/src/routes/sanpin/regulatoryExportModules/shiftClosePsoSaver.ts
 * Сохранение записей предстерилизационной очистки при закрытии смены.
 * Мандат 8b: строго <= 120 строк.
 */

import { SanPiNRegulatoryEngine } from "@dental/shared";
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
		const rawBatchCount = Number(p.totalItemsTested ?? p.batchItemCount ?? 5);
		const batchItemCount = Number.isFinite(rawBatchCount) && rawBatchCount > 0 ? Math.floor(rawBatchCount) : 5;
		const rawSampleCount = Number(p.negativeSamplesCount ?? p.testedSampleCount ?? p.totalItemsTested ?? 3);
		const testedSampleCount = Number.isFinite(rawSampleCount) && rawSampleCount >= 0 ? Math.floor(rawSampleCount) : 3;
		const isAzopyramNegative =
			p.positiveBloodSamplesCount != null
				? Number(p.positiveBloodSamplesCount) === 0
				: p.isAzopyramNegative != null
					? Boolean(p.isAzopyramNegative)
					: true;
		const isPhenolphthaleinNegative =
			p.positiveDetergentSamplesCount != null
				? Number(p.positiveDetergentSamplesCount) === 0
				: p.isPhenolphthaleinNegative != null
					? Boolean(p.isPhenolphthaleinNegative)
					: true;
		const evalPso = SanPiNRegulatoryEngine.evaluatePsoSampling(
			batchItemCount,
			testedSampleCount,
			isAzopyramNegative,
			isPhenolphthaleinNegative,
		);
		const approved = p.qualityTestPassed !== false && evalPso.isBatchApproved;
		return {
			organizationId,
			testType,
			batchItemCount,
			testedSampleCount,
			isAzopyramNegative,
			isPhenolphthaleinNegative,
			isBatchApproved: approved,
			detergentBrand,
			rejectionReason: approved ? null : (evalPso.rejectionReason ?? "Партия не допущена по результатам контроля предстерилизационной очистки"),
			operatorId,
			notes: approved
				? `Предстерилизационная очистка. Пробы отрицательны. ${operatorStaffName}`
				: `Предстерилизационная очистка. Отклонение: ${evalPso.rejectionReason ?? "проверьте пробы"}. ${operatorStaffName}`,
		};
	});

	await tx.insert(preSterilizationCleaningLogs).values(psoInserts);
	return psoInserts.length;
}
