import { calculateKopecksSharePercent } from "@dental/shared";
import { resolveSeriesColor } from "./chartFormatting";

export type SankeyValueUnit = "kopecks" | "count";

export interface SankeyNodeInput {
	readonly id: string;
	readonly label: string;
	/** Column index (0 = left/sources, 1 = targets, 2+ = downstream). Auto-inferred when omitted. */
	readonly column?: number | undefined;
	readonly colorVar?: string | undefined;
	readonly sublabel?: string | undefined;
}

export interface SankeyLinkInput {
	readonly id?: string | undefined;
	readonly source: string;
	readonly target: string;
	/** Exact integer kopecks (BIGINT/number) or integer count. Non-finite / <= 0 links are ignored. */
	readonly value: number | bigint;
	readonly colorVar?: string | undefined;
	readonly note?: string | undefined;
}

export interface SankeyLayoutOptions {
	readonly width?: number | undefined;
	readonly height?: number | undefined;
	readonly paddingX?: number | undefined;
	readonly paddingY?: number | undefined;
	readonly nodeWidth?: number | undefined;
	readonly nodeGapPx?: number | undefined;
	readonly minNodeHeightPx?: number | undefined;
	readonly minLabelGapPx?: number | undefined;
	readonly labelHeightPx?: number | undefined;
	readonly maxLabelCharsPerLine?: number | undefined;
}

export interface SankeyLayoutNode {
	readonly id: string;
	readonly label: string;
	readonly labelLines: readonly string[];
	readonly sublabel?: string | undefined;
	readonly column: number;
	readonly colorVar: string;
	readonly inflowValue: bigint;
	readonly outflowValue: bigint;
	readonly value: bigint;
	readonly sharePct: number;
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly labelX: number;
	readonly labelY: number;
	readonly labelAnchor: "start" | "middle" | "end";
	readonly needsLeaderLine: boolean;
}

export interface SankeyLayoutLink {
	readonly id: string;
	readonly sourceId: string;
	readonly targetId: string;
	readonly sourceLabel: string;
	readonly targetLabel: string;
	readonly sourceColorVar: string;
	readonly targetColorVar: string;
	readonly colorVar?: string | undefined;
	readonly note?: string | undefined;
	readonly value: bigint;
	readonly shareOfTotalPct: number;
	readonly shareOfSourcePct: number;
	readonly sourceX: number;
	readonly targetX: number;
	readonly sourceY0: number;
	readonly sourceY1: number;
	readonly targetY0: number;
	readonly targetY1: number;
	readonly pathD: string;
}

export interface SankeyLayoutResult {
	readonly width: number;
	readonly height: number;
	readonly columnCount: number;
	readonly totalValue: bigint;
	readonly nodes: readonly SankeyLayoutNode[];
	readonly links: readonly SankeyLayoutLink[];
	readonly isEmpty: boolean;
}

const DEFAULT_WIDTH = 720;
const DEFAULT_HEIGHT = 280;
const DEFAULT_PADDING_X = 176;
const DEFAULT_PADDING_Y = 20;
const DEFAULT_NODE_WIDTH = 14;
const DEFAULT_NODE_GAP_PX = 12;
const DEFAULT_MIN_NODE_HEIGHT_PX = 6;
const DEFAULT_MIN_LABEL_GAP_PX = 32;
const DEFAULT_LABEL_HEIGHT_PX = 28;
const DEFAULT_MAX_LABEL_CHARS = 18;
const RATIO_SCALE = 1_000_000n;

function fmtCoord(value: number): string {
	return Number.isFinite(value) ? value.toFixed(2) : "0.00";
}

export function toPositiveBigIntValue(raw: number | bigint): bigint {
	if (typeof raw === "bigint") {
		return raw > 0n ? raw : 0n;
	}
	if (!Number.isFinite(raw) || raw <= 0) {
		return 0n;
	}
	return BigInt(Math.round(raw));
}

function ratioOfBigInt(part: bigint, total: bigint): number {
	if (total <= 0n || part <= 0n) return 0;
	if (part >= total) return 1;
	const scaled = (part * RATIO_SCALE) / total;
	return Number(scaled) / Number(RATIO_SCALE);
}

/**
 * Word-boundary SVG label wrapper (zero mid-word slicing, zero ellipsis concatenation).
 * Breaks long Russian phrases cleanly into at most `maxLines` lines.
 */
export function wrapSvgLabelLines(
	rawText: string,
	maxCharsPerLine = DEFAULT_MAX_LABEL_CHARS,
	maxLines = 2,
): readonly string[] {
	const cleaned = rawText.replace(/\s+/g, " ").trim();
	if (!cleaned) return [""];
	const limit = Math.max(8, Math.round(maxCharsPerLine));
	if (cleaned.length <= limit || maxLines <= 1) {
		return [cleaned];
	}

	const words = cleaned.split(" ");
	const lines: string[] = [];
	let current = "";

	for (let i = 0; i < words.length; i += 1) {
		const word = words[i] ?? "";
		if (!word) continue;
		if (!current) {
			if (word.length <= limit || lines.length === maxLines - 1) {
				current = word;
			} else {
				// Hyphenate single overly long word cleanly across lines without truncation
				lines.push(`${word.slice(0, limit - 1)}-`);
				current = word.slice(limit - 1);
			}
			continue;
		}
		if (current.length + 1 + word.length <= limit) {
			current = `${current} ${word}`;
		} else if (lines.length < maxLines - 1) {
			lines.push(current);
			current = word;
		} else {
			current = `${current} ${word}`;
		}
	}

	if (current) {
		lines.push(current);
	}
	return lines.slice(0, maxLines);
}

/**
 * Deterministic 2-pass anti-collision relaxation for vertical label anchors.
 * Guarantees adjacent label centers remain separated by >= `minGapPx`
 * and strictly bounded inside `[minY, maxY]` whenever `(count - 1) * minGapPx <= maxY - minY`.
 */
export function relaxVerticalLabelPositions(
	desiredYs: readonly number[],
	minY: number,
	maxY: number,
	minGapPx: number | readonly number[],
): readonly number[] {
	const n = desiredYs.length;
	if (n === 0) return [];
	if (n === 1) {
		const single = desiredYs[0] ?? minY;
		return [Math.max(minY, Math.min(maxY, single))];
	}

	const getGapAfter = (prevIdx: number): number => {
		if (typeof minGapPx === "number") {
			return Math.max(0, minGapPx);
		}
		return Math.max(0, minGapPx[prevIdx] ?? 0);
	};

	const ys = desiredYs.map((y) => Math.max(minY, Math.min(maxY, Number.isFinite(y) ? y : minY)));

	// Pass 1: forward separation push
	for (let i = 1; i < n; i += 1) {
		const prev = ys[i - 1] ?? minY;
		const curr = ys[i] ?? minY;
		const requiredGap = getGapAfter(i - 1);
		if (curr - prev < requiredGap) {
			ys[i] = prev + requiredGap;
		}
	}

	// Pass 2: backward clamp from bottom bound
	const lastIdx = n - 1;
	if ((ys[lastIdx] ?? maxY) > maxY) {
		ys[lastIdx] = maxY;
		for (let i = lastIdx - 1; i >= 0; i -= 1) {
			const next = ys[i + 1] ?? maxY;
			const curr = ys[i] ?? minY;
			const requiredGap = getGapAfter(i);
			if (next - curr < requiredGap) {
				ys[i] = next - requiredGap;
			}
		}
	}

	// Pass 3: top bound clamp + final forward propagation
	if ((ys[0] ?? minY) < minY) {
		ys[0] = minY;
		for (let i = 1; i < n; i += 1) {
			const prev = ys[i - 1] ?? minY;
			const curr = ys[i] ?? minY;
			const requiredGap = getGapAfter(i - 1);
			if (curr - prev < requiredGap) {
				ys[i] = prev + requiredGap;
			}
		}
	}

	return ys.map((y) => Math.max(minY, Math.min(maxY, y)));
}

function allocateNodeHeights(
	values: readonly bigint[],
	colTotal: bigint,
	usableHeight: number,
	minNodeHeightPx: number,
): readonly number[] {
	const count = values.length;
	if (count === 0) return [];
	if (count === 1) {
		const singleHeight = Math.min(
			usableHeight,
			Math.max(minNodeHeightPx * 4, usableHeight * 0.62),
		);
		return [Math.max(minNodeHeightPx, singleHeight)];
	}

	const safeMin = Math.min(minNodeHeightPx, usableHeight / count);
	const heights = values.map((val) => {
		const raw = ratioOfBigInt(val, colTotal) * usableHeight;
		return Math.max(safeMin, raw);
	});

	const totalH = heights.reduce((acc, h) => acc + h, 0);
	if (totalH > usableHeight + 0.01) {
		const overflow = totalH - usableHeight;
		const shrinkableSum = heights.reduce((acc, h) => acc + Math.max(0, h - safeMin), 0);
		if (shrinkableSum > 0.001) {
			return heights.map((h) => {
				const shrinkable = Math.max(0, h - safeMin);
				return Math.max(safeMin, h - (shrinkable / shrinkableSum) * overflow);
			});
		}
		const scale = usableHeight / totalH;
		return heights.map((h) => h * scale);
	}
	return heights;
}

function allocateRibbonSlices(
	values: readonly bigint[],
	nodeTotal: bigint,
	barStartY: number,
	barHeight: number,
): readonly { readonly y0: number; readonly y1: number }[] {
	const count = values.length;
	if (count === 0 || barHeight <= 0) return [];

	const minRibbon = Math.min(1.5, barHeight / count);
	const raw = values.map((v) => Math.max(minRibbon, ratioOfBigInt(v, nodeTotal) * barHeight));
	const sum = raw.reduce((acc, h) => acc + h, 0);
	const normalized =
		sum > barHeight + 0.001
			? raw.map((h) => (h / sum) * barHeight)
			: raw;

	const slices: Array<{ readonly y0: number; readonly y1: number }> = [];
	let cursor = barStartY;
	for (let i = 0; i < count; i += 1) {
		const thickness = normalized[i] ?? 0;
		const y0 = cursor;
		const y1 = i === count - 1 ? Math.min(barStartY + barHeight, y0 + thickness) : y0 + thickness;
		slices.push({ y0, y1 });
		cursor = y1;
	}
	return slices;
}

function buildCubicBezierRibbonPath(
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
 * Pure deterministic Sankey layout solver (zero external deps, exact BigInt flow conservation).
 * Guarantees:
 *  - Zero NaN / Infinity coordinates for empty, zero, negative, single-node, or skewed inputs
 *  - Exact BigInt conservation of flow (`sum(source outflows) === sum(target inflows)` for 2-column flows)
 *  - Zero vertical label collisions even under extreme skew (`1000 / 1 / 1 / 1`)
 */
export function buildSankeyLayout(
	nodesInput: readonly SankeyNodeInput[],
	linksInput: readonly SankeyLinkInput[],
	options: SankeyLayoutOptions = {},
): SankeyLayoutResult {
	const width = Math.max(320, Math.round(options.width ?? DEFAULT_WIDTH));
	const requestedHeight = Math.max(140, Math.round(options.height ?? DEFAULT_HEIGHT));
	const paddingX = Math.max(24, Math.min(Math.floor(width * 0.34), Math.round(options.paddingX ?? DEFAULT_PADDING_X)));
	const paddingY = Math.max(10, Math.round(options.paddingY ?? DEFAULT_PADDING_Y));
	const nodeWidth = Math.max(8, Math.round(options.nodeWidth ?? DEFAULT_NODE_WIDTH));
	const nodeGapPx = Math.max(4, Math.round(options.nodeGapPx ?? DEFAULT_NODE_GAP_PX));
	const minNodeHeightPx = Math.max(3, Math.round(options.minNodeHeightPx ?? DEFAULT_MIN_NODE_HEIGHT_PX));
	const minLabelGapPx = Math.max(18, Math.round(options.minLabelGapPx ?? DEFAULT_MIN_LABEL_GAP_PX));
	const labelHeightPx = Math.max(16, Math.round(options.labelHeightPx ?? DEFAULT_LABEL_HEIGHT_PX));
	const maxLabelCharsPerLine = options.maxLabelCharsPerLine ?? DEFAULT_MAX_LABEL_CHARS;

	const emptyResult: SankeyLayoutResult = {
		width,
		height: requestedHeight,
		columnCount: 0,
		totalValue: 0n,
		nodes: [],
		links: [],
		isEmpty: true,
	};

	if (nodesInput.length === 0 || linksInput.length === 0) {
		return emptyResult;
	}

	const nodeInputMap = new Map<string, SankeyNodeInput>();
	const nodeOrderIndex = new Map<string, number>();
	for (let i = 0; i < nodesInput.length; i += 1) {
		const item = nodesInput[i];
		if (!item || !item.id || nodeInputMap.has(item.id)) continue;
		nodeInputMap.set(item.id, item);
		nodeOrderIndex.set(item.id, i);
	}

	// Filter links to positive valid non-self pairs whose nodes exist
	interface NormalizedLink {
		readonly id: string;
		readonly source: string;
		readonly target: string;
		readonly value: bigint;
		readonly colorVar?: string | undefined;
		readonly note?: string | undefined;
	}

	const candidateLinks: NormalizedLink[] = [];
	for (let i = 0; i < linksInput.length; i += 1) {
		const raw = linksInput[i];
		if (!raw) continue;
		const val = toPositiveBigIntValue(raw.value);
		if (val <= 0n) continue;
		if (raw.source === raw.target) continue;
		if (!nodeInputMap.has(raw.source) || !nodeInputMap.has(raw.target)) continue;
		candidateLinks.push({
			id: raw.id || `${raw.source}__${raw.target}__${i}`,
			source: raw.source,
			target: raw.target,
			value: val,
			colorVar: raw.colorVar,
			note: raw.note,
		});
	}

	if (candidateLinks.length === 0) {
		return emptyResult;
	}

	// Infer column indices for nodes without explicit `column`
	const inferredCol = new Map<string, number>();
	for (const [id, node] of nodeInputMap.entries()) {
		if (typeof node.column === "number" && Number.isInteger(node.column) && node.column >= 0) {
			inferredCol.set(id, node.column);
		}
	}

	const hasIncoming = new Set<string>();
	for (const link of candidateLinks) {
		hasIncoming.add(link.target);
	}
	for (const id of nodeInputMap.keys()) {
		if (!inferredCol.has(id)) {
			inferredCol.set(id, hasIncoming.has(id) ? 1 : 0);
		}
	}

	// Enforce strict left-to-right flow (target column > source column) to keep graph acyclic
	const validLinks = candidateLinks.filter(
		(link) => (inferredCol.get(link.target) ?? 1) > (inferredCol.get(link.source) ?? 0),
	);

	if (validLinks.length === 0) {
		return emptyResult;
	}

	const inflowMap = new Map<string, bigint>();
	const outflowMap = new Map<string, bigint>();
	for (const link of validLinks) {
		outflowMap.set(link.source, (outflowMap.get(link.source) ?? 0n) + link.value);
		inflowMap.set(link.target, (inflowMap.get(link.target) ?? 0n) + link.value);
	}

	const activeIds = new Set<string>([...inflowMap.keys(), ...outflowMap.keys()]);
	const uniqueCols = Array.from(
		new Set(Array.from(activeIds).map((id) => inferredCol.get(id) ?? 0)),
	).sort((a, b) => a - b);

	if (uniqueCols.length < 2) {
		return emptyResult;
	}

	const colIndexRemap = new Map<number, number>();
	uniqueCols.forEach((rawCol, normalizedIdx) => colIndexRemap.set(rawCol, normalizedIdx));
	const columnCount = uniqueCols.length;

	// Group active nodes into columns, preserving original order within each column
	const columns: SankeyNodeInput[][] = Array.from({ length: columnCount }, () => []);
	for (const id of activeIds) {
		const rawNode = nodeInputMap.get(id);
		const normalizedCol = colIndexRemap.get(inferredCol.get(id) ?? 0) ?? 0;
		if (rawNode) {
			columns[normalizedCol]?.push(rawNode);
		}
	}
	for (const col of columns) {
		col.sort((a, b) => (nodeOrderIndex.get(a.id) ?? 0) - (nodeOrderIndex.get(b.id) ?? 0));
	}

	// Pre-compute wrapped label lines & per-node vertical extents (title lines + value/share line + breathing room)
	// so multi-line labels like «Авансы и / нераспределено» never touch adjacent nodes' SVG text bounding boxes.
	const colLabelLines: Array<Array<readonly string[]>> = columns.map((col) =>
		col.map((raw) => wrapSvgLabelLines(raw.label, maxLabelCharsPerLine, 2)),
	);
	const estimateLabelBlockHeight = (linesCount: number): number =>
		linesCount >= 3
			? Math.max(labelHeightPx, 58)
			: linesCount === 2
				? Math.max(labelHeightPx, 46)
				: Math.max(labelHeightPx, 30);
	const LABEL_BREATHING_GAP_PX = 8;

	const colPairwiseGaps: number[][] = colLabelLines.map((colLines) => {
		const gaps: number[] = [];
		for (let i = 0; i < colLines.length - 1; i += 1) {
			const hA = estimateLabelBlockHeight(colLines[i]?.length ?? 1);
			const hB = estimateLabelBlockHeight(colLines[i + 1]?.length ?? 1);
			gaps.push(Math.max(minLabelGapPx, (hA + hB) / 2 + LABEL_BREATHING_GAP_PX));
		}
		return gaps;
	});

	const maxColCount = Math.max(...columns.map((c) => c.length), 1);
	const effectivePaddingY = columnCount >= 3 ? Math.max(paddingY, 34) : paddingY;
	const minHeightForBars =
		effectivePaddingY * 2 +
		maxColCount * minNodeHeightPx +
		Math.max(0, maxColCount - 1) * nodeGapPx;
	const minHeightForLabels = colLabelLines.reduce((maxRequired, colLines, colIdx) => {
		if (colLines.length === 0) return maxRequired;
		const firstHalf = estimateLabelBlockHeight(colLines[0]?.length ?? 1) / 2;
		const lastHalf = estimateLabelBlockHeight(colLines[colLines.length - 1]?.length ?? 1) / 2;
		const gapsSum = (colPairwiseGaps[colIdx] ?? []).reduce((acc, g) => acc + g, 0);
		return Math.max(maxRequired, Math.ceil(effectivePaddingY * 2 + firstHalf + gapsSum + lastHalf));
	}, 0);
	const canvasHeight = Math.max(requestedHeight, minHeightForBars, minHeightForLabels);

	const innerLeftX = paddingX;
	const innerRightX = width - paddingX - nodeWidth;
	const colSpanX = Math.max(nodeWidth * 2, innerRightX - innerLeftX);

	const layoutNodes: SankeyLayoutNode[] = [];
	const layoutNodeMap = new Map<string, SankeyLayoutNode>();

	for (let colIdx = 0; colIdx < columnCount; colIdx += 1) {
		const colNodes = columns[colIdx] ?? [];
		const colLines = colLabelLines[colIdx] ?? [];
		const pairwiseGaps = colPairwiseGaps[colIdx] ?? [];
		const colX =
			columnCount === 1
				? innerLeftX
				: innerLeftX + (colIdx / (columnCount - 1)) * colSpanX;

		const nodeValues = colNodes.map((n) => {
			const inflow = inflowMap.get(n.id) ?? 0n;
			const outflow = outflowMap.get(n.id) ?? 0n;
			return inflow > outflow ? inflow : outflow;
		});
		const colTotal = nodeValues.reduce((acc, v) => acc + v, 0n);

		const usableH = Math.max(
			minNodeHeightPx * colNodes.length,
			canvasHeight - effectivePaddingY * 2 - Math.max(0, colNodes.length - 1) * nodeGapPx,
		);
		const barHeights = allocateNodeHeights(nodeValues, colTotal, usableH, minNodeHeightPx);
		const stackTotalH =
			barHeights.reduce((acc, h) => acc + h, 0) +
			Math.max(0, colNodes.length - 1) * nodeGapPx;

		// Vertically center columns that don't fill the full canvas height
		let cursorY = effectivePaddingY + Math.max(0, (canvasHeight - effectivePaddingY * 2 - stackTotalH) / 2);
		const barRects: Array<{ readonly y: number; readonly height: number; readonly centerY: number }> = [];
		for (let i = 0; i < colNodes.length; i += 1) {
			const h = barHeights[i] ?? minNodeHeightPx;
			barRects.push({ y: cursorY, height: h, centerY: cursorY + h / 2 });
			cursorY += h + nodeGapPx;
		}

		const firstHalfH = estimateLabelBlockHeight(colLines[0]?.length ?? 1) / 2;
		const lastHalfH = estimateLabelBlockHeight(colLines[colLines.length - 1]?.length ?? 1) / 2;
		const labelMinY = effectivePaddingY + firstHalfH;
		const labelMaxY = canvasHeight - effectivePaddingY - lastHalfH;
		const relaxedLabelYs = relaxVerticalLabelPositions(
			barRects.map((r) => r.centerY),
			labelMinY,
			labelMaxY,
			pairwiseGaps.length > 0 ? pairwiseGaps : minLabelGapPx,
		);

		const isLeftmost = colIdx === 0;
		const isRightmost = colIdx === columnCount - 1;
		const labelAnchor: "start" | "middle" | "end" = isLeftmost
			? "end"
			: isRightmost
				? "start"
				: "middle";
		const labelX = isLeftmost
			? colX - 10
			: isRightmost
				? colX + nodeWidth + 10
				: colX + nodeWidth / 2;

		for (let i = 0; i < colNodes.length; i += 1) {
			const raw = colNodes[i];
			const rect = barRects[i];
			if (!raw || !rect) continue;
			const inflow = inflowMap.get(raw.id) ?? 0n;
			const outflow = outflowMap.get(raw.id) ?? 0n;
			const val = nodeValues[i] ?? 0n;
			const labelY = relaxedLabelYs[i] ?? rect.centerY;
			const colorVar = resolveSeriesColor(i, raw.colorVar);
			const nodeObj: SankeyLayoutNode = {
				id: raw.id,
				label: raw.label,
				labelLines: colLines[i] ?? wrapSvgLabelLines(raw.label, maxLabelCharsPerLine, 2),
				sublabel: raw.sublabel,
				column: colIdx,
				colorVar,
				inflowValue: inflow,
				outflowValue: outflow,
				value: val,
				sharePct: colTotal > 0n ? calculateKopecksSharePercent(val, colTotal, 1) : 0,
				x: colX,
				y: rect.y,
				width: nodeWidth,
				height: rect.height,
				labelX,
				labelY,
				labelAnchor,
				needsLeaderLine: Math.abs(labelY - rect.centerY) > 4,
			};
			layoutNodes.push(nodeObj);
			layoutNodeMap.set(nodeObj.id, nodeObj);
		}
	}

	// Total flow = sum of outflows from column 0 (matches sum of inflows in 2-column flows)
	const totalValue = (columns[0] ?? []).reduce(
		(acc, n) => acc + (outflowMap.get(n.id) ?? 0n),
		0n,
	);

	// Group outgoing links per source (sorted by target Y) & incoming links per target (sorted by source Y)
	const outLinksByNode = new Map<string, NormalizedLink[]>();
	const inLinksByNode = new Map<string, NormalizedLink[]>();
	for (const link of validLinks) {
		const outList = outLinksByNode.get(link.source) ?? [];
		outList.push(link);
		outLinksByNode.set(link.source, outList);

		const inList = inLinksByNode.get(link.target) ?? [];
		inList.push(link);
		inLinksByNode.set(link.target, inList);
	}

	const sourceSliceByLinkId = new Map<string, { readonly y0: number; readonly y1: number }>();
	for (const [sourceId, links] of outLinksByNode.entries()) {
		const sNode = layoutNodeMap.get(sourceId);
		if (!sNode) continue;
		links.sort((a, b) => (layoutNodeMap.get(a.target)?.y ?? 0) - (layoutNodeMap.get(b.target)?.y ?? 0));
		const slices = allocateRibbonSlices(
			links.map((l) => l.value),
			sNode.outflowValue,
			sNode.y,
			sNode.height,
		);
		links.forEach((l, idx) => {
			const slice = slices[idx];
			if (slice) sourceSliceByLinkId.set(l.id, slice);
		});
	}

	const targetSliceByLinkId = new Map<string, { readonly y0: number; readonly y1: number }>();
	for (const [targetId, links] of inLinksByNode.entries()) {
		const tNode = layoutNodeMap.get(targetId);
		if (!tNode) continue;
		links.sort((a, b) => (layoutNodeMap.get(a.source)?.y ?? 0) - (layoutNodeMap.get(b.source)?.y ?? 0));
		const slices = allocateRibbonSlices(
			links.map((l) => l.value),
			tNode.inflowValue,
			tNode.y,
			tNode.height,
		);
		links.forEach((l, idx) => {
			const slice = slices[idx];
			if (slice) targetSliceByLinkId.set(l.id, slice);
		});
	}

	const layoutLinks: SankeyLayoutLink[] = [];
	for (const link of validLinks) {
		const sNode = layoutNodeMap.get(link.source);
		const tNode = layoutNodeMap.get(link.target);
		const sSlice = sourceSliceByLinkId.get(link.id);
		const tSlice = targetSliceByLinkId.get(link.id);
		if (!sNode || !tNode || !sSlice || !tSlice) continue;

		const sourceX = sNode.x + sNode.width;
		const targetX = tNode.x;
		const pathD = buildCubicBezierRibbonPath(
			sourceX,
			sSlice.y0,
			sSlice.y1,
			targetX,
			tSlice.y0,
			tSlice.y1,
		);

		layoutLinks.push({
			id: link.id,
			sourceId: sNode.id,
			targetId: tNode.id,
			sourceLabel: sNode.label,
			targetLabel: tNode.label,
			sourceColorVar: sNode.colorVar,
			targetColorVar: tNode.colorVar,
			colorVar: link.colorVar,
			note: link.note,
			value: link.value,
			shareOfTotalPct:
				totalValue > 0n ? calculateKopecksSharePercent(link.value, totalValue, 1) : 0,
			shareOfSourcePct:
				sNode.outflowValue > 0n
					? calculateKopecksSharePercent(link.value, sNode.outflowValue, 1)
					: 0,
			sourceX,
			targetX,
			sourceY0: sSlice.y0,
			sourceY1: sSlice.y1,
			targetY0: tSlice.y0,
			targetY1: tSlice.y1,
			pathD,
		});
	}

	return {
		width,
		height: canvasHeight,
		columnCount,
		totalValue,
		nodes: layoutNodes,
		links: layoutLinks,
		isEmpty: layoutLinks.length === 0 || totalValue <= 0n,
	};
}
