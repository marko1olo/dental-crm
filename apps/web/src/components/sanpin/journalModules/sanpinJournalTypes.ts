/**
 * apps/web/src/components/sanpin/journalModules/sanpinJournalTypes.ts
 *
 * Layer 0: Data contracts, TypeScript types for SanPin Sterilization Journal.
 * Mandate 8b: strictly <= 120 lines.
 */

import { countLabel } from "../../../lib/russianPlural";

export type SanPinCycleStatus = "passed" | "warning" | "failed" | "pending" | "quarantine" | "quarantined" | "untested";

export interface SanPinCycleEntry {
	id: string;
	date: string;
	time: string;
	cycleNumber: number | null;
	autoclaveCode: string;
	autoclaveModel: string;
	temperatureC: number | null;
	pressureBar: number | null;
	durationMin: number | null;
	regimeName: string;
	indicatorClass: "4" | "5" | "6";
	indicatorBrand?: string | undefined;
	colorBefore: string;
	colorBeforeHex: string;
	colorAfter: string;
	colorAfterHex: string;
	isIndicatorNorm: boolean | null;
	pouchCodes: string[];
	itemsSummary: string;
	operatorName: string;
	status: SanPinCycleStatus;
	batchSize?: number | undefined;
	batchBarcode?: string;
	psoStatus?: "norm" | "defect" | "none" | undefined;
	kraftPouchesCount?: number | undefined;
}

export type SanPinCycleBatchUnit = "наборов" | "лотков";

export type SanPinCycleBadgeTone = "success" | "danger" | "warning" | "neutral";

export interface SanPinCycleStatusPresentation {
	readonly kind: "passed" | "failed" | "quarantine";
	readonly resultLabel: string;
	readonly indicatorStatusLabel: string;
	readonly badgeTone: SanPinCycleBadgeTone;
	readonly isPassed: boolean;
}

/**
 * Единая честная презентация статуса цикла автоклава без ложного «Стерильно» / «Норма».
 * Любой неизвестный/неподтверждённый статус отображается как «Карантин» / «Не подтверждено».
 */
export function resolveCycleStatusPresentation(
	cyc: Pick<SanPinCycleEntry, "status" | "isIndicatorNorm">,
): SanPinCycleStatusPresentation {
	const rawStatus = typeof cyc.status === "string" ? cyc.status.trim().toLowerCase() : "";
	if (rawStatus === "failed" || cyc.isIndicatorNorm === false) {
		return {
			kind: "failed",
			resultLabel: "Брак",
			indicatorStatusLabel: "Не пройдено",
			badgeTone: "danger",
			isPassed: false,
		};
	}
	if (rawStatus === "passed" && cyc.isIndicatorNorm === true) {
		return {
			kind: "passed",
			resultLabel: "Стерильно",
			indicatorStatusLabel: "Норма",
			badgeTone: "success",
			isPassed: true,
		};
	}
	return {
		kind: "quarantine",
		resultLabel: "Карантин",
		indicatorStatusLabel: "Не подтверждено",
		badgeTone: "warning",
		isPassed: false,
	};
}

export interface SanPinCyclePsoPresentation {
	readonly label: string;
	readonly compactLabel: string;
	readonly tone: "success" | "danger" | "neutral";
}

export function resolveCyclePsoPresentation(
	psoStatus: SanPinCycleEntry["psoStatus"],
): SanPinCyclePsoPresentation {
	if (psoStatus === "norm") {
		return {
			label: "Очистка: норма",
			compactLabel: "Очистка: норма",
			tone: "success",
		};
	}
	if (psoStatus === "defect") {
		return {
			label: "Очистка: брак",
			compactLabel: "Очистка: брак",
			tone: "danger",
		};
	}
	return {
		label: "Очистка: не подтверждено",
		compactLabel: "Очистка: нет данных",
		tone: "neutral",
	};
}

export interface SanPinJournalStatusSummary {
	readonly total: number;
	readonly passed: number;
	readonly failed: number;
	readonly quarantine: number;
	readonly text: string;
	readonly badgeTone: SanPinCycleBadgeTone;
	readonly badgeLabel: string;
}

export function summarizeCycleStatuses(
	cycles: readonly Pick<SanPinCycleEntry, "status" | "isIndicatorNorm">[],
): SanPinJournalStatusSummary {
	let passed = 0;
	let failed = 0;
	let quarantine = 0;
	for (const cyc of cycles) {
		const presentation = resolveCycleStatusPresentation(cyc);
		if (presentation.kind === "passed") passed += 1;
		else if (presentation.kind === "failed") failed += 1;
		else quarantine += 1;
	}
	const total = cycles.length;
	if (total === 0) {
		return {
			total: 0,
			passed: 0,
			failed: 0,
			quarantine: 0,
			text: "Циклов за период нет",
			badgeTone: "neutral",
			badgeLabel: "Нет данных",
		};
	}
	const parts = [`Пройдено: ${passed} из ${total}`];
	if (failed > 0) parts.push(`брак: ${failed}`);
	if (quarantine > 0) parts.push(`карантин: ${quarantine}`);
	if (failed > 0) {
		return {
			total,
			passed,
			failed,
			quarantine,
			text: parts.join(", "),
			badgeTone: "danger",
			badgeLabel: `Брак: ${failed}`,
		};
	}
	if (quarantine > 0) {
		return {
			total,
			passed,
			failed,
			quarantine,
			text: parts.join(", "),
			badgeTone: "warning",
			badgeLabel: `На карантине: ${quarantine}`,
		};
	}
	return {
		total,
		passed,
		failed,
		quarantine,
		text: parts.join(", "),
		badgeTone: "success",
		badgeLabel: "Все циклы пройдены",
	};
}

/**
 * Честно извлекает размер партии стерилизации без подмены нуля/пустого значения на 25.
 * Возвращает `null`, если ни одно поле не содержит конечное неотрицательное число.
 */
export function resolveCycleBatchCount(
	cyc: Pick<SanPinCycleEntry, "batchSize" | "kraftPouchesCount">,
): number | null {
	for (const raw of [cyc.batchSize, cyc.kraftPouchesCount]) {
		if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
			return Math.trunc(raw);
		}
	}
	return null;
}

export function formatCycleBatchLabel(
	cyc: Pick<SanPinCycleEntry, "batchSize" | "kraftPouchesCount">,
	unit: SanPinCycleBatchUnit,
): string {
	const count = resolveCycleBatchCount(cyc);
	return count === null ? "—" : `${count} ${unit}`;
}

export function resolveSanPinCycleStatus(
	status: string | null | undefined,
	passedIndicator: boolean | null | undefined,
): SanPinCycleStatus {
	const raw = typeof status === "string" ? status.trim().toLowerCase() : "";
	if (raw === "failed" || passedIndicator === false) return "failed";
	if (raw === "passed") return "passed";
	return "quarantine";
}

export function formatCycleTelemetryValue(value: number | null | undefined, unit: string): string {
	if (typeof value !== "number" || !Number.isFinite(value)) return "—";
	return `${value}${unit}`;
}

export function formatCycleNumberLabel(cycleNumber: number | null | undefined): string {
	if (typeof cycleNumber !== "number" || !Number.isFinite(cycleNumber)) return "—";
	return `№${cycleNumber}`;
}

export function formatPackagesCountRu(count: number): string {
	return countLabel(count, "набор", "набора", "наборов");
}

export function formatShiftBatchButtonLabel(packagesCount: number, tempCelsius: 121 | 134 = 134): string {
	return `Пакетная стерилизация смены (${formatPackagesCountRu(packagesCount)}, ${tempCelsius}°C)`;
}

export type SanPinJournalPeriod = "day" | "week" | "month";

export interface SanPinSterilizationJournalProps {
	readonly initialFilterAutoclave?: string | undefined;
	readonly className?: string | undefined;
	readonly isCycleModalOpen?: boolean | undefined;
	readonly onOpenEquipmentModal?: (() => void) | undefined;
	readonly onOpenNewCycleModal?: (() => void) | undefined;
}

export { DEFAULT_CYCLES } from "./sanpinDefaultCycles";
