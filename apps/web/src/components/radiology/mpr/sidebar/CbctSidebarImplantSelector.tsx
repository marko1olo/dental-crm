/**
 * CbctSidebarImplantSelector.tsx — Выбор системы, диаметра и длины имплантата (Мандат 8b).
 */

import React from "react";
import type { ImplantBrandKey } from "../../implantSafetyEngine";
import { IMPLANT_BRANDS } from "../workspaces/modules/implant/implantWorkspaceTypes";
import { DenteSelect } from "../../../ui";

export interface CbctSidebarImplantSelectorProps {
	readonly selectedBrand: ImplantBrandKey;
	readonly setSelectedBrand: (brand: ImplantBrandKey) => void;
	readonly selectedDiameterMm: number;
	readonly setSelectedDiameterMm: (diam: number) => void;
	readonly selectedLengthMm: number;
	readonly setSelectedLengthMm: (len: number) => void;
}

const SIDEBAR_DIAMETERS = [3.3, 3.5, 4.0, 4.5, 5.0] as const;
const SIDEBAR_LENGTHS = [7.0, 8.5, 10.0, 11.5, 13.0] as const;

export const CbctSidebarImplantSelector: React.FC<CbctSidebarImplantSelectorProps> = ({
	selectedBrand,
	setSelectedBrand,
	selectedDiameterMm,
	setSelectedDiameterMm,
	selectedLengthMm,
	setSelectedLengthMm,
}) => {
	const matchedBrand = IMPLANT_BRANDS.find((b) => b.key === selectedBrand)?.key ?? IMPLANT_BRANDS[0]?.key ?? "osstem";
	const matchedDiam = SIDEBAR_DIAMETERS.find((d) => Math.abs(selectedDiameterMm - d) < 0.1) ?? 4.0;
	const matchedLen = SIDEBAR_LENGTHS.find((l) => Math.abs(selectedLengthMm - l) < 0.1) ?? 10.0;

	return (
		<div className="flex flex-col gap-2 p-2.5 bg-[var(--paper)] rounded-lg border border-[var(--line)] text-xs">
			<div className="flex justify-between items-center">
				<span className="font-semibold text-[var(--ink)]">Имплантационная система</span>
				<span className="text-[10px] text-[var(--ink-muted)]">Примерка на срезе</span>
			</div>

			<DenteSelect
				label="Система"
				testId="cbct-sidebar-implant-brand-select"
				value={matchedBrand}
				onChange={(val) => {
					const found = IMPLANT_BRANDS.find((b) => b.key === val);
					if (found) setSelectedBrand(found.key);
				}}
				className="[&>button]:h-8 [&>button]:min-h-[32px] [&>button]:px-2.5 [&>button]:text-xs"
				options={IMPLANT_BRANDS.map((b) => ({
					value: b.key,
					label: b.label,
				}))}
			/>

			<div className="grid grid-cols-2 gap-2">
				<DenteSelect
					label="Диаметр Ø"
					testId="cbct-sidebar-implant-diam-select"
					value={String(matchedDiam)}
					onChange={(val) => {
						const parsed = Number.parseFloat(val);
						if (Number.isFinite(parsed)) setSelectedDiameterMm(parsed);
					}}
					className="[&>button]:h-8 [&>button]:min-h-[32px] [&>button]:px-2.5 [&>button]:text-xs [&>button]:font-mono"
					options={SIDEBAR_DIAMETERS.map((d) => ({
						value: String(d),
						label: `Ø ${d.toFixed(1)} мм`,
					}))}
				/>
				<DenteSelect
					label="Длина L"
					testId="cbct-sidebar-implant-len-select"
					value={String(matchedLen)}
					onChange={(val) => {
						const parsed = Number.parseFloat(val);
						if (Number.isFinite(parsed)) setSelectedLengthMm(parsed);
					}}
					className="[&>button]:h-8 [&>button]:min-h-[32px] [&>button]:px-2.5 [&>button]:text-xs [&>button]:font-mono"
					options={SIDEBAR_LENGTHS.map((l) => ({
						value: String(l),
						label: `L ${l.toFixed(1)} мм`,
					}))}
				/>
			</div>
		</div>
	);
};
