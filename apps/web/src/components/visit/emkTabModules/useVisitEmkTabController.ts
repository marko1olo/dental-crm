/**
 * apps/web/src/components/visit/emkTabModules/useVisitEmkTabController.ts
 *
 * Контроллер управления состоянием, автосохранением, пресетами нормы и завершением приёма
 * для компонента VisitEmkTab.
 */

import React from "react";
import { generateUuidV7, isValidUuid } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { denteQueryClient } from "../../../lib/queryClient";
import {
	fetchVisitDiaryByVisitIdApi,
	lockDiaryEntryApi,
	type DiarySaveOutcome,
} from "../../../services/emrApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { executeSaveOrReviseDiary } from "./saveOrReviseDiaryAction";
import { useVisitChairsideHabits } from "./visitChairsideHabitsApi";
import {
	inferProcedureServiceFromStamp, inferCatalogServiceFromStamp, infer804nServiceFromStamp,
} from "../clinicalProcedureCatalogService";
import { useVisitEmkToothSync } from "../useVisitEmkToothSync";
import { useVisitSave } from "../useVisitSave";
import { appendClinicalText } from "../emk";
import { CLINICAL_SOAP_PRESETS } from "../clinicalSoapPresets";
import type { VisitNoteFieldsPatch as VisitNoteFieldPatch } from "../clinicalCatalog/clinicalProtocolsCatalog";
import { useVisitEmkAutosave } from "../emkTab/useVisitEmkAutosave";
import { useVisitCompletionWorkflow } from "../emkTab/useVisitCompletionWorkflow";
import type { VisitNoteForm } from "../../../AppHelpers";
import type { VisitEmkTabProps } from "./emkTabTypes";
import { buildAllergyAwareAnamnesisNorm } from "../anamnesisTab/useAnamnesisAutosave";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

export function resolvePersistableAutosaveVisitId(params: {
	readonly activeVisit?: {
		readonly id?: string | null | undefined;
		readonly patientId?: string | null | undefined;
		readonly status?: string | null | undefined;
	} | null | undefined;
	readonly appointments?: readonly { readonly id?: string | null | undefined }[] | null | undefined;
	readonly activePatientId?: string | null | undefined;
	readonly openVisitId?: string | null | undefined;
}): string | null {
	const { activeVisit, appointments, activePatientId, openVisitId } = params;
	const activeStatus = activeVisit?.status;
	const activeVisitIsEditableDraft =
		activeStatus !== "signed" && activeStatus !== "voided";
	if (
		activeVisit?.id &&
		activeVisitIsEditableDraft &&
		(!activePatientId || activeVisit.patientId === activePatientId)
	) {
		return activeVisit.id;
	}
	const trimmedOpen = openVisitId?.trim();
	if (!trimmedOpen) {
		return null;
	}
	// Если openVisitId — это ID записи расписания (appointments.id), а не созданного визита (visits.id),
	// серверный PUT /api/visits/:id/draft/autosave вернёт 404. Храним такой черновик локально до открытия визита.
	const matchesAppointmentOnly = Boolean(
		appointments?.some(
			(appt) => appt?.id === trimmedOpen && appt.id !== activeVisit?.id,
		),
	);
	if (matchesAppointmentOnly) {
		return null;
	}
	// Если openVisitId указывает на уже подписанный/аннулированный activeVisit, автосейв в draft не шлём.
	if (activeVisit?.id === trimmedOpen && !activeVisitIsEditableDraft) {
		return null;
	}
	return trimmedOpen;
}

const EMPTY_VISIT_NOTE_FORM: Record<string, unknown> = Object.freeze({});
const NOOP_UPDATE_VISIT_NOTE_FIELD = (_field: string, _value: unknown): void => {};

export function useVisitEmkTabController(props: VisitEmkTabProps) {
	const {
		dashboard, activePatient, noteTextOfAnotherVisit, openVisitId, isDraftAccepting, onSaveVisitNote,
	} = props;
	const visitNoteForm: Record<string, unknown> = props.visitNoteForm ?? EMPTY_VISIT_NOTE_FORM;
	const updateVisitNoteField: (field: string, value: unknown) => void =
		props.updateVisitNoteField ?? NOOP_UPDATE_VISIT_NOTE_FIELD;
	const [activeEmkTab, setActiveEmkTab] = React.useState<string>("all");
	const [isPrintModalOpen, setIsPrintModalOpen] = React.useState(false);
	const [isStarProtocolsOpen, setIsStarProtocolsOpen] = React.useState(false);
	const [isConsentModalOpen, setIsConsentModalOpen] = React.useState(false);
	const [isSoapTemplatesModalOpen, setIsSoapTemplatesModalOpen] = React.useState(false);
	const [isRevisingVisitNote, setIsRevisingVisitNote] = React.useState(false);
	const [diaryRequiresResign, setDiaryRequiresResign] = React.useState<boolean>(
		() => visitNoteForm?.requiresResign === true,
	);
	const [resignDiaryMeta, setResignDiaryMeta] = React.useState<{
		readonly id: string;
		readonly hash: string | null;
		readonly lockedAt: string | null;
	} | null>(() => {
		const id = typeof visitNoteForm?.diaryId === "string" && isValidUuid(visitNoteForm.diaryId)
			? visitNoteForm.diaryId
			: null;
		if (!id) return null;
		return {
			id,
			hash: typeof visitNoteForm?.diaryHash === "string" ? visitNoteForm.diaryHash : null,
			lockedAt: typeof visitNoteForm?.lockedAt === "string" ? visitNoteForm.lockedAt : null,
		};
	});
	const [isOdontogramCollapsed, setIsOdontogramCollapsed] = React.useState<boolean>(true);
	const [isSpecialtyCollapsed, setIsSpecialtyCollapsed] = React.useState<boolean>(true);

	const effectiveHabitPatientId = activePatient?.id ?? dashboard?.activeVisit?.patientId ?? null;
	const effectiveHabitDoctorId = props.activeDoctor?.id ?? dashboard?.activeDoctor?.id ?? null;

	const isSignedVisit =
		visitNoteForm?.status === "completed" ||
		visitNoteForm?.status === "signed" ||
		visitNoteForm?.status === "closed";

	const isLocked = false;

	const [selectedInlineTooth, setSelectedInlineTooth] =
		React.useState<number | null>(null);
	const [appliedTeethStamps, setAppliedTeethStamps] = React.useState<
		Record<string, string>
	>({});
	const [formulaSummary, setFormulaSummary] = React.useState<string>("");

	useVisitEmkToothSync({
		patientId: activePatient?.id ?? dashboard?.activeVisit?.patientId ?? null,
		visitNoteForm,
		updateVisitNoteField: (field: string, value: string) =>
			updateVisitNoteField(field, value),
	});

	const handleApplyInlineToothStamp = React.useCallback(
		(toothNum: number, stamp: string) => {
			setSelectedInlineTooth(toothNum);
			setAppliedTeethStamps((prev) => ({
				...prev,
				[String(toothNum)]: stamp,
			}));
			const liveCatalog = Array.isArray(dashboard?.serviceCatalog)
				? dashboard.serviceCatalog
				: undefined;
			const serviceFromCatalog = inferProcedureServiceFromStamp(
				stamp,
				toothNum,
				liveCatalog,
			);
			if (serviceFromCatalog && typeof window !== "undefined") {
				const isUnpriced =
					serviceFromCatalog.requiresManualPricing === true ||
					serviceFromCatalog.priceRub === null;
				emitClinicEvent("billing:add-services-to-invoice", {
					service: isUnpriced
						? {
								id: serviceFromCatalog.id,
								title: serviceFromCatalog.title,
								code: serviceFromCatalog.code,
								code804n: serviceFromCatalog.code804n,
								requiresManualPricing: true,
							}
						: serviceFromCatalog,
					toothNumber: toothNum,
				});
			}
		},
		[dashboard?.serviceCatalog],
	);

	const matchedActiveVisitId =
		dashboard?.activeVisit?.id &&
		(!activePatient?.id || dashboard.activeVisit.patientId === activePatient.id)
			? dashboard.activeVisit.id
			: undefined;
	const resolvedRealVisitId = matchedActiveVisitId ?? openVisitId;

	React.useEffect(() => {
		if (typeof visitNoteForm?.requiresResign === "boolean") {
			setDiaryRequiresResign(visitNoteForm.requiresResign);
		}
	}, [visitNoteForm?.requiresResign]);

	React.useEffect(() => {
		if (!resolvedRealVisitId || !isValidUuid(resolvedRealVisitId)) {
			setDiaryRequiresResign(false);
			setResignDiaryMeta(null);
			return;
		}
		const controller = new AbortController();
		void fetchVisitDiaryByVisitIdApi(resolvedRealVisitId, { signal: controller.signal })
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
					"[useVisitEmkTabController] Не удалось проверить статус повторной подписи дневника",
					err,
					{ module: "useVisitEmkTabController", visitId: resolvedRealVisitId },
				);
			});
		return () => controller.abort();
	}, [resolvedRealVisitId]);

	const ensureDiaryForResign = React.useCallback(async (): Promise<{
		id: string;
		hash: string | null;
	} | null> => {
		if (resignDiaryMeta?.id && isValidUuid(resignDiaryMeta.id)) {
			return { id: resignDiaryMeta.id, hash: resignDiaryMeta.hash };
		}
		if (!resolvedRealVisitId || !isValidUuid(resolvedRealVisitId)) {
			return null;
		}
		const found = await fetchVisitDiaryByVisitIdApi(resolvedRealVisitId);
		if (!found || !isValidUuid(found.id)) return null;
		setResignDiaryMeta({
			id: found.id,
			hash: found.diaryHash ?? null,
			lockedAt: found.lockedAt ?? null,
		});
		return { id: found.id, hash: found.diaryHash ?? null };
	}, [resignDiaryMeta, resolvedRealVisitId]);

	const handleResignDiary = React.useCallback(
		async (_certThumbprint: string, signature: string, alreadySavedId?: string | null) => {
			let targetDiaryId =
				alreadySavedId && isValidUuid(alreadySavedId)
					? alreadySavedId
					: resignDiaryMeta?.id && isValidUuid(resignDiaryMeta.id)
						? resignDiaryMeta.id
						: null;
			if (!targetDiaryId && resolvedRealVisitId && isValidUuid(resolvedRealVisitId)) {
				const found = await fetchVisitDiaryByVisitIdApi(resolvedRealVisitId);
				if (found && isValidUuid(found.id)) {
					targetDiaryId = found.id;
				}
			}
			if (!targetDiaryId) {
				throw new Error("Не найден сохранённый дневник для повторного подписания.");
			}
			await lockDiaryEntryApi(targetDiaryId, { pkcs7Signature: signature });
			setDiaryRequiresResign(false);
			updateVisitNoteField("requiresResign", false);
			void denteQueryClient.invalidateQueries({ queryKey: ["diaries"] });
			void denteQueryClient.invalidateQueries({ queryKey: ["visit_diaries"] });
			void denteQueryClient.invalidateQueries({ queryKey: ["visits"] });
			if (typeof window !== "undefined") {
				emitClinicEvent("diary:saved", {
					visitId: resolvedRealVisitId ?? "",
					patientId: activePatient?.id ?? dashboard?.activeVisit?.patientId ?? "",
					requiresResign: false,
				});
			}
			showToast("Обновлённый дневник подписан.", "success", 3500);
		},
		[
			activePatient?.id,
			dashboard?.activeVisit?.patientId,
			resignDiaryMeta?.id,
			resolvedRealVisitId,
			updateVisitNoteField,
		],
	);

	const autosaveVisitId = resolvePersistableAutosaveVisitId({
		activeVisit: dashboard?.activeVisit,
		appointments: dashboard?.appointments,
		activePatientId: activePatient?.id,
		openVisitId,
	});
	const hasActivePatient = Boolean(activePatient?.id ?? dashboard?.activeVisit?.patientId);
	const activeVisitWithTooth = dashboard?.activeVisit as
		| { diagnosisTooth?: string | number | null }
		| null
		| undefined;
	const parsedDiagnosisTooth = activeVisitWithTooth?.diagnosisTooth
		? parseInt(String(activeVisitWithTooth.diagnosisTooth), 10) || null
		: null;
	const effectiveActiveTooth =
		hasActivePatient ? (selectedInlineTooth ?? parsedDiagnosisTooth ?? null) : null;

	const {
		saveState: soloAutosaveState,
		lastSavedAt: soloLastSavedAt,
		flushPendingSave: flushSoloPendingSave,
	} = useVisitSave({
		visitId: autosaveVisitId,
		patientId: activePatient?.id ?? dashboard?.activeVisit?.patientId ?? null,
		visitNoteForm: visitNoteForm as VisitNoteForm,
		onSaveSuccess: () => {
			if (typeof onSaveVisitNote === "function") {
				void (onSaveVisitNote as () => Promise<void> | void)();
			}
		},
		debounceMs: 600,
	});

	const { triggerDebouncedAutosave } = useVisitEmkAutosave({
		flushSoloPendingSave,
	});

	const handleApplyPhysiologicalNorm = React.useCallback(() => {
		if (isSignedVisit && !isRevisingVisitNote) {
			setIsRevisingVisitNote(true);
		}
		const normComplaint =
			"Жалоб на момент осмотра активно не предъявляет (профилактический осмотр).";
		const normAnamnesis = buildAllergyAwareAnamnesisNorm(activePatient);
		const normObjective =
			"Конфигурация лица не изменена. Регионарные лимфоузлы не пальпируются. Открывание рта свободное, в полном объеме, ВНЧС без патологии. Слизистая оболочка полости рта физиологической окраски (бледно-розовая), умеренно влажная, без патологических элементов. Прикус ортогнатический. Зубные ряды санированы / интактны.";
		const normDiagnosis =
			"Z01.2 Стоматологическое обследование и гигиена полости рта (Норма)";
		const normPlan =
			"Проведена профессиональная гигиена и профилактика. Обучение гигиене. Контрольный осмотр через 6 месяцев.";
		const normRecs =
			"Чистка зубов 2 раза в день щёткой средней жесткости, использование зубной нити и ирригатора. Плановый профосмотр через 6 месяцев.";

		updateVisitNoteField("complaint", normComplaint);
		updateVisitNoteField("complaints", normComplaint);
		updateVisitNoteField("anamnesis", normAnamnesis);
		updateVisitNoteField("objectiveStatus", normObjective);
		updateVisitNoteField("objectiveInspection", normObjective);
		updateVisitNoteField("objective", normObjective);
		updateVisitNoteField("diagnosis", normDiagnosis);
		updateVisitNoteField("diagnosisIcd10", "Z01.2");
		updateVisitNoteField("diagnosisCode", "Z01.2");
		updateVisitNoteField("diagnosisIcd", "Z01.2");
		updateVisitNoteField("treatmentPlan", normPlan);
		updateVisitNoteField("treatment", normPlan);
		updateVisitNoteField("recommendations", normRecs);

		if (typeof window !== "undefined") {
			emitClinicEvent("soap:apply-protocol", {
						complaint: normComplaint,
						complaints: normComplaint,
						anamnesis: normAnamnesis,
						objective: normObjective,
						objectiveStatus: normObjective,
						objectiveInspection: normObjective,
						diagnosis: normDiagnosis,
						diagnosisIcd10: "Z01.2",
						diagnosisCode: "Z01.2",
						treatmentPlan: normPlan,
						treatment: normPlan,
						treatmentDone: normPlan,
						recommendations: normRecs,
					});
		}

		triggerDebouncedAutosave();
		showToast(
			"Дневник и зубная формула заполнены физиологической нормой. Зафиксируйте только зубы с патологией.",
			"success",
			3000,
		);
	}, [isRevisingVisitNote, isSignedVisit, triggerDebouncedAutosave, updateVisitNoteField]);

	const handleApplySoapPreset = React.useCallback(
		(preset: (typeof CLINICAL_SOAP_PRESETS)[number], targetTooth?: number | string | null) => {
			if (isSignedVisit && !isRevisingVisitNote) {
				setIsRevisingVisitNote(true);
			}
			const toothPrefix = targetTooth ? `Зуб ${targetTooth}: ` : "";
			const p = preset as {
				statusLocalis?: string | undefined;
				objectiveStatus?: string | undefined;
				icd10Label?: string | undefined;
				diagnosis?: string | undefined;
				treatmentDescription?: string | undefined;
				treatmentPlan?: string | undefined;
				shortBadge?: string | undefined;
				shortLabel?: string | undefined;
				title?: string | undefined;
			};
			const statusLocalis = p.statusLocalis || p.objectiveStatus || "";
			const diagnosisText = p.icd10Label || p.diagnosis || "";
			const treatmentText = p.treatmentDescription || p.treatmentPlan || "";
			const recommendationsText = preset.recommendations || "";
			const shortTitle = p.shortBadge || p.shortLabel || p.title || "";

			updateVisitNoteField(
				"complaint",
				appendClinicalText(String(visitNoteForm?.complaint || ""), `${toothPrefix}${preset.complaint || ""}`, "\n"),
			);
			updateVisitNoteField(
				"anamnesis",
				appendClinicalText(String(visitNoteForm?.anamnesis || ""), preset.anamnesis || "", "\n"),
			);
			updateVisitNoteField(
				"objectiveStatus",
				appendClinicalText(String(visitNoteForm?.objectiveStatus || ""), `${toothPrefix}${statusLocalis}`, "\n"),
			);
			updateVisitNoteField(
				"diagnosis",
				targetTooth ? `Зуб ${targetTooth}: ${diagnosisText}` : diagnosisText,
			);
			updateVisitNoteField(
				"treatmentPlan",
				appendClinicalText(String(visitNoteForm?.treatmentPlan || ""), `${toothPrefix}${treatmentText}`, "\n"),
			);
			updateVisitNoteField(
				"recommendations",
				appendClinicalText(String(visitNoteForm?.recommendations || ""), recommendationsText, "\n"),
			);

			if (typeof window !== "undefined") {
				emitClinicEvent("soap:apply-protocol", {
							complaints: `${toothPrefix}${preset.complaint || ""}`,
							anamnesis: preset.anamnesis || "",
							objective: `${toothPrefix}${statusLocalis}`,
							diagnosis: targetTooth ? `Зуб ${targetTooth}: ${diagnosisText}` : diagnosisText,
							treatmentDone: `${toothPrefix}${treatmentText}`,
							recommendations: recommendationsText,
						});
			}

			triggerDebouncedAutosave();
			showToast(
				`Протокол «${shortTitle}»${targetTooth ? ` (зуб ${targetTooth})` : ""} внесён в дневник`,
				"success",
				2500,
			);
		},
		[isRevisingVisitNote, isSignedVisit, triggerDebouncedAutosave, updateVisitNoteField, visitNoteForm],
	);

	const handleSaveVisitNote = React.useCallback(async () => {
		if (noteTextOfAnotherVisit) {
			showToast(
				"В полях остался текст предыдущего приёма. Скопируйте нужные данные в текущий визит перед сохранением.",
				"info",
				4000,
			);
		}
		if (!String(visitNoteForm?.complaint || "").trim()) {
			updateVisitNoteField("complaint", "Жалоб на момент осмотра не предъявляет.");
		}
		if (!String(visitNoteForm?.anamnesis || "").trim()) {
			updateVisitNoteField("anamnesis", buildAllergyAwareAnamnesisNorm(activePatient));
		}
		if (!String(visitNoteForm?.objectiveStatus || "").trim()) {
			updateVisitNoteField(
				"objectiveStatus",
				"Слизистая оболочка полости рта бледно-розовая, влажная. Патологических изменений не выявлено.",
			);
		}
		if (!String(visitNoteForm?.diagnosis || "").trim()) {
			updateVisitNoteField(
				"diagnosis",
				"Z01.2 Осмотр полости рта, патологий не выявлено (Норма)",
			);
		}
		await flushSoloPendingSave();

		// DEF-EMR-01 / SEV-1: Мгновенная синхронизация дневника с PostgreSQL 18 через POST /api/diaries (draft)
		// Устраняет Hydration Gap (амнезию) между экраном кресла и ЭМК (MedicalRecordStudioModal)
		const effectiveVisitId = resolvedRealVisitId ?? "";
		const effectivePatientId = activePatient?.id ?? dashboard?.activeVisit?.patientId ?? "";

		if (!effectiveVisitId || !effectivePatientId) {
			showToast(
				"Не выбран активный приём или пациент для сохранения дневника в ЭМК",
				"error",
				4000,
			);
			return;
		}

		let lastSaveOutcome: DiarySaveOutcome = {};
		const saveOk = await executeSaveOrReviseDiary({
			effectiveVisitId,
			effectivePatientId,
			visitNoteForm,
			effectiveActiveTooth,
			isSignedVisit,
			isRevisingVisitNote,
			onOutcome: (outcome) => {
				lastSaveOutcome = outcome;
			},
		});

		if (!saveOk) return;

		if (lastSaveOutcome.requiresResign === true) {
			setDiaryRequiresResign(true);
			updateVisitNoteField("requiresResign", true);
			if (lastSaveOutcome.id && isValidUuid(lastSaveOutcome.id)) {
				setResignDiaryMeta((prev) => ({
					id: lastSaveOutcome.id ?? prev?.id ?? "",
					hash: lastSaveOutcome.hash ?? prev?.hash ?? null,
					lockedAt: prev?.lockedAt ?? null,
				}));
			}
		} else if (lastSaveOutcome.requiresResign === false) {
			setDiaryRequiresResign(false);
			updateVisitNoteField("requiresResign", false);
		}

		if (typeof onSaveVisitNote === "function") {
			await (onSaveVisitNote as () => Promise<void> | void)();
		}
		const wasRevising = isRevisingVisitNote;
		if (isRevisingVisitNote) {
			setIsRevisingVisitNote(false);
		}
		if (lastSaveOutcome.requiresResign === true) {
			showToast(
				"Запись сохранена, но прежняя подпись сброшена — подпишите обновлённую редакцию.",
				"warning",
				6000,
			);
		} else {
			showToast(
				wasRevising
					? "Исправление в дневнике приёма сохранено («Исправленному верить»)"
					: "Запись приёма сохранена в ЭМК",
				"success",
				3000,
			);
		}
	}, [
		activePatient?.id,
		dashboard?.activeVisit?.id,
		dashboard?.activeVisit?.patientId,
		effectiveActiveTooth,
		flushSoloPendingSave,
		isRevisingVisitNote,
		isSignedVisit,
		noteTextOfAnotherVisit,
		onSaveVisitNote,
		openVisitId,
		updateVisitNoteField,
		visitNoteForm,
	]);

	const {
		isCompletingVisit,
		completionResult,
		completionError,
		isSbpQrModalOpen,
		setIsSbpQrModalOpen,
		handleCompleteVisitAndGenerateReceipt,
	} = useVisitCompletionWorkflow({
		openVisitId: resolvedRealVisitId ?? "",
		dashboard,
		activePatient,
		visitNoteForm,
		flushSoloPendingSave,
		diagnosisTooth: effectiveActiveTooth
			? String(effectiveActiveTooth)
			: visitNoteForm?.diagnosisTooth
				? String(visitNoteForm.diagnosisTooth)
				: "",
	});

	const handleApplyCatalogPatch = React.useCallback(
		(patch: VisitNoteFieldPatch) => {
			if (isSignedVisit && !isRevisingVisitNote) {
				setIsRevisingVisitNote(true);
			}
			if (patch.complaint !== undefined) updateVisitNoteField("complaint", patch.complaint);
			if (patch.anamnesis !== undefined) updateVisitNoteField("anamnesis", patch.anamnesis);
			if (patch.objectiveStatus !== undefined) updateVisitNoteField("objectiveStatus", patch.objectiveStatus);
			if (patch.diagnosis !== undefined) updateVisitNoteField("diagnosis", patch.diagnosis);
			if (patch.treatmentPlan !== undefined) updateVisitNoteField("treatmentPlan", patch.treatmentPlan);
			if (patch.recommendations !== undefined) updateVisitNoteField("recommendations", patch.recommendations);
			triggerDebouncedAutosave();
		},
		[isRevisingVisitNote, isSignedVisit, triggerDebouncedAutosave, updateVisitNoteField],
	);

	const {
		nextFreeSlots,
		isLoadingSlots,
		bookingSlotKey,
		loadNextFreeSlots,
		handleBookFollowupSlot,
		recentVisits,
		handleCopyRecentVisit,
	} = useVisitChairsideHabits({
		patientId: effectiveHabitPatientId,
		doctorId: effectiveHabitDoctorId,
		visitId: resolvedRealVisitId ?? null,
		isSignedVisit,
		isRevisingVisitNote,
		setIsRevisingVisitNote,
		recommendationsValue: String(visitNoteForm?.recommendations || ""),
		updateVisitNoteField,
		triggerDebouncedAutosave,
		hasCompletionResult: Boolean(completionResult),
	});

	return {
		activeEmkTab,
		setActiveEmkTab,
		isPrintModalOpen,
		setIsPrintModalOpen,
		isStarProtocolsOpen,
		setIsStarProtocolsOpen,
		isConsentModalOpen,
		setIsConsentModalOpen,
		isSoapTemplatesModalOpen,
		setIsSoapTemplatesModalOpen,
		isRevisingVisitNote,
		setIsRevisingVisitNote,
		isOdontogramCollapsed,
		setIsOdontogramCollapsed,
		isSpecialtyCollapsed,
		setIsSpecialtyCollapsed,
		nextFreeSlots,
		isLoadingSlots,
		bookingSlotKey,
		loadNextFreeSlots,
		handleBookFollowupSlot,
		recentVisits,
		handleCopyRecentVisit,
		isSignedVisit,
		diaryRequiresResign,
		resignDiaryMeta,
		ensureDiaryForResign,
		handleResignDiary,
		isLocked,
		selectedInlineTooth,
		setSelectedInlineTooth,
		appliedTeethStamps,
		formulaSummary,
		handleApplyInlineToothStamp,
		effectiveActiveTooth,
		soloAutosaveState,
		soloLastSavedAt,
		handleApplyPhysiologicalNorm,
		handleApplySoapPreset,
		handleSaveVisitNote,
		isCompletingVisit,
		completionResult,
		completionError,
		isSbpQrModalOpen,
		setIsSbpQrModalOpen,
		handleCompleteVisitAndGenerateReceipt,
		handleApplyCatalogPatch,
	};
}
