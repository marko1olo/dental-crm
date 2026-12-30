import React from "react";
import {
	Baby,
	Bone,
	Crown,
	HeartPulse,
	Sparkles,
	Stethoscope,
} from "lucide-react";
import {
	CLINICAL_SOAP_PRESETS,
	type ClinicalQuickPreset,
} from "../clinicalSoapPresets";
import { DenteButton } from "../../ui";
import {
	formatClinicalProtocolsLabel,
	getClinicalProtocolsCount,
} from "../clinicalCatalog/clinicalProtocolsCatalog";

interface ClinicalAllPresetsGridProps {
	readonly currentTooth: number | null;
	readonly onSelectPreset: (preset: ClinicalQuickPreset) => void;
	readonly onOpenProtocolsCatalog?: (() => void) | undefined;
}

export const ClinicalAllPresetsGrid: React.FC<ClinicalAllPresetsGridProps> = ({
	currentTooth,
	onSelectPreset,
	onOpenProtocolsCatalog,
}) => {
	const [activeCategory, setActiveCategory] = React.useState<string>("all");
	const catalogCount = getClinicalProtocolsCount();
	const registrySearchText =
		catalogCount > 0
			? `Полный поиск по федеральному реестру (${formatClinicalProtocolsLabel(catalogCount)}) — в `
			: "Полный поиск по федеральному реестру протоколов — в ";
	const registryLinkTitle =
		catalogCount > 0
			? `Открыть полный федеральный реестр клинических протоколов Минздрава РФ и СтАР (${formatClinicalProtocolsLabel(catalogCount)})`
			: "Открыть полный федеральный реестр клинических протоколов Минздрава РФ и СтАР";

	const filteredPresets = React.useMemo(() => {
		if (activeCategory === "all") return CLINICAL_SOAP_PRESETS;
		return CLINICAL_SOAP_PRESETS.filter((p) => p.category === activeCategory);
	}, [activeCategory]);

	return (
		<div className="space-y-2 pt-1 border-t border-[var(--border)]">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-1 p-1 rounded-xl bg-[var(--paper)] border border-[var(--border)] overflow-x-auto flex-nowrap">
					{[
						{ id: "all", label: "Все экспресс-шаблоны" },
						{ id: "pediatric", label: "Детские" },
						{ id: "therapy", label: "Терапия" },
						{ id: "surgery", label: "Хирургия" },
						{ id: "orthopedics", label: "Ортопедия" },
						{ id: "periodontology", label: "Пародонтология" },
						{ id: "hygiene", label: "Гигиена" },
					].map((cat) => (
						<DenteButton
							key={cat.id}
							type="button"
							variant={activeCategory === cat.id ? "primary" : "ghost"}
							size="sm"
							onClick={() => setActiveCategory(cat.id)}
							className={`max-md:min-h-[44px] sm:h-7 whitespace-nowrap ${
								activeCategory === cat.id
									? "shadow-xs"
									: "text-[var(--muted)] hover:text-[var(--ink)]"
							}`}
						>
							{cat.label}
						</DenteButton>
					))}
				</div>
				<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--muted)] flex-wrap">
					<span>
						Показано: {filteredPresets.length} из {CLINICAL_SOAP_PRESETS.length} экспресс-шаблонов
					</span>
					<span className="hidden sm:inline text-[var(--line)]">·</span>
					<span className="text-[11px] sm:text-xs">
						{registrySearchText}
						{onOpenProtocolsCatalog ? (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onOpenProtocolsCatalog}
								className="h-auto px-1 py-0 text-[var(--teal-text)] hover:underline hover:bg-transparent font-bold inline-flex underline decoration-dotted underline-offset-2"
								data-testid="btn-grid-link-protocols-catalog"
								title={registryLinkTitle}
							>
								Реестре Минздрава РФ
							</DenteButton>
						) : (
							<span className="font-bold text-[var(--teal-text)]">Реестре Минздрава РФ</span>
						)}
					</span>
				</div>
			</div>

			<div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 min-w-0">
				{filteredPresets.map((preset) => {
					const badgeTitle =
						preset.category !== "hygiene" && currentTooth
							? `${preset.shortBadge} ${currentTooth}`
							: preset.shortBadge;

					return (
						<DenteButton
							key={preset.id}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onSelectPreset(preset)}
							className="max-md:min-h-[48px] sm:h-8 px-3 sm:px-2.5 justify-between gap-2 min-w-0 bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)] hover:border-[var(--teal-border)]"
							title={`${preset.title} · МКБ-10: ${preset.icd10}${preset.service804n ? ` · Услуга: ${preset.service804n.title}` : ""}`}
							data-testid={`quick-preset-${preset.id}`}
						>
							<div className="flex items-center gap-1.5 min-w-0 truncate">
								{preset.category === "pediatric" && (
									<Baby size={14} className="shrink-0 text-[var(--ink-muted)]" />
								)}
								{preset.category === "therapy" && (
									<Stethoscope size={14} className="shrink-0 text-[var(--ink-muted)]" />
								)}
								{preset.category === "surgery" && (
									<Bone size={14} className="shrink-0 text-[var(--ink-muted)]" />
								)}
								{preset.category === "orthopedics" && (
									<Crown size={14} className="shrink-0 text-[var(--ink-muted)]" />
								)}
								{preset.category === "periodontology" && (
									<HeartPulse size={14} className="shrink-0 text-[var(--ink-muted)]" />
								)}
								{preset.category === "hygiene" && (
									<Sparkles size={14} className="shrink-0 text-[var(--ink-muted)]" />
								)}
								<span className="font-extrabold truncate text-[var(--ink)]">{badgeTitle}</span>
							</div>
							<span className="text-[10px] sm:text-[11px] font-mono px-1 py-0.2 rounded bg-[var(--paper)] text-[var(--muted)] border border-[var(--border)] shrink-0 font-bold">
								{preset.icd10}
							</span>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
