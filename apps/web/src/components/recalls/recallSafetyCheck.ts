import type { PatientRecallRecord } from "./recallRecordTypes";
import {
	checkNotificationSpamCollision,
	type NotificationCollisionCheckResult,
} from "../leads/leadsFunnelEngine";

export interface RecallSafetyCheckOptions {
	readonly hasServiceAppointmentToday?: boolean;
	readonly consentMarketing?: boolean | null;
	readonly lastContactedAt?: string | Date | null;
	readonly messagesSentTodayCount?: number;
	readonly targetDate?: Date;
}

export function validateRecallInviteSafety(
	candidate: PatientRecallRecord,
	options: RecallSafetyCheckOptions = {},
): NotificationCollisionCheckResult {
	const consentMarketing =
		options.consentMarketing !== undefined
			? options.consentMarketing
			: candidate.consentMarketing ?? false;

	return checkNotificationSpamCollision({
		patientId: candidate.patientId,
		notificationType: "recall",
		consentMarketing,
		hasServiceAppointmentToday: options.hasServiceAppointmentToday,
		lastMarketingSentAt: options.lastContactedAt ?? candidate.lastInviteDate ?? null,
		messagesSentTodayCount: options.messagesSentTodayCount ?? 0,
		targetDate: options.targetDate,
	});
}
