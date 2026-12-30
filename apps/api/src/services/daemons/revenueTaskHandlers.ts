/**
 * revenueTaskHandlers.ts — PG18 TaskQueueService handlers for Revenue Autopilot & Telephony STT.
 *
 * All handlers execute OUTSIDE open DB transactions (`TaskQueueService` claims in a short TX
 * and invokes the handler unlocked), ensuring zero PG pool starvation on network I/O.
 */

import { and, desc, eq, gte } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	communicationEvents,
	communicationTasks,
	organizations,
	patients,
	uisCallSpeechTranscripts,
	users,
} from "../../db/schema.js";
import { combineAbortSignals } from "../../lib/outboundCircuitBreaker.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	AiQuotaExceededError,
} from "../../ai/privacy/index.js";
import { transcribeGeminiBatch } from "../../speech/geminiBatchTranscribe.js";
import { ReviewCollectionPlugin } from "../bots/plugins/ReviewCollectionPlugin.js";
import {
	enqueueMessage,
	isAutopilotMasterEnabled,
} from "../communications/dispatcher.js";
import { analyzeAndPersistCallIntelligence } from "../telephony/callIntelligenceAnalyzer.js";
import { processMissedCallRescue } from "../telephony/missedCallRescueEngine.js";
import { runAttributePaymentTask } from "../revenue/attribution/revenueAttributionEngine.js";
import { enqueueViaRevenueDispatchGate } from "../revenue/dispatch/revenueDispatchGate.js";
import { runGrowthLoopsTick } from "../revenue/growth/growthLoopsService.js";
import { dispatchGapFillerWave } from "../revenue/gapFiller/gapFillerWaveService.js";
import { runNoShowCascadeCheckpoint, type NoShowCheckpoint } from "../revenue/noShow/noShowCascadeService.js";
import {
	dispatchPostOpCareCheckIn,
} from "../revenue/reputation/postOpCareLoopService.js";
import { escalateUnacknowledgedNpsSla } from "../revenue/reputation/reputationShieldEngine.js";
import { sendPlanFollowUpMessage } from "../telegram/planCloser/planEscalationManager.js";
import { validateSsrfSafeRecordingUrl } from "../telephony/telephonySecurity.js";
import { TaskQueueService } from "../tasks/TaskQueueService.js";
import { resolveEffectiveSettings } from "../settings/clinicSettingsEngine.js";

const logger = createApiLogger("revenueTaskHandlers");
const MAX_RECORDING_BYTES = 25 * 1024 * 1024;

async function readResponseBufferWithLimit(
	resp: Response,
	maxBytes: number,
): Promise<Buffer | null> {
	const contentLen = Number.parseInt(resp.headers.get("content-length") ?? "", 10);
	if (Number.isFinite(contentLen) && contentLen > maxBytes) {
		return null;
	}
	const reader = resp.body?.getReader();
	if (!reader) {
		const buf = Buffer.from(await resp.arrayBuffer());
		return buf.byteLength <= maxBytes ? buf : null;
	}
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		if (value) {
			totalBytes += value.byteLength;
			if (totalBytes > maxBytes) {
				await reader.cancel().catch((err: unknown) => {
					logger.warn(
						{ err: safeLogError(err), maxBytes },
						"[revenueTaskHandlers] Failed to cancel oversized recording stream",
					);
				});
				return null;
			}
			chunks.push(value);
		}
	}
	return Buffer.concat(chunks);
}

let handlersRegistered = false;

function readStringField(obj: Record<string, unknown>, key: string): string | null {
	const val = obj[key];
	return typeof val === "string" && val.trim().length > 0 ? val.trim() : null;
}

export function registerRevenueTaskHandlers(): void {
	if (handlersRegistered) return;
	handlersRegistered = true;

	TaskQueueService.registerHandler("revenue.plan_followup_candidate", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) return { skipped: "invalid_payload" };
		const planId = readStringField(job.payload, "planId");
		if (!planId) return { skipped: "missing_plan_id" };
		if (!(await isAutopilotMasterEnabled(orgId))) return { skipped: "autopilot_disabled" };
		return sendPlanFollowUpMessage({ organizationId: orgId, planId });
	});

	TaskQueueService.registerHandler("revenue.nps_prompt_dispatch", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) return { skipped: "invalid_payload" };
		const appointmentId = readStringField(job.payload, "appointmentId");
		if (!appointmentId) return { skipped: "missing_appointment_id" };
		if (!(await isAutopilotMasterEnabled(orgId))) return { skipped: "autopilot_disabled" };
		const npsSettings = await resolveEffectiveSettings(orgId, {
			keys: ["autopilot.nps.enabled"],
		});
		if (npsSettings["autopilot.nps.enabled"]?.value === false) {
			return { skipped: "nps_disabled" };
		}

		const ctx = await withTenantReadCtx(orgId, async (tx) => {
			const [appt] = await tx
				.select({
					id: appointments.id,
					status: appointments.status,
					patientId: appointments.patientId,
					doctorUserId: appointments.doctorUserId,
				})
				.from(appointments)
				.where(and(eq(appointments.organizationId, orgId), eq(appointments.id, appointmentId)))
				.limit(1);
			const [orgRow] = await tx
				.select({ name: organizations.name })
				.from(organizations)
				.where(eq(organizations.id, orgId))
				.limit(1);
			if (!appt || appt.status !== "completed" || !appt.patientId) return null;

			const [patientRow] = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(and(eq(patients.organizationId, orgId), eq(patients.id, appt.patientId)))
				.limit(1);
			const [doctorRow] = appt.doctorUserId
				? await tx
						.select({ fullName: users.fullName })
						.from(users)
						.where(and(eq(users.organizationId, orgId), eq(users.id, appt.doctorUserId)))
						.limit(1)
				: [];
			if (!patientRow) return null;
			return {
				patientId: patientRow.id,
				clinicName: orgRow?.name?.trim() || "наша клиника",
				doctorName: doctorRow?.fullName ?? undefined,
			};
		});

		if (!ctx) return { skipped: "appointment_not_eligible" };

		const invite = ReviewCollectionPlugin.createCompletedVisitReviewInvitation(
			ctx.clinicName,
			ctx.doctorName,
		);
		const replyMarkup = invite.keyboard
			? {
					inline_keyboard: invite.keyboard.buttons.map((row) =>
						row.map((btn) => ({
							text: btn.text,
							...(btn.callbackData ? { callback_data: btn.callbackData } : {}),
							...(btn.url ? { url: btn.url } : {}),
						})),
					),
				}
			: undefined;

		return enqueueViaRevenueDispatchGate({
			organizationId: orgId,
			patientId: ctx.patientId,
			requestedChannel: "auto",
			intent: "post_visit_instruction",
			scope: "service",
			priorityTier: "P2",
			body: invite.text,
			...(replyMarkup ? { replyMarkup } : {}),
			dedupeKey: `nps_prompt:${orgId}:${appointmentId}`,
			attributionKind: "nps_prompt",
			attributionEntityId: appointmentId,
			allowUnconfiguredChannelFallback: true,
		});
	});

	TaskQueueService.registerHandler("revenue.gap_filler_wave", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) return { skipped: "invalid_payload" };
		const offerId = readStringField(job.payload, "offerId");
		const appointmentId = readStringField(job.payload, "appointmentId");
		if (!offerId && !appointmentId) return { skipped: "missing_appointment_id" };
		if (!(await isAutopilotMasterEnabled(orgId))) return { skipped: "autopilot_disabled" };

		return dispatchGapFillerWave({
			organizationId: orgId,
			...(offerId ? { offerId } : {}),
			...(appointmentId ? { sourceAppointmentId: appointmentId } : {}),
		});
	});

	TaskQueueService.registerHandler("gap_filler.dispatch_wave", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) return { skipped: "invalid_payload" };
		const offerId = readStringField(job.payload, "offerId");
		const sourceAppointmentId = readStringField(job.payload, "appointmentId");
		if (!offerId && !sourceAppointmentId) return { skipped: "missing_offer_id" };
		if (!(await isAutopilotMasterEnabled(orgId))) return { skipped: "autopilot_disabled" };

		return dispatchGapFillerWave({
			organizationId: orgId,
			...(offerId ? { offerId } : {}),
			...(sourceAppointmentId ? { sourceAppointmentId } : {}),
		});
	});

	TaskQueueService.registerHandler("revenue.nps_sla_escalation", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) return { skipped: "invalid_payload" };
		const npsId = readStringField(job.payload, "npsId");
		if (!npsId) return { skipped: "missing_nps_id" };
		return escalateUnacknowledgedNpsSla(orgId, npsId);
	});

	TaskQueueService.registerHandler("revenue.noshow_cascade_check", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) return { skipped: "invalid_payload" };
		const appointmentId = readStringField(job.payload, "appointmentId");
		const checkpointRaw = readStringField(job.payload, "checkpoint");
		if (!appointmentId) return { skipped: "missing_appointment_id" };
		const checkpoint: NoShowCheckpoint =
			checkpointRaw === "T-48h" || checkpointRaw === "T-3h"
				? checkpointRaw
				: "T-24h";
		return runNoShowCascadeCheckpoint({
			organizationId: orgId,
			appointmentId,
			checkpoint,
		});
	});

	TaskQueueService.registerHandler("post_op.care_d1", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) return { skipped: "invalid_payload" };
		const appointmentId = readStringField(job.payload, "appointmentId");
		const patientId = readStringField(job.payload, "patientId");
		if (!appointmentId || !patientId) return { skipped: "missing_ids" };
		return dispatchPostOpCareCheckIn({
			organizationId: orgId,
			appointmentId,
			patientId,
			stage: "d1",
		});
	});

	TaskQueueService.registerHandler("post_op.suture_d7", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) return { skipped: "invalid_payload" };
		const appointmentId = readStringField(job.payload, "appointmentId");
		const patientId = readStringField(job.payload, "patientId");
		if (!appointmentId || !patientId) return { skipped: "missing_ids" };
		return dispatchPostOpCareCheckIn({
			organizationId: orgId,
			appointmentId,
			patientId,
			stage: "d7",
		});
	});

	TaskQueueService.registerHandler("revenue.missed_call_intercept", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) return { skipped: "invalid_payload" };
		if (!(await isAutopilotMasterEnabled(orgId))) return { skipped: "autopilot_disabled" };

		const taskId = readStringField(job.payload, "taskId");
		const patientId = readStringField(job.payload, "patientId");
		const callerPhone = readStringField(job.payload, "callerPhone");
		const clinicId = readStringField(job.payload, "clinicId");
		const callId = readStringField(job.payload, "callId") ?? taskId ?? callerPhone;
		if (!callId) return { skipped: "missing_call_identifier" };
		if (!callerPhone && !patientId) return { skipped: "no_recipient" };

		return processMissedCallRescue({
			organizationId: orgId,
			clinicId,
			missedCallId: callId,
			phone: callerPhone ?? "",
			patientId,
		});
	});

	TaskQueueService.registerHandler("telephony.transcribe_recording", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) return { skipped: "invalid_payload" };
		const callId = readStringField(job.payload, "callId");
		const recordingUrl = readStringField(job.payload, "recordingUrl");
		const callerPhone = readStringField(job.payload, "callerPhone") ?? "";
		const communicationEventId = readStringField(job.payload, "communicationEventId");
		const clinicId = readStringField(job.payload, "clinicId");
		const patientId = readStringField(job.payload, "patientId");
		const nativeTranscript = readStringField(job.payload, "fullTranscript");
		const durationSecondsRaw = job.payload.durationSeconds;
		const durationSeconds =
			typeof durationSecondsRaw === "number" && Number.isFinite(durationSecondsRaw)
				? Math.max(0, Math.round(durationSecondsRaw))
				: 0;

		if (!callId || (!recordingUrl && !nativeTranscript)) {
			return { skipped: "missing_recording_or_call_id" };
		}

		// If caller supplied communicationEventId, run full 4-step Pre-STT + Streaming + AiPrivacySession CallIntelligence pipeline
		let resolvedEventId = communicationEventId;
		if (!resolvedEventId) {
			resolvedEventId = await withTenantReadCtx(orgId, async (tx) => {
				const [ev] = await tx
					.select({ id: communicationEvents.id })
					.from(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, orgId),
							eq(communicationEvents.providerCallId, callId),
						),
					)
					.limit(1);
				return ev?.id ?? null;
			});
		}

		if (resolvedEventId) {
			const outcome = await analyzeAndPersistCallIntelligence({
				organizationId: orgId,
				clinicId,
				communicationEventId: resolvedEventId,
				callId,
				phoneE164: callerPhone,
				patientId,
				durationSeconds,
				recordingUrl,
				nativeTranscript,
			});
			return {
				transcribed:
					outcome.sttStatus === "transcribed_gemini" ||
					outcome.sttStatus === "transcribed_native",
				callId,
				...outcome,
			};
		}

		if (!recordingUrl) {
			return { skipped: "missing_recording_url" };
		}

		const ssrf = await validateSsrfSafeRecordingUrl(recordingUrl);
		if (!ssrf.valid) {
			logger.warn({ orgId, callId, err: ssrf.error }, "[telephony.transcribe_recording] SSRF blocked URL");
			return { skipped: "ssrf_blocked" };
		}

		// Скачивание аудио и вызов STT строго ВНЕ транзакции PG18
		const { signal, cleanup } = combineAbortSignals(25_000);
		let audioBuffer: Buffer | null;
		let contentType: string;
		try {
			const resp = await fetch(recordingUrl, { signal });
			if (!resp.ok) {
				throw new Error(`Recording fetch failed with HTTP ${resp.status}`);
			}
			audioBuffer = await readResponseBufferWithLimit(resp, MAX_RECORDING_BYTES);
			contentType = resp.headers.get("content-type")?.split(";")[0]?.trim() || "audio/mpeg";
		} finally {
			cleanup();
		}
		if (!audioBuffer) {
			logger.warn({ orgId, callId }, "[telephony.transcribe_recording] Recording exceeds 25MB limit");
			return { skipped: "recording_too_large" };
		}
		if (audioBuffer.byteLength === 0) {
			return { skipped: "empty_audio" };
		}
		let sttResult: Awaited<ReturnType<typeof transcribeGeminiBatch>>;
		try {
			sttResult = await transcribeGeminiBatch({
				audio: audioBuffer,
				mimeType: contentType,
				language: "ru",
				diarization: true,
				organizationId: orgId,
			});
		} catch (sttErr: unknown) {
			if (
				sttErr instanceof AiPrivacyBlockedError ||
				sttErr instanceof AiQuotaExceededError ||
				sttErr instanceof AiByokKeyRequiredError
			) {
				logger.warn(
					{ orgId, callId, code: sttErr.code },
					"[telephony.transcribe_recording] Blocked by 152-FZ / AI quota policy",
				);
				return { skipped: sttErr.code };
			}
			throw sttErr;
		}

		const transcriptText = sttResult.text.trim();
		if (!transcriptText) {
			return { skipped: "empty_transcript" };
		}

		await withTenantWriteCtx(orgId, async (tx) => {
			const [existing] = await tx
				.select({ id: uisCallSpeechTranscripts.id })
				.from(uisCallSpeechTranscripts)
				.where(
					and(
						eq(uisCallSpeechTranscripts.organizationId, orgId),
						eq(uisCallSpeechTranscripts.callId, callId),
					),
				)
				.orderBy(desc(uisCallSpeechTranscripts.createdAt))
				.limit(1);

			if (existing) {
				await tx
					.update(uisCallSpeechTranscripts)
					.set({
						transcript: transcriptText,
						...(durationSeconds > 0 ? { durationSeconds } : {}),
						...(callerPhone ? { patientPhone: callerPhone } : {}),
					})
					.where(
						and(
							eq(uisCallSpeechTranscripts.id, existing.id),
							eq(uisCallSpeechTranscripts.organizationId, orgId),
						),
					);
				return;
			}

			await tx.insert(uisCallSpeechTranscripts).values({
				organizationId: orgId,
				callId,
				patientPhone: callerPhone || null,
				durationSeconds,
				transcript: transcriptText,
			});
		});

		logger.info(
			{ orgId, callId, length: transcriptText.length },
			"[telephony.transcribe_recording] Transcribed call recording",
		);
		return { transcribed: true, callId, length: transcriptText.length };
	});

	TaskQueueService.registerHandler("revenue.attribute_payment", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) return { skipped: "invalid_payload" };
		const paymentId = readStringField(job.payload, "paymentId");
		if (!paymentId) return { skipped: "missing_payment_id" };
		return withTenantWriteCtx(orgId, (tx) =>
			runAttributePaymentTask(tx, orgId, paymentId),
		);
	});

	TaskQueueService.registerHandler("revenue.growth_loops_tick", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId) return { skipped: "missing_org_id" };
		return runGrowthLoopsTick(orgId);
	});
}
