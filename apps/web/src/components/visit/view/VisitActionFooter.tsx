import React, { useState } from "react";
import { CalendarPlus, FastForward, Printer, Sparkles } from "lucide-react";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import type { Appointment } from "@dental/shared";
import {
	getEffectiveClinicTimezoneFromStore,
	readActiveBranchTimezoneFromQueryClient,
	resolveEffectiveClinicTimezone,
} from "../../../lib/effectiveClinicTimezone";
import { denteQueryClient } from "../../../lib/queryClient";
import { VisitPlanStageHandoffBanner } from "../VisitPlanStageHandoffBanner";
import { VisitSecondaryPanelsInner } from "./VisitSecondaryPanelsInner";
import { executePolishTranscriptAutonomy } from "./visitViewAutonomyActions";
import { showToast } from "../../GlobalToast";
import type { VisitActionFooterProps, VisitNoteForm, VisitNoteFormExtended } from "./types";
import { useAppStore } from "../../../store/appStore";
import { useVisitStore } from "../../../store/visitStore";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { DenteButton } from "../../ui";
import {
	createSmartSequentialAppointment,
	detectRecommendedProtocol,
	SMART_CLINICAL_PROTOCOLS,
	REPEAT_INTERVAL_PRESETS,
	type SmartClinicalProtocolKey,
} from "../../schedule/smartSequentialVisitsEngine";
import {
	FastClinicalPrintEngine,
	type FastPrintDocType,
} from "../../documents/FastClinicalPrintEngine";

export function resolvePatientMedicalCardNumber(
	patient: VisitActionFooterProps["activePatient"],
): string | undefined {
	if (!patient) return undefined;
	if ("cardNumber" in patient && typeof patient.cardNumber === "string" && patient.cardNumber.trim()) {
		return patient.cardNumber.trim();
	}
	if (
		"medicalCardNumber" in patient &&
		typeof patient.medicalCardNumber === "string" &&
		patient.medicalCardNumber.trim()
	) {
		return patient.medicalCardNumber.trim();
	}
	return undefined;
}

export function buildFastPrintVisitData(
	activeAppointment: VisitActionFooterProps["activeAppointment"],
	visitNoteForm: VisitActionFooterProps["visitNoteForm"],
) {
	const complaints = visitNoteForm?.complaint?.trim() || visitNoteForm?.complaints?.trim() || undefined;
	const objective = visitNoteForm?.objectiveStatus?.trim() || visitNoteForm?.objective?.trim() || undefined;
	const treatment = visitNoteForm?.treatment?.trim() || visitNoteForm?.treatmentPlan?.trim() || undefined;
	const diagnosis = activeAppointment?.diagnosisMkb10
		? `${activeAppointment.diagnosisMkb10} ${activeAppointment.reason || ""}`.trim()
		: visitNoteForm?.diagnosis?.trim() || undefined;
	const recommendations = visitNoteForm?.recommendations?.trim() || undefined;

	return {
		date:
			activeAppointment?.date ||
			formatInClinicTz(new Date(), getEffectiveClinicTimezoneFromStore(), "DD.MM.YYYY"),
		toothNumber:
			activeAppointment?.toothNumber != null
				? String(activeAppointment.toothNumber)
				: undefined,
		diagnosis,
		complaints,
		objective,
		treatment,
		recommendations,
	};
}

export async function scheduleNextVisitFromFooterAction(params: {
	readonly activeAppointment: VisitActionFooterProps["activeAppointment"];
	readonly dashboard?: VisitActionFooterProps["props"]["dashboard"] | undefined;
	readonly protocolKey: SmartClinicalProtocolKey;
	readonly customIntervalDays?: number | undefined;
}) {
	const { activeAppointment, dashboard, protocolKey, customIntervalDays } = params;
	if (!activeAppointment) {
		return { success: false as const, error: "Active appointment missing" };
	}
	const storeState = useAppStore.getState();
	const activeDashboard = dashboard ?? storeState.dashboard ?? null;
	const existingAppointments = activeDashboard?.appointments ?? [];
	const clinicTimezone = resolveEffectiveClinicTimezone({
		activeBranchTimezone: readActiveBranchTimezoneFromQueryClient(
			denteQueryClient,
			storeState.activeClinicId,
			activeDashboard?.clinicSettings?.profile?.organizationId ??
				storeState.dashboard?.clinicSettings?.profile?.organizationId,
		),
		dashboardProfileTimezone:
			activeDashboard?.clinicSettings?.profile?.timezone ??
			storeState.dashboard?.clinicSettings?.profile?.timezone,
		draftProfileTimezone: storeState.clinicProfileDraft?.timezone,
	});

	return createSmartSequentialAppointment({
		parentAppointment: activeAppointment,
		protocolKey,
		existingAppointments,
		timezone: clinicTimezone,
		...(customIntervalDays !== undefined ? { customIntervalDays } : {}),
		onSuccess: (createdAppointment: Appointment) => {
			const latest = useAppStore.getState();
			if (latest.dashboard) {
				const prevList = latest.dashboard.appointments ?? [];
				const alreadyExists = prevList.some((a) => a.id === createdAppointment.id);
				if (!alreadyExists) {
					latest.setDashboard({
						...latest.dashboard,
						appointments: [...prevList, createdAppointment],
					});
				}
			}
			emitClinicEvent("schedule:stage-appointment-booked", {
				appointmentId: createdAppointment.id,
				patientId: createdAppointment.patientId,
				startsAt: createdAppointment.startsAt,
			});
			emitClinicEvent("schedule:refresh", {
				reason: "smart_sequential_visit_created",
				appointmentId: createdAppointment.id,
			});
		},
		onRollback: (cancelledAppointmentId: string) => {
			const latest = useAppStore.getState();
			if (latest.dashboard) {
				latest.setDashboard({
					...latest.dashboard,
					appointments: (latest.dashboard.appointments ?? []).filter(
						(a) => a.id !== cancelledAppointmentId,
					),
				});
			}
			emitClinicEvent("schedule:refresh", {
				reason: "smart_sequential_visit_rollback",
				appointmentId: cancelledAppointmentId,
			});
		},
	});
}

export function VisitActionFooter({
	loadedTreatmentPlan,
	activeAppointment,
	activePatient,
	visitSubViewTab,
	safeVisitPrimaryAction,
	isTreatmentPlanExpiredSoft,
	treatmentPlanAgeDays,
	props,
	transcript,
	setTranscript,
	isTranscriptPolishing,
	polishTranscript,
	updateVisitNoteField,
	visitNoteForm,
	handlePrintClinicalDiaryFast,
	handlePrintMedicalCardFast,
	handlePrintForm043uFast,
	setIsPriceValidatorModalOpen,
	setIsStagePaymentModalOpen,
}: VisitActionFooterProps) {
	const [isFastPrintModalOpen, setIsFastPrintModalOpen] = useState(false);
	const [fastPrintDocType, setFastPrintDocType] = useState<FastPrintDocType>("medical_card");

	const recommendedKey = activeAppointment
		? detectRecommendedProtocol({
				diagnosisMkb10: activeAppointment.diagnosisMkb10 ?? null,
				reason: activeAppointment.reason ?? null,
				clinicalStage: activeAppointment.clinicalStage ?? null,
				toothNumber: activeAppointment.toothNumber ?? null,
			})
		: "general_control";

	const recommendedProtocol = SMART_CLINICAL_PROTOCOLS[recommendedKey];

	const scheduleNextVisitFromFooter = (
		protocolKey: SmartClinicalProtocolKey,
		customIntervalDays?: number,
	) => {
		void scheduleNextVisitFromFooterAction({
			activeAppointment,
			dashboard: props?.dashboard,
			protocolKey,
			...(customIntervalDays !== undefined ? { customIntervalDays } : {}),
		});
	};

	return (
		<>
			{/* ═══ TREATMENT PLAN HANDOFF COCKPIT STRIP (МАНДАТ 8e, 8n) ═══ */}
			<VisitPlanStageHandoffBanner
				loadedTreatmentPlan={loadedTreatmentPlan}
				activeAppointment={activeAppointment}
				activePatient={activePatient}
				style={{ display: visitSubViewTab === "odontogram" || visitSubViewTab === "plan" ? "none" : "flex" }}
			/>

			{/* ═══ SMART SEQUENTIAL PROTOCOL BAR (БЫСТРЫЙ ПОВТОРНЫЙ ВИЗИТ) ═══ */}
			{activeAppointment && (
				<div
					data-testid="visit-smart-sequential-bar"
					className="my-2 p-3 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] flex items-center justify-between gap-3 flex-wrap text-xs"
					style={{
						display: visitSubViewTab === "odontogram" ? "none" : "flex",
						padding: "10px 14px",
						borderRadius: "12px",
						border: "1px solid var(--line)",
						background: "var(--paper-soft)",
						gap: "12px",
						alignItems: "center",
						justifyContent: "space-between",
					}}
				>
					<div className="flex items-center gap-2.5" style={{ display: "flex", alignItems: "center", gap: "10px" }}>
						<div
							style={{
								width: "32px",
								height: "32px",
								borderRadius: "8px",
								background: "var(--teal-soft)",
								color: "var(--primary-text)",
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								flexShrink: 0,
							}}
						>
							<FastForward size={15} />
						</div>
						<div className="flex flex-col" style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
							<span className="font-bold text-[var(--ink)]" style={{ fontSize: "13px", fontWeight: 700, color: "var(--ink)" }}>
								Следующий этап лечения
							</span>
							<span className="text-[11px] text-[var(--muted)]" style={{ fontSize: "11.5px", color: "var(--muted)" }}>
								Подбор ближайшего времени, перенос диагноза и номера зуба{activeAppointment.toothNumber ? ` №${activeAppointment.toothNumber}` : ""}
							</span>
						</div>
					</div>

					<div className="flex items-center gap-2 flex-wrap" style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
						{REPEAT_INTERVAL_PRESETS.map((preset) => {
							return (
								<DenteButton
									key={preset.id}
									type="button"
									variant="secondary"
									size="sm"
									className="whitespace-nowrap"
									data-testid={`visit-repeat-btn-${preset.id}`}
									onClick={() => {
										scheduleNextVisitFromFooter(preset.protocolKey, preset.days);
									}}
									title={`Запланировать повторный визит через ${preset.days} дн`}
									leftIcon={<CalendarPlus className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />}
								>
									<span>{preset.buttonLabel}</span>
								</DenteButton>
							);
						})}

						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							data-testid="visit-smart-next-stage-primary-btn"
							onClick={() => {
								scheduleNextVisitFromFooter(recommendedKey);
							}}
							className="whitespace-nowrap"
							title={`Запланировать «${recommendedProtocol.title}» через ${recommendedProtocol.defaultIntervalDays} дней`}
							leftIcon={<FastForward className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />}
						>
							<span>
								{recommendedProtocol.shortLabel.includes("(")
									? recommendedProtocol.shortLabel
									: `${recommendedProtocol.shortLabel} (${recommendedProtocol.defaultIntervalDays} дн)`}
							</span>
						</DenteButton>
					</div>
				</div>
			)}

			{/* ═══ NEXT STEP ACTION PANEL ═══ */}
			<div
				data-testid="visit-next-step-panel"
				className="my-3 p-3 bg-[var(--paper)] rounded-xl border border-[var(--line)] flex items-center justify-between gap-3 flex-wrap"
				style={{ display: visitSubViewTab === "odontogram" ? "none" : "block" }}
			>
				<div className="flex items-center gap-3 flex-wrap">
					<DenteButton
						variant="secondary"
						className="visit-primary-action max-md:min-h-[44px]"
						type="button"
						onClick={safeVisitPrimaryAction.onClick}
						disabled={false}
						data-testid="visit-primary-action"
					>
						{safeVisitPrimaryAction.label}
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						data-testid="visit-footer-fast-vector-print-btn"
						onClick={() => {
							setFastPrintDocType("medical_card");
							setIsFastPrintModalOpen(true);
						}}
						title="Распечатать медкарту, акт или смету визита"
						leftIcon={<Printer className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />}
					>
						<span>Печать документов</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						data-testid="btn-polish-transcript"
						className="max-md:min-h-[44px]"
						loading={isTranscriptPolishing}
						onClick={() =>
							executePolishTranscriptAutonomy({
								hasVisitTranscriptText: Boolean(transcript),
								...(setTranscript ? { setTranscript } : {}),
								...(updateVisitNoteField ? { updateVisitNoteField } : {}),
								visitNoteForm: visitNoteForm ?? null,
								...(polishTranscript ? { polishTranscript } : {}),
								showToastFn: showToast,
							})
						}
						title="Полировать аудиозапись/диктовку приёма с помощью ИИ"
						leftIcon={!isTranscriptPolishing ? <Sparkles className="w-4 h-4 text-[var(--ink-muted)] shrink-0" /> : undefined}
					>
						<span>{isTranscriptPolishing ? "Улучшаем текст" : "Оформить текст"}</span>
					</DenteButton>
					<span className="text-xs text-[var(--muted)]">{safeVisitPrimaryAction.detail}</span>
				</div>
				{isTreatmentPlanExpiredSoft && (
					<div className="text-xs text-amber-600 dark:text-amber-400 font-semibold" data-testid="visit-plan-expired-soft-notice">
						План лечения составлен {treatmentPlanAgeDays} дней назад (рекомендуется актуализация)
					</div>
				)}
			</div>

			{/* ── ВСПОМОГАТЕЛЬНЫЕ ПАНЕЛИ ПРИЁМА (ШАБЛОНЫ, ЗАДАЧИ, КОНТРОЛЬ ЦЕН) ── */}
			<details
				className="visit-secondary-tools-accordion"
				style={{
					display: "block",
					margin: "1rem 0",
					border: "none",
					borderRadius: "12px",
					overflow: "hidden",
				}}
			>
				<summary
					style={{
						padding: "0.6rem 1rem",
						background: "var(--paper-soft)",
						fontSize: "0.85rem",
						fontWeight: 600,
						color: "var(--muted)",
						cursor: "pointer",
						outline: "none",
					}}
				>
					Шаблоны, задачи, контроль цен и памятка
				</summary>
				<div style={{ padding: "0.75rem 1rem" }}>
					<VisitSecondaryPanelsInner
						{...props}
						specialtiesWithTemplates={
							Array.isArray(props.specialtiesWithTemplates)
								? (props.specialtiesWithTemplates as readonly string[])
								: undefined
						}
						isTreatmentPlanExpiredSoft={isTreatmentPlanExpiredSoft}
						treatmentPlanAgeDays={treatmentPlanAgeDays}
						setIsPriceValidatorModalOpen={setIsPriceValidatorModalOpen}
						setIsStagePaymentModalOpen={setIsStagePaymentModalOpen}
						transcript={transcript}
						setVisitNoteForm={(action) => {
							useVisitStore.getState().setVisitNoteForm((prev: VisitNoteForm): VisitNoteForm => {
								if (typeof action === "function") {
									return action(prev as VisitNoteFormExtended) as VisitNoteForm;
								}
								return action as VisitNoteForm;
							});
						}}
						visitCloseChecklist={props.visitCloseChecklist}
						openCloseChecklistSection={props.openCloseChecklistSection}
					/>
				</div>
			</details>

			{/* Векторный легковесный движок печати визита */}
			<FastClinicalPrintEngine
				isOpen={isFastPrintModalOpen}
				onClose={() => setIsFastPrintModalOpen(false)}
				initialDocType={fastPrintDocType}
				patient={
					activePatient
						? {
								id: activePatient.id,
								fullName: activePatient.fullName,
								birthDate: activePatient.birthDate,
								phone: activePatient.phone,
								address: activePatient.address,
								cardNumber: resolvePatientMedicalCardNumber(activePatient),
								allergies: activePatient.allergies || activePatient.allergyHistory,
								somaticNotes: activePatient.somaticHistory || activePatient.chronicDiseases,
							}
						: undefined
				}
				clinic={
					props?.dashboard?.clinicSettings?.profile
						? {
								name: props.dashboard.clinicSettings.profile.clinicName,
								legalName:
									props.dashboard.clinicSettings.profile.legalName ?? undefined,
								inn: props.dashboard.clinicSettings.profile.inn,
								ogrn: props.dashboard.clinicSettings.profile.ogrn,
								address: props.dashboard.clinicSettings.profile.address,
								phone: props.dashboard.clinicSettings.profile.phone,
							}
						: props?.dashboard?.organization || undefined
				}
				doctor={
					props?.activeDoctor
						? {
								fullName: props.activeDoctor.fullName || props.activeDoctor.name,
								specialty: props.activeDoctor.specialty,
							}
						: undefined
				}
				visitData={buildFastPrintVisitData(activeAppointment, visitNoteForm)}
			/>
		</>
	);
}
