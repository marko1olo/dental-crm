/**
 * apps/web/src/components/emr/MedicalRecordStudioModal.tsx
 *
 * Канонический SSOT-модуль медицинской карты приёма и клинического дневника DENTE CRM.
 * Автономия врача, Соло-врач, Единый дизайн-код Apple Mobile HIG, Живой русский язык.
 *
 * Sweet Spot: строго 380-450 строк.
 */

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
	ArrowLeft, Printer, Check, FileText, X, Sparkles, Sun, Moon,
	User, HeartPulse, Activity, Calendar, Award, ShieldCheck, Loader2,
} from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../hooks/useOverlayEscapeStack";
import { usePatientStore } from "../../store/patientStore";
import { clientLogger } from "../../services/logging/clientLogger";
import type {
	MedicalRecordData, ClinicalVisitDiaryEntry, ClinicalPassportData, ClinicalAnamnesisData,
	RecordTabType, ExtendedMedicalRecordInitialData, MedicalRecordStudioModalProps,
} from "./types/recordDataTypes";
export type { RecordTabType, ExtendedMedicalRecordInitialData, MedicalRecordStudioModalProps };
import {
	DEFAULT_MEDICAL_CARD_DATA, resolveClinicRequisites, applyMedicalCardPhysiologicalNorm,
} from "./medicalCardCatalogData";
import {
	validateMedicalRecordCompleteness, formatPatientAge, calculateDmftIndex, calculateCpitnIndex, generateMedicalRecordPrintHtml,
} from "./clinicalDiaryMath";
import { generateUuidV7, isValidFdiToothNumber, isValidUuid, sanitizePrintHtml, todayDateKeyInTimeZone } from "@dental/shared";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import { denteQueryClient } from "../../lib/queryClient";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { fetchVisitDiaryByVisitIdApi, lockDiaryEntryApi } from "../../services/emrApi";
import { showToast } from "../GlobalToast";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing";
import {
	getSynchronousDraft,
	loadOfflineDraft,
	saveOfflineDraftDebounced,
} from "../../services/offline/storage/idbDraftOps";
import { useRecordExports } from "./record/useRecordExports";
import { useMedicalRecordSave } from "./record/useMedicalRecordSave";
import { RecordHeaderMoreMenu } from "./record/RecordHeaderMoreMenu";
import { EmrVerificationStatusBadge } from "./record/EmrVerificationStatusBadge";
import { DiaryRequiresResignBanner } from "./record/DiaryRequiresResignBanner";
import { CryptoProSigner } from "../visit/CryptoProSigner";
import { DenteButton, DenteSelect } from "../ui";
import { ClinicalProtocolsCatalogModal } from "../visit/clinicalCatalog/ClinicalProtocolsCatalogModal";
import { RecordPassportTab } from "./record/tabs/RecordPassportTab";
import { RecordAnamnesisTab } from "./record/tabs/RecordAnamnesisTab";
import { RecordOdontogramTab } from "./record/tabs/RecordOdontogramTab";
import { RecordDiariesTab } from "./record/tabs/RecordDiariesTab";
import { RecordEpicrisisTab } from "./record/tabs/RecordEpicrisisTab";
import "./emrStudioStyles.css";

const RECORD_TABS: Array<{ id: RecordTabType; label: string; mobileLabel: string; icon: React.FC<{ className?: string }> }> = [
	{ id: "overview", label: "Обзор и печать", mobileLabel: "Обзор", icon: FileText }, { id: "passport", label: "1. Паспортная часть", mobileLabel: "1. Паспорт", icon: User },
	{ id: "anamnesis", label: "2. Жалобы и анамнез", mobileLabel: "2. Анамнез", icon: HeartPulse }, { id: "odontogram", label: "3. Зубная формула", mobileLabel: "3. Формула", icon: Activity },
	{ id: "diaries", label: "4. Дневники визитов", mobileLabel: "4. Дневники", icon: Calendar }, { id: "epicrisis", label: "5. Итоги и наблюдение", mobileLabel: "5. Итоги", icon: Award },
];

export function parseOptionalFdiTooth(raw: string | number | null | undefined): number | null {
	if (typeof raw === "number") return isValidFdiToothNumber(raw) ? raw : null;
	if (typeof raw === "string") {
		const parsed = parseStrictFiniteNumber(raw);
		if (parsed !== null && Number.isInteger(parsed) && isValidFdiToothNumber(parsed)) {
			return parsed;
		}
	}
	return null;
}

function mergeRecordSections(base: MedicalRecordData, overlay?: ExtendedMedicalRecordInitialData | Partial<MedicalRecordData> | null): MedicalRecordData {
	if (!overlay) return base;
	return {
		...base,
		...overlay,
		clinic: { ...base.clinic, ...(overlay.clinic || {}) },
		passport: { ...base.passport, ...(overlay.passport || {}) },
		anamnesis: { ...base.anamnesis, ...(overlay.anamnesis || {}) },
		dentalStatus: { ...base.dentalStatus, ...(overlay.dentalStatus || {}) },
		visitDiaries: overlay.visitDiaries?.length ? overlay.visitDiaries : base.visitDiaries,
		epicrisis: { ...base.epicrisis, ...(overlay.epicrisis || {}) },
	};
}

export function buildProtocolDiaryEntry(params: {
	readonly patch: {
		readonly complaint?: string | undefined;
		readonly objectiveStatus?: string | undefined;
		readonly diagnosis?: string | undefined;
		readonly treatmentPlan?: string | undefined;
		readonly recommendations?: string | undefined;
	};
	readonly clinicTimezone: string;
	readonly doctorFullName: string;
	readonly doctorSpecialty: string;
	readonly toothNumber: number | null;
	readonly now?: Date | undefined;
}): ClinicalVisitDiaryEntry {
	const now = params.now ?? new Date();
	const resolvedTz = resolveClinicTimeZone(params.clinicTimezone);
	const diagnosis = params.patch.diagnosis || "";
	return {
		id: generateUuidV7(),
		entryDate: todayDateKeyInTimeZone(resolvedTz, now),
		entryTime: formatInClinicTz(now, resolvedTz, "HH:mm"),
		doctorFullName: params.doctorFullName.trim(),
		doctorSpecialty: params.doctorSpecialty || "Стоматолог-терапевт",
		toothNumber: params.toothNumber !== null ? String(params.toothNumber) : "",
		subjectiveComplaints: params.patch.complaint || "",
		objectiveStatusLocalis: params.patch.objectiveStatus || "",
		assessmentDiagnosisText: diagnosis,
		assessmentIcd10Code: diagnosis.trim().match(/^[A-Z]\d{2}(?:\.\d{1,2})?/i)?.[0]?.toUpperCase() ?? "",
		procedureProtocol: params.patch.treatmentPlan || "",
		homeCareRecommendations: params.patch.recommendations || "",
	};
}

export const MedicalRecordStudioModal: React.FC<MedicalRecordStudioModalProps> = React.memo(
	function MedicalRecordStudioModal({
		isOpen, onClose, onBack, backLabel, initialData, onSave, onOpenProtocolGenerator, isLocked, isDraft, status, initialTab,
		visitId, patientId, activeTooth,
	}) {
		const effectiveClinicTimezone = useEffectiveClinicTimezone();
		const dashboard = useAppStore((s) => s.dashboard);
		const storeSelectedPatientId = usePatientStore((s) => s.selectedPatientId);
		const effectivePatientId = patientId || storeSelectedPatientId || undefined;
		const profile = dashboard?.clinicSettings?.profile;
		const staff = dashboard?.clinicSettings?.staff;
		const resolvedPatient = useMemo(
			() => (effectivePatientId ? dashboard?.patients?.find((p) => p.id === effectivePatientId) : undefined),
			[dashboard?.patients, effectivePatientId],
		);

		const initialIsLocked = initialData?.isLocked;
		const initialStatus = initialData?.status;

		const effectiveIsDraft = Boolean(
			isDraft || isLocked === false || status === "draft" ||
			initialIsLocked === false || initialStatus === "draft" ||
			!(isLocked || initialIsLocked || status === "signed" || initialStatus === "signed"),
		);

		const resolvedClinic = useMemo(() => {
			const base = resolveClinicRequisites(initialData?.clinic, profile, staff);
			const dashName = dashboard?.clinicName?.trim();
			const isGenericCabinet =
				!base.clinicName.trim() ||
				/^Автономный кабинет врача(?:\s+DENTE)?$/i.test(base.clinicName.trim());
			const isGenericLegal =
				!base.clinicLegalName.trim() ||
				/^Автономный кабинет врача(?:\s+DENTE)?$/i.test(base.clinicLegalName.trim()) ||
				base.clinicLegalName === DEFAULT_MEDICAL_CARD_DATA.clinic.clinicLegalName;
			return {
				...base,
				...(isGenericCabinet && dashName ? { clinicName: dashName } : {}),
				...(isGenericLegal && dashName ? { clinicLegalName: dashName } : {}),
			};
		}, [initialData?.clinic, profile, staff, dashboard?.clinicName]);

		const buildInitialFormData = useCallback((): MedicalRecordData => {
			let draft: Partial<MedicalRecordData> | null = null;
			if (effectivePatientId) {
				const syncDraft = getSynchronousDraft<Partial<MedicalRecordData>>(`draft:emk:${effectivePatientId}`);
				if (syncDraft?.data) {
					draft = syncDraft.data;
				} else if (typeof sessionStorage !== "undefined") {
					try {
						const raw = sessionStorage.getItem(`dente:medical_card_autosave:${effectivePatientId}`);
						if (raw) draft = JSON.parse(raw);
					} catch (err) {
						clientLogger.warn("[MedicalRecordStudioModal] Ошибка разбора fallback-черновика из sessionStorage", err, {
							module: "MedicalRecordStudioModal",
							patientId: effectivePatientId,
						});
					}
				}
			}
			const rawGender =
				resolvedPatient && "gender" in resolvedPatient && typeof resolvedPatient.gender === "string"
					? resolvedPatient.gender
					: undefined;
			const inferredSex: ClinicalPassportData["patientSex"] =
				rawGender === "male" || rawGender === "female"
					? rawGender
					: resolvedPatient?.fullName && /(вна|чна|шна)$/i.test(resolvedPatient.fullName.trim())
						? "female"
						: "unspecified";
			const patientOverlay: ExtendedMedicalRecordInitialData | undefined = resolvedPatient
				? {
						passport: {
							patientFullName: resolvedPatient.fullName || DEFAULT_MEDICAL_CARD_DATA.passport.patientFullName,
							patientBirthDate: resolvedPatient.birthDate || DEFAULT_MEDICAL_CARD_DATA.passport.patientBirthDate,
							patientPhone: resolvedPatient.phone || DEFAULT_MEDICAL_CARD_DATA.passport.patientPhone,
							patientSex: inferredSex,
						},
				  }
				: undefined;
			const base = mergeRecordSections(
				mergeRecordSections(DEFAULT_MEDICAL_CARD_DATA, { clinic: resolvedClinic }),
				patientOverlay,
			);
			return mergeRecordSections(mergeRecordSections(base, draft), initialData);
		}, [initialData, resolvedClinic, resolvedPatient, effectivePatientId]);

		const [formData, setFormData] = useState<MedicalRecordData>(buildInitialFormData);
		const isDirtyRef = useRef<boolean>(false);

		// Async IndexedDB Draft Hydration: не затираем свежий ввод врача при позднем ответе IDB
		useEffect(() => {
			if (!effectivePatientId) return;
			let cancelled = false;
			void loadOfflineDraft<Partial<MedicalRecordData>>(`draft:emk:${effectivePatientId}`).then((idbDraft) => {
				if (!cancelled && !isDirtyRef.current && idbDraft?.data) {
					setFormData((prev) => mergeRecordSections(prev, idbDraft.data));
				}
			});
			return () => { cancelled = true; };
		}, [effectivePatientId]);

		// Zero-Leak Draft (Мандаты 8zq/8bn): Сброс и гидратация formData при смене effectivePatientId
		const lastPatientIdRef = useRef<string | undefined>(effectivePatientId);
		const buildInitialRef = useRef(buildInitialFormData);
		buildInitialRef.current = buildInitialFormData;
		useEffect(() => {
			if (lastPatientIdRef.current !== effectivePatientId) {
				lastPatientIdRef.current = effectivePatientId;
				isDirtyRef.current = false;
				setFormData(buildInitialRef.current());
			}
		}, [effectivePatientId]);

		const [activeTab, setActiveTab] = useState<RecordTabType>(initialTab || "overview");
		const [zoomScale, setZoomScale] = useState<number>(1.0);
		const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
		const [copiedToast, setCopiedToast] = useState<boolean>(false);
		const [isProtocolGeneratorOpen, setIsProtocolGeneratorOpen] = useState<boolean>(false);
		const [protocolGeneratorTooth, setProtocolGeneratorTooth] = useState<number | null>(() =>
			parseOptionalFdiTooth(activeTooth),
		);
		const [diaryRequiresResign, setDiaryRequiresResign] = useState<boolean>(() => {
			return isPlainRecord(initialData) && initialData.requiresResign === true;
		});
		const [resignDiaryMeta, setResignDiaryMeta] = useState<{
			readonly id: string;
			readonly hash: string | null;
			readonly lockedAt: string | null;
		} | null>(() => {
			if (!isPlainRecord(initialData)) return null;
			const rawId = initialData.diaryId;
			if (typeof rawId !== "string" || !isValidUuid(rawId)) return null;
			return {
				id: rawId,
				hash: typeof initialData.diaryHash === "string" ? initialData.diaryHash : null,
				lockedAt: typeof initialData.lockedAt === "string" ? initialData.lockedAt : null,
			};
		});

		useEffect(() => {
			if (!isOpen) return;
			const initialNeedsResign = isPlainRecord(initialData) && initialData.requiresResign === true;
			setDiaryRequiresResign(initialNeedsResign);
			if (isPlainRecord(initialData) && typeof initialData.diaryId === "string" && isValidUuid(initialData.diaryId)) {
				setResignDiaryMeta({
					id: initialData.diaryId,
					hash: typeof initialData.diaryHash === "string" ? initialData.diaryHash : null,
					lockedAt: typeof initialData.lockedAt === "string" ? initialData.lockedAt : null,
				});
			} else {
				setResignDiaryMeta(null);
			}
			if (!visitId || !isValidUuid(visitId)) return;
			const controller = new AbortController();
			void fetchVisitDiaryByVisitIdApi(visitId, { signal: controller.signal })
				.then((diary) => {
					if (controller.signal.aborted) return;
					if (!diary) {
						setDiaryRequiresResign(false);
						setResignDiaryMeta(null);
						return;
					}
					if (typeof diary.requiresResign === "boolean") {
						setDiaryRequiresResign(diary.requiresResign);
					}
					setResignDiaryMeta({
						id: diary.id,
						hash: diary.diaryHash ?? null,
						lockedAt: diary.lockedAt ?? null,
					});
				})
				.catch((err: unknown) => {
					if (err instanceof DOMException && err.name === "AbortError") return;
					clientLogger.debug(
						"[MedicalRecordStudioModal] Не удалось проверить статус повторной подписи дневника",
						err,
						{ module: "MedicalRecordStudioModal", visitId },
					);
				});
			return () => controller.abort();
		}, [isOpen, visitId, effectivePatientId, initialData]);

		const handleOpenProtocolGenerator = useCallback((tooth?: string | number) => {
			setProtocolGeneratorTooth(
				parseOptionalFdiTooth(tooth) ??
				parseOptionalFdiTooth(activeTooth) ??
				parseOptionalFdiTooth(formData.visitDiaries[0]?.toothNumber) ??
				null,
			);
			setIsProtocolGeneratorOpen(true);
		}, [activeTooth, formData.visitDiaries]);

		const validation = useMemo(() => validateMedicalRecordCompleteness(formData), [formData]);
		const dmft = useMemo(() => calculateDmftIndex(formData.dentalStatus.odontogramTeeth), [formData.dentalStatus.odontogramTeeth]);
		const cpitn = useMemo(() => calculateCpitnIndex(formData.dentalStatus.cpitnIndex), [formData.dentalStatus.cpitnIndex]);
		const ageText = useMemo(() => formatPatientAge(formData.passport.patientBirthDate, formData.passport.cardOpenedDate), [formData.passport.patientBirthDate, formData.passport.cardOpenedDate]);
		const [isPaperDimmedInDark, setIsPaperDimmedInDark] = useState<boolean>(true);
		const medicalRecordPrintHtml = useMemo(
			() =>
				isOpen && activeTab === "overview"
					? generateMedicalRecordPrintHtml(formData, {
							isLocked: !effectiveIsDraft,
							isDraft: effectiveIsDraft,
							status: effectiveIsDraft ? "draft" : "signed",
							hideInlineDraftBadge: true,
					  })
					: "",
			[isOpen, activeTab, formData, effectiveIsDraft],
		);

		// Debounced 3-tier автосейв всей карты в IndexedDB + LocalStorage (Zero Keystroke Loss & Zero-Leak Draft)
		const autosaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
		useEffect(() => {
			if (!effectivePatientId || !isDirtyRef.current) return;
			if (autosaveRef.current) clearTimeout(autosaveRef.current);
			autosaveRef.current = setTimeout(() => {
				try {
					saveOfflineDraftDebounced(
						`draft:emk:${effectivePatientId}`,
						"RECORD_DIARY_DRAFT",
						effectivePatientId,
						formData,
						profile?.organizationId,
						600,
					);
				} catch (err) {
					clientLogger.warn("Ошибка автосохранения в IndexedDB", err, { module: "MedicalRecordStudioModal" });
				}
			}, 600);
			return () => { if (autosaveRef.current) clearTimeout(autosaveRef.current); };
		}, [formData, effectivePatientId, profile?.organizationId]);

		const resetDraft = useCallback(() => {
			isDirtyRef.current = false;
			setFormData(buildInitialRef.current());
		}, []);

		// Zero-Leak Draft (Мандаты 8zq/8bn): сброс только при реальном unmount и переходе isOpen true -> false (не при ре-рендере родителя)
		const wasOpenRef = useRef<boolean>(isOpen);
		useEffect(() => {
			if (wasOpenRef.current && !isOpen) {
				resetDraft();
			}
			wasOpenRef.current = isOpen;
		}, [isOpen, resetDraft]);

		useEffect(() => () => {
			resetDraft();
		}, [resetDraft]);

		const handleClose = useCallback(() => {
			resetDraft();
			onClose();
		}, [resetDraft, onClose]);

		useOverlayEscapeStack({
			id: "emr-medical-record-studio-modal",
			isOpen,
			priority: OVERLAY_PRIORITY.MODAL,
			onClose: handleClose,
		});

		useOverlayEscapeStack({
			id: "emr-protocol-generator-sub-overlay",
			isOpen: isOpen && isProtocolGeneratorOpen,
			priority: OVERLAY_PRIORITY.SUB_OVERLAY,
			onClose: () => setIsProtocolGeneratorOpen(false),
		});

		const { handlePrint, handleExportXml, handleExportJson, handleCopyText } = useRecordExports({ formData, effectiveIsDraft, setCopiedToast });
		const { isSaving, handleSaveForm } = useMedicalRecordSave({
			formData,
			onSave,
			visitId,
			patientId: effectivePatientId,
			initialData,
			effectiveIsDraft: effectiveIsDraft || diaryRequiresResign,
			onRequiresResignDetected: (info) => {
				setDiaryRequiresResign(info.requiresResign);
				if (info.id && isValidUuid(info.id)) {
					setResignDiaryMeta((prev) => ({
						id: info.id ?? prev?.id ?? "",
						hash: info.hash ?? prev?.hash ?? null,
						lockedAt: prev?.lockedAt ?? null,
					}));
				}
			},
		});

		const applyFormUpdate = useCallback((updater: (prev: MedicalRecordData) => MedicalRecordData) => {
			isDirtyRef.current = true;
			setFormData((prev) => { const updated = updater(prev); onSave?.(updated); return updated; });
		}, [onSave]);
		const handleApplyNorm = useCallback(() => applyFormUpdate(applyMedicalCardPhysiologicalNorm), [applyFormUpdate]);
		const handleUpdatePassport = useCallback((patch: Partial<ClinicalPassportData>) => applyFormUpdate((p) => ({ ...p, passport: { ...p.passport, ...patch } })), [applyFormUpdate]);
		const handleUpdateAnamnesis = useCallback((patch: Partial<ClinicalAnamnesisData>) => applyFormUpdate((p) => ({ ...p, anamnesis: { ...p.anamnesis, ...patch } })), [applyFormUpdate]);
		const handleAddDiary = useCallback((newDiary: ClinicalVisitDiaryEntry) => applyFormUpdate((p) => ({ ...p, visitDiaries: [newDiary, ...p.visitDiaries] })), [applyFormUpdate]);
		const handleUpdateDiary = useCallback(
			(index: number, updatedDiary: ClinicalVisitDiaryEntry) =>
				applyFormUpdate((p) => ({
					...p,
					visitDiaries: p.visitDiaries.map((entry, idx) => (idx === index ? updatedDiary : entry)),
				})),
			[applyFormUpdate],
		);
		const handleDeleteDiary = useCallback((index: number) => applyFormUpdate((p) => ({ ...p, visitDiaries: p.visitDiaries.filter((_, i) => i !== index) })), [applyFormUpdate]);

		if (!isOpen) return null;

		const numTooth = protocolGeneratorTooth;

		const modalElement = (
			<div
				className="emr-studio-backdrop" role="dialog" aria-modal="true"
				onClick={(e) => { if (e.target === e.currentTarget) handleClose(); }}
			>
				<div
					className="emr-studio-modal emr-studio-window"
					style={{ maxWidth: isFullscreen ? "100%" : "1380px", ...(isFullscreen ? { height: "98vh" } : {}) }}
				>
					{/* Нативный Drag Handle для шторки смартфона (Apple HIG) */}
					<div className="emr-studio-drag-handle sm:hidden" aria-hidden="true" />

					{/* 1-строчная профессиональная шапка */}
					<header className={`emr-studio-header ${isProtocolGeneratorOpen ? "max-md:hidden" : ""}`}>
						<div className="emr-studio-title-group">
							{onBack && (
								<DenteButton type="button" variant="secondary" size="sm" onClick={onBack} data-testid="btn-emr-back-to-card" leftIcon={<ArrowLeft className="w-3.5 h-3.5 shrink-0" />}>
									<span>{backLabel || "Назад"}</span>
								</DenteButton>
							)}
							<div className="w-full max-w-full flex-1 min-w-0 flex flex-col gap-1">
								<div className="flex items-center gap-x-2.5 gap-y-1.5 flex-wrap min-w-0">
									<h2 className="emr-studio-title truncate">
										{formData.passport.medicalCardNumber.trim()
											? `Медицинская карта приёма № ${formData.passport.medicalCardNumber.trim()}`
											: "Медицинская карта приёма"}
									</h2>
									<span
										data-testid="badge-emr-draft-status"
										data-legacy-testid="badge-emr-draft-status"
										className={`px-2 py-0.5 rounded border text-xs font-medium inline-flex items-center gap-1 shrink-0 ${
											diaryRequiresResign
												? "border-[var(--warn-fg)]/45 bg-[var(--warn-bg)] text-[var(--warn-fg)]"
												: effectiveIsDraft
													? "border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--warning-ink)]"
													: "border-[var(--success-line)] bg-[var(--success-soft)] text-[var(--success-ink)]"
										}`}
									>
										{diaryRequiresResign ? (
											<FileText className="w-3 h-3 text-current shrink-0" />
										) : effectiveIsDraft ? (
											<FileText className="w-3 h-3 text-current shrink-0" />
										) : (
											<Check className="w-3 h-3 text-current shrink-0" />
										)}
										<span className="max-md:hidden">
											{diaryRequiresResign
												? "Требуется повторная подпись"
												: effectiveIsDraft
													? "Черновик · приём открыт"
													: "Подписано врачом"}
										</span>
										<span className="md:hidden">
											{diaryRequiresResign
												? "Нужна подпись"
												: effectiveIsDraft
													? "Черновик"
													: "Подписано"}
										</span>
									</span>
									<span
										data-testid="badge-emr-completeness"
										title={validation.missingFields.length > 0 ? `Осталось заполнить: ${validation.missingFields.map((m) => m.label).join(", ")}` : "Карта заполнена полностью"}
										className={`max-md:hidden px-2 py-0.5 rounded-full border text-xs font-medium inline-flex items-center gap-1 shrink-0 ${
											validation.completenessScore >= 80
												? "border-[var(--success-line)] bg-[var(--success-soft)] text-[var(--success-ink)]"
												: "border-[var(--warning-line)] bg-[var(--warning-soft)] text-[var(--warning-ink)]"
										}`}
									>
										<ShieldCheck className="w-3 h-3 text-current shrink-0" />
										<span className="tabular-nums font-semibold">Заполнено {validation.completenessScore}%</span>
									</span>
								</div>
								<div className="w-full max-w-full truncate leading-snug text-xs text-[var(--muted,#64748b)]">
									{[
										formData.passport.patientFullName.trim()
											? `${formData.passport.patientFullName.trim()}${ageText && ageText !== "—" ? ` · ${ageText}` : ""}`
											: "",
										formData.passport.attendingDoctorFullName.trim()
											? `Врач: ${formData.passport.attendingDoctorFullName.trim()}`
											: "",
									].filter(Boolean).join(" · ")}
								</div>
							</div>
						</div>

						{/* Компактная шапка (4 действия на ПК + 1 меню Ещё; на моб. Печать + Ещё + ×) */}
						<div className="emr-studio-actions">
							<DenteButton type="button" variant="secondary" size="sm" className="dente-btn dente-btn-secondary emr-studio-btn emr-studio-btn-secondary" onClick={handleApplyNorm} data-testid="btn-emr-apply-norm" title="Заполнить физиологической нормой / Интактные зубы" leftIcon={<Sparkles className="w-4 h-4 shrink-0 text-current" />}>
								<span>Норма</span>
							</DenteButton>

							<DenteButton type="button" variant="secondary" size="sm" className="dente-btn dente-btn-secondary emr-studio-btn emr-studio-btn-secondary" onClick={handlePrint} data-testid="btn-emr-print-card" data-legacy-testid="btn-print-medical-record" title="Печать или экспорт в PDF (A4)" leftIcon={<Printer className="w-4 h-4 shrink-0 text-current" />}>
								<span className="hidden sm:inline">Печать A4</span><span className="sm:hidden">Печать</span>
							</DenteButton>

							{/* Меню дополнительных действий (масштаб, полный экран, экспорт) */}
							<RecordHeaderMoreMenu
								copiedToast={copiedToast}
								onExportXml={handleExportXml}
								onExportJson={handleExportJson}
								onCopyText={handleCopyText}
								zoomScale={activeTab === "overview" ? zoomScale : undefined}
								onZoomChange={activeTab === "overview" ? setZoomScale : undefined}
								onToggleFullscreen={() => setIsFullscreen((v) => !v)}
								isFullscreen={isFullscreen}
							/>

							{/* Ровно ОДНА Primary CTA кнопка (НИКОГДА не disabled) */}
							<DenteButton
								type="button"
								variant="primary"
								size="sm"
								clinicalAutonomy
								className="dente-btn dente-btn-primary emr-studio-btn emr-studio-btn-primary"
								onClick={handleSaveForm}
								data-testid="btn-emr-save-card"
								title="Сохранить и подписать медицинскую карту приёма"
								aria-label={isSaving ? "Сохраняем" : "Сохранить и подписать"}
								leftIcon={isSaving ? <Loader2 className="w-4 h-4 shrink-0 animate-spin" /> : <Check className="w-4 h-4 shrink-0" />}
							>
								<span>{isSaving ? "Сохраняем" : "Сохранить и подписать"}</span>
							</DenteButton>

							<DenteButton type="button" variant="secondary" size="sm" className="emr-studio-btn emr-studio-btn-secondary emr-studio-btn-icon-only emr-studio-btn-close !p-0 !gap-0" onClick={handleClose} title="Закрыть окно" aria-label="Закрыть окно" leftIcon={<X className="w-5 h-5 shrink-0 text-current" />} />
						</div>
					</header>

					{/* Навигационные табы приёма (на мобильных переносим в компактный селект внутри тела, чтобы не обрезать табы на 390px) */}
					<nav className={`emr-studio-nav max-md:hidden ${isProtocolGeneratorOpen ? "max-md:hidden" : ""}`} style={{ flexWrap: "nowrap", width: "100%", padding: "4px 16px", gap: "6px", overflowX: "auto" }}>
						{RECORD_TABS.map((tab) => {
							const Icon = tab.icon;
							const isActive = activeTab === tab.id;
							return (
								<DenteButton
									key={tab.id}
									type="button"
									variant="ghost"
									size="sm"
									className={`emr-studio-tab-btn ${isActive ? "active" : ""}`}
									onClick={() => setActiveTab(tab.id)}
									leftIcon={<Icon className="w-3.5 h-3.5 shrink-0" />}
								>
									<span>{tab.label}</span>
									{tab.id === "diaries" && (
										<span className="ml-1 text-xs font-bold opacity-80">({formData.visitDiaries.length})</span>
									)}
								</DenteButton>
							);
						})}
						<div className="ml-auto shrink-0 flex items-center gap-1.5">
							{activeTab === "overview" ? (
								<div className="emr-studio-a4-preview-toolbar items-center shrink-0">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => setIsPaperDimmedInDark((prev) => !prev)}
										leftIcon={
											isPaperDimmedInDark ? (
												<Sun className="w-3.5 h-3.5 shrink-0" />
											) : (
												<Moon className="w-3.5 h-3.5 shrink-0" />
											)
										}
										className="h-7 min-h-0 px-2.5 rounded-full text-xs whitespace-nowrap"
										data-testid="btn-emr-toggle-paper-tone"
									>
										{isPaperDimmedInDark ? "Светлый бланк" : "Мягкий бланк"}
									</DenteButton>
								</div>
							) : null}
							<EmrVerificationStatusBadge visitId={visitId} patientId={effectivePatientId} />
						</div>
					</nav>

					{/* Тело активной вкладки + встроенный боковой каталог протоколов без двойного дравера */}
					<div className="flex flex-1 min-h-0 overflow-hidden relative">
						<main className={`emr-studio-body flex-1 min-w-0 ${isProtocolGeneratorOpen ? "max-md:hidden" : ""}`}>
							<div className="emr-mobile-tab-select-wrap flex md:hidden items-center gap-2">
								<div className="flex-1 min-w-0">
									<DenteSelect
										ariaLabel="Раздел медицинской карты"
										testId="emr-mobile-tab-select"
										value={activeTab}
										onChange={(val) => {
											const matchedTab = RECORD_TABS.find((t) => t.id === val);
											if (matchedTab) setActiveTab(matchedTab.id);
										}}
										options={RECORD_TABS.map((t) => ({
											value: t.id,
											label: t.id === "diaries" ? `${t.mobileLabel} (${formData.visitDiaries.length})` : t.mobileLabel,
										}))}
									/>
								</div>
								<div className="flex items-center gap-1.5 shrink-0">
									<EmrVerificationStatusBadge visitId={visitId} patientId={effectivePatientId} />
									{activeTab === "overview" ? (
										<div className="emr-studio-a4-preview-toolbar items-center shrink-0">
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												onClick={() => setIsPaperDimmedInDark((prev) => !prev)}
												data-testid="btn-emr-toggle-paper-tone-mobile"
												title={isPaperDimmedInDark ? "Светлый бланк" : "Мягкий бланк"}
												aria-label={isPaperDimmedInDark ? "Включить светлый бланк" : "Включить мягкий бланк"}
												className="w-11 h-11 min-w-[44px] min-h-[44px] shrink-0"
												leftIcon={
													isPaperDimmedInDark ? (
														<Sun className="w-4 h-4 shrink-0 text-current" />
													) : (
														<Moon className="w-4 h-4 shrink-0 text-current" />
													)
												}
											/>
										</div>
									) : null}
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={handlePrint}
										data-testid="btn-emr-mobile-print-card"
										title="Печать A4"
										aria-label="Печать A4"
										className="w-11 h-11 min-w-[44px] min-h-[44px] shrink-0"
										leftIcon={<Printer className="w-4 h-4 shrink-0 text-current" />}
									/>
								</div>
							</div>
							{diaryRequiresResign && (activeTab !== "diaries" || formData.visitDiaries.length === 0) && (
								<DiaryRequiresResignBanner
									testId="emr-modal-requires-resign-banner"
									className="mb-3"
									actionLabel="Перейти к подписи"
									onResignClick={
										activeTab !== "diaries"
											? () => setActiveTab("diaries")
											: undefined
									}
									actionNode={
										activeTab === "diaries" && resignDiaryMeta?.id ? (
											<CryptoProSigner
												diaryHash={resignDiaryMeta.hash}
												isLocked={false}
												lockedAt={resignDiaryMeta.lockedAt}
												buttonLabel="Подписать заново"
												buttonTestId="btn-emr-diary-resign"
												ensureDraftSaved={async () => ({
													id: resignDiaryMeta.id,
													hash: resignDiaryMeta.hash,
												})}
												onLock={async (_thumb, signature, alreadySavedId) => {
													const targetId =
														alreadySavedId && isValidUuid(alreadySavedId)
															? alreadySavedId
															: resignDiaryMeta.id;
													await lockDiaryEntryApi(targetId, {
														pkcs7Signature: signature,
													});
													setDiaryRequiresResign(false);
													void denteQueryClient.invalidateQueries({ queryKey: ["diaries"] });
													void denteQueryClient.invalidateQueries({ queryKey: ["visit_diaries"] });
													void denteQueryClient.invalidateQueries({ queryKey: ["visits"] });
													if (typeof window !== "undefined") {
														emitClinicEvent("diary:saved", {
															visitId: visitId ?? "",
															patientId: effectivePatientId ?? "",
															requiresResign: false,
														});
													}
													showToast("Обновлённая запись подписана.", "success", 3500);
												}}
											/>
										) : undefined
									}
								/>
							)}
							{activeTab === "overview" && (
								<div className="emr-studio-preview-container flex flex-col items-center gap-2">
									<div
										className={`emr-studio-a4-sheet emr-studio-preview-inline print-paper-sheet pro-a4-physical-sheet${isPaperDimmedInDark ? " emr-a4-screen-soft-dark" : ""}`}
										data-paper-sheet="true"
										data-preserve-white="true"
										style={{ transform: `scale(${zoomScale})`, transformOrigin: "top center" }}
										dangerouslySetInnerHTML={{ __html: sanitizePrintHtml(medicalRecordPrintHtml) }}
									/>
									<div className={`emr-studio-preview-iframe-wrap${isPaperDimmedInDark ? " emr-a4-screen-soft-dark" : ""}`}>
										<iframe
											title="Предпросмотр медицинской карты приёма"
											data-preserve-white="true"
											srcDoc={sanitizePrintHtml(medicalRecordPrintHtml)}
											className="w-full h-[58dvh] border-0 bg-[var(--paper-strong)] block"
										/>
									</div>
								</div>
							)}
							{activeTab === "passport" && <RecordPassportTab formData={formData} ageText={ageText} onUpdatePassport={handleUpdatePassport} />}
							{activeTab === "anamnesis" && <RecordAnamnesisTab formData={formData} onApplyNorm={handleApplyNorm} onUpdateAnamnesis={handleUpdateAnamnesis} />}
							{activeTab === "odontogram" && <RecordOdontogramTab formData={formData} dmft={dmft} cpitn={cpitn} onApplyNorm={handleApplyNorm} />}
							{activeTab === "diaries" && (
								<RecordDiariesTab
									formData={formData}
									patientId={effectivePatientId}
									activeTooth={activeTooth}
									clinicTimezone={effectiveClinicTimezone}
									requiresResign={diaryRequiresResign}
									resignDiaryId={resignDiaryMeta?.id}
									resignDiaryHash={resignDiaryMeta?.hash}
									resignDiaryLockedAt={resignDiaryMeta?.lockedAt}
									onDiaryRequiresResign={(info) => {
										setDiaryRequiresResign(info.requiresResign);
										setResignDiaryMeta((prev) => ({
											id: info.id,
											hash: info.hash,
											lockedAt: prev?.lockedAt ?? null,
										}));
									}}
									onResignDiaryComplete={() => {
										setDiaryRequiresResign(false);
									}}
									onOpenProtocolGenerator={onOpenProtocolGenerator}
									onOpenInternalProtocolGenerator={handleOpenProtocolGenerator}
									onAddDiary={handleAddDiary}
									onUpdateDiary={handleUpdateDiary}
									onDeleteDiary={handleDeleteDiary}
								/>
							)}
							{activeTab === "epicrisis" && <RecordEpicrisisTab formData={formData} />}
						</main>

						{isProtocolGeneratorOpen && (
							<ClinicalProtocolsCatalogModal
								embedded={true} isOpen={true} onClose={() => setIsProtocolGeneratorOpen(false)} activeTooth={numTooth}
								onApplyPatch={(patch) => {
									handleAddDiary(
										buildProtocolDiaryEntry({
											patch,
											clinicTimezone: effectiveClinicTimezone,
											doctorFullName: formData.passport.attendingDoctorFullName.trim() || (useAppStore.getState().activeDoctorName ?? "").trim(),
											doctorSpecialty: formData.passport.attendingDoctorSpecialty,
											toothNumber: protocolGeneratorTooth,
										}),
									);
									setIsProtocolGeneratorOpen(false);
								}}
							/>
						)}
					</div>

					{/* Мобильная нижняя плашка в Natural Thumb Zone (Apple HIG) */}
					{!isProtocolGeneratorOpen && (
						<footer className="emr-studio-bottom-bar sm:hidden">
							<DenteButton type="button" variant="secondary" size="md" className="dente-btn dente-btn-secondary emr-studio-btn emr-studio-btn-secondary shrink-0 px-3 max-md:min-h-[44px] max-md:h-11" onClick={handleApplyNorm} title="Физиологическая норма" leftIcon={<Sparkles className="w-4 h-4 shrink-0" />}>
								<span>Норма</span>
							</DenteButton>
							<DenteButton type="button" variant="primary" size="md" clinicalAutonomy className="dente-btn dente-btn-primary emr-studio-btn emr-studio-btn-primary flex-1 min-w-0 max-md:min-h-[44px] max-md:h-11" onClick={handleSaveForm} title="Сохранить и подписать карту приёма" leftIcon={isSaving ? <Loader2 className="w-4 h-4 shrink-0 animate-spin" /> : <Check className="w-4 h-4 shrink-0" />}>
								<span>{isSaving ? "Сохраняем" : "Сохранить и подписать"}</span>
							</DenteButton>
						</footer>
					)}
				</div>
			</div>
		);

		return typeof document !== "undefined" ? createPortal(modalElement, document.body) : modalElement;
	},
);

export const DEFAULT_CLINICAL_RECORD_DATA = DEFAULT_MEDICAL_CARD_DATA;
export type ClinicalRecordPrintModalProps = MedicalRecordStudioModalProps;
export const ClinicalRecordPrintModal = MedicalRecordStudioModal;

export default MedicalRecordStudioModal;
