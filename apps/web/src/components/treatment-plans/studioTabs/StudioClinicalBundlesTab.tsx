/**
 * StudioClinicalBundlesTab.tsx — Встроенный таб клинических пакетов в студии планов лечения.
 * Мандаты 8b, 8e: Интеграция готовых клинических пакетов прямо в студию без оторванных модалок-сирот.
 */

import React, { useState, useMemo } from "react";
import { Package, Plus, Check, ChevronDown, ChevronUp, Sparkles } from "lucide-react";
import { CLINICAL_BUNDLES, type ClinicalBundleDefinition, type ClinicalBundleCategory } from "../bundlesEngine";
import { formatRubles } from "../treatmentPlanTypes";
import { DenteButton } from "../../ui/DenteButton";

export interface StudioClinicalBundlesTabProps {
	readonly onAddBundleToStages: (bundle: ClinicalBundleDefinition, toothNumber?: number) => void;
	readonly selectedToothNumber?: number;
}

export function sanitizeClinicalBundleCopy(text: string): string {
	return text
		.replace(/\bEstelite\s+Sigma\s+Quick\b/gi, "светоотверждаемый нанокомпозит")
		.replace(/\bEstelite\b/gi, "нанокомпозит")
		.replace(/воздушно-абразивная\s+полировка\s+Air-?Flow/gi, "воздушно-абразивная полировка")
		.replace(/Воздушно-абразивная\s+обработка\s+Air-?Flow/gi, "Воздушно-абразивная обработка")
		.replace(/\bAir-?Flow\b/gi, "воздушно-абразивная чистка")
		.replace(/боров\s+Lindemann/gi, "хирургическим бором")
		.replace(/бором\s+Lindemann/gi, "хирургическим бором")
		.replace(/\bLindemann\b/gi, "хирургический бор")
		.replace(/швы\s+Vicryl/gi, "рассасывающиеся швы")
		.replace(/\bVicryl\b/gi, "рассасывающийся шовный материал")
		.replace(/альвожиль/gi, "антисептическая паста")
		.replace(/\bAlvogyl\b/gi, "антисептическая паста")
		.replace(/\bOsstem\s*(?:TS-?III)?\s*\/\s*Dentium\b/gi, "титановый имплантат")
		.replace(/\b(?:Osstem|Dentium|Ethicon|Ubistesin|Ultracain|Hu-Friedy|Clinpro|Cleanic|Sanctuary|ProTaper|OptraGate|Vita|Duceram|Wirobond|Elite HD\+|Ultrapak|ViscoStat|Prolene|Septodont|BeeFill|AH Plus)\b/gi, "")
		.replace(/\bNiTi[\s-]+мехобработка/gi, "машинная обработка каналов")
		.replace(/\bNiTi\b/gi, "никель-титановый")
		.replace(/\s{2,}/g, " ")
		.replace(/\s+\)/g, ")")
		.trim();
}

function formatConciseBundleTitle(cleanTitle: string): string {
	return cleanTitle
		.replace(/^Пакет:\s*/i, "")
		.replace(/\s*\([^)]*\)\s*$/g, "")
		.trim();
}

const CATEGORY_LABELS: Record<string, string> = {
	all: "Все пакеты",
	therapy: "Терапия",
	surgery: "Хирургия",
	hygiene: "Гигиена",
	orthopedics: "Ортопедия",
	periodontics: "Пародонтология",
	prevention: "Профилактика",
	implantation: "Имплантация",
	implantology: "Имплантация",
};

const formatProceduresCount = (n: number) => {
	const mod10 = n % 10;
	const mod100 = n % 100;
	if (mod100 >= 11 && mod100 <= 19) return `${n} процедур`;
	if (mod10 === 1) return `${n} процедура`;
	if (mod10 >= 2 && mod10 <= 4) return `${n} процедуры`;
	return `${n} процедур`;
};

const formatVisitsCount = (n: number) => {
	const mod10 = n % 10;
	const mod100 = n % 100;
	if (mod100 >= 11 && mod100 <= 19) return `${n} визитов`;
	if (mod10 === 1) return `${n} визит`;
	if (mod10 >= 2 && mod10 <= 4) return `${n} визита`;
	return `${n} визитов`;
};

export const StudioClinicalBundlesTab: React.FC<StudioClinicalBundlesTabProps> = ({
	onAddBundleToStages,
	selectedToothNumber: initialTooth,
}) => {
	const [activeCategory, setActiveCategory] = useState<ClinicalBundleCategory | "all">("all");
	const [selectedTooth, setSelectedTooth] = useState<number | undefined>(initialTooth);
	const [expandedBundleIds, setExpandedBundleIds] = useState<Record<string, boolean>>({});
	const [recentlyAddedId, setRecentlyAddedId] = useState<string | null>(null);
	const [showAllBundles, setShowAllBundles] = useState<boolean>(false);

	const filteredBundles = useMemo(() => {
		if (activeCategory === "all") return CLINICAL_BUNDLES;
		return CLINICAL_BUNDLES.filter((b) => b.category === activeCategory);
	}, [activeCategory]);

	const visibleBundles = useMemo(
		() => (showAllBundles ? filteredBundles : filteredBundles.slice(0, 6)),
		[filteredBundles, showAllBundles],
	);

	const handleAdd = (bundle: ClinicalBundleDefinition) => {
		onAddBundleToStages(bundle, selectedTooth);
		setRecentlyAddedId(bundle.id);
		setTimeout(() => setRecentlyAddedId(null), 2500);
	};

	const toggleExpand = (id: string) => {
		setExpandedBundleIds((prev) => ({ ...prev, [id]: !prev[id] }));
	};

	return (
		<div className="space-y-2.5 pb-3" data-testid="studio-clinical-bundles-tab">
			{/* Панель фильтров категорий и зуба FDI */}
			<div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 p-2.5 bg-[var(--paper-soft)] border border-[var(--line)] rounded-xl">
				<div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
					{(["all", "therapy", "hygiene", "surgery", "orthopedics"] as const).map((cat) => (
						<DenteButton
							key={cat}
							variant="secondary"
							size="sm"
							onClick={() => setActiveCategory(cat)}
							className={`shrink-0 ${
								activeCategory === cat
									? "!bg-[var(--primary-soft)] !text-[var(--accent-text)] !border-[var(--primary)]/40"
									: "!bg-[var(--paper)]"
							}`}
						>
							{CATEGORY_LABELS[cat]}
						</DenteButton>
					))}
				</div>

				<div className="flex items-center gap-2 shrink-0">
					<label htmlFor="bundle-tooth-input" className="text-xs text-[var(--muted)] font-semibold whitespace-nowrap">
						Привязать к зубу:
					</label>
					<input
						id="bundle-tooth-input"
						type="number"
						min={11}
						max={48}
						placeholder="№ 11–48"
						value={selectedTooth || ""}
						onChange={(e) => {
							const val = parseInt(e.target.value, 10);
							setSelectedTooth(isNaN(val) ? undefined : val);
						}}
						className="w-24 h-9 px-2.5 text-xs font-bold bg-[var(--paper)] border border-[var(--line)] rounded-lg text-center text-[var(--ink)] focus:outline-none focus:ring-1 focus:ring-[var(--teal,#0d9488)]"
					/>
				</div>
			</div>

			{/* Уведомление об успешном добавлении */}
			{recentlyAddedId && (
				<div className="p-3 rounded-xl bg-[var(--teal-soft,rgba(13,148,136,0.12))] border border-[var(--teal,#0d9488)] text-[var(--teal,#0d9488)] text-xs font-bold flex items-center gap-2 animate-in fade-in">
					<Sparkles className="w-4 h-4 shrink-0" />
					<span>Пакет успешно добавлен в этапы плана лечения!</span>
				</div>
			)}

			{/* Сетка карточек клинических пакетов */}
			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
				{visibleBundles.map((bundle) => {
					const isExpanded = Boolean(expandedBundleIds[bundle.id]);
					const isRecent = recentlyAddedId === bundle.id;
					const categoryTitle = CATEGORY_LABELS[bundle.category] || bundle.categoryLabel || "Комплекс";
					return (
						<div
							key={bundle.id}
							className={`flex flex-col p-3 rounded-xl border transition-all ${
								isRecent
									? "border-[var(--teal,#0d9488)] bg-[var(--teal-soft,rgba(13,148,136,0.06))] shadow-sm"
									: "border-[var(--line)] bg-[var(--paper)] hover:border-[var(--line-strong,#94a3b8)]"
							}`}
							data-testid={`bundle-card-${bundle.id}`}
						>
							<div className="flex items-start justify-between gap-2">
								<div className="flex items-start gap-2 min-w-0">
									<div className="w-8 h-8 rounded-lg bg-[var(--teal-soft,rgba(13,148,136,0.12))] text-[var(--teal,#0d9488)] flex items-center justify-center shrink-0">
										<Package className="w-4 h-4" />
									</div>
									<div className="min-w-0">
										{(() => {
											const cleanTitle = sanitizeClinicalBundleCopy(bundle.title);
											const conciseTitle = formatConciseBundleTitle(cleanTitle);
											return (
												<h4 className="text-xs sm:text-sm font-bold text-[var(--ink)] leading-snug m-0" title={cleanTitle}>
													{conciseTitle}
													{conciseTitle !== cleanTitle && <span className="sr-only"> ({cleanTitle})</span>}
												</h4>
											);
										})()}
										<span className="text-xs text-[var(--muted)]">{categoryTitle} · {formatProceduresCount(bundle.items.length)}</span>
									</div>
								</div>
								<div className="text-right shrink-0">
									<div className="text-xs sm:text-sm font-bold text-[var(--ink)]">{formatRubles(bundle.totalRub || 0)}</div>
									<div className="text-xs text-[var(--muted)]">{formatVisitsCount(bundle.estimatedVisits ?? 1)}</div>
								</div>
							</div>

							<p className="text-xs text-[var(--muted)] mt-1.5 mb-2 leading-snug">
								{sanitizeClinicalBundleCopy(bundle.description)}
							</p>

							{/* Раскрываемый список процедур */}
							{isExpanded && (
								<div className="mt-1 mb-3 pt-2 border-t border-[var(--line-subtle)] space-y-1.5 text-xs">
									{bundle.items.map((item) => (
										<div key={item.id} className="flex items-center justify-between gap-2 text-[11px]">
											<span className="text-[var(--ink)] line-clamp-1">· {sanitizeClinicalBundleCopy(item.name)}</span>
											<span className="font-semibold text-[var(--muted)] shrink-0">{formatRubles(item.priceRub || item.unitPriceRub || 0)}</span>
										</div>
									))}
								</div>
							)}

							<div className="mt-auto pt-2 flex items-center justify-between gap-2 border-t border-[var(--line-subtle)]">
								<DenteButton
									variant="ghost"
									size="sm"
									onClick={() => toggleExpand(bundle.id)}
									rightIcon={isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
									className="!px-1 text-xs text-[var(--muted)] hover:text-[var(--ink)]"
								>
									{isExpanded ? "Скрыть состав" : "Состав пакета"}
								</DenteButton>

								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => handleAdd(bundle)}
									leftIcon={isRecent ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5 text-[var(--primary)]" />}
									className={
										isRecent
											? "!bg-[var(--primary-soft)] !text-[var(--accent-text)] !border-[var(--primary)]/40 font-bold"
											: "font-bold"
									}
								>
									{isRecent ? "Добавлено" : "Включить в план"}
								</DenteButton>
							</div>
						</div>
					);
				})}
			</div>

			{filteredBundles.length > 6 && (
				<div className="flex justify-center pt-1">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setShowAllBundles((prev) => !prev)}
					>
						{showAllBundles ? "Свернуть список" : `Показать все пакеты (${filteredBundles.length})`}
					</DenteButton>
				</div>
			)}
		</div>
	);
};

export default StudioClinicalBundlesTab;
