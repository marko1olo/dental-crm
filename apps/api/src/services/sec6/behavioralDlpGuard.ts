import {
	DlpForeignCardLimitReached,
	DlpKeysetScrapeThrottled,
	dlpIncidentStatusSchema,
	dlpIncidentTriggerKindSchema,
	type DlpIncident,
	type DlpIncidentPatch,
	type DlpIncidentStatus,
	type DlpIncidentTriggerKind,
	type DlpPolicyResponse,
} from "@dental/shared";
import { and, desc, eq, gte, lte, ne, or } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/client.js";
import { onTenantTxCommit, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { appointments, dlpExfiltrationIncidents, users } from "../../db/schema.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { resolveTelegramRuntimeContextWithDb } from "../../routes/telegram/telegramRuntimeResolver.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import { findActiveDenteTelegramChatLinkBySubject } from "../../telegram/chatLinks.js";
import { sendTelegramTextMessage } from "../../telegramTransport.js";
import { decryptTelegramChatId } from "../../utils/telegramChatRef.js";
import { getEffectiveDlpPolicy, isRoleExemptFromDlpMasking } from "./dlpPolicyService.js";

const logger = createApiLogger("behavioralDlpGuard");

const BEHAVIOR_WINDOW_MS = 60 * 60 * 1000;
const KEYSET_WINDOW_MS = 60 * 1000;
const BULK_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const BULK_LIMIT_MIN_PAGE_SIZE = 200;
const BULK_LIMIT_MAX_BATCHES_5MIN = 5;
const FOREIGN_BURST_5MIN_WINDOW_MS = 5 * 60 * 1000;
const FOREIGN_BURST_5MIN_MAX_CARDS = 50;
const FOREIGN_BLOCK_DURATION_MS = 60 * 60 * 1000;
const KEYSET_BLOCK_DURATION_MS = 15 * 60 * 1000;
const TELEGRAM_ALERT_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_SAMPLE_PATIENTS = 25;

interface ActorBehaviorState {
	foreignPatientIds: Set<string>;
	foreignCardRecentEntries: Map<string, number>;
	foreignPatientSamples: string[];
	keysetPageTimestamps: number[];
	bulkLimitPageTimestamps: number[];
	foreignSoftBlockedUntilMs: number | null;
	keysetSoftBlockedUntilMs: number | null;
	lastTelegramAlertAtMs: number;
}

const actorBehaviorMap = new BoundedTtlMap<string, ActorBehaviorState>({
	maxEntries: 10_000,
	ttlMs: BEHAVIOR_WINDOW_MS,
});

function actorStateKey(organizationId: string, actorUserId: string): string {
	return `${organizationId}:${actorUserId}`;
}

function getOrCreateActorState(organizationId: string, actorUserId: string): ActorBehaviorState {
	const key = actorStateKey(organizationId, actorUserId);
	const existing = actorBehaviorMap.get(key);
	if (existing) return existing;
	const created: ActorBehaviorState = {
		foreignPatientIds: new Set<string>(),
		foreignCardRecentEntries: new Map<string, number>(),
		foreignPatientSamples: [],
		keysetPageTimestamps: [],
		bulkLimitPageTimestamps: [],
		foreignSoftBlockedUntilMs: null,
		keysetSoftBlockedUntilMs: null,
		lastTelegramAlertAtMs: 0,
	};
	actorBehaviorMap.set(key, created);
	return created;
}

export function resetBehavioralDlpGuardForTests(): void {
	actorBehaviorMap.clear();
}

export function clearActorDlpSoftBlock(organizationId: string, actorUserId: string): void {
	actorBehaviorMap.delete(actorStateKey(organizationId, actorUserId));
}

function isActorSubjectToBehavioralGuard(
	resolved: DlpPolicyResponse,
	principal: Pick<VerifiedPrincipal, "authMode" | "role" | "userId"> | null | undefined,
): principal is Pick<VerifiedPrincipal, "authMode" | "role" | "userId"> & { userId: string } {
	if (!resolved.effective.shieldActive) return false;
	if (!principal || principal.authMode !== "staff_token" || !principal.userId) return false;
	if (principal.role.toLowerCase() === "owner") return false;
	if (isRoleExemptFromDlpMasking(principal.role, resolved.policy)) return false;
	return true;
}

/**
 * Checks whether the patient has a non-cancelled appointment with the actor (as doctor or assistant)
 * in [-7d .. +14d] from now. Own scheduled patients remain unconditionally accessible (Mandate 8e).
 */
export async function isPatientInActorSchedule(
	organizationId: string,
	actorUserId: string,
	patientId: string,
	tx: TenantDb,
): Promise<boolean> {
	const now = Date.now();
	const windowStart = new Date(now - 7 * 24 * 60 * 60 * 1000);
	const windowEnd = new Date(now + 14 * 24 * 60 * 60 * 1000);

	const rows = await tx
		.select({ id: appointments.id })
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				eq(appointments.patientId, patientId),
				or(
					eq(appointments.doctorUserId, actorUserId),
					eq(appointments.assistantUserId, actorUserId),
				),
				ne(appointments.status, "cancelled"),
				gte(appointments.startsAt, windowStart),
				lte(appointments.startsAt, windowEnd),
			),
		)
		.limit(1);

	return rows.length > 0;
}

export interface PendingDlpIncidentData {
	organizationId: string;
	actorUserId: string;
	triggerKind: DlpIncidentTriggerKind;
	observedCount: number;
	thresholdValue: number;
	samplePatientIds: string[];
	softBlockedUntil: Date | null;
	ipAddress: string | null;
	userAgent: string | null;
	notifyOwnerTelegram: boolean;
}

export interface BehavioralGuardCheckResult {
	allowed: boolean;
	wasInActorSchedule: boolean;
	errorCode?: typeof DlpForeignCardLimitReached | typeof DlpKeysetScrapeThrottled | undefined;
	message?: string | undefined;
	incidentToPersist?: PendingDlpIncidentData | undefined;
}

export async function evaluateForeignPatientAccess(params: {
	organizationId: string;
	principal: Pick<VerifiedPrincipal, "authMode" | "role" | "userId"> | null | undefined;
	patientId: string;
	ipAddress: string | null;
	userAgent: string | null;
	tx: TenantDb;
	source?: "patient_card" | "reveal_phone" | undefined;
}): Promise<BehavioralGuardCheckResult> {
	const { organizationId, principal, patientId, ipAddress, userAgent, tx, source } = params;
	const resolved = await getEffectiveDlpPolicy(organizationId, tx);

	const actorUserId = principal?.userId ?? null;
	const wasInActorSchedule = actorUserId
		? await isPatientInActorSchedule(organizationId, actorUserId, patientId, tx)
		: false;

	if (!isActorSubjectToBehavioralGuard(resolved, principal)) {
		return { allowed: true, wasInActorSchedule };
	}

	// Mandate 8e: Own scheduled patients in [-7d .. +14d] are NEVER blocked even under active soft-block.
	if (wasInActorSchedule) {
		return { allowed: true, wasInActorSchedule: true };
	}

	const nowMs = Date.now();
	const state = getOrCreateActorState(organizationId, principal.userId);
	if (state.foreignSoftBlockedUntilMs !== null && state.foreignSoftBlockedUntilMs > nowMs) {
		return {
			allowed: false,
			wasInActorSchedule: false,
			errorCode: DlpForeignCardLimitReached,
			message:
				"Доступ к карточкам пациентов вне вашего расписания временно ограничен защитой от выгрузки базы. Пациенты из вашего расписания остаются полностью доступны.",
		};
	}

	state.foreignPatientIds.add(patientId);
	for (const [seenPatientId, seenAtMs] of state.foreignCardRecentEntries.entries()) {
		if (nowMs - seenAtMs > FOREIGN_BURST_5MIN_WINDOW_MS) {
			state.foreignCardRecentEntries.delete(seenPatientId);
		}
	}
	state.foreignCardRecentEntries.set(patientId, nowMs);
	if (
		state.foreignPatientSamples.length < MAX_SAMPLE_PATIENTS &&
		!state.foreignPatientSamples.includes(patientId)
	) {
		state.foreignPatientSamples.push(patientId);
	}
	actorBehaviorMap.set(actorStateKey(organizationId, principal.userId), state);

	const observedCount = state.foreignPatientIds.size;
	const recent5MinCount = state.foreignCardRecentEntries.size;
	const thresholdValue = resolved.policy.foreignCardsHourlyLimit;
	const exceededHourly = observedCount >= thresholdValue;
	const exceeded5MinBurst = recent5MinCount > FOREIGN_BURST_5MIN_MAX_CARDS;
	if (exceededHourly || exceeded5MinBurst) {
		const softBlockedUntil = new Date(nowMs + FOREIGN_BLOCK_DURATION_MS);
		state.foreignSoftBlockedUntilMs = softBlockedUntil.getTime();
		const triggerKind: DlpIncidentTriggerKind =
			source === "reveal_phone" ? "phone_reveal_spike" : "foreign_cards_hourly_spike";

		return {
			allowed: false,
			wasInActorSchedule: false,
			errorCode: DlpForeignCardLimitReached,
			message:
				"Превышен лимит обращений к карточкам пациентов вне вашего расписания. Инцидент зафиксирован и передан владельцу клиники; пациенты из вашего расписания остаются доступны.",
			incidentToPersist: {
				organizationId,
				actorUserId: principal.userId,
				triggerKind,
				observedCount: exceededHourly ? observedCount : recent5MinCount,
				thresholdValue: exceededHourly ? thresholdValue : FOREIGN_BURST_5MIN_MAX_CARDS,
				samplePatientIds: [...state.foreignPatientSamples],
				softBlockedUntil,
				ipAddress,
				userAgent,
				notifyOwnerTelegram: resolved.policy.notifyOwnerTelegram,
			},
		};
	}

	return { allowed: true, wasInActorSchedule: false };
}

export async function evaluateKeysetPatientsScrape(params: {
	organizationId: string;
	principal: Pick<VerifiedPrincipal, "authMode" | "role" | "userId"> | null | undefined;
	hasCursor: boolean;
	hasSearchFilter: boolean;
	requestedLimit?: number | undefined;
	ipAddress: string | null;
	userAgent: string | null;
	tx: TenantDb;
}): Promise<BehavioralGuardCheckResult> {
	const {
		organizationId,
		principal,
		hasCursor,
		hasSearchFilter,
		requestedLimit,
		ipAddress,
		userAgent,
		tx,
	} = params;

	const isBulkLimitBatch =
		requestedLimit !== undefined && requestedLimit >= BULK_LIMIT_MIN_PAGE_SIZE;
	const isUnfilteredKeysetPage = hasCursor && !hasSearchFilter;

	if (!isUnfilteredKeysetPage && !isBulkLimitBatch) {
		return { allowed: true, wasInActorSchedule: false };
	}

	const resolved = await getEffectiveDlpPolicy(organizationId, tx);
	if (!isActorSubjectToBehavioralGuard(resolved, principal)) {
		return { allowed: true, wasInActorSchedule: false };
	}

	const nowMs = Date.now();
	const state = getOrCreateActorState(organizationId, principal.userId);
	if (state.keysetSoftBlockedUntilMs !== null && state.keysetSoftBlockedUntilMs > nowMs) {
		return {
			allowed: false,
			wasInActorSchedule: false,
			errorCode: DlpKeysetScrapeThrottled,
			message:
				"Обнаружен частый последовательный перебор списка пациентов. Используйте точный поиск по ФИО или телефону.",
		};
	}

	if (isBulkLimitBatch) {
		state.bulkLimitPageTimestamps = state.bulkLimitPageTimestamps.filter(
			(ts) => nowMs - ts <= BULK_LIMIT_WINDOW_MS,
		);
		state.bulkLimitPageTimestamps.push(nowMs);
		actorBehaviorMap.set(actorStateKey(organizationId, principal.userId), state);

		const bulkObserved = state.bulkLimitPageTimestamps.length;
		if (bulkObserved > BULK_LIMIT_MAX_BATCHES_5MIN) {
			const softBlockedUntil = new Date(nowMs + KEYSET_BLOCK_DURATION_MS);
			state.keysetSoftBlockedUntilMs = softBlockedUntil.getTime();
			return {
				allowed: false,
				wasInActorSchedule: false,
				errorCode: DlpKeysetScrapeThrottled,
				message:
					"Сработала защита от массовой выгрузки списка пациентов (серия крупных запросов limit >= 200). Инцидент передан владельцу клиники.",
				incidentToPersist: {
					organizationId,
					actorUserId: principal.userId,
					triggerKind: "keyset_scrape_burst",
					observedCount: bulkObserved,
					thresholdValue: BULK_LIMIT_MAX_BATCHES_5MIN,
					samplePatientIds: [],
					softBlockedUntil,
					ipAddress,
					userAgent,
					notifyOwnerTelegram: resolved.policy.notifyOwnerTelegram,
				},
			};
		}
	}

	if (!isUnfilteredKeysetPage) {
		return { allowed: true, wasInActorSchedule: false };
	}

	state.keysetPageTimestamps = state.keysetPageTimestamps.filter(
		(ts) => nowMs - ts <= KEYSET_WINDOW_MS,
	);
	state.keysetPageTimestamps.push(nowMs);
	actorBehaviorMap.set(actorStateKey(organizationId, principal.userId), state);

	const observedCount = state.keysetPageTimestamps.length;
	const thresholdValue = resolved.policy.keysetPagesPerMinuteLimit;
	if (observedCount >= thresholdValue) {
		const softBlockedUntil = new Date(nowMs + KEYSET_BLOCK_DURATION_MS);
		state.keysetSoftBlockedUntilMs = softBlockedUntil.getTime();
		return {
			allowed: false,
			wasInActorSchedule: false,
			errorCode: DlpKeysetScrapeThrottled,
			message:
				"Сработала защита от автоматизированного перебора списка пациентов. Инцидент передан владельцу клиники.",
			incidentToPersist: {
				organizationId,
				actorUserId: principal.userId,
				triggerKind: "keyset_scrape_burst",
				observedCount,
				thresholdValue,
				samplePatientIds: [],
				softBlockedUntil,
				ipAddress,
				userAgent,
				notifyOwnerTelegram: resolved.policy.notifyOwnerTelegram,
			},
		};
	}

	return { allowed: true, wasInActorSchedule: false };
}

export async function recordDlpIncidentInTx(
	incident: PendingDlpIncidentData,
	tx: TenantDb,
): Promise<DlpIncident> {
	const [inserted] = await tx
		.insert(dlpExfiltrationIncidents)
		.values({
			organizationId: incident.organizationId,
			actorUserId: incident.actorUserId,
			triggerKind: incident.triggerKind,
			observedCount: incident.observedCount,
			thresholdValue: incident.thresholdValue,
			samplePatientIds: incident.samplePatientIds,
			softBlockedUntil: incident.softBlockedUntil,
			status: "open",
			ipAddress: incident.ipAddress,
			userAgent: incident.userAgent,
		})
		.returning();

	if (!inserted) {
		throw new Error("Не удалось зафиксировать инцидент безопасности DLP в БД.");
	}

	await recordAuditEventInDb(
		incident.organizationId,
		{
			entityType: "dlp_exfiltration_incident",
			entityId: inserted.id,
			action: "blocked",
			reason: `trigger=${incident.triggerKind};observed=${incident.observedCount}/${incident.thresholdValue}`,
			actorUserId: incident.actorUserId,
		},
		tx,
	);

	return serializeDlpIncidentRow(inserted);
}

/**
 * Persists a DLP incident in an independent short write transaction and notifies owners
 * via Telegram strictly outside any PG transaction.
 */
export async function persistIncidentAndNotifyOwnerAsync(
	incident: PendingDlpIncidentData,
): Promise<DlpIncident | null> {
	try {
		const created = await withTenantWriteCtx(incident.organizationId, (tx) =>
			recordDlpIncidentInTx(incident, tx),
		);
		if (incident.notifyOwnerTelegram) {
			await notifyOwnerDlpIncidentViaTelegram(created);
		}
		return created;
	} catch (err: unknown) {
		logger.warn(
			{
				err: safeLogError(err),
				organizationId: incident.organizationId,
				actorUserId: incident.actorUserId,
				triggerKind: incident.triggerKind,
			},
			"Не удалось сохранить DLP-инцидент или отправить уведомление владельцу",
		);
		return null;
	}
}

export async function notifyOwnerDlpIncidentViaTelegram(incident: DlpIncident): Promise<void> {
	const state = actorBehaviorMap.get(actorStateKey(incident.organizationId, incident.actorUserId));
	const nowMs = Date.now();
	if (state && nowMs - state.lastTelegramAlertAtMs < TELEGRAM_ALERT_COOLDOWN_MS) {
		return;
	}
	if (state) {
		state.lastTelegramAlertAtMs = nowMs;
	}

	try {
		const runtime = await resolveTelegramRuntimeContextWithDb(incident.organizationId);
		if (!runtime.ok || runtime.context.settings.mode === "disabled" || !runtime.context.botToken) {
			return;
		}
		const botToken = runtime.context.botToken;

		const [owners, actorRows] = await withTenantReadCtx(incident.organizationId, async (tx) => {
			const ownerRows = await tx
				.select({ id: users.id })
				.from(users)
				.where(
					and(
						eq(users.organizationId, incident.organizationId),
						eq(users.role, "owner"),
						eq(users.isActive, true),
					),
				);
			const actors = await tx
				.select({ fullName: users.fullName, role: users.role })
				.from(users)
				.where(
					and(
						eq(users.organizationId, incident.organizationId),
						eq(users.id, incident.actorUserId),
					),
				)
				.limit(1);
			return [ownerRows, actors] as const;
		});

		const actorName = actorRows[0]?.fullName ?? "Сотрудник";
		const actorRole = actorRows[0]?.role ?? "staff";
		const triggerLabels: Record<DlpIncidentTriggerKind, string> = {
			foreign_cards_hourly_spike: "массовый просмотр карточек вне расписания",
			keyset_scrape_burst: "автоматический перебор списка пациентов",
			phone_reveal_spike: "всплеск раскрытий телефонов пациентов",
			unauthorized_export_attempt: "попытка массового экспорта без прав владельца",
		};
		const label = triggerLabels[incident.triggerKind];
		const text = [
			"Защита базы пациентов: зафиксирована аномалия",
			`Событие: ${label}`,
			`Сотрудник: ${actorName} (${actorRole})`,
			`Порог: ${incident.observedCount} / ${incident.thresholdValue}`,
			incident.ipAddress ? `IP: ${incident.ipAddress}` : null,
		]
			.filter((line): line is string => line !== null)
			.join("\n");

		for (const owner of owners) {
			const chatLink = await findActiveDenteTelegramChatLinkBySubject(
				{ organizationId: incident.organizationId },
				"staff",
				owner.id,
			);
			if (!chatLink?.chatTransportRef) continue;
			const chatId = decryptTelegramChatId(chatLink.chatTransportRef);
			if (!chatId) continue;

			await sendTelegramTextMessage({
				botToken,
				chatId,
				text,
				timeoutMs: 5000,
			});
		}
	} catch (err: unknown) {
		logger.warn(
			{
				err: safeLogError(err),
				organizationId: incident.organizationId,
				incidentId: incident.id,
			},
			"Сбой отправки Telegram-оповещения владельцу по DLP-инциденту",
		);
	}
}

export function serializeDlpIncidentRow(
	row: typeof dlpExfiltrationIncidents.$inferSelect,
): DlpIncident {
	const parsedStatus = dlpIncidentStatusSchema.parse(row.status);
	const parsedTrigger = dlpIncidentTriggerKindSchema.parse(row.triggerKind);
	return {
		id: row.id,
		organizationId: row.organizationId,
		actorUserId: row.actorUserId,
		triggerKind: parsedTrigger,
		observedCount: row.observedCount,
		thresholdValue: row.thresholdValue,
		samplePatientIds: row.samplePatientIds,
		softBlockedUntil: row.softBlockedUntil ? row.softBlockedUntil.toISOString() : null,
		status: parsedStatus,
		resolvedByUserId: row.resolvedByUserId ?? null,
		resolutionNote: row.resolutionNote ?? null,
		ipAddress: row.ipAddress ?? null,
		userAgent: row.userAgent ?? null,
		detectedAt: row.detectedAt.toISOString(),
	};
}

export async function listDlpIncidents(params: {
	organizationId: string;
	status?: DlpIncidentStatus | undefined;
	limit: number;
	tx: TenantDb;
}): Promise<DlpIncident[]> {
	const { organizationId, status, limit, tx } = params;
	const rows = await tx
		.select()
		.from(dlpExfiltrationIncidents)
		.where(
			status
				? and(
						eq(dlpExfiltrationIncidents.organizationId, organizationId),
						eq(dlpExfiltrationIncidents.status, status),
					)
				: eq(dlpExfiltrationIncidents.organizationId, organizationId),
		)
		.orderBy(desc(dlpExfiltrationIncidents.detectedAt))
		.limit(limit);

	return rows.map(serializeDlpIncidentRow);
}

export async function resolveDlpIncident(params: {
	organizationId: string;
	incidentId: string;
	resolvedByUserId: string;
	patch: DlpIncidentPatch;
	tx: TenantDb;
}): Promise<DlpIncident | null> {
	const { organizationId, incidentId, resolvedByUserId, patch, tx } = params;
	const [updated] = await tx
		.update(dlpExfiltrationIncidents)
		.set({
			status: patch.status,
			resolvedByUserId,
			resolutionNote: patch.resolutionNote ?? null,
			...(patch.clearSoftBlock ? { softBlockedUntil: null } : {}),
		})
		.where(
			and(
				eq(dlpExfiltrationIncidents.id, incidentId),
				eq(dlpExfiltrationIncidents.organizationId, organizationId),
			),
		)
		.returning();

	if (!updated) return null;
	if (patch.clearSoftBlock) {
		const actorToClear = updated.actorUserId;
		onTenantTxCommit(() => {
			clearActorDlpSoftBlock(organizationId, actorToClear);
		});
	}
	return serializeDlpIncidentRow(updated);
}
