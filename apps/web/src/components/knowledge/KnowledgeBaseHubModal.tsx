/**
 * DENTE CRM — Единая встроенная База знаний 2.0 с реальными аннотированными скриншотами (SSOT, Wave W82)
 *
 * - Грузится строго через React.lazy (0 КБ в cold-start бандле).
 * - 11 разделов с реальными Light/Dark WebP-скриншотами, интерактивными выносками ① ② ③ и Zoom Lightbox.
 * - Клиентский поиск по заголовкам и живым синонимам врача/админа + фильтр по роли (без «Рук.»).
 * - Фиксы VC-14 (0px наезда описаний на хоткеи в сайдбаре, без line-clamp-2), VC-21 (единый ghost-стиль шапки на 390px).
 * - Кнопки «Обзор программы» (слайд-шоу) и «Показать подсказки снова» (сброс контекстных подсказок).
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
	ArrowLeft,
	ArrowRight,
	BarChart3,
	BookOpen,
	Boxes,
	Calendar,
	Compass,
	CreditCard,
	FileText,
	Gamepad2,
	HelpCircle,
	Keyboard,
	Megaphone,
	Monitor,
	MoreHorizontal,
	Network,
	PlayCircle,
	Printer,
	RotateCcw,
	Search,
	Sparkles,
	Stethoscope,
	Wrench,
	Zap,
} from "lucide-react";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { safeLocalStorageSetItem } from "../../lib/safeLocalStorage";
import { navigateClinicHash } from "../../router/hashRouteBus";
import {
	ROLE_ONBOARDING_DISMISSED_KEY,
	RoleOnboardingPanel,
} from "../onboarding/RoleOnboardingPanel";
import { resetAllContextualScreenHints } from "../onboarding/ContextualScreenHint";
import { resetWelcomeSlideshowDismissal } from "../onboarding/WelcomeSlideshowModal";
import { showToast } from "../GlobalToast";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import {
	DenteButton,
	DenteDropdownMenu,
	DenteEmptyState,
	DenteInput,
	DenteSegmented,
	ResponsiveModalSurface,
} from "../ui";
import {
	ILLUSTRATED_KB_ARTICLES,
	KNOWLEDGE_ROLE_FILTERS,
	type KnowledgeArticleId,
	type KnowledgeRoleFilter,
	getKnowledgeArticleById,
	resolveKnowledgeArticleId,
	searchKnowledgeArticles,
} from "../help/knowledgeArticlesData";
import { IllustratedKnowledgeArticleView } from "../help/helpCatalog/IllustratedKnowledgeArticleView";
import type { ClinicalGuideTab } from "../help/clinicalHelpCatalog";

export type KnowledgeBaseInitialTab = KnowledgeArticleId | ClinicalGuideTab | string;

export interface KnowledgeBaseHubModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialTab?: KnowledgeBaseInitialTab | undefined;
	readonly initialRoleFilter?: KnowledgeRoleFilter | undefined;
	readonly onStartTour?: ((trackId?: string) => void) | undefined;
	readonly onOpenShortcuts?: (() => void) | undefined;
	readonly onOpenWelcomeSlideshow?: (() => void) | undefined;
}

function getArticleIcon(id: KnowledgeArticleId) {
	switch (id) {
		case "quick_start":
			return Compass;
		case "schedule":
			return Calendar;
		case "medical_record":
			return FileText;
		case "odontogram_plans":
			return Stethoscope;
		case "imaging_cbct":
			return Zap;
		case "cashbox":
			return CreditCard;
		case "warehouse_sanpin":
			return Boxes;
		case "dental_lab":
			return Wrench;
		case "ai_copilot":
			return Sparkles;
		case "lan_backup":
			return Network;
		case "analytics_payroll":
			return BarChart3;
		case "install_windows":
			return Monitor;
		case "leads_marketing":
			return Megaphone;
		default:
			return BookOpen;
	}
}

const KB_SIDEBAR_GROUPS: ReadonlyArray<{
	readonly id: string;
	readonly label: string;
	readonly articleIds: readonly KnowledgeArticleId[];
}> = [
	{
		id: "start_clinical",
		label: "Старт и приём",
		articleIds: ["quick_start", "schedule", "medical_record", "odontogram_plans"],
	},
	{
		id: "imaging_finance",
		label: "Снимки, касса и рост",
		articleIds: ["imaging_cbct", "cashbox", "leads_marketing", "analytics_payroll"],
	},
	{
		id: "supply_lab",
		label: "Склад и лаборатория",
		articleIds: ["warehouse_sanpin", "dental_lab"],
	},
	{
		id: "assistant_system",
		label: "Ассистент и система",
		articleIds: ["ai_copilot", "lan_backup", "install_windows"],
	},
];

export const KnowledgeBaseHubModal: React.FC<KnowledgeBaseHubModalProps> = React.memo(({
	isOpen,
	onClose,
	initialTab = "quick_start",
	initialRoleFilter = "all",
	onStartTour,
	onOpenShortcuts,
	onOpenWelcomeSlideshow,
}) => {
	const resolvedInitialId = resolveKnowledgeArticleId(initialTab);
	const currentRole = useAppStore((s) => s.selectedWorkspaceRole);
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const [activeArticleId, setActiveArticleId] = useState<KnowledgeArticleId>(resolvedInitialId);
	const [selectedRole, setSelectedRole] = useState<KnowledgeRoleFilter>(initialRoleFilter);
	const [searchQuery, setSearchQuery] = useState("");
	const [mobileView, setMobileView] = useState<"list" | "detail">("list");
	const [isIllustrationZoomed, setIsIllustrationZoomed] = useState(false);
	const searchInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (!isOpen) return;
		const nextId = resolveKnowledgeArticleId(initialTab);
		setActiveArticleId(nextId);
		setSelectedRole(initialRoleFilter);
		setSearchQuery("");
		setMobileView(initialTab ? "detail" : "list");
		setIsIllustrationZoomed(false);
	}, [isOpen, initialTab, initialRoleFilter]);

	const filteredArticles = useMemo(
		() => searchKnowledgeArticles(searchQuery, selectedRole),
		[searchQuery, selectedRole],
	);

	useEffect(() => {
		if (
			filteredArticles.length > 0 &&
			!filteredArticles.some((article) => article.id === activeArticleId)
		) {
			const first = filteredArticles[0];
			if (first) {
				setActiveArticleId(first.id);
			}
		}
	}, [filteredArticles, activeArticleId]);

	const activeArticle = useMemo(
		() => getKnowledgeArticleById(activeArticleId),
		[activeArticleId],
	);

	const nextArticle = useMemo(() => {
		const index = filteredArticles.findIndex((article) => article.id === activeArticle.id);
		if (index >= 0 && index < filteredArticles.length - 1) {
			return filteredArticles[index + 1] ?? null;
		}
		return null;
	}, [filteredArticles, activeArticle.id]);

	const handlePrint = () => {
		if (typeof window !== "undefined") {
			window.print();
		}
	};

	const handleLaunchTour = (trackId?: string) => {
		onClose();
		if (onStartTour) {
			onStartTour(trackId);
		} else {
			emitClinicEvent("ui:start-doctor-tour", trackId ? { trackId } : undefined);
		}
	};

	const handleOpenShortcutsOverlay = () => {
		onClose();
		if (onOpenShortcuts) {
			onOpenShortcuts();
		} else {
			emitClinicEvent("ui:open-shortcuts");
		}
	};

	const handleOpenOverviewSlideshow = () => {
		onClose();
		if (onOpenWelcomeSlideshow) {
			onOpenWelcomeSlideshow();
		} else {
			emitClinicEvent("ui:open-welcome-slideshow", {
				role: currentRole ?? undefined,
				clinicMode: clinicMode ?? undefined,
			});
		}
	};

	const handleResetHints = () => {
		resetAllContextualScreenHints();
		resetWelcomeSlideshowDismissal();
		safeLocalStorageSetItem(ROLE_ONBOARDING_DISMISSED_KEY, "false");
		showToast("Контекстные подсказки на экранах снова включены", "info");
	};

	const roleSegmentOptions = useMemo(
		() =>
			KNOWLEDGE_ROLE_FILTERS.map((item) => ({
				value: item.value,
				label: item.shortLabel,
				title: item.label,
				testId: `kb-role-filter-${item.value}`,
			})),
		[],
	);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Обучение и База знаний DENTE"
			mobileTitle="База знаний"
			subtitle="Пошаговые разборы с пояснениями на экранах и схемами"
			hideSubtitleOnMobile
			inlineMobileHeaderActions
			fillBody
			size="studio"
			mobilePresentation="fullscreen-sheet"
			testId="knowledge-base-hub-modal"
			headerActions={
				<div className="flex items-center gap-1 shrink-0">
					{mobileView === "detail" ? (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" />}
							onClick={() => setMobileView("list")}
							className="sm:hidden max-md:min-h-[44px] max-md:[&.dente-ui-btn]:px-2"
							aria-label="Все разделы"
							title="Все разделы"
							data-testid="kb-mobile-back-btn"
						>
							Разделы
						</DenteButton>
					) : null}
					<div className="hidden sm:flex items-center gap-1">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							leftIcon={<PlayCircle className="w-4 h-4 shrink-0" />}
							onClick={handleOpenOverviewSlideshow}
							title="Открыть визуальный обзор программы"
							aria-label="Обзор программы"
							data-testid="kb-overview-slideshow-btn"
						>
							Обзор программы
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							leftIcon={<Keyboard className="w-4 h-4 shrink-0" />}
							onClick={handleOpenShortcutsOverlay}
							title="Открыть список горячих клавиш"
							aria-label="Горячие клавиши"
							data-testid="kb-shortcuts-btn"
						>
							Клавиши
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							leftIcon={<Printer className="w-4 h-4 shrink-0" />}
							onClick={handlePrint}
							title="Распечатать инструкцию"
							aria-label="Распечатать инструкцию"
							data-testid="kb-print-btn"
						/>
					</div>
					<div className="sm:hidden">
						<DenteDropdownMenu
							title="Действия"
							testId="kb-mobile-more-menu"
							trigger={
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									leftIcon={<MoreHorizontal className="w-5 h-5 shrink-0" />}
									aria-label="Ещё действия"
									title="Ещё действия"
									className="w-11 h-11 min-w-[44px] min-h-[44px]"
									data-testid="kb-mobile-more-btn"
								/>
							}
							items={[
								{
									id: "overview",
									label: "Обзор программы",
									icon: <PlayCircle className="w-4 h-4" />,
									onSelect: handleOpenOverviewSlideshow,
								},
								{
									id: "shortcuts",
									label: "Клавиши",
									icon: <Keyboard className="w-4 h-4" />,
									onSelect: handleOpenShortcutsOverlay,
								},
								{
									id: "print",
									label: "Распечатать инструкцию",
									icon: <Printer className="w-4 h-4" />,
									onSelect: handlePrint,
								},
							]}
						/>
					</div>
				</div>
			}
			footer={
				<div className="flex w-full items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
					<div className="hidden sm:flex items-center gap-2 shrink-0">
						<span>{ILLUSTRATED_KB_ARTICLES.length} разделов с экранами и схемами</span>
					</div>
					<div className="flex flex-nowrap items-center gap-1.5 max-sm:w-full">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
							onClick={handleResetHints}
							className="max-md:min-h-[44px] max-sm:flex-1 max-sm:min-w-0 max-sm:[&.dente-ui-btn]:px-2 max-sm:[&.dente-ui-btn]:gap-1 max-sm:[&.dente-ui-btn]:text-xs"
							data-testid="kb-reset-hints-btn"
						>
							Показать подсказки
						</DenteButton>
						<span aria-hidden="true" className="h-4 w-px bg-[var(--line)] shrink-0 sm:hidden" />
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							leftIcon={<Gamepad2 className="w-3.5 h-3.5 shrink-0" />}
							onClick={() => handleLaunchTour(activeArticle.tourTrack)}
							className="max-md:min-h-[44px] max-sm:flex-1 max-sm:min-w-0 max-sm:[&.dente-ui-btn]:px-2 max-sm:[&.dente-ui-btn]:gap-1 max-sm:[&.dente-ui-btn]:text-xs"
						>
							Открыть тренажёр
						</DenteButton>
						<kbd className="hidden sm:inline-block px-1.5 py-0.5 bg-[var(--paper)] border border-[var(--line)] rounded text-xs font-mono">
							Esc
						</kbd>
					</div>
				</div>
			}
		>
			<div className="flex h-full min-h-0 overflow-hidden bg-[var(--paper)]">
				{/* Левая колонка: поиск, фильтр по ролям и чистый список статей без клавишного шума */}
				<aside
					className={`${
						isIllustrationZoomed
							? "hidden"
							: mobileView === "detail"
								? "hidden sm:flex"
								: "flex sm:flex"
					} w-full sm:w-[320px] md:w-[348px] border-r border-[var(--line)] bg-[var(--paper-soft)]/55 flex-col shrink-0 min-h-0 h-full overflow-hidden`}
					data-testid="kb-sidebar"
				>
					<div className="p-2.5 sm:p-3 border-b border-[var(--line)] space-y-2 shrink-0 bg-[var(--paper)]">
						<DenteInput
							ref={searchInputRef}
							type="text"
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
							placeholder="Возврат чека, вычет, снимок"
							aria-label="Поиск по Базе знаний"
							leftIcon={<Search className="w-4 h-4 shrink-0" />}
							onClear={() => setSearchQuery("")}
							data-testid="kb-search-input"
						/>

						<DenteSegmented
							options={roleSegmentOptions}
							value={selectedRole}
							onChange={setSelectedRole}
							size="sm"
							ariaLabel="Фильтр статей по роли"
							className="w-full"
						/>
					</div>

					<div className="relative flex-1 min-h-0 flex flex-col">
					<div className="flex-1 overflow-y-auto px-2 py-2 pb-10 space-y-4 min-h-0 overscroll-contain">
						{filteredArticles.length === 0 ? (
							<DenteEmptyState
								icon={<HelpCircle className="w-6 h-6" />}
								title="Статьи не найдены"
								description={`По запросу «${searchQuery}» ничего не совпало. Попробуйте другое слово или сбросьте фильтр.`}
								actionLabel="Сбросить поиск"
								onAction={() => {
									setSearchQuery("");
									setSelectedRole("all");
								}}
							/>
						) : (
							(() => {
								const groupedIds = new Set<KnowledgeArticleId>();
								const renderedGroups = KB_SIDEBAR_GROUPS.map((group) => {
									const items = group.articleIds
										.map((id) => filteredArticles.find((a) => a.id === id))
										.filter((a): a is NonNullable<typeof a> => Boolean(a));
									for (const item of items) groupedIds.add(item.id);
									return { ...group, items };
								}).filter((g) => g.items.length > 0);
								const ungrouped = filteredArticles.filter((a) => !groupedIds.has(a.id));
								if (ungrouped.length > 0) {
									renderedGroups.push({
										id: "other",
										label: "Другие разделы",
										articleIds: ungrouped.map((a) => a.id),
										items: ungrouped,
									});
								}
								return renderedGroups.map((group) => (
									<div key={group.id} className="space-y-2" data-testid={`kb-sidebar-group-${group.id}`}>
										<div className="px-2.5 text-[11px] font-semibold text-[var(--ink-muted)] tracking-wide">
											{group.label}
										</div>
										<div className="space-y-2">
											{group.items.map((article) => {
												const isActive = activeArticle.id === article.id;
												const Icon = getArticleIcon(article.id);
												return (
													<DenteButton
														key={article.id}
														type="button"
														variant="ghost"
														size="md"
														multiline
														fullWidth
														onClick={() => {
															setActiveArticleId(article.id);
															setMobileView("detail");
														}}
														className={`justify-start px-2.5 py-2 min-h-[46px] rounded-xl transition-colors ${
															isActive
																? "bg-[var(--teal-soft)]/55 text-[var(--ink)]"
																: "hover:bg-[var(--paper-soft)]"
														}`}
														data-testid={`kb-nav-item-${article.id}`}
													>
														<div className="flex w-full items-start gap-2.5 text-left min-w-0">
															<div
																className={`p-1.5 rounded-lg shrink-0 mt-0.5 ${
																	isActive
																		? "bg-[var(--teal-soft)] text-[var(--primary-text)]"
																		: "bg-[var(--paper-soft)] text-[var(--ink-muted)]"
																}`}
															>
																<Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
															</div>

															<div className="min-w-0 flex-1">
																<div className="flex items-center justify-between gap-2">
																	<span
																		className={`text-xs font-semibold leading-snug ${
																			isActive ? "text-[var(--primary-text)]" : "text-[var(--ink)]"
																		}`}
																	>
																		{article.shortTitle}
																	</span>
																	<span className="text-xs text-[var(--ink-muted)] whitespace-nowrap shrink-0">
																		{article.readTimeLabel}
																	</span>
																</div>
																<div className="mt-0.5 text-xs text-[var(--ink-muted)] leading-snug">
																	{article.navSummary}
																</div>
															</div>
														</div>
													</DenteButton>
												);
											})}
										</div>
									</div>
								));
							})()
						)}
					</div>
					<div
						aria-hidden="true"
						className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-[var(--paper-soft)] via-[var(--paper-soft)]/80 to-transparent"
					/>
					</div>
				</aside>

				{/* Правая колонка: иллюстрированная статья */}
				<main
					className={`${
						mobileView === "list" ? "hidden" : "flex"
					} sm:flex relative flex-1 flex-col min-w-0 overflow-hidden bg-[var(--paper)]`}
				>
					<div className="flex-1 overflow-y-auto px-1 py-1 pb-6 sm:px-5 sm:py-3 sm:pb-8 space-y-4 sm:space-y-5 min-h-0 overscroll-contain">
						{activeArticle.id === "quick_start" ? (
							<RoleOnboardingPanel
								role={currentRole}
								clinicMode={clinicMode}
								forceVisible
								frameless
								showDismissButton={false}
								showCollapseButton={false}
								compactCards
								onOpenArticle={(articleId) => {
									setActiveArticleId(articleId);
									setMobileView("detail");
								}}
								onOpenStep={(step) => {
									onClose();
									emitClinicEvent("ui:close-modals");
									navigateClinicHash({
										view: step.targetView,
										...(step.targetSubTab ? { subTab: step.targetSubTab } : {}),
										preserveParams: true,
									});
								}}
							/>
						) : null}

						<IllustratedKnowledgeArticleView
							article={activeArticle}
							hidePrimaryCta={activeArticle.id === "quick_start"}
							onNavigateComplete={onClose}
							onLaunchTour={handleLaunchTour}
							onIllustrationZoomChange={setIsIllustrationZoomed}
						/>

						{nextArticle ? (
							<div className="pt-4 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
								<span className="text-xs text-[var(--ink-muted)]">Следующий раздел:</span>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									rightIcon={<ArrowRight className="w-4 h-4 shrink-0" />}
									onClick={() => setActiveArticleId(nextArticle.id)}
									className="text-[var(--primary-text)] max-md:min-h-[44px]"
								>
									{nextArticle.title}
								</DenteButton>
							</div>
						) : null}
					</div>
					<div
						aria-hidden="true"
						className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-[var(--paper)] via-[var(--paper)]/80 to-transparent"
					/>
				</main>
			</div>
		</ResponsiveModalSurface>
	);
});

KnowledgeBaseHubModal.displayName = "KnowledgeBaseHubModal";
