/**
 * DENTE Dental CRM — Chairside Canal Row
 * apps/web/src/components/endo/ChairsideCanalRow.tsx
 *
 * Строка параметров отдельного корневого канала зуба (Мандаты 8e, 8n, 8am).
 * Рабочая длина, показания апекслокатора, MAF, конусность, силер и склероз.
 */

import React from "react";
import { Trash2 } from "lucide-react";
import type { QuickCanalState } from "./endodonticsCatalogData";
import { DenteButton } from "../ui/DenteButton";

export interface ChairsideCanalRowProps {
	readonly canal: QuickCanalState;
	readonly activeTooth: number;
	readonly canalsCount: number;
	readonly quickLengthChips: readonly number[];
	readonly quickMafOptions: readonly {
		label: string;
		maf: string;
		taper: string;
		system: string;
	}[];
	readonly onUpdate: (id: string, patch: Partial<QuickCanalState>) => void;
	readonly onAdjustLength: (id: string, delta: number) => void;
	readonly onRemove: (id: string) => void;
}

export function ChairsideCanalRow({
	canal: c,
	canalsCount,
	quickLengthChips,
	quickMafOptions,
	onUpdate,
	onAdjustLength,
	onRemove,
}: ChairsideCanalRowProps) {
	return (
		<div className="pt-2 first:pt-0 space-y-2">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-1.5 flex-wrap">
					<span className="font-bold text-xs text-[var(--ink)]">Канал {c.name}</span>
					<span className="text-[11px] font-semibold text-[var(--primary)]">
						{c.isObliterated ? "Облитерирован" : `${c.workingLengthMm.toFixed(1)} мм`}
					</span>
					<div className="flex items-center gap-1">
						<span className="text-[10px] font-mono text-[var(--success)] font-semibold" title="Apex 0.0">Apex 0.0</span>
						{(["-0.5", "0.0", "+0.5"] as const).map((ap) => {
							const isSelected = (c.apexLocatorReading || "0.0 Apex").startsWith(ap);
							return (
								<DenteButton
									key={ap}
									variant="secondary"
									size="sm"
									onClick={() => onUpdate(c.id, { apexLocatorReading: `${ap} Apex` })}
									className={`max-md:min-h-[44px] max-md:min-w-[44px] sm:!h-6 sm:!min-h-[22px] sm:!px-1.5 sm:!text-[10px] font-mono ${isSelected ? "!bg-[var(--success-soft)] !text-[var(--success)] !border-[var(--success)] font-bold" : ""}`}
								>
									{ap}
								</DenteButton>
							);
						})}
					</div>
				</div>
				<div className="flex items-center gap-1.5">
					<label className="flex items-center gap-1 text-[11px] text-[var(--muted)] cursor-pointer">
						<input
							type="checkbox"
							checked={Boolean(c.isObliterated)}
							onChange={(e) => onUpdate(c.id, {
								isObliterated: e.target.checked,
								workingLengthMm: e.target.checked ? 0 : c.workingLengthMm,
							})}
							className="rounded text-[var(--primary)]"
						/>
						<span>Склероз</span>
					</label>
					{canalsCount > 1 && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => onRemove(c.id)}
							aria-label="Удалить канал"
							title="Удалить канал"
							className="max-md:min-h-[44px] max-md:min-w-[44px] sm:!h-7 sm:!w-7 !px-0 !text-[var(--danger)] hover:!bg-[var(--danger-soft)]"
							leftIcon={<Trash2 className="w-3.5 h-3.5" />}
						/>
					)}
				</div>
			</div>

			<div className="flex items-center gap-1.5 flex-wrap">
				<span className="text-[11px] text-[var(--muted)] font-medium">Длина:</span>
				<div className="flex items-center gap-1">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onAdjustLength(c.id, -0.5)}
						aria-label="Уменьшить длину на 0.5 мм"
						className="max-md:min-h-[44px] max-md:min-w-[44px] sm:!h-6 sm:!w-6 !px-0 font-bold"
					>
						-
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onAdjustLength(c.id, 0.5)}
						aria-label="Увеличить длину на 0.5 мм"
						className="max-md:min-h-[44px] max-md:min-w-[44px] sm:!h-6 sm:!w-6 !px-0 font-bold"
					>
						+
					</DenteButton>
				</div>
				{quickLengthChips.map((len) => {
					const isSelected = c.workingLengthMm === len && !c.isObliterated;
					return (
						<DenteButton
							key={len}
							variant="secondary"
							size="sm"
							onClick={() => onUpdate(c.id, { workingLengthMm: len, isObliterated: false })}
							className={`chip-length-${c.name}-${len} ${c.name === "MB1" ? `chip-length-MB-${len}` : ""} max-md:min-h-[44px] sm:!h-6 sm:!px-2 sm:!text-[11px] font-semibold ${isSelected ? "!bg-[var(--primary-soft)] !text-[var(--primary)] !border-[var(--primary)]" : ""}`}
						>
							{len}
						</DenteButton>
					);
				})}
			</div>

			<div className="flex items-center gap-2 flex-wrap text-[11px]">
				<div className="flex items-center gap-1 flex-wrap">
					<span className="text-[var(--muted)] font-medium">MAF:</span>
					{quickMafOptions.map((opt) => {
						const cleanKey = `${opt.maf.replace("#", "")}${opt.taper.replace(".", "")}`;
						const isSelected = c.masterApicalFile === opt.maf && c.taper === opt.taper;
						return (
							<DenteButton
								key={opt.label}
								variant="secondary"
								size="sm"
								onClick={() => onUpdate(c.id, { masterApicalFile: opt.maf, taper: opt.taper })}
								className={`chip-maf-${c.name}-${cleanKey} ${c.name === "MB1" ? `chip-maf-MB-${cleanKey}` : ""} max-md:min-h-[44px] sm:!h-6 sm:!px-2 sm:!text-[11px] font-semibold ${isSelected ? "!bg-[var(--primary-soft)] !text-[var(--primary)] !border-[var(--primary)]" : ""}`}
							>
								{opt.label}
							</DenteButton>
						);
					})}
				</div>
				<div className="flex items-center gap-1 flex-wrap">
					<span className="text-[var(--muted)] font-medium">Силер:</span>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onUpdate(c.id, { obturationType: "gutta_sealer", sealer: "Эпоксидный полимерный силер" })}
						className={`chip-obturation-gutta-${c.name} ${c.name === "MB1" ? `chip-obturation-gutta-MB` : ""} max-md:min-h-[44px] sm:!h-6 sm:!px-2 sm:!text-[11px] font-semibold ${c.obturationType === "gutta_sealer" ? "!bg-[var(--primary-soft)] !text-[var(--primary)] !border-[var(--primary)]" : ""}`}
					>
						Эпоксидный
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onUpdate(c.id, { obturationType: "bioceramic", sealer: "Биокерамический силер" })}
						className={`chip-obturation-bio-${c.name} ${c.name === "MB1" ? `chip-obturation-bio-MB` : ""} max-md:min-h-[44px] sm:!h-6 sm:!px-2 sm:!text-[11px] font-semibold ${c.obturationType === "bioceramic" ? "!bg-[var(--primary-soft)] !text-[var(--primary)] !border-[var(--primary)]" : ""}`}
					>
						Биокерамика
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onUpdate(c.id, { obturationType: "temp_caoh2", sealer: "Лечебная паста гидроксида кальция Ca(OH)2" })}
						className={`chip-obturation-caoh2-${c.name} ${c.name === "MB1" ? `chip-obturation-caoh2-MB` : ""} max-md:min-h-[44px] sm:!h-6 sm:!px-2 sm:!text-[11px] font-semibold ${c.obturationType === "temp_caoh2" ? "!bg-[var(--primary-soft)] !text-[var(--primary)] !border-[var(--primary)]" : ""}`}
					>
						Ca(OH)2
					</DenteButton>
				</div>
			</div>
		</div>
	);
}
export default ChairsideCanalRow;
