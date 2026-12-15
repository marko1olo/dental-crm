/**
 * DENTE CRM — Contextual Clinical Help Drawer (Slide-Over)
 *
 * Authority: .agents/THE_HAMMER_MASTER_PROMPT.md & Rule 7 Universal 3-Tier Architecture
 * Tier 2 Warm Context: 1-click on-demand slide-over drawer, 0 blocking popups on load.
 * Mandate 8l: Red Team Knowledge Base Hub & Component Wiki
 *
 * Features:
 * - 12 Core Clinical Guides (Schedule, Odontogram, Diary, Cashier, 3D CT, Treatment Plans, Lab, Warehouse, SanPiN, Leads, LAN Mesh, Analytics)
 * - Category filter chips & Real-time search across all guides
 * - 1-Click Game Quest Tour trigger (dente:start-doctor-tour)
 * - 1-Click access to Keyboard Shortcuts overlay (? / F1)
 * - 1-Click expand to Fullscreen Knowledge Base Hub
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
	BarChart3,
	BookOpen,
	Boxes,
	Calendar,
	CreditCard,
	Expand,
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
import {
	CLINICAL_GUIDES,
	GUIDE_CATEGORIES,
	AnalyticsReportsGuide,
	CashierGuide,
	type ClinicalGuideCategory,
	type ClinicalGuideTab,
	DentalLabGuide,
	Imaging3DGuide,
	InventoryWarehouseGuide,
	LanMeshGuide,
	LeadsTelephonyGuide,
	MedicalRecordGuide,
	OdontogramGuide,
	SanPiNAutoclaveGuide,
	ScheduleGuide,
	TreatmentPlansGuide,
	searchClinicalGuides,
} from "../help";
import { GuidanceCheatSheet } from "../guidance/GuidanceCheatSheet";
import { useUiSurfaceStore } from "../../store/uiSurfaceStore";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { DenteButton, DenteDrawer, DenteInput, DenteSelect } from "../ui";

export interface HelpDrawerProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialTab?: ClinicalGuideTab;
	readonly onOpenShortcutsModal?: () => void;
	readonly onOpenKnowledgeHub?: () => void;
}

export const HelpDrawer: React.FC<HelpDrawerProps> = React.memo(({
	isOpen,
	onClose,
	initialTab = "schedule",
	onOpenShortcutsModal,
	onOpenKnowledgeHub,
}) => {
	const [activeTab, setActiveTab] = useState<ClinicalGuideTab>(initialTab);
	const [selectedCategory, setSelectedCategory] = useState<ClinicalGuideCategory | "all">("all");
	const [searchQuery, setSearchQuery] = useState("");
	const searchInputRef = useRef<HTMLInputElement>(null);

	// Sync activeTab when initialTab changes or drawer opens
	useEffect(() => {
		if (isOpen) {
			if (initialTab) {
				setActiveTab(initialTab);
			}
			setSearchQuery("");
			setSelectedCategory("all");
		}
	}, [isOpen, initialTab]);

	// Escape key dismissal
	useEffect(() => {
		if (!isOpen) return;

		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				onClose();
			}
		};

		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [isOpen, onClose]);

	// Filter guides based on search query and category
	const filteredGuides = useMemo(() => {
		let list = searchQuery.trim() ? searchClinicalGuides(searchQuery) : CLINICAL_GUIDES;

		if (selectedCategory !== "all") {
			list = list.filter((g) => g.category === selectedCategory);
		}

		return list;
	}, [searchQuery, selectedCategory]);

	// Auto-select tab if activeTab is not in filtered list
	useEffect(() => {
		if (filteredGuides.length > 0 && !filteredGuides.some((g) => g.id === activeTab)) {
			const first = filteredGuides[0];
			if (first) {
				setActiveTab(first.id);
			}
		}
	}, [filteredGuides, activeTab]);

	const isFullScreenStudioActive = useUiSurfaceStore(
		(s) => s.isFullScreenStudioActive,
	);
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
			useModalOrchestratorStore.getState().openStudio({ kind: "knowledge_base" });
		}
	};

	const getGuideIcon = (id: ClinicalGuideTab) => {
		switch (id) {
			case "schedule":
				return Calendar;
			case "odontogram":
				return Sparkles;
			case "medical_record":
				return FileText;
			case "cashier":
				return CreditCard;
			case "imaging":
				return Zap;
			case "treatment_plans":
				return FileSpreadsheet;
			case "dental_lab":
				return Wrench;
			case "inventory":
				return Boxes;
			case "sanpin":
				return Flame;
			case "leads":
				return PhoneCall;
			case "lan_mesh":
				return Network;
			case "analytics":
				return BarChart3;
			default:
				return BookOpen;
		}
	};

	return (
		<DenteDrawer
			open={isOpen && !isFullScreenStudioActive}
			onClose={onClose}
			title="База знаний и клинические руководства"
			subtitle="Краткий клинический гид по разделам программы"
			panelClassName="w-full max-w-3xl"
			testId="help-drawer"
			headerActions={
				<>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={handleOpenHub}
						title="Развернуть Базу знаний на весь экран"
						aria-label="Развернуть на весь экран"
						leftIcon={<Expand className="w-4 h-4" />}
					/>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={handlePrint}
						title="Печать текущей шпаргалки"
						aria-label="Печать шпаргалки"
						leftIcon={<Printer className="w-4 h-4" />}
					/>
				</>
			}
			footer={
				<div className="w-full flex flex-wrap items-center justify-between gap-2 text-[11px]">
					<div className="flex items-center gap-2">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleOpenHub}
							className="text-[var(--primary)]"
							leftIcon={<BookOpen className="w-3.5 h-3.5" />}
						>
							Открыть базу знаний
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => {
								onClose();
								emitClinicEvent("ui:start-doctor-tour");
							}}
							className="text-[var(--primary)]"
							leftIcon={<Gamepad2 className="w-3.5 h-3.5" />}
						>
							Интерактивный тур
						</DenteButton>
					</div>
					<div className="flex items-center gap-1.5 text-[var(--muted)]">
						<kbd className="px-1.5 py-0.5 bg-[var(--paper)] border border-[var(--line)] rounded text-[10px] font-mono">
							Esc
						</kbd>
						<span>закрыть</span>
					</div>
				</div>
			}
		>
			<div className="space-y-3" data-testid="help-drawer-content">
				{/* Compact 2-Row Filter & Section Navigation */}
				<div className="pb-2.5 border-b border-[var(--line-strong)] space-y-2">
					<div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_184px_auto_auto] items-center gap-2">
						<DenteInput
							ref={searchInputRef}
							type="text"
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
							onClear={() => setSearchQuery("")}
							leftIcon={<Search className="w-4 h-4" />}
							placeholder="Поиск по руководствам (кариес, сплит, КТ, стерилизация)..."
							containerClassName="!w-full min-w-0"
						/>

						<DenteSelect
							ariaLabel="Категория руководств"
							value={selectedCategory}
							onChange={(val) => setSelectedCategory(val as ClinicalGuideCategory | "all")}
							className="!w-full min-w-0 [&_button]:h-9 [&_button]:text-xs"
							options={[
								{ value: "all", label: `Все разделы (${CLINICAL_GUIDES.length})` },
								...GUIDE_CATEGORIES.map((cat) => ({ value: cat.id, label: cat.label })),
							]}
						/>

						{/* Interactive Game Tour Button */}
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={() => {
								onClose();
								emitClinicEvent("ui:start-doctor-tour");
							}}
							title="Запустить интерактивное обучение с подсветкой кнопок"
							className="shrink-0"
							leftIcon={<Gamepad2 className="w-3.5 h-3.5 text-[var(--primary)]" />}
						>
							<span className="hidden sm:inline">Обучение</span>
						</DenteButton>

						{onOpenShortcutsModal && (
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								onClick={() => {
									onClose();
									onOpenShortcutsModal();
								}}
								title="Открыть шпаргалку горячих клавиш (?)"
								className="shrink-0"
								leftIcon={<Keyboard className="w-3.5 h-3.5 text-[var(--primary)]" />}
								rightIcon={
									<kbd className="px-1.5 py-0.2 bg-[var(--paper-soft)] rounded border border-[var(--line)] text-[10px] font-mono font-bold">
										?
									</kbd>
								}
							>
								<span className="hidden sm:inline">Клавиши</span>
							</DenteButton>
						)}
					</div>

					{/* Navigation Tabs: Clean 2x6 grid on desktop, no orphan 3rd row */}
					<div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-1.5 text-xs">
						{filteredGuides.map((guide) => {
							const isActive = activeTab === guide.id;
							const Icon = getGuideIcon(guide.id);

							return (
								<DenteButton
									key={guide.id}
									type="button"
									variant={isActive ? "primary" : "secondary"}
									size="sm"
									onClick={() => setActiveTab(guide.id)}
									className="w-full justify-start px-2.5"
									leftIcon={<Icon className="w-3.5 h-3.5" />}
								>
									{guide.shortTitle}
								</DenteButton>
							);
						})}
					</div>
				</div>

				{/* Drawer Body — Active Guide Content */}
				<div className="space-y-4">
					{filteredGuides.length === 0 ? (
						<div className="py-12 text-center text-[var(--muted)] space-y-1.5">
							<HelpCircle size={28} className="mx-auto text-[var(--muted)]/50" />
							<p className="font-semibold text-xs text-[var(--ink)]">Ничего не найдено</p>
							<p className="text-[11px]">По запросу «{searchQuery}» руководств не обнаружено.</p>
						</div>
					) : (
						<>
							{activeTab === "schedule" && <ScheduleGuide />}
							{activeTab === "odontogram" && <OdontogramGuide />}
							{activeTab === "medical_record" && <MedicalRecordGuide />}
							{activeTab === "cashier" && <CashierGuide />}
							{activeTab === "imaging" && <Imaging3DGuide />}
							{activeTab === "treatment_plans" && <TreatmentPlansGuide />}
							{activeTab === "dental_lab" && <DentalLabGuide />}
							{activeTab === "inventory" && <InventoryWarehouseGuide />}
							{activeTab === "sanpin" && <SanPiNAutoclaveGuide />}
							{activeTab === "leads" && <LeadsTelephonyGuide />}
							{activeTab === "lan_mesh" && <LanMeshGuide />}
							{activeTab === "analytics" && <AnalyticsReportsGuide />}
						</>
					)}
					<div className="pt-2">
						<GuidanceCheatSheet onOpenFullModal={onOpenShortcutsModal} />
					</div>
				</div>
			</div>
		</DenteDrawer>
	);
});

HelpDrawer.displayName = "HelpDrawer";
