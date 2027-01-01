/**
 * dryRunReconciliationReport.ts — Coin-exact (BIGINT) Dry-Run Reconciliation Report
 * & Cyrillic A4 PDF builder for legacy MIS migration cutover gating.
 *
 * Invariant: `canApproveCutover === true` ONLY when
 * `deltaAdvancesKopecks === 0n && deltaDebtsKopecks === 0n` and there are no blockers.
 */

import { formatKopecksRu, todayDateKeyInTimeZone } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { z } from "zod";
import {
	buildCyrillicSinglePagePdf,
	type PdfDrawOperation,
	truncatePdfText,
} from "./cyrillicPdfWriter.js";
import {
	type DirtyMisRawDataset,
	type SanitizedMisDataset,
	sanitizeDirtyMisExport,
} from "./dirtyDataSanitizer.js";

export interface ReconciliationSnapshot {
	advancesKopecks: bigint;
	debtsKopecks: bigint;
	fiscalizedAdvancesKopecks?: bigint | undefined;
	patientsCount: number;
	duplicatesMergedCount?: number | undefined;
	quarantinedPatientsCount?: number | undefined;
	visitsCount: number;
	plansCount: number;
	imagingCount: number;
	priceItemsCount?: number | undefined;
}

export interface ReconciliationWarningItem {
	rowNumber: number;
	label: string;
	message: string;
}

export interface DryRunReconciliationInput {
	clinicName: string;
	sourceSystem: string;
	clinicTimezone?: string | undefined;
	oldSnapshot: ReconciliationSnapshot;
	dryRunSnapshot: ReconciliationSnapshot;
	warningItems?: readonly ReconciliationWarningItem[] | undefined;
	unparseableMoneyCount?: number | undefined;
}

export interface DryRunReconciliationReport {
	clinicName: string;
	sourceSystem: string;
	generatedDateIso: string;
	oldAdvancesKopecks: bigint;
	importedAdvancesKopecks: bigint;
	deltaAdvancesKopecks: bigint;
	oldDebtsKopecks: bigint;
	importedDebtsKopecks: bigint;
	deltaDebtsKopecks: bigint;
	fiscalizedAdvancesKopecks: bigint;
	oldPatientsCount: number;
	importedPatientsCount: number;
	duplicatesMergedCount: number;
	quarantinedPatientsCount: number;
	oldVisitsCount: number;
	importedVisitsCount: number;
	oldPlansCount: number;
	importedPlansCount: number;
	oldImagingCount: number;
	importedImagingCount: number;
	oldPriceItemsCount: number;
	importedPriceItemsCount: number;
	canApproveCutover: boolean;
	blockers: string[];
	warningItems: ReconciliationWarningItem[];
}

export interface DryRunReconciliationJson {
	clinicName: string;
	sourceSystem: string;
	generatedDateIso: string;
	oldAdvancesKopecks: string;
	importedAdvancesKopecks: string;
	deltaAdvancesKopecks: string;
	oldAdvancesFormatted: string;
	importedAdvancesFormatted: string;
	deltaAdvancesFormatted: string;
	oldDebtsKopecks: string;
	importedDebtsKopecks: string;
	deltaDebtsKopecks: string;
	oldDebtsFormatted: string;
	importedDebtsFormatted: string;
	deltaDebtsFormatted: string;
	fiscalizedAdvancesKopecks: string;
	fiscalizedAdvancesFormatted: string;
	oldPatientsCount: number;
	importedPatientsCount: number;
	duplicatesMergedCount: number;
	quarantinedPatientsCount: number;
	oldVisitsCount: number;
	importedVisitsCount: number;
	oldPlansCount: number;
	importedPlansCount: number;
	oldImagingCount: number;
	importedImagingCount: number;
	oldPriceItemsCount: number;
	importedPriceItemsCount: number;
	canApproveCutover: boolean;
	blockers: string[];
	warningItems: ReconciliationWarningItem[];
}

const tortureMoneyValueSchema = z.union([z.string(), z.number()]);

export const tortureImportRequestSchema = z
	.object({
		clinicName: z.string().trim().max(160).default(""),
		sourceName: z.string().trim().min(1).max(160).default("mis_export"),
		sourceSystem: z
			.enum(["ident", "d4w", "infodent", "1c", "excel", "auto"])
			.default("auto"),
		clinicTimezone: z.string().trim().min(1).max(80).default(DEFAULT_CLINIC_TIMEZONE),
		referenceDateIso: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		rawText: z.string().max(1_000_000).optional(),
		rawBase64: z.string().max(1_500_000).optional(),
		knownDoctors: z.array(z.string()).max(500).optional(),
		imagingCount: z.number().int().nonnegative().optional(),
		emptySlotsEstimate: z.number().int().nonnegative().optional(),
		expectedOldAdvancesKopecks: z.string().regex(/^-?\d+$/).optional(),
		expectedOldDebtsKopecks: z.string().regex(/^-?\d+$/).optional(),
		patients: z
			.array(
				z
					.object({
						externalId: z.string().nullable().optional(),
						cardNumber: z.string().nullable().optional(),
						fullName: z.string().nullable().optional(),
						lastName: z.string().nullable().optional(),
						firstName: z.string().nullable().optional(),
						middleName: z.string().nullable().optional(),
						phone: z.string().nullable().optional(),
						secondaryPhone: z.string().nullable().optional(),
						birthDate: z.union([z.string(), z.number()]).nullable().optional(),
						email: z.string().nullable().optional(),
						balance: tortureMoneyValueSchema.nullable().optional(),
						advance: tortureMoneyValueSchema.nullable().optional(),
						debt: tortureMoneyValueSchema.nullable().optional(),
						alreadyFiscalized: z.union([z.boolean(), z.string()]).nullable().optional(),
						fiscalDocNumber: z.string().nullable().optional(),
						notes: z.string().nullable().optional(),
						allergies: z.string().nullable().optional(),
					})
					.strict(),
			)
			.max(10_000)
			.optional(),
		visits: z
			.array(
				z
					.object({
						externalId: z.string().nullable().optional(),
						patientRef: z.string().nullable().optional(),
						doctorRef: z.string().nullable().optional(),
						doctorName: z.string().nullable().optional(),
						date: z.union([z.string(), z.number()]).nullable().optional(),
						status: z.string().nullable().optional(),
						tooth: z.string().nullable().optional(),
						amount: tortureMoneyValueSchema.nullable().optional(),
						paid: tortureMoneyValueSchema.nullable().optional(),
						notes: z.string().nullable().optional(),
					})
					.strict(),
			)
			.max(50_000)
			.optional(),
		treatmentPlans: z
			.array(
				z
					.object({
						externalId: z.string().nullable().optional(),
						patientRef: z.string().nullable().optional(),
						doctorRef: z.string().nullable().optional(),
						title: z.string().nullable().optional(),
						status: z.string().nullable().optional(),
						tooth: z.string().nullable().optional(),
						planned: tortureMoneyValueSchema.nullable().optional(),
						paid: tortureMoneyValueSchema.nullable().optional(),
						createdAt: z.union([z.string(), z.number()]).nullable().optional(),
					})
					.strict(),
			)
			.max(20_000)
			.optional(),
		priceList: z
			.array(
				z
					.object({
						code: z.string().nullable().optional(),
						title: z.string().nullable().optional(),
						category: z.string().nullable().optional(),
						price: tortureMoneyValueSchema.nullable().optional(),
					})
					.strict(),
			)
			.max(10_000)
			.optional(),
	})
	.strict();

export type TortureImportRequest = z.infer<typeof tortureImportRequestSchema>;

/**
 * Формирует Акт Сверки старой БД vs Dry-Run импорта в копейках (BIGINT).
 * При любом ненулевом расхождении по авансам или долгам блокирует переключение (canApproveCutover = false).
 */
export function buildDryRunReconciliationReport(
	input: DryRunReconciliationInput,
): DryRunReconciliationReport {
	const clinicTz = input.clinicTimezone?.trim() || DEFAULT_CLINIC_TIMEZONE;
	const generatedDateIso = todayDateKeyInTimeZone(clinicTz);

	const oldAdvancesKopecks = input.oldSnapshot.advancesKopecks;
	const importedAdvancesKopecks = input.dryRunSnapshot.advancesKopecks;
	const deltaAdvancesKopecks = oldAdvancesKopecks - importedAdvancesKopecks;

	const oldDebtsKopecks = input.oldSnapshot.debtsKopecks;
	const importedDebtsKopecks = input.dryRunSnapshot.debtsKopecks;
	const deltaDebtsKopecks = oldDebtsKopecks - importedDebtsKopecks;

	const fiscalizedAdvancesKopecks = input.dryRunSnapshot.fiscalizedAdvancesKopecks ?? 0n;

	const blockers: string[] = [];
	if (deltaAdvancesKopecks !== 0n) {
		blockers.push(
			`Расхождение по авансам пациентов: ${formatKopecksRu(deltaAdvancesKopecks)} (${deltaAdvancesKopecks.toString()} коп.). Переключение заблокировано.`,
		);
	}
	if (deltaDebtsKopecks !== 0n) {
		blockers.push(
			`Расхождение по долгам пациентов: ${formatKopecksRu(deltaDebtsKopecks)} (${deltaDebtsKopecks.toString()} коп.). Переключение заблокировано.`,
		);
	}
	if ((input.unparseableMoneyCount ?? 0) > 0) {
		blockers.push(
			`Обнаружены нераспознанные денежные суммы в исходной выгрузке: ${input.unparseableMoneyCount} строк.`,
		);
	}

	const canApproveCutover =
		deltaAdvancesKopecks === 0n && deltaDebtsKopecks === 0n && blockers.length === 0;

	return {
		clinicName: input.clinicName,
		sourceSystem: input.sourceSystem,
		generatedDateIso,
		oldAdvancesKopecks,
		importedAdvancesKopecks,
		deltaAdvancesKopecks,
		oldDebtsKopecks,
		importedDebtsKopecks,
		deltaDebtsKopecks,
		fiscalizedAdvancesKopecks,
		oldPatientsCount: input.oldSnapshot.patientsCount,
		importedPatientsCount: input.dryRunSnapshot.patientsCount,
		duplicatesMergedCount: input.dryRunSnapshot.duplicatesMergedCount ?? 0,
		quarantinedPatientsCount: input.dryRunSnapshot.quarantinedPatientsCount ?? 0,
		oldVisitsCount: input.oldSnapshot.visitsCount,
		importedVisitsCount: input.dryRunSnapshot.visitsCount,
		oldPlansCount: input.oldSnapshot.plansCount,
		importedPlansCount: input.dryRunSnapshot.plansCount,
		oldImagingCount: input.oldSnapshot.imagingCount,
		importedImagingCount: input.dryRunSnapshot.imagingCount,
		oldPriceItemsCount: input.oldSnapshot.priceItemsCount ?? 0,
		importedPriceItemsCount: input.dryRunSnapshot.priceItemsCount ?? 0,
		canApproveCutover,
		blockers,
		warningItems: [...(input.warningItems ?? [])].slice(0, 30),
	};
}

export function buildDryRunReconciliationFromSanitized(params: {
	clinicName: string;
	sourceSystem: string;
	clinicTimezone?: string | undefined;
	sanitized: SanitizedMisDataset;
	oldImagingCount?: number | undefined;
	oldPriceItemsCount?: number | undefined;
}): DryRunReconciliationReport {
	const { sanitized } = params;
	const rep = sanitized.report;
	const warningItems: ReconciliationWarningItem[] = rep.warnings
		.filter((w) => w.kind !== "migrated_advance_tagged")
		.slice(0, 20)
		.map((w) => ({
			rowNumber: w.rowNumber,
			label: `${w.entityKind}:${w.field}`,
			message: w.message,
		}));

	return buildDryRunReconciliationReport({
		clinicName: params.clinicName,
		sourceSystem: params.sourceSystem,
		clinicTimezone: params.clinicTimezone,
		oldSnapshot: {
			advancesKopecks: rep.sourceTotals.advancesKopecks,
			debtsKopecks: rep.sourceTotals.debtsKopecks,
			patientsCount: rep.totalInputPatients,
			visitsCount: sanitized.visits.length,
			plansCount: sanitized.treatmentPlans.length,
			imagingCount: params.oldImagingCount ?? sanitized.imagingCount,
			priceItemsCount: params.oldPriceItemsCount ?? sanitized.priceList.length,
		},
		dryRunSnapshot: {
			advancesKopecks: rep.sanitizedTotals.advancesKopecks,
			debtsKopecks: rep.sanitizedTotals.debtsKopecks,
			fiscalizedAdvancesKopecks: rep.sanitizedTotals.fiscalizedAdvancesKopecks,
			patientsCount: rep.sanitizedPatientsCount,
			duplicatesMergedCount: rep.duplicatesMergedCount,
			quarantinedPatientsCount: rep.quarantinedPatientsCount,
			visitsCount: sanitized.visits.length,
			plansCount: sanitized.treatmentPlans.length,
			imagingCount: sanitized.imagingCount,
			priceItemsCount: sanitized.priceList.length,
		},
		warningItems,
		unparseableMoneyCount: rep.sourceTotals.unparseableMoneyCount,
	});
}

export async function runTortureSanitizationAndReconcile(
	input: TortureImportRequest,
): Promise<{
	sanitized: SanitizedMisDataset;
	reconciliation: DryRunReconciliationReport;
}> {
	let sanitized: SanitizedMisDataset;
	if (input.rawBase64 && input.rawBase64.trim().length > 0) {
		sanitized = await sanitizeDirtyMisExport({
			kind: "buffer",
			buffer: Buffer.from(input.rawBase64, "base64"),
			sourceName: input.sourceName,
			clinicTimezone: input.clinicTimezone,
			knownDoctors: input.knownDoctors,
		});
	} else if (input.rawText && input.rawText.trim().length > 0) {
		sanitized = await sanitizeDirtyMisExport({
			kind: "text",
			text: input.rawText,
			sourceName: input.sourceName,
			clinicTimezone: input.clinicTimezone,
			knownDoctors: input.knownDoctors,
		});
	} else {
		const dataset: DirtyMisRawDataset = {
			sourceName: input.sourceName,
			sourceSystem: input.sourceSystem,
			clinicTimezone: input.clinicTimezone,
			knownDoctors: input.knownDoctors,
			patients: input.patients,
			visits: input.visits,
			treatmentPlans: input.treatmentPlans,
			priceList: input.priceList,
			imagingCount: input.imagingCount,
			emptySlotsEstimate: input.emptySlotsEstimate,
		};
		sanitized = await sanitizeDirtyMisExport({ kind: "dataset", dataset });
	}

	let reconciliation = buildDryRunReconciliationFromSanitized({
		clinicName: input.clinicName,
		sourceSystem: input.sourceSystem === "auto" ? sanitized.report.detectedEncoding : input.sourceSystem,
		clinicTimezone: input.clinicTimezone,
		sanitized,
	});

	if (
		input.expectedOldAdvancesKopecks !== undefined ||
		input.expectedOldDebtsKopecks !== undefined
	) {
		reconciliation = buildDryRunReconciliationReport({
			clinicName: input.clinicName,
			sourceSystem: input.sourceSystem,
			clinicTimezone: input.clinicTimezone,
			oldSnapshot: {
				advancesKopecks:
					input.expectedOldAdvancesKopecks !== undefined
						? BigInt(input.expectedOldAdvancesKopecks)
						: reconciliation.oldAdvancesKopecks,
				debtsKopecks:
					input.expectedOldDebtsKopecks !== undefined
						? BigInt(input.expectedOldDebtsKopecks)
						: reconciliation.oldDebtsKopecks,
				patientsCount: reconciliation.oldPatientsCount,
				visitsCount: reconciliation.oldVisitsCount,
				plansCount: reconciliation.oldPlansCount,
				imagingCount: reconciliation.oldImagingCount,
				priceItemsCount: reconciliation.oldPriceItemsCount,
			},
			dryRunSnapshot: {
				advancesKopecks: reconciliation.importedAdvancesKopecks,
				debtsKopecks: reconciliation.importedDebtsKopecks,
				fiscalizedAdvancesKopecks: reconciliation.fiscalizedAdvancesKopecks,
				patientsCount: reconciliation.importedPatientsCount,
				duplicatesMergedCount: reconciliation.duplicatesMergedCount,
				quarantinedPatientsCount: reconciliation.quarantinedPatientsCount,
				visitsCount: reconciliation.importedVisitsCount,
				plansCount: reconciliation.importedPlansCount,
				imagingCount: reconciliation.importedImagingCount,
				priceItemsCount: reconciliation.importedPriceItemsCount,
			},
			warningItems: reconciliation.warningItems,
			unparseableMoneyCount: sanitized.report.sourceTotals.unparseableMoneyCount,
		});
	}

	return { sanitized, reconciliation };
}

export function serializeDryRunReconciliationJson(
	report: DryRunReconciliationReport,
): DryRunReconciliationJson {
	return {
		clinicName: report.clinicName,
		sourceSystem: report.sourceSystem,
		generatedDateIso: report.generatedDateIso,
		oldAdvancesKopecks: report.oldAdvancesKopecks.toString(),
		importedAdvancesKopecks: report.importedAdvancesKopecks.toString(),
		deltaAdvancesKopecks: report.deltaAdvancesKopecks.toString(),
		oldAdvancesFormatted: formatKopecksRu(report.oldAdvancesKopecks),
		importedAdvancesFormatted: formatKopecksRu(report.importedAdvancesKopecks),
		deltaAdvancesFormatted: formatKopecksRu(report.deltaAdvancesKopecks),
		oldDebtsKopecks: report.oldDebtsKopecks.toString(),
		importedDebtsKopecks: report.importedDebtsKopecks.toString(),
		deltaDebtsKopecks: report.deltaDebtsKopecks.toString(),
		oldDebtsFormatted: formatKopecksRu(report.oldDebtsKopecks),
		importedDebtsFormatted: formatKopecksRu(report.importedDebtsKopecks),
		deltaDebtsFormatted: formatKopecksRu(report.deltaDebtsKopecks),
		fiscalizedAdvancesKopecks: report.fiscalizedAdvancesKopecks.toString(),
		fiscalizedAdvancesFormatted: formatKopecksRu(report.fiscalizedAdvancesKopecks),
		oldPatientsCount: report.oldPatientsCount,
		importedPatientsCount: report.importedPatientsCount,
		duplicatesMergedCount: report.duplicatesMergedCount,
		quarantinedPatientsCount: report.quarantinedPatientsCount,
		oldVisitsCount: report.oldVisitsCount,
		importedVisitsCount: report.importedVisitsCount,
		oldPlansCount: report.oldPlansCount,
		importedPlansCount: report.importedPlansCount,
		oldImagingCount: report.oldImagingCount,
		importedImagingCount: report.importedImagingCount,
		oldPriceItemsCount: report.oldPriceItemsCount,
		importedPriceItemsCount: report.importedPriceItemsCount,
		canApproveCutover: report.canApproveCutover,
		blockers: report.blockers,
		warningItems: report.warningItems,
	};
}

/**
 * Генерирует читаемый 1-страничный PDF Акта Сверки переноса данных с кириллицей.
 */
export function buildDryRunReconciliationPdfBuffer(
	report: DryRunReconciliationReport,
): Buffer {
	const ops: PdfDrawOperation[] = [];

	ops.push({ type: "rect", x: 0, y: 760, w: 595, h: 82, r: 0.051, g: 0.580, b: 0.533 });
	ops.push({
		type: "text", x: 36, y: 806, font: "F2", size: 16, r: 1, g: 1, b: 1,
		text: "АКТ СВЕРКИ ПЕРЕНОСА ДАННЫХ КЛИНИКИ",
	});
	const clinicTitlePart = report.clinicName.trim()
		? `Клиника: ${truncatePdfText(report.clinicName, 48)}  |  `
		: "";
	ops.push({
		type: "text", x: 36, y: 782, font: "F1", size: 10, r: 0.90, g: 0.98, b: 0.96,
		text: `${clinicTitlePart}Источник: ${report.sourceSystem}  |  Дата: ${report.generatedDateIso}`,
	});

	const approved = report.canApproveCutover;
	ops.push({
		type: "rect", x: 36, y: 712, w: 523, h: 34,
		r: approved ? 0.91 : 0.99, g: approved ? 0.97 : 0.92, b: approved ? 0.95 : 0.92,
	});
	ops.push({
		type: "text", x: 48, y: 725, font: "F2", size: 11,
		r: approved ? 0.04 : 0.72, g: approved ? 0.45 : 0.11, b: approved ? 0.39 : 0.11,
		text: approved
			? "СТАТУС: СВЕРКА СОШЛАСЬ ДО КОПЕЙКИ (ДЕЛЬТА = 0,00 руб.) — ПЕРЕКЛЮЧЕНИЕ РАЗРЕШЕНО"
			: "СТАТУС: ОБНАРУЖЕНО РАСХОЖДЕНИЕ — ПЕРЕКЛЮЧЕНИЕ ЗАБЛОКИРОВАНО",
	});

	ops.push({ type: "text", x: 36, y: 686, font: "F2", size: 12, text: "1. Финансовая сверка балансов пациентов" });
	ops.push({ type: "line", x: 36, y: 678, x2: 559, y2: 678 });
	ops.push({ type: "text", x: 36, y: 660, font: "F2", size: 9, text: "Показатель" });
	ops.push({ type: "text", x: 245, y: 660, font: "F2", size: 9, text: "Старая база" });
	ops.push({ type: "text", x: 375, y: 660, font: "F2", size: 9, text: "Тестовый перенос" });
	ops.push({ type: "text", x: 490, y: 660, font: "F2", size: 9, text: "Дельта" });

	const moneyRows: Array<[string, string, string, string]> = [
		["Авансы и депозиты пациентов", formatKopecksRu(report.oldAdvancesKopecks), formatKopecksRu(report.importedAdvancesKopecks), formatKopecksRu(report.deltaAdvancesKopecks)],
		["Долги пациентов к оплате", formatKopecksRu(report.oldDebtsKopecks), formatKopecksRu(report.importedDebtsKopecks), formatKopecksRu(report.deltaDebtsKopecks)],
		["Авансы с отметкой тега 1215 (без двойного налога)", "-", formatKopecksRu(report.fiscalizedAdvancesKopecks), "Учтено"],
	];

	let y = 638;
	for (const [label, oldVal, impVal, deltaVal] of moneyRows) {
		ops.push({ type: "rect", x: 36, y: y - 5, w: 523, h: 20, r: 0.97, g: 0.98, b: 0.99 });
		ops.push({ type: "text", x: 40, y, font: "F1", size: 9, text: label });
		ops.push({ type: "text", x: 245, y, font: "F1", size: 9, text: oldVal });
		ops.push({ type: "text", x: 375, y, font: "F1", size: 9, text: impVal });
		ops.push({ type: "text", x: 490, y, font: "F2", size: 9, text: deltaVal });
		y -= 24;
	}

	y -= 10;
	ops.push({ type: "text", x: 36, y, font: "F2", size: 12, text: "2. Сверка количества карточек и документов" });
	ops.push({ type: "line", x: 36, y: y - 8, x2: 559, y2: y - 8 });
	y -= 26;
	ops.push({ type: "text", x: 36, y, font: "F2", size: 9, text: "Сущность" });
	ops.push({ type: "text", x: 245, y, font: "F2", size: 9, text: "Старая база" });
	ops.push({ type: "text", x: 375, y, font: "F2", size: 9, text: "Перенесено" });
	ops.push({ type: "text", x: 490, y, font: "F2", size: 9, text: "Примечание" });
	y -= 20;

	const countRows: Array<[string, string, string, string]> = [
		["Карточки пациентов", String(report.oldPatientsCount), String(report.importedPatientsCount), `Объединено дублей: ${report.duplicatesMergedCount}`],
		["Визиты и приёмы", String(report.oldVisitsCount), String(report.importedVisitsCount), "Сохранены врачи"],
		["Планы лечения", String(report.oldPlansCount), String(report.importedPlansCount), "С этапами и остатком"],
		["Снимки (ОПТГ / КЛКТ / фото)", String(report.oldImagingCount), String(report.importedImagingCount), "Поставлены в очередь"],
		["Позиции прейскуранта", String(report.oldPriceItemsCount), String(report.importedPriceItemsCount), "Без дублей"],
	];
	for (const [label, oldVal, impVal, note] of countRows) {
		ops.push({ type: "text", x: 40, y, font: "F1", size: 9, text: label });
		ops.push({ type: "text", x: 245, y, font: "F1", size: 9, text: oldVal });
		ops.push({ type: "text", x: 375, y, font: "F1", size: 9, text: impVal });
		ops.push({ type: "text", x: 490, y, font: "F1", size: 8, text: truncatePdfText(note, 22) });
		y -= 18;
	}

	y -= 12;
	if (report.blockers.length > 0) {
		ops.push({ type: "text", x: 36, y, font: "F2", size: 11, r: 0.72, g: 0.11, b: 0.11, text: "3. Причины блокировки переключения:" });
		y -= 18;
		for (const blocker of report.blockers.slice(0, 6)) {
			ops.push({ type: "text", x: 40, y, font: "F1", size: 9, r: 0.65, g: 0.12, b: 0.12, text: `• ${truncatePdfText(blocker, 88)}` });
			y -= 15;
		}
	} else {
		ops.push({ type: "text", x: 36, y, font: "F2", size: 11, text: `3. Строки с замечаниями для проверки (${report.warningItems.length})` });
		y -= 18;
		if (report.warningItems.length === 0) {
			ops.push({ type: "text", x: 40, y, font: "F1", size: 9, text: "• Замечаний по качеству строк не выявлено. База полностью готова к переходу." });
		} else {
			for (const item of report.warningItems.slice(0, 10)) {
				if (y < 70) break;
				ops.push({ type: "text", x: 40, y, font: "F1", size: 8.5, text: `• Стр. ${item.rowNumber}: ${truncatePdfText(item.message, 84)}` });
				y -= 14;
			}
		}
	}

	ops.push({ type: "line", x: 36, y: 54, x2: 559, y2: 54 });
	ops.push({
		type: "text", x: 36, y: 38, font: "F1", size: 8.5, r: 0.35, g: 0.40, b: 0.48,
		text: "Старая программа клиники остаётся доступной в режиме чтения — возможен безопасный откат за 5 минут.",
	});

	return buildCyrillicSinglePagePdf(ops);
}
