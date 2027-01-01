import React, {
	useCallback,
	useEffect,
	Suspense,
	useMemo,
	useRef,
	useState,
} from "react";
import type { Dashboard as DashboardData } from "@dental/shared";
import { lazyWithRetry } from "./lib/lazyWithRetry";
import { DenteModalLoadingFallback, DenteSkeleton } from "./components/ui";
import { showToast } from "./components/GlobalToast";
import {
	executeBookPatientAppointmentAutonomy,
	executeOpenPatientVisitAutonomy,
	executePatientAdministrativeProfileSaveAutonomy,
	executePatientCardModalSaveAutonomy,
	executePatientCoreSaveAutonomy,
	executePatientSomaticNormAutonomy,
} from "./components/patients/patientAutonomyActions";
import { patientListFeatureSalience } from "./components/patients/patientListFeatureSalience";
import { PatientsFilterToolbar } from "./components/patients/PatientsFilterToolbar";
import { PatientsMasterList } from "./components/patients/PatientsMasterList";
import { PatientDetailsPanel } from "./components/patients/PatientDetailsPanel";
import { MobilePatientProfileWorkspace } from "./components/patients/MobilePatientProfileWorkspace";
import { MobilePatientsGroupedList } from "./components/patients/mobile/MobilePatientsGroupedList";
import type { RadiologyTactileFilterState } from "./components/radiology/RadiologyPatientSearchModal";
import {
	shallowEqualAppLogicSlice,
	useAppLogicSelector,
} from "./contexts/AppLogicContext";
import { usePatientStore } from "./store/patientStore";
import {
	clinicQueryKeys,
	hydratePatientsFromKeysetItems,
	resolveActiveClinicQueryOrgId,
	useClinicDomainInvalidation,
	usePatientsKeysetQuery,
} from "./lib/query/index";
import {
	usePatientsFilterLogic,
	usePatientsKeyboardShortcuts,
	usePatientsRouteAndEvents,
	type PatientAdministrativeProfileDraft,
	type PatientAdministrativeProfileSaveState,
	type PatientCoreDraft,
	type PatientCoreSaveState,
	type PatientInsight,
	type PatientsViewProps,
	type TextFieldChangeEvent,
	type WeekdayOption,
} from "./components/patients/patientsViewModules";
import { emitClinicEvent, onClinicEvent } from "./lib/clinicEventBus";
import { useActiveBranchContext } from "./features/network-hq/useNetworkHqApi";

const INITIAL_TACTILE_FILTERS: RadiologyTactileFilterState = {
	mode: "all",
	datePreset: "all",
	customDateFrom: "",
	customDateTo: "",
	query: "",
};

const RadiologyPatientSearchModal = lazyWithRetry(() =>
	import("./components/radiology/RadiologyPatientSearchModal").then((module) => ({
		default: module.RadiologyPatientSearchModal,
	})),
);
const LoyaltyStudioModal = lazyWithRetry(() =>
	import("./components/loyalty/LoyaltyStudioModal").then((module) => ({
		default: module.LoyaltyStudioModal,
	})),
);
const PatientCardModal = lazyWithRetry(() =>
	import("./components/patients/PatientCardModal").then((module) => ({
		default: module.PatientCardModal,
	})),
);
const PatientCreationModal = lazyWithRetry(() =>
	import("./components/patients/PatientCreationModal").then((module) => ({
		default: module.PatientCreationModal,
	})),
);
const CreatePatientModal = PatientCreationModal;
const ClinicalPhotoProtocolModal = lazyWithRetry(() =>
	import("./components/photography/ClinicalPhotoProtocolModal").then((module) => ({
		default: module.ClinicalPhotoProtocolModal,
	})),
);
const CrossOrgEmrConsentsCard = lazyWithRetry(() =>
	import("./features/network-hq/CrossOrgEmrConsentsCard").then((module) => ({
		default: module.CrossOrgEmrConsentsCard,
	})),
);
const FamilyWalletModal = lazyWithRetry(() =>
	import("./components/patients/family/FamilyWalletModal").then((module) => ({
		default: module.FamilyWalletModal,
	})),
);

export type {
	PatientInsight,
	PatientCoreSaveState,
	PatientAdministrativeProfileSaveState,
	PatientAdministrativeProfileDraft,
	WeekdayOption,
	PatientsViewProps,
	PatientCoreDraft,
	TextFieldChangeEvent,
};

export {
	executeBookPatientAppointmentAutonomy,
	executeOpenPatientVisitAutonomy,
	executePatientAdministrativeProfileSaveAutonomy,
	executePatientCoreSaveAutonomy,
	executePatientSomaticNormAutonomy,
};

/**
 * PatientsView — Главный реестр пациентов (картотека) DENTE Dental CRM.
 * Архитектура декомпозиции (Mandate 8b):
 * - PatientsFilterToolbar: быстрый поиск, тактильная матрица, фильтры сегментации.
 * - PatientsMasterList: виртуализированный список, Miller's Law, клавиатурная навигация:
 *   [patient-row-chart-btn], [patient-row-book-btn], [patient-row-more-btn], [patient-row-menu-dropdown],
 *   data-patient-id={patient.id}, el?.scrollIntoView({ block: "nearest", behavior: "smooth" }).
 * - PatientDetailsPanel: детальная панель с формой реквизитов <PatientAdministrativeForm />
 *   и кнопками автономии врача (Мандат 8e, 8n):
 *   disabled={patientCoreSaveState === "saving"}, data-testid="patient-core-save-btn",
 *   disabled={patientAdministrativeProfileSaveState === "saving"}, data-testid="patient-admin-save-btn",
 *   style={{ minHeight: "36px" }}, data-testid="patient-card-open-visit-btn",
 *   data-testid="patient-card-book-appointment-btn",
 *   data-testid="patient-card-somatic-norm-btn" "Соматически здоров (Норма)".
 *   Уведомления без бюрократии 043/у:
 *   "Выберите пациента из списка слева для открытия приёма",
 *   "Выберите пациента из списка слева для начала приёма",
 *   "Открыт приём: ${selectedPatient.fullName}",
 *   "Выберите пациента из списка слева для записи в расписание".
 */
export function PatientsView(rawProps?: Partial<PatientsViewProps>) {
	const logicContext = useAppLogicSelector(
		(ctx) => ({
			createPatient: ctx.createPatient,
			filteredPatients: ctx.filteredPatients,
			money: ctx.money,
			normalizeOptionalWorkingDaysDraft: ctx.normalizeOptionalWorkingDaysDraft,
			patientAdministrativeProfileValidationMessage:
				ctx.patientAdministrativeProfileValidationMessage,
			patientInsightById: ctx.patientInsightById,
			patientInsightRiskLabels: ctx.patientInsightRiskLabels,
			query: ctx.query,
			savePatientAdministrativeProfile: ctx.savePatientAdministrativeProfile,
			savePatientCore: ctx.savePatientCore,
			selectedPatient: ctx.selectedPatient,
			setQuery: ctx.setQuery,
			updatePatientCoreDraft: ctx.updatePatientCoreDraft,
			updatePatientAdministrativeProfileDraft:
				ctx.updatePatientAdministrativeProfileDraft,
			weekdayOptions: ctx.weekdayOptions,
			dashboard: ctx.dashboard,
			setDashboard: ctx.setDashboard,
		}),
		shallowEqualAppLogicSlice,
	);
	const setDashboard = logicContext.setDashboard;
	const props = { ...logicContext, ...rawProps } as PatientsViewProps;
	const selectedPatientId = usePatientStore((s) => s.selectedPatientId);
	const setSelectedPatientId = usePatientStore((s) => s.setSelectedPatientId);
	const patientCoreDraft = usePatientStore((s) => s.patientCoreDraft);
	const patientCoreSaveState = usePatientStore((s) => s.patientCoreSaveState);
	const patientCoreDirty = usePatientStore((s) => s.patientCoreDirty);
	const patientAdministrativeProfileDraft = usePatientStore(
		(s) => s.patientAdministrativeProfileDraft,
	);
	const patientAdministrativeProfileSaveState = usePatientStore(
		(s) => s.patientAdministrativeProfileSaveState,
	);
	const patientAdministrativeProfileDirty = usePatientStore(
		(s) => s.patientAdministrativeProfileDirty,
	);

	const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
	const [createModalKey, setCreateModalKey] = useState(0);
	const [isLoyaltyModalOpen, setIsLoyaltyModalOpen] = useState(false);
	const [isPatientCardModalOpen, setIsPatientCardModalOpen] = useState(false);
	const [isFamilyWalletModalOpen, setIsFamilyWalletModalOpen] = useState(false);
	const [showTactileSearch, setShowTactileSearch] = useState(false);
	const [tactileFilters, setTactileFilters] =
		useState<RadiologyTactileFilterState>(INITIAL_TACTILE_FILTERS);
	const [mobileActiveView, setMobileActiveView] = useState<"list" | "card">(
		"list",
	);
	const searchInputRef = useRef<HTMLInputElement>(null);

	const handleSelectPatient = useCallback((patientId: string) => {
		setSelectedPatientId(patientId);
		setMobileActiveView("card");
		if (typeof window !== "undefined") {
			window.scrollTo({ top: 0, behavior: "instant" });
		}
	}, [setSelectedPatientId]);

	const {
		createPatient,
		filteredPatients,
		money,
		normalizeOptionalWorkingDaysDraft,
		patientAdministrativeProfileValidationMessage,
		patientInsightById,
		patientInsightRiskLabels,
		query,
		savePatientAdministrativeProfile: savePatientAdministrativeProfileProp,
		savePatientCore: savePatientCoreProp,
		selectedPatient,
		setQuery,
		updatePatientCoreDraft,
		updatePatientAdministrativeProfileDraft,
		weekdayOptions,
		showToast: showToastProp,
	} = props;

	const triggerToast = showToastProp ?? showToast;

	const {
		localQuery,
		handleSearchChange,
		handleClearSearch,
		showLostPatientsOnly,
		isLoadingLost,
		toggleLostPatients,
		patientCategoryFilter,
		setPatientCategoryFilter,
		countAll,
		countTreatment,
		countPrimary,
		countDebt,
		countArchive,
		displayPatients,
		patientPagination,
	} = usePatientsFilterLogic({
		filteredPatients,
		query,
		setQuery,
		appointments: props?.dashboard?.appointments,
		patientInsightById,
		selectedPatientId,
		setSelectedPatientId,
		setMobileActiveView,
		showToastFn: triggerToast,
	});

	usePatientsKeyboardShortcuts({
		searchInputRef,
		isPatientCardModalOpen,
		setIsPatientCardModalOpen,
		isCreateModalOpen,
		setIsCreateModalOpen,
		isLoyaltyModalOpen,
		setIsLoyaltyModalOpen,
		localQuery,
		query,
		handleClearSearch,
		displayPatients,
		selectedPatientId,
		patientPagination,
		handleSelectPatient,
	});

	usePatientsRouteAndEvents({
		setIsPatientCardModalOpen,
		handleSelectPatient,
		setIsFamilyWalletModalOpen,
	});

	const [isPhotoProtocolOpen, setIsPhotoProtocolOpen] = useState(false);
	const { isSoloDoctor, isMultiBranch } = useActiveBranchContext();
	const invalidateDomains = useClinicDomainInvalidation();
	const activeOrgId = resolveActiveClinicQueryOrgId();
	const patientsKeysetQuery = usePatientsKeysetQuery({
		orgId: activeOrgId,
		search: props.query,
		enabled: Boolean(logicContext?.dashboard) && typeof window !== "undefined",
	});

	useEffect(() => {
		const items = patientsKeysetQuery.data?.items;
		if (!items || items.length === 0 || typeof setDashboard !== "function") {
			return;
		}
		setDashboard((prev) => {
			if (!prev) {
				return prev;
			}
			const nextPatients = hydratePatientsFromKeysetItems(
				prev.patients,
				items,
				prev.clinicSettings?.profile?.organizationId ?? activeOrgId,
			);
			if (nextPatients === prev.patients) {
				return prev;
			}
			return {
				...prev,
				patients: nextPatients,
			};
		});
	}, [patientsKeysetQuery.data, setDashboard, activeOrgId]);

	useEffect(() => {
		return onClinicEvent("patient:open-photo-protocol", (detail) => {
			if (detail && typeof detail === "object" && "patientId" in detail && typeof detail.patientId === "string" && detail.patientId) {
				handleSelectPatient(detail.patientId);
			}
			setIsPhotoProtocolOpen(true);
		});
	}, [handleSelectPatient]);

	useEffect(() => {
		const handleBalanceChange = () => {
			void invalidateDomains(["patients", "billing", "invoices"]);
		};
		const unsubClinicEv_0 = onClinicEvent("patient:balance-changed", () => { handleBalanceChange(); });
		const unsubClinicEv_1 = onClinicEvent("family:data-changed", () => { handleBalanceChange(); });
		return () => {
			unsubClinicEv_0();
			unsubClinicEv_1();
		};
	}, [invalidateDomains]);

	const featureSalience = useMemo(
		() =>
			patientListFeatureSalience({
				insights: Array.from((patientInsightById || new Map()).values()),
				riskLabels: patientInsightRiskLabels || {},
			}),
		[patientInsightById, patientInsightRiskLabels],
	);

	const patientCoreNameMissing =
		(patientCoreDraft?.fullName ?? "").trim().length === 0;

	const savePatientCore = () =>
		executePatientCoreSaveAutonomy({
			selectedPatient,
			patientCoreNameMissing,
			patientCoreDirty,
			savePatientCoreProp,
			showToastFn: triggerToast,
		});

	const savePatientAdministrativeProfile = () =>
		executePatientAdministrativeProfileSaveAutonomy({
			selectedPatient,
			patientAdministrativeProfileDirty,
			patientAdministrativeProfileValidationMessage,
			savePatientAdministrativeProfileProp,
			showToastFn: triggerToast,
		});

	const patientCoreSaveGuidanceId = "patient-core-save-guidance";
	const patientAdministrativeSaveGuidanceId = "patient-admin-save-guidance";
	const patientCoreSaveGuidance = !selectedPatient
		? "Выберите пациента перед сохранением карточки."
		: patientCoreNameMissing
			? "ФИО пациента обязательно для расписания, документов и связи."
			: patientCoreSaveState === "saving"
				? "Карточка пациента уже сохраняется."
				: !patientCoreDirty
					? "В карточке пациента нет новых изменений."
					: null;
	const patientAdministrativeSaveGuidance = !selectedPatient
		? "Выберите пациента перед сохранением реквизитов."
		: patientAdministrativeProfileValidationMessage
			? patientAdministrativeProfileValidationMessage
			: patientAdministrativeProfileSaveState === "saving"
				? "Реквизиты пациента уже сохраняются."
				: !patientAdministrativeProfileDirty
					? "В реквизитах пациента нет новых изменений."
					: null;

	return (
		<div
			className="patients-panel min-h-screen max-md:min-h-0 h-full flex-1 pb-20 max-md:pb-0 border-0 bg-transparent shadow-none p-0"
			id="patients"
		>
			{/* Mobile Dedicated Apple Health Grouped Inset Experience (<768px) */}
			<div className="md:hidden w-full">
				{mobileActiveView === "list" ? (
					<MobilePatientsGroupedList
						patients={displayPatients ?? []}
						selectedPatientId={selectedPatient?.id ?? null}
						onSelectPatient={handleSelectPatient}
						onCreatePatient={() => setIsCreateModalOpen(true)}
						onOpenTactileSearch={() => setShowTactileSearch(true)}
						onOpenRecallsHub={() => emitClinicEvent("patient:open-recalls-hub")}
						patientInsightById={patientInsightById}
						query={localQuery}
						onQueryChange={handleSearchChange}
						onClearQuery={handleClearSearch}
						showLostPatientsOnly={showLostPatientsOnly}
						onToggleLostPatients={toggleLostPatients}
						isLoadingLost={isLoadingLost}
						money={money}
					/>
				) : mobileActiveView === "card" && selectedPatient ? (
					<MobilePatientProfileWorkspace
						patient={selectedPatient}
						dashboard={props.dashboard as DashboardData | null | undefined}
						onBack={() => setMobileActiveView("list")}
						onSelectPatient={handleSelectPatient}
						onOpenVisit={(visitId) =>
							executeOpenPatientVisitAutonomy({ selectedPatient, visitId })
						}
						onNewAppointment={() =>
							executeBookPatientAppointmentAutonomy({ selectedPatient })
						}
						money={money}
						patientCoreDraft={patientCoreDraft}
						updatePatientCoreDraft={updatePatientCoreDraft}
						savePatientCore={savePatientCore}
						patientCoreDirty={patientCoreDirty}
						patientCoreSaveState={patientCoreSaveState}
					/>
				) : null}
			</div>

			{/* Subcomponent 1: Desktop Filter Toolbar & Segmentation */}
			<PatientsFilterToolbar
				query={localQuery}
				onQueryChange={handleSearchChange}
				onClearQuery={handleClearSearch}
				searchInputRef={searchInputRef}
				filteredPatients={props.filteredPatients}
				onSelectPatient={(id) => setSelectedPatientId(id)}
				onOpenRecallsHub={() => emitClinicEvent("patient:open-recalls-hub")}
				onOpenTactileSearch={() => setShowTactileSearch(true)}
				showLostPatientsOnly={showLostPatientsOnly}
				onToggleLostPatients={toggleLostPatients}
				isLoadingLost={isLoadingLost}
				onOpenCreatePatient={() => setIsCreateModalOpen(true)}
				categoryFilter={patientCategoryFilter}
				onCategoryFilterChange={setPatientCategoryFilter}
				counts={{ countAll, countTreatment, countPrimary, countDebt, countArchive }}
			/>

			{/* Main Patient Grid (Master-Detail) positioned directly below header */}
			<div className="patients-main-grid hidden md:grid">
				{/* Subcomponent 2: Left Column - Patient Master List with virtualization & row actions */}
				<PatientsMasterList
					patients={displayPatients}
					selectedPatientId={selectedPatient?.id ?? null}
					onSelectPatient={handleSelectPatient}
					patientInsightById={patientInsightById}
					patientInsightRiskLabels={patientInsightRiskLabels}
					featureSalience={featureSalience}
					money={money}
					pagination={patientPagination}
					onOpenVisit={(patient) =>
						executeOpenPatientVisitAutonomy({ selectedPatient: patient })
					}
					onBookAppointment={(patient) =>
						executeBookPatientAppointmentAutonomy({ selectedPatient: patient })
					}
					onOpenPatientCard={(patient) => {
						handleSelectPatient(patient.id);
						setIsPatientCardModalOpen(true);
					}}
					onOpenCreatePatient={() => setIsCreateModalOpen(true)}
					onClearSearch={handleClearSearch}
					query={query}
				/>

				{/* Right Column: Selected Patient Details & Administrative Panels */}
				<PatientDetailsPanel
					selectedPatient={selectedPatient}
					onBackToList={() => setMobileActiveView("list")}
					onOpenVisit={() =>
						executeOpenPatientVisitAutonomy({ selectedPatient })
					}
					onOpenPatientCardModal={() => setIsPatientCardModalOpen(true)}
					onOpenLoyaltyModal={() => setIsLoyaltyModalOpen(true)}
					patientCoreDraft={patientCoreDraft}
					updatePatientCoreDraft={updatePatientCoreDraft}
					patientCoreSaveState={patientCoreSaveState}
					patientCoreDirty={patientCoreDirty}
					savePatientCore={savePatientCore}
					patientCoreSaveGuidance={patientCoreSaveGuidance}
					patientCoreSaveGuidanceId={patientCoreSaveGuidanceId}
					patientAdministrativeProfileDraft={patientAdministrativeProfileDraft}
					updatePatientAdministrativeProfileDraft={
						updatePatientAdministrativeProfileDraft
					}
					patientAdministrativeProfileSaveState={
						patientAdministrativeProfileSaveState
					}
					patientAdministrativeProfileDirty={
						patientAdministrativeProfileDirty
					}
					patientAdministrativeProfileValidationMessage={
						patientAdministrativeProfileValidationMessage
					}
					savePatientAdministrativeProfile={savePatientAdministrativeProfile}
					patientAdministrativeSaveGuidance={
						patientAdministrativeSaveGuidance
					}
					patientAdministrativeSaveGuidanceId={
						patientAdministrativeSaveGuidanceId
					}
					weekdayOptions={weekdayOptions}
					normalizeOptionalWorkingDaysDraft={
						normalizeOptionalWorkingDaysDraft
					}
					dashboard={props.dashboard}
					executePatientSomaticNorm={() =>
						executePatientSomaticNormAutonomy({
							selectedPatient,
							currentNotes: patientCoreDraft.notes,
							updatePatientCoreDraft,
							showToastFn: triggerToast,
						})
					}
					executeBookAppointment={() =>
						executeBookPatientAppointmentAutonomy({ selectedPatient })
					}
				/>
			</div>

			{selectedPatient && !isSoloDoctor && isMultiBranch && (
				<Suspense
					fallback={
						<div className="mt-4">
							<DenteSkeleton variant="card" />
						</div>
					}
				>
					<div className="mt-4">
						<CrossOrgEmrConsentsCard
							patientId={selectedPatient.id}
							patientName={selectedPatient.fullName}
						/>
					</div>
				</Suspense>
			)}

			{/* Global / Sub-Modals (Lazily Loaded) */}
			{isCreateModalOpen && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<CreatePatientModal
						key={`create-patient-${createModalKey}`}
						isOpen={isCreateModalOpen}
						onClose={() => {
							setIsCreateModalOpen(false);
							usePatientStore.getState().resetDraft();
							setCreateModalKey((prev) => prev + 1);
						}}
						createPatient={createPatient}
					/>
				</Suspense>
			)}

			{isPatientCardModalOpen && selectedPatient && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<PatientCardModal
						key={selectedPatient.id || "draft"}
						patient={selectedPatient}
						isOpen={isPatientCardModalOpen}
						onClose={() => {
							setIsPatientCardModalOpen(false);
							usePatientStore.getState().resetDraft();
						}}
						onApplySomaticNorm={() =>
							executePatientSomaticNormAutonomy({
								selectedPatient,
								currentNotes: patientCoreDraft.notes,
								updatePatientCoreDraft,
								showToastFn: triggerToast,
							})
						}
						onNavigateToVisit={() => {
							setIsPatientCardModalOpen(false);
							usePatientStore.getState().resetDraft();
							executeOpenPatientVisitAutonomy({
								selectedPatient,
								showToastFn: triggerToast,
							});
						}}
						onSavePatient={(updatedGeneral, updatedSafety) =>
							executePatientCardModalSaveAutonomy({
								selectedPatient,
								updatedGeneral,
								updatedSafety,
								updatePatientCoreDraft,
								updatePatientAdministrativeProfileDraft,
								setDashboard,
							})
						}
					/>
				</Suspense>
			)}

			{isLoyaltyModalOpen && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<LoyaltyStudioModal
						key={selectedPatient?.id || "loyalty_studio"}
						isOpen={isLoyaltyModalOpen}
						onClose={() => setIsLoyaltyModalOpen(false)}
						patientId={selectedPatient?.id}
						patientName={selectedPatient?.fullName}
						medicalCardNumber={
							// S47/8bi: реальный номер медкарты или честный дефолт модала
							// ("№ —") — срез UUID больше не выдаётся за номер карты.
							(selectedPatient &&
							"cardNumber" in selectedPatient &&
							typeof selectedPatient.cardNumber === "string"
								? selectedPatient.cardNumber
								: undefined) ??
							(selectedPatient &&
							"medicalCardNumber" in selectedPatient &&
							typeof selectedPatient.medicalCardNumber === "string"
								? selectedPatient.medicalCardNumber
								: undefined)
						}
					/>
				</Suspense>
			)}

			{showTactileSearch && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<RadiologyPatientSearchModal
						key="radiology_tactile_search"
						isOpen={showTactileSearch}
						onClose={() => setShowTactileSearch(false)}
						initialFilters={tactileFilters}
						onApply={(filters) => setTactileFilters(filters)}
					/>
				</Suspense>
			)}

			{isPhotoProtocolOpen && selectedPatient && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<ClinicalPhotoProtocolModal
						key={selectedPatient.id || "clinical_photo_protocol"}
						isOpen={isPhotoProtocolOpen}
						onClose={() => setIsPhotoProtocolOpen(false)}
						patientId={selectedPatient.id}
						patientName={selectedPatient.fullName}
						patientCardNumber={
							("cardNumber" in selectedPatient && typeof selectedPatient.cardNumber === "string"
								? selectedPatient.cardNumber
								: undefined) ??
							("medicalCardNumber" in selectedPatient && typeof selectedPatient.medicalCardNumber === "string"
								? selectedPatient.medicalCardNumber
								: undefined)
							// S47/8bi: реальный номер карты или undefined — модал сам
							// честно показывает пустоту; UUID-срез снесён.
						}
					/>
				</Suspense>
			)}

			{isFamilyWalletModalOpen && (
				<Suspense fallback={<DenteModalLoadingFallback />}>
					<FamilyWalletModal
						key={selectedPatient?.id || selectedPatientId || "family_wallet"}
						isOpen={isFamilyWalletModalOpen}
						onClose={() => setIsFamilyWalletModalOpen(false)}
						patientId={selectedPatient?.id || selectedPatientId || ""}
						patientName={selectedPatient?.fullName || ""}
						onFamilyDataChanged={() => {
							void invalidateDomains(["patients", "billing", "invoices"]);
							void patientsKeysetQuery.refetch();
						}}
					/>
				</Suspense>
			)}
		</div>
	);
}

export default PatientsView;
