/**
 * PatientCardModal.tsx — Единый канонический мастер-компонент карточки пациента (SSOT, Мандат 8b, 8e, 8n, 8am).
 *
 * АРХИТЕКТУРА & ИНВАРИАНТЫ (THE HAMMER SUPREMACY):
 * 1. SSOT Консолидация: объединяет создание, просмотр и редактирование пациента без дублирующих модалок.
 * 2. Автономия врача (Мандат 8e): кнопки сохранения НИКОГДА не блокируются (disabled={false}).
 * 3. Единый дизайн-код (Мандат 8am): ровно ОДНА Primary CTA кнопка var(--primary). Все остальные — secondary.
 * 4. Apple HIG Mobile: на смартфонах (390×844) Bottom Sheet с тач-таргетами >= 44×44px, Floating Bar в Зоне большого пальца, 0px horizontal scroll.
 * 5. Sweet Spot по Мандату 8b: модульная декомпозиция <= 380 строк.
 * 6. Zero-Leak Draft Invariant (Мандат 8d/8zq, 8bn): сброс черновика resetDraft() и очистка localStorage при закрытии.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { kopecksToRubles, rublesToKopecks, type WorkspaceOverlayStudio } from "@dental/shared";
import {
	Activity, Camera, ChevronDown, ClipboardList, FileCheck, FileText, FlaskConical,
	HeartPulse, History, Scan, ShieldAlert, ShieldCheck, Users, Wallet,
} from "lucide-react";
import { emitClinicEvent, navigateToStudio } from "../../lib/clinicEventBus";
import { formatBirthDate } from "../../utils/dateUtils";
import { parseStrictRublesInput } from "../../utils/strictNumberParsing";
import { useAppStore } from "../../store/appStore";
import { usePatientStore } from "../../store/patientStore";
import { useWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { clientLogger } from "../../services/logging/clientLogger";
import { deleteOfflineDraft } from "../../services/offline/storage/idbDraftOps";
import { ToothMolar } from "../icons/DentalIcons";
import { PerioStudioModal } from "../perio/PerioStudioModal";
import { DenteButton, DenteDropdownMenu, DenteSelect, ResponsiveModalSurface } from "../ui";
import { PatientGeneralInfoTab } from "./tabs/PatientGeneralInfoTab";
import { PatientFinanceTab } from "./tabs/PatientFinanceTab";
import { PatientRadiologyTab } from "./tabs/PatientRadiologyTab";
import { PatientDentalFormulaTab } from "./formula/PatientDentalFormulaTab";
import { PatientDocumentsTab } from "./tabs/PatientDocumentsTab";
import { PatientPhotosTab } from "./tabs/PatientPhotosTab";
import { TreatmentPlansTab } from "./tabs/TreatmentPlansTab";
import { PatientHistoryTab } from "./PatientHistoryTab";
import { PatientFamilyAndInsuranceWidget } from "./PatientFamilyAndInsuranceWidget";
import { PatientReclamationsHistoryTab } from "./tabs/PatientReclamationsHistoryTab";
import { LabOrdersPanel } from "./LabOrdersPanel";
import { PatientCardModalHeaderActions } from "./patientCardModalModules/PatientCardModalHeader";
import { formatPhoneDisplay } from "./patientCatalogData";
import { PatientCardModalFooter } from "./patientCardModalModules/PatientCardModalFooter";
import { PatientCardSomaticAlert } from "./patientCardModalModules/PatientCardSomaticAlert";
import { usePatientCardModalState } from "./patientCardModalModules/usePatientCardModalState";
import { usePatientCreationForm } from "./patientCreation/usePatientCreationForm";
import { PatientCreationModalBody } from "./patientCreation/PatientCreationModalBody";
export * from "./patientCardModalModules/patientCardModalTypes";
import type { PatientCardTab, PatientModalMode, PatientCardModalProps } from "./patientCardModalModules/patientCardModalTypes";
import { toCanonicalPatient, createPatientCreationOptions } from "./patientCardModalModules/patientCardModalTypes";

const TABS = [
	{ id: "general", testId: "tab-patient-general", label: "Паспорт", fullLabel: "Паспорт", primary: true, Icon: FileText },
	{ id: "anamnesis", testId: "tab-patient-anamnesis", label: "Анамнез", fullLabel: "Анамнез", primary: true, Icon: HeartPulse },
	{ id: "treatmentPlans", testId: "tab-patient-treatment-plans", label: "План", fullLabel: "План лечения", primary: true, Icon: ClipboardList },
	{ id: "visits", testId: "tab-patient-visits", label: "Визиты", fullLabel: "Визиты и файлы", primary: true, Icon: History },
	{ id: "finance", testId: "tab-patient-finance", label: "Счета", fullLabel: "Счета и баланс", primary: true, Icon: Wallet },
	{ id: "radiology", testId: "tab-patient-radiology", label: "Снимки", fullLabel: "Снимки и КТ", primary: true, Icon: Scan },
	{ id: "documents", testId: "tab-patient-documents", label: "Документы", fullLabel: "Документы", primary: true, Icon: FileCheck },
	{ id: "family", testId: "tab-patient-family", label: "Семья", fullLabel: "Семья", primary: true, Icon: Users },
	{ id: "labOrders", testId: "tab-patient-lab-orders", label: "Лаборатория", fullLabel: "Лаборатория", primary: false, Icon: FlaskConical },
	{ id: "photos", testId: "tab-patient-photos", label: "Фотопротокол", fullLabel: "Фотопротокол", primary: false, Icon: Camera },
	{ id: "formula", testId: "tab-patient-formula", label: "Формула", fullLabel: "Зубная формула", primary: false, Icon: ToothMolar },
	{ id: "perio", testId: "tab-patient-perio", label: "Пародонтология", fullLabel: "Пародонтология", primary: false, Icon: Activity },
	{ id: "reclamations", testId: "tab-patient-reclamations", label: "Рекламации", fullLabel: "Рекламации", primary: false, Icon: ShieldAlert },
] as const;

function toPatientCardTab(value: string): PatientCardTab | null {
	for (const tab of TABS) {
		if (tab.id === value) return tab.id;
	}
	return null;
}

export function resolvePatientCardVisibleTabs(params: {
	readonly hasDentalLab: boolean;
	readonly hasReclamations: boolean;
	readonly isDemo?: boolean | undefined;
}) {
	const showDentalLabTab = params.hasDentalLab || Boolean(params.isDemo);
	const showReclamationsTab = params.hasReclamations || Boolean(params.isDemo);
	return TABS.filter((tab) => {
		if (tab.id === "labOrders" && !showDentalLabTab) return false;
		if (tab.id === "reclamations" && !showReclamationsTab) return false;
		return true;
	});
}

export const PatientCardModal: React.FC<PatientCardModalProps> = React.memo(function PatientCardModal(props) {
	const {
		isOpen,
		onClose,
		isOverlayHosted = false,
		mode = "view",
		initialMode,
		disabled = false,
		onNavigateToVisit,
		onNewAppointment,
		className = "",
		createPatient,
		updatePatientCoreDraft,
		customRequirements,
		initialBirthDate,
		initialIsChild,
		patientId: propPatientId,
		initialPatientId,
	} = props;

	const effectiveInitialMode = initialMode || mode;
	const [activeMode, setActiveMode] = React.useState<PatientModalMode>(effectiveInitialMode);
	React.useEffect(() => {
		if (effectiveInitialMode) setActiveMode(effectiveInitialMode);
	}, [effectiveInitialMode]);

	const isCreateMode = activeMode === "create" || Boolean(createPatient);
	const { hasDentalLab, hasReclamations } = useWorkspaceProfile();
	const isDemo = isDemoShowcaseMode();
	const showDentalLabTab = hasDentalLab || isDemo;
	const visibleTabs = useMemo(
		() =>
			resolvePatientCardVisibleTabs({
				hasDentalLab,
				hasReclamations,
				isDemo,
			}),
		[hasDentalLab, hasReclamations, isDemo],
	);

	// Состояние для режима карты пациента
	const cardState = usePatientCardModalState(props);
	const {
		patientData, safetyProfile, setSafetyProfile, activeTab, setActiveTab,
		isChildPatient, safetyEvaluation, isDirty, setIsDirty, saveState,
		handleUpdatePatientField, handleApplyNorm, handlePrint, handleSave, resetLocalDraft,
	} = cardState;

	const navigatingFlatRef = useRef(false);
	const modalRootRef = useRef<HTMLDivElement | null>(null);

	// Состояние для режима создания пациента (стабильные зависимости, без inline props объекта)
	const creationOptions = useMemo(
		() =>
			createPatientCreationOptions(
				{
					isOpen,
					onClose,
					createPatient,
					updatePatientCoreDraft,
					customRequirements,
					initialBirthDate,
					initialIsChild,
				},
				isOpen,
				onClose,
			),
		[isOpen, onClose, createPatient, updatePatientCoreDraft, customRequirements, initialBirthDate, initialIsChild],
	);
	const creationForm = usePatientCreationForm(creationOptions);
	const resetCreationForm = creationForm.reset;

	const clearPersistedDraft = React.useCallback(() => {
		const targetPatientId = patientData?.id || propPatientId || initialPatientId;
		if (targetPatientId) {
			const draftKey = `dente_patient_card_draft_${targetPatientId}`;
			void deleteOfflineDraft(draftKey);
			try {
				localStorage.removeItem(draftKey);
			} catch (err) {
				clientLogger.debug("[PatientCardModal] Failed to clear localStorage draft", err, {
					module: "PatientCard",
				});
			}
		}
		try {
			usePatientStore.getState().resetDraft();
		} catch (err) {
			clientLogger.debug("[PatientCardModal] Failed to reset patient store draft", err, {
				module: "PatientCard",
			});
		}
		resetCreationForm();
		resetLocalDraft();
	}, [patientData?.id, propPatientId, initialPatientId, resetCreationForm, resetLocalDraft]);

	// Каноническое закрытие с очисткой черновика (Мандат 8d/8zq, 8bn — Zero-Leak Draft Invariant)
	const handleClose = React.useCallback(() => {
		navigatingFlatRef.current = false;
		clearPersistedDraft();
		onClose();
	}, [clearPersistedDraft, onClose]);

	// Очистка черновика при внешнем закрытии (isOpen: true -> false) и размонтировании (кроме плоского перехода в студию)
	const wasOpenRef = useRef(isOpen);
	React.useEffect(() => {
		if (wasOpenRef.current && !isOpen && !navigatingFlatRef.current) {
			clearPersistedDraft();
		}
		if (isOpen) {
			navigatingFlatRef.current = false;
		}
		wasOpenRef.current = isOpen;
	}, [isOpen, clearPersistedDraft]);

	React.useEffect(() => {
		return () => {
			if (!navigatingFlatRef.current) {
				try {
					usePatientStore.getState().resetDraft();
				} catch (err) {
					clientLogger.debug("[PatientCardModal] Failed to reset patient store draft on unmount", err, {
						module: "PatientCard",
					});
				}
			}
		};
	}, []);

	// Плоская навигация в соседнюю студию без вложенных матрёшек (Max Modal Depth = 1)
	const openFlatStudio = React.useCallback(
		(nextStudio: WorkspaceOverlayStudio) => {
			const currentPatientId = patientData?.id || propPatientId || initialPatientId || undefined;
			const returnStudio: WorkspaceOverlayStudio = {
				kind: "patient_card",
				...(currentPatientId ? { patientId: currentPatientId } : {}),
				mode: activeMode,
				initialTab: activeTab,
			};
			navigatingFlatRef.current = true;
			navigateToStudio(nextStudio, returnStudio);
			if (!isOverlayHosted) {
				onClose();
			}
		},
		[patientData?.id, propPatientId, initialPatientId, activeMode, activeTab, isOverlayHosted, onClose],
	);

	const canonicalPatient = useMemo(() => toCanonicalPatient(patientData), [patientData]);

	// Измеряем реальную ширину полосы вкладок ДО раннего return null (React 19 Rules of Hooks):
	// 1) на 768×1024 ни одна вкладка не резалась пополам ("Сним"),
	// 2) на 1440×900 кнопка "Разделы" скрывалась, когда все вкладки помещаются.
	const tabsBarInnerRef = useRef<HTMLDivElement | null>(null);
	const tabMeasureRowRef = useRef<HTMLDivElement | null>(null);
	const normBtnRef = useRef<HTMLDivElement | null>(null);
	const maxPrimaryTabs = useMemo(
		() => visibleTabs.filter((tab) => tab.primary).length,
		[visibleTabs],
	);
	const [splitTabCount, setSplitTabCount] = useState<number>(() => maxPrimaryTabs);

	const recomputeVisibleTabs = useCallback(() => {
		const row = tabsBarInnerRef.current;
		const measureRow = tabMeasureRowRef.current;
		if (!row || !measureRow) return;
		const containerWidth = row.clientWidth;
		if (containerWidth <= 0) return;

		const tabWidths = Array.from(measureRow.querySelectorAll<HTMLElement>("[data-measure-tab]")).map(
			(el) => Math.ceil(el.getBoundingClientRect().width),
		);
		if (tabWidths.length === 0) return;

		const gapPx = 4;
		const moreBtnReservePx = 104;
		const cappedWidths = tabWidths.slice(0, maxPrimaryTabs);
		const totalCappedWidth =
			cappedWidths.reduce((sum, w) => sum + w, 0) + Math.max(0, cappedWidths.length - 1) * gapPx;

		if (maxPrimaryTabs === tabWidths.length && totalCappedWidth <= containerWidth) {
			setSplitTabCount(tabWidths.length);
			return;
		}

		let used = 0;
		let count = 0;
		for (let i = 0; i < cappedWidths.length; i += 1) {
			const w = cappedWidths[i] ?? 0;
			const nextUsed = count === 0 ? w : used + gapPx + w;
			if (nextUsed + gapPx + moreBtnReservePx <= containerWidth) {
				used = nextUsed;
				count += 1;
			} else {
				break;
			}
		}
		setSplitTabCount(Math.max(1, count));
	}, [maxPrimaryTabs]);

	useLayoutEffect(() => {
		if (!isOpen || isCreateMode) return;
		recomputeVisibleTabs();
	}, [isOpen, isCreateMode, visibleTabs, recomputeVisibleTabs]);

	useEffect(() => {
		if (!isOpen || isCreateMode || typeof ResizeObserver === "undefined") return;
		const row = tabsBarInnerRef.current;
		if (!row) return;
		const observer = new ResizeObserver(() => {
			recomputeVisibleTabs();
		});
		observer.observe(row);
		if (normBtnRef.current) observer.observe(normBtnRef.current);
		return () => observer.disconnect();
	}, [isOpen, isCreateMode, recomputeVisibleTabs]);

	useLayoutEffect(() => {
		if (!isOpen) return;
		const bodyEl = modalRootRef.current?.closest("[data-dente-modal-body='true']");
		if (bodyEl instanceof HTMLElement) {
			bodyEl.scrollTop = 0;
		}
	}, [isOpen, activeTab]);

	const { primaryBarTabs, overflowTabs } = useMemo(() => {
		const clampedCount = Math.min(visibleTabs.length, Math.max(1, splitTabCount));
		const primary = visibleTabs.slice(0, clampedCount);
		let overflow = visibleTabs.slice(clampedCount);
		// Если активна вкладка из overflow, не скрываем индикатор: меню покажет её название
		if (primary.length === visibleTabs.length) {
			overflow = [];
		}
		return { primaryBarTabs: primary, overflowTabs: overflow };
	}, [visibleTabs, splitTabCount]);

	if (!isOpen) return null;

	const modalTitle = isCreateMode
		? "Первичная регистрация пациента"
		: patientData.fullName || "Медицинская карта пациента";
	const subtitleParts: string[] = [];
	if (isCreateMode) {
		subtitleParts.push("Быстрое оформление пациента без лишних полей");
	} else {
		if (patientData.phone) {
			subtitleParts.push(formatPhoneDisplay(patientData.phone));
		} else {
			subtitleParts.push("Паспортная карточка и клинический статус");
		}
		if (patientData.birthDate) {
			subtitleParts.push(formatBirthDate(patientData.birthDate));
		}
		if (patientData.medicalCardNumber || patientData.cardNumber) {
			subtitleParts.push(`Карта: №${patientData.medicalCardNumber || patientData.cardNumber}`);
		}
	}
	const modalSubtitle = subtitleParts.join(" • ");
	const showFooter =
		isCreateMode ||
		isDirty ||
		(activeTab !== "documents" &&
			activeTab !== "reclamations" &&
			activeTab !== "visits" &&
			activeTab !== "finance");

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleClose}
			title={modalTitle}
			subtitle={modalSubtitle}
			size="studio"
			mobilePresentation="bottom-sheet"
			inlineMobileHeaderActions={true}
			testId="patient-card-modal"
			headerActions={
				<PatientCardModalHeaderActions
					isCreateMode={isCreateMode}
					mode={mode}
					patientData={patientData}
					isChildPatient={isChildPatient}
					hideCloseButton={true}
					onSetActiveMode={setActiveMode}
					onOpenDiplomaModal={() => openFlatStudio({ kind: "pediatric", patientId: patientData.id ?? undefined, mode: "diploma" })}
					onOpenPhotoModal={() => openFlatStudio({ kind: "photo_protocol", patientId: patientData.id ?? undefined, mode: "grid" })}
					onOpenTaxDeductionModal={() =>
						openFlatStudio({
							kind: "consents",
							patientId: patientData.id ?? undefined,
							docId: "tax_deduction:form",
						})
					}
					onOpenMedicalRecordStudio={() =>
						openFlatStudio({ kind: "emr_record", patientId: patientData.id ?? undefined, initialTab: "overview" })
					}
					onPrintBlankContract={creationForm.handlePrintBlankContract}
					onPrintPatientCard={handlePrint}
					onClose={handleClose}
				/>
			}
			footer={
				showFooter ? (
					<PatientCardModalFooter
						isCreateMode={isCreateMode}
						creationForm={creationForm}
						isDirty={isDirty}
						saveState={saveState}
						onClose={handleClose}
						onSave={handleSave}
					/>
				) : undefined
			}
		>
			{/* Алиас контейнера для канонической студии картотеки пациентов (SSOT) */}
			<div ref={modalRootRef} data-testid="patient-studio-modal" className={`flex flex-col flex-1 min-h-0 ${className}`}>
				{!isCreateMode && (
					<div className="sticky -top-2.5 max-md:-top-2 -mx-4 max-md:-mx-3 -mt-2.5 max-md:-mt-2 mb-3 max-md:mb-2 z-20 bg-[var(--paper)]">
						<PatientCardSomaticAlert safetyEvaluation={safetyEvaluation} onOpenAnamnesis={setActiveTab} />
						<div
							data-testid="patient-card-tabs-bar"
							className="flex items-center gap-2 px-3 sm:px-4 py-1.5 border-b border-[var(--glass-border)] bg-[var(--paper-soft)] shrink-0 print:hidden"
						>
							<div className="md:hidden flex-1 min-w-0">
								<DenteSelect
									ariaLabel="Раздел карты пациента"
									testId="patient-card-mobile-tab-select"
									value={activeTab}
									onChange={(val) => {
										const nextTab = toPatientCardTab(val);
										if (nextTab) setActiveTab(nextTab);
									}}
									options={visibleTabs.map((tab) => ({
										value: tab.id,
										label: tab.fullLabel,
									}))}
								/>
							</div>
							<div
								ref={tabsBarInnerRef}
								className="hidden md:flex items-center gap-1.5 flex-1 min-w-0 relative overflow-x-clip"
							>
								{/* Скрытая измерительная полоса точной ширины всех вкладок (0px в потоке, без клиппинга слов) */}
								<div
									ref={tabMeasureRowRef}
									aria-hidden="true"
									className="pointer-events-none invisible fixed -top-[9999px] left-0 flex items-center flex-nowrap gap-1 whitespace-nowrap"
								>
									{visibleTabs.map((tab) => {
										const Icon = tab.Icon;
										return (
											<span
												key={`measure-${tab.id}`}
												data-measure-tab={tab.id}
												className="inline-flex items-center gap-1.5 px-2 h-[30px] text-xs font-semibold whitespace-nowrap border border-transparent"
											>
												<Icon className="w-3.5 h-3.5 shrink-0" />
												<span>{tab.label}</span>
											</span>
										);
									})}
								</div>
								<div
									role="tablist"
									aria-label="Разделы карты пациента"
									className="flex items-center flex-nowrap gap-1 h-8 min-w-0 overflow-hidden"
								>
									{primaryBarTabs.map((tab) => {
										const isActive = activeTab === tab.id;
										const Icon = tab.Icon;
										return (
											<DenteButton
												key={tab.id}
												type="button"
												variant="ghost"
												size="sm"
												role="tab"
												aria-selected={isActive}
												data-testid={tab.testId}
												title={tab.fullLabel}
												className={`min-h-[30px] h-[30px] px-2 text-xs rounded-lg gap-1.5 shrink-0 whitespace-nowrap border ${
													isActive
														? "border-[var(--primary)]/40 bg-[var(--paper)] text-[var(--primary-text)] shadow-2xs font-semibold"
														: "border-transparent bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]/70 font-medium"
												}`}
												onClick={() => {
													setActiveTab(tab.id);
												}}
												leftIcon={<Icon className="w-3.5 h-3.5 shrink-0" />}
											>
												<span>{tab.label}</span>
											</DenteButton>
										);
									})}
								</div>
								{overflowTabs.length > 0 && (() => {
									const activeOverflow = overflowTabs.find((tab) => tab.id === activeTab);
									return (
										<DenteDropdownMenu
											align="end"
											title="Дополнительные разделы карты"
											testId="patient-card-more-tabs-menu"
											trigger={
												<DenteButton
													type="button"
													variant="ghost"
													size="sm"
													data-testid="patient-card-more-tabs-btn"
													title={`Дополнительные разделы: ${overflowTabs.map((t) => t.label).join(", ")}`}
													className={`min-h-[30px] h-[30px] px-2 text-xs rounded-lg gap-1 shrink-0 whitespace-nowrap border ${
														activeOverflow
															? "border-[var(--primary)]/40 bg-[var(--paper)] text-[var(--primary-text)] shadow-2xs font-semibold"
															: "border-transparent bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]/70 font-medium"
													}`}
													rightIcon={<ChevronDown className="w-3.5 h-3.5 shrink-0" />}
												>
													<span>{activeOverflow ? activeOverflow.label : "Разделы"}</span>
												</DenteButton>
											}
											items={overflowTabs.map((tab) => {
												const Icon = tab.Icon;
												return {
													id: tab.id,
													label: tab.fullLabel,
													testId: tab.testId,
													icon: <Icon className="w-3.5 h-3.5 shrink-0" />,
													onSelect: () => setActiveTab(tab.id),
												};
											})}
										/>
									);
								})()}
							</div>

							{/* Физиологическая норма — только на клинических вкладках */}
							{(activeTab === "anamnesis" || activeTab === "formula" || activeTab === "perio" || activeTab === "radiology") && (
							<div ref={normBtnRef} className="shrink-0">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								data-testid="btn-somatic-healthy-norm"
								className="px-2.5 shadow-2xs min-h-[44px] h-11 md:min-h-[30px] md:h-[30px] text-xs gap-1.5 shrink-0 whitespace-nowrap"
								onClick={handleApplyNorm}
								title="Зафиксировать физиологическую норму: соматически здоров / интактные зубы"
								leftIcon={<ShieldCheck className="w-4 h-4 text-current shrink-0" />}
							>
								<span className="shrink-0 whitespace-nowrap">Норма</span>
							</DenteButton>
							</div>
							)}
						</div>
					</div>
				)}

				{/* ── ТЕЛО МОДАЛКИ (ОСНОВНОЙ КОНТЕНТ) ── */}
				<div
					data-testid={isCreateMode ? "patient-express-registration-form" : "patient-studio-detail-view"}
					className="flex-1 min-h-0 overflow-x-clip max-md:pb-6"
				>
						{isCreateMode ? (
							<PatientCreationModalBody
								form={creationForm}
								updatePatientCoreDraft={updatePatientCoreDraft}
								onClose={handleClose}
							/>
						) : activeTab === "treatmentPlans" ? (
							<TreatmentPlansTab
								patient={patientData}
								patientId={patientData.id ?? undefined}
								onOpenPlanPresenter={(planId, tierId) => {
									if (patientData.id) {
										usePatientStore.getState().setSelectedPatientId(patientData.id);
									}
									useAppStore.getState().clearStudioBackStack();
									emitClinicEvent("workspace:navigate", {
										view: "treatment_plans",
										entityId: patientData.id ?? undefined,
										planId,
										tierId,
									});
									useAppStore.getState().setCurrentView("pipeline");
									onClose();
								}}
								onSendToCheckout={(_tierId, amountRub, amountKopecks) => {
									const kopecks =
										typeof amountKopecks === "number" && amountKopecks > 0
											? amountKopecks
											: rublesToKopecks(amountRub);
									openFlatStudio({
										kind: "cashbox",
										mode: "checkout",
										patientId: patientData.id ?? undefined,
										patientName: patientData.fullName ?? undefined,
										amountKopecks: kopecks,
										serviceTitle: "Оплата по плану лечения",
									});
								}}
								onPrintPlan={handlePrint}
							/>
						) : activeTab === "labOrders" && showDentalLabTab ? (
							<div className="p-2 sm:p-3">
								<LabOrdersPanel patientId={patientData.id ?? undefined} />
							</div>
						) : activeTab === "finance" ? (
							<PatientFinanceTab
								patient={patientData}
								onUpdateBalance={(newBalRub) => {
									handleUpdatePatientField("balanceKopecks", rublesToKopecks(newBalRub));
									handleUpdatePatientField("patientBalanceRub", newBalRub);
								}}
								onNavigateToVisit={onNavigateToVisit}
								onNewAppointment={onNewAppointment}
								onOpenTaxCertificate={() =>
									openFlatStudio({
										kind: "consents",
										patientId: patientData.id ?? undefined,
										docId: "tax_deduction:form",
									})
								}
								onOpenFamilyTaxCertificate={() =>
									openFlatStudio({
										kind: "consents",
										patientId: patientData.id ?? undefined,
										docId: "tax_deduction:family",
									})
								}
								onOpenCashbox={() =>
									openFlatStudio({
										kind: "cashbox",
										mode: "checkout",
										patientId: patientData.id ?? undefined,
										patientName: patientData.fullName ?? undefined,
									})
								}
								disabled={disabled}
							/>
						) : activeTab === "documents" ? (
							<PatientDocumentsTab patient={canonicalPatient} onPrintOutpatientCard={handlePrint} />
						) : activeTab === "photos" ? (
							<PatientPhotosTab
								patientId={patientData.id}
								patientName={patientData.fullName}
								cardNumber={patientData.cardNumber || patientData.medicalCardNumber}
								onOpenPhotoStudio={() =>
									openFlatStudio({
										kind: "photo_protocol",
										patientId: patientData.id ?? undefined,
										mode: "grid",
									})
								}
							/>
						) : activeTab === "perio" ? (
							<PerioStudioModal
								key={`perio-${patientData.id || "draft"}`}
								isModal={false}
								patientId={patientData.id ?? undefined}
								patientName={patientData.fullName ?? undefined}
							/>
						) : activeTab === "formula" ? (
							<PatientDentalFormulaTab patientId={patientData.id || ""} patientBirthDate={patientData.birthDate ?? undefined} patientName={patientData.fullName ?? undefined} />
						) : activeTab === "radiology" ? (
							<PatientRadiologyTab patientId={patientData.id ?? undefined} patientName={patientData.fullName ?? undefined} patientBirthDate={patientData.birthDate ?? undefined} />
						) : activeTab === "anamnesis" ? (
							<div className="p-2 sm:p-3 space-y-3" data-testid="patient-anamnesis-compact-card">
								<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
									<div className="flex items-start gap-2.5 min-w-0">
										<ShieldCheck className="w-5 h-5 shrink-0 text-[var(--primary-text)] mt-0.5" />
										<div className="space-y-1 min-w-0">
											<div className="text-sm font-semibold text-[var(--ink)]">
												{safetyProfile.allergies?.trim() || safetyProfile.customAllergyNotes?.trim()
													? "В карте указаны сведения об аллергии"
													: "Особых отметок в анамнезе нет"}
											</div>
											<div className="text-xs text-[var(--ink-muted)]">
												{safetyProfile.allergies?.trim() || safetyProfile.customAllergyNotes?.trim()
													? safetyProfile.allergies?.trim() || safetyProfile.customAllergyNotes?.trim()
													: "Подробные жалобы и анамнез ведутся в дневнике приёма пациента."}
											</div>
										</div>
									</div>
									<DenteButton
										variant="secondary"
										size="md"
										onClick={() => {
											handleApplyNorm();
										}}
									>
										Подтвердить норму
									</DenteButton>
								</div>
							</div>
						) : activeTab === "visits" ? (
							<PatientHistoryTab
								patientId={patientData.id}
								patientName={patientData.fullName}
								visits={props.visits}
								dashboard={props.dashboard}
								onNavigateToVisit={onNavigateToVisit}
								onNewAppointment={onNewAppointment}
							/>
						) : activeTab === "reclamations" ? (
							<PatientReclamationsHistoryTab
								patientId={patientData.id}
								patientName={patientData.fullName}
								doctorName={props.doctorName}
								doctorId={props.doctorId}
								onOpenWarrantyPassport={props.onOpenWarrantyPassport}
							/>
						) : activeTab === "family" ? (
							<div className="p-2 sm:p-3 space-y-4">
								<PatientFamilyAndInsuranceWidget
									patient={canonicalPatient}
									patientBalance={
										typeof patientData.balanceKopecks === "number"
											? kopecksToRubles(patientData.balanceKopecks)
											: (parseStrictRublesInput(patientData.patientBalanceRub) ?? 0)
									}
									insurancePolicyNumber={patientData.omsPolicyNumber || undefined}
									onUpdateInsurancePolicy={(p) => handleUpdatePatientField("omsPolicyNumber", p)}
								/>
							</div>
						) : (
							<PatientGeneralInfoTab
								patient={patientData}
								safetyProfile={safetyProfile}
								onUpdatePatient={handleUpdatePatientField}
								onUpdateSafetyProfile={(s) => { setSafetyProfile(s); setIsDirty(true); }}
								onApplySomaticNorm={handleApplyNorm}
								disabled={disabled}
								activeSection="general"
								onNavigateToVisit={onNavigateToVisit}
								onNewAppointment={onNewAppointment}
								onOpenDmsLetters={() =>
									openFlatStudio({ kind: "dms", patientId: patientData.id ?? undefined })
								}
								onOpenTaxCertificate={() =>
									openFlatStudio({
										kind: "consents",
										patientId: patientData.id ?? undefined,
										docId: "tax_deduction:form",
									})
								}
							/>
						)}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
});

export default PatientCardModal;
