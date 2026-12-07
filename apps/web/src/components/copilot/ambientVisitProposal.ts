/**
 * ambientVisitProposal.ts — Pure clinical parser & instant non-F5 hydration helper
 * for AmbientVisitBar Ghost Staging (Diary + Wheeler Odontogram batch + *Kopecks Billing).
 */

import {
	kopecksToRubles,
	rublesToKopecks,
	type AmbientEvidenceItemInput,
	type ToothClinicalServicePayload,
} from "@dental/shared";
import type { VisitNoteForm } from "../../AppConstants";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { parseDentalVoiceSpeech } from "../../services/voice";
import { useCopilotStore } from "../../store/copilotStore";
import { useVisitStore, type VisitToothUiState } from "../../store/visitStore";
import { loadStoredTeethData, saveStoredTeethData } from "../odontogram/odontogramStorage";
import type { ToothData, ToothState } from "../odontogram/ToothChart";
import { mapToCanonicalToothState } from "./chairside/canonicalToothStateMapper";

export interface AmbientToothProposal {
	readonly toothNumber: number;
	readonly chartState: ToothState;
	readonly uiState: VisitToothUiState;
	readonly label: string;
	readonly icd10Code: string;
	readonly surfaces: string[];
}

export interface AmbientBillingProposal {
	readonly id: string;
	readonly code: string;
	readonly title: string;
	readonly priceKopecks: number;
	readonly priceRub: number;
	readonly quantity: number;
	readonly toothNumber?: number | undefined;
}

export interface AmbientSoapPatch {
	readonly complaint?: string | undefined;
	readonly anamnesis?: string | undefined;
	readonly objectiveStatus?: string | undefined;
	readonly diagnosis?: string | undefined;
	readonly treatmentPlan?: string | undefined;
	readonly recommendations?: string | undefined;
}

export interface AmbientClinicalProposal {
	readonly id: string;
	readonly transcript: string;
	readonly summary: string;
	readonly teethUpdates: AmbientToothProposal[];
	readonly soapPatch: AmbientSoapPatch;
	readonly billingItems: AmbientBillingProposal[];
	readonly anesthesiaLabel?: string | undefined;
	readonly evidenceItems?: readonly AmbientEvidenceItemInput[] | undefined;
}

function toChartToothState(raw: string, fallbackState: ToothState): ToothState {
	const mapped = mapToCanonicalToothState(raw);
	switch (mapped) {
		case "Healthy":
		case "Caries":
		case "Pulpitis":
		case "Periodontitis":
		case "Filled":
		case "Crown":
		case "Planned_Crown":
		case "Implant":
		case "Planned_Implant":
		case "Missing":
		case "Retained":
		case "Root":
		case "Temporary_Crown":
		case "Veneer":
		case "Inlay":
			return mapped;
		default:
			return fallbackState;
	}
}

function toVisitUiState(chartState: ToothState): VisitToothUiState {
	switch (chartState) {
		case "Missing":
			return "missing";
		case "Crown":
		case "Veneer":
		case "Inlay":
		case "Temporary_Crown":
			return "crown";
		case "Planned_Crown":
			return "planned_crown";
		case "Planned_Implant":
			return "planned";
		case "Filled":
			return "done";
		case "Pulpitis":
			return "pulpitis";
		case "Periodontitis":
			return "treatment";
		case "Healthy":
			return "idle";
		case "Caries":
		default:
			return "caries";
	}
}

function resolveNonEmpty(value?: string | undefined): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

export function buildAmbientProposalFromTranscript(
	rawTranscript: string,
): AmbientClinicalProposal | null {
	const transcript = rawTranscript.trim();
	if (!transcript) return null;

	const intent = parseDentalVoiceSpeech(transcript);
	const teethUpdates: AmbientToothProposal[] = intent.teethUpdates.map((item) => {
		const chartState = toChartToothState(item.state, item.state);
		const uiState = toVisitUiState(chartState);
		return {
			toothNumber: item.toothNumber,
			chartState,
			uiState,
			label: item.icd10Title || item.clinicalStatus || chartState,
			icd10Code: item.icd10Code || "",
			surfaces: item.surfaces ? [...item.surfaces] : [],
		};
	});

	const billingItems: AmbientBillingProposal[] = intent.procedures804n.map((proc, idx) => {
		const priceRub =
			typeof proc.priceRub === "number" && Number.isFinite(proc.priceRub) ? proc.priceRub : 0;
		const priceKopecks = rublesToKopecks(priceRub);
		return {
			id: `ambient-srv-${idx}-${proc.code804n || "item"}`,
			code: proc.code804n || "A16.07.001",
			title: proc.name || "Клиническая услуга",
			priceKopecks,
			priceRub: kopecksToRubles(priceKopecks),
			quantity: proc.quantity > 0 ? proc.quantity : 1,
			...(typeof proc.toothNumber === "number" ? { toothNumber: proc.toothNumber } : {}),
		};
	});

	const soapNotes = intent.soapNotes;
	const firstTooth = teethUpdates[0];
	const derivedDiagnosis =
		resolveNonEmpty(soapNotes.assessment) ??
		(firstTooth && (firstTooth.icd10Code || firstTooth.label)
			? `${firstTooth.icd10Code} ${firstTooth.label}`.trim()
			: undefined);

	const soapPatch: AmbientSoapPatch = {
		...(resolveNonEmpty(soapNotes.subjective)
			? { complaint: resolveNonEmpty(soapNotes.subjective) }
			: {}),
		...(resolveNonEmpty(soapNotes.objective)
			? { objectiveStatus: resolveNonEmpty(soapNotes.objective) }
			: {}),
		...(derivedDiagnosis ? { diagnosis: derivedDiagnosis } : {}),
		...(resolveNonEmpty(soapNotes.plan) ? { treatmentPlan: resolveNonEmpty(soapNotes.plan) } : {}),
		...(resolveNonEmpty(soapNotes.recommendations)
			? { recommendations: resolveNonEmpty(soapNotes.recommendations) }
			: {}),
	};

	const hasAnyData =
		teethUpdates.length > 0 ||
		billingItems.length > 0 ||
		Boolean(intent.anesthesia) ||
		Object.keys(soapPatch).length > 0;

	const finalSoapPatch: AmbientSoapPatch = hasAnyData
		? soapPatch
		: { complaint: transcript };

	const evidenceItems: AmbientEvidenceItemInput[] = [];
	const baseDurationMs = Math.max(1500, Math.min(45000, transcript.length * 65));
	let cursorMs = 0;

	const pushEvidence = (
		diaryField: string,
		quote: string,
		targetEntityType?: string | null,
		targetEntityId?: string | null,
		speakerRole: "doctor" | "patient" | "assistant" = "doctor",
	) => {
		const cleanQuote = quote.trim();
		if (!cleanQuote) return;
		const spanMs = Math.max(1200, Math.min(12000, cleanQuote.length * 55));
		const startMs = cursorMs;
		const endMs = Math.max(startMs, Math.min(baseDurationMs, startMs + spanMs));
		cursorMs = endMs;
		evidenceItems.push({
			diaryField,
			targetEntityType: targetEntityType ?? null,
			targetEntityId: targetEntityId ?? null,
			transcriptChunkId: `chunk-${evidenceItems.length + 1}`,
			speakerRole,
			quoteText: cleanQuote.slice(0, 950),
			startMs,
			endMs,
			confidence: 0.92,
		});
	};

	for (const tooth of teethUpdates) {
		pushEvidence(
			"odontogram",
			transcript,
			"tooth_states",
			String(tooth.toothNumber),
			"doctor",
		);
	}
	if (finalSoapPatch.complaint) {
		pushEvidence("complaint", finalSoapPatch.complaint, "visits", null, "patient");
	}
	if (finalSoapPatch.objectiveStatus) {
		pushEvidence("objectiveStatus", finalSoapPatch.objectiveStatus, "visits", null, "doctor");
	}
	if (finalSoapPatch.diagnosis) {
		pushEvidence("diagnosis", finalSoapPatch.diagnosis, "visits", null, "doctor");
	}
	if (finalSoapPatch.treatmentPlan) {
		pushEvidence("treatmentPlan", finalSoapPatch.treatmentPlan, "visits", null, "doctor");
	}
	if (billingItems.length > 0) {
		pushEvidence("billing", transcript, "treatment_items", billingItems[0]?.code ?? null, "doctor");
	}

	return {
		id: `ambient-prop-${Date.now()}`,
		transcript,
		summary: intent.summary,
		teethUpdates,
		soapPatch: finalSoapPatch,
		billingItems,
		...(intent.anesthesia
			? {
					anesthesiaLabel: `${intent.anesthesia.displayName || intent.anesthesia.tradeName} (${intent.anesthesia.volumeMl} мл)`,
				}
			: {}),
		evidenceItems,
	};
}

export interface ApplyAmbientProposalParams {
	readonly proposal: AmbientClinicalProposal;
	readonly patientId?: string | null | undefined;
	readonly visitId?: string | null | undefined;
	readonly updateVisitNoteField?: ((field: string, value: string) => void) | undefined;
	readonly setToothState?: ((code: string, state: VisitToothUiState) => void) | undefined;
}

export interface ApplyAmbientProposalResult {
	readonly teethCount: number;
	readonly soapFieldsCount: number;
	readonly servicesCount: number;
}

function mergeDiaryText(existing: string | undefined, addition: string | undefined): string | undefined {
	if (!addition) return undefined;
	const cleanAdd = addition.trim();
	if (!cleanAdd) return undefined;
	const cleanExisting = (existing || "").trim();
	if (!cleanExisting || cleanExisting.includes("активно не предъявляет")) return cleanAdd;
	if (cleanExisting.includes(cleanAdd)) return cleanExisting;
	return `${cleanExisting}\n${cleanAdd}`;
}

export function applyAmbientProposalToVisit(
	params: ApplyAmbientProposalParams,
): ApplyAmbientProposalResult {
	const { proposal, patientId, visitId, updateVisitNoteField, setToothState } = params;
	const visitStore = useVisitStore.getState();

	visitStore.pushVisitSnapshot("Голосовой приём DENTA");

	let soapFieldsCount = 0;
	const currentForm: VisitNoteForm = visitStore.visitNoteForm;
	const nextPatch: Partial<VisitNoteForm> = {};
	const soapEntries: Array<[keyof AmbientSoapPatch, string | undefined]> = [
		["complaint", proposal.soapPatch.complaint],
		["anamnesis", proposal.soapPatch.anamnesis],
		["objectiveStatus", proposal.soapPatch.objectiveStatus],
		["diagnosis", proposal.soapPatch.diagnosis],
		["treatmentPlan", proposal.soapPatch.treatmentPlan],
		["recommendations", proposal.soapPatch.recommendations],
	];

	for (const [field, incomingValue] of soapEntries) {
		const merged = mergeDiaryText(currentForm[field], incomingValue);
		if (merged) {
			nextPatch[field] = merged;
			updateVisitNoteField?.(field, merged);
			soapFieldsCount += 1;
		}
	}

	if (soapFieldsCount > 0) {
		visitStore.setVisitNoteForm((prev) => ({
			...prev,
			...nextPatch,
		}));
		emitClinicEvent("soap:apply-protocol", {
			...(patientId ? { patientId } : {}),
			...(visitId ? { visitId } : {}),
			...nextPatch,
		});
	}

	if (proposal.teethUpdates.length > 0) {
		const uiPatch: Record<string, VisitToothUiState> = {};
		const eventStates = proposal.teethUpdates.map((item) => {
			const code = String(item.toothNumber);
			uiPatch[code] = item.uiState;
			setToothState?.(code, item.uiState);
			visitStore.setVisitToothRecord(code, {
				toothNumber: item.toothNumber,
				state: item.uiState,
				diagnosis: item.label,
				diagnosisIcd10: item.icd10Code,
				surfaces: item.surfaces,
				updatedAt: new Date().toISOString(),
			});
			return {
				toothNumber: item.toothNumber,
				state: item.chartState,
				surfaces: item.surfaces,
			};
		});

		visitStore.setVisitToothStateByCode((prev) => ({ ...prev, ...uiPatch }));

		if (patientId) {
			const existing = loadStoredTeethData(patientId) || [];
			const byNumber = new Map<number, ToothData>();
			for (const entry of existing) {
				byNumber.set(entry.toothNumber, entry);
			}
			for (const item of proposal.teethUpdates) {
				const prevTooth = byNumber.get(item.toothNumber);
				byNumber.set(item.toothNumber, {
					...(prevTooth || {}),
					toothNumber: item.toothNumber,
					state: item.chartState,
					...(item.surfaces.length > 0 ? { surfaces: item.surfaces } : {}),
				});
			}
			saveStoredTeethData(patientId, Array.from(byNumber.values()), true);
		}

		emitClinicEvent("odontogram:update", {
			...(patientId ? { patientId } : {}),
			states: eventStates,
			teeth: eventStates,
		});
	}

	if (proposal.billingItems.length > 0) {
		const payloads: ToothClinicalServicePayload[] = proposal.billingItems.map((srv) => ({
			serviceCode: srv.code,
			code804n: srv.code,
			code: srv.code,
			title: srv.title,
			name: srv.title,
			priceKopecks: srv.priceKopecks,
			priceRub: srv.priceRub,
			price: srv.priceRub,
			quantity: srv.quantity,
			...(typeof srv.toothNumber === "number"
				? { toothNumber: srv.toothNumber, toothCode: String(srv.toothNumber) }
				: {}),
		}));

		for (const payload of payloads) {
			visitStore.addCompletedService(payload);
		}

		emitClinicEvent("billing:add-services-to-invoice", {
			...(patientId ? { patientId } : {}),
			services: payloads,
			items: payloads,
		});
	}

	useCopilotStore.getState().savePendingDictationDraft({
		...(patientId ? { patientId } : {}),
		...(Object.keys(nextPatch).length > 0 ? { soapPatch: nextPatch } : {}),
		...(proposal.teethUpdates.length > 0
			? {
					toothUpdates: proposal.teethUpdates.map((t) => ({
						toothNumber: t.toothNumber,
						status: t.chartState,
						surfaces: t.surfaces,
					})),
				}
			: {}),
		...(proposal.billingItems.length > 0
			? {
					billingServices: proposal.billingItems.map((b) => ({
						code: b.code,
						name: b.title,
						title: b.title,
						price: b.priceRub,
						priceRub: b.priceRub,
						priceKopecks: b.priceKopecks,
						...(typeof b.toothNumber === "number" ? { toothNumber: b.toothNumber } : {}),
					})),
				}
			: {}),
	});

	return {
		teethCount: proposal.teethUpdates.length,
		soapFieldsCount,
		servicesCount: proposal.billingItems.length,
	};
}
