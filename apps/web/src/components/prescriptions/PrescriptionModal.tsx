/**
 * prescriptionModal.tsx — SINGLE Canonical A5 Prescription & Patient Care Modal (SSOT).
 * Replaces 5 legacy modal clones, pediatric weight calculators (8y), and 3rd allergy duplicate.
 * Mandates: 8e (zero disabled CTAs), 8am (1 Primary CTA var(--primary)), 8x/8zg (plain Russian), 8bn (resetDraft).
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronUp, Clock, FileText, RefreshCw, Search, ShieldCheck, Sparkles, UserCheck } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";
import { useDocumentBrandingStore } from "../../store/documentBrandingStore";
import { hasClinicalAuthToken } from "../../lib/denteRequestHeaders";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { clientLogger } from "../../services/logging/clientLogger";
import { searchPatientsList, type PatientSearchCandidate } from "../../services/patientsApi";
import { fetchPatientPrescriptions, savePrescriptionToBackend } from "./prescriptionApiClient";
import {
	CANONICAL_DENTAL_DRUGS,
	PATIENT_CARE_RECOMMENDATIONS,
	findDrugById,
	formatSoapPrescriptionText,
	type DentalFastPrescriptionSet,
	type DentalOutpatientDrug,
} from "./prescriptionCatalogData";
import {
	PRESCRIPTION_UUID_RE,
	buildPrescriptionApiPayload,
	copyPrescriptionPatientMemo,
	parsePatientPrescriptionHistory,
	type PatientPrescriptionHistoryRow,
} from "./prescriptionHelpers";
import { PrescriptionPrintSheet } from "./PrescriptionPrintSheet";
import { PrescriptionQuickSets } from "./PrescriptionQuickSets";
import { PrescriptionDrugList } from "./PrescriptionDrugList";
import { PrescriptionFooterActions } from "./PrescriptionFooterActions";
import "./prescriptionStudio.css";

export { buildPrescriptionApiPayload, copyPrescriptionPatientMemo };

export interface PrescriptionModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patient?: {
		readonly id?: string | undefined;
		readonly fullName?: string | undefined;
		readonly name?: string | undefined;
		readonly birthDate?: string | undefined;
		readonly cardNumber?: string | undefined;
		readonly medicalCardNumber?: string | undefined;
		readonly address?: string | undefined;
		readonly snils?: string | undefined;
		readonly omsPolicy?: string | undefined;
		readonly allergies?: readonly string[] | string | undefined;
		readonly chronicDiseases?: readonly string[] | string | undefined;
	} | null | undefined;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly doctorSpecialty?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly clinicAddress?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly clinicOgrn?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly diary?: {
		readonly diagnosisIcd10?: string | undefined;
		readonly anamnesisVitae?: string | undefined;
		readonly notes?: string | undefined;
	} | undefined;
	readonly allergies?: readonly string[] | string | undefined;
	readonly initialSelectedDrugIds?: readonly string[] | undefined;
	readonly onInsertToDiary?: ((rxText: string) => void) | undefined;
	readonly onPrescriptionCreated?: ((rx: unknown) => void) | undefined;
	readonly onPrint?: (() => void) | undefined;
	readonly onSave?: ((savedRx: unknown) => void) | undefined;
	readonly disablePortal?: boolean | undefined;
}

export const PrescriptionModal: React.FC<PrescriptionModalProps> = ({
	isOpen,
	onClose,
	patient,
	patientName: propPatientName,
	doctorName: propDoctorName,
	doctorSpecialty: propDoctorSpecialty,
	clinicName: propClinicName,
	clinicAddress: propClinicAddress,
	clinicPhone: propClinicPhone,
	clinicOgrn: propClinicOgrn,
	clinicTimezone,
	diary,
	allergies: propAllergies,
	initialSelectedDrugIds,
	onInsertToDiary,
	onPrescriptionCreated,
	onPrint,
	onSave,
	disablePortal = false,
}) => {
	const brandingClinicName = useDocumentBrandingStore((s) => s.clinicName);
	const brandingClinicAddress = useDocumentBrandingStore((s) => s.clinicAddress);
	const brandingClinicPhone = useDocumentBrandingStore((s) => s.clinicPhone);
	const brandingClinicOgrn = useDocumentBrandingStore((s) => s.clinicOgrn);

	const clinicName = (propClinicName ?? brandingClinicName ?? "").trim();
	const clinicAddress = (propClinicAddress ?? brandingClinicAddress ?? "").trim();
	const clinicPhone = (propClinicPhone ?? brandingClinicPhone ?? "").trim();
	const rawOgrn = (propClinicOgrn ?? brandingClinicOgrn ?? "").trim();
	const clinicOgrn = rawOgrn ? (/^огрн/i.test(rawOgrn) ? rawOgrn : `ОГРН ${rawOgrn}`) : "";
	const rawDoctorName = (propDoctorName ?? "").trim();
	const doctorName = /^лечащий врач$/i.test(rawDoctorName) ? "" : rawDoctorName;
	const doctorSpecialty = (propDoctorSpecialty ?? "").trim();

	const [pickedPatient, setPickedPatient] = useState<PatientSearchCandidate | null>(null);
	const [isPatientPickerOpen, setIsPatientPickerOpen] = useState(false);
	const [patientSearchQuery, setPatientSearchQuery] = useState("");
	const [patientSearchResults, setPatientSearchResults] = useState<readonly PatientSearchCandidate[]>([]);
	const [patientSearchLoading, setPatientSearchLoading] = useState(false);
	const [patientSearchError, setPatientSearchError] = useState<string | null>(null);

	const effectivePatientId = patient?.id || pickedPatient?.id || undefined;
	const patientName = (patient?.fullName || patient?.name || propPatientName || pickedPatient?.fullName || "").trim();
	const patientCard = (patient?.medicalCardNumber || patient?.cardNumber || "").trim();
	const patientBirthDate = (patient?.birthDate || pickedPatient?.birthDate || "").trim();

	useEffect(() => {
		if (!isOpen || !isPatientPickerOpen || !hasClinicalAuthToken()) return;
		const controller = new AbortController();
		const timer = setTimeout(() => {
			setPatientSearchLoading(true);
			setPatientSearchError(null);
			void searchPatientsList(patientSearchQuery, 8, { signal: controller.signal })
				.then((list) => {
					if (!controller.signal.aborted) setPatientSearchResults(list);
				})
				.catch((err: unknown) => {
					if (controller.signal.aborted) return;
					clientLogger.warn("[PrescriptionModal] searchPatientsList failed:", err);
					setPatientSearchError("Не удалось загрузить список пациентов. Повторите поиск.");
				})
				.finally(() => {
					if (!controller.signal.aborted) setPatientSearchLoading(false);
				});
		}, 180);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}, [isOpen, isPatientPickerOpen, patientSearchQuery]);

	const rawAllergies = patient?.allergies || propAllergies || [];
	const allergiesList = useMemo<string[]>(() => {
		if (Array.isArray(rawAllergies)) return rawAllergies.map(String).filter(Boolean);
		if (typeof rawAllergies === "string") return rawAllergies.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
		return [];
	}, [rawAllergies]);
	const allergiesString = allergiesList.join(", ");
	const hasPenicillinAllergy = useMemo(() => /пенициллин|амокси|ампицилл/i.test(allergiesString), [allergiesString]);
	const hasNsaidAllergy = useMemo(() => /нпвс|нпвп|аспирин|кеторол|ибупрофен|нимесулид/i.test(allergiesString), [allergiesString]);

	const [selectedDrugIds, setSelectedDrugIds] = useState<string[]>(() =>
		initialSelectedDrugIds !== undefined ? [...initialSelectedDrugIds] : [],
	);
	const [activeCategory, setActiveCategory] = useState("all");
	const [formType, setFormType] = useState<"standard" | "special">("standard");
	const [mobileTab, setMobileTab] = useState<"catalog" | "preview">("catalog");
	const [searchQuery, setSearchQuery] = useState("");
	const [isMemoCopied, setIsMemoCopied] = useState(false);
	const [isSoapCopied, setIsSoapCopied] = useState(false);
	const [historyRows, setHistoryRows] = useState<PatientPrescriptionHistoryRow[]>([]);
	const [historyError, setHistoryError] = useState<string | null>(null);
	const [historyLoading, setHistoryLoading] = useState(false);
	const [isHistoryExpanded, setIsHistoryExpanded] = useState(false);

	const patientUuid =
		typeof effectivePatientId === "string" && PRESCRIPTION_UUID_RE.test(effectivePatientId.trim())
			? effectivePatientId.trim()
			: null;

	const loadPatientHistory = useCallback(async () => {
		if (!patientUuid || !hasClinicalAuthToken()) {
			setHistoryRows([]);
			setHistoryError(null);
			return;
		}
		setHistoryLoading(true);
		setHistoryError(null);
		try {
			const rawRows = await fetchPatientPrescriptions(patientUuid);
			setHistoryRows(parsePatientPrescriptionHistory(rawRows));
		} catch (err: unknown) {
			clientLogger.warn("[PrescriptionModal] fetchPatientPrescriptions failed:", err);
			setHistoryError(err instanceof Error && err.message ? err.message : "Не удалось загрузить историю назначений.");
		} finally {
			setHistoryLoading(false);
		}
	}, [patientUuid]);

	useEffect(() => {
		if (!isOpen || !patientUuid || !hasClinicalAuthToken()) return;
		void loadPatientHistory();
	}, [isOpen, patientUuid, loadPatientHistory]);

	const selectedDrugs = useMemo(
		() => selectedDrugIds.map((id) => findDrugById(id)).filter((d): d is DentalOutpatientDrug => Boolean(d)),
		[selectedDrugIds],
	);
	const filteredDrugs = useMemo(() => {
		const query = searchQuery.trim().toLowerCase();
		return CANONICAL_DENTAL_DRUGS.filter((d) => {
			if (activeCategory !== "all" && d.category !== activeCategory) return false;
			if (!query) return true;
			return (
				d.tradeName.toLowerCase().includes(query) ||
				(d.activeSubstanceRu?.toLowerCase().includes(query) ?? false) ||
				(d.memoInstruction?.toLowerCase().includes(query) ?? false)
			);
		});
	}, [activeCategory, searchQuery]);

	const handleToggleDrug = useCallback(
		(drugId: string) => setSelectedDrugIds((prev) => (prev.includes(drugId) ? prev.filter((id) => id !== drugId) : [...prev, drugId])),
		[],
	);
	const handleSelectFastSet = useCallback((set: DentalFastPrescriptionSet) => setSelectedDrugIds([...set.drugIds]), []);
	const handleRemoveDrug = useCallback((drugId: string) => setSelectedDrugIds((prev) => prev.filter((id) => id !== drugId)), []);
	const handleClearDrugs = useCallback(() => setSelectedDrugIds([]), []);

	const handleCopyPatientMemo = useCallback(() => {
		void copyPrescriptionPatientMemo({ selectedDrugs, clinicName, clinicPhone, patientName, doctorName, clinicTimezone }).then((res) => {
			if (res.status === "copied") {
				setIsMemoCopied(true);
				setTimeout(() => setIsMemoCopied(false), 2500);
			}
		});
	}, [clinicName, clinicPhone, patientName, doctorName, clinicTimezone, selectedDrugs]);

	const handleCopySoap = useCallback(() => {
		if (!onInsertToDiary) {
			emitClinicEvent("toast:show", {
				text: "Откройте активный визит пациента, чтобы внести назначения в дневник приёма",
				type: "info",
			});
			return;
		}
		const text = formatSoapPrescriptionText(selectedDrugs);
		onInsertToDiary(text);
		void copyToClinicClipboard(text).then((ok) => {
			if (ok) {
				setIsSoapCopied(true);
				setTimeout(() => setIsSoapCopied(false), 2500);
			} else {
				emitClinicEvent("toast:show", {
					text: "Назначения внесены в дневник, но не скопированы в буфер обмена",
					type: "warning",
				});
			}
		});
	}, [selectedDrugs, onInsertToDiary]);

	const handlePrint = useCallback(() => {
		if (onPrint) onPrint();
		else if (typeof window !== "undefined") window.print();
	}, [onPrint]);

	const resetDraft = useCallback(() => {
		setSelectedDrugIds(initialSelectedDrugIds !== undefined ? [...initialSelectedDrugIds] : []);
		setSearchQuery("");
		setActiveCategory("all");
		setFormType("standard");
		setMobileTab("catalog");
		setIsMemoCopied(false);
		setIsSoapCopied(false);
		setIsHistoryExpanded(false);
		setHistoryError(null);
		setPickedPatient(null);
		setIsPatientPickerOpen(false);
		setPatientSearchQuery("");
		setPatientSearchResults([]);
		setPatientSearchError(null);
	}, [initialSelectedDrugIds]);

	const handleClose = useCallback(() => {
		resetDraft();
		onClose();
	}, [resetDraft, onClose]);

	const handleIssueAndSubmit = useCallback(() => {
		const rxPayload = { patientName, doctorName, clinicName, formType, drugs: selectedDrugs, issuedAt: new Date().toISOString() };
		if (patientUuid && hasClinicalAuthToken()) {
			const apiPayload = buildPrescriptionApiPayload({
				patientId: patientUuid,
				formType,
				selectedDrugs,
				patientAddress: patient?.address,
				patientSnils: patient?.snils,
				patientOmsPolicy: patient?.omsPolicy,
				diagnosisIcd10: diary?.diagnosisIcd10,
				notes: diary?.notes,
			});
			if (apiPayload) {
				void savePrescriptionToBackend(apiPayload)
					.then((saved) => {
						if (onPrescriptionCreated) onPrescriptionCreated(saved);
					})
					.catch((err: unknown) => {
						clientLogger.warn("[PrescriptionModal] savePrescriptionToBackend failed:", err);
						emitClinicEvent("toast:show", {
							text: err instanceof Error && err.message ? err.message : "Не удалось сохранить бланк на сервере — текст передан в карту.",
							type: "warning",
						});
					});
			}
		}
		if (onSave) onSave(rxPayload);
		if (onInsertToDiary) onInsertToDiary(formatSoapPrescriptionText(selectedDrugs));
		handleClose();
	}, [patientName, doctorName, clinicName, formType, selectedDrugs, patientUuid, patient?.address, patient?.snils, patient?.omsPolicy, diary?.diagnosisIcd10, diary?.notes, onPrescriptionCreated, onSave, onInsertToDiary, handleClose]);

	if (!isOpen) return null;

	const modalSubtitle = [patientName, patientCard, doctorName, diary?.diagnosisIcd10, formType === "special" ? "Срок: 15 дней" : "Срок: 60 дней"]
		.filter(Boolean)
		.join(" · ");

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleClose}
			title="Рецепт и лист назначений"
			mobileTitle="Рецепт А5"
			subtitle={modalSubtitle}
			size="studio"
			mobilePresentation="fullscreen-sheet"
			initialFocus="surface"
			testId="prescription-modal"
			disablePortal={disablePortal}
			footer={
				<PrescriptionFooterActions
					onPrint={handlePrint}
					onCopyPatientMemo={handleCopyPatientMemo}
					isMemoCopied={isMemoCopied}
					onCopySoap={handleCopySoap}
					isSoapCopied={isSoapCopied}
					hasActiveVisitContext={Boolean(onInsertToDiary)}
					onCancel={handleClose}
					onIssueAndSubmit={handleIssueAndSubmit}
				/>
			}
		>
			<div className="rx-studio-inner flex flex-col min-h-0" data-testid="prescription-print-modal" data-modal="prescription-modal" id="prescription-modal">
				<div className="hidden md:flex items-center justify-between gap-2 pb-1 shrink-0 flex-wrap">
					<div className="rx-form-switcher p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]" role="tablist" aria-label="Тип бланка">
						<DenteButton type="button" variant="ghost" size="sm" role="tab" aria-selected={formType === "standard"} onClick={() => setFormType("standard")} className={`rx-form-switch-btn h-8 rounded-lg ${formType === "standard" ? "active" : ""}`}>
							Обычный рецепт
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" role="tab" aria-selected={formType === "special"} onClick={() => setFormType("special")} className={`rx-form-switch-btn h-8 rounded-lg ${formType === "special" ? "active" : ""}`}>
							Специальный бланк
						</DenteButton>
					</div>
				</div>

				{!patientName ? (
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2.5 space-y-2 shrink-0" data-testid="prescription-patient-picker-banner">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex items-center gap-2 text-xs text-[var(--ink)]">
								<UserCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
								<span>Пациент не выбран — укажите карту, чтобы сохранить бланк в историю.</span>
							</div>
							<DenteButton type="button" variant="secondary" size="sm" className="max-md:min-h-[44px]" data-testid="prescription-open-patient-picker-btn" onClick={() => setIsPatientPickerOpen((prev) => !prev)} leftIcon={<Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}>
								<span>{isPatientPickerOpen ? "Скрыть поиск" : "Выбрать пациента"}</span>
							</DenteButton>
						</div>
						{isPatientPickerOpen ? (
							<div className="space-y-2 pt-1 border-t border-[var(--line)]">
								<DenteInput value={patientSearchQuery} onChange={(e) => setPatientSearchQuery(e.target.value)} placeholder="ФИО или телефон пациента" aria-label="Поиск пациента" leftIcon={<Search className="w-4 h-4 shrink-0" aria-hidden="true" />} data-testid="prescription-patient-search-input" />
								{patientSearchLoading ? (
									<p className="m-0 text-xs text-[var(--ink-muted)]">Ищем пациентов…</p>
								) : patientSearchError ? (
									<p className="m-0 text-xs text-[var(--danger)]" role="alert">{patientSearchError}</p>
								) : patientSearchResults.length === 0 ? (
									<p className="m-0 text-xs text-[var(--ink-muted)]">Введите фамилию пациента, чтобы выбрать карту.</p>
								) : (
									<div className="flex flex-col gap-1 max-h-36 overflow-y-auto">
										{patientSearchResults.map((cand) => (
											<DenteButton key={cand.id} type="button" variant="ghost" size="sm" fullWidth className="justify-between text-left max-md:min-h-[44px]" onClick={() => { setPickedPatient(cand); setIsPatientPickerOpen(false); }}>
												<span className="truncate font-medium text-[var(--ink)]">{cand.fullName}</span>
												<span className="text-xs text-[var(--ink-muted)] shrink-0">{cand.phone || cand.birthDate || "Выбрать"}</span>
											</DenteButton>
										))}
									</div>
								)}
							</div>
						) : null}
					</div>
				) : null}

				{historyRows.length > 0 || historyError ? (
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 space-y-2 shrink-0" data-testid="prescription-patient-history-strip">
						{historyError ? (
							<div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--danger)]">
								<span>{historyError}</span>
								<DenteButton type="button" variant="ghost" size="sm" loading={historyLoading} className="max-md:min-h-[44px]" onClick={() => void loadPatientHistory()} leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}>
									<span>Повторить</span>
								</DenteButton>
							</div>
						) : (
							<>
								<div className="flex items-center justify-between gap-2">
									<span className="text-xs font-medium text-[var(--ink)]">Ранее выписано ({historyRows.length})</span>
									<DenteButton type="button" variant="ghost" size="sm" className="max-md:min-h-[44px]" onClick={() => setIsHistoryExpanded((prev) => !prev)} leftIcon={isHistoryExpanded ? <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}>
										<span>{isHistoryExpanded ? "Скрыть" : "Показать"}</span>
									</DenteButton>
								</div>
								{isHistoryExpanded ? (
									<ul className="m-0 pl-4 space-y-1 text-xs text-[var(--muted)] max-h-28 overflow-y-auto">
										{historyRows.slice(0, 10).map((row) => (
											<li key={row.id}>{[row.number, row.dateLabel, row.diagnosis].filter(Boolean).join(" · ")}</li>
										))}
									</ul>
								) : null}
							</>
						)}
					</div>
				) : null}

				{allergiesList.length > 0 ? (
					<div data-testid="prescription-allergy-modal-banner" className="rx-allergy-strip rounded-lg border border-[var(--rx-amber-line)]">
						<div className="rx-allergy-strip-content">
							<AlertTriangle className="w-4 h-4 text-[var(--warn-fg)] shrink-0" aria-hidden="true" />
							<span>В карте отмечена аллергия: {allergiesString}. Проверьте выбор препаратов — печать и сохранение доступны.</span>
						</div>
					</div>
				) : null}

				<div className="rx-mobile-tabs">
					<div className="rx-mobile-tabs-grid p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]" role="tablist" aria-label="Раздел рецепта">
						<DenteButton type="button" variant="ghost" size="md" role="tab" aria-selected={mobileTab === "catalog"} onClick={() => setMobileTab("catalog")} leftIcon={<Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />} className={`rx-mobile-tab-btn max-md:min-h-[44px] [&>span]:overflow-visible ${mobileTab === "catalog" ? "active" : ""}`}>
							Наборы и список ({selectedDrugs.length})
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="md" role="tab" aria-selected={mobileTab === "preview"} onClick={() => setMobileTab("preview")} leftIcon={<FileText className="w-4 h-4 shrink-0" aria-hidden="true" />} className={`rx-mobile-tab-btn max-md:min-h-[44px] [&>span]:overflow-visible ${mobileTab === "preview" ? "active" : ""}`}>
							Бланк А5
						</DenteButton>
					</div>
				</div>

				<div className="rx-workbench-grid">
					<div className={`rx-workbench-left ${mobileTab === "preview" ? "hidden-mobile" : ""}`}>
						<PrescriptionQuickSets onSelectFastSet={handleSelectFastSet} hasPenicillinAllergy={hasPenicillinAllergy} hasNsaidAllergy={hasNsaidAllergy} />
						<PrescriptionDrugList
							searchQuery={searchQuery}
							onSearchChange={setSearchQuery}
							activeCategory={activeCategory}
							onSelectCategory={setActiveCategory}
							filteredDrugs={filteredDrugs}
							selectedDrugIds={selectedDrugIds}
							onToggleDrug={handleToggleDrug}
							selectedDrugs={selectedDrugs}
							onRemoveDrug={handleRemoveDrug}
							onClearDrugs={handleClearDrugs}
							hasPenicillinAllergy={hasPenicillinAllergy}
							hasNsaidAllergy={hasNsaidAllergy}
						/>
					</div>

					<div className={`rx-workbench-right ${mobileTab === "catalog" ? "hidden-mobile" : ""}`}>
						<div className="md:hidden">
							<div className="rx-form-switcher w-full grid grid-cols-2 p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]" role="tablist" aria-label="Тип бланка">
								<DenteButton type="button" variant="ghost" size="sm" role="tab" aria-selected={formType === "standard"} onClick={() => setFormType("standard")} className={`rx-form-switch-btn max-md:min-h-[44px] ${formType === "standard" ? "active" : ""}`}>
									Обычный
								</DenteButton>
								<DenteButton type="button" variant="ghost" size="sm" role="tab" aria-selected={formType === "special"} onClick={() => setFormType("special")} className={`rx-form-switch-btn max-md:min-h-[44px] ${formType === "special" ? "active" : ""}`}>
									Специальный
								</DenteButton>
							</div>
						</div>

						<div className="rx-care-card" data-testid="patient-prescription-memo-card">
							<div className="rx-care-title">
								<Clock className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
								<span>Памятка пациенту по уходу</span>
							</div>
							<ul className="rx-care-list">
								{PATIENT_CARE_RECOMMENDATIONS.map((rec, idx) => (
									<li key={idx}>{rec}</li>
								))}
							</ul>
						</div>

						<div className="flex-1 min-h-0">
							<div className="flex items-center justify-between mb-2 gap-2">
								<span className="text-xs font-semibold text-[var(--rx-ink-muted)]">Предпросмотр бланка А5</span>
								<span className="text-xs text-[var(--rx-ink-muted)] inline-flex items-center gap-1.5">
									<ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" aria-hidden="true" />
									<span>Лист А5</span>
								</span>
							</div>
							<PrescriptionPrintSheet
								formType={formType}
								isSpecial={formType === "special"}
								clinicName={clinicName}
								clinicAddress={clinicAddress}
								clinicPhone={clinicPhone}
								clinicOgrn={clinicOgrn}
								clinicTimezone={clinicTimezone}
								patientName={patientName}
								patientBirthDate={patientBirthDate}
								medicalCardNumber={patientCard}
								doctorName={doctorName}
								doctorSpecialty={doctorSpecialty}
								items={selectedDrugs}
								isMemoMode={false}
							/>
						</div>
					</div>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};

PrescriptionModal.displayName = "PrescriptionModal";
export default PrescriptionModal;
