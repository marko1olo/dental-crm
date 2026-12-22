import React from "react";
import { calculateAge, generateUuidV7, rublesToKopecks } from "@dental/shared";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { actionFailureToast } from "../../lib/panelStateText";
import { countLabel } from "../../lib/russianPlural";
import { showToast } from "../GlobalToast";
import { logger } from "../../utils/logger";
import {
	dictationApplyMessage,
	dictationApplyPlanFromResponseBody,
	resolveToothStateFromDictationRow,
} from "./dictationToothUpdates";
import {
	TOOTH_STATE_LABELS,
	type ToothData,
	type ToothState,
} from "./ToothChart";
import { ToothHistoryChronicle } from "./ToothHistoryChronicle";
import { persistTeethLocally } from "./syncModules/odontogramIndexedDbSync";
import { sendToothResorptionBatch } from "./syncModules/odontogramApiBatchSync";
import type { EndoCanalData, EndoToothClinicalData } from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import type {
	CashboxTenderType,
	CheckoutPaymentMethodType,
} from "../cashbox/cashRegisterCatalogData";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { lazyWithRetry } from "../../lib/lazyWithRetry";
import { DenteModalLoadingFallback } from "../ui";

export interface OdontogramActivePatientContext {
	readonly id?: string | undefined;
	readonly name?: string | undefined;
	readonly fullName?: string | undefined;
	readonly phone?: string | null | undefined;
	readonly birthDate?: string | null | undefined;
	readonly cardNumber?: string | undefined;
	readonly medicalCardNumber?: string | undefined;
}

export interface OdontogramActiveDoctorContext {
	readonly id?: string | undefined;
	readonly name?: string | undefined;
	readonly fullName?: string | undefined;
}

export interface OdontogramAuthContext {
	readonly organizationId?: string | undefined;
	readonly userId?: string | undefined;
	readonly currentUser?: { readonly name?: string | undefined } | undefined;
	readonly role?: string | undefined;
	readonly [key: string]: unknown;
}

interface DictationSoapPayload {
	readonly complaint?: string | undefined;
	readonly anamnesis?: string | undefined;
	readonly objectiveStatus?: string | undefined;
	readonly diagnosis?: string | undefined;
	readonly diagnosisIcd10?: string | undefined;
	readonly treatmentPlan?: string | undefined;
	readonly recommendations?: string | undefined;
}

interface DictationToothUpdatePayload {
	readonly code?: number | string | undefined;
	readonly clinicalState?: string | undefined;
}

interface DictationResponsePayload {
	readonly emkUpdates?: DictationSoapPayload | undefined;
	readonly toothUpdates?: readonly DictationToothUpdatePayload[] | undefined;
	readonly payload?: {
		readonly emkUpdates?: DictationSoapPayload | undefined;
		readonly toothUpdates?: readonly DictationToothUpdatePayload[] | undefined;
	} | undefined;
}

function isEndoCanalItem(item: unknown): item is EndoCanalData {
	return (
		isPlainRecord(item) &&
		typeof item.id === "string" &&
		typeof item.canalName === "string" &&
		typeof item.referencePoint === "string" &&
		(typeof item.workingLengthMm === "number" || typeof item.workingLengthMm === "string") &&
		typeof item.masterApicalFile === "string" &&
		typeof item.taper === "string" &&
		typeof item.obturationTechnique === "string"
	);
}

function extractEndoClinicalData(
	clinicalData: ToothData["clinicalData"] | undefined,
): EndoToothClinicalData | undefined {
	if (!isPlainRecord(clinicalData) || !Array.isArray(clinicalData.canals)) {
		return undefined;
	}
	const canals = clinicalData.canals.filter(isEndoCanalItem);
	if (canals.length === 0 && clinicalData.canals.length > 0) {
		return undefined;
	}
	return {
		...(typeof clinicalData.toothNumber === "number" ? { toothNumber: clinicalData.toothNumber } : {}),
		...(typeof clinicalData.toothTitle === "string" ? { toothTitle: clinicalData.toothTitle } : {}),
		canals,
		...(typeof clinicalData.irrigation === "string" ? { irrigation: clinicalData.irrigation } : {}),
		...(typeof clinicalData.rotarySystem === "string" ? { rotarySystem: clinicalData.rotarySystem } : {}),
		...(typeof clinicalData.radiologyControl === "string" ? { radiologyControl: clinicalData.radiologyControl } : {}),
		...(typeof clinicalData.apexLocator === "string" ? { apexLocator: clinicalData.apexLocator } : {}),
		...(typeof clinicalData.stageStamp === "string" ? { stageStamp: clinicalData.stageStamp } : {}),
		...(typeof clinicalData.notes === "string" ? { notes: clinicalData.notes } : {}),
		...(typeof clinicalData.updatedAt === "string" ? { updatedAt: clinicalData.updatedAt } : {}),
	};
}

function toGrade0to3(value: unknown): 0 | 1 | 2 | 3 {
	return value === 1 || value === 2 || value === 3 ? value : 0;
}

function readStringField(obj: Record<string, unknown>, key: string): string | undefined {
	const val = obj[key];
	return typeof val === "string" ? val : undefined;
}

export function parseDictationExtrasFromBody(rawBody: string): {
	emkUpdates: DictationSoapPayload | undefined;
	clinicalFindings: Array<{ toothNumber: number; state: ToothState }>;
} {
	const trimmed = rawBody.trim();
	if (!trimmed || trimmed === "null") {
		return { emkUpdates: undefined, clinicalFindings: [] };
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(trimmed);
	} catch (parseErr: unknown) {
		logger.warn("[dictation parse] Не удалось разобрать JSON ответа диктовки", parseErr);
		return { emkUpdates: undefined, clinicalFindings: [] };
	}
	const root = unwrapApiEnvelope(parsed);
	if (!isPlainRecord(root)) {
		return { emkUpdates: undefined, clinicalFindings: [] };
	}
	const nestedPayload = isPlainRecord(root.payload) ? root.payload : null;
	const rawEmk = isPlainRecord(root.emkUpdates)
		? root.emkUpdates
		: nestedPayload && isPlainRecord(nestedPayload.emkUpdates)
			? nestedPayload.emkUpdates
			: null;
	const emkUpdates: DictationSoapPayload | undefined = rawEmk
		? {
				complaint: readStringField(rawEmk, "complaint"),
				anamnesis: readStringField(rawEmk, "anamnesis"),
				objectiveStatus: readStringField(rawEmk, "objectiveStatus"),
				diagnosis: readStringField(rawEmk, "diagnosis"),
				diagnosisIcd10: readStringField(rawEmk, "diagnosisIcd10"),
				treatmentPlan: readStringField(rawEmk, "treatmentPlan"),
				recommendations: readStringField(rawEmk, "recommendations"),
			}
		: undefined;

	const rawTeeth = Array.isArray(root.toothUpdates)
		? root.toothUpdates
		: nestedPayload && Array.isArray(nestedPayload.toothUpdates)
			? nestedPayload.toothUpdates
			: [];
	const clinicalFindings: Array<{ toothNumber: number; state: ToothState }> = [];
	for (const item of rawTeeth) {
		if (!isPlainRecord(item)) continue;
		const num = Number(item.code);
		const resolvedState =
			typeof item.clinicalState === "string"
				? resolveToothStateFromDictationRow({ clinicalState: item.clinicalState })
				: null;
		if (Number.isFinite(num) && num > 10 && resolvedState) {
			clinicalFindings.push({ toothNumber: num, state: resolvedState });
		}
	}
	return { emkUpdates, clinicalFindings };
}

function toCashboxTenderType(method: CheckoutPaymentMethodType): CashboxTenderType {
	switch (method) {
		case "bank_card":
			return "card";
		case "cash":
			return "cash";
		case "sbp_qr":
			return "sbp";
		case "patient_deposit":
			return "deposit";
		case "dms_insurance":
		case "loyalty_points":
		default:
			return "card";
	}
}

const EndodonticStudioModal = lazyWithRetry(() =>
	import("../endo/EndodonticStudioModal").then((m) => ({
		default: m.EndodonticStudioModal,
	})),
);
const PediatricMixedDentitionModal = lazyWithRetry(() =>
	import("./PediatricMixedDentitionModal").then((m) => ({
		default: m.PediatricMixedDentitionModal,
	})),
);
const TreatmentPlanStudioModal = lazyWithRetry(() =>
	import("../treatment-plans/TreatmentPlanStudioModal").then((m) => ({
		default: m.TreatmentPlanStudioModal,
	})),
);
const PerioStudioModal = lazyWithRetry(() =>
	import("../perio/PerioStudioModal").then((m) => ({
		default: m.PerioStudioModal,
	})),
);
const VoiceDictationOverlay = lazyWithRetry(() =>
	import("./VoiceDictationOverlay").then((m) => ({
		default: m.VoiceDictationOverlay,
	})),
);
const CashRegisterStudioModal = lazyWithRetry(() =>
	import("../cashbox/CashRegisterStudioModal").then((m) => ({
		default: m.CashRegisterStudioModal,
	})),
);

export interface OdontogramModalsLayerProps {
	patientId: string;
	teethData: ToothData[];
	setTeethData: React.Dispatch<React.SetStateAction<ToothData[]>>;
	historyTooth: number | null;
	setHistoryTooth: (tooth: number | null) => void;
	endoTooth: number | null;
	setEndoTooth: (tooth: number | null) => void;
	isEstimatorOpen: boolean;
	isPerioOpen: boolean;
	isVoiceOpen: boolean;
	setIsVoiceOpen: (open: boolean) => void;
	isPediatricModalOpen: boolean;
	setIsPediatricModalOpen: (open: boolean) => void;
	isFastCheckoutOpen: boolean;
	setIsFastCheckoutOpen: (open: boolean) => void;
	fastCheckoutMethod: CheckoutPaymentMethodType;
	liveGrossTotalRub: number;
	activePatient?: OdontogramActivePatientContext | null | undefined;
	activeDoctor?: OdontogramActiveDoctorContext | null | undefined;
	auth?: OdontogramAuthContext | null | undefined;
	setAiPendingProposal: React.Dispatch<
		React.SetStateAction<{
			source: "voice" | "vision" | "sensor";
			title: string;
			findings: Array<{ toothNumber: number; state: ToothState; surfaces?: string[] }>;
		} | null>
	>;
}

export const OdontogramModalsLayer: React.FC<OdontogramModalsLayerProps> = ({
	patientId,
	teethData,
	setTeethData,
	historyTooth,
	setHistoryTooth,
	endoTooth,
	setEndoTooth,
	isEstimatorOpen,
	isPerioOpen,
	isVoiceOpen,
	setIsVoiceOpen,
	isPediatricModalOpen,
	setIsPediatricModalOpen,
	isFastCheckoutOpen,
	setIsFastCheckoutOpen,
	fastCheckoutMethod,
	liveGrossTotalRub,
	activePatient,
	activeDoctor,
	auth,
	setAiPendingProposal,
}) => {
	const activeEndoToothData =
		endoTooth !== null ? teethData.find((t) => t.toothNumber === endoTooth) : undefined;
	const activeEndoClinical = extractEndoClinicalData(activeEndoToothData?.clinicalData);

	return (
		<>
			{historyTooth !== null && (
				<ToothHistoryChronicle
					patientId={patientId}
					toothNumber={historyTooth}
					onClose={() => setHistoryTooth(null)}
				/>
			)}

			{endoTooth !== null && (
				<React.Suspense fallback={<DenteModalLoadingFallback />}>
					<EndodonticStudioModal
						key={`${patientId || "local"}-${endoTooth}`}
						isOpen={true}
						onClose={() => setEndoTooth(null)}
						toothNumber={endoTooth}
						toothState={
							TOOTH_STATE_LABELS[
								teethData.find((t) => t.toothNumber === endoTooth)?.state ||
									"Pulpitis"
							]
						}
						patientId={patientId}
						initialCanals={activeEndoClinical?.canals}
						initialIrrigation={activeEndoClinical?.irrigation}
						initialRadiologyControl={activeEndoClinical?.radiologyControl}
						onSaveCanals={async (canals, clinicalData) => {
							setTeethData((prev) =>
								prev.map((t) =>
									t.toothNumber === endoTooth ? { ...t, clinicalData } : t,
								),
							);
							const tooth = teethData.find((t) => t.toothNumber === endoTooth);
							const state = tooth?.state || "Pulpitis";
							const surfaces = tooth?.surfaces || [];
							try {
								const res = await fetch(
									`/api/patients/${patientId}/tooth-states/${endoTooth}/endo`,
									{
										method: "POST",
										headers: denteClinicalMutationHeaders({
											"Content-Type": "application/json",
											"Idempotency-Key": generateUuidV7(),
										}),
										body: JSON.stringify({
											canals: canals || clinicalData?.canals || [],
											irrigation: clinicalData?.irrigation ?? null,
											rotarySystem: clinicalData?.rotarySystem ?? null,
											radiologyControl: clinicalData?.radiologyControl ?? null,
											apexLocator: clinicalData?.apexLocator ?? null,
											notes: clinicalData?.notes ?? "",
											stageStamp: clinicalData?.stageStamp ?? "COMPLETED",
											state,
											surfaces: surfaces.length > 0 ? surfaces : undefined,
										}),
									},
								);
								if (!res.ok) {
									showToast(
										"Не удалось сохранить параметры каналов в БД",
										"error",
									);
								}
							} catch (err) {
								logger.error("[OdontogramModule] Save endo canals error", err);
								showToast("Ошибка сети при сохранении параметров каналов", "error");
							}
						}}
					/>
				</React.Suspense>
			)}

			{/* Collapsible Full-width Treatment Planning Section below Odontogram */}
			{isEstimatorOpen && (
				<div className="w-full flex flex-col gap-6 mt-2 animate-in fade-in duration-200">
					<React.Suspense fallback={<DenteModalLoadingFallback />}>
						<TreatmentPlanStudioModal
							key={`estimator-${patientId || "draft"}`}
							isOpen={true}
							onClose={() => {
								if (typeof window !== "undefined") {
									emitClinicEvent("estimator:toggle", { open: false });
								}
							}}
							patientId={patientId}
							patientName={activePatient?.name || activePatient?.fullName || "Пациент"}
							teeth={teethData}
						/>
					</React.Suspense>
				</div>
			)}

			{/* Collapsible Periodontal Examination Module below Odontogram */}
			{isPerioOpen && (
				<div className="w-full mt-2 animate-in fade-in duration-200">
					<React.Suspense fallback={<DenteModalLoadingFallback />}>
						<PerioStudioModal
							key={`perio-${patientId || "draft"}`}
							patientId={patientId}
							patientName={activePatient?.name}
							organizationId={auth?.organizationId}
							doctorId={activeDoctor?.id}
							doctorName={activeDoctor?.name}
							onClose={() => {
								if (typeof window !== "undefined") {
									emitClinicEvent("perio:toggle", { open: false });
								}
							}}
							initialTeeth={teethData.map((t) => {
								const s = String(t.state || "").toLowerCase();
								const isMissing =
									s.includes("missing") ||
									s.includes("extracted") ||
									s.includes("absent") ||
									s.includes("удален") ||
									s.includes("отсутств") ||
									("isMissing" in t && t.isMissing === true);
								const isImplant =
									s.includes("implant") ||
									s.includes("имплант") ||
									("isImplant" in t && t.isImplant === true);
								return {
									toothNumber: t.toothNumber,
									isMissing,
									isImplant,
									mobility: toGrade0to3(t.mobility),
									furcation: toGrade0to3(t.furcation),
								};
							})}
							onInsertToProtocol={(protocolText) => {
								try {
									emitClinicEvent("soap:apply-protocol", {
												soap: protocolText,
												mode: "smart_append",
											});
									showToast("Протокол пародонтограммы добавлен в дневник приёма", "success", 4000);
								} catch (err: unknown) {
									logger.warn("[OdontogramModalsLayer] Failed to dispatch perio protocol", err);
									showToast("Не удалось добавить протокол пародонтограммы в дневник", "error");
								}
							}}
						/>
					</React.Suspense>
				</div>
			)}

			{isVoiceOpen && (
				<React.Suspense fallback={<DenteModalLoadingFallback />}>
					<VoiceDictationOverlay
						isOpen={isVoiceOpen}
						onClose={() => setIsVoiceOpen(false)}
						onDictationSubmit={async (text) => {
							setIsVoiceOpen(false);
							try {
								const res = await fetch("/api/ai/parse-dictation", {
									method: "POST",
									headers: denteClinicalMutationHeaders({
										"Content-Type": "application/json",
										"Idempotency-Key": generateUuidV7(),
									}),
									body: JSON.stringify({ text, type: "visit" }),
								});
								const rawBody = await res.text();
								if (!res.ok) {
									logger.error(
										`[dictation parse] ${res.status} ${rawBody.slice(0, 300)}`,
									);
									showToast(
										`${actionFailureToast("Надиктованное не разобрано", res.status)} Схема не изменена — отметьте зубы вручную.`,
										"error",
										12000,
									);
									return;
								}
								const plan = dictationApplyPlanFromResponseBody(rawBody);
								if (plan === null) {
									logger.error(
										`[dictation parse] ${res.status}: ответ не по контракту`,
									);
									showToast(
										"Надиктованное не распознано. Проверьте подключение и повторите диктовку.",
										"warning",
										5000,
									);
									return;
								}
								const message = dictationApplyMessage(plan);

								// Разбор SOAP дневника приёма и расширенных клинических статусов
								const { emkUpdates, clinicalFindings } = parseDictationExtrasFromBody(rawBody);
								if (
									emkUpdates &&
									(emkUpdates.complaint ||
										emkUpdates.diagnosis ||
										emkUpdates.treatmentPlan ||
										emkUpdates.objectiveStatus)
								) {
									try {
										emitClinicEvent("soap:apply-protocol", {
													mode: "smart_append",
													immediate: true,
													soap: {
														complaint: emkUpdates.complaint,
														anamnesis: emkUpdates.anamnesis,
														statusLocalis: emkUpdates.objectiveStatus,
														diagnosisIcd10:
															emkUpdates.diagnosisIcd10 ?? emkUpdates.diagnosis,
														treatmentDescription: emkUpdates.treatmentPlan,
														recommendations: emkUpdates.recommendations,
													},
												});
									} catch (err) {
										logger.warn("[dictation parse] error dispatching soap protocol", err);
									}
								}

								const targetFindings =
									clinicalFindings.length > 0
										? clinicalFindings
										: plan.applied.map((item) => ({
												toothNumber: item.toothNumber,
												state: item.state,
											}));

								if (targetFindings.length > 0) {
									setAiPendingProposal({
										source: "voice",
										title: "Голосовая диктовка врача",
										findings: targetFindings,
									});
									showToast(
										`Голосом распознано: ${targetFindings.length} ${countLabel(targetFindings.length, "зуб", "зуба", "зубов")}. Дневник приёма и формула готовы к подтверждению.`,
										"success",
										8000,
									);
								} else {
									showToast(
										message.text,
										message.tone,
										message.tone === "success" ? 6000 : 15000,
									);
								}
							} catch (e) {
								logger.error("[dictation parse] запрос не выполнен", e);
								showToast(
									`${actionFailureToast("Надиктованное не разобрано", null)} Схема не изменена — отметьте зубы вручную.`,
									"error",
									12000,
								);
							}
						}}
					/>
				</React.Suspense>
			)}

			{isPediatricModalOpen && (
				<React.Suspense fallback={<DenteModalLoadingFallback />}>
					<PediatricMixedDentitionModal
						key={`pediatric-${activePatient?.id ?? "draft"}`}
						isOpen={isPediatricModalOpen}
						onClose={() => setIsPediatricModalOpen(false)}
						patientId={activePatient?.id ?? (patientId || undefined)}
						patientName={activePatient?.fullName || activePatient?.name || undefined}
						patientPhone={activePatient?.phone ?? undefined}
						doctorName={activeDoctor?.fullName || activeDoctor?.name || undefined}
						teethData={teethData}
						initialAge={
							activePatient?.birthDate
								? calculateAge(activePatient.birthDate) ?? 7.5
								: 7.5
						}
						onUpdateToothResorption={(toothNumber, resorptionStage) => {
							const mobility: 0 | 1 | 2 | 3 =
								resorptionStage === 100 ? 3 : resorptionStage === 75 ? 2 : resorptionStage === 50 ? 1 : 0;
							const nowIso = new Date().toISOString();
							setTeethData((prev) => {
								const next = prev.map((t) =>
									t.toothNumber === toothNumber
										? {
												...t,
												rootResorptionStage: resorptionStage,
												rootResorption: resorptionStage,
												mobility,
												updatedAt: nowIso,
											}
										: t,
								);
								if (!next.some((t) => t.toothNumber === toothNumber)) {
									next.push({
										toothNumber,
										state: "Healthy",
										rootResorptionStage: resorptionStage,
										rootResorption: resorptionStage,
										mobility,
										updatedAt: nowIso,
									});
								}
								persistTeethLocally(patientId, next, true);
								if (typeof window !== "undefined") {
									emitClinicEvent("odontogram:update", { patientId, states: next, teeth: next });
								}
								return next;
							});
							if (patientId) {
								void sendToothResorptionBatch(patientId, [
									{ toothNumber, resorptionStage, mobility },
								]);
							}
						}}
						onBatchUpdateResorption={(updates) => {
							const nowIso = new Date().toISOString();
							setTeethData((prev) => {
								const next = prev.map((t) => {
									const item = updates.find((u) => u.toothNumber === t.toothNumber);
									if (!item) return t;
									const mobility: 0 | 1 | 2 | 3 =
										item.resorptionStage === 100 ? 3 : item.resorptionStage === 75 ? 2 : item.resorptionStage === 50 ? 1 : 0;
									return {
										...t,
										rootResorptionStage: item.resorptionStage,
										rootResorption: item.resorptionStage,
										mobility,
										updatedAt: nowIso,
									};
								});
								for (const u of updates) {
									if (!next.some((t) => t.toothNumber === u.toothNumber)) {
										const mobility: 0 | 1 | 2 | 3 =
											u.resorptionStage === 100 ? 3 : u.resorptionStage === 75 ? 2 : u.resorptionStage === 50 ? 1 : 0;
										next.push({
											toothNumber: u.toothNumber,
											state: "Healthy",
											rootResorptionStage: u.resorptionStage,
											rootResorption: u.resorptionStage,
											mobility,
											updatedAt: nowIso,
										});
									}
								}
								persistTeethLocally(patientId, next, true);
								if (typeof window !== "undefined") {
									emitClinicEvent("odontogram:update", { patientId, states: next, teeth: next });
								}
								return next;
							});
							if (patientId) {
								void sendToothResorptionBatch(patientId, updates);
							}
						}}
					/>
				</React.Suspense>
			)}

			{/* Cash Register Studio for In-Chair Cockpit */}
			{isFastCheckoutOpen && (
				<React.Suspense fallback={<DenteModalLoadingFallback />}>
					<CashRegisterStudioModal
						key={`fast-checkout-${patientId || "draft"}`}
						isOpen={isFastCheckoutOpen}
						onClose={() => setIsFastCheckoutOpen(false)}
						mode="checkout"
						initialTab="checkout"
						totalDueKopecks={rublesToKopecks(liveGrossTotalRub)}
						amountKopecks={rublesToKopecks(liveGrossTotalRub)}
						defaultMethod={toCashboxTenderType(fastCheckoutMethod)}
						patientId={patientId}
						patientName={activePatient?.fullName || undefined}
						patientPhone={activePatient?.phone || undefined}
						onPaymentComplete={() => {
							showToast(
								`Чек на сумму ${liveGrossTotalRub.toLocaleString("ru-RU")} ₽ успешно пробит`,
								"success",
							);
							setIsFastCheckoutOpen(false);
						}}
					/>
				</React.Suspense>
			)}
		</>
	);
};
