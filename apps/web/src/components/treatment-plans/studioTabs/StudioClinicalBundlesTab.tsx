/**
 * StudioClinicalBundlesTab.tsx — Встроенный таб клинических пакетов в студии планов лечения.
 * Мандаты 8b, 8e: Интеграция готовых клинических пакетов прямо в студию без оторванных модалок-сирот.
 */

import React, { useState, useMemo } from "react";
import { Package, Plus, Check, ChevronDown, ChevronUp, Sparkles } from "lucide-react";
import { kopecksToRubles, rublesToKopecks, sumKopecks } from "@dental/shared";
import { formatPlural } from "@dental/shared/intl";
import type { EffectiveClinicMaterialStack } from "@dental/shared/settings";
import {
	CLINICAL_BUNDLES,
	stripBundleTitlePrefix,
	type ClinicalBundleDefinition,
	type ClinicalBundleCategory,
} from "../bundlesEngine";
import {
	type CatalogServiceLookupItem,
	matchCatalogService,
} from "../treatmentPlanPricingEngine";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import {
	getPreferredImplantBrandFromStack,
	useEffectiveMaterialStack,
} from "../../../hooks/useEffectiveMaterialStack";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { formatRubles } from "../treatmentPlanTypes";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";

export interface StudioClinicalBundlesTabProps {
	readonly onAddBundleToStages: (bundle: ClinicalBundleDefinition, toothNumber?: number) => void;
	readonly selectedToothNumber?: number;
	readonly organizationId?: string | undefined;
	readonly branchId?: string | null | undefined;
	readonly materialStack?: EffectiveClinicMaterialStack | undefined;
	readonly catalogPricelist?: readonly CatalogServiceLookupItem[] | undefined;
	readonly isDemoMode?: boolean | undefined;
}

export interface ResolvedBundleItemPrice {
	readonly priceRub: number | null;
	readonly fromCatalog: boolean;
	readonly requiresManualPricing: boolean;
}

export interface ResolvedBundlePriceSummary {
	readonly isDemo: boolean;
	readonly totalRub: number | null;
	readonly matchedCount: number;
	readonly missingCount: number;
	readonly matchedTotalRub: number;
	readonly hasCompleteCatalogPrice: boolean;
	readonly itemPrices: Readonly<Record<string, ResolvedBundleItemPrice>>;
}

export function resolveBundleDisplayPricing(
	bundle: ClinicalBundleDefinition,
	catalogPricelist: readonly CatalogServiceLookupItem[] | undefined,
	explicitDemoMode?: boolean | undefined,
): ResolvedBundlePriceSummary {
	const isDemo = isDemoShowcaseMode(explicitDemoMode);
	const hasCatalog = Boolean(catalogPricelist && catalogPricelist.length > 0);
	const itemPrices: Record<string, ResolvedBundleItemPrice> = {};
	const matchedKopecks: number[] = [];
	let matchedCount = 0;
	let missingCount = 0;

	for (const it of bundle.items) {
		if (!hasCatalog) {
			if (isDemo) {
				const demoPrice = it.priceRub ?? it.unitPriceRub ?? it.defaultPriceRub ?? 0;
				itemPrices[it.id] = { priceRub: demoPrice, fromCatalog: false, requiresManualPricing: false };
				matchedKopecks.push(rublesToKopecks(demoPrice));
			} else {
				itemPrices[it.id] = { priceRub: null, fromCatalog: false, requiresManualPricing: true };
				missingCount += 1;
			}
			continue;
		}

		const code = (it.serviceCode || it.code804n || "").trim();
		const keywords = [it.name, ...(code ? [code] : [])];
		const matched = matchCatalogService(
			catalogPricelist,
			it.category,
			keywords,
			it.defaultPriceRub,
			code || undefined,
			{
				isDemoMode: isDemo,
				...(code ? { serviceCode: code } : {}),
			},
		);

		if (matched.fromCatalog) {
			itemPrices[it.id] = { priceRub: matched.priceRub, fromCatalog: true, requiresManualPricing: false };
			matchedKopecks.push(rublesToKopecks(matched.priceRub));
			matchedCount += 1;
		} else if (isDemo) {
			const demoPrice = matched.priceRub;
			itemPrices[it.id] = { priceRub: demoPrice, fromCatalog: false, requiresManualPricing: false };
			matchedKopecks.push(rublesToKopecks(demoPrice));
		} else {
			itemPrices[it.id] = { priceRub: null, fromCatalog: false, requiresManualPricing: true };
			missingCount += 1;
		}
	}

	const matchedTotalRub = matchedKopecks.length > 0 ? kopecksToRubles(sumKopecks(matchedKopecks)) : 0;
	if (isDemo) {
		const fallbackDemoTotal = bundle.totalRub ?? bundle.totalPriceRub ?? matchedTotalRub;
		return {
			isDemo: true,
			totalRub: matchedKopecks.length > 0 ? matchedTotalRub : fallbackDemoTotal,
			matchedCount,
			missingCount: 0,
			matchedTotalRub,
			hasCompleteCatalogPrice: bundle.items.length > 0 && matchedCount === bundle.items.length,
			itemPrices,
		};
	}

	const hasCompleteCatalogPrice =
		bundle.items.length > 0 && missingCount === 0 && matchedCount === bundle.items.length;
	return {
		isDemo: false,
		totalRub: hasCompleteCatalogPrice ? matchedTotalRub : null,
		matchedCount,
		missingCount,
		matchedTotalRub,
		hasCompleteCatalogPrice,
		itemPrices,
	};
}

function uniqueNonEmptyStrings(values: readonly (string | null | undefined)[]): string[] {
	const seen = new Set<string>();
	const result: string[] = [];
	for (const raw of values) {
		if (typeof raw !== "string") continue;
		const trimmed = raw.trim();
		if (!trimmed || seen.has(trimmed)) continue;
		seen.add(trimmed);
		result.push(trimmed);
	}
	return result;
}

/**
 * Подбирает релевантные материалы из стека клиники под категорию пакета.
 * При пустом стеке возвращает `null` (0px шума и 0 коммерческих брендов).
 */
export function getBundleMaterialStackHint(
	bundle: Pick<ClinicalBundleDefinition, "category">,
	stack: EffectiveClinicMaterialStack | null | undefined,
): string | null {
	if (!stack || !stack.hasAnyValue) return null;
	const preferredImplant = getPreferredImplantBrandFromStack(stack);
	let parts: string[] = [];
	if (bundle.category === "surgery" || bundle.category === "implantation" || bundle.category === "implantology") {
		parts = uniqueNonEmptyStrings([preferredImplant, stack.sutures, stack.boneGraft, stack.barrierMembrane]);
	} else if (bundle.category === "periodontics") {
		parts = uniqueNonEmptyStrings([stack.sutures, stack.boneGraft, stack.barrierMembrane, stack.hygieneMethod]);
	} else if (bundle.category === "therapy") {
		parts = uniqueNonEmptyStrings([stack.composite, stack.adhesive, stack.endoFilesAndSealer, stack.anesthesia]);
	} else if (bundle.category === "orthopedics") {
		parts = uniqueNonEmptyStrings([stack.ceramicsLab]);
	} else if (bundle.category === "hygiene" || bundle.category === "prevention") {
		parts = uniqueNonEmptyStrings([stack.hygieneMethod]);
	}
	return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * Возвращает копию пакета с подставленными материалами из стека клиники
 * (без мутации `CLINICAL_BUNDLES` и без коммерческих брендов при пустом стеке).
 */
export function enrichBundleWithMaterialStack(
	bundle: ClinicalBundleDefinition,
	stack: EffectiveClinicMaterialStack | null | undefined,
): ClinicalBundleDefinition {
	if (!stack || !stack.hasAnyValue) return bundle;
	const preferredImplant = getPreferredImplantBrandFromStack(stack);
	let changed = false;

	const nextItems = bundle.items.map((it) => {
		const text = `${it.name} ${it.category} ${it.materials}`.toLowerCase();
		const matched: string[] = [];
		if (preferredImplant && /имплант|implant/.test(text)) matched.push(preferredImplant);
		if (stack.sutures && /шов|suture|нитя|нить/.test(text)) matched.push(stack.sutures);
		if (stack.boneGraft && /костн|остео|графт|синус/.test(text)) matched.push(stack.boneGraft);
		if (stack.barrierMembrane && /мембран/.test(text)) matched.push(stack.barrierMembrane);
		if (stack.composite && /композит|реставрац|пломб|кариес/.test(text)) matched.push(stack.composite);
		if (stack.adhesive && /адгез|бонд/.test(text)) matched.push(stack.adhesive);
		if (stack.anesthesia && /анест|обезбол/.test(text)) matched.push(stack.anesthesia);
		if (stack.ceramicsLab && /коронк|керам|циркон|винир|протез/.test(text)) matched.push(stack.ceramicsLab);
		if (stack.endoFilesAndSealer && /канал|эндо|силер|пульп/.test(text)) matched.push(stack.endoFilesAndSealer);
		if (stack.hygieneMethod && /гигиен|чистк|полиров|налёт|налет/.test(text)) matched.push(stack.hygieneMethod);

		const cleanMatched = uniqueNonEmptyStrings(matched);
		if (cleanMatched.length === 0) return it;
		changed = true;
		return {
			...it,
			materials: cleanMatched.join(" · "),
		};
	});

	if (!changed) return bundle;
	return {
		...bundle,
		items: nextItems,
	};
}

export function sanitizeClinicalBundleCopy(text: string): string {
	return text
		.replace(/\s{2,}/g, " ")
		.replace(/\s+\)/g, ")")
		.trim();
}

function formatConciseBundleTitle(cleanTitle: string): string {
	return stripBundleTitlePrefix(cleanTitle)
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

const formatProceduresCount = (n: number) =>
	formatPlural("ru-RU", Math.max(0, Math.round(n)), {
		one: "{count} процедура",
		few: "{count} процедуры",
		many: "{count} процедур",
		other: "{count} процедур",
	});

const formatVisitsCount = (n: number) =>
	formatPlural("ru-RU", Math.max(0, Math.round(n)), {
		one: "{count} визит",
		few: "{count} визита",
		many: "{count} визитов",
		other: "{count} визитов",
	});

export const StudioClinicalBundlesTab: React.FC<StudioClinicalBundlesTabProps> = ({
	onAddBundleToStages,
	selectedToothNumber: initialTooth,
	organizationId,
	branchId,
	materialStack: overrideMaterialStack,
	catalogPricelist,
	isDemoMode: explicitDemoMode,
}) => {
	const { stack: effectiveMaterialStack } = useEffectiveMaterialStack({
		organizationId,
		branchId,
		overrideStack: overrideMaterialStack,
	});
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
		onAddBundleToStages(enrichBundleWithMaterialStack(bundle, effectiveMaterialStack), selectedTooth);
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
				<div className="flex flex-wrap items-center gap-1.5 py-0.5">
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
					<DenteInput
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
						containerClassName="!w-24 shrink-0"
						className="text-xs font-bold text-center"
					/>
				</div>
			</div>

			{!effectiveMaterialStack.hasAnyValue ? (
				<div
					className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-3 py-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle)] text-xs text-[var(--muted)]"
					data-testid="bundles-empty-material-stack-hint"
				>
					<span>Материалы клиники не заданы — пакеты добавляются без привязки к системам.</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => navigateClinicHash({ view: "settings", domain: "clinical", subTab: "procedure-boms" })}
						className="self-start sm:self-auto shrink-0 max-md:min-h-[44px] px-3 text-xs text-[var(--primary-text)]"
						data-testid="bundles-open-material-stack-settings-btn"
					>
						Настроить материалы
					</DenteButton>
				</div>
			) : null}

			{/* Уведомление об успешном добавлении */}
			{recentlyAddedId && (
				<div className="p-3 rounded-xl bg-[var(--teal-soft,rgba(13,148,136,0.12))] border border-[var(--teal,#0d9488)] text-[var(--teal,#0d9488)] text-xs font-bold flex items-center gap-2 animate-in fade-in">
					<Sparkles className="w-4 h-4 shrink-0" />
					<span>Пакет добавлен в этапы плана лечения</span>
				</div>
			)}

			{/* Сетка карточек клинических пакетов */}
			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
				{visibleBundles.map((bundle) => {
					const isExpanded = Boolean(expandedBundleIds[bundle.id]);
					const isRecent = recentlyAddedId === bundle.id;
					const categoryTitle = CATEGORY_LABELS[bundle.category] || bundle.categoryLabel || "Комплекс";
					const stackHint = getBundleMaterialStackHint(bundle, effectiveMaterialStack);
					const pricing = resolveBundleDisplayPricing(bundle, catalogPricelist, explicitDemoMode);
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
											const cleanTitle = stripBundleTitlePrefix(sanitizeClinicalBundleCopy(bundle.title));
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
									<div
										className={`dente-money text-xs sm:text-sm font-bold ${
											pricing.totalRub !== null ? "text-[var(--ink)]" : "text-[var(--muted)]"
										}`}
										data-testid={`bundle-price-${bundle.id}`}
										aria-label={
											pricing.totalRub !== null
												? undefined
												: pricing.matchedCount === 0
													? "Цена из прейскуранта не задана"
													: `Не заданы цены для ${pricing.missingCount} из ${bundle.items.length} процедур`
										}
									>
										{pricing.totalRub !== null ? formatRubles(pricing.totalRub) : "—"}
									</div>
									<div className="text-xs text-[var(--muted)]">{formatVisitsCount(bundle.estimatedVisits ?? 1)}</div>
								</div>
							</div>

							<p className="text-xs text-[var(--muted)] mt-1.5 mb-2 leading-snug">
								{sanitizeClinicalBundleCopy(bundle.description)}
							</p>

							{!pricing.isDemo && !pricing.hasCompleteCatalogPrice ? (
								<div
									className="mb-2 inline-flex self-start items-center rounded-md border border-[var(--line-subtle)] bg-[var(--paper-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)]"
									data-testid={`bundle-price-missing-${bundle.id}`}
									title={
										pricing.matchedCount > 0
											? `Найдено в прейскуранте на ${formatRubles(pricing.matchedTotalRub)}. Недостающие цены можно указать в плане.`
											: "Услуги пакета ещё не сопоставлены с прейскурантом клиники — пакет можно добавить и указать цены в плане."
									}
								>
									{pricing.matchedCount === 0
										? "Цена из прейскуранта не задана"
										: `Без цены: ${pricing.missingCount} из ${bundle.items.length}`}
								</div>
							) : null}

							{stackHint ? (
								<div
									className="mb-2 rounded-lg border border-[var(--line-subtle)] bg-[var(--paper-soft)] px-2 py-1 text-[11px] leading-snug text-[var(--ink-2)]"
									data-testid={`bundle-material-stack-${bundle.id}`}
								>
									<span className="font-medium text-[var(--muted)]">Материалы клиники: </span>
									<span>{stackHint}</span>
								</div>
							) : null}

							{/* Раскрываемый список процедур */}
							{isExpanded && (
								<div className="mt-1 mb-3 pt-2 border-t border-[var(--line-subtle)] space-y-1.5 text-xs">
									{bundle.items.map((item) => {
										const itemPrice = pricing.itemPrices[item.id];
										return (
											<div key={item.id} className="flex items-center justify-between gap-2 text-[11px]">
												<span className="text-[var(--ink)] min-w-0">· {sanitizeClinicalBundleCopy(item.name)}</span>
												<span className="dente-money font-semibold text-[var(--muted)] shrink-0">
													{itemPrice && itemPrice.priceRub !== null ? formatRubles(itemPrice.priceRub) : "—"}
												</span>
											</div>
										);
									})}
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
