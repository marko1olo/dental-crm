/**
 * DENTE CRM — Единая встроенная База знаний с иллюстрациями (SSOT, Wave W82)
 *
 * - Грузится строго через React.lazy (0 КБ в cold-start бандле).
 * - 11 иллюстрированных разделов с адаптивными SVG-схемами (выноски 1–2–3).
 * - Клиентский поиск по заголовкам и живым синонимам врача/админа + фильтр по роли.
 * - Полностью на Dente*-примитивах (ResponsiveModalSurface, DenteSegmented, DenteInput, DenteButton).
 * - Адаптив 390x844 (>=44px тач-цели, 0px горизонтальный скролл).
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
	Network,
	Printer,
	Search,
	Sparkles,
	Stethoscope,
	Wrench,
	Zap,
} from "lucide-react";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { RoleOnboardingPanel } from "../onboarding/RoleOnboardingPanel";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { DenteButton, DenteEmptyState, DenteInput, DenteSegmented, ResponsiveModalSurface } from "../ui";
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
import { ClinicalHelpHotkeyBadge } from "../help/helpCatalog/ClinicalHelpHotkeyBadge";
import type { ClinicalGuideTab } from "../help/clinicalHelpCatalog";

export type KnowledgeBaseInitialTab = KnowledgeArticleId | ClinicalGuideTab | string;

export interface KnowledgeBaseHubModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialTab?: KnowledgeBaseInitialTab | undefined;
	readonly initialRoleFilter?: KnowledgeRoleFilter | undefined;
	readonly onStartTour?: ((trackId?: string) => void) | undefined;
	readonly onOpenShortcuts?: (() => void) | undefined;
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
		default:
			return BookOpen;
	}
}

export const KnowledgeBaseHubModal: React.FC<KnowledgeBaseHubModalProps> = React.memo(({
	isOpen,
	onClose,
	initialTab = "quick_start",
	initialRoleFilter = "all",
	onStartTour,
	onOpenShortcuts,
}) => {
	const resolvedInitialId = resolveKnowledgeArticleId(initialTab);
	const currentRole = useAppStore((s) => s.selectedWorkspaceRole);
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const [activeArticleId, setActiveArticleId] = useState<KnowledgeArticleId>(resolvedInitialId);
	const [selectedRole, setSelectedRole] = useState<KnowledgeRoleFilter>(initialRoleFilter);
	const [searchQuery, setSearchQuery] = useState("");
	const [mobileView, setMobileView] = useState<"list" | "detail">("list");
	const searchInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (!isOpen) return;
		const nextId = resolveKnowledgeArticleId(initialTab);
		setActiveArticleId(nextId);
		setSelectedRole(initialRoleFilter);
		setSearchQuery("");
		setMobileView(initialTab ? "detail" : "list");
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
			subtitle="Короткие инструкции со схемами по 11 разделам работы клиники"
			size="studio"
			mobilePresentation="fullscreen-sheet"
			testId="knowledge-base-hub-modal"
			headerActions={
				<>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<Keyboard className="w-4 h-4 shrink-0" />}
						onClick={handleOpenShortcutsOverlay}
						title="Открыть список горячих клавиш"
						data-testid="kb-shortcuts-btn"
					>
						<span className="hidden sm:inline">Клавиши</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						leftIcon={<Printer className="w-4 h-4 shrink-0" />}
						onClick={handlePrint}
						title="Распечатать инструкцию"
						aria-label="Распечатать инструкцию"
					/>
				</>
			}
			footer={
				<div className="flex w-full flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
					<div className="flex items-center gap-2">
						<span>База знаний клиники</span>
						<span>·</span>
						<span>{ILLUSTRATED_KB_ARTICLES.length} разделов со схемами</span>
					</div>
					<div className="flex items-center gap-2">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							leftIcon={<Gamepad2 className="w-3.5 h-3.5 shrink-0" />}
							onClick={() => handleLaunchTour(activeArticle.tourTrack)}
						>
							Интерактивный тренажёр
						</DenteButton>
						<kbd className="hidden sm:inline-block px-1.5 py-0.5 bg-[var(--paper)] border border-[var(--line)] rounded text-xs font-mono">
							Esc
						</kbd>
					</div>
				</div>
			}
		>
			<div className="flex h-full min-h-0 overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--paper)]">
				{/* Левая колонка: поиск, фильтр по ролям и список статей */}
				<aside
					className={`${
						mobileView === "detail" ? "hidden" : "flex"
					} sm:flex w-full sm:w-80 md:w-88 border-r border-[var(--line)] bg-[var(--paper-soft)] flex-col shrink-0 min-h-0 h-full overflow-hidden`}
					data-testid="kb-sidebar"
				>
					<div className="p-3 border-b border-[var(--line)] space-y-2.5 shrink-0 bg-[var(--paper)]">
						<DenteInput
							ref={searchInputRef}
							type="text"
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
							placeholder="Например: возврат чека, вычет, снимок"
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
							fullWidth
							ariaLabel="Фильтр статей по роли"
						/>
					</div>

					<div className="flex-1 overflow-y-auto p-2 space-y-1 min-h-0 overscroll-contain">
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
							filteredArticles.map((article) => {
								const isActive = activeArticle.id === article.id;
								const Icon = getArticleIcon(article.id);
								return (
									<DenteButton
										key={article.id}
										type="button"
										variant={isActive ? "secondary" : "ghost"}
										size="md"
										multiline
										fullWidth
										onClick={() => {
											setActiveArticleId(article.id);
											setMobileView("detail");
										}}
										className={`justify-start p-2.5 min-h-[48px] ${
											isActive
												? "border-[var(--primary)] bg-[var(--paper)]"
												: "border-transparent"
										}`}
										data-testid={`kb-nav-item-${article.id}`}
									>
										<div className="flex w-full items-start gap-2.5 text-left min-w-0">
											<div
												className={`p-2 rounded-lg shrink-0 mt-0.5 border ${
													isActive
														? "bg-[var(--primary-soft)] text-[var(--primary)] border-[var(--primary)]/30"
														: "bg-[var(--paper)] text-[var(--ink-muted)] border-[var(--line)]"
												}`}
											>
												<Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
											</div>

											<div className="min-w-0 flex-1 space-y-0.5">
												<div className="flex items-center justify-between gap-2">
													<span
														className={`text-xs font-semibold leading-snug ${
															isActive ? "text-[var(--primary)]" : "text-[var(--ink)]"
														}`}
													>
														{article.shortTitle}
													</span>
													<span className="text-xs text-[var(--ink-muted)] shrink-0">
														{article.readTimeLabel}
													</span>
												</div>
												<p className="m-0 text-xs text-[var(--ink-muted)] line-clamp-2 leading-snug">
													{article.summary}
												</p>
												{article.hotkeys.length > 0 ? (
													<div className="pt-1 flex items-center gap-1 flex-wrap">
														{article.hotkeys.slice(0, 2).map((key) => (
															<ClinicalHelpHotkeyBadge key={key} hotkey={key} />
														))}
													</div>
												) : null}
											</div>
										</div>
									</DenteButton>
								);
							})
						)}
					</div>
				</aside>

				{/* Правая колонка: иллюстрированная статья */}
				<main
					className={`${
						mobileView === "list" ? "hidden" : "flex"
					} sm:flex flex-1 flex-col min-w-0 overflow-hidden bg-[var(--paper)]`}
				>
					<div className="sm:hidden px-3 py-2 border-b border-[var(--line)] bg-[var(--paper-soft)] shrink-0">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" />}
							onClick={() => setMobileView("list")}
						>
							Все разделы
						</DenteButton>
					</div>

					<div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 min-h-0 overscroll-contain">
						{activeArticle.id === "quick_start" ? (
							<RoleOnboardingPanel
								role={currentRole}
								clinicMode={clinicMode}
								forceVisible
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
							onNavigateComplete={onClose}
							onLaunchTour={handleLaunchTour}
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
									className="text-[var(--primary)]"
								>
									{nextArticle.title}
								</DenteButton>
							</div>
						) : null}
					</div>
				</main>
			</div>
		</ResponsiveModalSurface>
	);
});

KnowledgeBaseHubModal.displayName = "KnowledgeBaseHubModal";
