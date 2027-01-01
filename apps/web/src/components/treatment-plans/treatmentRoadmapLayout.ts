import {
	escapeHtml,
	parseKopecks,
	type Kopecks,
	type WorldCurrencyCode,
} from "@dental/shared";
import { formatPlural } from "@dental/shared/intl";
import { formatMinorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { wrapSvgLabelLines } from "../ui/charts/sankeyLayout";
import type { TreatmentPlanStage } from "./types";

export type TreatmentRoadmapStageStatus = "completed" | "next" | "planned";

export interface TreatmentRoadmapStageInput {
	readonly stageNumber: number;
	readonly title: string;
	readonly timingLabel?: string | null | undefined;
	readonly estimatedWeeks?: number | undefined;
	readonly estimatedVisits?: number | undefined;
	/** Exact integer/bigint kopecks (Mandate 8bm — zero float / 100). */
	readonly totalKopecks: number | bigint;
	readonly status?: TreatmentRoadmapStageStatus | undefined;
}

export interface TreatmentRoadmapPrintLabels {
	readonly heading?: string | undefined;
	readonly totalPrefix?: string | undefined;
	readonly stagePrefix?: string | undefined;
	readonly stageCountLabel?: string | undefined;
	readonly statusCompleted?: string | undefined;
	readonly statusNext?: string | undefined;
	readonly statusPlanned?: string | undefined;
	readonly defaultTiming?: string | undefined;
}

export interface ResolvedTreatmentRoadmapLabels {
	readonly heading: string;
	readonly totalPrefix: string;
	readonly stagePrefix: string;
	readonly statusCompleted: string;
	readonly statusNext: string;
	readonly statusPlanned: string;
	readonly defaultTiming: string;
}

export interface TreatmentRoadmapLayoutCard {
	readonly stageNumber: number;
	readonly rowIndex: number;
	readonly colIndex: number;
	readonly title: string;
	readonly titleLines: readonly string[];
	readonly timingText: string;
	readonly amountKopecks: bigint;
	readonly amountText: string;
	readonly status: TreatmentRoadmapStageStatus;
	readonly statusLabel: string;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export interface TreatmentRoadmapConnector {
	readonly kind: "horizontal" | "row_wrap";
	readonly pathD: string;
	readonly arrowX: number;
	readonly arrowY: number;
	readonly arrowDirection: "right" | "down";
	readonly gutterY?: number | undefined;
}

export interface TreatmentRoadmapLayout {
	readonly width: number;
	readonly height: number;
	readonly rowCount: number;
	readonly maxStagesPerRow: number;
	readonly totalKopecks: bigint;
	readonly totalFormatted: string;
	readonly cards: readonly TreatmentRoadmapLayoutCard[];
	readonly connectors: readonly TreatmentRoadmapConnector[];
}

export interface RoadmapCardPrintPalette {
	readonly borderColor: string;
	readonly borderWidth: number;
	readonly borderDash: string | undefined;
	readonly badgeFill: string;
	readonly badgeStroke: string;
	readonly badgeText: string;
	readonly pillFill: string;
	readonly pillStroke: string;
	readonly pillText: string;
}

const DEFAULT_WIDTH = 680;
const CARD_HEIGHT = 92;
const GAP_X = 20;
const ROW_GAP_Y = 26;
const PAD_X = 6;
const PAD_Y = 8;

export const DEFAULT_ROADMAP_LABELS: ResolvedTreatmentRoadmapLabels = {
	heading: "Дорожная карта лечения",
	totalPrefix: "Итого",
	stagePrefix: "Этап",
	statusCompleted: "Выполнен",
	statusNext: "Следующий",
	statusPlanned: "План",
	defaultTiming: "По плану",
};

function toNonNegativeBigIntKopecks(value: number | bigint): bigint {
	if (typeof value === "bigint") {
		return value > 0n ? value : 0n;
	}
	if (!Number.isFinite(value) || value <= 0) {
		return 0n;
	}
	return BigInt(Math.round(value));
}

function formatRoadmapKopecksDefault(
	amountKopecks: bigint,
	currencyCode?: WorldCurrencyCode,
	locale?: string,
): string {
	return formatMinorDisplayMoney(amountKopecks, {
		currencyCode,
		locale,
		trimWholeFraction: true,
	});
}

function formatStageTimingText(
	stage: TreatmentRoadmapStageInput,
	defaultTiming: string,
): string {
	const explicit = stage.timingLabel?.trim();
	if (explicit) return explicit;
	const parts: string[] = [];
	if (
		typeof stage.estimatedWeeks === "number" &&
		Number.isFinite(stage.estimatedWeeks) &&
		stage.estimatedWeeks > 0
	) {
		parts.push(`~${Math.round(stage.estimatedWeeks)} нед.`);
	}
	if (
		typeof stage.estimatedVisits === "number" &&
		Number.isFinite(stage.estimatedVisits) &&
		stage.estimatedVisits > 0
	) {
		parts.push(
			formatPlural("ru-RU", Math.round(stage.estimatedVisits), {
				one: "{count} визит",
				few: "{count} визита",
				many: "{count} визитов",
				other: "{count} визитов",
			}),
		);
	}
	return parts.length > 0 ? parts.join(" · ") : defaultTiming;
}

export function formatRoadmapStageCountRu(count: number): string {
	return formatPlural("ru-RU", count, {
		one: "{count} этап",
		few: "{count} этапа",
		many: "{count} этапов",
		other: "{count} этапов",
	});
}

function fmtCoord(n: number): string {
	return Number.isFinite(n) ? n.toFixed(1) : "0.0";
}

/**
 * Maps canonical `TreatmentPlanStage[]` to print-ready `TreatmentRoadmapStageInput[]`
 * strictly preserving BIGINT/integer kopecks (`Mandate 8bm`) including explicit `0 ₽` warranty stages.
 */
export function mapTreatmentPlanStagesToRoadmap(
	stages: readonly TreatmentPlanStage[],
): readonly TreatmentRoadmapStageInput[] {
	let assignedNext = false;
	return stages.map((stage, idx) => {
		const allItemsCompleted =
			stage.items.length > 0 && stage.items.every((item) => Boolean(item.isCompleted));
		const isCompleted = stage.status === "completed" || allItemsCompleted;

		let status: TreatmentRoadmapStageStatus;
		if (isCompleted) {
			status = "completed";
		} else if (stage.status === "in_progress" || !assignedNext) {
			status = "next";
			assignedNext = true;
		} else {
			status = "planned";
		}

		// Respect explicit 0 kopecks (e.g. 100% warranty rework stage) instead of falling back to legacy totalRub
		const hasExplicitKopecks =
			typeof stage.totalKopecks === "number" &&
			Number.isFinite(stage.totalKopecks) &&
			stage.totalKopecks >= 0;
		const stageKopecks: Kopecks = hasExplicitKopecks
			? stage.totalKopecks
			: parseKopecks(stage.totalRub || 0);

		return {
			stageNumber: stage.stageNumber || idx + 1,
			title: stage.title || `Этап ${idx + 1}`,
			estimatedWeeks: stage.estimatedWeeks,
			estimatedVisits: stage.estimatedVisits,
			totalKopecks: stageKopecks,
			status,
		};
	});
}

/**
 * Pure A4 vector roadmap layout solver (max 4 stages per row with orthogonal row-wrap connectors).
 * Returns `null` for 0 stages so empty plans print zero blank boxes on paper.
 */
export function buildTreatmentRoadmapLayout(
	stages: readonly TreatmentRoadmapStageInput[],
	options: {
		readonly width?: number | undefined;
		readonly maxStagesPerRow?: number | undefined;
		readonly labels?: TreatmentRoadmapPrintLabels | undefined;
		readonly formatAmount?: ((amountKopecks: bigint) => string) | undefined;
		readonly currencyCode?: WorldCurrencyCode | undefined;
		readonly locale?: string | undefined;
	} = {},
): TreatmentRoadmapLayout | null {
	if (!stages || stages.length === 0) {
		return null;
	}

	const labels: ResolvedTreatmentRoadmapLabels = {
		heading: options.labels?.heading ?? DEFAULT_ROADMAP_LABELS.heading,
		totalPrefix: options.labels?.totalPrefix ?? DEFAULT_ROADMAP_LABELS.totalPrefix,
		stagePrefix: options.labels?.stagePrefix ?? DEFAULT_ROADMAP_LABELS.stagePrefix,
		statusCompleted: options.labels?.statusCompleted ?? DEFAULT_ROADMAP_LABELS.statusCompleted,
		statusNext: options.labels?.statusNext ?? DEFAULT_ROADMAP_LABELS.statusNext,
		statusPlanned: options.labels?.statusPlanned ?? DEFAULT_ROADMAP_LABELS.statusPlanned,
		defaultTiming: options.labels?.defaultTiming ?? DEFAULT_ROADMAP_LABELS.defaultTiming,
	};
	const formatAmount =
		options.formatAmount ??
		((amountKopecks: bigint) =>
			formatRoadmapKopecksDefault(amountKopecks, options.currencyCode, options.locale));
	const width = Math.max(480, Math.round(options.width ?? DEFAULT_WIDTH));
	const maxStagesPerRow = Math.max(1, Math.min(4, Math.round(options.maxStagesPerRow ?? 4)));

	const rows: TreatmentRoadmapStageInput[][] = [];
	for (let i = 0; i < stages.length; i += maxStagesPerRow) {
		rows.push(stages.slice(i, i + maxStagesPerRow));
	}

	const rowCount = rows.length;
	const innerWidth = width - PAD_X * 2;
	const referenceCols = Math.min(maxStagesPerRow, stages.length);
	const baseCardWidth =
		referenceCols === 1
			? Math.min(340, innerWidth)
			: (innerWidth - GAP_X * (referenceCols - 1)) / referenceCols;
	const maxCharsPerLine = Math.max(14, Math.floor((baseCardWidth - 20) / 6.3));

	const cards: TreatmentRoadmapLayoutCard[] = [];
	const connectors: TreatmentRoadmapConnector[] = [];
	let totalKopecks = 0n;

	for (let rowIdx = 0; rowIdx < rowCount; rowIdx += 1) {
		const rowStages = rows[rowIdx] ?? [];
		const rowCols = rowStages.length;
		const cardWidth =
			rowCount === 1
				? baseCardWidth
				: (innerWidth - GAP_X * (maxStagesPerRow - 1)) / maxStagesPerRow;
		const rowTotalW = rowCols * cardWidth + Math.max(0, rowCols - 1) * GAP_X;
		const startX = rowCount === 1 ? PAD_X + (innerWidth - rowTotalW) / 2 : PAD_X;
		const rowY = PAD_Y + rowIdx * (CARD_HEIGHT + ROW_GAP_Y);

		for (let colIdx = 0; colIdx < rowCols; colIdx += 1) {
			const stage = rowStages[colIdx];
			if (!stage) continue;

			const amountKop = toNonNegativeBigIntKopecks(stage.totalKopecks);
			totalKopecks += amountKop;

			const status: TreatmentRoadmapStageStatus =
				stage.status ?? (rowIdx === 0 && colIdx === 0 ? "next" : "planned");
			const statusLabel =
				status === "completed"
					? labels.statusCompleted
					: status === "next"
						? labels.statusNext
						: labels.statusPlanned;

			const cleanTitle =
				stage.title.replace(/^Этап\s*\d+\s*[:.—-]\s*/i, "").trim() ||
				stage.title.trim() ||
				`${labels.stagePrefix} ${stage.stageNumber}`;
			const cardX = startX + colIdx * (cardWidth + GAP_X);

			cards.push({
				stageNumber: stage.stageNumber,
				rowIndex: rowIdx,
				colIndex: colIdx,
				title: cleanTitle,
				titleLines: wrapSvgLabelLines(cleanTitle, maxCharsPerLine, 2),
				timingText: formatStageTimingText(stage, labels.defaultTiming),
				amountKopecks: amountKop,
				amountText: formatAmount(amountKop),
				status,
				statusLabel,
				x: cardX,
				y: rowY,
				width: cardWidth,
				height: CARD_HEIGHT,
			});

			if (colIdx < rowCols - 1) {
				const xStart = cardX + cardWidth + 2;
				const xEnd = cardX + cardWidth + GAP_X - 4;
				const midY = rowY + CARD_HEIGHT / 2;
				connectors.push({
					kind: "horizontal",
					pathD: `M ${fmtCoord(xStart)} ${fmtCoord(midY)} L ${fmtCoord(xEnd)} ${fmtCoord(midY)}`,
					arrowX: xEnd,
					arrowY: midY,
					arrowDirection: "right",
				});
			}
		}

		// Orthogonal row-wrap connector strictly routed through ROW_GAP_Y corridor
		if (rowIdx < rowCount - 1) {
			const lastInRow = cards[cards.length - 1];
			const nextRowY = PAD_Y + (rowIdx + 1) * (CARD_HEIGHT + ROW_GAP_Y);
			const nextFirstCenterX = PAD_X + cardWidth / 2;
			if (lastInRow) {
				const fromX = lastInRow.x + lastInRow.width / 2;
				const fromY = lastInRow.y + lastInRow.height + 2;
				const gutterY = lastInRow.y + lastInRow.height + ROW_GAP_Y / 2;
				const toY = nextRowY - 4;
				connectors.push({
					kind: "row_wrap",
					pathD: `M ${fmtCoord(fromX)} ${fmtCoord(fromY)} L ${fmtCoord(fromX)} ${fmtCoord(gutterY)} L ${fmtCoord(nextFirstCenterX)} ${fmtCoord(gutterY)} L ${fmtCoord(nextFirstCenterX)} ${fmtCoord(toY)}`,
					arrowX: nextFirstCenterX,
					arrowY: toY,
					arrowDirection: "down",
					gutterY,
				});
			}
		}
	}

	const totalHeight =
		PAD_Y * 2 + rowCount * CARD_HEIGHT + Math.max(0, rowCount - 1) * ROW_GAP_Y;

	return {
		width,
		height: totalHeight,
		rowCount,
		maxStagesPerRow,
		totalKopecks,
		totalFormatted: formatAmount(totalKopecks),
		cards,
		connectors,
	};
}

export function resolveRoadmapCardPrintPalette(
	status: TreatmentRoadmapStageStatus,
): RoadmapCardPrintPalette {
	if (status === "completed") {
		return {
			borderColor: "#047857",
			borderWidth: 1.5,
			borderDash: undefined,
			badgeFill: "#ecfdf5",
			badgeStroke: "#047857",
			badgeText: "#065f46",
			pillFill: "#ecfdf5",
			pillStroke: "#047857",
			pillText: "#065f46",
		};
	}
	if (status === "next") {
		return {
			borderColor: "#0f766e",
			borderWidth: 2,
			borderDash: undefined,
			badgeFill: "#0f766e",
			badgeStroke: "#0f766e",
			badgeText: "#ffffff",
			pillFill: "#f0fdfa",
			pillStroke: "#0f766e",
			pillText: "#115e59",
		};
	}
	return {
		borderColor: "#64748b",
		borderWidth: 1,
		borderDash: "4 2",
		badgeFill: "#ffffff",
		badgeStroke: "#475569",
		badgeText: "#1e293b",
		pillFill: "#f8fafc",
		pillStroke: "#94a3b8",
		pillText: "#334155",
	};
}

export function buildRoadmapArrowPolygonPoints(conn: TreatmentRoadmapConnector): string {
	if (conn.arrowDirection === "down") {
		return `${fmtCoord(conn.arrowX - 3.5)},${fmtCoord(conn.arrowY - 4)} ${fmtCoord(conn.arrowX + 3.5)},${fmtCoord(conn.arrowY - 4)} ${fmtCoord(conn.arrowX)},${fmtCoord(conn.arrowY + 2)}`;
	}
	return `${fmtCoord(conn.arrowX - 4)},${fmtCoord(conn.arrowY - 3.5)} ${fmtCoord(conn.arrowX - 4)},${fmtCoord(conn.arrowY + 3.5)} ${fmtCoord(conn.arrowX + 2)},${fmtCoord(conn.arrowY)}`;
}

/**
 * Pure print-safe HTML/SVG generator for `DentePrintEngine` A4 HTML strings.
 * Escapes EVERY dynamic label, title, timing, and currency string strictly via SSOT `escapeHtml` (0 XSS!).
 * Returns `""` for 0 stages.
 */
export function buildTreatmentRoadmapPrintSvgHtml(
	stages: readonly TreatmentRoadmapStageInput[],
	options: {
		readonly maxStagesPerRow?: number | undefined;
		readonly labels?: TreatmentRoadmapPrintLabels | undefined;
		readonly formatAmount?: ((amountKopecks: bigint) => string) | undefined;
		readonly currencyCode?: WorldCurrencyCode | undefined;
		readonly locale?: string | undefined;
	} = {},
): string {
	const layout = buildTreatmentRoadmapLayout(stages, options);
	if (!layout) return "";

	const heading = options.labels?.heading ?? DEFAULT_ROADMAP_LABELS.heading;
	const totalPrefix = options.labels?.totalPrefix ?? DEFAULT_ROADMAP_LABELS.totalPrefix;
	const stageCountLabel =
		options.labels?.stageCountLabel ?? formatRoadmapStageCountRu(layout.cards.length);

	const connectorsSvg = layout.connectors
		.map(
			(conn) =>
				`<path d="${conn.pathD}" fill="none" stroke="#475569" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /><polygon points="${buildRoadmapArrowPolygonPoints(conn)}" fill="#475569" />`,
		)
		.join("");

	const cardsSvg = layout.cards
		.map((card) => {
			const pal = resolveRoadmapCardPrintPalette(card.status);
			const badgeCx = card.x + 16;
			const badgeCy = card.y + 17;
			const pillText = card.status === "completed" ? `✓ ${card.statusLabel}` : card.statusLabel;
			const pillW = Math.min(card.width - 38, Math.max(46, pillText.length * 5.6 + 12));
			const pillX = card.x + card.width - pillW - 8;
			const pillY = card.y + 9;
			const titleStartY = card.y + 40;
			const timingY = card.y + 66;
			const dividerY = card.y + 72;
			const amountY = card.y + 85;
			const dashAttr = pal.borderDash ? ` stroke-dasharray="${pal.borderDash}"` : "";

			const titleTspans = card.titleLines
				.map(
					(line, idx) =>
						`<tspan x="${fmtCoord(card.x + 9)}" dy="${idx === 0 ? 0 : 11.5}">${escapeHtml(line)}</tspan>`,
				)
				.join("");

			return `<g data-roadmap-stage="${card.stageNumber}" data-roadmap-status="${card.status}">
				<rect x="${fmtCoord(card.x)}" y="${fmtCoord(card.y)}" width="${fmtCoord(card.width)}" height="${fmtCoord(card.height)}" rx="7" fill="#ffffff" stroke="${pal.borderColor}" stroke-width="${pal.borderWidth}"${dashAttr} />
				<circle cx="${fmtCoord(badgeCx)}" cy="${fmtCoord(badgeCy)}" r="9" fill="${pal.badgeFill}" stroke="${pal.badgeStroke}" stroke-width="1.25" />
				<text x="${fmtCoord(badgeCx)}" y="${fmtCoord(badgeCy + 3.5)}" text-anchor="middle" fill="${pal.badgeText}" font-size="9.5" font-weight="700" font-family="ui-monospace, monospace">${escapeHtml(String(card.stageNumber))}</text>
				<rect x="${fmtCoord(pillX)}" y="${fmtCoord(pillY)}" width="${fmtCoord(pillW)}" height="16" rx="8" fill="${pal.pillFill}" stroke="${pal.pillStroke}" stroke-width="0.85" />
				<text x="${fmtCoord(pillX + pillW / 2)}" y="${fmtCoord(pillY + 11)}" text-anchor="middle" fill="${pal.pillText}" font-size="8.2" font-weight="600">${escapeHtml(pillText)}</text>
				<text x="${fmtCoord(card.x + 9)}" y="${fmtCoord(titleStartY)}" fill="#111827" font-size="10.2" font-weight="700">${titleTspans}</text>
				<text x="${fmtCoord(card.x + 9)}" y="${fmtCoord(timingY)}" fill="#4b5563" font-size="8.8">${escapeHtml(card.timingText)}</text>
				<line x1="${fmtCoord(card.x + 8)}" y1="${fmtCoord(dividerY)}" x2="${fmtCoord(card.x + card.width - 8)}" y2="${fmtCoord(dividerY)}" stroke="#d1d5db" stroke-width="0.75" />
				<text x="${fmtCoord(card.x + card.width - 9)}" y="${fmtCoord(amountY)}" text-anchor="end" fill="#111827" font-size="10.5" font-weight="700" font-family="ui-monospace, monospace">${escapeHtml(card.amountText)}</text>
			</g>`;
		})
		.join("");

	return `<section data-testid="treatment-roadmap-print-svg" class="dente-print-roadmap" style="break-inside:avoid;page-break-inside:avoid;margin:3.5mm 0 4mm 0;padding:2.5mm 3mm;background:#ffffff;border:0.75pt solid #cbd5e1;border-radius:6px;-webkit-print-color-adjust:exact;print-color-adjust:exact;">
		<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:2mm;font-size:8.5pt;color:#111827;">
			<strong>${escapeHtml(heading)}</strong>
			<span style="font-size:8pt;color:#4b5563;font-variant-numeric:tabular-nums;">${escapeHtml(stageCountLabel)} · ${escapeHtml(totalPrefix)}: <strong style="color:#111827;">${escapeHtml(layout.totalFormatted)}</strong></span>
		</div>
		<svg role="img" aria-label="${escapeHtml(heading)}" viewBox="0 0 ${layout.width} ${layout.height}" width="100%" style="display:block;height:auto;max-width:100%;">
			${connectorsSvg}
			${cardsSvg}
		</svg>
	</section>`;
}
