import { and, desc, eq, gte, inArray, ne, or, sql } from "drizzle-orm";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	appointments,
	clinics,
	clinicSettingsV2,
	communicationEvents,
	communicationTasks,
	organizations,
	patients,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { enqueueMessage } from "../communications/dispatcher.js";
import { enqueueViaRevenueDispatchGate } from "../revenue/dispatch/revenueDispatchGate.js";
import { DEFAULT_CLINIC_TIME_ZONE, clinicTimeZone } from "../reports/managerReports/timezone.js";
import { normalizePhoneNumber } from "./telephonySecurity.js";

const rescueLogger = createApiLogger("missedCallRescueEngine");

const COOLDOWN_HOURS = 12;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface MissedCallRescueInput {
	readonly organizationId: string;
	readonly clinicId?: string | null | undefined;
	readonly missedCallId?: string | null | undefined;
	readonly phone: string;
	readonly patientId?: string | null | undefined;
	readonly missedAt?: Date | undefined;
	readonly now?: Date | undefined;
	readonly onlineBookingUrl?: string | undefined;
}

export interface MissedCallRescueResult {
	readonly status: "enqueued" | "skipped";
	readonly reason?: string | undefined;
	readonly channel?: string | undefined;
	readonly isAfterHours: boolean;
	readonly outboxMessageId?: string | null | undefined;
}

function resolveClinicHourInZone(now: Date, timeZone: string): number {
	try {
		const parts = new Intl.DateTimeFormat("en-GB", {
			timeZone,
			hour: "2-digit",
			hour12: false,
		}).formatToParts(now);
		const hourStr = parts.find((p) => p.type === "hour")?.value ?? "12";
		const h = Number(hourStr);
		return Number.isFinite(h) ? h % 24 : 12;
	} catch {
		return now.getUTCHours();
	}
}

function normalizePhoneTail(raw: string): string {
	const digits = normalizePhoneNumber(raw).cleanDigits.replace(/\D/g, "");
	return digits.length >= 10 ? digits.slice(-10) : digits;
}

export async function processMissedCallRescue(
	input: MissedCallRescueInput,
): Promise<MissedCallRescueResult> {
	const now = input.now ?? new Date();
	const missedAt = input.missedAt ?? new Date(now.getTime() - 60_000);
	const phoneTail = normalizePhoneTail(input.phone);

	try {
		const check = await withTenantReadCtx(input.organizationId, async (tx) => {
			const [orgRow] = await tx
				.select({
					name: organizations.name,
				})
				.from(organizations)
				.where(eq(organizations.id, input.organizationId))
				.limit(1);

			let clinicName = orgRow?.name?.trim() || "Клиника";
			const timezone =
				(await clinicTimeZone(input.organizationId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
			if (input.clinicId) {
				const [clinicRow] = await tx
					.select({ name: clinics.name })
					.from(clinics)
					.where(
						and(
							eq(clinics.id, input.clinicId),
							eq(clinics.organizationId, input.organizationId),
						),
					)
					.limit(1);
				if (clinicRow?.name?.trim()) {
					clinicName = clinicRow.name.trim();
				}
			}

			const hour = resolveClinicHourInZone(now, timezone);
			const isAfterHours = hour < 9 || hour >= 21;

			// 1. Outbound callback check since missed call
			const recentOutboundCalls = await tx
				.select({
					id: communicationEvents.id,
					callerPhone: communicationEvents.callerPhone,
					patientId: communicationEvents.patientId,
				})
				.from(communicationEvents)
				.where(
					and(
						eq(communicationEvents.organizationId, input.organizationId),
						eq(communicationEvents.channel, "phone"),
						eq(communicationEvents.direction, "outbound"),
						gte(communicationEvents.createdAt, missedAt),
					),
				)
				.orderBy(desc(communicationEvents.createdAt))
				.limit(30);

			const hasOutboundCallback = recentOutboundCalls.some((call) => {
				if (input.patientId && call.patientId === input.patientId) return true;
				const tail = normalizePhoneTail(call.callerPhone ?? "");
				return Boolean(phoneTail && tail && tail === phoneTail);
			});
			if (hasOutboundCallback) {
				return {
					skipReason: "outbound_callback_completed" as const,
					isAfterHours,
				};
			}

			// 2. Resolve patient if needed
			let resolvedPatientId = input.patientId ?? null;
			if (!resolvedPatientId && phoneTail) {
				const [matchedPatient] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, input.organizationId),
							sql`regexp_replace(coalesce(${patients.phone}, ''), '\\D', '', 'g') LIKE '%' || ${phoneTail}`,
						),
					)
					.limit(1);
				resolvedPatientId = matchedPatient?.id ?? null;
			}

			// 3. Future appointment / handled task check
			if (resolvedPatientId) {
				const [futureAppt] = await tx
					.select({ id: appointments.id })
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, input.organizationId),
							eq(appointments.patientId, resolvedPatientId),
							gte(appointments.startsAt, now),
							ne(appointments.status, "cancelled"),
							ne(appointments.status, "no_show"),
						),
					)
					.limit(1);
				if (futureAppt) {
					return {
						skipReason: "future_appointment_exists" as const,
						isAfterHours,
					};
				}

				const [completedTask] = await tx
					.select({ id: communicationTasks.id })
					.from(communicationTasks)
					.where(
						and(
							eq(communicationTasks.organizationId, input.organizationId),
							eq(communicationTasks.patientId, resolvedPatientId),
							inArray(communicationTasks.status, ["completed"]),
							gte(communicationTasks.createdAt, missedAt),
						),
					)
					.limit(1);
				if (completedTask) {
					return {
						skipReason: "communication_task_completed" as const,
						isAfterHours,
					};
				}
			}

			// 4. 12-hour per-phone cooldown
			const cooldownSince = new Date(now.getTime() - COOLDOWN_HOURS * 3600_000);
			if (phoneTail) {
				const [recentRescue] = await tx
					.select({ id: communicationEvents.id })
					.from(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, input.organizationId),
							eq(communicationEvents.direction, "outbound"),
							gte(communicationEvents.createdAt, cooldownSince),
							sql`${communicationEvents.idempotencyKey} LIKE 'missed_call_rescue:%'`,
							or(
								sql`regexp_replace(coalesce(${communicationEvents.callerPhone}, ''), '\\D', '', 'g') LIKE '%' || ${phoneTail}`,
								resolvedPatientId
									? eq(communicationEvents.patientId, resolvedPatientId)
									: sql`false`,
							),
						),
					)
					.limit(1);
				if (recentRescue) {
					return {
						skipReason: "cooldown_12h" as const,
						isAfterHours,
					};
				}
			}

			// 5. Online booking URL + WA flag
			let bookingUrl = input.onlineBookingUrl?.trim() || "";
			if (!bookingUrl) {
				const [bookingSetting] = await tx
					.select({ valueJson: clinicSettingsV2.valueJson })
					.from(clinicSettingsV2)
					.where(
						and(
							eq(clinicSettingsV2.organizationId, input.organizationId),
							eq(clinicSettingsV2.settingKey, "portal.onlineBookingUrl"),
						),
					)
					.limit(1);
				if (typeof bookingSetting?.valueJson === "string" && bookingSetting.valueJson.trim()) {
					bookingUrl = bookingSetting.valueJson.trim();
				}
			}

			const [waSetting] = await tx
				.select({ valueJson: clinicSettingsV2.valueJson })
				.from(clinicSettingsV2)
				.where(
					and(
						eq(clinicSettingsV2.organizationId, input.organizationId),
						eq(clinicSettingsV2.settingKey, "integrations.whatsapp.enabled"),
					),
				)
				.limit(1);

			return {
				skipReason: null,
				isAfterHours,
				clinicName,
				resolvedPatientId,
				bookingUrl,
				whatsappEnabled: waSetting?.valueJson === true,
			};
		});

		if (check.skipReason) {
			return {
				status: "skipped",
				reason: check.skipReason,
				isAfterHours: check.isAfterHours,
			};
		}

		const bookingSuffix = check.bookingUrl
			? ` Записаться онлайн: ${check.bookingUrl}`
			: " Напишите удобное время в ответ, и мы подберём визит.";
		const bodyText = check.isAfterHours
			? `Здравствуйте! Вы звонили в клинику «${check.clinicName}» в нерабочее время — сейчас администраторы уже не на смене, но мы обязательно перезвоним утром.${bookingSuffix}`
			: `Здравствуйте! Вы звонили в клинику «${check.clinicName}», мы не успели ответить сразу. Администратор перезвонит в ближайшее время.${bookingSuffix}`;

		const dedupeKey = `missed_call_rescue:${input.missedCallId ?? `${phoneTail || input.phone}:${Math.floor(missedAt.getTime() / 60_000)}`}`;
		const attributionEntityId =
			input.missedCallId && UUID_RE.test(input.missedCallId) ? input.missedCallId : null;

		if (check.resolvedPatientId) {
			const gated = await enqueueViaRevenueDispatchGate({
				organizationId: input.organizationId,
				clinicId: input.clinicId ?? null,
				patientId: check.resolvedPatientId,
				requestedChannel: "auto",
				recipientAddress: input.phone,
				intent: "appointment_confirmation",
				scope: "service",
				priorityTier: "P0",
				body: bodyText,
				fallbackSmsBody: bodyText,
				dedupeKey,
				attributionKind: "missed_call_rescue",
				attributionEntityId,
				allowUnconfiguredChannelFallback: true,
				now,
			});

			if (!gated.ok) {
				return {
					status: "skipped",
					reason: gated.blockedReason,
					isAfterHours: check.isAfterHours,
				};
			}

			return {
				status: "enqueued",
				channel: gated.channel,
				isAfterHours: check.isAfterHours,
				outboxMessageId: gated.outboxId,
			};
		}

		// Unknown number (new lead): WhatsApp -> SMS
		const primaryChannel: "whatsapp" | "sms" = check.whatsappEnabled ? "whatsapp" : "sms";
		const primaryResult = await enqueueMessage({
			organizationId: input.organizationId,
			clinicId: input.clinicId ?? null,
			patientId: null,
			channel: primaryChannel,
			intent: "appointment_confirmation",
			scope: "service",
			priorityTier: "P0",
			recipientAddress: input.phone,
			body: bodyText,
			fallbackSmsBody: bodyText,
			dedupeKey,
			attributionKind: "missed_call_rescue",
			attributionEntityId,
		});

		if (!primaryResult.ok && primaryChannel === "whatsapp") {
			const smsResult = await enqueueMessage({
				organizationId: input.organizationId,
				clinicId: input.clinicId ?? null,
				patientId: null,
				channel: "sms",
				intent: "appointment_confirmation",
				scope: "service",
				priorityTier: "P0",
				recipientAddress: input.phone,
				body: bodyText,
				dedupeKey: `${dedupeKey}:sms`,
				attributionKind: "missed_call_rescue",
				attributionEntityId,
			});
			if (!smsResult.ok) {
				return {
					status: "skipped",
					reason: smsResult.reason,
					isAfterHours: check.isAfterHours,
				};
			}
			return {
				status: "enqueued",
				channel: "sms",
				isAfterHours: check.isAfterHours,
				outboxMessageId: smsResult.outboxId,
			};
		}

		if (!primaryResult.ok) {
			return {
				status: "skipped",
				reason: primaryResult.reason,
				isAfterHours: check.isAfterHours,
			};
		}

		return {
			status: "enqueued",
			channel: primaryChannel,
			isAfterHours: check.isAfterHours,
			outboxMessageId: primaryResult.outboxId,
		};
	} catch (err) {
		rescueLogger.warn(
			{
				err: safeLogError(err),
				organizationId: input.organizationId,
				missedCallId: input.missedCallId,
			},
			"[processMissedCallRescue] Failed to process missed call rescue",
		);
		throw err;
	}
}
