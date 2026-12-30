import { ChevronDown, ChevronUp, Layers } from "lucide-react";
import React, { useState } from "react";
import {
	getAllWarrantyPresets,
	STAR_COMPOSITE_QUICK_PRESET,
	STAR_EMAX_QUICK_PRESET,
	STAR_ZIRCONIA_QUICK_PRESET,
	STAR_IMPLANT_QUICK_PRESET,
	type StarQuickPreset,
	type WarrantyCategory,
	type WarrantyPreset,
} from "../../warrantyPresets.js";
import { DenteButton } from "../../../ui";

export interface WarrantyCategoryPresetsBarProps {
	activeCategory: WarrantyCategory;
	currentWorkTitle: string;
	onApplyStarQuickPreset: (qp: StarQuickPreset) => void;
	onSelectCategory: (cat: WarrantyCategory) => void;
}

function formatServiceLifeYearsRu(months: number): string {
	const years = Math.max(1, Math.round(months / 12));
	const lastTwo = years % 100;
	const lastOne = years % 10;
	if (lastTwo >= 11 && lastTwo <= 19) return `${years} лет`;
	if (lastOne === 1) return `${years} год`;
	if (lastOne >= 2 && lastOne <= 4) return `${years} года`;
	return `${years} лет`;
}

function formatWarrantyDurationRu(months: number): string {
	if (months > 0 && months % 12 === 0) {
		return formatServiceLifeYearsRu(months);
	}
	return `${months} мес.`;
}

const getCategoryLabel = (preset: WarrantyPreset): { tag: string; title: string } => {
	switch (preset.category) {
		case "removable_prosthesis":
			return { tag: "Ортопедия", title: "Съемные протезы" };
		case "endodontic_treatment":
			return { tag: "Терапия", title: "Эндодонтия (Каналы)" };
		case "orthodontic_aligners":
			return { tag: "Ортодонтия", title: "Элайнеры и брекеты" };
		case "periodontal_splinting":
			return { tag: "Пародонтология", title: "Шинирование зубов" };
		case "temporary_prosthesis":
			return { tag: "Ортопедия", title: "Временные коронки" };
		default:
			return { tag: "Стоматология", title: preset.shortTitle };
	}
};

export const WarrantyCategoryPresetsBar: React.FC<WarrantyCategoryPresetsBarProps> = ({
	activeCategory,
	currentWorkTitle,
	onApplyStarQuickPreset,
	onSelectCategory,
}) => {
	const compositeQp = STAR_COMPOSITE_QUICK_PRESET;
	const emaxQp = STAR_EMAX_QUICK_PRESET;
	const zirconiaQp = STAR_ZIRCONIA_QUICK_PRESET;
	const implantQp = STAR_IMPLANT_QUICK_PRESET;

	const otherPresets = getAllWarrantyPresets().filter(
		(p) =>
			p.category !== "composite_restoration" &&
			p.category !== "ceramic_crown_veneer" &&
			p.category !== "implant_fixture",
	);

	const [showMobilePresets, setShowMobilePresets] = useState(false);

	const cardBtnClass = (active: boolean) =>
		`warranty-unified-card !h-auto !p-3 !flex-col !items-start !justify-between !text-left whitespace-normal [&>span]:flex [&>span]:flex-col [&>span]:items-stretch [&>span]:gap-1.5 [&>span]:whitespace-normal [&>span]:overflow-visible [&>span]:w-full ${
			active ? "active border-[var(--primary)] bg-[var(--paper-soft)] shadow-xs" : ""
		}`;

	const presetsCount =
		(compositeQp ? 1 : 0) +
		(emaxQp ? 1 : 0) +
		(zirconiaQp ? 1 : 0) +
		(implantQp ? 1 : 0) +
		otherPresets.length;

	return (
		<div className="warranty-card-section">
			<div className="warranty-section-header">
				<h4>
					<Layers className="w-4 h-4 shrink-0" strokeWidth={1.75} />
					2. Категория и регламент:
				</h4>
			</div>

			<div className="md:hidden mb-1">
				<DenteButton
					variant="secondary"
					size="sm"
					className="w-full justify-between max-md:min-h-[44px]"
					onClick={() => setShowMobilePresets((prev) => !prev)}
					rightIcon={showMobilePresets ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
				>
					{showMobilePresets ? "Скрыть регламенты" : `Выбрать регламент (${presetsCount})`}
				</DenteButton>
			</div>

			<div className={`${showMobilePresets ? "grid" : "hidden md:grid"} warranty-presets-unified-grid`}>
				{compositeQp && (
					<DenteButton
						variant="secondary"
						size="md"
						className={cardBtnClass(activeCategory === "composite_restoration")}
						onClick={() => {
							onSelectCategory("composite_restoration");
							onApplyStarQuickPreset(compositeQp);
						}}
						title="Пломба из светоотверждаемого композита • 1 год гарантии"
					>
						<div className="card-top">
							<span className="card-tag">Терапия</span>
							<strong className="card-title">{compositeQp.title}</strong>
						</div>
						<div className="card-meta">
							<span>Гарантия: <strong>1 год (12 мес.)</strong></span>
							<span>Срок службы: 3 года</span>
						</div>
					</DenteButton>
				)}

				{emaxQp && (
					<DenteButton
						variant="secondary"
						size="md"
						className={cardBtnClass(
							activeCategory === "ceramic_crown_veneer" &&
								(currentWorkTitle.includes("Стеклокерамик") || currentWorkTitle.includes("дисиликат")),
						)}
						onClick={() => {
							onSelectCategory("ceramic_crown_veneer");
							onApplyStarQuickPreset(emaxQp);
						}}
						title="Коронка или винир из стеклокерамики (дисиликат лития) • 2 года гарантии"
					>
						<div className="card-top">
							<span className="card-tag">Ортопедия</span>
							<strong className="card-title">{emaxQp.title}</strong>
						</div>
						<div className="card-meta">
							<span>Гарантия: <strong>2 года (24 мес.)</strong></span>
							<span>Срок службы: 10 лет</span>
						</div>
					</DenteButton>
				)}

				{zirconiaQp && (
					<DenteButton
						variant="secondary"
						size="md"
						className={cardBtnClass(activeCategory === "ceramic_crown_veneer" && currentWorkTitle.includes("циркони"))}
						onClick={() => {
							onSelectCategory("ceramic_crown_veneer");
							onApplyStarQuickPreset(zirconiaQp);
						}}
						title="Коронка из многослойного диоксида циркония • 3 года гарантии"
					>
						<div className="card-top">
							<span className="card-tag">Ортопедия</span>
							<strong className="card-title">{zirconiaQp.title}</strong>
						</div>
						<div className="card-meta">
							<span>Гарантия: <strong>3 года (36 мес.)</strong></span>
							<span>Срок службы: 15 лет</span>
						</div>
					</DenteButton>
				)}

				{implantQp && (
					<DenteButton
						variant="secondary"
						size="md"
						className={cardBtnClass(activeCategory === "implant_fixture")}
						onClick={() => {
							onSelectCategory("implant_fixture");
							onApplyStarQuickPreset(implantQp);
						}}
						title="Дентальный имплантат и остеоинтеграция • Гарантия по договору"
					>
						<div className="card-top">
							<span className="card-tag highlight">Хирургия</span>
							<strong className="card-title">{implantQp.title}</strong>
						</div>
						<div className="card-meta">
							<span>Гарантия: <strong>{formatWarrantyDurationRu(implantQp.warrantyMonths)} (клиника)</strong></span>
							<span className="text-[var(--primary-text)] font-semibold">По договору</span>
						</div>
					</DenteButton>
				)}

				{otherPresets.map((preset) => {
					const isSel = activeCategory === preset.category;
					const { tag, title } = getCategoryLabel(preset);
					return (
						<DenteButton
							key={preset.category}
							variant="secondary"
							size="md"
							className={cardBtnClass(isSel)}
							onClick={() => onSelectCategory(preset.category)}
							title={preset.description}
						>
							<div className="card-top">
								<span className="card-tag">{tag}</span>
								<strong className="card-title">{title}</strong>
							</div>
							<div className="card-meta">
								<span>Гарантия: <strong>{preset.baseWarrantyMonths} мес.</strong></span>
								<span>
									{preset.baseServiceLifeMonths < 12
										? "Временная"
										: `Срок службы: ${formatServiceLifeYearsRu(preset.baseServiceLifeMonths)}`}
								</span>
							</div>
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
