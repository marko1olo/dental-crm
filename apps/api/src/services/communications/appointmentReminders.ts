import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { and, asc, eq, gte, inArray, like, lte, or, sql } from "drizzle-orm";
import { buildContactablePatientWhereClause } from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import {
	type TenantDb,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../../db/rls.js";
import { withCrossTenantInfra } from "../../security/publicTokenResolver.js";
import {
	appointments,
	chairs,
	clinics,
	communicationOutbox,
	communicationSettings,
	communicationTemplates,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { issueAppointmentActionLinks } from "./appointmentActionLinks.js";
import type { CommunicationChannelCode } from "./channelRouter.js";
import { loadConsentsByPatient } from "./consentLoader.js";
import { type ConsentRecord, decideConsent } from "./deliveryPolicy.js";
import {
	enqueueMessage,
	parseLeadHours,
	resolveCommunicationSettings,
	resolveRecipientAddress,
} from "./dispatcher.js";
import { renderTemplate } from "./templateEngine/templateRenderer.js";

const remindersLogger = createApiLogger("appointmentReminders");
const REMINDABLE_STATUSES = ["planned", "confirmed"] as const;
type ReminderSkipReason = "no_channel" | "no_template_data";

type ReminderSkip = {
	readonly patientName: string;
	readonly reason: ReminderSkipReason;
	readonly appointmentAt: string;
};

const MAX_NAMED_REMINDER_SKIPS = 20;

export type ReminderScheduleReport = {
	readonly organizations: number;
	readonly examined: number;
	readonly queued: number;
	readonly alreadyQueued: number;
	readonly skippedNoChannel: number;
	readonly skippedNoTemplateData: number;
	readonly skipped: readonly ReminderSkip[];
	readonly problems: string[];
};

export function addressableName(fullName: string): string {
	const parts = fullName.trim().split(/\s+/).filter(Boolean);
	if (parts.length >= 3) return `${parts[1]} ${parts[2]}`;
	if (parts.length === 2) return parts[1] ?? fullName.trim();
	return fullName.trim();
}

export function shortDoctorName(fullName: string): string {
	const parts = fullName.trim().split(/\s+/).filter(Boolean);
	const surname = parts[0];
	if (!surname) return fullName.trim();
	const initials = parts
		.slice(1, 3)
		.map((part) => `${part.charAt(0).toUpperCase()}.`)
		.join(" ");
	return initials ? `${surname} ${initials}` : surname;
}

export function buildAppointmentReminderDedupeKey(
	appointmentId: string,
	leadHours: number,
	startsAt: Date,
): string {
	const epochMinutes = Math.floor(startsAt.getTime() / 60_000);
	return `reminder:${appointmentId}:${leadHours}:${epochMinutes}`;
}

function formatInTimeZone(
	date: Date,
	timeZone: string,
	options: Intl.DateTimeFormatOptions,
): string {
	const safeZone = resolveClinicTimeZone(timeZone);
	try {
		return new Intl.DateTimeFormat("ru-RU", { ...options, timeZone: safeZone }).format(
			date,
		);
	} catch (err: unknown) {
		remindersLogger.debug(
			{ err: safeLogError(err), timeZone },
			"Invalid reminder timeZone, falling back to default clinic timezone",
		);
		return new Intl.DateTimeFormat("ru-RU", {
			...options,
			timeZone: resolveClinicTimeZone(undefined),
		}).format(date);
	}
}

function logStructured(
	level: "info" | "warn" | "error",
	data: Record<string, unknown>,
	msg: string,
) {
	if (level === "error") {
		remindersLogger.error(data, msg);
	} else if (level === "warn") {
		remindersLogger.warn(data, msg);
	} else {
		remindersLogger.info(data, msg);
	}
}

export async function invalidateAppointmentReminders(
	organizationId: string,
	appointmentId: string,
	reason: string,
	tx?: TenantDb,
): Promise<number> {
	const run = (tenantTx: TenantDb) =>
		tenantTx
			.delete(communicationOutbox)
			.where(
				and(
					eq(communicationOutbox.organizationId, organizationId),
					eq(communicationOutbox.status, "queued"),
					like(communicationOutbox.dedupeKey, `reminder:${appointmentId}:%`),
				),
			)
			.returning({ id: communicationOutbox.id });

	const removed = tx
		? await run(tx)
		: await withTenantWriteCtx(organizationId, run);

	if (removed.length > 0) {
		logStructured(
			"info",
			{ removedCount: removed.length, appointmentId, reason },
			`[reminders] снято напоминаний: ${removed.length}, приём ${appointmentId}, причина: ${reason}`,
		);
	}
	return removed.length;
}

/**
 * Пакетная отмена напоминаний для списка записей (один SQL-запрос вместо N+1).
 */
export async function invalidateAppointmentsRemindersBatch(
	organizationId: string,
	appointmentIds: readonly string[],
	reason: string,
	tx?: TenantDb,
): Promise<number> {
	const uniqueIds = [...new Set(appointmentIds.filter((id) => id.trim().length > 0))];
	if (uniqueIds.length === 0) return 0;

	const prefixConds = uniqueIds.map((id) =>
		like(communicationOutbox.dedupeKey, `reminder:${id}:%`),
	);
	const run = (tenantTx: TenantDb) =>
		tenantTx
			.delete(communicationOutbox)
			.where(
				and(
					eq(communicationOutbox.organizationId, organizationId),
					eq(communicationOutbox.status, "queued"),
					or(...prefixConds),
				),
			)
			.returning({ id: communicationOutbox.id });

	const removed = tx
		? await run(tx)
		: await withTenantWriteCtx(organizationId, run);

	if (removed.length > 0) {
		logStructured(
			"info",
			{ removedCount: removed.length, appointmentsCount: uniqueIds.length, reason },
			`[reminders] пакетно снято напоминаний: ${removed.length} для ${uniqueIds.length} приёмов, причина: ${reason}`,
		);
	}
	return removed.length;
}

export type ScheduleAppointmentRemindersOptions = {
	readonly organizationId?: string | null;
	readonly now?: Date;
};

export async function scheduleAppointmentReminders(
	options: ScheduleAppointmentRemindersOptions = {},
): Promise<ReminderScheduleReport> {
	const now = options.now ?? new Date();
	const report: {
		organizations: number;
		examined: number;
		queued: number;
		alreadyQueued: number;
		skippedNoChannel: number;
		skippedNoTemplateData: number;
		problems: string[];
	} = {
		organizations: 0,
		examined: 0,
		queued: 0,
		alreadyQueued: 0,
		skippedNoChannel: 0,
		skippedNoTemplateData: 0,
		problems: [],
	};
	const namedSkips = new Map<string, ReminderSkip>();

	const settingsFilter = [
		eq(communicationSettings.appointmentReminderEnabled, true),
	];
	if (options.organizationId) {
		settingsFilter.push(
			eq(communicationSettings.organizationId, options.organizationId),
		);
	}

	const readEnabledOrganizations = async (tx: TenantDb) =>
		tx
			.select({ organizationId: communicationSettings.organizationId })
			.from(communicationSettings)
			.where(and(...settingsFilter));
	const enabledRows: Array<{ organizationId: string }> = options.organizationId
		? await withTenantReadCtx(options.organizationId, readEnabledOrganizations)
		: await withCrossTenantInfra(readEnabledOrganizations);

	for (const { organizationId } of enabledRows) {
		report.organizations += 1;
		try {
			await withTenantWriteCtx(organizationId, (tx) =>
				scheduleForOrganization(tx, organizationId, now, report, namedSkips),
			);
		} catch (error) {
			const detail =
				error instanceof Error
					? error.message.slice(0, 200)
					: String(error).slice(0, 200);
			logStructured(
				"error",
				{ organizationId, detail, error: detail },
				`[reminders] сбой постановки напоминаний, организация ${organizationId}: ${detail}`,
			);
			report.problems.push(`Напоминания поставить не удалось: ${detail}`);
		}
	}

	return {
		...report,
		skipped: [...namedSkips.values()].slice(0, MAX_NAMED_REMINDER_SKIPS),
	};
}

async function scheduleForOrganization(
	tx: TenantDb,
	organizationId: string,
	now: Date,
	report: {
		examined: number;
		queued: number;
		alreadyQueued: number;
		skippedNoChannel: number;
		skippedNoTemplateData: number;
		problems: string[];
	},
	namedSkips: Map<string, ReminderSkip>,
): Promise<void> {
	// Transaction-scoped non-blocking advisory lock prevents 2 parallel worker instances
	// from racing on appointment_action_codes and duplicating work for the same clinic.
	const lockRes = await tx.execute<{ acquired?: boolean }>(
		sql`SELECT pg_try_advisory_xact_lock(hashtext(${organizationId}), hashtext('appointment_reminders')) AS acquired`,
	);
	if (lockRes.rows[0]?.acquired !== true) {
		return;
	}

	const [settingsRow] = await tx
		.select({
			leadHoursJson: communicationSettings.appointmentReminderLeadHoursJson,
			windowMinutes: communicationSettings.appointmentReminderWindowMinutes,
		})
		.from(communicationSettings)
		.where(eq(communicationSettings.organizationId, organizationId))
		.limit(1);
	if (!settingsRow) return;

	const settings = await resolveCommunicationSettings(organizationId, tx);
	const leadHours = parseLeadHours(settingsRow.leadHoursJson);
	const windowMs = Math.max(5, settingsRow.windowMinutes) * 60_000;

	const templateRows = await tx
		.select()
		.from(communicationTemplates)
		.where(
			and(
				eq(communicationTemplates.organizationId, organizationId),
				eq(communicationTemplates.intent, "appointment_confirmation"),
				eq(communicationTemplates.isActive, true),
			),
		);
	const templateByChannel = new Map<string, (typeof templateRows)[number]>();
	for (const template of templateRows) {
		if (!templateByChannel.has(template.channel))
			templateByChannel.set(template.channel, template);
	}
	if (templateByChannel.size === 0) {
		logStructured(
			"error",
			{ organizationId },
			`[reminders] нет активного шаблона «Подтверждение приёма», организация ${organizationId}`,
		);
		report.problems.push(
			"Напоминания включены, но нет ни одного активного шаблона с назначением «Подтверждение приёма» — " +
				"отправлять нечем. Создайте шаблон для нужного канала в разделе «Шаблоны сообщений» ниже.",
		);
		return;
	}

	const [organization] = await tx
		.select({ name: organizations.name })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);
	const clinicRows = await tx
		.select({
			id: clinics.id,
			name: clinics.name,
			phone: clinics.phone,
			address: clinics.address,
			timezone: clinics.timezone,
		})
		.from(clinics)
		.where(eq(clinics.organizationId, organizationId))
		.orderBy(asc(clinics.createdAt));
	const clinic = clinicRows[0];
	const clinicById = new Map(clinicRows.map((row) => [row.id, row]));

	for (const hours of leadHours) {
		const leadMs = hours * 60 * 60 * 1000;
		const windowStart = new Date(now.getTime() + leadMs - windowMs);
		const windowEnd = new Date(now.getTime() + leadMs);

		const dueAppointments = await tx
			.select({
				id: appointments.id,
				patientId: appointments.patientId,
				doctorUserId: appointments.doctorUserId,
				chairId: appointments.chairId,
				startsAt: appointments.startsAt,
				status: appointments.status,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					inArray(appointments.status, [...REMINDABLE_STATUSES]),
					gte(appointments.startsAt, windowStart),
					lte(appointments.startsAt, windowEnd),
				),
			)
			.orderBy(asc(appointments.id));

		const duePatientIds = [
			...new Set(
				dueAppointments
					.map((row) => row.patientId)
					.filter((id): id is string => !!id),
			),
		];
		const dueDoctorIds = [
			...new Set(
				dueAppointments
					.map((row) => row.doctorUserId)
					.filter((id): id is string => !!id),
			),
		];
		const dueChairIds = [
			...new Set(
				dueAppointments
					.map((row) => row.chairId)
					.filter((id): id is string => !!id),
			),
		];

		const patientRows =
			duePatientIds.length > 0
				? await tx
						.select({ id: patients.id, fullName: patients.fullName })
						.from(patients)
						.where(
							and(
								buildContactablePatientWhereClause(organizationId),
								inArray(patients.id, duePatientIds),
							),
						)
						.limit(duePatientIds.length)
				: [];
		const patientById = new Map(patientRows.map((row) => [row.id, row]));

		const doctorRows =
			dueDoctorIds.length > 0
				? await tx
						.select({ id: users.id, fullName: users.fullName })
						.from(users)
						.where(inArray(users.id, dueDoctorIds))
				: [];
		const doctorById = new Map(doctorRows.map((row) => [row.id, row]));

		const chairRows =
			dueChairIds.length > 0
				? await tx
						.select({ id: chairs.id, name: chairs.name, clinicId: chairs.clinicId })
						.from(chairs)
						.where(
							and(
								eq(chairs.organizationId, organizationId),
								inArray(chairs.id, dueChairIds),
							),
						)
				: [];
		const chairById = new Map(chairRows.map((row) => [row.id, row]));

		const consentsByPatient = await loadConsentsByPatient(
			organizationId,
			duePatientIds,
			tx,
		);

		for (const appointment of dueAppointments) {
			if (!appointment.patientId) continue;
			report.examined += 1;

			const patient = patientById.get(appointment.patientId);
			if (!patient) continue;

			const doctor = appointment.doctorUserId
				? doctorById.get(appointment.doctorUserId)
				: undefined;

			const consents: ConsentRecord[] =
				consentsByPatient.get(appointment.patientId) ?? [];

			const chair = appointment.chairId
				? chairById.get(appointment.chairId)
				: undefined;
			const branchClinic =
				(chair?.clinicId ? clinicById.get(chair.clinicId) : undefined) ?? clinic;
			const effectiveTimeZone = resolveClinicTimeZone(
				branchClinic?.timezone || settings.timezone,
			);

			const values: Record<string, string> = {
				patient: addressableName(patient.fullName),
				patientFullName: patient.fullName.trim(),
				clinic: branchClinic?.name?.trim() ?? organization?.name?.trim() ?? "",
				date: formatInTimeZone(appointment.startsAt, effectiveTimeZone, {
					day: "numeric",
					month: "long",
				}),
				time: formatInTimeZone(appointment.startsAt, effectiveTimeZone, {
					hour: "2-digit",
					minute: "2-digit",
				}),
				weekday: formatInTimeZone(appointment.startsAt, effectiveTimeZone, {
					weekday: "long",
				}),
			};
			if (branchClinic?.phone) values.clinicPhone = branchClinic.phone;
			if (branchClinic?.address) values.clinicAddress = branchClinic.address;
			if (doctor?.fullName) values.doctor = shortDoctorName(doctor.fullName);

			if (chair?.name) {
				values.cabinet = chair.name;
				values.chair = chair.name;
			}

			const links = await issueAppointmentActionLinks(
				{
					organizationId,
					appointmentId: appointment.id,
					startsAt: appointment.startsAt,
				},
				now,
				process.env,
				tx,
			);
			if (links) {
				values.confirmLink = links.confirmLink;
				values.cancelLink = links.cancelLink;
				if (links.rescheduleLink) {
					values.rescheduleLink = links.rescheduleLink;
				}
			}

			const outcome = await enqueueReminderForAppointment(tx, {
				organizationId,
				appointmentId: appointment.id,
				startsAt: appointment.startsAt,
				patientId: appointment.patientId,
				hours,
				now,
				values,
				consents,
				channelOrder: settings.channelFallback,
				templateByChannel,
			});

			switch (outcome) {
				case "queued":
					report.queued += 1;
					break;
				case "duplicate":
					report.alreadyQueued += 1;
					break;
				case "no_template_data":
					report.skippedNoTemplateData += 1;
					rememberSkip(namedSkips, appointment.patientId, {
						patientName: patient.fullName.trim(),
						reason: "no_template_data",
						appointmentAt: appointment.startsAt.toISOString(),
					});
					break;
				case "no_channel":
					report.skippedNoChannel += 1;
					rememberSkip(namedSkips, appointment.patientId, {
						patientName: patient.fullName.trim(),
						reason: "no_channel",
						appointmentAt: appointment.startsAt.toISOString(),
					});
					break;
				default: {
					const unhandled: never = outcome;
					throw new Error(
						`Неизвестный итог постановки напоминания: ${String(unhandled)}`,
					);
				}
			}
		}
	}
}

function rememberSkip(
	namedSkips: Map<string, ReminderSkip>,
	patientId: string,
	skip: ReminderSkip,
): void {
	const key = `${patientId}|${skip.reason}|${skip.appointmentAt}`;
	if (!namedSkips.has(key)) namedSkips.set(key, skip);
}

type ReminderOutcome =
	| "queued"
	| "duplicate"
	| "no_channel"
	| "no_template_data";

async function enqueueReminderForAppointment(
	tx: TenantDb,
	input: {
		organizationId: string;
		appointmentId: string;
		startsAt: Date;
		patientId: string;
		hours: number;
		now: Date;
		values: Record<string, string>;
		consents: ConsentRecord[];
		channelOrder: CommunicationChannelCode[];
		templateByChannel: Map<
			string,
			{ id: string; channel: string; body: string; title: string }
		>;
	},
): Promise<ReminderOutcome> {
	let sawTemplateDataProblem = false;

	for (const channel of input.channelOrder) {
		const template = input.templateByChannel.get(channel);
		if (!template) continue;

		if (!decideConsent(input.consents, channel, "service").allowed) continue;

		const recipient = await resolveRecipientAddress(
			input.organizationId,
			channel,
			input.patientId,
			tx,
		);
		if (!recipient.address) continue;

		const rendered = renderTemplate(template.body, input.values, {
			allowPhi: true,
		});
		if (!rendered.ok) {
			sawTemplateDataProblem = true;
			continue;
		}

		const result = await enqueueMessage(
			{
				organizationId: input.organizationId,
				patientId: input.patientId,
				templateId: template.id,
				channel,
				intent: "appointment_confirmation",
				scope: "service",
				recipientAddress: recipient.address,
				subject: template.title,
				body: rendered.text,
				scheduledAt: input.now,
				dedupeKey: buildAppointmentReminderDedupeKey(
					input.appointmentId,
					input.hours,
					input.startsAt,
				),
				attributionKind: "appointment",
				attributionEntityId: input.appointmentId,
			},
			tx,
		);

		if (!result.ok) continue;
		return result.duplicate ? "duplicate" : "queued";
	}

	return sawTemplateDataProblem ? "no_template_data" : "no_channel";
}
