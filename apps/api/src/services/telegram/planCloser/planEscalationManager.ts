import { and, desc, eq, inArray, lte } from "drizzle-orm";
import { todayDateKeyInTimeZone } from "@dental/shared";
import { withTenantReadCtx } from "../../../db/rls.js";
import { forEachActiveOrganization } from "../../../db/tenantIterator.js";
import { communicationOutbox, treatmentPlans } from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	dispatchDueMessages,
	enqueueMessage,
	isAutopilotMasterEnabled,
} from "../../communications/dispatcher.js";
import { clinicTimeZone, DEFAULT_CLINIC_TIME_ZONE } from "../../reports/managerReports/timezone.js";
import { DEFAULT_FOLLOW_UP_MIN_HOURS } from "./constants.js";
import { getPendingPlanById } from "./planCallbackProcessor.js";
import { getPlanCloserRootScreen } from "./planMessagePresenter.js";
import type { PendingTreatmentPlanSummary } from "./types.js";

const logger = createApiLogger("telegramPlanCloserEscalation");

/**
 * Находит всех кандидатов на бережный follow-up через 48 часов после сметы.
 */
export async function findFollowUpCandidates(
	organizationId?: string,
	minHoursSinceCreation = DEFAULT_FOLLOW_UP_MIN_HOURS,
): Promise<PendingTreatmentPlanSummary[]> {
	try {
		const thresholdDate = new Date(Date.now() - minHoursSinceCreation * 3600 * 1000);

		const conditions = [
			inArray(treatmentPlans.status, ["Draft", "Active"]),
			lte(treatmentPlans.createdAt, thresholdDate),
		];

		if (organizationId) {
			conditions.push(eq(treatmentPlans.organizationId, organizationId));
		}

		const candidates = await (organizationId
			? withTenantReadCtx(organizationId, async (tx) =>
					tx
						.select({
							id: treatmentPlans.id,
							patientId: treatmentPlans.patientId,
							organizationId: treatmentPlans.organizationId,
						})
						.from(treatmentPlans)
						.where(and(...conditions))
						.orderBy(desc(treatmentPlans.createdAt))
						.limit(50),
				)
			: forEachActiveOrganization(
					async (orgId, tx) =>
						tx
							.select({
								id: treatmentPlans.id,
								patientId: treatmentPlans.patientId,
								organizationId: treatmentPlans.organizationId,
							})
							.from(treatmentPlans)
							.where(and(...conditions, eq(treatmentPlans.organizationId, orgId)))
							.orderBy(desc(treatmentPlans.createdAt))
							.limit(50),
					{ mode: "read_only" },
				).then((entries) => entries.flatMap((entry) => entry.result).slice(0, 50)));

		const results: PendingTreatmentPlanSummary[] = [];
		for (const cand of candidates) {
			const plan = await getPendingPlanById(cand.id, cand.organizationId);
			if (plan && plan.telegramChatLinked) {
				results.push(plan);
			}
		}

		return results;
	} catch (err) {
		logger.error({ err: safeLogError(err), organizationId }, "findFollowUpCandidates error");
		return [];
	}
}

/**
 * Ставит и диспетчеризует follow-up через communicationOutbox + deliveryPolicy
 * (строго с проверкой STOP-согласий, тихих часов и kill-switch автопилота).
 */
export async function sendPlanFollowUpMessage(options: {
	planId: string;
	botToken?: string;
	organizationId?: string | undefined;
	force?: boolean | undefined;
	now?: Date | undefined;
}): Promise<{ ok: boolean; messageId?: number | null; outboxId?: string; deferred?: boolean; error?: string }> {
	const plan = await getPendingPlanById(options.planId, options.organizationId);
	if (!plan) {
		return { ok: false, error: "Treatment plan not found" };
	}

	if (!plan.followUpEligible && !options.force) {
		return { ok: false, error: "Plan is not eligible for follow-up (less than 48 hours)" };
	}

	if (!plan.telegramChatId) {
		return { ok: false, error: "Patient does not have a linked Telegram chat" };
	}

	const enabled = await isAutopilotMasterEnabled(plan.organizationId);
	if (!enabled) {
		return { ok: false, error: "Autopilot is disabled for this clinic" };
	}

	const now = options.now ?? new Date();
	let tz = DEFAULT_CLINIC_TIME_ZONE;
	try {
		const resolvedTz = await withTenantReadCtx(plan.organizationId, (tx) =>
			clinicTimeZone(plan.organizationId, tx),
		);
		if (resolvedTz) tz = resolvedTz;
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId: plan.organizationId },
			"[sendPlanFollowUpMessage] Failed to resolve clinic timezone, using default",
		);
	}
	const dateKey = todayDateKeyInTimeZone(tz || DEFAULT_CLINIC_TIME_ZONE);
	const dedupeKey = options.force
		? `plan_closer:${plan.planId}:${dateKey}:manual:${now.getTime()}`
		: `plan_closer:${plan.planId}:${dateKey}`;

	const screen = getPlanCloserRootScreen(plan);
	const enqueueRes = await enqueueMessage({
		organizationId: plan.organizationId,
		patientId: plan.patientId,
		channel: "telegram",
		intent: "recall",
		scope: "service",
		recipientAddress: plan.telegramChatId,
		body: screen.text,
		replyMarkup: screen.replyMarkup,
		dedupeKey,
		scheduledAt: now,
	});

	if (!enqueueRes.ok) {
		return { ok: false, error: enqueueRes.reason };
	}

	// Диспетчеризация проходит через единое ядро (consent + quietHours + rate limit)
	await dispatchDueMessages({
		organizationId: plan.organizationId,
		batchSize: 25,
		now,
	});

	const outboxRow = await withTenantReadCtx(plan.organizationId, async (tx) => {
		const [row] = await tx
			.select({
				status: communicationOutbox.status,
				providerMessageId: communicationOutbox.providerMessageId,
				lastErrorMessage: communicationOutbox.lastErrorMessage,
			})
			.from(communicationOutbox)
			.where(
				and(
					eq(communicationOutbox.organizationId, plan.organizationId),
					eq(communicationOutbox.id, enqueueRes.outboxId),
				),
			)
			.limit(1);
		return row ?? null;
	});

	if (!outboxRow) {
		return { ok: false, outboxId: enqueueRes.outboxId, error: "Outbox entry disappeared" };
	}

	if (outboxRow.status === "sent" || outboxRow.status === "delivered") {
		const parsedMsgId = outboxRow.providerMessageId ? Number(outboxRow.providerMessageId) : null;
		return {
			ok: true,
			outboxId: enqueueRes.outboxId,
			messageId: Number.isFinite(parsedMsgId) ? parsedMsgId : null,
		};
	}

	if (outboxRow.status === "queued") {
		return {
			ok: true,
			deferred: true,
			outboxId: enqueueRes.outboxId,
			messageId: null,
		};
	}

	return {
		ok: false,
		outboxId: enqueueRes.outboxId,
		error: outboxRow.lastErrorMessage || `Outbox status: ${outboxRow.status}`,
	};
}
