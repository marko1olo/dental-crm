/**
 * apps/web/src/components/emr/record/tabs/RecordDiariesTab.tsx
 *
 * Дневники клинических приёмов медицинской карты приёма DENTE CRM.
 * Автономия врача, Соло-врач, Чистый живой доменный язык.
 */

import React, { useState, useCallback, useEffect, useRef, useMemo } from "react";
import {
	Calendar,
	Sparkles,
	ShieldCheck,
	Plus,
	Copy,
	Check,
	Tag,
	Edit3,
} from "lucide-react";
import { DenteButton } from "../../../ui";
import { copyToClinicClipboard } from "../../../ui/CopyableValue";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import type { MedicalRecordData, ClinicalVisitDiaryEntry } from "../../types/recordDataTypes";
import { showToast } from "../../../GlobalToast";
import { isPlainRecord, unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { isValidUuid } from "@dental/shared";
import { denteQueryClient } from "../../../../lib/queryClient";
import { emitClinicEvent } from "../../../../lib/clinicEventBus";
import { useCatalogQuery } from "../../../../lib/query/index";
import { useAppStore } from "../../../../store/appStore";
import {
	lockDiaryEntryApi,
	parseDiarySaveOutcome,
	reviseDiaryEntryApi,
} from "../../../../services/emrApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { DiaryRevisionHistoryPanel } from "../../../../features/medlegal/chairside/DiaryRevisionHistoryPanel";
import { CryptoProSigner } from "../../../visit/CryptoProSigner";
import { DiaryRequiresResignBanner } from "../DiaryRequiresResignBanner";
import { EmrCatalogPickerPanel } from "./EmrCatalogPickerPanel";
import { RecordNewDiaryInlineForm } from "./RecordNewDiaryInlineForm";

export interface RecordDiariesTabProps {
	readonly formData: MedicalRecordData;
	readonly patientId?: string | null | undefined;
	readonly activeTooth?: number | string | null | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly requiresResign?: boolean | undefined;
	readonly resignDiaryId?: string | null | undefined;
	readonly resignDiaryHash?: string | null | undefined;
	readonly resignDiaryLockedAt?: string | null | undefined;
	readonly onDiaryRequiresResign?: ((info: { id: string; hash: string | null; requiresResign: boolean }) => void) | undefined;
	readonly onResignDiaryComplete?: ((diaryId: string) => void) | undefined;
	readonly onOpenProtocolGenerator?: (() => void) | undefined;
	readonly onOpenInternalProtocolGenerator: (tooth?: string | number) => void;
	readonly onAddDiary?: ((entry: ClinicalVisitDiaryEntry) => void) | undefined;
	readonly onUpdateDiary?: ((index: number, entry: ClinicalVisitDiaryEntry) => void) | undefined;
	readonly onDeleteDiary?: ((index: number) => void) | undefined;
}

export type MedicalRecordDiariesTabProps = RecordDiariesTabProps;

const COMMON_TEETH = [11, 21, 16, 26, 36, 46, 14, 24] as const;

export const RecordDiariesTab: React.FC<RecordDiariesTabProps> = React.memo(
	function RecordDiariesTab({
		formData,
		patientId,
		activeTooth,
		clinicTimezone,
		requiresResign = false,
		resignDiaryId,
		resignDiaryHash,
		resignDiaryLockedAt,
		onDiaryRequiresResign,
		onResignDiaryComplete,
		onOpenProtocolGenerator,
		onOpenInternalProtocolGenerator,
		onAddDiary,
		onUpdateDiary,
	}) {
		const storeTimezone = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone);
		const resolvedClinicTimezone = useMemo(() => {
			const candidate = clinicTimezone ?? storeTimezone;
			return typeof candidate === "string" && isValidIanaTimeZone(candidate)
				? candidate
				: DEFAULT_CLINIC_TIMEZONE;
		}, [clinicTimezone, storeTimezone]);
		const cardKey = patientId?.trim() || formData.passport.medicalCardNumber?.trim() || "common";
		const draftStorageKey = `dente:record_diary_draft:${cardKey}`;
		useCatalogQuery("anesthetics", {
			enabled: typeof window !== "undefined",
		});

		const defaultTooth = useMemo(() => {
			if (activeTooth) return String(activeTooth);
			if (formData.visitDiaries[0]?.toothNumber) return formData.visitDiaries[0].toothNumber;
			return "";
		}, [activeTooth, formData.visitDiaries]);

		const [selectedTooth, setSelectedTooth] = useState<string>(() => defaultTooth);

		useEffect(() => {
			if (activeTooth) {
				setSelectedTooth(String(activeTooth));
			}
		}, [activeTooth]);
		const [subjective, setSubjective] = useState<string>("");
		const [objective, setObjective] = useState<string>("");
		const [diagnosisText, setDiagnosisText] = useState<string>("");
		const [icd10Code, setIcd10Code] = useState<string>("");
		const [protocol, setProtocol] = useState<string>("");
		const [anesthesia, setAnesthesia] = useState<string>("");
		const [materials, setMaterials] = useState<string>("");
		const [isFormOpen, setIsFormOpen] = useState<boolean>(() => formData.visitDiaries.length === 0);
		const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
		const [editingDiaryIndex, setEditingDiaryIndex] = useState<number | null>(null);
		const [resignStateByDiaryId, setResignStateByDiaryId] = useState<
			Record<string, { readonly hash: string | null; readonly lockedAt: string | null }>
		>({});
		const [clearedResignDiaryIds, setClearedResignDiaryIds] = useState<Record<string, boolean>>({});

		const COPY_FEEDBACK_RESET_MS = 2000;
		const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
		const copiedTimerRef = useRef<number | null>(null);

		// Сброс и восстановление черновика при смене ключа пациента (Zero-Leak Draft, Мандаты 8zq/8bn)
		useEffect(() => {
			setSubjective("");
			setObjective("");
			setDiagnosisText("");
			setIcd10Code("");
			setProtocol("");
			setAnesthesia("");
			setMaterials("");
			setSelectedTooth(defaultTooth);
			setEditingDiaryIndex(null);
			try {
				if (typeof sessionStorage !== "undefined") {
					const saved = sessionStorage.getItem(draftStorageKey);
					if (saved) {
						const parsed: unknown = JSON.parse(saved);
						if (isPlainRecord(parsed)) {
							if (typeof parsed.subjective === "string" && parsed.subjective) setSubjective(parsed.subjective);
							if (typeof parsed.objective === "string" && parsed.objective) setObjective(parsed.objective);
							if (typeof parsed.diagnosisText === "string" && parsed.diagnosisText) setDiagnosisText(parsed.diagnosisText);
							if (typeof parsed.icd10Code === "string" && parsed.icd10Code) setIcd10Code(parsed.icd10Code);
							if (typeof parsed.protocol === "string" && parsed.protocol) setProtocol(parsed.protocol);
							if (typeof parsed.anesthesia === "string" && parsed.anesthesia) setAnesthesia(parsed.anesthesia);
							if (typeof parsed.materials === "string" && parsed.materials) setMaterials(parsed.materials);
							if (typeof parsed.selectedTooth === "string" && parsed.selectedTooth) setSelectedTooth(parsed.selectedTooth);
							setIsFormOpen(true);
							return;
						}
					}
				}
			} catch (error) {
				clientLogger.warn("Не удалось восстановить черновик из sessionStorage", error, { module: "RecordDiariesTab" });
			}
			setIsFormOpen(formData.visitDiaries.length === 0);
		}, [draftStorageKey]);

		// Debounced автосохранение черновика на лету
		const triggerAutosave = useCallback(
			(state: {
				subjective: string;
				objective: string;
				diagnosisText: string;
				icd10Code: string;
				protocol: string;
				anesthesia: string;
				materials: string;
				selectedTooth: string;
			}) => {
				if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
				autosaveTimerRef.current = setTimeout(() => {
					try {
						if (typeof sessionStorage !== "undefined") {
							sessionStorage.setItem(draftStorageKey, JSON.stringify(state));
						}
					} catch (error) {
						clientLogger.warn("Ошибка сохранения черновика в sessionStorage", error, { module: "RecordDiariesTab" });
					}
				}, 600);
			},
			[draftStorageKey],
		);

		useEffect(() => {
			return () => {
				if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
				if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
			};
		}, []);

		const handleApplyNorm = useCallback(() => {
			const normState = {
				subjective: "Жалоб на момент осмотра не предъявляет. Плановый профилактический осмотр.",
				objective: selectedTooth
					? `Зуб ${selectedTooth}: коронковая часть интактна, анатомическая форма сохранена, фиссуры пигментированы в пределах нормы. Слизистая бледно-розовая, перкуссия безболезненная.`
					: "Зубные ряды интактны, анатомическая форма сохранена, фиссуры пигментированы в пределах нормы. Слизистая бледно-розовая, перкуссия безболезненная.",
				diagnosisText: "Стоматологическое обследование и физиологическая норма",
				icd10Code: "Z01.2",
				protocol: "Проведен визуальный и инструментальный осмотр полости рта, зондирование и перкуссия. Патологических изменений твердых тканей зуба и пародонта не выявлено. Гигиена удовлетворительная.",
				anesthesia: "Не проводилась (не требуется)",
				materials: "Не применялись",
				selectedTooth,
			};
			setSubjective(normState.subjective);
			setObjective(normState.objective);
			setDiagnosisText(normState.diagnosisText);
			setIcd10Code(normState.icd10Code);
			setProtocol(normState.protocol);
			setAnesthesia(normState.anesthesia);
			setMaterials(normState.materials);
			setIsFormOpen(true);
			triggerAutosave(normState);
		}, [selectedTooth, triggerAutosave]);

		const handleClearDraft = useCallback(() => {
			setSubjective("");
			setObjective("");
			setDiagnosisText("");
			setIcd10Code("");
			setProtocol("");
			setAnesthesia("");
			setMaterials("");
			try {
				if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(draftStorageKey);
			} catch (error) {
				clientLogger.warn("Ошибка очистки черновика из sessionStorage", error, { module: "RecordDiariesTab" });
			}
		}, [draftStorageKey]);

		const handleSaveNewDiary = useCallback(() => {
			if (!protocol.trim() && !subjective.trim() && !objective.trim()) {
				showToast(
					"Заполните жалобы, статус осмотра или протокол лечения для сохранения дневника приёма",
					"warning",
					4000
				);
				return;
			}
			const now = new Date();
			const entryDate = formatDateIsoInTimeZone(now, resolvedClinicTimezone);
			const entryTime = formatInClinicTz(now, resolvedClinicTimezone, "HH:mm");

			if (editingDiaryIndex !== null) {
				const existing = formData.visitDiaries[editingDiaryIndex];
				if (!existing) return;
				const dateStamp = formatInClinicTz(now, resolvedClinicTimezone, "DD.MM.YYYY HH:mm");
				const updatedProtocol = protocol
					? `${protocol}\n\n[Исправленному верить: ${dateStamp}]`
					: existing?.procedureProtocol || "";
				const revisedEntry: ClinicalVisitDiaryEntry = {
					...existing,
					toothNumber: selectedTooth ? String(selectedTooth) : existing?.toothNumber || defaultTooth,
					subjectiveComplaints: subjective || existing?.subjectiveComplaints || "Жалоб нет",
					objectiveStatusLocalis: objective || existing?.objectiveStatusLocalis || "Статус без патологии",
					assessmentDiagnosisText: diagnosisText || existing?.assessmentDiagnosisText || "Клинический осмотр",
					assessmentIcd10Code: icd10Code.trim() || existing?.assessmentIcd10Code || "",
					procedureProtocol: updatedProtocol,
					anesthesiaDetails: anesthesia || existing?.anesthesiaDetails,
					appliedMaterials: materials || existing?.appliedMaterials,
				};

				// Если дневник имеет серверный ID (UUID), вызываем канонический роут ревизии POST /api/diaries/:id/revise
				const isServerUuid = Boolean(existing.id && !existing.id.startsWith("diary_") && existing.id.length >= 32);
				if (isServerUuid) {
					void (async () => {
						try {
							const rawRes = await reviseDiaryEntryApi(existing.id, {
								complaint: subjective || existing.subjectiveComplaints || "",
								anamnesis: existing.assessmentDiagnosisText || formData.anamnesis.historyOfPresentIllness || "",
								statusLocalis: objective || existing.objectiveStatusLocalis || "",
								diagnosisIcd10: icd10Code || existing.assessmentIcd10Code || undefined,
								diagnosisTooth: selectedTooth ? String(selectedTooth) : (existing.toothNumber ?? undefined),
								treatmentDescription: protocol || existing.procedureProtocol || "",
								revisionReason: "Исправленному верить",
							});
							const outcome = parseDiarySaveOutcome(rawRes);
							const unwrapped = unwrapApiEnvelope(rawRes);
							const payload = isPlainRecord(unwrapped)
								? unwrapped
								: isPlainRecord(rawRes)
									? rawRes
									: null;
							const sigHash =
								outcome.hash ??
								((payload && typeof payload.hash === "string" && payload.hash) ||
									(payload && typeof payload.digitalSignatureHash === "string" && payload.digitalSignatureHash) ||
									undefined);
							const needsResign =
								outcome.requiresResign === true || outcome.cryptoSignatureAttached === false;
							const updatedEntry: ClinicalVisitDiaryEntry = needsResign
								? (({ digitalSignatureHash: _dropped, ...rest }) => rest)(revisedEntry)
								: sigHash
									? { ...revisedEntry, digitalSignatureHash: sigHash }
									: revisedEntry;

							if (needsResign) {
								setClearedResignDiaryIds((prev) => ({ ...prev, [existing.id]: false }));
								setResignStateByDiaryId((prev) => ({
									...prev,
									[existing.id]: { hash: sigHash ?? null, lockedAt: null },
								}));
								onDiaryRequiresResign?.({
									id: existing.id,
									hash: sigHash ?? null,
									requiresResign: true,
								});
							}

							void denteQueryClient.invalidateQueries({ queryKey: ["diaries"] });
							void denteQueryClient.invalidateQueries({ queryKey: ["visit_diaries"] });
							void denteQueryClient.invalidateQueries({ queryKey: ["visits"] });

							onUpdateDiary?.(editingDiaryIndex, updatedEntry);
							setEditingDiaryIndex(null);
							handleClearDraft();
							setIsFormOpen(false);
							if (needsResign) {
								showToast(
									"Изменение сохранено — прежняя версия в архиве. Требуется повторная подпись.",
									"warning",
									6000,
								);
							} else {
								showToast("Исправление в дневнике приёма сохранено («Исправленному верить»)", "success", 3000);
							}
						} catch (reviseErr: unknown) {
							const errorMsg =
								reviseErr instanceof Error && reviseErr.message
									? reviseErr.message
									: "Ошибка сохранения ревизии дневника приёма («Исправленному верить»)";
							clientLogger.warn("Отказ ревизии дневника в /api/diaries/:id/revise", reviseErr, { module: "RecordDiariesTab" });
							showToast(errorMsg, "error", 5000);
						}
					})();
					return;
				}

				onUpdateDiary?.(editingDiaryIndex, revisedEntry);
				setEditingDiaryIndex(null);
			} else {
				const newEntry: ClinicalVisitDiaryEntry = {
					id: `diary_${Date.now()}`,
					entryDate,
					entryTime,
					toothNumber: selectedTooth ? String(selectedTooth) : defaultTooth,
					doctorFullName: formData.passport.attendingDoctorFullName.trim() || (useAppStore.getState().activeDoctorName ?? "").trim(),
					doctorSpecialty: formData.passport.attendingDoctorSpecialty || "",
					subjectiveComplaints: subjective || "",
					objectiveStatusLocalis: objective || "",
					assessmentDiagnosisText: diagnosisText || "",
					assessmentIcd10Code: icd10Code.trim(),
					procedureProtocol: protocol || "",
					anesthesiaDetails: anesthesia || undefined,
					appliedMaterials: materials || undefined,
				};

				onAddDiary?.(newEntry);
			}

			handleClearDraft();
			setIsFormOpen(false);
		}, [
			protocol,
			subjective,
			objective,
			selectedTooth,
			formData,
			diagnosisText,
			icd10Code,
			anesthesia,
			materials,
			editingDiaryIndex,
			onAddDiary,
			onUpdateDiary,
			onDiaryRequiresResign,
			handleClearDraft,
			defaultTooth,
			resolvedClinicTimezone,
		]);

		const handleCopyDiaryText = useCallback((diary: ClinicalVisitDiaryEntry, idx: number) => {
			const text = `Визит от ${diary.entryDate} ${diary.entryTime ? `в ${diary.entryTime}` : ""}, Зуб FDI: ${diary.toothNumber || "общий"}
Врач: ${diary.doctorFullName}
Жалобы: ${diary.subjectiveComplaints}
Объективно: ${diary.objectiveStatusLocalis}
Диагноз: ${diary.assessmentDiagnosisText}${diary.assessmentIcd10Code ? ` [${diary.assessmentIcd10Code}]` : ""}
Протокол лечения: ${diary.procedureProtocol}
${diary.anesthesiaDetails ? `Анестезия: ${diary.anesthesiaDetails}\n` : ""}${diary.appliedMaterials ? `Материалы: ${diary.appliedMaterials}\n` : ""}`;

			void copyToClinicClipboard(text).then((ok) => {
				if (!ok) {
					showToast("Не удалось скопировать текст дневника в буфер обмена", "error", 3500);
					return;
				}
				setCopiedIndex(idx);
				if (copiedTimerRef.current !== null) {
					window.clearTimeout(copiedTimerRef.current);
				}
				copiedTimerRef.current = window.setTimeout(() => {
					copiedTimerRef.current = null;
					setCopiedIndex(null);
				}, COPY_FEEDBACK_RESET_MS);
			});
		}, []);

		const handleStartEditDiary = useCallback((diary: ClinicalVisitDiaryEntry, idx: number) => {
			setSelectedTooth(diary.toothNumber || defaultTooth);
			setSubjective(diary.subjectiveComplaints || "");
			setObjective(diary.objectiveStatusLocalis || "");
			setDiagnosisText(diary.assessmentDiagnosisText || "");
			setIcd10Code(diary.assessmentIcd10Code || "");
			setProtocol(diary.procedureProtocol || "");
			setAnesthesia(diary.anesthesiaDetails || "");
			setMaterials(diary.appliedMaterials || "");
			setEditingDiaryIndex(idx);
			setIsFormOpen(true);
		}, [defaultTooth]);

		return (
			<div className="max-w-full overflow-x-clip">
				<div className="emr-studio-card emr-studio-section-card">
					{/* Header toolbar */}
					<div className="flex justify-between items-center mb-3.5 flex-wrap gap-2">
						<h3 className="emr-studio-card-title emr-studio-section-card-title m-0 flex items-center gap-2">
							<Calendar className="w-4 h-4 text-sky-600" />
							<span>4. Дневники визитов (Медицинская карта приёма)</span>
						</h3>
						<div className="flex items-center gap-2 flex-wrap">
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								className="dente-btn dente-btn-secondary text-xs"
								onClick={() => setIsFormOpen((prev) => !prev)}
								data-testid="btn-toggle-inline-diary-form"
								leftIcon={<Plus className="w-4 h-4 text-[var(--ink-muted)]" />}
							>
								<span>{isFormOpen ? "Свернуть форму" : "+ Быстрая запись"}</span>
							</DenteButton>

							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								className="dente-btn dente-btn-secondary text-xs"
								onClick={() => (onOpenProtocolGenerator ? onOpenProtocolGenerator() : onOpenInternalProtocolGenerator(selectedTooth))}
								data-testid="btn-emr-synthesize-diary"
								title="Сформировать дневник по МКБ-10 и шаблонам СтАР"
								leftIcon={<Sparkles className="w-4 h-4 text-[var(--ink-muted)]" />}
							>
								<span>Шаблоны протоколов СтАР</span>
							</DenteButton>
						</div>
					</div>

					{/* Быстрая форма добавления записи приёма */}
					{isFormOpen && (
						<div className="mb-4 space-y-2">
							<div className="flex items-center justify-between pb-1 border-b border-[var(--line,#e2e8f0)]">
								<span className="text-xs font-bold text-[var(--primary-text)] flex items-center gap-1.5">
									{editingDiaryIndex !== null ? (
										<>
											<Edit3 className="w-3.5 h-3.5 text-amber-600" />
											<span>Редактирование визита #{formData.visitDiaries.length - editingDiaryIndex} («Исправленному верить»)</span>
										</>
									) : (
										<>
											<Sparkles className="w-3.5 h-3.5" />
											<span>Клинический протокол приёма • шаблоны СтАР</span>
										</>
									)}
								</span>
							</div>

							<RecordNewDiaryInlineForm
								selectedTooth={selectedTooth}
								setSelectedTooth={(tooth) => {
									setSelectedTooth(tooth);
									triggerAutosave({ subjective, objective, diagnosisText, icd10Code, protocol, anesthesia, materials, selectedTooth: tooth });
								}}
								commonTeeth={COMMON_TEETH}
								subjective={subjective}
								setSubjective={(val) => {
									setSubjective(val);
									triggerAutosave({ subjective: val, objective, diagnosisText, icd10Code, protocol, anesthesia, materials, selectedTooth });
								}}
								objective={objective}
								setObjective={(val) => {
									setObjective(val);
									triggerAutosave({ subjective, objective: val, diagnosisText, icd10Code, protocol, anesthesia, materials, selectedTooth });
								}}
								diagnosisText={diagnosisText}
								setDiagnosisText={(val) => {
									setDiagnosisText(val);
									triggerAutosave({ subjective, objective, diagnosisText: val, icd10Code, protocol, anesthesia, materials, selectedTooth });
								}}
								icd10Code={icd10Code}
								setIcd10Code={(val) => {
									setIcd10Code(val);
									triggerAutosave({ subjective, objective, diagnosisText, icd10Code: val, protocol, anesthesia, materials, selectedTooth });
								}}
								protocol={protocol}
								setProtocol={(val) => {
									setProtocol(val);
									triggerAutosave({ subjective, objective, diagnosisText, icd10Code, protocol: val, anesthesia, materials, selectedTooth });
								}}
								onApplyNorm={handleApplyNorm}
								onClear={handleClearDraft}
								onSave={handleSaveNewDiary}
							/>

							<EmrCatalogPickerPanel
								onSelectMkb={(code, title) => {
									setIcd10Code(code);
									setDiagnosisText(title);
									triggerAutosave({
										subjective,
										objective,
										diagnosisText: title,
										icd10Code: code,
										protocol,
										anesthesia,
										materials,
										selectedTooth,
									});
								}}
								onSelectDefect={(defectTitle) => {
									const nextObj = objective.trim()
										? `${objective.trim()}; ${defectTitle}`
										: defectTitle;
									setObjective(nextObj);
									triggerAutosave({
										subjective,
										objective: nextObj,
										diagnosisText,
										icd10Code,
										protocol,
										anesthesia,
										materials,
										selectedTooth,
									});
								}}
							/>
						</div>
					)}

					{/* Список уже существующих записей визитов */}
					{(() => {
						const hasMatchingResignId = Boolean(
							resignDiaryId && formData.visitDiaries.some((item) => item.id === resignDiaryId),
						);
						return formData.visitDiaries.map((diary, index) => {
							const localResign = diary.id ? resignStateByDiaryId[diary.id] : undefined;
							const wasCleared = diary.id ? Boolean(clearedResignDiaryIds[diary.id]) : false;
							const matchesExternalResign =
								requiresResign &&
								!wasCleared &&
								hasMatchingResignId &&
								diary.id === resignDiaryId;
						const isCardAwaitingResign = Boolean(localResign || matchesExternalResign);
						const targetResignId =
							diary.id && isValidUuid(diary.id)
								? diary.id
								: resignDiaryId && isValidUuid(resignDiaryId)
									? resignDiaryId
									: null;
						const targetResignHash =
							localResign?.hash ??
							resignDiaryHash ??
							diary.digitalSignatureHash ??
							null;
						const targetResignLockedAt =
							localResign?.lockedAt ?? resignDiaryLockedAt ?? null;

						return (
							<div key={diary.id || index} className="emr-studio-diary-card">
								<div className="flex justify-between items-center mb-2.5 pb-1.5 border-b border-[var(--glass-border,#e2e8f0)] flex-wrap gap-2">
									<div className="flex items-center gap-2 flex-wrap">
										<span className="emr-studio-diary-badge">Визит #{formData.visitDiaries.length - index}</span>
										<strong>{diary.entryDate}</strong> {diary.entryTime ? `в ${diary.entryTime}` : ""}
										{diary.toothNumber && (
											<span className="inline-flex items-center gap-1 font-semibold text-[var(--primary-text)] text-xs ml-1">
												<Tag className="w-3 h-3" />
												Зуб FDI № {diary.toothNumber}
											</span>
										)}
									</div>
									<div className="flex items-center gap-2 text-xs text-[var(--muted,#64748b)]">
										<span>Врач: <strong>{diary.doctorFullName}</strong></span>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => handleStartEditDiary(diary, index)}
											className="dente-btn dente-btn-secondary text-xs"
											title="Внести исправление в протокол («Исправленному верить»)"
											data-testid={`btn-revise-diary-${index}`}
											leftIcon={<Edit3 className="w-3.5 h-3.5" />}
										>
											<span>Исправить</span>
										</DenteButton>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => handleCopyDiaryText(diary, index)}
											className="text-[var(--ink-muted)] hover:text-[var(--ink)]"
											title="Скопировать текст дневника"
											data-testid={`btn-copy-diary-${index}`}
										>
											{copiedIndex === index ? <Check className="w-3.5 h-3.5 text-[var(--ok-fg)]" /> : <Copy className="w-3.5 h-3.5" />}
										</DenteButton>
									</div>
								</div>
								<div className="mb-1.5 text-xs">
									<span className="font-bold text-[var(--primary-text)]">Жалобы:</span> {diary.subjectiveComplaints}
								</div>
								<div className="mb-1.5 text-xs">
									<span className="font-bold text-[var(--primary-text)]">Осмотр:</span> {diary.objectiveStatusLocalis}
									{diary.eodMicroamperes ? ` [ЭОД: ${diary.eodMicroamperes} мкА]` : ""}
								</div>
								<div className="mb-1.5 text-xs">
									<span className="font-bold text-[var(--primary-text)]">Диагноз:</span> <strong>{diary.assessmentDiagnosisText}</strong>{diary.assessmentIcd10Code ? ` [${diary.assessmentIcd10Code}]` : ""}
								</div>
								<div className="mb-1.5 text-xs">
									<span className="font-bold text-[var(--primary-text)]">Протокол лечения:</span> {diary.procedureProtocol}
								</div>
								{diary.anesthesiaDetails && (
									<div className="text-[11px] text-[var(--muted,#64748b)] mb-1">• Анестезия: {diary.anesthesiaDetails}</div>
								)}
								{diary.appliedMaterials && (
									<div className="text-[11px] text-[var(--muted,#64748b)] mb-1">• Материалы: {diary.appliedMaterials}</div>
								)}
								{diary.digitalSignatureHash && !isCardAwaitingResign && (
									<div className="mt-2 text-[11px] text-[var(--ok-fg)] flex items-center gap-1 min-w-0">
										<ShieldCheck className="w-3.5 h-3.5 shrink-0" />
										<span className="truncate font-mono select-all" title={diary.digitalSignatureHash}>
											Заверено УКЭП: {diary.digitalSignatureHash}
										</span>
									</div>
								)}
								{isCardAwaitingResign && (
									<DiaryRequiresResignBanner
										compact
										testId={`diary-requires-resign-banner-${index}`}
										className="mt-2"
										actionNode={
											targetResignId ? (
												<CryptoProSigner
													diaryHash={targetResignHash}
													isLocked={false}
													lockedAt={targetResignLockedAt}
													buttonLabel="Подписать заново"
													buttonTestId={`btn-resign-diary-${index}`}
													ensureDraftSaved={async () => ({
														id: targetResignId,
														hash: targetResignHash,
													})}
													onLock={async (_thumb, signature, alreadySavedId) => {
														const effectiveId =
															alreadySavedId && isValidUuid(alreadySavedId)
																? alreadySavedId
																: targetResignId;
														await lockDiaryEntryApi(effectiveId, {
															pkcs7Signature: signature,
														});
														setClearedResignDiaryIds((prev) => ({
															...prev,
															...(diary.id ? { [diary.id]: true } : {}),
															[effectiveId]: true,
														}));
														setResignStateByDiaryId((prev) => {
															const next = { ...prev };
															if (diary.id) delete next[diary.id];
															delete next[effectiveId];
															return next;
														});
														void denteQueryClient.invalidateQueries({ queryKey: ["diaries"] });
														void denteQueryClient.invalidateQueries({ queryKey: ["visit_diaries"] });
														void denteQueryClient.invalidateQueries({ queryKey: ["visits"] });
														if (typeof window !== "undefined") {
															emitClinicEvent("diary:saved", {
																patientId: patientId ?? "",
																requiresResign: false,
															});
														}
														onResignDiaryComplete?.(effectiveId);
														showToast("Обновлённая запись подписана.", "success", 3500);
													}}
												/>
											) : undefined
										}
									/>
								)}
								{diary.id ? <DiaryRevisionHistoryPanel diaryId={diary.id} /> : null}
							</div>
						);
						});
					})()}

					{formData.visitDiaries.length === 0 && !isFormOpen && (
						<div className="p-8 text-center text-xs text-[var(--muted)] rounded-xl border border-dashed border-[var(--line)]">
							<Calendar className="w-8 h-8 mx-auto mb-2 opacity-40 text-[var(--primary-text)]" />
							<p className="font-semibold text-sm text-[var(--ink)] m-0">Дневники приёма пока не добавлены</p>
							<p className="mt-1 text-[var(--ink-muted)]">Добавьте запись через быструю форму выше или сформируйте по клиническим протоколам СтАР.</p>
						</div>
					)}
				</div>
			</div>
		);
	},
);

export const MedicalRecordDiariesTab = RecordDiariesTab;
