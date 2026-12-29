/**
 * CbctCompareSidebar.tsx — Боковая панель: способ совмещения, сдвиг костей, формула зубов и экспорт.
 */

import React from "react";
import { Download, FileSpreadsheet, Printer } from "lucide-react";
import { DenteButton, DenteSwitch } from "../../../ui";
import type {
	CompareRegistrationOutput,
	CompareRegistrationState,
} from "./cbctCompareEngine";
import type {
	CompareBoneShiftSummary,
	CompareToothDisplacement,
} from "./cbctCompareWheelerBridge";
import { CbctCompareToothChart } from "./CbctCompareToothChart";
import {
	formatRegistrationMethodRu,
	formatRegistrationRegionRu,
} from "./cbctCompareWorkspaceHelpers";
import type { CompareRegistrationRegion } from "./math/cbctCompareChecksAndJawShift";

export interface CbctCompareSidebarProps {
	readonly registrationRegion: CompareRegistrationRegion;
	readonly hasRegionLandmarks: boolean;
	readonly regState: CompareRegistrationState;
	readonly regResult: CompareRegistrationOutput | null;
	readonly boneShiftSummary: CompareBoneShiftSummary;
	readonly toothMap: ReadonlyMap<number, CompareToothDisplacement>;
	readonly selectedToothFdi: number | null;
	readonly onSelectTooth: (fdi: number) => void;
	readonly anonymize: boolean;
	readonly onChangeAnonymize: (val: boolean) => void;
	readonly onExportPdf: () => void;
	readonly onExportPng: () => void;
	readonly onExportCsv: () => void;
}

export const CbctCompareSidebar: React.FC<CbctCompareSidebarProps> = ({
	registrationRegion,
	hasRegionLandmarks,
	regState,
	regResult,
	boneShiftSummary,
	toothMap,
	selectedToothFdi,
	onSelectTooth,
	anonymize,
	onChangeAnonymize,
	onExportPdf,
	onExportPng,
	onExportCsv,
}) => {
	const methodLabelRu =
		regState === "done" && regResult?.ok
			? formatRegistrationMethodRu(regResult.registrationMethod)
			: null;
	const showRegionFallbackNote = registrationRegion !== "skull" && !hasRegionLandmarks;

	return (
		<aside className="w-full lg:w-[390px] xl:w-[420px] shrink-0 border-t lg:border-t-0 lg:border-l border-[var(--line)] bg-[var(--paper)] p-3 space-y-3 lg:overflow-y-auto min-w-0">
			{(methodLabelRu || showRegionFallbackNote) && (
				<div
					data-testid="cbct-compare-registration-meta"
					className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 space-y-1 text-xs"
				>
					{methodLabelRu && (
						<div
							data-testid="cbct-compare-registration-method"
							className="flex flex-wrap items-center justify-between gap-1.5"
						>
							<span className="text-[var(--ink-muted)]">Способ совмещения</span>
							<span className="font-medium text-[var(--ink)] text-right">
								{methodLabelRu} · {formatRegistrationRegionRu(regResult?.registrationRegion ?? registrationRegion)}
							</span>
						</div>
					)}
					{showRegionFallbackNote && (
						<p
							data-testid="cbct-compare-region-fallback-note"
							className="m-0 text-[11px] text-[var(--ink-muted)] leading-snug"
						>
							Без разметки ориентиров челюсти совмещение идёт по всему объёму кости.
						</p>
					)}
				</div>
			)}

			<div
				data-testid="cbct-compare-bone-summary"
				className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2"
			>
				<div className="flex items-center justify-between gap-2">
					<h3 className="m-0 text-xs font-semibold text-[var(--ink)]">Сдвиг костей</h3>
					{boneShiftSummary.rotationSummaryRu && (
						<span className="text-[11px] font-sans tabular-nums text-[var(--ink-muted)]">
							{boneShiftSummary.rotationSummaryRu}
						</span>
					)}
				</div>

				{!boneShiftSummary.hasAnyData ? (
					<p
						data-testid="cbct-compare-bone-empty"
						className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed"
					>
						{boneShiftSummary.emptyReasonRu}
					</p>
				) : (
					<ul className="m-0 p-0 list-none divide-y divide-[var(--line)] text-xs">
						{boneShiftSummary.rows.map((row) => (
							<li key={row.id} className="py-1.5 flex items-start justify-between gap-2">
								<div className="min-w-0">
									<div className="font-medium text-[var(--ink)]">{row.labelRu}</div>
									{(row.directionRu || row.noteRu) && (
										<div className="text-[11px] text-[var(--ink-muted)] break-words">
											{row.directionRu ?? row.noteRu}
										</div>
									)}
								</div>
								<span className="font-sans tabular-nums font-semibold text-[var(--ink)] shrink-0">
									{row.available && row.shiftMm !== null
										? `${row.shiftMm.toFixed(1).replace(".", ",")} мм`
										: "—"}
								</span>
							</li>
						))}
					</ul>
				)}
			</div>

			<CbctCompareToothChart
				displacements={toothMap}
				selectedToothFdi={selectedToothFdi}
				onSelectTooth={onSelectTooth}
			/>

			<div
				data-testid="cbct-compare-export-panel"
				className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2.5"
			>
				<h3 className="m-0 text-xs font-semibold text-[var(--ink)]">Экспорт отчёта</h3>
				<DenteSwitch
					size="sm"
					checked={anonymize}
					onCheckedChange={onChangeAnonymize}
					label="Без имени пациента"
					description="Скрывает ФИО, дату рождения и номера исследований в отчёте, PNG и CSV"
					testId="cbct-compare-anon-switch"
				/>
				<div className="grid grid-cols-3 gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<Printer />}
						onClick={onExportPdf}
						data-testid="cbct-compare-export-pdf-btn"
					>
						PDF
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<Download />}
						onClick={onExportPng}
						data-testid="cbct-compare-export-png-btn"
					>
						PNG
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<FileSpreadsheet />}
						onClick={onExportCsv}
						data-testid="cbct-compare-export-csv-btn"
					>
						CSV
					</DenteButton>
				</div>
			</div>
		</aside>
	);
};
