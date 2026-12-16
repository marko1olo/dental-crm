/**
 * DENTE CRM — Knowledge Base & Learning Hub Modal (Fullscreen Studio)
 *
 * Authority: .agents/THE_HAMMER_MASTER_PROMPT.md & Rule 7 Universal 3-Tier Architecture
 * Tier 3 Studio / Knowledge Hub: 2-pane responsive interactive learning center.
 * Apple HIG: Full mobile responsiveness (390x844), 0px horizontal scroll, touch targets >= 44px.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
	ArrowLeft,
	ArrowRight,
	BarChart3,
	BookOpen,
	Boxes,
	Calendar,
	CreditCard,
	FileSpreadsheet,
	FileText,
	Flame,
	Gamepad2,
	HelpCircle,
	Keyboard,
	Network,
	PhoneCall,
	Printer,
	Search,
	Sparkles,
	Wrench,
	Zap,
} from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import {
	CLINICAL_GUIDES,
	ClinicalGuideRenderer,
	ClinicalHelpHotkeyBadge,
	GUIDE_CATEGORIES,
	type ClinicalGuideCategory,
	type ClinicalGuideTab,
	getGuideById,
	searchClinicalGuides,
} from "../help";
import { emitClinicEvent } from "../../lib/clinicEventBus";

export interface KnowledgeBaseHubModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialTab?: ClinicalGuideTab;
	readonly onStartTour?: (trackId?: string) => void;
	readonly onOpenShortcuts?: () => void;
}

export const KnowledgeBaseHubModal: React.FC<KnowledgeBaseHubModalProps> = React.memo(({
	isOpen,
	onClose,
	initialTab = "schedule",
	onStartTour,
	onOpenShortcuts,
}) => {
	const [activeTab, setActiveTab] = useState<ClinicalGuideTab>(initialTab);
	const [selectedCategory, setSelectedCategory] = useState<ClinicalGuideCategory | "all">("all");
	const [searchQuery, setSearchQuery] = useState("");
	const [mobileView, setMobileView] = useState<"list" | "detail">("list");
	const searchInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (isOpen) {
			if (initialTab) {
				setActiveTab(initialTab);
			}
			setSearchQuery("");
			setSelectedCategory("all");
			setMobileView("list");
		}
	}, [isOpen, initialTab]);

	const filteredGuides = useMemo(() => {
		let list = searchQuery.trim() ? searchClinicalGuides(searchQuery) : CLINICAL_GUIDES;
		if (selectedCategory !== "all") {
			list = list.filter((g) => g.category === selectedCategory);
		}
		return list;
	}, [searchQuery, selectedCategory]);

	useEffect(() => {
		if (filteredGuides.length > 0 && !filteredGuides.some((g) => g.id === activeTab)) {
			const first = filteredGuides[0];
			if (first) {
				setActiveTab(first.id);
			}
		}
	}, [filteredGuides, activeTab]);

	const activeGuideMeta = useMemo(() => getGuideById(activeTab), [activeTab]);

	const nextGuide = useMemo(() => {
		const currentIndex = CLINICAL_GUIDES.findIndex((g) => g.id === activeTab);
		if (currentIndex >= 0 && currentIndex < CLINICAL_GUIDES.length - 1) {
			return CLINICAL_GUIDES[currentIndex + 1];
		}
		return null;
	}, [activeTab]);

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

	const getGuideIcon = (id: ClinicalGuideTab) => {
		switch (id) {
			case "schedule": return Calendar;
			case "odontogram": return Sparkles;
			case "medical_record": return FileText;
			case "cashier": return CreditCard;
			case "imaging": return Zap;
			case "treatment_plans": return FileSpreadsheet;
			case "dental_lab": return Wrench;
			case "inventory": return Boxes;
			case "sanpin": return Flame;
			case "leads": return PhoneCall;
			case "lan_mesh": return Network;
			case "analytics": return BarChart3;
			default: return BookOpen;
		}
	};

	const getTourTrackForGuide = (id: ClinicalGuideTab): string => {
		switch (id) {
			case "schedule":
			case "cashier":
			case "leads":
			case "analytics":
				return "reception_admin";
			case "imaging":
				return "imaging_diagnostics";
			default:
				return "solo_doctor";
		}
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Обучение и База знаний DENTE"
			mobileTitle="База знаний"
			subtitle="Практическое руководство по всем 12 модулям стоматологической CRM без канцелярита"
			size="studio"
			testId="knowledge-base-hub-modal"
			headerActions={(
				<>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						leftIcon={<Gamepad2 className="w-4 h-4 shrink-0" />}
						onClick={() => handleLaunchTour(getTourTrackForGuide(activeTab))}
						title="Запустить интерактивный обучающий квест с подсветкой кнопок"
					>
						<span className="hidden md:inline">Интерактивный тренажёр</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<Keyboard size={15} className="text-teal-500" />}
						onClick={handleOpenShortcutsOverlay}
						title="Шпаргалка горячих клавиш (?)"
					>
						<span className="hidden sm:inline">Клавиши</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						leftIcon={<Printer size={16} />}
						onClick={handlePrint}
						title="Печать текущего руководства"
						aria-label="Печать руководства"
					/>
				</>
			)}
			footer={(
				<div className="flex w-full items-center justify-between text-[11px] text-[var(--muted)]">
					<div className="flex items-center gap-3">
						<span>Система клинического обучения DENTE</span>
						<span>•</span>
						<span className="text-[var(--primary)] font-medium">Справочный центр клиники</span>
					</div>
					<div className="flex items-center gap-2">
						<kbd className="px-1.5 py-0.5 bg-[var(--paper)] border border-[var(--line)] rounded text-[11px] font-mono">
							Esc
						</kbd>
						<span>закрыть</span>
					</div>
				</div>
			)}
		>
			<div className="flex h-full min-h-0 overflow-hidden">
					{/* Left Sidebar: Navigation & Guide List */}
					<aside
						className={`${
							mobileView === "detail" ? "hidden" : "flex"
						} sm:flex w-full sm:w-80 md:w-88 border-r border-[var(--line)] bg-[var(--paper-soft)] flex-col shrink-0 min-h-0 h-full overflow-hidden`}
					>
						{/* Search Bar */}
						<div className="p-3 border-b border-[var(--line)] space-y-2 shrink-0 bg-[var(--paper)]">
							<DenteInput
								ref={searchInputRef}
								type="text"
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
								placeholder="Поиск по темам, кнопкам и клавишам..."
								leftIcon={<Search size={14} />}
								onClear={() => setSearchQuery("")}
							/>

							{/* Category Filters */}
							<div className="flex flex-wrap items-center gap-1.5 text-xs">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => setSelectedCategory("all")}
									className={`shrink-0 ${
										selectedCategory === "all"
											? "bg-[var(--primary-soft)] text-[var(--primary)] border-[var(--primary)]/30 font-semibold"
											: "text-[var(--muted)] hover:text-[var(--ink)]"
									}`}
								>
									<span>{`Все (${CLINICAL_GUIDES.length})`}</span>
								</DenteButton>
								{GUIDE_CATEGORIES.map((cat) => (
									<DenteButton
										key={cat.id}
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => setSelectedCategory(cat.id)}
										className={`shrink-0 ${
											selectedCategory === cat.id
												? "bg-[var(--primary-soft)] text-[var(--primary)] border-[var(--primary)]/30 font-semibold"
												: "text-[var(--muted)] hover:text-[var(--ink)]"
										}`}
									>
										<span>{cat.label}</span>
									</DenteButton>
								))}
							</div>
						</div>

						{/* Guides Scrollable List */}
						<div className="flex-1 overflow-y-auto p-2 space-y-1 min-h-0 overscroll-contain">
							{filteredGuides.length === 0 ? (
								<div className="py-12 text-center text-[var(--muted)] space-y-1">
									<HelpCircle size={24} className="mx-auto text-[var(--muted)]/50" />
									<p className="text-xs font-semibold">Ничего не найдено</p>
									<p className="text-[11px]">Попробуйте другой поисковый запрос</p>
								</div>
							) : (
								<>
									{filteredGuides.map((guide) => {
										const isActive = activeTab === guide.id;
										const Icon = getGuideIcon(guide.id);

										return (
											<DenteButton
												key={guide.id}
												type="button"
												variant={isActive ? "secondary" : "ghost"}
												size="md"
												multiline
												fullWidth
												onClick={() => {
													setActiveTab(guide.id);
													setMobileView("detail");
												}}
												className="justify-start p-2 min-h-[48px]"
												style={isActive ? { borderColor: "#14b8a6" } : undefined}
											>
												<div className="flex w-full items-start gap-2.5 text-left">
													<div
														className={`p-2 rounded-lg shrink-0 mt-0.5 ${
															isActive
																? "bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary)]/30"
																: "bg-[var(--paper)] text-[var(--muted)] border border-[var(--line)]"
														}`}
													>
														<Icon size={16} />
													</div>

													<div className="min-w-0 flex-1">
													<div className="flex items-center justify-between gap-1 mb-0.5">
														<span
															className={`text-xs font-semibold truncate ${
																isActive ? "text-teal-700 dark:text-teal-300" : "text-[var(--ink)]"
															}`}
														>
															{guide.shortTitle}
														</span>
														<span className="text-xs px-1.5 py-0.5 rounded bg-[var(--paper)] border border-[var(--line)] text-[var(--muted)] shrink-0 font-medium">
															{guide.badge}
														</span>
													</div>
													<p className="text-xs text-[var(--muted)] line-clamp-2 leading-relaxed">
														{guide.description}
													</p>

													{guide.hotkeys && guide.hotkeys.length > 0 && (
														<div className="mt-1 flex items-center gap-1 flex-wrap">
															{guide.hotkeys.slice(0, 2).map((key) => (
																<ClinicalHelpHotkeyBadge key={key} hotkey={key} />
															))}
														</div>
													)}
													</div>
												</div>
											</DenteButton>
										);
									})}
									<div className="pt-2 mt-1 border-t border-[var(--line)]">
										<DenteButton
											type="button"
											variant="secondary"
											size="md"
											fullWidth
											leftIcon={<Gamepad2 size={15} />}
											onClick={() => handleLaunchTour("solo_doctor")}
											className="bg-[var(--primary-soft)] text-[var(--primary)] border-[var(--primary)]/30 font-semibold hover:bg-[var(--primary)]/15"
										>
											<span>Интерактивный тур врача</span>
										</DenteButton>
									</div>
								</>
							)}
						</div>
					</aside>

					{/* Right Pane: Active Guide Full Content */}
					<main
						className={`${
							mobileView === "list" ? "hidden" : "flex"
						} sm:flex flex-1 flex-col min-w-0 overflow-hidden bg-[var(--paper)]`}
					>
						{/* Mobile Back Button Bar */}
						<div className="sm:hidden px-4 py-2 border-b border-[var(--line)] bg-[var(--paper-soft)] shrink-0">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								leftIcon={<ArrowLeft size={14} />}
								onClick={() => setMobileView("list")}
								className="text-teal-600 dark:text-teal-400 font-semibold"
							>
								<span>Все разделы руководства</span>
							</DenteButton>
						</div>

						{/* Guide Content Header */}
						{activeGuideMeta && (
							<div className="p-4 border-b border-[var(--line)] bg-[var(--paper-soft)]/50 shrink-0">
								<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
									<div>
										<div className="flex items-center gap-2 mb-1 flex-wrap">
											<span className="text-xs font-semibold tracking-wider text-[var(--primary)] bg-teal-500/10 px-2 py-0.5 rounded border border-teal-500/20">
												{activeGuideMeta.badge}
											</span>
											{activeGuideMeta.hotkeys && activeGuideMeta.hotkeys.length > 0 && (
												<div className="flex items-center gap-1">
													{activeGuideMeta.hotkeys.map((h) => (
														<ClinicalHelpHotkeyBadge key={h} hotkey={h} />
													))}
												</div>
											)}
										</div>
										<h2 className="text-base font-bold text-[var(--ink)]">
											{activeGuideMeta.title}
										</h2>
										<p className="text-xs text-[var(--muted)] mt-0.5">
											{activeGuideMeta.description}
										</p>
									</div>

									<DenteButton
										type="button"
										variant="secondary"
										size="md"
										leftIcon={<Gamepad2 className="w-4 h-4 shrink-0" />}
										onClick={() => handleLaunchTour(getTourTrackForGuide(activeTab))}
										className="shrink-0 self-start sm:self-auto"
									>
										<span>Тренажёр по разделу</span>
									</DenteButton>
								</div>
							</div>
						)}

						{/* Guide Scrollable Content Area */}
						<div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-6 min-h-0 overscroll-contain">
							<ClinicalGuideRenderer activeTab={activeTab} onLaunchTour={handleLaunchTour} />

							{/* Bottom Navigation Link to Next Guide */}
							{nextGuide && (
								<div className="mt-8 pt-4 border-t border-[var(--line)] flex items-center justify-between">
									<span className="text-xs text-[var(--muted)]">Следующая тема:</span>
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => setActiveTab(nextGuide.id)}
										className="hover:underline"
									>
										<span
											className="inline-flex items-center gap-2 text-xs font-semibold"
											style={{ color: "var(--primary)" }}
										>
											<span>{nextGuide.title}</span>
											<ArrowRight size={14} />
										</span>
									</DenteButton>
								</div>
							)}
						</div>

					</main>
			</div>
		</ResponsiveModalSurface>
	);
});

KnowledgeBaseHubModal.displayName = "KnowledgeBaseHubModal";
