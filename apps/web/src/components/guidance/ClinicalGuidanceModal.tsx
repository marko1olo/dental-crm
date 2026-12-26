/**
 * DENTE CRM — Clinical Keyboard Shortcuts & Guidance Modal Overlay
 *
 * Построена поверх канонических примитивов:
 * ResponsiveModalSurface (Max Modal Depth = 1), DenteInput, DenteSegmented, DenteButton
 * и живого реестра HotkeyScopeRegistry (F1 / Shift+?).
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ExternalLink, HelpCircle, Search, Sparkles } from "lucide-react";
import {
	CLINICAL_SHORTCUTS,
	type ClinicalShortcutItem,
	type ShortcutCategory,
	searchShortcuts,
	triggerClinicalShortcutEvent,
} from "../../lib/keyboardShortcuts";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import {
	hotkeyScopeRegistry,
	useHotkeyScope,
} from "../../lib/hotkeys/HotkeyScopeRegistry";
import { matchSmartClinicQuery } from "../../lib/search/smartClinicSearch";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import { DenteInput } from "../ui/DenteInput";
import { DenteSegmented } from "../ui/DenteSegmented";
import { DenteButton } from "../ui/DenteButton";
import { DenteEmptyState } from "../ui/DenteEmptyState";

export interface ClinicalGuidanceModalProps {
	readonly isOpen: boolean;
	readonly isMobileViewport?: boolean | undefined;
	readonly onClose: () => void;
	readonly onOpenHelpDrawer?: (tab?: string) => void;
}

const CATEGORY_OPTIONS: readonly { value: ShortcutCategory | "all"; label: string }[] = [
	{ value: "all", label: "Все" },
	{ value: "global", label: "Общие" },
	{ value: "visit", label: "Приём" },
	{ value: "odontogram", label: "Формула" },
	{ value: "cashier", label: "Касса" },
	{ value: "imaging", label: "Снимки" },
	{ value: "navigation", label: "Разделы" },
];

export const ClinicalGuidanceModal: React.FC<ClinicalGuidanceModalProps> = React.memo(({
	isOpen,
	isMobileViewport = false,
	onClose,
	onOpenHelpDrawer,
}) => {
	const [searchQuery, setSearchQuery] = useState("");
	const [activeCategory, setActiveCategory] = useState<ShortcutCategory | "all">("all");
	const [registryVersion, setRegistryVersion] = useState(0);
	const searchInputRef = useRef<HTMLInputElement>(null);

	useHotkeyScope("modal", isOpen, "shortcuts-cheatsheet");

	useEffect(() => {
		if (!isOpen) return;
		return hotkeyScopeRegistry.subscribe(() => {
			setRegistryVersion((v) => v + 1);
		});
	}, [isOpen]);

	useEffect(() => {
		if (!isOpen) return;
		setSearchQuery("");
		setActiveCategory("all");
		const timer = setTimeout(() => {
			searchInputRef.current?.focus();
		}, 50);
		return () => clearTimeout(timer);
	}, [isOpen]);

	const allShortcuts = useMemo((): ClinicalShortcutItem[] => {
		const liveEntries = hotkeyScopeRegistry.getCheatsheetEntries();
		const byCombo = new Map<string, ClinicalShortcutItem>();

		for (const item of CLINICAL_SHORTCUTS) {
			byCombo.set(item.keyCombination.toLowerCase(), item);
		}
		for (const live of liveEntries) {
			const keyCombo = live.keys.join("+");
			if (!byCombo.has(keyCombo.toLowerCase())) {
				byCombo.set(keyCombo.toLowerCase(), {
					id: live.id,
					title: live.title,
					keyCombination: keyCombo,
					keys: [...live.keys],
					description: live.description,
					category: live.category,
					...(live.context ? { context: live.context } : {}),
					badge: live.scope === "global" ? "Везде" : "Текущий экран",
				});
			}
		}
		return Array.from(byCombo.values());
	}, [registryVersion]);

	const [showAll, setShowAll] = useState(false);

	const filteredShortcuts = useMemo(() => {
		const baseList =
			searchQuery.trim().length === 0
				? allShortcuts
				: allShortcuts.filter(
						(item) =>
							matchSmartClinicQuery(
								[item.title, item.description, item.keyCombination, item.context, item.badge],
								searchQuery,
							).matched || searchShortcuts(searchQuery).some((s) => s.id === item.id),
				  );

		if (activeCategory === "all") return baseList;
		return baseList.filter((item) => item.category === activeCategory);
	}, [allShortcuts, searchQuery, activeCategory]);

	const visibleShortcuts = useMemo(() => {
		if (showAll || searchQuery.trim().length > 0 || activeCategory !== "all") {
			return filteredShortcuts;
		}
		return filteredShortcuts.slice(0, 6);
	}, [filteredShortcuts, showAll, searchQuery, activeCategory]);

	if (!isOpen) return null;

	const handleActionClick = (shortcut: ClinicalShortcutItem) => {
		if (shortcut.actionEvent) {
			triggerClinicalShortcutEvent(shortcut.actionEvent);
			onClose();
		}
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={isMobileViewport ? "Быстрые действия врача" : "Горячие клавиши врача"}
			subtitle={
				isMobileViewport
					? "Быстрые переходы у кресла без лишних шагов"
					: "Быстрая работа у кресла без лишних переходов (F1 или Shift+?)"
			}
			size="lg"
			testId="clinical-guidance-modal"
			footer={
				<div className="w-full flex flex-wrap items-center justify-between gap-2">
					{!isMobileViewport ? (
						<div className="hidden sm:flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
							<kbd className="px-1.5 py-0.5 bg-[var(--paper)] border border-[var(--line)] rounded text-xs font-mono">
								Esc
							</kbd>
							<span>для закрытия</span>
						</div>
					) : null}
					<div className="flex items-center gap-2 ml-auto flex-wrap">
						{onOpenHelpDrawer && (
							<DenteButton
								variant="secondary"
								size="md"
								leftIcon={<BookOpen />}
								onClick={() => {
									onClose();
									onOpenHelpDrawer();
								}}
							>
								Руководства
							</DenteButton>
						)}
						<DenteButton
							variant="primary"
							size="md"
							leftIcon={<Sparkles />}
							onClick={() => {
								onClose();
								emitClinicEvent("ui:start-doctor-tour");
							}}
						>
							Обучение
						</DenteButton>
					</div>
				</div>
			}
		>
			<div className="space-y-3">
				<DenteInput
					ref={searchInputRef}
					value={searchQuery}
					onChange={(e) => setSearchQuery(e.target.value)}
					onClear={() => setSearchQuery("")}
					leftIcon={<Search />}
					placeholder="Поиск клавиш и действий…"
					aria-label="Поиск горячих клавиш"
				/>

				<div className="hidden md:block">
					<DenteSegmented
						options={CATEGORY_OPTIONS}
						value={activeCategory}
						onChange={setActiveCategory}
						size="sm"
						ariaLabel="Категории горячих клавиш"
					/>
				</div>

				<div
					className="md:hidden p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] flex flex-wrap gap-1"
					role="tablist"
					aria-label="Категории горячих клавиш"
				>
					{CATEGORY_OPTIONS.map((opt) => {
						const isActive = activeCategory === opt.value;
						return (
							<DenteButton
								key={opt.value}
								type="button"
								variant={isActive ? "secondary" : "ghost"}
								size="sm"
								role="tab"
								aria-selected={isActive}
								onClick={() => setActiveCategory(opt.value)}
								className={`min-h-[44px] px-3 rounded-lg border-0 text-xs font-medium ${
									isActive
										? "bg-[var(--paper)] text-[var(--ink)] shadow-xs"
										: "bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
								}`}
							>
								{opt.label}
							</DenteButton>
						);
					})}
				</div>

				<div className="space-y-2.5">
					{filteredShortcuts.length === 0 ? (
						<DenteEmptyState
							icon={<HelpCircle />}
							title="Сочетания не найдены"
							description={`По запросу «${searchQuery}» ничего не найдено`}
							actionLabel="Сбросить фильтр"
							onAction={() => {
								setSearchQuery("");
								setActiveCategory("all");
							}}
						/>
					) : (
						<>
							<div className="grid grid-cols-1 md:grid-cols-2 gap-2">
								{visibleShortcuts.map((item, idx) => {
									const collapseOnMobile =
										!showAll &&
										searchQuery.trim().length === 0 &&
										activeCategory === "all" &&
										idx >= 2;
									return (
									<div
										key={item.id}
										className={`p-2.5 rounded-xl border border-[var(--line)]/70 bg-[var(--paper-soft)]/40 hover:bg-[var(--paper-soft)] transition-colors items-start justify-between gap-2.5 min-w-0 ${
											collapseOnMobile ? "hidden md:flex" : "flex"
										}`}
									>
										<div className="space-y-0.5 flex-1 min-w-0">
											<div className="flex items-center gap-1.5 flex-wrap">
												<span className="font-semibold text-sm text-[var(--ink)]">
													{item.title}
												</span>
												{item.badge && (
													<span className="h-5 px-2 inline-flex items-center rounded-full text-xs font-medium bg-[var(--teal-soft)] text-[var(--primary-text,var(--teal))]">
														{item.badge}
													</span>
												)}
											</div>
											<p className="m-0 text-xs text-[var(--ink-muted)] leading-snug">
												{item.description}
											</p>
										</div>

										<div className="flex items-center gap-1 shrink-0 pt-0.5">
											{!isMobileViewport ? (
												<div className="flex items-center gap-0.5">
													{item.keys.map((k, keyIdx) => (
														<React.Fragment key={`${item.id}-${k}-${keyIdx}`}>
															<kbd className="px-1.5 py-0.5 bg-[var(--paper)] border border-[var(--line)] rounded text-xs font-mono font-semibold text-[var(--ink)]">
																{k}
															</kbd>
															{keyIdx < item.keys.length - 1 && (
																<span className="text-xs text-[var(--ink-muted)]">+</span>
															)}
														</React.Fragment>
													))}
												</div>
											) : null}

											{item.actionEvent && (
												<DenteButton
													variant="ghost"
													size="sm"
													className="max-md:min-h-[44px] max-md:min-w-[44px] shrink-0"
													onClick={() => handleActionClick(item)}
													title={`Выполнить: ${item.title}`}
													aria-label={`Выполнить ${item.title}`}
													leftIcon={<ExternalLink />}
												/>
											)}
										</div>
									</div>
									);
								})}
							</div>

							{activeCategory === "all" && searchQuery.trim().length === 0 && filteredShortcuts.length > 6 && (
								<div className="flex justify-center pt-1">
									<DenteButton
										variant="secondary"
										size="sm"
										onClick={() => setShowAll((prev) => !prev)}
										data-testid="guidance-toggle-all-btn"
									>
										{showAll ? "Свернуть список" : `Показать все сочетания (${filteredShortcuts.length})`}
									</DenteButton>
								</div>
							)}
						</>
					)}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
});

ClinicalGuidanceModal.displayName = "ClinicalGuidanceModal";
