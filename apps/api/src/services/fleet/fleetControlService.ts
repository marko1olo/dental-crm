import crypto from "node:crypto";
import {
	FLEET_ROLLOUT_PERCENTAGES,
	type FleetHeartbeatPayload,
	type FleetReleaseChannel,
	type FleetReleaseCheckResponse,
	type RegisterFleetNodeInput,
} from "@dental/shared";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	fleetNodes,
	type FleetNodeRow,
	proactiveClinicalAlerts,
} from "../../db/schema.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";

const logger = createApiLogger("fleetControlService");

const HEARTBEAT_MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const CANARY_ROLLBACK_KILL_SWITCH_BPS = 1000; // 10%
const DISK_WARNING_THRESHOLD_MB = 5120;
const FN_EXPIRY_WARNING_DAYS = 30;

const seenHeartbeatNonces = new BoundedTtlMap<string, true>({
	maxEntries: 20_000,
	ttlMs: 10 * 60 * 1000,
	touchOnGet: false,
});

export interface FleetReleasePolicyConfig {
	readonly latestVersion: string;
	readonly killSwitchForced?: boolean | undefined;
	/**
	 * Optional fleet-wide kill-switch signal fetched from Zero-PHI `dente_control_plane`
	 * (`apps/control-plane/src/services/releaseManager.ts`). Fail-closed: when true,
	 * updates are blocked for non-pinned nodes without relaxing tenant FORCE RLS.
	 */
	readonly globalKillSwitchActive?: boolean | undefined;
	/**
	 * Optional fleet-wide canary rollback rate (0..10000 bps) aggregated across anonymized
	 * nodes in Zero-PHI `dente_control_plane`. Never leaks foreign tenant IDs.
	 */
	readonly globalCanaryRollbackRateBps?: number | undefined;
	readonly rollbackWindowHours?: number | undefined;
}

const DEFAULT_TARGET_APP_VERSION =
	process.env.DENTE_FLEET_TARGET_VERSION?.trim() || "2026.12.0";

export class FleetAuthError extends Error {
	readonly statusCode: number;
	readonly errorCode: string;

	constructor(statusCode: number, errorCode: string, message: string) {
		super(message);
		this.name = "FleetAuthError";
		this.statusCode = statusCode;
		this.errorCode = errorCode;
	}
}

export interface FleetNodeView {
	readonly id: string;
	readonly organizationId: string;
	readonly clinicId: string | null;
	readonly nodeFingerprint: string;
	readonly releaseChannel: FleetReleaseChannel;
	readonly pinnedVersion: string | null;
	readonly appVersion: string;
	readonly migrationHead: string;
	readonly osPlatform: string;
	readonly diskFreeMb: number | null;
	readonly lastBackupAt: string | null;
	readonly lastRestoreDrillOk: boolean | null;
	readonly fnExpiresAt: string | null;
	readonly daysUntilFnExpiry: number | null;
	readonly dlqTotalCount: number;
	readonly rollbackEventsCount: number;
	readonly lastRollbackAt: string | null;
	readonly lastHeartbeatAt: string;
	readonly createdAt: string;
}

function toFleetNodeView(row: FleetNodeRow): FleetNodeView {
	let daysUntilFnExpiry: number | null = null;
	if (row.fnExpiresAt) {
		const expMs = Date.parse(`${row.fnExpiresAt}T00:00:00Z`);
		if (Number.isFinite(expMs)) {
			daysUntilFnExpiry = Math.ceil((expMs - Date.now()) / (24 * 60 * 60 * 1000));
		}
	}
	return {
		id: row.id,
		organizationId: row.organizationId,
		clinicId: row.clinicId ?? null,
		nodeFingerprint: row.nodeFingerprint,
		releaseChannel: row.releaseChannel,
		pinnedVersion: row.pinnedVersion ?? null,
		appVersion: row.appVersion,
		migrationHead: row.migrationHead,
		osPlatform: row.osPlatform,
		diskFreeMb: row.diskFreeMb ?? null,
		lastBackupAt: row.lastBackupAt ? row.lastBackupAt.toISOString() : null,
		lastRestoreDrillOk: row.lastRestoreDrillOk ?? null,
		fnExpiresAt: row.fnExpiresAt ?? null,
		daysUntilFnExpiry,
		dlqTotalCount: row.dlqTotalCount,
		rollbackEventsCount: row.rollbackEventsCount,
		lastRollbackAt: row.lastRollbackAt ? row.lastRollbackAt.toISOString() : null,
		lastHeartbeatAt: row.lastHeartbeatAt.toISOString(),
		createdAt: row.createdAt.toISOString(),
	};
}

export function buildFleetHeartbeatSigningMessage(input: {
	readonly nodeFingerprint: string;
	readonly appVersion: string;
	readonly migrationHead: string;
	readonly dlqTotalCount: number;
	readonly timestampMs: number;
	readonly nonce: string;
}): Buffer {
	return Buffer.from(
		`DENTE_FLEET_HB_V1:${input.nodeFingerprint}:${input.appVersion}:${input.migrationHead}:${input.dlqTotalCount}:${input.timestampMs}:${input.nonce}`,
		"utf8",
	);
}

export function signFleetHeartbeatEd25519(
	input: Omit<FleetHeartbeatPayload, "signatureBase64Url">,
	privateKeyPem: string,
): string {
	const msg = buildFleetHeartbeatSigningMessage(input);
	const privateKey = crypto.createPrivateKey({ key: privateKeyPem, format: "pem" });
	return crypto.sign(null, msg, privateKey).toString("base64url");
}

export function verifyFleetHeartbeatEd25519(params: {
	readonly payload: FleetHeartbeatPayload;
	readonly publicKeyPem: string;
	readonly maxClockSkewMs?: number | undefined;
}): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
	const maxSkew = params.maxClockSkewMs ?? HEARTBEAT_MAX_CLOCK_SKEW_MS;
	const now = Date.now();
	if (
		!Number.isFinite(params.payload.timestampMs) ||
		Math.abs(now - params.payload.timestampMs) > maxSkew
	) {
		return { ok: false, reason: "HEARTBEAT_TIMESTAMP_EXPIRED" };
	}

	const nonceKey = `${params.payload.nodeFingerprint}:${params.payload.nonce}`;
	if (seenHeartbeatNonces.has(nonceKey)) {
		return { ok: false, reason: "HEARTBEAT_REPLAY_DETECTED" };
	}

	const msg = buildFleetHeartbeatSigningMessage(params.payload);
	const sigBuf = Buffer.from(params.payload.signatureBase64Url, "base64url");
	if (sigBuf.byteLength !== 64) {
		return { ok: false, reason: "INVALID_ED25519_SIGNATURE_LENGTH" };
	}

	try {
		const pubKey = crypto.createPublicKey({
			key: params.publicKeyPem,
			format: "pem",
		});
		const valid = crypto.verify(null, msg, pubKey, sigBuf);
		if (!valid) {
			return { ok: false, reason: "INVALID_ED25519_SIGNATURE" };
		}
	} catch (err) {
		logger.warn(
			{ err: safeLogError(err), nodeFingerprint: params.payload.nodeFingerprint },
			"Ошибка криптографической проверки хартбита узла",
		);
		return { ok: false, reason: "ED25519_VERIFY_ERROR" };
	}

	seenHeartbeatNonces.set(nonceKey, true);
	return { ok: true };
}

export function computeNodeRolloutBucket(nodeFingerprint: string): number {
	const digest = crypto.createHash("sha256").update(nodeFingerprint, "utf8").digest();
	const val = digest.readUInt16BE(0);
	return val % 100;
}

export async function registerOrUpdateFleetNodeInTx(
	tx: TenantDb,
	organizationId: string,
	input: RegisterFleetNodeInput,
): Promise<FleetNodeView> {
	const [existing] = await tx
		.select()
		.from(fleetNodes)
		.where(eq(fleetNodes.nodeFingerprint, input.nodeFingerprint))
		.limit(1);

	if (existing && existing.organizationId !== organizationId) {
		throw new FleetAuthError(
			409,
			"FleetNodeOwnershipConflict",
			"Узел с таким идентификатором уже зарегистрирован в другой организации.",
		);
	}

	const now = new Date();
	if (existing) {
		const [updated] = await tx
			.update(fleetNodes)
			.set({
				clinicId: input.clinicId ?? existing.clinicId,
				ed25519PublicKeyPem: input.ed25519PublicKeyPem,
				releaseChannel: input.releaseChannel,
				pinnedVersion: input.pinnedVersion ?? existing.pinnedVersion,
				appVersion: input.appVersion,
				migrationHead: input.migrationHead,
				osPlatform: input.osPlatform,
				lastHeartbeatAt: now,
			})
			.where(
				and(
					eq(fleetNodes.id, existing.id),
					eq(fleetNodes.organizationId, organizationId),
				),
			)
			.returning();
		if (!updated) {
			throw new Error("Не удалось обновить узел клиники.");
		}
		return toFleetNodeView(updated);
	}

	const [created] = await tx
		.insert(fleetNodes)
		.values({
			organizationId,
			clinicId: input.clinicId ?? null,
			nodeFingerprint: input.nodeFingerprint,
			ed25519PublicKeyPem: input.ed25519PublicKeyPem,
			releaseChannel: input.releaseChannel,
			pinnedVersion: input.pinnedVersion ?? null,
			appVersion: input.appVersion,
			migrationHead: input.migrationHead,
			osPlatform: input.osPlatform,
			lastHeartbeatAt: now,
			createdAt: now,
		})
		.returning();

	if (!created) {
		throw new Error("Не удалось зарегистрировать узел клиники.");
	}
	return toFleetNodeView(created);
}

export async function listFleetNodesInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<FleetNodeView[]> {
	const rows = await tx
		.select()
		.from(fleetNodes)
		.where(eq(fleetNodes.organizationId, organizationId))
		.orderBy(desc(fleetNodes.lastHeartbeatAt));
	return rows.map(toFleetNodeView);
}

async function upsertFleetHealthAlertInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly dedupeKey: string;
		readonly severity: "warning" | "critical";
		readonly title: string;
		readonly message: string;
		readonly payloadJson: Record<string, unknown>;
	},
): Promise<void> {
	const now = new Date();
	const expiresAt = new Date(now.getTime() + 48 * 60 * 60_000);
	await tx
		.insert(proactiveClinicalAlerts)
		.values({
			organizationId: params.organizationId,
			alertDomain: "fleet_health",
			dedupeKey: params.dedupeKey,
			severity: params.severity,
			title: params.title,
			message: params.message,
			payloadJson: params.payloadJson,
			status: "active",
			expiresAt,
			updatedAt: now,
		})
		.onConflictDoUpdate({
			target: [
				proactiveClinicalAlerts.organizationId,
				proactiveClinicalAlerts.alertDomain,
				proactiveClinicalAlerts.dedupeKey,
			],
			set: {
				severity: params.severity,
				title: params.title,
				message: params.message,
				payloadJson: params.payloadJson,
				status: "active",
				expiresAt,
				updatedAt: now,
			},
		});
}

export async function recordFleetHeartbeatInTx(
	tx: TenantDb,
	organizationId: string,
	payload: FleetHeartbeatPayload,
): Promise<FleetNodeView> {
	const [node] = await tx
		.select()
		.from(fleetNodes)
		.where(
			and(
				eq(fleetNodes.organizationId, organizationId),
				eq(fleetNodes.nodeFingerprint, payload.nodeFingerprint),
			),
		)
		.limit(1);

	if (!node) {
		throw new FleetAuthError(
			404,
			"FleetNodeNotFound",
			"Узел клиники не найден в реестре.",
		);
	}

	const now = new Date();
	const nextRollbackCount = payload.rollbackDetected
		? node.rollbackEventsCount + 1
		: node.rollbackEventsCount;

	const [updated] = await tx
		.update(fleetNodes)
		.set({
			clinicId: payload.clinicId ?? node.clinicId,
			appVersion: payload.appVersion,
			migrationHead: payload.migrationHead,
			osPlatform: payload.osPlatform,
			diskFreeMb: payload.diskFreeMb,
			lastBackupAt: payload.lastBackupAt
				? new Date(payload.lastBackupAt)
				: node.lastBackupAt,
			lastRestoreDrillOk:
				payload.lastRestoreDrillOk !== undefined
					? payload.lastRestoreDrillOk
					: node.lastRestoreDrillOk,
			fnExpiresAt:
				payload.fnExpiresAt !== undefined
					? payload.fnExpiresAt
					: node.fnExpiresAt,
			dlqTotalCount: payload.dlqTotalCount,
			rollbackEventsCount: nextRollbackCount,
			lastRollbackAt: payload.rollbackDetected ? now : node.lastRollbackAt,
			lastHeartbeatAt: now,
		})
		.where(
			and(
				eq(fleetNodes.id, node.id),
				eq(fleetNodes.organizationId, organizationId),
			),
		)
		.returning();

	if (!updated) {
		throw new Error("Не удалось обновить статус узла.");
	}

	if (payload.diskFreeMb < DISK_WARNING_THRESHOLD_MB) {
		await upsertFleetHealthAlertInTx(tx, {
			organizationId,
			dedupeKey: `disk_low:${node.id}`,
			severity: payload.diskFreeMb < 2048 ? "critical" : "warning",
			title: "Мало свободного места на сервере клиники",
			message: `На диске сервера осталось ${payload.diskFreeMb} МБ свободного места. Освободите место для сохранения снимков и резервных копий.`,
			payloadJson: { nodeId: node.id, diskFreeMb: payload.diskFreeMb },
		});
	}

	const view = toFleetNodeView(updated);
	if (
		view.daysUntilFnExpiry !== null &&
		view.daysUntilFnExpiry <= FN_EXPIRY_WARNING_DAYS
	) {
		await upsertFleetHealthAlertInTx(tx, {
			organizationId,
			dedupeKey: `fn_expiry:${node.id}`,
			severity: view.daysUntilFnExpiry <= 7 ? "critical" : "warning",
			title: "Истекает срок фискального накопителя кассы",
			message:
				view.daysUntilFnExpiry <= 0
					? "Срок действия фискального накопителя истёк. Требуется замена блока в кассовом аппарате."
					: `До окончания срока фискального накопителя осталось ${view.daysUntilFnExpiry} дн. Запланируйте замену заранее.`,
			payloadJson: {
				nodeId: node.id,
				fnExpiresAt: view.fnExpiresAt,
				daysUntilFnExpiry: view.daysUntilFnExpiry,
			},
		});
	}

	return view;
}

export async function evaluateFleetReleaseCheckInTx(
	tx: TenantDb,
	organizationId: string,
	params: {
		readonly nodeFingerprint: string;
		readonly currentVersion: string;
		readonly channelOverride?: FleetReleaseChannel | undefined;
		readonly policy?: FleetReleasePolicyConfig | undefined;
	},
): Promise<FleetReleaseCheckResponse> {
	const [node] = await tx
		.select()
		.from(fleetNodes)
		.where(
			and(
				eq(fleetNodes.organizationId, organizationId),
				eq(fleetNodes.nodeFingerprint, params.nodeFingerprint),
			),
		)
		.limit(1);

	if (!node) {
		throw new FleetAuthError(
			404,
			"FleetNodeNotFound",
			"Узел клиники не найден для проверки обновлений.",
		);
	}

	const effectiveChannel = params.channelOverride ?? node.releaseChannel;
	const rolloutPercentage = FLEET_ROLLOUT_PERCENTAGES[effectiveChannel];
	const latestVersion =
		params.policy?.latestVersion ?? DEFAULT_TARGET_APP_VERSION;
	const targetVersion =
		effectiveChannel === "pinned"
			? (node.pinnedVersion ?? params.currentVersion)
			: latestVersion;

	const windowHours = params.policy?.rollbackWindowHours ?? 24;
	const sinceDate = new Date(Date.now() - windowHours * 60 * 60 * 1000);

	// ROT-UPD-004: Strictly per-org fallback under FORCE RLS (tenant isolation stays intact).
	// Cross-tenant fleet-wide canary rollback rates and kill-switch authority live strictly in
	// Zero-PHI `dente_control_plane` (ReleaseManagerService.computeFleetCanaryRollbackStats).
	const canaryStats = await tx
		.select({
			totalCanary: sql<number>`count(*)::int`,
			rolledBackCanary: sql<number>`count(*) filter (where ${fleetNodes.rollbackEventsCount} > 0 and ${fleetNodes.lastRollbackAt} >= ${sinceDate})::int`,
		})
		.from(fleetNodes)
		.where(
			and(
				eq(fleetNodes.organizationId, organizationId),
				eq(fleetNodes.releaseChannel, "canary"),
			),
		);

	const totalCanary = Number(canaryStats[0]?.totalCanary ?? 0);
	const rolledBackCanary = Number(canaryStats[0]?.rolledBackCanary ?? 0);
	const localCanaryRollbackRateBps =
		totalCanary > 0
			? Math.round((rolledBackCanary * 10_000) / totalCanary)
			: 0;
	const rawGlobalBps = params.policy?.globalCanaryRollbackRateBps;
	const globalCanaryRollbackRateBps =
		typeof rawGlobalBps === "number" && Number.isFinite(rawGlobalBps)
			? Math.max(0, Math.min(10_000, Math.round(rawGlobalBps)))
			: undefined;
	const canaryRollbackRateBps =
		globalCanaryRollbackRateBps !== undefined
			? Math.max(localCanaryRollbackRateBps, globalCanaryRollbackRateBps)
			: localCanaryRollbackRateBps;

	const globalKillSwitchActive = Boolean(params.policy?.globalKillSwitchActive);
	const rollbackSpikeDetected =
		Boolean(params.policy?.killSwitchForced) ||
		globalKillSwitchActive ||
		(totalCanary > 0 && localCanaryRollbackRateBps >= CANARY_ROLLBACK_KILL_SWITCH_BPS);

	const updateAvailable =
		effectiveChannel !== "pinned" && targetVersion !== params.currentVersion;
	const bucket = computeNodeRolloutBucket(params.nodeFingerprint);
	const inRolloutBucket =
		effectiveChannel === "stable"
			? true
			: effectiveChannel === "pinned"
				? false
				: bucket < rolloutPercentage;

	const killSwitchActive = rollbackSpikeDetected && effectiveChannel !== "pinned";
	const updateAllowed =
		updateAvailable && inRolloutBucket && !killSwitchActive;

	let reason = "Обновление готово к установке.";
	if (effectiveChannel === "pinned") {
		reason = "Узел закреплён на фиксированной версии.";
	} else if (killSwitchActive) {
		reason = globalKillSwitchActive
			? "Автообновление приостановлено: включена глобальная остановка выпуска."
			: "Автообновление приостановлено: зафиксированы откаты на раннем канале.";
	} else if (!updateAvailable) {
		reason = "Установлена актуальная версия программы.";
	} else if (!inRolloutBucket) {
		reason = "Обновление раскатывается поэтапно, узел ожидает своей очереди.";
	}

	return {
		nodeFingerprint: params.nodeFingerprint,
		releaseChannel: effectiveChannel,
		currentVersion: params.currentVersion,
		targetVersion,
		updateAvailable,
		updateAllowed,
		rolloutPercentage,
		inRolloutBucket,
		killSwitchActive,
		canaryRollbackRateBps,
		reason,
	};
}

export function resetFleetNonceCacheForTest(): void {
	seenHeartbeatNonces.clear();
}
