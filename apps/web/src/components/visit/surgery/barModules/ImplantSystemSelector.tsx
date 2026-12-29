import React, { useState } from "react";
import { Check } from "lucide-react";
import { DenteButton, DenteInput } from "../../../ui";
import type { StandardImplantationParams } from "../../../surgery/surgeryCatalogData";

export interface ImplantSystemSelectorProps {
	readonly implantBrand: string;
	readonly setImplantBrand: (b: string) => void;
	readonly onApplyPreset: (overrides?: Partial<StandardImplantationParams>) => void;
}

const EXTENDED_SYSTEMS = [
	{ id: "korean_conical_sla", short: "Конусная 11° SLA", brand: "Корейская конусная система 11° SLA", model: "SLA" },
	{ id: "premium_active_cone", short: "Активный конус", brand: "Премиальная конусная система активного типа", model: "Active" },
	{ id: "cortical_microthread", short: "Кортикальная", brand: "Кортикальная система с микрорезьбой", model: "Microthread" },
	{ id: "conical_platform_switch", short: "С переключением", brand: "Система с конусным переключением платформ", model: "Platform Switch" },
] as const;

export const ImplantSystemSelector: React.FC<ImplantSystemSelectorProps> = ({
	implantBrand,
	setImplantBrand,
	onApplyPreset,
}) => {
	const [isCustomBrandOpen, setIsCustomBrandOpen] = useState(false);
	const [customBrandName, setCustomBrandName] = useState("");

	const handleCustomBrandSubmit = () => {
		const trimmed = customBrandName.trim();
		if (!trimmed) return;
		setImplantBrand(trimmed);
		onApplyPreset({ brand: trimmed, model: "Custom" });
		setIsCustomBrandOpen(false);
	};

	return (
		<div className="space-y-1" data-testid="implant-system-section">
			<div className="flex items-center justify-between">
				<span className="text-[11px] font-bold text-[var(--muted)]">Система:</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsCustomBrandOpen(!isCustomBrandOpen)}
					className="h-6 px-1.5 text-[10px] text-[var(--primary-text)] font-bold hover:underline"
					data-testid="btn-toggle-custom-brand"
				>
					{isCustomBrandOpen ? "Закрыть" : "Своя система"}
				</DenteButton>
			</div>

			{isCustomBrandOpen ? (
				<div className="flex items-center gap-1">
					<DenteInput
						type="text"
						value={customBrandName}
						onChange={(e) => setCustomBrandName(e.target.value)}
						onKeyDown={(e) => e.key === "Enter" && handleCustomBrandSubmit()}
						placeholder="Название системы..."
						containerClassName="flex-1 min-w-0"
						className="min-h-[38px] text-xs"
						data-testid="input-custom-brand-name"
					/>
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						onClick={handleCustomBrandSubmit}
						className="min-h-[38px] px-2.5"
						data-testid="btn-apply-custom-brand"
						aria-label="Применить свою систему имплантатов"
					>
						<Check className="w-3.5 h-3.5 shrink-0" />
					</DenteButton>
				</div>
			) : (
				<div className="flex items-center gap-1 flex-wrap">
					{implantBrand.trim().length > 0 &&
					!EXTENDED_SYSTEMS.some((s) => implantBrand === s.brand || implantBrand === s.id) ? (
						<DenteButton
							type="button"
							variant="secondary"
							aria-pressed={true}
							size="sm"
							title={implantBrand}
							onClick={() => onApplyPreset({ brand: implantBrand })}
							className="max-md:min-h-[44px] border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)]"
							data-testid="btn-implant-system-clinic-default"
						>
							{implantBrand}
						</DenteButton>
					) : null}
					{EXTENDED_SYSTEMS.map((s) => {
						const isSelected = implantBrand === s.brand || implantBrand === s.id;
						return (
							<DenteButton
								key={s.id}
								type="button"
								variant="secondary"
								aria-pressed={isSelected}
								size="sm"
								title={s.brand}
								onClick={() => onApplyPreset({ brand: s.brand, model: s.model })}
								className={`max-md:min-h-[44px] ${isSelected ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)]" : ""}`}
								data-testid={`btn-implant-system-${s.id}`}
							>
								{s.short}
							</DenteButton>
						);
					})}
				</div>
			)}
		</div>
	);
};
