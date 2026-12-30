/**
 * DENTE CRM — Контекстная шторка Базы знаний (Reuse-First обёртка поверх единого SSOT, Wave W82).
 * Использует тот же каталог ILLUSTRATED_KB_ARTICLES и рендерер IllustratedKnowledgeArticleView,
 * без дублирования контента и без раздувания бандла.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Expand, HelpCircle, Keyboard, Printer, Search } from "lucide-react";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { useUiSurfaceStore } from "../../store/uiSurfaceStore";
import { GuidanceCheatSheet } from "../guidance/GuidanceCheatSheet";
import {
	KNOWLEDGE_ROLE_FILTERS,
	type KnowledgeArticleId,
	type KnowledgeRoleFilter,
	getKnowledgeArticleById,
	resolveKnowledgeArticleId,
	searchKnowledgeArticles,
} from "../help/knowledgeArticlesData";
import { IllustratedKnowledgeArticleView } from "../help/helpCatalog/IllustratedKnowledgeArticleView";
import type { ClinicalGuideTab } from "../help/clinicalHelpCatalog";
import { DenteButton, DenteDrawer, DenteEmptyState, DenteInput, DenteSegmented } from "../ui";

export interface HelpDrawerProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialTab?: ClinicalGuideTab | KnowledgeArticleId | string | undefined;
	readonly onOpenShortcutsModal?: (() => void) | undefined;
	readonly onOpenKnowledgeHub?: (() => void) | undefined;
}

export const HelpDrawer: React.FC<HelpDrawerProps> = React.memo(({
	isOpen,
	onClose,
	initialTab = "schedule",
	onOpenShortcutsModal,
	onOpenKnowledgeHub,
}) => {
	const [activeArticleId, setActiveArticleId] = useState<KnowledgeArticleId>(() =>
		resolveKnowledgeArticleId(initialTab),
	);
	const [selectedRole, setSelectedRole] = useState<KnowledgeRoleFilter>("all");
	const [searchQuery, setSearchQuery] = useState("");
	const searchInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (!isOpen) return;
		setActiveArticleId(resolveKnowledgeArticleId(initialTab));
		setSearchQuery("");
		setSelectedRole("all");
	}, [isOpen, initialTab]);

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

	const isFullScreenStudioActive = useUiSurfaceStore((s) => s.isFullScreenStudioActive);
	const hasPrimaryModal = useUiSurfaceStore((s) => s.hasPrimaryModal);

	useEffect(() => {
		if (isOpen && !isFullScreenStudioActive && !hasPrimaryModal) {
			useUiSurfaceStore.getState().openDrawer("help");
		} else if (useUiSurfaceStore.getState().activeDrawer === "help") {
			useUiSurfaceStore.getState().closeDrawer("help");
		}
	}, [isOpen, isFullScreenStudioActive, hasPrimaryModal]);

	const handlePrint = () => {
		if (typeof window !== "undefined") {
			window.print();
		}
	};

	const handleOpenHub = () => {
		onClose();
		if (onOpenKnowledgeHub) {
			onOpenKnowledgeHub();
		} else {
			useModalOrchestratorStore.getState().openStudio({
				kind: "knowledge_base",
				initialTab: activeArticle.id,
			});
		}
	};

	const roleOptions = useMemo(
		() =>
			KNOWLEDGE_ROLE_FILTERS.map((item) => ({
				value: item.value,
				label: item.shortLabel,
				title: item.label,
			})),
		[],
	);

	return (
		<DenteDrawer
			open={isOpen && !isFullScreenStudioActive}
			onClose={onClose}
			title="База знаний и справка"
			subtitle="Иллюстрированные инструкции по разделам программы"
			panelClassName="w-full max-w-3xl"
			testId="help-drawer"
			headerActions={
				<>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={handleOpenHub}
						title="Открыть Базу знаний на весь экран"
						aria-label="Развернуть на весь экран"
						leftIcon={<Expand className="w-4 h-4 shrink-0" />}
					/>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={handlePrint}
						title="Распечатать эту памятку"
						aria-label="Распечатать памятку"
						leftIcon={<Printer className="w-4 h-4 shrink-0" />}
					/>
				</>
			}
			footer={
				<div className="w-full flex flex-wrap items-center justify-between gap-2 text-xs">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleOpenHub}
						leftIcon={<BookOpen className="w-3.5 h-3.5 shrink-0" />}
					>
						Открыть на весь экран
					</DenteButton>
					<div className="flex items-center gap-1.5 text-[var(--ink-muted)]">
						<kbd className="px-1.5 py-0.5 bg-[var(--paper)] border border-[var(--line)] rounded text-xs font-mono">
							Esc
						</kbd>
						<span>закрыть</span>
					</div>
				</div>
			}
		>
			<div className="space-y-4" data-testid="help-drawer-content">
				<div className="pb-3 border-b border-[var(--line)] space-y-2.5">
					<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
						<DenteInput
							ref={searchInputRef}
							type="text"
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
							onClear={() => setSearchQuery("")}
							leftIcon={<Search className="w-4 h-4 shrink-0" />}
							placeholder="Например: возврат чека, вычет, снимок"
							aria-label="Поиск по справке"
							containerClassName="flex-1 min-w-0"
						/>

						{onOpenShortcutsModal ? (
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								onClick={() => {
									onClose();
									onOpenShortcutsModal();
								}}
								leftIcon={<Keyboard className="w-4 h-4 shrink-0" />}
								className="shrink-0"
							>
								Клавиши
							</DenteButton>
						) : null}
					</div>

					<DenteSegmented
						options={roleOptions}
						value={selectedRole}
						onChange={setSelectedRole}
						size="sm"
						fullWidth
						ariaLabel="Фильтр справки по роли"
					/>

					<div className="flex flex-wrap gap-1.5">
						{filteredArticles.map((article) => {
							const isActive = activeArticle.id === article.id;
							return (
								<DenteButton
									key={article.id}
									type="button"
									variant={isActive ? "secondary" : "ghost"}
									size="sm"
									onClick={() => setActiveArticleId(article.id)}
									className={
										isActive
											? "border-[var(--primary)] bg-[var(--teal-soft)] text-[var(--primary-text)] font-semibold"
											: "text-[var(--ink-muted)]"
									}
								>
									{article.shortTitle}
								</DenteButton>
							);
						})}
					</div>
				</div>

				{filteredArticles.length === 0 ? (
					<DenteEmptyState
						icon={<HelpCircle className="w-6 h-6" />}
						title="Инструкции не найдены"
						description={`По запросу «${searchQuery}» ничего не совпало. Попробуйте другое слово или сбросьте фильтр.`}
						actionLabel="Сбросить поиск"
						onAction={() => {
							setSearchQuery("");
							setSelectedRole("all");
						}}
					/>
				) : (
					<IllustratedKnowledgeArticleView
						article={activeArticle}
						compact
						onNavigateComplete={onClose}
						onLaunchTour={(trackId) => {
							onClose();
							emitClinicEvent("ui:start-doctor-tour", trackId ? { trackId } : undefined);
						}}
					/>
				)}

				<div className="pt-2">
					<GuidanceCheatSheet onOpenFullModal={onOpenShortcutsModal} />
				</div>
			</div>
		</DenteDrawer>
	);
});

HelpDrawer.displayName = "HelpDrawer";
