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
	communicationTasks,
	organizations,
	patients,
	uisCallSpeechTranscripts,
	users,
} from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { transcribeGeminiBatch } from "../../speech/geminiBatchTranscribe.js";
import { ReviewCollectionPlugin } from "../bots/plugins/ReviewCollectionPlugin.js";
import {
	enqueueMessage,
	isAutopilotMasterEnabled,
} from "../communications/dispatcher.js";
import { sendPlanFollowUpMessage } from "../telegram/planCloser/planEscalationManager.js";
import { validateSsrfSafeRecordingUrl } from "../telephony/telephonySecurity.js";
import { TaskQueueService } from "../tasks/TaskQueueService.js";
import { triggerSmartGapFiller } from "./smartGapFillerService.js";

const logger = createApiLogger("revenueTaskHandlers");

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

		const ctx = await withTenantReadCtx(orgId, async (tx) => {
			const [[appt], [orgRow]] = await Promise.all([
				tx
					.select({
						id: appointments.id,
						status: appointments.status,
						patientId: appointments.patientId,
						doctorUserId: appointments.doctorUserId,
					})
					.from(appointments)
					.where(and(eq(appointments.organizationId, orgId), eq(appointments.id, appointmentId)))
					.limit(1),
				tx
					.select({ name: organizations.name })
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.limit(1),
			]);
			if (!appt || appt.status !== "completed" || !appt.patientId) return null;

			const [[patientRow], [doctorRow]] = await Promise.all([
				tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.organizationId, orgId), eq(patients.id, appt.patientId)))
					.limit(1),
				appt.doctorUserId
					? tx
							.select({ fullName: users.fullName })
							.from(users)
							.where(and(eq(users.organizationId, orgId), eq(users.id, appt.doctorUserId)))
							.limit(1)
					: Promise.resolve([]),
			]);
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

		return enqueueMessage({
			organizationId: orgId,
			patientId: ctx.patientId,
			channel: "telegram",
			intent: "post_visit_instruction",
			scope: "service",
			body: invite.text,
			...(replyMarkup ? { replyMarkup } : {}),
			dedupeKey: `nps_prompt:${orgId}:${appointmentId}`,
		});
	});

	TaskQueueService.registerHandler("revenue.gap_filler_wave", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) return { skipped: "invalid_payload" };
		const appointmentId = readStringField(job.payload, "appointmentId");
		if (!appointmentId) return { skipped: "missing_appointment_id" };
		if (!(await isAutopilotMasterEnabled(orgId))) return { skipped: "autopilot_disabled" };

		const alert = await triggerSmartGapFiller(appointmentId, { organizationId: orgId });
		if (!alert || alert.candidates.length === 0) {
			return { candidatesCount: 0 };
		}

		let enqueuedCount = 0;
		for (const candidate of alert.candidates.slice(0, 3)) {
			const res = await enqueueMessage({
				organizationId: orgId,
				patientId: candidate.patientId,
				channel: "telegram",
				intent: "appointment_confirmation",
				scope: "service",
				body: candidate.draftMessage,
				dedupeKey: `gap_filler:${orgId}:${appointmentId}:${candidate.patientId}`,
			});
			if (res.ok && !res.duplicate) enqueuedCount += 1;
		}
		return { candidatesCount: alert.candidates.length, enqueuedCount };
	});

	TaskQueueService.registerHandler("revenue.missed_call_intercept", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) return { skipped: "invalid_payload" };
		if (!(await isAutopilotMasterEnabled(orgId))) return { skipped: "autopilot_disabled" };

		const taskId = readStringField(job.payload, "taskId");
		const patientId = readStringField(job.payload, "patientId");
		const callerPhone = readStringField(job.payload, "callerPhone");
		const callId = readStringField(job.payload, "callId") ?? taskId ?? callerPhone;
		if (!callId) return { skipped: "missing_call_identifier" };

		const state = await withTenantReadCtx(orgId, async (tx) => {
			const [orgRow] = await tx
				.select({ name: organizations.name })
				.from(organizations)
				.where(eq(organizations.id, orgId))
				.limit(1);

			let taskStillPending = true;
			if (taskId) {
				const [task] = await tx
					.select({ status: communicationTasks.status })
					.from(communicationTasks)
					.where(and(eq(communicationTasks.organizationId, orgId), eq(communicationTasks.id, taskId)))
					.limit(1);
				if (task && task.status !== "needs_call" && task.status !== "scheduled" && task.status !== "queued") {
					taskStillPending = false;
				}
			}

			let hasRecentFutureBooking = false;
			if (patientId) {
				const [appt] = await tx
					.select({ id: appointments.id })
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, orgId),
							eq(appointments.patientId, patientId),
							gte(appointments.startsAt, new Date()),
						),
					)
					.limit(1);
				if (appt) hasRecentFutureBooking = true;
			}

			return {
				clinicName: orgRow?.name?.trim() || "клинику",
				taskStillPending,
				hasRecentFutureBooking,
			};
		});

		if (!state.taskStillPending || state.hasRecentFutureBooking) {
			return { skipped: "already_handled" };
		}

		if (!patientId && !callerPhone) {
			return { skipped: "no_recipient" };
		}

		const body = `Здравствуйте! Вы только что звонили в ${state.clinicName}, но мы не успели взять трубку. Напишите, пожалуйста, удобное время для перезвона или записи на приём.`;
		return enqueueMessage({
			organizationId: orgId,
			patientId,
			channel: patientId ? "telegram" : "sms",
			...(!patientId && callerPhone ? { recipientAddress: callerPhone } : {}),
			intent: "appointment_confirmation",
			scope: "service",
			body,
			dedupeKey: `missed_call_intercept:${orgId}:${callId}`,
		});
	});

	TaskQueueService.registerHandler("telephony.transcribe_recording", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) return { skipped: "invalid_payload" };
		const callId = readStringField(job.payload, "callId");
		const recordingUrl = readStringField(job.payload, "recordingUrl");
		const callerPhone = readStringField(job.payload, "callerPhone");
		const durationSecondsRaw = job.payload.durationSeconds;
		const durationSeconds =
			typeof durationSecondsRaw === "number" && Number.isFinite(durationSecondsRaw)
				? Math.max(0, Math.round(durationSecondsRaw))
				: null;

		if (!callId || !recordingUrl) {
			return { skipped: "missing_recording_or_call_id" };
		}

		const ssrf = await validateSsrfSafeRecordingUrl(recordingUrl);
		if (!ssrf.valid) {
			logger.warn({ orgId, callId, err: ssrf.error }, "[telephony.transcribe_recording] SSRF blocked URL");
			return { skipped: "ssrf_blocked" };
		}

		// Скачивание аудио и вызов STT строго ВНЕ транзакции PG18
		const resp = await fetch(recordingUrl, { signal: AbortSignal.timeout(25_000) });
		if (!resp.ok) {
			throw new Error(`Recording fetch failed with HTTP ${resp.status}`);
		}
		const audioBuffer = Buffer.from(await resp.arrayBuffer());
		if (audioBuffer.byteLength === 0) {
			return { skipped: "empty_audio" };
		}

		const contentType = resp.headers.get("content-type")?.split(";")[0]?.trim() || "audio/mpeg";
		const sttResult = await transcribeGeminiBatch({
			audio: audioBuffer,
			mimeType: contentType,
			language: "ru",
			diarization: true,
		});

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
						...(durationSeconds !== null ? { durationSeconds } : {}),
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
				patientPhone: callerPhone,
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
}
