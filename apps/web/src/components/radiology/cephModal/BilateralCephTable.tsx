/**
 * BilateralCephTable.tsx — Compact bilateral cephalometric table
 * ("Справа | Слева | Норма | Откл.") grouped into:
 *   Вертикальные (7) | Сагиттальные (8) | Мягкие ткани (1)
 *
 * Built on UI Kit SSOT `<DenteSegmented>` + `<DenteVirtualTable>` (automatic
 * Apple HIG GroupedList on <=768px), semantic CSS tokens only, tabular
 * monospace numerals, and honest "—" for missing landmarks or side.
 */

import React, { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import {
	DenteSegmented,
	DenteVirtualTable,
	type DenteSegmentedOption,
	type DenteVirtualColumn,
} from "../../ui";
import {
	buildBilateralCephTable,
	formatBilateralDeviation,
	formatBilateralValue,
	type BilateralCephLandmarkMap,
	type BilateralCephRow,
	type BilateralCephStatus,
} from "./bilateralCephTableMath";
import {
	buildExtendedCephTable,
	formatExtendedValueRu,
	type ExtendedCephRow,
	type ExtendedCephRowStatus,
} from "./cephExtendedTableMath";

export type BilateralCephViewMode = "categories" | "compare" | "extended";

export interface BilateralCephTableProps {
	readonly landmarks?: BilateralCephLandmarkMap | undefined;
	readonly rightLandmarks?: BilateralCephLandmarkMap | undefined;
	readonly leftLandmarks?: BilateralCephLandmarkMap | undefined;
	readonly scaleMmPerPixel?: number | undefined;
	readonly patientAgeYears?: number | null | undefined;
	readonly defaultViewMode?: BilateralCephViewMode | undefined;
}

const VIEW_OPTIONS: readonly DenteSegmentedOption<BilateralCephViewMode>[] = [
	{
		value: "categories",
		label: "Категории",
		testId: "bilateral-ceph-tab-categories",
	},
	{
		value: "compare",
		label: "Стороны",
		testId: "bilateral-ceph-tab-compare",
	},
	{
		value: "extended",
		label: "Расширенный",
		testId: "bilateral-ceph-tab-extended",
	},
];

function extendedStatusTextClass(status: ExtendedCephRowStatus): string {
	if (status === "normal") return "text-[var(--success-ink)]";
	if (status === "high") return "text-[var(--danger-ink)]";
	if (status === "low") return "text-[var(--primary-text)]";
	return "text-[var(--ink-muted)]";
}

function pickExtendedLandmarks(
	landmarks?: BilateralCephLandmarkMap,
	rightLandmarks?: BilateralCephLandmarkMap,
	leftLandmarks?: BilateralCephLandmarkMap,
): BilateralCephLandmarkMap {
	if (rightLandmarks && Object.keys(rightLandmarks).length > 0) return rightLandmarks;
	if (leftLandmarks && Object.keys(leftLandmarks).length > 0) return leftLandmarks;
	return landmarks ?? {};
}

function statusTextClass(status: BilateralCephStatus): string {
	if (status === "normal") return "text-[var(--success-ink)]";
	if (status === "deviation_high") return "text-[var(--danger-ink)]";
	if (status === "deviation_low") return "text-[var(--primary-text)]";
	return "text-[var(--ink-muted)]";
}

function formatMissingTitle(
	keys: readonly string[],
	unit: BilateralCephRow["unit"],
	scaleValid: boolean,
): string | undefined {
	if (unit === "мм" && !scaleValid) {
		return "Задайте масштаб снимка в мм/пикс.";
	}
	if (keys.length === 0) return undefined;
	return `Не хватает точек: ${keys.join(", ")}`;
}

function formatDeviationCell(row: BilateralCephRow, isBilateral: boolean): string {
	if (isBilateral) {
		if (row.asymmetryDelta !== null && Number.isFinite(row.asymmetryDelta)) {
			return `Δ ${formatBilateralValue(row.asymmetryDelta, row.unit)}`;
		}
		if (row.rightDeviation !== null && Number.isFinite(row.rightDeviation)) {
			return formatBilateralDeviation(row.rightDeviation, row.unit);
		}
		if (row.leftDeviation !== null && Number.isFinite(row.leftDeviation)) {
			return formatBilateralDeviation(row.leftDeviation, row.unit);
		}
		return "—";
	}
	const primaryDev = row.rightValue !== null ? row.rightDeviation : row.leftDeviation;
	return formatBilateralDeviation(primaryDev, row.unit);
}

export function BilateralCephTable({
	landmarks,
	rightLandmarks,
	leftLandmarks,
	scaleMmPerPixel,
	patientAgeYears,
	defaultViewMode = "categories",
}: BilateralCephTableProps) {
	const [viewMode, setViewMode] = useState<BilateralCephViewMode>(defaultViewMode);

	const model = useMemo(
		() =>
			buildBilateralCephTable({
				landmarks,
				rightLandmarks,
				leftLandmarks,
				scaleMmPerPixel,
			}),
		[landmarks, rightLandmarks, leftLandmarks, scaleMmPerPixel],
	);

	const extendedModel = useMemo(() => {
		if (viewMode !== "extended") return null;
		return buildExtendedCephTable({
			landmarks: pickExtendedLandmarks(landmarks, rightLandmarks, leftLandmarks),
			scaleMmPerPixel,
			patientAgeYears,
		});
	}, [viewMode, landmarks, rightLandmarks, leftLandmarks, scaleMmPerPixel, patientAgeYears]);

	const extendedColumns = useMemo<readonly DenteVirtualColumn<ExtendedCephRow>[]>(
		() => [
			{
				key: "label",
				header: "Параметр",
				align: "left",
				render: (row) => (
					<span
						data-testid={`extended-ceph-row-${row.id}`}
						title={row.hintRu}
						className="text-xs font-medium text-[var(--ink)] break-words"
					>
						{row.label}
					</span>
				),
			},
			{
				key: "value",
				header: "Значение",
				align: "right",
				render: (row) => (
					<span
						title={row.value === null ? row.hintRu : undefined}
						className={`text-xs font-mono tabular-nums font-semibold whitespace-nowrap ${extendedStatusTextClass(row.status)}`}
					>
						{formatExtendedValueRu(row.value, row.unit)}
					</span>
				),
			},
			{
				key: "norm",
				header: "Норма",
				align: "right",
				render: (row) => (
					<span className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)] whitespace-nowrap">
						{row.normText}
					</span>
				),
			},
		],
		[],
	);

	const renderExtendedMobileCard = (row: ExtendedCephRow) => (
		<div className="flex flex-col gap-1 min-w-0">
			<div className="flex items-baseline justify-between gap-2">
				<span className="text-xs font-semibold text-[var(--ink)] min-w-0 break-words">
					{row.label}
				</span>
				<span className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)] shrink-0">
					{row.normText}
				</span>
			</div>
			<div className="flex items-center justify-between gap-2 text-xs">
				<span className={`font-mono tabular-nums font-semibold ${extendedStatusTextClass(row.status)}`}>
					{formatExtendedValueRu(row.value, row.unit)}
				</span>
				{row.value === null && row.hintRu && (
					<span className="text-[11px] text-[var(--ink-muted)] min-w-0 break-words text-right">
						{row.hintRu}
					</span>
				)}
			</div>
		</div>
	);

	const showSideColumns = viewMode === "compare" || model.isBilateral;

	const columns = useMemo<readonly DenteVirtualColumn<BilateralCephRow>[]>(() => {
		const paramCol: DenteVirtualColumn<BilateralCephRow> = {
			key: "label",
			header: "Параметр",
			align: "left",
			render: (row) => (
				<span
					data-testid={`bilateral-ceph-row-${row.id}`}
					className="text-xs font-medium text-[var(--ink)] break-words"
				>
					{row.label}
				</span>
			),
		};

		const normCol: DenteVirtualColumn<BilateralCephRow> = {
			key: "norm",
			header: "Норма",
			align: "right",
			render: (row) => (
				<span className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)] whitespace-nowrap">
					{row.normText}
				</span>
			),
		};

		const deviationCol: DenteVirtualColumn<BilateralCephRow> = {
			key: "deviation",
			header: "Откл.",
			align: "right",
			render: (row) => {
				const primaryStatus: BilateralCephStatus =
					row.rightValue !== null ? row.statusRight : row.statusLeft;
				const deviationClass =
					model.isBilateral && row.asymmetryDelta !== null
						? row.asymmetryDelta > 0
							? "text-[var(--ink)] font-semibold"
							: "text-[var(--ink-muted)]"
						: statusTextClass(primaryStatus);
				return (
					<span className={`text-xs font-mono tabular-nums whitespace-nowrap ${deviationClass}`}>
						{formatDeviationCell(row, model.isBilateral)}
					</span>
				);
			},
		};

		if (showSideColumns) {
			return [
				paramCol,
				{
					key: "right",
					header: "Справа",
					align: "right",
					render: (row) => (
						<span
							title={
								row.rightValue === null
									? formatMissingTitle(row.missingRightKeys, row.unit, model.scaleValid)
									: undefined
							}
							className={`text-xs font-mono tabular-nums whitespace-nowrap ${statusTextClass(row.statusRight)}`}
						>
							{formatBilateralValue(row.rightValue, row.unit)}
						</span>
					),
				},
				{
					key: "left",
					header: "Слева",
					align: "right",
					render: (row) => (
						<span
							title={
								row.leftValue === null
									? formatMissingTitle(row.missingLeftKeys, row.unit, model.scaleValid)
									: undefined
							}
							className={`text-xs font-mono tabular-nums whitespace-nowrap ${statusTextClass(row.statusLeft)}`}
						>
							{formatBilateralValue(row.leftValue, row.unit)}
						</span>
					),
				},
				normCol,
				deviationCol,
			];
		}

		return [
			paramCol,
			{
				key: "value",
				header: "Значение",
				align: "right",
				render: (row) => {
					const singleValue = model.hasRightSide ? row.rightValue : row.leftValue;
					const singleStatus = model.hasRightSide ? row.statusRight : row.statusLeft;
					const singleMissing = model.hasRightSide ? row.missingRightKeys : row.missingLeftKeys;
					return (
						<span
							title={
								singleValue === null
									? formatMissingTitle(singleMissing, row.unit, model.scaleValid)
									: undefined
							}
							className={`text-xs font-mono tabular-nums font-semibold whitespace-nowrap ${statusTextClass(singleStatus)}`}
						>
							{formatBilateralValue(singleValue, row.unit)}
						</span>
					);
				},
			},
			normCol,
			deviationCol,
		];
	}, [model.hasRightSide, model.isBilateral, model.scaleValid, showSideColumns]);

	const renderMobileCard = (row: BilateralCephRow) => {
		const singleValue = model.hasRightSide ? row.rightValue : row.leftValue;
		const singleStatus = model.hasRightSide ? row.statusRight : row.statusLeft;
		return (
			<div className="flex flex-col gap-1 min-w-0">
				<div className="flex items-baseline justify-between gap-2">
					<span className="text-xs font-semibold text-[var(--ink)] min-w-0 break-words">
						{row.label}
					</span>
					<span className="text-[11px] font-mono tabular-nums text-[var(--ink-muted)] shrink-0">
						{row.normText}
					</span>
				</div>
				{showSideColumns ? (
					<div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
						<span className={statusTextClass(row.statusRight)}>
							Пр: {formatBilateralValue(row.rightValue, row.unit)}
						</span>
						<span className={statusTextClass(row.statusLeft)}>
							Лев: {formatBilateralValue(row.leftValue, row.unit)}
						</span>
						<span className="text-[var(--ink-muted)]">
							{formatDeviationCell(row, model.isBilateral)}
						</span>
					</div>
				) : (
					<div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
						<span className={`font-semibold ${statusTextClass(singleStatus)}`}>
							{formatBilateralValue(singleValue, row.unit)}
						</span>
						<span className={statusTextClass(singleStatus)}>
							Откл.: {formatDeviationCell(row, false)}
						</span>
					</div>
				)}
			</div>
		);
	};

	return (
		<section
			className="mb-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] overflow-hidden"
			data-testid="bilateral-ceph-table-section"
			aria-label="Сводная таблица цефалометрических измерений"
		>
			<div className="px-3 py-2.5 bg-[var(--paper-soft)] border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
				<div className="min-w-0">
					<h3 className="m-0 text-xs font-bold text-[var(--ink)]">
						Сводная таблица измерений
					</h3>
					<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
						{viewMode === "extended"
							? extendedModel?.ageLabelRu ?? "Славичек, Меррифилд, Ярабак и Риккетс"
							: model.isBilateral
								? "Откл.: разница сторон |Справа − Слева|"
								: "Откл.: разница от середины нормы (±)"}
					</div>
				</div>
				<DenteSegmented
					options={VIEW_OPTIONS}
					value={viewMode}
					onChange={setViewMode}
					size="sm"
					ariaLabel="Режим таблицы цефалометрии"
				/>
			</div>

			{!model.scaleValid && (
				<div
					className="px-3 py-1.5 text-[11px] text-[var(--ink-muted)] bg-[var(--paper-soft)]/50 border-b border-[var(--line)]"
					data-testid="bilateral-ceph-scale-warning"
				>
					Масштаб снимка не задан — линейные размеры в мм не вычисляются.
				</div>
			)}

			{viewMode === "compare" && !model.isBilateral && (
				<div
					className="px-3 py-1.5 text-[11px] text-[var(--ink-muted)] bg-[var(--paper-soft)]/50 border-b border-[var(--line)]"
					data-testid="bilateral-ceph-single-side-note"
				>
					Для сравнения сторон нужна разметка справа и слева.
				</div>
			)}

			{viewMode === "categories" ? (
				<div className="divide-y divide-[var(--line)]">
					{model.groups.map((group) => (
						<div key={group.id} data-testid={`bilateral-ceph-group-${group.id}`}>
							<div className="px-3 py-1.5 text-[11px] font-bold text-[var(--ink-muted)] bg-[var(--paper-soft)]/80 border-b border-[var(--line)]">
								{group.titleRu}
							</div>
							<DenteVirtualTable
								rows={group.rows}
								columns={columns}
								getRowKey={(row) => row.id}
								rowHeightPx={36}
								containerHeightPx={420}
								renderMobileCard={renderMobileCard}
								ariaLabel={`${group.titleRu} — таблица измерений`}
								className="border-0 rounded-none"
							/>
						</div>
					))}
				</div>
			) : viewMode === "extended" && extendedModel ? (
				<div className="divide-y divide-[var(--line)]" data-testid="bilateral-ceph-extended-view">
					{extendedModel.primaryGroups.map((group) => (
						<div key={group.id} data-testid={`extended-ceph-group-${group.id}`}>
							<div className="px-3 py-1.5 bg-[var(--paper-soft)]/80 border-b border-[var(--line)] flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
								<span className="text-[11px] font-bold text-[var(--ink-muted)]">
									{group.titleRu}
								</span>
								{group.noteRu && (
									<span
										data-testid={`extended-ceph-group-note-${group.id}`}
										className="text-[10px] text-[var(--ink-muted)]"
									>
										{group.noteRu}
									</span>
								)}
							</div>
							<DenteVirtualTable
								rows={group.rows}
								columns={extendedColumns}
								getRowKey={(row) => row.id}
								rowHeightPx={36}
								containerHeightPx={460}
								renderMobileCard={renderExtendedMobileCard}
								ariaLabel={`${group.titleRu} — расширенная таблица измерений`}
								className="border-0 rounded-none"
							/>
						</div>
					))}
					<details
						className="group bg-[var(--paper)]"
						data-testid="extended-ceph-additional-accordion"
					>
						<summary className="px-3 py-2 max-md:min-h-[44px] flex items-center justify-between gap-2 cursor-pointer select-none bg-[var(--paper-soft)]/60 hover:bg-[var(--paper-soft)] text-[11px] font-semibold text-[var(--ink-muted)] list-none">
							<span>{extendedModel.additionalGroup.titleRu}</span>
							<ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)] group-open:rotate-180 transition-transform" />
						</summary>
						<div className="border-t border-[var(--line)]">
							{extendedModel.additionalGroup.noteRu && (
								<div className="px-3 py-1.5 text-[10px] text-[var(--ink-muted)] bg-[var(--paper-soft)]/40 border-b border-[var(--line)]">
									{extendedModel.additionalGroup.noteRu}
								</div>
							)}
							<DenteVirtualTable
								rows={extendedModel.additionalGroup.rows}
								columns={extendedColumns}
								getRowKey={(row) => row.id}
								rowHeightPx={36}
								containerHeightPx={300}
								renderMobileCard={renderExtendedMobileCard}
								ariaLabel={`${extendedModel.additionalGroup.titleRu} — дополнительные ориентиры`}
								className="border-0 rounded-none"
							/>
						</div>
					</details>
				</div>
			) : (
				<div data-testid="bilateral-ceph-compare-view">
					<DenteVirtualTable
						rows={model.rows}
						columns={columns}
						getRowKey={(row) => row.id}
						rowHeightPx={36}
						containerHeightPx={680}
						renderMobileCard={renderMobileCard}
						ariaLabel="Сравнение правой и левой сторон"
						className="border-0 rounded-none"
					/>
				</div>
			)}
		</section>
	);
}
