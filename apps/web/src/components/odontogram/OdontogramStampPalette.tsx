/**
 * DENTE Dental CRM — Odontogram Stamp Palette (Clinical Fast Markup Console)
 *
 * Dedicated spacious toolbar positioned beneath the dental chart for rapid,
 * uncompressed pathology and restoration stamping without cluttering the top navigation.
 *
 * Invariants:
 * - ZERO CARTOON EMOJIS: strictly pure CSS/SVG color indicators (w-2.5 h-2.5 rounded-full).
 * - Full pathology coverage: 15 clinical stamps organized by category tabs.
 * - Prominent active stamp indicator with 1-click reset and Escape dismissal.
 * - Test IDs preserved for seamless E2E automation.
 * - Mandate 8b compliant (Sweet spot ~300L).
 */

import React, { useEffect, useCallback, useState, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { z } from "zod";
import { MousePointer, X, Check, ChevronDown, Search, Palette, Plus } from "lucide-react";
import { findClinicalDefectByAlias, CLINICAL_TOOTH_DEFECTS } from "@dental/shared";
import { DenteButton, DenteInput, DenteSegmented, DenteSelect } from "../ui";
import { clinicQueryKeys, useClinicQuery } from "../../lib/query/index";
import type { ToothState } from "./ToothChart";
import { TOOTH_STATE_LABELS } from "./chart/toothChartTypes";
import { SoundFeedbackService } from "../../services/audio/SoundFeedbackService";
import { logger } from "../../utils/logger";
import type { ApplyUpdatedStatesOptions } from "./syncModules/odontogramIndexedDbSync";
import {
	loadSavedCustomStamps,
	loadSavedPalettePreset,
	MAX_CUSTOM_PALETTE_STAMPS,
	PALETTE_PRESETS,
	saveCustomStamps,
	savePalettePreset,
	validateCustomStampColor,
	type CustomPaletteStamp,
	type OdontogramPalettePresetId,
} from "./odontogramPaletteUtils";

const toothDefectsResponseSchema = z
	.object({
		defects: z.array(z.record(z.string(), z.unknown())).optional(),
		data: z
			.object({
				defects: z.array(z.record(z.string(), z.unknown())).optional(),
			})
			.passthrough()
			.optional(),
	})
	.passthrough();

export interface CatalogDefectOption {
	readonly id: number;
	readonly name: string;
	readonly alias: string;
	readonly type: string;
	readonly key: string;
	readonly color: string | null;
	readonly mappedState: ToothState;
}

export interface OdontogramStampPaletteProps {
	activeStampTool: ToothState | null;
	setActiveStampTool: React.Dispatch<React.SetStateAction<ToothState | null>>;
	onQuickStateChange?:
		| ((
				targets: number[],
				state: ToothState,
				surfaces?: readonly string[] | undefined,
				options?: ApplyUpdatedStatesOptions | undefined,
		  ) => void)
		| undefined;
	handleQuickTriggerState: (state: ToothState) => void;
	onApplyCatalogDefect?: ((defect: CatalogDefectOption) => void) | undefined;
	selectedTeeth?: number[] | undefined;
	compact?: boolean | undefined;
	className?: string;
	initialCatalogOpen?: boolean | undefined;
	initialCatalogDefects?: readonly CatalogDefectOption[] | undefined;
}

export type StampCategory = "all" | "therapy" | "endo_surgery" | "ortho_perio";

export interface StampCategoryTab {
	readonly id: StampCategory;
	readonly label: string;
	readonly testId: string;
}

export const STAMP_CATEGORIES: readonly StampCategoryTab[] = [
	{ id: "all", label: "Все", testId: "stamp-category-all" },
	{ id: "therapy", label: "Терапия", testId: "stamp-category-therapy" },
	{ id: "endo_surgery", label: "Эндо и хирургия", testId: "stamp-category-endo-surgery" },
	{ id: "ortho_perio", label: "Ортопедия и паро", testId: "stamp-category-ortho-perio" },
];

const CORE_QUICK_STAMP_STATES = new Set<ToothState>([
	"Healthy",
	"Caries",
	"Filled",
	"Pulpitis",
	"Crown",
	"Implant",
	"Missing",
]);

export interface StampOption {
	readonly state: ToothState;
	readonly label: string;
	readonly testId: string;
	readonly colorDotClass: string;
	readonly description: string;
	readonly categories: readonly ("therapy" | "endo_surgery" | "ortho_perio")[];
}

export const STAMP_OPTIONS: readonly StampOption[] = [
	{
		state: "Healthy",
		label: "Здоров",
		testId: "quick-trigger-healthy-btn",
		colorDotClass: "bg-[#10b981]",
		description: "Норма (Интактный)",
		categories: ["therapy"],
	},
	{
		state: "Caries",
		label: "Кариес",
		testId: "quick-trigger-caries-btn",
		colorDotClass: "bg-[#ef4444]",
		description: "Кариозное поражение (C)",
		categories: ["therapy"],
	},
	{
		state: "Defective_Restoration",
		label: "Дефект пломбы",
		testId: "quick-trigger-defective-btn",
		colorDotClass: "bg-[#ef4444]",
		description: "Дефект пломбы / краевое прилегание",
		categories: ["therapy"],
	},
	{
		state: "Filled",
		label: "Пломба",
		testId: "quick-trigger-filling-btn",
		colorDotClass: "ring-2 ring-[#0284c7] bg-transparent",
		description: "Пломбированный зуб",
		categories: ["therapy"],
	},
	{
		state: "Pulpitis",
		label: "Пульпит",
		testId: "quick-trigger-pulpitis-btn",
		colorDotClass: "bg-[#f97316]",
		description: "Воспаление пульпы",
		categories: ["endo_surgery"],
	},
	{
		state: "Periodontitis",
		label: "Периодонтит",
		testId: "quick-trigger-periodontitis-btn",
		colorDotClass: "bg-[#9333ea]",
		description: "Периодонтит",
		categories: ["endo_surgery"],
	},
	{
		state: "Root_Canal_Treated",
		label: "Каналы лечены",
		testId: "quick-trigger-root-canal-btn",
		colorDotClass: "bg-[var(--primary)]",
		description: "Лечены каналы",
		categories: ["endo_surgery"],
	},
	{
		state: "Root",
		label: "Корень",
		testId: "quick-trigger-root-btn",
		colorDotClass: "bg-[#dc2626]",
		description: "Разрушенный корень",
		categories: ["endo_surgery"],
	},
	{
		state: "Crown",
		label: "Коронка",
		testId: "quick-trigger-crown-btn",
		colorDotClass: "bg-[#d97706]",
		description: "Ортопедическая коронка",
		categories: ["ortho_perio"],
	},
	{
		state: "Bridge",
		label: "Мост",
		testId: "quick-trigger-bridge-btn",
		colorDotClass: "bg-[#d97706]",
		description: "Мостовидный протез",
		categories: ["ortho_perio"],
	},
	{
		state: "Veneer",
		label: "Винир",
		testId: "quick-trigger-veneer-btn",
		colorDotClass: "bg-[#0284c7]",
		description: "Керамический винир",
		categories: ["ortho_perio"],
	},
	{
		state: "Inlay",
		label: "Вкладка",
		testId: "quick-trigger-inlay-btn",
		colorDotClass: "bg-[#0284c7]",
		description: "Культевая / керамическая вкладка",
		categories: ["ortho_perio"],
	},
	{
		state: "Implant",
		label: "Имплант",
		testId: "quick-trigger-implant-btn",
		colorDotClass: "bg-[#6366f1]",
		description: "Дентальный имплантат",
		categories: ["endo_surgery", "ortho_perio"],
	},
	{
		state: "Missing",
		label: "Удалён",
		testId: "quick-trigger-extracted-btn",
		colorDotClass: "bg-[var(--ink-muted)]",
		description: "Отсутствует / Адентия",
		categories: ["endo_surgery"],
	},
	{
		state: "Calculus",
		label: "Зубной камень",
		testId: "quick-trigger-calculus-btn",
		colorDotClass: "bg-[#78350f]",
		description: "Минерализованные зубные отложения",
		categories: ["therapy", "ortho_perio"],
	},
];

function mapDefectToToothState(raw: {
	alias?: string | undefined;
	name?: string | undefined;
	key?: string | null | undefined;
	crmToothState?: ToothState | undefined;
}): ToothState {
	if (raw.crmToothState) return raw.crmToothState;
	if (raw.alias) {
		const matched = findClinicalDefectByAlias(raw.alias);
		if (matched?.crmToothState) return matched.crmToothState;
	}
	const probe = `${raw.alias ?? ""} ${raw.name ?? ""}`.toLowerCase();
	if (probe.includes("пульп")) return "Pulpitis";
	if (probe.includes("периодонт") || probe.includes("пародонт") || probe.includes("кист")) return "Periodontitis";
	if (probe.includes("пломб") || probe.includes("реставрац")) return "Filled";
	if (probe.includes("корон")) return "Crown";
	if (probe.includes("имплант")) return "Implant";
	if (probe.includes("отсутств") || probe.includes("удален") || probe.includes("аденти")) return "Missing";
	if (probe.includes("корен")) return "Root";
	if (probe.includes("ретен") || probe.includes("полуретен")) return "Retained";
	if (probe.includes("камен")) return "Calculus";
	if (probe.includes("здоров") || probe.includes("норма")) return "Healthy";
	return "Caries";
}

const FALLBACK_CATALOG_DEFECTS: readonly CatalogDefectOption[] = CLINICAL_TOOTH_DEFECTS.map((d) => ({
	id: d.id,
	name: d.name,
	alias: d.alias,
	type: d.type,
	key: d.key ?? "common",
	color: d.color,
	mappedState: mapDefectToToothState({ alias: d.alias, name: d.name, crmToothState: d.crmToothState }),
}));

export function mapToothDefectsApiItems(rawItems: readonly unknown[]): CatalogDefectOption[] {
	const mapped: CatalogDefectOption[] = [];
	for (const item of rawItems) {
		if (typeof item !== "object" || item === null) continue;
		const idVal = Reflect.get(item, "id");
		const nameVal = Reflect.get(item, "name");
		const aliasVal = Reflect.get(item, "alias");
		if (typeof idVal !== "number" || typeof nameVal !== "string" || typeof aliasVal !== "string") {
			continue;
		}
		const typeVal = Reflect.get(item, "type");
		const keyVal = Reflect.get(item, "key");
		const colorVal = Reflect.get(item, "color");
		const keyStr = typeof keyVal === "string" || keyVal === null ? keyVal : null;
		mapped.push({
			id: idVal,
			name: nameVal,
			alias: aliasVal,
			type: typeof typeVal === "string" ? typeVal : "outpatient",
			key: keyStr ?? "common",
			color: typeof colorVal === "string" ? colorVal : null,
			mappedState: mapDefectToToothState({ alias: aliasVal, name: nameVal, key: keyStr }),
		});
	}
	return mapped;
}

export function applyCatalogDefectChoice({
	defect,
	selectedTeeth,
	onApplyCatalogDefect,
	onQuickStateChange,
	handleQuickTriggerState,
}: {
	readonly defect: CatalogDefectOption;
	readonly selectedTeeth: number[];
	readonly onApplyCatalogDefect?: ((defect: CatalogDefectOption) => void) | undefined;
	readonly onQuickStateChange?: OdontogramStampPaletteProps["onQuickStateChange"] | undefined;
	readonly handleQuickTriggerState: (state: ToothState) => void;
}): void {
	if (onApplyCatalogDefect) {
		onApplyCatalogDefect(defect);
	}
	if (selectedTeeth.length > 0 && onQuickStateChange) {
		onQuickStateChange(selectedTeeth, defect.mappedState, []);
	} else {
		handleQuickTriggerState(defect.mappedState);
	}
}

export const OdontogramStampPalette: React.FC<OdontogramStampPaletteProps> = React.memo(({
	activeStampTool,
	setActiveStampTool,
	onQuickStateChange,
	handleQuickTriggerState,
	onApplyCatalogDefect,
	selectedTeeth = [],
	compact = false,
	className = "",
	initialCatalogOpen = false,
	initialCatalogDefects,
}) => {
	const [activeCategory, setActiveCategory] = useState<StampCategory>("all");
	const [showAllQuickStamps, setShowAllQuickStamps] = useState(false);
	const [catalogDefects, setCatalogDefects] = useState<readonly CatalogDefectOption[]>(
		() => initialCatalogDefects ?? FALLBACK_CATALOG_DEFECTS,
	);
	const [isCatalogOpen, setIsCatalogOpen] = useState(initialCatalogOpen);
	const [catalogSearch, setCatalogSearch] = useState("");
	const [selectedCatalogDefect, setSelectedCatalogDefect] = useState<CatalogDefectOption | null>(null);
	const [palettePreset, setPalettePreset] = useState<OdontogramPalettePresetId>(() => loadSavedPalettePreset());
	const [isPaletteOpen, setIsPaletteOpen] = useState(false);
	const [customStamps, setCustomStamps] = useState<CustomPaletteStamp[]>(() => loadSavedCustomStamps());
	const [newStampLabel, setNewStampLabel] = useState("");
	const [newStampHex, setNewStampHex] = useState("#0F766E");
	const [newStampState, setNewStampState] = useState<ToothState>("Caries");
	const [paletteError, setPaletteError] = useState<string | null>(null);
	const triggerRef = useRef<HTMLButtonElement | null>(null);
	const popoverRef = useRef<HTMLDivElement | null>(null);
	const [popoverPosition, setPopoverPosition] = useState<{ top: number; left: number; width: number }>({
		top: 0,
		left: 0,
		width: 320,
	});

	const toothDefectsQuery = useClinicQuery({
		queryKey: clinicQueryKeys.catalogs.kind("tooth-defects"),
		endpoint: "/api/catalogs/tooth-defects?activeOnly=true",
		responseSchema: toothDefectsResponseSchema,
		enabled: typeof window !== "undefined",
		staleTime: 5 * 60_000,
		errorTitle: "Не удалось загрузить каталог дефектов зубов",
	});

	useEffect(() => {
		if (toothDefectsQuery.error) {
			logger.warn("[OdontogramStampPalette] Fallback catalog defects used:", toothDefectsQuery.error);
			return;
		}
		const payload = toothDefectsQuery.data?.data ?? toothDefectsQuery.data;
		if (!payload || !Array.isArray(payload.defects) || payload.defects.length === 0) {
			return;
		}
		const mapped = mapToothDefectsApiItems(payload.defects);
		if (mapped.length > 0) {
			setCatalogDefects(mapped);
		}
	}, [toothDefectsQuery.data, toothDefectsQuery.error]);

	const updatePopoverPosition = useCallback(() => {
		if (typeof window === "undefined" || !triggerRef.current) return;
		const rect = triggerRef.current.getBoundingClientRect();
		const width = Math.min(340, Math.max(288, window.innerWidth - 16));
		const maxLeft = Math.max(8, window.innerWidth - width - 8);
		const left = Math.min(Math.max(8, rect.left), maxLeft);
		const estimatedHeight = 320;
		const fitsBelow = rect.bottom + 6 + estimatedHeight <= window.innerHeight - 8;
		const top = fitsBelow
			? rect.bottom + 6
			: Math.max(8, rect.top - estimatedHeight - 6);
		setPopoverPosition({ top, left, width });
	}, []);

	useEffect(() => {
		if (!isCatalogOpen || typeof window === "undefined") return;
		updatePopoverPosition();
		const handleReposition = () => updatePopoverPosition();
		const handleOutsideClick = (e: MouseEvent) => {
			if (!(e.target instanceof Node)) return;
			const target = e.target;
			if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
			setIsCatalogOpen(false);
		};
		window.addEventListener("resize", handleReposition);
		window.addEventListener("scroll", handleReposition, true);
		window.addEventListener("mousedown", handleOutsideClick);
		return () => {
			window.removeEventListener("resize", handleReposition);
			window.removeEventListener("scroll", handleReposition, true);
			window.removeEventListener("mousedown", handleOutsideClick);
		};
	}, [isCatalogOpen, updatePopoverPosition]);

	// Dismiss active stamp tool and catalog popover on Escape key
	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				if (isCatalogOpen) {
					setIsCatalogOpen(false);
					return;
				}
				if (activeStampTool) {
					setActiveStampTool(null);
					setSelectedCatalogDefect(null);
				}
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [activeStampTool, isCatalogOpen, setActiveStampTool]);

	const handleResetStamp = useCallback(() => {
		if (activeStampTool) {
			setActiveStampTool(null);
			setSelectedCatalogDefect(null);
			SoundFeedbackService.getInstance().playActionSuccess();
		}
	}, [activeStampTool, setActiveStampTool]);

	const visibleStamps = useMemo(() => {
		if (activeCategory === "all") {
			if (compact && !showAllQuickStamps) {
				return STAMP_OPTIONS.filter((opt) => CORE_QUICK_STAMP_STATES.has(opt.state));
			}
			return STAMP_OPTIONS;
		}
		return STAMP_OPTIONS.filter((opt) => opt.categories.includes(activeCategory));
	}, [activeCategory, compact, showAllQuickStamps]);

	const filteredCatalogDefects = useMemo(() => {
		const q = catalogSearch.trim().toLowerCase();
		if (!q) return catalogDefects;
		return catalogDefects.filter(
			(d) =>
				d.name.toLowerCase().includes(q) ||
				d.alias.toLowerCase().includes(q),
		);
	}, [catalogDefects, catalogSearch]);

	const hasSelection = selectedTeeth.length > 0;

	const activePresetDef = useMemo(
		() => PALETTE_PRESETS.find((p) => p.id === palettePreset) ?? PALETTE_PRESETS[0],
		[palettePreset],
	);

	const handleSelectPreset = useCallback((nextId: OdontogramPalettePresetId) => {
		setPalettePreset(nextId);
		savePalettePreset(nextId);
	}, []);

	const isDarkTheme =
		typeof document !== "undefined" &&
		(document.documentElement.classList.contains("dark") ||
			document.documentElement.getAttribute("data-theme") === "dark");

	const handleAddCustomStamp = useCallback(() => {
		const trimmedLabel = newStampLabel.trim();
		if (!trimmedLabel) {
			setPaletteError("Укажите название отметки");
			return;
		}
		const validation = validateCustomStampColor({
			hex: newStampHex,
			existingHexes: customStamps.map((s) => s.hex),
			activeTheme: isDarkTheme ? "dark" : "light",
		});
		if (!validation.valid || !validation.normalizedHex || !validation.lightHex || !validation.darkHex) {
			setPaletteError(validation.error ?? "Некорректный цвет отметки");
			return;
		}
		const created: CustomPaletteStamp = {
			id: `custom-${Date.now().toString(36)}-${customStamps.length + 1}`,
			label: trimmedLabel,
			hex: validation.normalizedHex,
			lightHex: validation.lightHex,
			darkHex: validation.darkHex,
			mappedState: newStampState,
			contrastLight: validation.contrastLight,
			contrastDark: validation.contrastDark,
		};
		const next = [...customStamps, created];
		setCustomStamps(next);
		saveCustomStamps(next);
		setNewStampLabel("");
		setPaletteError(null);
	}, [newStampLabel, newStampHex, newStampState, customStamps, isDarkTheme]);

	const handleRemoveCustomStamp = useCallback((id: string) => {
		setCustomStamps((prev) => {
			const next = prev.filter((s) => s.id !== id);
			saveCustomStamps(next);
			return next;
		});
	}, []);

	return (
		<div
			className={`odontogram-stamp-palette w-full flex flex-col md:flex-row md:flex-wrap md:items-center md:justify-between gap-2 max-md:gap-1.5 px-2 py-1.5 max-md:py-1 rounded-2xl ${className.includes("border-0") ? "" : "border"} select-none md:pr-44 ${className}`.trim()}
			role="toolbar"
			aria-label="Панель клинических штампов патологий одонтограммы"
			data-testid="odontogram-stamp-palette"
		>
			<div className="order-1 min-w-0 max-md:w-full">
				{(!compact || showAllQuickStamps) ? (
					<div className="flex flex-wrap items-center gap-2 min-w-0">
						<span className="font-semibold text-xs text-[var(--ink-muted)] hidden sm:inline">
							Штампы:
						</span>
						<DenteSegmented
							size="sm"
							value={activeCategory}
							onChange={setActiveCategory}
							ariaLabel="Категории клинических штампов"
							className="max-md:flex-wrap max-w-full"
							options={STAMP_CATEGORIES.map((cat) => ({
								value: cat.id,
								label: cat.id === "endo_surgery" ? "Эндо и хирургия" : cat.id === "ortho_perio" ? "Ортопедия и паро" : cat.label,
								testId: cat.testId,
							}))}
						/>
					</div>
				) : (
					<div className="flex items-center justify-between gap-2 w-full sm:w-auto">
						<span className="text-xs font-medium text-[var(--ink-muted)]">
							Быстрые статусы:
						</span>
						{compact && activeCategory === "all" && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setShowAllQuickStamps((prev) => !prev)}
								className="text-xs text-[var(--ink-muted)] hover:text-[var(--ink)] max-md:!min-h-[44px] max-md:!h-11 max-md:px-3"
								data-testid="toggle-all-quick-stamps-btn"
							>
								<span>{showAllQuickStamps ? "Свернуть" : `Ещё (+${STAMP_OPTIONS.length - CORE_QUICK_STAMP_STATES.size})`}</span>
							</DenteButton>
						)}
					</div>
				)}
			</div>

			<div className="max-md:order-3 md:order-2 flex items-center gap-1.5 flex-wrap max-w-full min-w-0">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsPaletteOpen((prev) => !prev)}
						aria-expanded={isPaletteOpen}
						data-testid="toggle-palette-customize-btn"
						className="max-md:!min-h-[44px] max-md:!h-11"
						leftIcon={<Palette className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />}
						title="Пресеты палитры и пользовательские отметки"
					>
						<span>Палитра</span>
					</DenteButton>
					<div className="relative">
						<DenteButton
							ref={triggerRef}
							type="button"
							variant="secondary"
							size="sm"
							data-testid="odontogram-all-defects-trigger"
							aria-expanded={isCatalogOpen}
							onClick={() => setIsCatalogOpen((prev) => !prev)}
							className="max-md:!min-h-[44px] max-md:!h-11"
							rightIcon={<ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							title="Полный клинический классификатор дефектов зубного ряда"
						>
							<span>Классификатор ({catalogDefects.length})</span>
						</DenteButton>

						{isCatalogOpen && (() => {
							const popoverNode = (
								<div
									ref={popoverRef}
									data-testid="odontogram-all-defects-popover"
									style={{
										position: "fixed",
										top: `${popoverPosition.top}px`,
										left: `${popoverPosition.left}px`,
										width: `${popoverPosition.width}px`,
									}}
									className="z-[150] rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-xl p-2.5 space-y-2"
								>
									<DenteInput
										type="text"
										value={catalogSearch}
										onChange={(e) => setCatalogSearch(e.target.value)}
										onClear={() => setCatalogSearch("")}
										leftIcon={<Search className="w-3.5 h-3.5" />}
										placeholder="Поиск патологии или аномалии..."
										className="odontogram-catalog-popover__search-input"
									/>
									<div className="max-h-60 overflow-y-auto divide-y divide-[var(--line-subtle)]">
										{filteredCatalogDefects.map((defect) => (
											<DenteButton
												key={`${defect.id}-${defect.alias}`}
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => {
													setSelectedCatalogDefect(defect);
													applyCatalogDefectChoice({
														defect,
														selectedTeeth,
														onApplyCatalogDefect,
														onQuickStateChange,
														handleQuickTriggerState,
													});
													setIsCatalogOpen(false);
													setCatalogSearch("");
												}}
												className="odontogram-catalog-popover__item !w-full !justify-between !text-left !font-normal"
												data-testid={`catalog-defect-item-${defect.alias}`}
											>
												<span className="font-medium truncate">{defect.name}</span>
												<span className="text-xs font-mono text-[var(--ink-muted)] shrink-0">
													{TOOTH_STATE_LABELS[defect.mappedState] || defect.mappedState}
												</span>
											</DenteButton>
										))}
										{filteredCatalogDefects.length === 0 && (
											<div className="py-4 text-center text-xs text-[var(--ink-muted)]">
												Дефекты не найдены
											</div>
										)}
									</div>
								</div>
							);
							return typeof document !== "undefined"
								? createPortal(popoverNode, document.body)
								: popoverNode;
						})()}
					</div>

					{activeStampTool ? (
						<div
							className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-md bg-[var(--primary-soft)] border border-[var(--primary)]/30 text-[var(--ink)] text-xs font-semibold shrink-0 whitespace-nowrap"
							data-testid="odontogram-active-stamp-indicator"
						>
							<span className="w-2 h-2 rounded-full bg-[var(--primary)] shrink-0" />
							<span>
								Штамп:{" "}
								<strong className="font-semibold text-[var(--ink)]">
									{selectedCatalogDefect && selectedCatalogDefect.mappedState === activeStampTool
										? `${selectedCatalogDefect.name} (${selectedCatalogDefect.alias})`
										: TOOTH_STATE_LABELS[activeStampTool] || activeStampTool}
								</strong>
							</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={handleResetStamp}
								className="!h-7 !min-h-[28px] !px-2 ml-1 max-md:!min-h-[44px] max-md:!h-11"
								leftIcon={<X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								title="Сбросить активный штамп и вернуться в режим осмотра"
								aria-label="Сбросить активный штамп"
								data-testid="clear-active-stamp-btn"
							>
								<span className="hidden sm:inline">Сбросить</span>
							</DenteButton>
						</div>
					) : (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleResetStamp}
							className="text-[var(--ink-muted)] hover:text-[var(--ink)] max-md:!min-h-[44px] max-md:!h-11"
							leftIcon={<MousePointer className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text,var(--accent-text))]" aria-hidden="true" />}
							title="Режим стандартного осмотра и выделения зубов"
							data-testid="clear-active-stamp-btn"
						>
							<span className="whitespace-nowrap font-medium">Режим осмотра</span>
						</DenteButton>
					)}
			</div>

			{isPaletteOpen && (
				<div
					data-testid="odontogram-palette-settings"
					className="max-md:order-4 md:order-3 md:w-full rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 space-y-2.5"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="text-xs font-semibold text-[var(--ink)]">
							Пресет палитры:
						</span>
						<DenteSegmented
							size="sm"
							value={palettePreset}
							onChange={handleSelectPreset}
							ariaLabel="Выбор пресета палитры одонтограммы"
							options={PALETTE_PRESETS.map((p) => ({
								value: p.id,
								label: p.label,
								testId: `palette-preset-${p.id}`,
							}))}
						/>
					</div>

					<div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--line-subtle)]">
						<DenteInput
							type="text"
							value={newStampLabel}
							onChange={(e) => {
								setNewStampLabel(e.target.value);
								setPaletteError(null);
							}}
							placeholder="Своя отметка..."
							maxLength={28}
							data-testid="custom-stamp-label-input"
							containerClassName="min-w-[130px] flex-1"
							className="!text-xs"
						/>
						<DenteInput
							type="color"
							value={/^#[0-9a-fA-F]{6}$/.test(newStampHex) ? newStampHex : "#0F766E"}
							onChange={(e) => {
								setNewStampHex(e.target.value.toUpperCase());
								setPaletteError(null);
							}}
							aria-label="Выбор цвета отметки"
							data-testid="custom-stamp-color-picker"
							containerClassName="!w-11 shrink-0"
							className="!px-0.5 !py-0.5 cursor-pointer"
						/>
						<DenteInput
							type="text"
							value={newStampHex}
							onChange={(e) => {
								setNewStampHex(e.target.value);
								setPaletteError(null);
							}}
							placeholder="#0F766E"
							maxLength={7}
							data-testid="custom-stamp-hex-input"
							containerClassName="!w-24 shrink-0"
							className="!text-xs font-mono"
						/>
						<DenteSelect
							value={newStampState}
							onChange={(val) => setNewStampState(val as ToothState)}
							ariaLabel="Клинический статус отметки"
							testId="custom-stamp-state-select"
							className="min-w-[140px]"
							options={STAMP_OPTIONS.map((opt) => ({
								value: opt.state,
								label: opt.label,
							}))}
						/>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleAddCustomStamp}
							data-testid="custom-stamp-add-btn"
							leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							className="max-md:!min-h-[44px] max-md:!h-11"
						>
							<span>Добавить ({customStamps.length}/{MAX_CUSTOM_PALETTE_STAMPS})</span>
						</DenteButton>
					</div>

					{paletteError && (
						<p
							role="alert"
							data-testid="custom-stamp-error"
							className="text-xs font-medium text-rose-600 dark:text-rose-400"
						>
							{paletteError}
						</p>
					)}
				</div>
			)}

			{/* Neutral Secondary Stamps with 8px semantic dot — Zero Rainbow Confetti */}
			<div
				className="max-md:order-2 md:order-4 md:w-full flex flex-wrap items-center gap-1.5"
				role="group"
				aria-label="Штампы патологий и состояний зубов"
			>
				{visibleStamps.map((opt) => {
					const isActive = activeStampTool === opt.state;
					const presetDotHex = activePresetDef?.colors[opt.state];
					return (
						<DenteButton
							key={opt.state}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => {
								setSelectedCatalogDefect(null);
								handleQuickTriggerState(opt.state);
							}}
							className={`odontogram-stamp-tool-btn max-md:!min-h-[44px] max-md:!h-11 [&>span.truncate]:inline-flex [&>span.truncate]:items-center [&>span.truncate]:gap-1.5 ${
								isActive ? "odontogram-stamp-tool-btn--active" : ""
							}`}
							title={`${opt.label}: ${opt.description}${
								hasSelection
									? ` (Применить к выделенным зубам: ${selectedTeeth.length} шт.)`
									: " (Включить штамп для клика по зубам)"
							}`}
							data-testid={opt.testId}
							aria-pressed={isActive}
							rightIcon={isActive ? <Check className="w-3.5 h-3.5 stroke-[2.5] shrink-0 ml-0.5" aria-hidden="true" /> : undefined}
						>
							<span
								className={`w-2 h-2 rounded-full shrink-0 ${presetDotHex ? "" : opt.colorDotClass}`}
								style={presetDotHex ? { backgroundColor: presetDotHex } : undefined}
								aria-hidden="true"
							/>
							<span className="whitespace-nowrap font-medium">
								{opt.label}
							</span>
						</DenteButton>
					);
				})}
				{customStamps.map((cs) => {
					const safeDotColor = isDarkTheme ? cs.darkHex : cs.lightHex;
					return (
						<div key={cs.id} className="inline-flex items-center gap-0.5">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => {
									if (hasSelection && onQuickStateChange) {
										onQuickStateChange(selectedTeeth, cs.mappedState, [], {
											layerMode: "stack",
											customColorHex: cs.hex,
										});
									} else {
										handleQuickTriggerState(cs.mappedState);
									}
								}}
								data-testid={`custom-stamp-btn-${cs.id}`}
								className="odontogram-stamp-tool-btn max-md:!min-h-[44px] max-md:!h-11 [&>span.truncate]:inline-flex [&>span.truncate]:items-center [&>span.truncate]:gap-1.5"
								title={`${cs.label} (${TOOTH_STATE_LABELS[cs.mappedState] ?? cs.mappedState})`}
							>
								<span
									className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/15"
									style={{ backgroundColor: safeDotColor }}
									aria-hidden="true"
								/>
								<span className="whitespace-nowrap font-medium">{cs.label}</span>
							</DenteButton>
							{isPaletteOpen && (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => handleRemoveCustomStamp(cs.id)}
									aria-label={`Удалить отметку ${cs.label}`}
									data-testid={`custom-stamp-remove-${cs.id}`}
									className="!p-0 !w-6 !h-6 !min-h-[24px] !min-w-[24px] max-md:!w-11 max-md:!h-11 max-md:!min-w-[44px] max-md:!min-h-[44px] text-[var(--ink-muted)] hover:!text-rose-500"
									leftIcon={<X className="w-3 h-3" />}
								/>
							)}
						</div>
					);
				})}
				{compact && activeCategory === "all" && showAllQuickStamps && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setShowAllQuickStamps((prev) => !prev)}
						className="text-xs text-[var(--ink-muted)] hover:text-[var(--ink)] max-md:!min-h-[44px] max-md:!h-11"
						data-testid="toggle-all-quick-stamps-btn"
					>
						<span>Свернуть</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
});

OdontogramStampPalette.displayName = "OdontogramStampPalette";
