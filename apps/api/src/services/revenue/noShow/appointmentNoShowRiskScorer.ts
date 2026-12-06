/**
 * appointmentNoShowRiskScorer.ts — Детерминированный скоринг риска неявки 0..100 (`R3`).
 */

import { and, eq } from "drizzle-orm";
import { computePatientNoShowRisk } from "../../../db/patientNoShowRiskQuery.js";
import { withTenantReadCtx, type TenantDb } from "../../../db/rls.js";
import {
	appointments,
	denteTelegramChatLinks,
} from "../../../db/schema.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../../reports/managerReports/timezone.js";

export type NoShowCascadeProfile = "T-24h" | "T-48h_24h" | "T-48h_24h_3h";

export interface AppointmentNoShowScoreResult {
	readonly score: number;
	readonly tier: "low" | "medium" | "high";
	readonly cascadeProfile: NoShowCascadeProfile;
	readonly factors: readonly string[];
}

export async function scoreAppointmentNoShowRisk(
	organizationId: string,
	appointmentId: string,
	passedTx?: TenantDb,
	now = new Date(),
): Promise<AppointmentNoShowScoreResult> {
	const run = async (tx: TenantDb): Promise<AppointmentNoShowScoreResult> => {
		const [appt] = await tx
			.select({
				id: appointments.id,
				patientId: appointments.patientId,
				startsAt: appointments.startsAt,
				createdAt: appointments.createdAt,
				status: appointments.status,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					eq(appointments.id, appointmentId),
				),
			)
			.limit(1);

		if (!appt || !appt.patientId) {
			return {
				score: 20,
				tier: "low",
				cascadeProfile: "T-24h",
				factors: ["Недостаточно данных для повышенного контроля"],
			};
		}

		let score = 15;
		const factors: string[] = [];

		const history = await computePatientNoShowRisk(
			organizationId,
			appt.patientId,
			tx,
		);
		if (history.kind === "computed") {
			const noShows = history.risk.history.noShows;
			const cancellations = history.risk.history.cancellations;
			const attended = history.risk.history.attended;
			if (noShows > 0) {
				score += Math.min(45, noShows * 25);
				factors.push(`Неявки в истории: ${noShows}`);
			}
			if (cancellations > 0) {
				score += Math.min(20, cancellations * 10);
				factors.push(`Отмены в истории: ${cancellations}`);
			}
			if (attended >= 3 && noShows === 0) {
				score -= 10;
				factors.push(`Надёжная история: ${attended} визитов без неявок`);
			}
		} else {
			score += 15;
			factors.push("Первичный пациент без длинной истории визитов");
		}

		const leadDays =
			(appt.startsAt.getTime() - appt.createdAt.getTime()) / (24 * 3_600_000);
		if (leadDays >= 14) {
			score += 15;
			factors.push("Запись оформлена более чем за 14 дней");
		}

		const [tgLink] = await tx
			.select({ id: denteTelegramChatLinks.id })
			.from(denteTelegramChatLinks)
			.where(
				and(
					eq(denteTelegramChatLinks.organizationId, organizationId),
					eq(denteTelegramChatLinks.subjectId, appt.patientId),
					eq(denteTelegramChatLinks.status, "active"),
				),
			)
			.limit(1);
		if (!tgLink) {
			score += 10;
			factors.push("Нет привязанного быстрого канала Telegram");
		}

		const tz = (await clinicTimeZone(organizationId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
		const weekday = new Intl.DateTimeFormat("en-US", {
			timeZone: tz,
			weekday: "short",
		}).format(appt.startsAt);
		if (weekday === "Mon" || weekday === "Sat" || weekday === "Sun") {
			score += 5;
		}

		if (appt.status === "confirmed" && appt.startsAt > now) {
			score = Math.max(0, score - 25);
			factors.push("Запись уже подтверждена пациентом");
		}

		const clamped = Math.max(0, Math.min(100, score));
		const tier: "low" | "medium" | "high" =
			clamped >= 60 ? "high" : clamped >= 35 ? "medium" : "low";
		const cascadeProfile: NoShowCascadeProfile =
			tier === "high"
				? "T-48h_24h_3h"
				: tier === "medium"
					? "T-48h_24h"
					: "T-24h";

		return { score: clamped, tier, cascadeProfile, factors };
	};

	return passedTx ? run(passedTx) : withTenantReadCtx(organizationId, run);
}
