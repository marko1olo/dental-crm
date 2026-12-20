/**
 * apps/api/src/migration/bundleProbeSignals.ts
 *
 * Clarification signal builders and dry-run summary helpers for Omni-Migrator 2.0.
 */

import { stat } from "node:fs/promises";
import type {
	BundlePreviewColumnMapping,
	BundleProbeDryRunSummary,
	ClarificationOption,
	MigrationBundleDetailResponse,
} from "@dental/shared";
import type { migrationRuns } from "../db/schema.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import type { ClarificationCandidateSignal } from "./humanClarificationEngine.js";
import { detectSourceShape } from "./streamStage.js";
import type { BundleSourceFingerprintInput } from "./vendorProfiles/bundleMatcher.js";

const logger = createApiLogger("bundleProbeSignals");

export interface DetectedBundleSourceShape {
	readonly columns: string[];
	readonly sampleRows: string[][];
	readonly tableName: string;
	readonly detectedEncoding: string;
}

export async function collectBundleSourceShapes(input: {
	sources: MigrationBundleDetailResponse["sources"];
	runRowsMap: ReadonlyMap<string, typeof migrationRuns.$inferSelect>;
}): Promise<{
	fingerprints: BundleSourceFingerprintInput[];
	shapesBySourceKey: Map<string, DetectedBundleSourceShape>;
}> {
	const fingerprints: BundleSourceFingerprintInput[] = [];
	const shapesBySourceKey = new Map<string, DetectedBundleSourceShape>();

	for (const source of input.sources) {
		if (!source.runId || source.sourceKind !== "table") continue;
		const run = input.runRowsMap.get(source.runId);
		if (!run?.uploadPath) continue;
		try {
			const byteSize =
				run.sourceBytes && run.sourceBytes > 0
					? run.sourceBytes
					: (await stat(run.uploadPath)).size;
			const hashIdx = source.sourceKey.indexOf("#");
			const preferredTable =
				hashIdx >= 0 ? source.sourceKey.slice(hashIdx + 1) : undefined;
			const shape = await detectSourceShape({
				filePath: run.uploadPath,
				fileName: run.uploadFileName ?? run.sourceName,
				byteSize,
				forcedKind: undefined,
				...(preferredTable ? { preferredTable } : {}),
			});
			shapesBySourceKey.set(source.sourceKey, {
				columns: shape.columns,
				sampleRows: shape.sampleRows,
				tableName: shape.tableName,
				detectedEncoding: shape.detectedEncoding,
			});
			fingerprints.push({
				sourceKey: source.sourceKey,
				tableName: shape.tableName,
				columns: shape.columns,
				encoding: shape.detectedEncoding,
				sampleIds: shape.sampleRows
					.map((r) => r[0] ?? "")
					.filter(Boolean)
					.slice(0, 5),
			});
		} catch (shapeErr: unknown) {
			logger.warn(
				{ err: safeLogError(shapeErr), sourceKey: source.sourceKey },
				"[bundleProbeSignals] detectSourceShape fallback",
			);
			if (source.profile) {
				fingerprints.push({
					sourceKey: source.sourceKey,
					columns: source.profile.columns.map((c) => c.columnName),
				});
			}
		}
	}

	return { fingerprints, shapesBySourceKey };
}

export function toColumnSampleRecord(
	columns: readonly string[],
	row: readonly string[],
): Record<string, string> {
	const out: Record<string, string> = {};
	for (let i = 0; i < columns.length && i < 16; i += 1) {
		const col = columns[i];
		if (!col) continue;
		const val = (row[i] ?? "").trim();
		out[col] = val.length > 160 ? `${val.slice(0, 157)}...` : val;
	}
	return out;
}

export function buildArchiveDontKnowOption(): ClarificationOption {
	return {
		optionId: "archive_dont_know",
		labelRu: "Не знаю — сохранить в заметки карты, чтобы ничего не пропало",
		hintRu: "Запись перенесётся без потерь, а исходное значение останется в примечаниях.",
		isRecommended: false,
		isSafeDontKnow: true,
		effect: { unmappedHandling: "archive_to_legacy_metadata" },
	};
}

export function buildSignalsForBundleSource(input: {
	sourceKey: string;
	tableName: string;
	columns: readonly string[];
	sampleRows: readonly (readonly string[])[];
	estimatedRows: number;
	mappedColumns: readonly BundlePreviewColumnMapping[];
}): ClarificationCandidateSignal[] {
	const signals: ClarificationCandidateSignal[] = [];
	const firstRow = input.sampleRows[0];
	const fullRowPeek =
		firstRow && input.columns.length > 0
			? {
					tableName: input.tableName,
					rowNumber: 1,
					cells: toColumnSampleRecord(input.columns, firstRow),
				}
			: undefined;

	const mappedByCol = new Map(
		input.mappedColumns.map((col) => [col.sourceColumn, col]),
	);

	for (let idx = 0; idx < input.columns.length; idx += 1) {
		const colName = input.columns[idx];
		if (!colName) continue;
		const mapped = mappedByCol.get(colName);
		const samples = input.sampleRows
			.map((row) => (row[idx] ?? "").trim())
			.filter(Boolean)
			.slice(0, 5);
		const firstNonEmpty = samples[0] ?? "";

		if (
			/(tooth|зуб|formula|tformula)/i.test(colName) &&
			samples.some((s) => {
				const n = Number.parseInt(s, 10);
				return Number.isFinite(n) && n >= 11 && n <= 32;
			})
		) {
			signals.push({
				id: `tooth:${input.sourceKey}:${colName}`,
				kind: "tooth_notation",
				sourceTable: input.sourceKey,
				sourceColumn: colName,
				confidence: 0.72,
				impactRowsCount: input.estimatedRows,
				isCriticalTrigger: true,
				localSamples: samples,
				...(fullRowPeek ? { localFullRowPeek: fullRowPeek } : {}),
				suggestedOptions: [
					{
						optionId: "fdi",
						labelRu: "Международная схема FDI (11–48 и 51–85 для молочных)",
						isRecommended: true,
						isSafeDontKnow: false,
						effect: { toothNotation: "fdi" },
					},
					{
						optionId: "universal",
						labelRu: "Сквозная нумерация (1–32)",
						isRecommended: false,
						isSafeDontKnow: false,
						effect: { toothNotation: "universal_1_32" },
					},
					buildArchiveDontKnowOption(),
				],
			});
			continue;
		}

		if (/(amount|sum|price|total|debt|advance|oplat|сумм|долг|аванс)/i.test(colName)) {
			const hasNegative = samples.some((s) => s.trim().startsWith("-"));
			if (hasNegative) {
				signals.push({
					id: `neg:${input.sourceKey}:${colName}`,
					kind: "negative_amount_semantics",
					sourceTable: input.sourceKey,
					sourceColumn: colName,
					confidence: 0.68,
					impactRowsCount: input.estimatedRows,
					isCriticalTrigger: true,
					localSamples: samples,
					...(fullRowPeek ? { localFullRowPeek: fullRowPeek } : {}),
					suggestedOptions: [
						{
							optionId: "refund",
							labelRu: "Это возврат средств пациенту",
							isRecommended: true,
							isSafeDontKnow: false,
							effect: { negativeAmountSemantics: "refund" },
						},
						{
							optionId: "debt",
							labelRu: "Это задолженность пациента перед клиникой",
							isRecommended: false,
							isSafeDontKnow: false,
							effect: { negativeAmountSemantics: "debt" },
						},
						{
							optionId: "advance_spend",
							labelRu: "Это списание ранее внесённого аванса",
							isRecommended: false,
							isSafeDontKnow: false,
							effect: { negativeAmountSemantics: "advance_writeoff" },
						},
						buildArchiveDontKnowOption(),
					],
				});
			}

			const looksIntegerLarge =
				samples.length > 0 &&
				samples.every((s) => /^\d{4,}$/.test(s.replace(/\s+/g, ""))) &&
				!firstNonEmpty.includes(".") &&
				!firstNonEmpty.includes(",");
			if (looksIntegerLarge && (!mapped || mapped.confidence < 0.95)) {
				signals.push({
					id: `money:${input.sourceKey}:${colName}`,
					kind: "money_unit",
					sourceTable: input.sourceKey,
					sourceColumn: colName,
					confidence: 0.74,
					impactRowsCount: input.estimatedRows,
					isCriticalTrigger: true,
					localSamples: samples,
					...(fullRowPeek ? { localFullRowPeek: fullRowPeek } : {}),
					suggestedOptions: [
						{
							optionId: "rubles",
							labelRu: "Суммы указаны в рублях (например, 1500 = 1 500 ₽)",
							isRecommended: true,
							isSafeDontKnow: false,
							effect: { moneyUnit: "rubles_int" },
						},
						{
							optionId: "kopecks",
							labelRu: "Суммы указаны в копейках (например, 150000 = 1 500 ₽)",
							isRecommended: false,
							isSafeDontKnow: false,
							effect: { moneyUnit: "kopecks" },
						},
						buildArchiveDontKnowOption(),
					],
				});
			}
		}

		if (mapped && mapped.confidence < 0.92 && mapped.targetField !== "ignore") {
			signals.push({
				id: `col:${input.sourceKey}:${colName}`,
				kind: "column_mapping",
				sourceTable: input.sourceKey,
				sourceColumn: colName,
				confidence: mapped.confidence,
				impactRowsCount: input.estimatedRows,
				isCriticalTrigger: false,
				localSamples: samples,
				...(fullRowPeek ? { localFullRowPeek: fullRowPeek } : {}),
				suggestedOptions: [
					{
						optionId: `keep:${mapped.targetField}`,
						labelRu: `Перенести как «${mapped.targetField}»`,
						isRecommended: true,
						isSafeDontKnow: false,
						effect: { targetField: mapped.targetField },
					},
					{
						optionId: "ignore_col",
						labelRu: "Не использовать в основных полях, оставить в архиве карточки",
						isRecommended: false,
						isSafeDontKnow: false,
						effect: {
							targetField: "ignore",
							unmappedHandling: "archive_to_legacy_metadata",
						},
					},
					buildArchiveDontKnowOption(),
				],
			});
		}
	}

	return signals;
}

export function summarizeDryRunFromDetail(
	detail: MigrationBundleDetailResponse,
): BundleProbeDryRunSummary {
	let estimatedPatients = 0;
	let estimatedDoctors = 0;
	let estimatedServices = 0;
	let estimatedVisits = 0;
	let estimatedInvoicesAndPayments = 0;
	let estimatedDocumentsAndImages = 0;
	let moneyTotal = 0n;
	let advancesTotal = 0n;
	let debtsTotal = 0n;

	for (const source of detail.sources) {
		switch (source.detectedEntityKind) {
			case "patients":
			case "family_groups":
				estimatedPatients += source.estimatedRows;
				break;
			case "doctors":
				estimatedDoctors += source.estimatedRows;
				break;
			case "services":
				estimatedServices += source.estimatedRows;
				break;
			case "appointments":
			case "visits":
			case "tooth_states":
				estimatedVisits += source.estimatedRows;
				break;
			case "treatment_plans":
			case "invoices":
			case "payments":
				estimatedInvoicesAndPayments += source.estimatedRows;
				break;
			case "patient_documents":
			case "dicom_studies":
				estimatedDocumentsAndImages += source.estimatedRows;
				break;
			default:
				break;
		}
		if (source.sourceMoneyTotalKopecks) {
			moneyTotal += BigInt(source.sourceMoneyTotalKopecks);
		}
		if (source.sourceAdvancesKopecks) {
			advancesTotal += BigInt(source.sourceAdvancesKopecks);
		}
		if (source.sourceDebtsKopecks) {
			debtsTotal += BigInt(source.sourceDebtsKopecks);
		}
	}

	return {
		estimatedPatients,
		estimatedDoctors,
		estimatedServices,
		estimatedVisits,
		estimatedInvoicesAndPayments,
		estimatedDocumentsAndImages,
		sourceMoneyTotalKopecks: moneyTotal.toString(),
		sourceAdvancesKopecks: advancesTotal.toString(),
		sourceDebtsKopecks: debtsTotal.toString(),
	};
}
