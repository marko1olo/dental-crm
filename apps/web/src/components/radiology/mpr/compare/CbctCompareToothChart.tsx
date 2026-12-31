/**
 * CbctCompareToothChart.tsx — Компактная интерактивная зубная формула FDI (11–48)
 * со смещением коронки, верхушки корня и угла наклона для студии сравнения КТ «До / После».
 *
 * Инварианты 8ar/8as:
 * - Уникальный `archUid = useId().replace(/:/g, "")` во всех SVG `#id` / `url(#...)`.
 * - `dir="ltr"` защищает квадранты 11–48 от зеркалирования в RTL.
 * - Дифференцированные ширины коронок (Wheeler: моляры > премоляры > клыки > резцы).
 * - Ноль фейковых цифр: при пустой карте зубы нейтральны с честной подсказкой.
 */

import React, { useId } from "react";
import { AlertTriangle } from "lucide-react";
import { DenteBadge } from "../../../ui";
import {
	FDI_LOWER_LEFT,
	FDI_LOWER_RIGHT,
	FDI_UPPER_LEFT,
	FDI_UPPER_RIGHT,
	type CompareToothDisplacement,
	type CompareToothDisplacementLevel,
} from "./cbctCompareWheelerBridge";

export interface CbctCompareToothChartProps {
	readonly displacements: ReadonlyMap<number, CompareToothDisplacement>;
	readonly selectedToothFdi: number | null;
	readonly onSelectTooth: (fdi: number) => void;
}

const UPPER_TEETH: readonly number[] = [...FDI_UPPER_RIGHT, ...FDI_UPPER_LEFT];
const LOWER_TEETH: readonly number[] = [...FDI_LOWER_RIGHT, ...FDI_LOWER_LEFT];

function getToothBoxWidth(fdi: number): number {
	const unit = fdi % 10;
	if (unit >= 6) return 38; // molars
	if (unit >= 4) return 31; // premolars
	if (unit === 3) return 29; // canines
	return 26; // incisors
}

function getLevelFillColor(level: CompareToothDisplacementLevel, archUid: string): string {
	switch (level) {
		case "major":
			return `url(#${archUid}-grad-major)`;
		case "moderate":
			return `url(#${archUid}-grad-mod)`;
		case "mild":
			return `url(#${archUid}-grad-mild)`;
		case "low_confidence":
			return `url(#${archUid}-grad-low)`;
		default:
			return `url(#${archUid}-grad-none)`;
	}
}

function getLevelStroke(level: CompareToothDisplacementLevel, isSelected: boolean): string {
	if (isSelected) return "#0d9488";
	switch (level) {
		case "major":
			return "#f43f5e";
		case "moderate":
			return "#f59e0b";
		case "mild":
			return "#14b8a6";
		case "low_confidence":
			return "#d97706";
		default:
			return "#475569";
	}
}

function fmtRu(val: number, digits = 1): string {
	const safe = Number.isFinite(val) ? val : 0;
	return safe.toFixed(digits).replace(".", ",");
}

interface PositionedTooth {
	readonly fdi: number;
	readonly x: number;
	readonly width: number;
}

function layoutArchRow(teeth: readonly number[]): { items: PositionedTooth[]; totalWidth: number } {
	let cursor = 8;
	const items: PositionedTooth[] = [];
	for (let i = 0; i < teeth.length; i++) {
		const fdi = teeth[i];
		if (fdi === undefined) continue;
		const w = getToothBoxWidth(fdi);
		items.push({ fdi, x: cursor, width: w });
		cursor += w + (i === 7 ? 12 : 3);
	}
	return { items, totalWidth: cursor + 5 };
}

const UPPER_LAYOUT = layoutArchRow(UPPER_TEETH);
const LOWER_LAYOUT = layoutArchRow(LOWER_TEETH);
const VIEWBOX_WIDTH = Math.max(UPPER_LAYOUT.totalWidth, LOWER_LAYOUT.totalWidth);
const VIEWBOX_HEIGHT = 186;

export const CbctCompareToothChart: React.FC<CbctCompareToothChartProps> = ({
	displacements,
	selectedToothFdi,
	onSelectTooth,
}) => {
	const archUid = useId().replace(/:/g, "");
	const hasAnyDisplacements = displacements.size > 0;
	const selectedItem = selectedToothFdi !== null ? displacements.get(selectedToothFdi) : undefined;

	const renderToothGlyph = (item: PositionedTooth, isUpper: boolean) => {
		const info = displacements.get(item.fdi);
		const level: CompareToothDisplacementLevel = info?.level ?? "none";
		const isSelected = selectedToothFdi === item.fdi;
		const cx = item.x + item.width * 0.5;
		const crownY = isUpper ? 36 : 112;
		const crownH = 30;
		const rootTipY = isUpper ? 8 : 170;
		const rootBaseY = isUpper ? 36 : 142;
		const tiltShift = info ? Math.max(-8, Math.min(8, (info.tiltDeg / 15) * 6)) : 0;
		const labelY = isUpper ? 82 : 104;
		const shiftY = isUpper ? 64 : 154;
		const titleText = info
			? info.tooltipText
			: `Зуб ${item.fdi}: смещение не рассчитано`;

		const handleKeyDown = (e: React.KeyboardEvent<SVGGElement>) => {
			if (e.key === "Enter" || e.key === " ") {
				e.preventDefault();
				onSelectTooth(item.fdi);
			}
		};

		return (
			<g
				key={item.fdi}
				role="button"
				tabIndex={0}
				aria-label={titleText}
				aria-pressed={isSelected}
				data-testid={`cbct-compare-tooth-${item.fdi}`}
				data-displacement-level={level}
				onClick={() => onSelectTooth(item.fdi)}
				onKeyDown={handleKeyDown}
				className="cursor-pointer focus:outline-none"
			>
				<title>{titleText}</title>
				{/* Корень зуба */}
				<path
					d={`M ${cx - item.width * 0.24} ${rootBaseY} Q ${cx + tiltShift * 0.5} ${(rootBaseY + rootTipY) * 0.5} ${cx + tiltShift} ${rootTipY} Q ${cx + item.width * 0.24} ${(rootBaseY + rootTipY) * 0.5} ${cx + item.width * 0.24} ${rootBaseY} Z`}
					fill={info ? getLevelFillColor(level, archUid) : `url(#${archUid}-grad-none)`}
					fillOpacity={info ? 0.55 : 0.35}
					stroke={getLevelStroke(level, isSelected)}
					strokeWidth={isSelected ? 1.8 : 0.9}
					strokeDasharray={info?.isLowConfidence ? "2.5 2" : undefined}
				/>
				{/* Коронка зуба */}
				<rect
					x={item.x + 2}
					y={crownY}
					width={item.width - 4}
					height={crownH}
					rx={item.fdi % 10 <= 3 ? 9 : 7}
					fill={getLevelFillColor(level, archUid)}
					stroke={getLevelStroke(level, isSelected)}
					strokeWidth={isSelected ? 2 : 1.1}
					strokeDasharray={info?.isLowConfidence ? "3 2" : undefined}
				/>
				{/* Номер FDI */}
				<text
					x={cx}
					y={labelY}
					textAnchor="middle"
					fontSize={9}
					fontWeight={isSelected ? 700 : 600}
					fill={isSelected ? "#5eead4" : "#cbd5e1"}
					className="select-none font-mono"
				>
					{item.fdi}
				</text>
				{/* Подпись сдвига коронки (только если рассчитано) */}
				{info && (
					<text
						x={cx}
						y={crownY + 19}
						textAnchor="middle"
						fontSize={8.5}
						fontWeight={700}
						fill={level === "none" ? "#cbd5e1" : "#f8fafc"}
						className="select-none font-mono tabular-nums"
					>
						{fmtRu(info.crownShiftMm)}
					</text>
				)}
				{info?.isLowConfidence && (
					<circle
						cx={item.x + item.width - 6}
						cy={isUpper ? shiftY - 24 : crownY + 6}
						r={3}
						fill="#f59e0b"
					/>
				)}
			</g>
		);
	};

	return (
		<div
			dir="ltr"
			data-testid="cbct-compare-tooth-chart"
			className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2.5 min-w-0"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-xs font-semibold text-[var(--ink)]">
					Смещение зубов (коронка · корень · наклон)
				</span>
				<div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-muted)]">
					<span className="inline-flex items-center gap-1">
						<span className="w-2 h-2 rounded-full bg-[var(--palette-teal-300)] inline-block" />
						до 0,8 мм
					</span>
					<span className="inline-flex items-center gap-1">
						<span className="w-2 h-2 rounded-full bg-[var(--warn-fg)] inline-block" />
						0,8–2 мм
					</span>
					<span className="inline-flex items-center gap-1">
						<span className="w-2 h-2 rounded-full bg-[var(--bad-fg)] inline-block" />
						от 2 мм
					</span>
				</div>
			</div>

			<div className="w-full overflow-x-auto">
				<svg
					viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
					className="w-full min-w-[440px] max-w-full h-auto block"
					role="img"
					aria-label="Зубная формула смещения зубов после совмещения двух КТ"
					data-arch-uid={archUid}
				>
					<defs>
						<linearGradient id={`${archUid}-grad-none`} x1="0" y1="0" x2="0" y2="1">
							<stop offset="0%" stopColor="#334155" stopOpacity="0.9" />
							<stop offset="100%" stopColor="#1e293b" stopOpacity="0.9" />
						</linearGradient>
						<linearGradient id={`${archUid}-grad-mild`} x1="0" y1="0" x2="0" y2="1">
							<stop offset="0%" stopColor="#0d9488" stopOpacity="0.88" />
							<stop offset="100%" stopColor="#115e59" stopOpacity="0.92" />
						</linearGradient>
						<linearGradient id={`${archUid}-grad-mod`} x1="0" y1="0" x2="0" y2="1">
							<stop offset="0%" stopColor="#f59e0b" stopOpacity="0.9" />
							<stop offset="100%" stopColor="#b45309" stopOpacity="0.95" />
						</linearGradient>
						<linearGradient id={`${archUid}-grad-major`} x1="0" y1="0" x2="0" y2="1">
							<stop offset="0%" stopColor="#f43f5e" stopOpacity="0.9" />
							<stop offset="100%" stopColor="#be123c" stopOpacity="0.95" />
						</linearGradient>
						<linearGradient id={`${archUid}-grad-low`} x1="0" y1="0" x2="0" y2="1">
							<stop offset="0%" stopColor="#64748b" stopOpacity="0.75" />
							<stop offset="100%" stopColor="#78350f" stopOpacity="0.85" />
						</linearGradient>
					</defs>
					{/* Средняя линия */}
					<line
						x1={VIEWBOX_WIDTH * 0.5}
						y1={6}
						x2={VIEWBOX_WIDTH * 0.5}
						y2={VIEWBOX_HEIGHT - 6}
						stroke="#475569"
						strokeWidth={1}
						strokeDasharray="3 3"
					/>
					{/* Линия смыкания */}
					<line
						x1={8}
						y1={91}
						x2={VIEWBOX_WIDTH - 8}
						y2={91}
						stroke="#334155"
						strokeWidth={1}
					/>
					{UPPER_LAYOUT.items.map((item) => renderToothGlyph(item, true))}
					{LOWER_LAYOUT.items.map((item) => renderToothGlyph(item, false))}
				</svg>
			</div>

			{!hasAnyDisplacements ? (
				<p
					data-testid="cbct-compare-teeth-empty"
					className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed"
				>
					Смещения зубов не рассчитаны. После разметки осей зубов на двух КТ здесь появятся сдвиг коронки, верхушки корня и наклон.
				</p>
			) : selectedToothFdi !== null && selectedItem ? (
				<div
					data-testid="cbct-compare-tooth-detail"
					className="rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 py-2 space-y-1 text-xs"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="font-semibold text-[var(--ink)]">Зуб {selectedItem.toothFdi}</span>
						{selectedItem.isLowConfidence && (
							<DenteBadge tone="warning" icon={<AlertTriangle />}>
								Низкая точность
							</DenteBadge>
						)}
					</div>
					<div className="grid grid-cols-3 gap-2 font-sans tabular-nums text-[var(--ink-2)]">
						<span>Коронка: <strong className="text-[var(--ink)]">{fmtRu(selectedItem.crownShiftMm)} мм</strong></span>
						<span>Корень: <strong className="text-[var(--ink)]">{fmtRu(selectedItem.apexShiftMm)} мм</strong></span>
						<span>Наклон: <strong className="text-[var(--ink)]">{fmtRu(selectedItem.tiltDeg)}°</strong></span>
					</div>
					<p className="m-0 text-[11px] text-[var(--ink-muted)]">{selectedItem.summaryRu}</p>
				</div>
			) : selectedToothFdi !== null ? (
				<p className="m-0 text-xs text-[var(--ink-muted)]">
					Зуб {selectedToothFdi}: для него пока нет парных замеров на двух КТ.
				</p>
			) : (
				<p className="m-0 text-xs text-[var(--ink-muted)]">
					Нажмите на зуб, чтобы увидеть сдвиг коронки, верхушки корня и угол наклона.
				</p>
			)}
		</div>
	);
};
