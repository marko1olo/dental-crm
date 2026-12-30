/**
 * SurgeryImplantParametersSection.tsx — Секция параметров имплантационной системы (DENTE CRM).
 * Декомпозиция монолита в соответствии с Мандатами 8b/8zi.
 * Чистые семантические токены без хардкода teal (Мандат 8am).
 */

import React from "react";
import { Compass, Wrench } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteCheckbox } from "../ui/DenteCheckbox";
import { DenteInput } from "../ui/DenteInput";
import {
	getSurgeryImplantSystems,
	findImplantSystemById,
	type SurgeryCapType,
} from "./surgeryCatalogData";

export interface ToothImplantSpec {
	readonly diameterMm: number;
	readonly lengthMm: number;
	readonly torqueNcm: number;
	readonly isqValue: number;
	readonly capType: SurgeryCapType;
	readonly lotNumber: string;
	readonly serialNumber: string;
	readonly catalogArticle: string;
}

export interface SurgeryImplantParametersSectionProps {
	readonly selectedBrand: string;
	readonly onSelectBrand: (brand: string) => void;
	readonly diameterMm: number;
	readonly onSelectDiameter: (d: number) => void;
	readonly lengthMm: number;
	readonly onSelectLength: (l: number) => void;
	readonly torqueNcm: number;
	readonly onSelectTorque: (t: number) => void;
	readonly isqValue?: number | undefined;
	readonly onSelectIsq?: ((isq: number) => void) | undefined;
	readonly capType: SurgeryCapType;
	readonly onSelectCapType: (cap: SurgeryCapType) => void;
	readonly catalogArticle: string;
	readonly lotNumber: string;
	readonly serialNumber: string;
	readonly onChangeLotNumber?: ((lot: string) => void) | undefined;
	readonly onChangeSerialNumber?: ((serial: string) => void) | undefined;
	readonly selectedTeeth?: readonly number[] | undefined;
	readonly activeToothFdi?: number | undefined;
	readonly onSelectActiveTooth?: ((tooth: number) => void) | undefined;
	readonly perToothSpecs?: Readonly<Record<number, ToothImplantSpec>> | undefined;
	readonly isGuidedSurgery?: boolean | undefined;
	readonly onToggleGuidedSurgery?: ((val: boolean) => void) | undefined;
	readonly guidedSleeveDiameterMm?: number | undefined;
	readonly onSelectGuidedSleeveDiameter?: ((val: number) => void) | undefined;
	readonly guidedSleeveOffsetMm?: number | undefined;
	readonly onSelectGuidedSleeveOffset?: ((val: number) => void) | undefined;
	readonly surgicalGuideTemplateId?: string | undefined;
	readonly onChangeSurgicalGuideTemplateId?: ((val: string) => void) | undefined;
}

export const SurgeryImplantParametersSection: React.FC<SurgeryImplantParametersSectionProps> = ({
	selectedBrand,
	onSelectBrand,
	diameterMm,
	onSelectDiameter,
	lengthMm,
	onSelectLength,
	torqueNcm,
	onSelectTorque,
	isqValue = 72,
	onSelectIsq,
	capType,
	onSelectCapType,
	catalogArticle,
	lotNumber,
	serialNumber,
	onChangeLotNumber,
	onChangeSerialNumber,
	selectedTeeth,
	activeToothFdi,
	onSelectActiveTooth,
	perToothSpecs,
	isGuidedSurgery = false,
	onToggleGuidedSurgery,
	guidedSleeveDiameterMm = 5.0,
	onSelectGuidedSleeveDiameter,
	guidedSleeveOffsetMm = 2.0,
	onSelectGuidedSleeveOffset,
	surgicalGuideTemplateId = "",
	onChangeSurgicalGuideTemplateId,
}) => {
	const selectedSystem = findImplantSystemById(selectedBrand);
	const availableDiameters = selectedSystem?.standardDiametersMm?.length
		? selectedSystem.standardDiametersMm
		: [3.5, 4.0, 4.5, 5.0];
	const availableLengths = selectedSystem?.standardLengthsMm?.length
		? selectedSystem.standardLengthsMm
		: [8.5, 10.0, 11.5, 13.0];
	const implantSystems = getSurgeryImplantSystems();
	const trimmedBrand = selectedBrand.trim();
	const hasCustomBrandChip =
		trimmedBrand.length > 0 &&
		!implantSystems.some((sys) => sys.brandName === trimmedBrand);

	return (
		<div className="flex flex-col gap-1.5 p-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
			<div className="text-xs font-bold text-[var(--ink)] flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-1.5">
					<Wrench size={14} className="text-[var(--primary-text)]" />
					<span>Имплантационная система и параметры изделия:</span>
				</div>
				{selectedTeeth && selectedTeeth.length > 1 && (
					<span className="text-[11px] font-medium text-[var(--primary-text)]">
						Настройка зуба #{activeToothFdi ?? selectedTeeth[0]}
					</span>
				)}
			</div>
			{selectedTeeth && selectedTeeth.length > 1 && onSelectActiveTooth && (
				<div className="flex items-center gap-1.5 flex-wrap" data-testid="implant-per-tooth-tabs">
					{selectedTeeth.map((t) => {
						const spec = perToothSpecs?.[t];
						const isActive = (activeToothFdi ?? selectedTeeth[0]) === t;
						const sizeBadge = spec ? `Ø${spec.diameterMm}×${spec.lengthMm}` : `Ø${diameterMm}×${lengthMm}`;
						return (
							<DenteButton
								key={t}
								variant="secondary"
								size="md"
								onClick={() => onSelectActiveTooth(t)}
								className={`px-2.5 text-xs gap-1.5 ${
									isActive
										? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)] font-semibold ring-1 ring-[var(--primary)]/25"
										: ""
								}`}
								data-testid={`implant-tooth-tab-${t}`}
							>
								<span className="font-mono font-bold">#{t}</span>{" "}
								<span className="text-[11px] opacity-90">{sizeBadge}</span>
							</DenteButton>
						);
					})}
				</div>
			)}
			<div className="flex items-center gap-1.5 flex-wrap">
				{hasCustomBrandChip ? (
					<DenteButton
						variant="secondary"
						size="md"
						aria-pressed={true}
						onClick={() => onSelectBrand(trimmedBrand)}
						className="px-3 text-xs font-bold rounded-xl bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)] font-semibold"
						data-testid="brand-clinic-default"
					>
						{trimmedBrand}
					</DenteButton>
				) : null}
				{implantSystems.map((sys) => (
					<DenteButton
						key={sys.id}
						variant="secondary"
						size="md"
						aria-pressed={selectedBrand === sys.brandName}
						onClick={() => onSelectBrand(sys.brandName)}
						className={`px-3 text-xs font-bold rounded-xl ${
							selectedBrand === sys.brandName
								? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)] font-semibold"
								: ""
						}`}
						data-testid={`brand-${sys.id}`}
					>
						{sys.brandName}
					</DenteButton>
				))}
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
				<div className="flex flex-col gap-1">
					<span className="text-[11px] font-semibold text-[var(--muted)]">Диаметр (мм):</span>
					<div className="flex items-center gap-1 flex-wrap sm:flex-nowrap">
						{availableDiameters.map((d) => (
							<DenteButton
								key={d}
								variant="secondary"
								size="md"
								onClick={() => onSelectDiameter(d)}
								className={`flex-1 !px-1.5 min-w-[44px] [&>span]:overflow-visible text-xs font-bold rounded-xl ${
									diameterMm === d
										? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)] font-semibold"
										: ""
								}`}
								data-testid={`diameter-${d}`}
							>
								Ø {d}
							</DenteButton>
						))}
					</div>
				</div>
				<div className="flex flex-col gap-1">
					<span className="text-[11px] font-semibold text-[var(--muted)]">Длина (мм):</span>
					<div className="flex items-center gap-1 flex-wrap sm:flex-nowrap">
						{availableLengths.map((l) => (
							<DenteButton
								key={l}
								variant="secondary"
								size="md"
								onClick={() => onSelectLength(l)}
								className={`flex-1 !px-1.5 min-w-[40px] [&>span]:overflow-visible text-xs font-bold rounded-xl ${
									lengthMm === l
										? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)] font-semibold"
										: ""
								}`}
								data-testid={`length-${l}`}
							>
								{l}
							</DenteButton>
						))}
					</div>
				</div>
				<div className="flex flex-col gap-1">
					<span className="text-[11px] font-semibold text-[var(--muted)]">Торк стабильности:</span>
					<div className="flex items-center gap-1">
						{[25, 35, 45].map((t) => (
							<DenteButton
								key={t}
								variant="secondary"
								size="md"
								onClick={() => onSelectTorque(t)}
								className={`flex-1 !px-1.5 min-w-[44px] text-xs font-bold rounded-xl [&>span]:overflow-visible ${
									torqueNcm === t
										? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)] font-semibold"
										: ""
								}`}
								data-testid={`torque-${t}`}
							>
								{`${t} Н·см`}
							</DenteButton>
						))}
					</div>
				</div>
				<div className="flex flex-col gap-1">
					<div className="flex items-center justify-between text-[11px] font-semibold text-[var(--muted)]">
						<span>Стабильность ISQ:</span>
						<span className="text-[var(--primary-text)] font-bold">{isqValue > 0 ? isqValue : "—"}</span>
					</div>
					<div className="flex items-center gap-1">
						{[60, 68, 74, 78].map((val) => (
							<DenteButton
								key={val}
								variant="secondary"
								size="md"
								onClick={() => onSelectIsq?.(val)}
								className={`flex-1 !px-1.5 min-w-[36px] text-xs font-bold rounded-xl [&>span]:overflow-visible ${
									isqValue === val
										? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)] font-semibold"
										: ""
								}`}
								data-testid={`isq-preset-${val}`}
								title={`ISQ ${val}`}
							>
								{val}
							</DenteButton>
						))}
						<div className="w-14 shrink-0">
							<DenteInput
								type="number"
								min={30}
								max={90}
								value={isqValue > 0 ? isqValue : ""}
								placeholder="74"
								onChange={(e) => {
									const num = Number(e.target.value);
									if (!Number.isNaN(num) && num >= 30 && num <= 90) {
										onSelectIsq?.(num);
									}
								}}
								className="bg-[var(--paper)] px-1 text-center font-mono font-bold text-xs"
								data-testid="input-isq-value"
								aria-label="Значение ISQ (30-90)"
							/>
						</div>
					</div>
				</div>
			</div>

			<div className="flex items-center gap-2 pt-1 border-t border-[var(--line)]">
				<span className="text-[11px] font-semibold text-[var(--muted)] shrink-0">Заглушка/ФДМ:</span>
				<DenteButton
					variant="secondary"
					size="md"
					aria-pressed={capType === "fdm"}
					onClick={() => onSelectCapType("fdm")}
					className={`flex-1 px-2 text-xs font-bold rounded-xl ${
						capType === "fdm"
							? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)] font-semibold"
							: ""
					}`}
					data-testid="cap-fdm"
				>
					Формирователь десны (ФДМ)
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="md"
					aria-pressed={capType === "plug"}
					onClick={() => onSelectCapType("plug")}
					className={`flex-1 px-2 text-xs font-bold rounded-xl ${
						capType === "plug"
							? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)] font-semibold"
							: ""
					}`}
					data-testid="cap-plug"
				>
					Винт-заглушка (наглухо)
				</DenteButton>
			</div>

			<div className="flex flex-col gap-1.5 pt-1.5 border-t border-[var(--line)]" data-testid="guided-surgery-controls">
				<div className="flex items-center justify-between">
					<div className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
						<Compass size={14} className="text-[var(--primary-text)]" />
						<span>Навигационная хирургия (хирургический шаблон):</span>
					</div>
					<DenteCheckbox
						checked={Boolean(isGuidedSurgery)}
						onChange={(e) => onToggleGuidedSurgery?.(e.target.checked)}
						data-testid="checkbox-guided-surgery"
						label="По шаблону"
					/>
				</div>
				{Boolean(isGuidedSurgery) && (
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs pt-1">
						<div className="flex flex-col gap-1">
							<span className="text-[11px] font-semibold text-[var(--muted)]">Ø Втулки шаблона (мм):</span>
							<div className="flex items-center gap-1">
								{[4.0, 5.0, 5.5].map((s) => (
									<DenteButton
										key={s}
										variant="secondary"
										size="md"
										onClick={() => onSelectGuidedSleeveDiameter?.(s)}
										className={`flex-1 !px-1.5 min-w-[44px] [&>span]:overflow-visible text-xs font-bold rounded-xl ${
											guidedSleeveDiameterMm === s
												? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)] font-semibold"
												: ""
										}`}
										data-testid={`sleeve-diameter-${s}`}
									>
										Ø {s}
									</DenteButton>
								))}
							</div>
						</div>
						<div className="flex flex-col gap-1">
							<span className="text-[11px] font-semibold text-[var(--muted)]">Оффсет втулки (мм):</span>
							<div className="flex items-center gap-1">
								{[1.0, 2.0, 3.5].map((o) => (
									<DenteButton
										key={o}
										variant="secondary"
										size="md"
										onClick={() => onSelectGuidedSleeveOffset?.(o)}
										className={`flex-1 px-1 text-xs font-bold rounded-xl ${
											guidedSleeveOffsetMm === o
												? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)] font-semibold"
												: ""
										}`}
										data-testid={`sleeve-offset-${o}`}
									>
										+{o} мм
									</DenteButton>
								))}
							</div>
						</div>
						<div className="flex flex-col gap-1">
							<span className="text-[11px] font-semibold text-[var(--muted)]">ID шаблона / CAD-файла:</span>
							<DenteInput
								type="text"
								value={surgicalGuideTemplateId || ""}
								onChange={(e) => onChangeSurgicalGuideTemplateId?.(e.target.value)}
								placeholder="SG-2026-T46"
								className="rounded-xl bg-[var(--paper)] font-mono text-xs"
								data-testid="input-surgical-guide-template-id"
							/>
						</div>
					</div>
				)}
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-xs pt-0.5">
				<div className="p-1.5 rounded-lg bg-[var(--paper)] border border-[var(--line)]">
					<div className="text-[11px] text-[var(--muted)]">Артикул (REF)</div>
					<div className="font-mono font-bold">{catalogArticle || "—"}</div>
				</div>
				<div className="p-1.5 rounded-lg bg-[var(--paper)] border border-[var(--line)]">
					<label htmlFor="implant-lot-input" className="block text-[11px] text-[var(--muted)]">Партия (LOT)</label>
					{onChangeLotNumber ? (
						<DenteInput
							id="implant-lot-input"
							type="text"
							value={lotNumber}
							onChange={(e) => onChangeLotNumber(e.target.value)}
							placeholder="LOT-..."
							className="mt-0.5 rounded font-mono font-bold text-xs"
							data-testid="input-implant-lot"
						/>
					) : (
						<div className="font-mono font-bold">{lotNumber || "—"}</div>
					)}
				</div>
				<div className="p-1.5 rounded-lg bg-[var(--paper)] border border-[var(--line)]">
					<label htmlFor="implant-serial-input" className="block text-[11px] text-[var(--muted)]">Серийный номер (SN)</label>
					{onChangeSerialNumber ? (
						<DenteInput
							id="implant-serial-input"
							type="text"
							value={serialNumber}
							onChange={(e) => onChangeSerialNumber(e.target.value)}
							placeholder="SN-..."
							className="mt-0.5 rounded font-mono font-bold text-xs"
							data-testid="input-implant-serial"
						/>
					) : (
						<div className="font-mono font-bold">{serialNumber}</div>
					)}
				</div>
			</div>
		</div>
	);
};
