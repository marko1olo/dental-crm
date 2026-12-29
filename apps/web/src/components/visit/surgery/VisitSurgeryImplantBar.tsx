import React from "react";
import { Sparkles, Zap } from "lucide-react";
import type { StandardImplantationParams } from "../../surgery/surgeryCatalogData";
import { ImplantSystemSelector } from "./barModules/ImplantSystemSelector";
import { ImplantParametersGrid } from "./barModules/ImplantParametersGrid";
import { DenteButton, DenteInput } from "../../ui";

export interface VisitSurgeryImplantBarProps {
	readonly implantBrand: string;
	readonly setImplantBrand: (b: string) => void;
	readonly implantDiameter: number;
	readonly setImplantDiameter: (d: number) => void;
	readonly implantLength: number;
	readonly setImplantLength: (l: number) => void;
	readonly implantTorque: number;
	readonly setImplantTorque: (t: number) => void;
	readonly implantIsq: number;
	readonly setImplantIsq: (i: number) => void;
	readonly implantCap: "fdm" | "plug" | "";
	readonly setImplantCap: (c: "fdm" | "plug" | "") => void;
	readonly implantSuture: string;
	readonly setImplantSuture: (s: string) => void;
	readonly onApplyPreset: (overrides?: Partial<StandardImplantationParams>) => void;
	readonly defaultSuture?: string | undefined;
}

const IMPLANT_SUTURE_OPTIONS = [
	{ label: "Полипропилен 4-0 (монофиламент)", short: "Полипропилен 4-0", id: "polypropylene_4-0" },
	{ label: "Полигликолид / ПГА 4-0 (плетёный)", short: "ПГА 4-0 (плетёный)", id: "pga_4-0" },
	{ label: "Шёлк 3-0", short: "Шёлк 3-0", id: "silk_3-0" },
	{ label: "Полиамид 5-0", short: "Полиамид 5-0", id: "polyamide_5-0" },
] as const;

export const VisitSurgeryImplantBar: React.FC<VisitSurgeryImplantBarProps> = ({
	implantBrand,
	setImplantBrand,
	implantDiameter,
	setImplantDiameter,
	implantLength,
	setImplantLength,
	implantTorque,
	setImplantTorque,
	implantIsq,
	setImplantIsq,
	implantCap,
	setImplantCap,
	implantSuture,
	setImplantSuture,
	onApplyPreset,
	defaultSuture,
}) => {
	const trimmedDefaultSuture = defaultSuture?.trim() || "";
	const hasCustomSutureChip =
		trimmedDefaultSuture.length > 0 &&
		!IMPLANT_SUTURE_OPTIONS.some(
			(s) =>
				trimmedDefaultSuture === s.label ||
				trimmedDefaultSuture === s.short ||
				trimmedDefaultSuture.includes(s.short),
		);
	return (
		<div
			className="p-3.5 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-3"
			data-testid="visit-surgery-implant-bar"
		>
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-1.5 text-xs font-bold text-[var(--primary-text)]">
					<Sparkles size={15} />
					<span>Пресет имплантации:</span>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => onApplyPreset()}
					className="max-md:min-h-[44px]"
					data-testid="btn-preset-standard-implant-tab"
					title="Стандартный протокол: установка дентального имплантата с ФДМ"
					leftIcon={<Zap className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Стандартная имплантация с ФДМ</span>
				</DenteButton>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2 text-xs">
				<ImplantSystemSelector
					implantBrand={implantBrand}
					setImplantBrand={setImplantBrand}
					onApplyPreset={onApplyPreset}
				/>
				<ImplantParametersGrid
					implantDiameter={implantDiameter}
					implantLength={implantLength}
					implantTorque={implantTorque}
					implantCap={implantCap}
					onApplyPreset={onApplyPreset}
					defaultSuture={trimmedDefaultSuture || undefined}
				/>
			</div>

			{/* Индивидуальная настройка стабильности ISQ и шовного материала */}
			<div className="pt-2 border-t border-[var(--line)] grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
				<div className="flex items-center gap-2 flex-wrap">
					<span className="text-[11px] font-bold text-[var(--muted)] shrink-0">Стабильность ISQ (55–85):</span>
					<div className="flex items-center gap-1">
						<DenteInput
							type="number"
							min={55}
							max={85}
							value={implantIsq > 0 ? implantIsq : ""}
							placeholder="72"
							onChange={(e) => {
								const raw = e.target.value.trim();
								if (!raw) {
									setImplantIsq(0);
									return;
								}
								const val = Number(raw);
								if (Number.isFinite(val)) setImplantIsq(val);
							}}
							containerClassName="!w-16 shrink-0"
							className="!h-8 !px-2 font-mono text-xs font-bold text-center"
							data-testid="input-implant-isq"
							title="Коэффициент первичной стабильности имплантата ISQ (шкала Остелл 55–85)"
						/>
						{[65, 72, 75, 80].map((presetIsq) => (
							<DenteButton
								key={presetIsq}
								type="button"
								variant={implantIsq === presetIsq ? "primary" : "secondary"}
								size="sm"
								onClick={() => setImplantIsq(presetIsq)}
								className="font-mono"
								data-testid={`btn-preset-isq-${presetIsq}`}
							>
								{presetIsq}
							</DenteButton>
						))}
					</div>
				</div>

				<div className="flex items-center gap-2 flex-wrap">
					<span className="text-[11px] font-bold text-[var(--muted)] shrink-0">Шовный материал:</span>
					<div className="flex items-center gap-1 flex-wrap">
						{hasCustomSutureChip ? (
							<DenteButton
								type="button"
								variant="secondary"
								aria-pressed={implantSuture === trimmedDefaultSuture}
								size="sm"
								onClick={() => setImplantSuture(trimmedDefaultSuture)}
								className={
									implantSuture === trimmedDefaultSuture
										? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)]"
										: ""
								}
								data-testid="btn-suture-clinic-default"
							>
								{trimmedDefaultSuture}
							</DenteButton>
						) : null}
						{IMPLANT_SUTURE_OPTIONS.map((s) => {
							const isSelected = Boolean(
								implantSuture === s.label ||
									implantSuture === s.short ||
									(implantSuture && implantSuture.includes(s.short)),
							);
							return (
								<DenteButton
									key={s.id}
									type="button"
									variant="secondary"
									aria-pressed={isSelected}
									size="sm"
									onClick={() => setImplantSuture(s.label)}
									className={isSelected ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)]" : ""}
									data-testid={`btn-suture-${s.id}`}
								>
									{s.short}
								</DenteButton>
							);
						})}
					</div>
				</div>
			</div>
		</div>
	);
};

export default VisitSurgeryImplantBar;
