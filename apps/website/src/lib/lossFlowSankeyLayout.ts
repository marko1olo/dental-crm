import { LOSS_CALCULATOR_ASSUMPTIONS } from "../data/lossCalculator";
import { basisPointsFromPercent, percentageOfKopecks, toExactKopecks } from "./money";

export interface LossFlowSankeyInput {
	/** Недозакрытые комплексные планы (в целых копейках/мес) */
	readonly stalledPlansLossKopecks: number;
	/** Пустые окна и неявки (в целых копейках/мес) */
	readonly emptySlotsLossKopecks: number;
	/** Потерянные повторные осмотры (в целых копейках/мес) */
	readonly missedRecallsLossKopecks: number;
	/** Консервативная доля возврата с DENTE в % (по умолчанию 45) */
	readonly recoverySharePct?: number | undefined;
}

export interface LossFlowSankeyLayoutOptions {
	readonly width?: number | undefined;
	readonly height?: number | undefined;
	readonly paddingLeft?: number | undefined;
	readonly paddingRight?: number | undefined;
	readonly paddingY?: number | undefined;
	readonly nodeWidth?: number | undefined;
	readonly nodeGapPx?: number | undefined;
	readonly minNodeHeightPx?: number | undefined;
	readonly minLabelGapPx?: number | undefined;
	readonly labelBlockHeightPx?: number | undefined;
}

export type LossFlowSourceId = "stalled_plans" | "empty_slots" | "missed_recalls";
export type LossFlowTargetId = "dente_recovered" | "growth_reserve";

export interface LossFlowSankeyNode<TId extends string = LossFlowSourceId | LossFlowTargetId> {
	readonly id: TId;
	readonly column: 0 | 1;
	readonly label: string;
	readonly shortLabel: string;
	readonly valueKopecks: number;
	readonly sharePct: number;
	readonly recoverableKopecks: number;
	readonly reserveKopecks: number;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly barCenterY: number;
	readonly labelX: number;
	readonly labelY: number;
	readonly labelAnchor: "start" | "end";
	readonly needsLeaderLine: boolean;
	readonly tone: "teal" | "slate" | "amber" | "neutral";
}

export interface LossFlowSankeyLink {
	readonly id: string;
	readonly sourceId: LossFlowSourceId;
	readonly targetId: LossFlowTargetId;
	readonly valueKopecks: number;
	readonly sourceX: number;
	readonly targetX: number;
	readonly sourceY0: number;
	readonly sourceY1: number;
	readonly targetY0: number;
	readonly targetY1: number;
	readonly pathD: string;
	readonly isRecovered: boolean;
}

export interface LossFlowSankeyLayout {
	readonly width: number;
	readonly height: number;
	readonly isEmpty: boolean;
	readonly recoverySharePct: number;
	readonly reserveSharePct: number;
	readonly totalMonthlyLeakKopecks: number;
	readonly leftSumKopecks: number;
	readonly rightSumKopecks: number;
	readonly recoveredMonthlyKopecks: number;
	readonly reserveMonthlyKopecks: number;
	readonly leftNodes: readonly LossFlowSankeyNode<LossFlowSourceId>[];
	readonly rightNodes: readonly LossFlowSankeyNode<LossFlowTargetId>[];
	readonly links: readonly LossFlowSankeyLink[];
}

const DEFAULT_WIDTH = 920;
const DEFAULT_HEIGHT = 248;
const DEFAULT_PADDING_LEFT = 264;
const DEFAULT_PADDING_RIGHT = 268;
const DEFAULT_PADDING_Y = 24;
const DEFAULT_NODE_WIDTH = 14;
const DEFAULT_NODE_GAP_PX = 16;
const DEFAULT_MIN_NODE_HEIGHT_PX = 10;
const DEFAULT_MIN_LABEL_GAP_PX = 48;
const DEFAULT_LABEL_BLOCK_HEIGHT_PX = 38;

function toSafeNonNegativeInt(raw: number): number {
	if (!Number.isFinite(raw) || raw <= 0) return 0;
	return Math.round(raw);
}

function fmtCoord(value: number): string {
	return Number.isFinite(value) ? value.toFixed(2) : "0.00";
}

function computeSharePct(part: number, total: number): number {
	if (total <= 0 || part <= 0) return 0;
	const pct = Math.round((part * 1000) / total) / 10;
	return Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
}

/**
 * Детерминированная 3-проходная релаксация вертикальных позиций подписей.
 * Гарантирует зазор `>= minGapPx` между соседними метками и удержание внутри `[minY, maxY]`,
 * когда `(count - 1) * minGapPx <= maxY - minY`.
 */
export function relaxVerticalPositions(
	desiredYs: readonly number[],
	minY: number,
	maxY: number,
	minGapPx: number,
): readonly number[] {
	const count = desiredYs.length;
	if (count === 0) return [];
	if (count === 1) {
		const single = desiredYs[0] ?? minY;
		return [Math.max(minY, Math.min(maxY, Number.isFinite(single) ? single : minY))];
	}

	const safeGap = Math.max(0, Number.isFinite(minGapPx) ? minGapPx : 0);
	const ys = desiredYs.map((y) => Math.max(minY, Math.min(maxY, Number.isFinite(y) ? y : minY)));

	for (let i = 1; i < count; i += 1) {
		const prev = ys[i - 1] ?? minY;
		const curr = ys[i] ?? minY;
		if (curr - prev < safeGap) {
			ys[i] = prev + safeGap;
		}
	}

	const lastIdx = count - 1;
	if ((ys[lastIdx] ?? maxY) > maxY) {
		ys[lastIdx] = maxY;
		for (let i = lastIdx - 1; i >= 0; i -= 1) {
			const next = ys[i + 1] ?? maxY;
			const curr = ys[i] ?? minY;
			if (next - curr < safeGap) {
				ys[i] = next - safeGap;
			}
		}
	}

	if ((ys[0] ?? minY) < minY) {
		ys[0] = minY;
		for (let i = 1; i < count; i += 1) {
			const prev = ys[i - 1] ?? minY;
			const curr = ys[i] ?? minY;
			if (curr - prev < safeGap) {
				ys[i] = prev + safeGap;
			}
		}
	}

	return ys.map((y) => Math.max(minY, Math.min(maxY, y)));
}

function allocateColumnHeights(
	values: readonly number[],
	total: number,
	usableHeight: number,
	minNodeHeightPx: number,
): readonly number[] {
	const count = values.length;
	if (count === 0) return [];
	if (count === 1) {
		return [Math.max(minNodeHeightPx, usableHeight * 0.72)];
	}

	const safeMin = Math.min(minNodeHeightPx, usableHeight / count);
	const rawHeights = values.map((val) => {
		const ratio = total > 0 ? val / total : 0;
		return Math.max(safeMin, ratio * usableHeight);
	});
	const sumHeights = rawHeights.reduce((acc, h) => acc + h, 0);
	if (sumHeights <= usableHeight + 0.01) {
		return rawHeights;
	}

	const overflow = sumHeights - usableHeight;
	const shrinkableTotal = rawHeights.reduce((acc, h) => acc + Math.max(0, h - safeMin), 0);
	if (shrinkableTotal > 0.001) {
		return rawHeights.map((h) => {
			const shrinkable = Math.max(0, h - safeMin);
			return Math.max(safeMin, h - (shrinkable / shrinkableTotal) * overflow);
		});
	}

	const scale = usableHeight / sumHeights;
	return rawHeights.map((h) => h * scale);
}

function allocateRibbonSlices(
	values: readonly number[],
	nodeTotal: number,
	startY: number,
	barHeight: number,
): readonly { readonly y0: number; readonly y1: number }[] {
	const count = values.length;
	if (count === 0 || barHeight <= 0) return [];
	const safeTotal = Math.max(1, nodeTotal);
	const raw = values.map((val) => (val <= 0 ? 0 : Math.max(1.5, (val / safeTotal) * barHeight)));
	const sum = raw.reduce((acc, h) => acc + h, 0);
	const normalized = sum > barHeight + 0.001 ? raw.map((h) => (h / sum) * barHeight) : raw;

	const out: Array<{ readonly y0: number; readonly y1: number }> = [];
	let cursor = startY;
	for (let i = 0; i < count; i += 1) {
		const thickness = normalized[i] ?? 0;
		const y0 = cursor;
		const y1 = i === count - 1 ? Math.min(startY + barHeight, y0 + thickness) : y0 + thickness;
		out.push({ y0, y1 });
		cursor = y1;
	}
	return out;
}

function buildBezierRibbonPath(
	x0: number,
	y0Top: number,
	y0Bot: number,
	x1: number,
	y1Top: number,
	y1Bot: number,
): string {
	const cx = (x0 + x1) / 2;
	return [
		`M ${fmtCoord(x0)} ${fmtCoord(y0Top)}`,
		`C ${fmtCoord(cx)} ${fmtCoord(y0Top)} ${fmtCoord(cx)} ${fmtCoord(y1Top)} ${fmtCoord(x1)} ${fmtCoord(y1Top)}`,
		`L ${fmtCoord(x1)} ${fmtCoord(y1Bot)}`,
		`C ${fmtCoord(cx)} ${fmtCoord(y1Bot)} ${fmtCoord(cx)} ${fmtCoord(y0Bot)} ${fmtCoord(x0)} ${fmtCoord(y0Bot)}`,
		"Z",
	].join(" ");
}

/**
 * Чистая математика Sankey-потока потерь клиники (0 внешних зависимостей).
 * Инварианты:
 * - Точное сохранение суммы потоков: `leftSumKopecks === rightSumKopecks === totalMonthlyLeakKopecks`
 * - Ноль `NaN`/`Infinity` при нулевых, отрицательных или экстремально перекошенных входах
 * - Попарная анти-коллизия `y`-координат подписей с шагом `>= minLabelGapPx`
 */
export function buildLossFlowSankeyLayout(
	input: LossFlowSankeyInput,
	options: LossFlowSankeyLayoutOptions = {},
): LossFlowSankeyLayout {
	const width = Math.max(520, Math.round(options.width ?? DEFAULT_WIDTH));
	const requestedHeight = Math.max(196, Math.round(options.height ?? DEFAULT_HEIGHT));
	const paddingLeft = Math.max(140, Math.min(Math.floor(width * 0.34), Math.round(options.paddingLeft ?? DEFAULT_PADDING_LEFT)));
	const paddingRight = Math.max(140, Math.min(Math.floor(width * 0.34), Math.round(options.paddingRight ?? DEFAULT_PADDING_RIGHT)));
	const paddingY = Math.max(16, Math.round(options.paddingY ?? DEFAULT_PADDING_Y));
	const nodeWidth = Math.max(10, Math.round(options.nodeWidth ?? DEFAULT_NODE_WIDTH));
	const nodeGapPx = Math.max(8, Math.round(options.nodeGapPx ?? DEFAULT_NODE_GAP_PX));
	const minNodeHeightPx = Math.max(6, Math.round(options.minNodeHeightPx ?? DEFAULT_MIN_NODE_HEIGHT_PX));
	const minLabelGapPx = Math.max(36, Math.round(options.minLabelGapPx ?? DEFAULT_MIN_LABEL_GAP_PX));
	const labelBlockHeightPx = Math.max(28, Math.round(options.labelBlockHeightPx ?? DEFAULT_LABEL_BLOCK_HEIGHT_PX));

	const rawRecoveryPct = input.recoverySharePct ?? LOSS_CALCULATOR_ASSUMPTIONS.conservativeRecoverySharePct;
	const recoverySharePct = Math.max(
		0,
		Math.min(100, Math.round(Number.isFinite(rawRecoveryPct) ? rawRecoveryPct : 45)),
	);
	const reserveSharePct = 100 - recoverySharePct;
	const recoveryBps = basisPointsFromPercent(recoverySharePct);

	const rawChannels = [
		{
			id: "stalled_plans" as const,
			label: "Недозакрытые планы",
			shortLabel: "Недозакрытые планы",
			valueKopecks: toSafeNonNegativeInt(input.stalledPlansLossKopecks),
			tone: "teal" as const,
		},
		{
			id: "empty_slots" as const,
			label: "Пустые окна и неявки",
			shortLabel: "Пустые окна и неявки",
			valueKopecks: toSafeNonNegativeInt(input.emptySlotsLossKopecks),
			tone: "amber" as const,
		},
		{
			id: "missed_recalls" as const,
			label: "Потерянные повторные осмотры",
			shortLabel: "Повторные осмотры",
			valueKopecks: toSafeNonNegativeInt(input.missedRecallsLossKopecks),
			tone: "slate" as const,
		},
	];

	const activeChannels = rawChannels.filter((c) => c.valueKopecks > 0);
	const leftSumKopecks = activeChannels.reduce((acc, c) => acc + c.valueKopecks, 0);

	if (activeChannels.length === 0 || leftSumKopecks <= 0) {
		return {
			width,
			height: requestedHeight,
			isEmpty: true,
			recoverySharePct,
			reserveSharePct,
			totalMonthlyLeakKopecks: 0,
			leftSumKopecks: 0,
			rightSumKopecks: 0,
			recoveredMonthlyKopecks: 0,
			reserveMonthlyKopecks: 0,
			leftNodes: [],
			rightNodes: [],
			links: [],
		};
	}

	const splitByChannel = activeChannels.map((channel) => {
		const recovered = Math.min(
			channel.valueKopecks,
			Number(percentageOfKopecks(toExactKopecks(channel.valueKopecks), recoveryBps)),
		);
		const reserve = channel.valueKopecks - recovered;
		return {
			...channel,
			recoverableKopecks: recovered,
			reserveKopecks: reserve,
		};
	});

	const recoveredMonthlyKopecks = splitByChannel.reduce((acc, c) => acc + c.recoverableKopecks, 0);
	const reserveMonthlyKopecks = splitByChannel.reduce((acc, c) => acc + c.reserveKopecks, 0);
	const rightSumKopecks = recoveredMonthlyKopecks + reserveMonthlyKopecks;

	const rawTargets = [
		{
			id: "dente_recovered" as const,
			label: "Возвращает DENTE",
			shortLabel: `Возвращает DENTE (${recoverySharePct}%)`,
			valueKopecks: recoveredMonthlyKopecks,
			tone: "teal" as const,
		},
		{
			id: "growth_reserve" as const,
			label: "Остаётся резервом роста",
			shortLabel: `Резерв роста (${reserveSharePct}%)`,
			valueKopecks: reserveMonthlyKopecks,
			tone: "neutral" as const,
		},
	].filter((t) => t.valueKopecks > 0);

	const maxColNodes = Math.max(splitByChannel.length, rawTargets.length, 1);
	const minHeightForBars =
		paddingY * 2 + maxColNodes * minNodeHeightPx + Math.max(0, maxColNodes - 1) * nodeGapPx;
	const minHeightForLabels =
		paddingY * 2 + labelBlockHeightPx + Math.max(0, maxColNodes - 1) * minLabelGapPx;
	const canvasHeight = Math.max(requestedHeight, minHeightForBars, minHeightForLabels);

	const leftX = paddingLeft;
	const rightX = width - paddingRight - nodeWidth;

	const leftUsableH = Math.max(
		minNodeHeightPx * splitByChannel.length,
		canvasHeight - paddingY * 2 - Math.max(0, splitByChannel.length - 1) * nodeGapPx,
	);
	const leftHeights = allocateColumnHeights(
		splitByChannel.map((c) => c.valueKopecks),
		leftSumKopecks,
		leftUsableH,
		minNodeHeightPx,
	);
	const leftStackH =
		leftHeights.reduce((acc, h) => acc + h, 0) + Math.max(0, splitByChannel.length - 1) * nodeGapPx;
	let leftCursor = paddingY + Math.max(0, (canvasHeight - paddingY * 2 - leftStackH) / 2);
	const leftRects = splitByChannel.map((_c, idx) => {
		const h = leftHeights[idx] ?? minNodeHeightPx;
		const rect = { y: leftCursor, height: h, centerY: leftCursor + h / 2 };
		leftCursor += h + nodeGapPx;
		return rect;
	});

	const labelMinY = paddingY + labelBlockHeightPx / 2;
	const labelMaxY = canvasHeight - paddingY - labelBlockHeightPx / 2;
	const relaxedLeftLabelYs = relaxVerticalPositions(
		leftRects.map((r) => r.centerY),
		labelMinY,
		labelMaxY,
		minLabelGapPx,
	);

	const leftNodes: LossFlowSankeyNode<LossFlowSourceId>[] = splitByChannel.map((c, idx) => {
		const rect = leftRects[idx] ?? { y: paddingY, height: minNodeHeightPx, centerY: paddingY };
		const labelY = relaxedLeftLabelYs[idx] ?? rect.centerY;
		return {
			id: c.id,
			column: 0,
			label: c.label,
			shortLabel: c.shortLabel,
			valueKopecks: c.valueKopecks,
			sharePct: computeSharePct(c.valueKopecks, leftSumKopecks),
			recoverableKopecks: c.recoverableKopecks,
			reserveKopecks: c.reserveKopecks,
			x: leftX,
			y: rect.y,
			width: nodeWidth,
			height: rect.height,
			barCenterY: rect.centerY,
			labelX: leftX - 14,
			labelY,
			labelAnchor: "end",
			needsLeaderLine: Math.abs(labelY - rect.centerY) > 4,
			tone: c.tone,
		};
	});

	const rightUsableH = Math.max(
		minNodeHeightPx * rawTargets.length,
		canvasHeight - paddingY * 2 - Math.max(0, rawTargets.length - 1) * nodeGapPx,
	);
	const rightHeights = allocateColumnHeights(
		rawTargets.map((t) => t.valueKopecks),
		rightSumKopecks,
		rightUsableH,
		minNodeHeightPx,
	);
	const rightStackH =
		rightHeights.reduce((acc, h) => acc + h, 0) + Math.max(0, rawTargets.length - 1) * nodeGapPx;
	let rightCursor = paddingY + Math.max(0, (canvasHeight - paddingY * 2 - rightStackH) / 2);
	const rightRects = rawTargets.map((_t, idx) => {
		const h = rightHeights[idx] ?? minNodeHeightPx;
		const rect = { y: rightCursor, height: h, centerY: rightCursor + h / 2 };
		rightCursor += h + nodeGapPx;
		return rect;
	});
	const relaxedRightLabelYs = relaxVerticalPositions(
		rightRects.map((r) => r.centerY),
		labelMinY,
		labelMaxY,
		minLabelGapPx,
	);

	const rightNodes: LossFlowSankeyNode<LossFlowTargetId>[] = rawTargets.map((t, idx) => {
		const rect = rightRects[idx] ?? { y: paddingY, height: minNodeHeightPx, centerY: paddingY };
		const labelY = relaxedRightLabelYs[idx] ?? rect.centerY;
		return {
			id: t.id,
			column: 1,
			label: t.label,
			shortLabel: t.shortLabel,
			valueKopecks: t.valueKopecks,
			sharePct: computeSharePct(t.valueKopecks, rightSumKopecks),
			recoverableKopecks: t.id === "dente_recovered" ? t.valueKopecks : 0,
			reserveKopecks: t.id === "growth_reserve" ? t.valueKopecks : 0,
			x: rightX,
			y: rect.y,
			width: nodeWidth,
			height: rect.height,
			barCenterY: rect.centerY,
			labelX: rightX + nodeWidth + 14,
			labelY,
			labelAnchor: "start",
			needsLeaderLine: Math.abs(labelY - rect.centerY) > 4,
			tone: t.tone,
		};
	});

	const recoveredTargetNode = rightNodes.find((n) => n.id === "dente_recovered");
	const reserveTargetNode = rightNodes.find((n) => n.id === "growth_reserve");

	const recoveredInSlices = recoveredTargetNode
		? allocateRibbonSlices(
				leftNodes.map((n) => n.recoverableKopecks),
				recoveredTargetNode.valueKopecks,
				recoveredTargetNode.y,
				recoveredTargetNode.height,
			)
		: [];
	const reserveInSlices = reserveTargetNode
		? allocateRibbonSlices(
				leftNodes.map((n) => n.reserveKopecks),
				reserveTargetNode.valueKopecks,
				reserveTargetNode.y,
				reserveTargetNode.height,
			)
		: [];

	const links: LossFlowSankeyLink[] = [];
	const sourceX = leftX + nodeWidth;
	const targetX = rightX;

	leftNodes.forEach((sNode, idx) => {
		const outValues: number[] = [];
		const outTargets: Array<"dente_recovered" | "growth_reserve"> = [];
		if (recoveredTargetNode && sNode.recoverableKopecks > 0) {
			outValues.push(sNode.recoverableKopecks);
			outTargets.push("dente_recovered");
		}
		if (reserveTargetNode && sNode.reserveKopecks > 0) {
			outValues.push(sNode.reserveKopecks);
			outTargets.push("growth_reserve");
		}
		const outSlices = allocateRibbonSlices(outValues, sNode.valueKopecks, sNode.y, sNode.height);

		outTargets.forEach((targetId, outIdx) => {
			const sSlice = outSlices[outIdx];
			const tSlice = targetId === "dente_recovered" ? recoveredInSlices[idx] : reserveInSlices[idx];
			const valueKopecks = outValues[outIdx] ?? 0;
			if (!sSlice || !tSlice || valueKopecks <= 0) return;

			links.push({
				id: `${sNode.id}_to_${targetId}`,
				sourceId: sNode.id,
				targetId,
				valueKopecks,
				sourceX,
				targetX,
				sourceY0: sSlice.y0,
				sourceY1: sSlice.y1,
				targetY0: tSlice.y0,
				targetY1: tSlice.y1,
				pathD: buildBezierRibbonPath(sourceX, sSlice.y0, sSlice.y1, targetX, tSlice.y0, tSlice.y1),
				isRecovered: targetId === "dente_recovered",
			});
		});
	});

	return {
		width,
		height: canvasHeight,
		isEmpty: false,
		recoverySharePct,
		reserveSharePct,
		totalMonthlyLeakKopecks: leftSumKopecks,
		leftSumKopecks,
		rightSumKopecks,
		recoveredMonthlyKopecks,
		reserveMonthlyKopecks,
		leftNodes,
		rightNodes,
		links,
	};
}
