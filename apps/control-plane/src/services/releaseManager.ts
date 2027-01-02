/**
 * Zero-PHI Release Manager (TUF-lite Ed25519 + Fleet-Wide Canary Kill-Switch).
 *
 * Security invariants:
 * - Ed25519 signature verification via `node:crypto` against explicit root public key pin list.
 * - Prototype-safe `keyId` lookup (`Object.prototype.hasOwnProperty.call`).
 * - Strict TUF-lite expiry check (`expiresAtIso > publishedAtIso`, default max TTL 72h).
 * - Monotonic anti-rollback `versionSeq` enforced transactionally per `(platform, channel)`.
 * - Fleet-wide canary rollback aggregation across ALL anonymized `node_fingerprint` records
 *   without leaking any `tenantId` or clinic metadata to callers.
 */

import {
	createHash,
	createPrivateKey,
	createPublicKey,
	sign,
	verify,
	type KeyObject,
} from "node:crypto";
import {
	DEFAULT_CANARY_ROLLBACK_THRESHOLD_BPS,
	isReleaseManifestExpired,
} from "@dental/shared/release";
import type { ControlPlaneRepository } from "../db/controlPlaneRepository.js";
import {
	ControlPlaneBillingError,
	createControlPlaneLogger,
	type ControlPlaneLogger,
} from "../types/controlPlaneTypes.js";
import {
	artifactToSignedManifest,
	canonicalizeReleaseManifestForSigning,
	EvaluateNodeUpdateInputSchema,
	FleetNodeReleaseHeartbeatInputSchema,
	parseMigrationOrdinal,
	PublishReleaseArtifactInputSchema,
	SetReleaseKillSwitchInputSchema,
	type CanaryRollbackStatsQuery,
	type EvaluateNodeUpdateInput,
	type FleetCanaryRollbackStats,
	type FleetNodeReleaseHeartbeatInput,
	type FleetNodeReleaseHeartbeatRecord,
	type ListReleaseArtifactsFilter,
	type NodeUpdateEvaluationResult,
	type PublishReleaseArtifactInput,
	type ReleaseArtifactWithRollout,
	type SetReleaseKillSwitchInput,
	type SignedReleaseManifest,
	type TenantReleasePinRecord,
	type UpsertTenantReleasePinInput,
} from "../types/releaseTypes.js";

const ED25519_SIGNATURE_BYTES = 64;
const MS_PER_HOUR = 60 * 60 * 1000;
export const DEFAULT_MAX_MANIFEST_TTL_HOURS = 72;
export const DEFAULT_CANARY_WINDOW_HOURS = 24;
export { DEFAULT_CANARY_ROLLBACK_THRESHOLD_BPS };
export const DEFAULT_CANARY_MIN_SAMPLE_SIZE = 5;

export type ManifestVerifyFailureReason =
	| "INVALID_SCHEMA"
	| "ROOT_KEYS_NOT_CONFIGURED"
	| "UNKNOWN_RELEASE_KEY_ID"
	| "MANIFEST_EXPIRED"
	| "MANIFEST_TTL_TOO_LONG"
	| "INVALID_RELEASE_SIGNATURE";

export type ManifestVerifyResult =
	| { readonly ok: true; readonly manifest: SignedReleaseManifest }
	| { readonly ok: false; readonly reason: ManifestVerifyFailureReason; readonly message: string };

export interface ReleaseManagerConfig {
	readonly trustedRootPublicKeys?: Readonly<Record<string, string | KeyObject>> | undefined;
	readonly isProduction?: boolean | undefined;
	readonly maxManifestTtlHours?: number | undefined;
	readonly canaryWindowHours?: number | undefined;
	readonly canaryRollbackThresholdBps?: number | undefined;
	readonly canaryMinSampleSize?: number | undefined;
	readonly globalKillSwitchForced?: boolean | undefined;
	readonly allowedArtifactHosts?: readonly string[] | undefined;
	readonly nowFn?: (() => number) | undefined;
	readonly logger?: ControlPlaneLogger | undefined;
}

const RELEASE_VERSION_RE = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?$/;

/**
 * Compares dot-separated numeric release versions (SemVer/CalVer, optional prerelease).
 * Returns -1, 0, 1, or null when either version cannot be parsed (fail-closed anti-downgrade).
 */
export function compareReleaseVersions(leftRaw: string, rightRaw: string): number | null {
	const leftMatch = RELEASE_VERSION_RE.exec(leftRaw.trim());
	const rightMatch = RELEASE_VERSION_RE.exec(rightRaw.trim());
	if (!leftMatch?.[1] || !rightMatch?.[1]) return null;
	const leftNums = leftMatch[1].split(".").map((part) => Number.parseInt(part, 10));
	const rightNums = rightMatch[1].split(".").map((part) => Number.parseInt(part, 10));
	if (leftNums.some((n) => !Number.isSafeInteger(n)) || rightNums.some((n) => !Number.isSafeInteger(n))) {
		return null;
	}
	const maxLen = Math.max(leftNums.length, rightNums.length);
	for (let i = 0; i < maxLen; i += 1) {
		const l = leftNums[i] ?? 0;
		const r = rightNums[i] ?? 0;
		if (l !== r) return l > r ? 1 : -1;
	}
	const leftPre = leftMatch[2];
	const rightPre = rightMatch[2];
	if (!leftPre && !rightPre) return 0;
	if (!leftPre) return 1;
	if (!rightPre) return -1;
	const leftIds = leftPre.split(".");
	const rightIds = rightPre.split(".");
	const maxPre = Math.max(leftIds.length, rightIds.length);
	for (let i = 0; i < maxPre; i += 1) {
		const l = leftIds[i];
		const r = rightIds[i];
		if (l === undefined) return -1;
		if (r === undefined) return 1;
		const lNum = /^\d+$/.test(l) ? Number.parseInt(l, 10) : null;
		const rNum = /^\d+$/.test(r) ? Number.parseInt(r, 10) : null;
		if (lNum !== null && rNum !== null) {
			if (lNum !== rNum) return lNum > rNum ? 1 : -1;
			continue;
		}
		if (lNum !== null) return -1;
		if (rNum !== null) return 1;
		if (l !== r) return l > r ? 1 : -1;
	}
	return 0;
}

function toPublicKeyObject(key: string | KeyObject): KeyObject {
	return typeof key === "string" ? createPublicKey({ key, format: "pem" }) : key;
}

function toPrivateKeyObject(key: string | KeyObject): KeyObject {
	return typeof key === "string" ? createPrivateKey({ key, format: "pem" }) : key;
}

function decodeEd25519Signature(raw: string): Buffer | null {
	const trimmed = raw.trim();
	const isBase64Url = trimmed.includes("-") || trimmed.includes("_");
	const decoded = Buffer.from(trimmed, isBase64Url ? "base64url" : "base64");
	return decoded.byteLength === ED25519_SIGNATURE_BYTES ? decoded : null;
}

export function signReleaseManifestEd25519(
	unsigned: Omit<SignedReleaseManifest, "signatureEd25519">,
	privateKey: string | KeyObject,
): SignedReleaseManifest {
	const message = Buffer.from(canonicalizeReleaseManifestForSigning(unsigned), "utf8");
	const sigBase64 = sign(null, message, toPrivateKeyObject(privateKey)).toString("base64");
	return {
		...unsigned,
		signatureEd25519: sigBase64,
	};
}

export function verifyReleaseManifestEd25519(
	manifest: SignedReleaseManifest,
	trustedRootPublicKeys: Readonly<Record<string, string | KeyObject>>,
	options?: {
		readonly nowMs?: number | undefined;
		readonly maxManifestTtlHours?: number | undefined;
		readonly logger?: ControlPlaneLogger | undefined;
	},
): ManifestVerifyResult {
	const logger = options?.logger ?? createControlPlaneLogger(true);
	const keyNames = Object.keys(trustedRootPublicKeys);
	if (keyNames.length === 0) {
		return {
			ok: false,
			reason: "ROOT_KEYS_NOT_CONFIGURED",
			message: "Не настроены доверенные открытые ключи подписи релизов.",
		};
	}

	const nowMs = options?.nowMs ?? Date.now();
	if (isReleaseManifestExpired(manifest, nowMs)) {
		return {
			ok: false,
			reason: "MANIFEST_EXPIRED",
			message: "Срок действия манифеста релиза истёк.",
		};
	}

	const maxTtlHours = options?.maxManifestTtlHours ?? DEFAULT_MAX_MANIFEST_TTL_HOURS;
	const publishedMs = Date.parse(manifest.publishedAtIso);
	const expiresMs = Date.parse(manifest.expiresAtIso);
	if (
		!Number.isFinite(publishedMs) ||
		!Number.isFinite(expiresMs) ||
		expiresMs - publishedMs > maxTtlHours * MS_PER_HOUR
	) {
		return {
			ok: false,
			reason: "MANIFEST_TTL_TOO_LONG",
			message: `Срок действия манифеста превышает допустимые ${maxTtlHours} ч.`,
		};
	}

	if (!Object.prototype.hasOwnProperty.call(trustedRootPublicKeys, manifest.keyId)) {
		return {
			ok: false,
			reason: "UNKNOWN_RELEASE_KEY_ID",
			message: `Неизвестный идентификатор ключа подписи "${manifest.keyId}".`,
		};
	}
	const trustedEntry = trustedRootPublicKeys[manifest.keyId];
	if (!trustedEntry) {
		return {
			ok: false,
			reason: "UNKNOWN_RELEASE_KEY_ID",
			message: `Пустая запись ключа подписи "${manifest.keyId}".`,
		};
	}

	const sigBuf = decodeEd25519Signature(manifest.signatureEd25519);
	if (!sigBuf) {
		return {
			ok: false,
			reason: "INVALID_RELEASE_SIGNATURE",
			message: "Некорректная длина подписи Ed25519.",
		};
	}

	try {
		const pubKey = toPublicKeyObject(trustedEntry);
		if (pubKey.asymmetricKeyType !== "ed25519") {
			return {
				ok: false,
				reason: "INVALID_RELEASE_SIGNATURE",
				message: "Ключ проверки подписи должен использовать алгоритм Ed25519.",
			};
		}
		const message = Buffer.from(canonicalizeReleaseManifestForSigning(manifest), "utf8");
		const valid = verify(null, message, pubKey, sigBuf);
		if (!valid) {
			return {
				ok: false,
				reason: "INVALID_RELEASE_SIGNATURE",
				message: "Подпись Ed25519 манифеста релиза не прошла проверку.",
			};
		}
	} catch (err) {
		logger.warn(
			{ keyId: manifest.keyId, err: err instanceof Error ? err.message : String(err) },
			"Release manifest Ed25519 verification error",
		);
		return {
			ok: false,
			reason: "INVALID_RELEASE_SIGNATURE",
			message: "Ошибка криптографической проверки подписи манифеста.",
		};
	}

	return { ok: true, manifest };
}

/**
 * Deterministic SHA-256 rollout bucket in [0, 99] based solely on node fingerprint.
 */
export function computeReleaseRolloutBucket(nodeFingerprint: string): number {
	const digest = createHash("sha256").update(nodeFingerprint, "utf8").digest();
	return digest.readUInt16BE(0) % 100;
}

export class ReleaseManagerService {
	private readonly repository: ControlPlaneRepository;
	private readonly trustedRootPublicKeys: Readonly<Record<string, string | KeyObject>>;
	private readonly isProduction: boolean;
	private readonly maxManifestTtlHours: number;
	private readonly canaryWindowHours: number;
	private readonly canaryRollbackThresholdBps: number;
	private readonly canaryMinSampleSize: number;
	private readonly globalKillSwitchForced: boolean;
	private readonly allowedArtifactHosts: ReadonlySet<string> | null;
	private readonly nowFn: () => number;
	private readonly logger: ControlPlaneLogger;

	constructor(repository: ControlPlaneRepository, config: ReleaseManagerConfig = {}) {
		this.repository = repository;
		this.trustedRootPublicKeys = config.trustedRootPublicKeys ?? {};
		this.isProduction =
			config.isProduction ?? process.env.NODE_ENV?.trim().toLowerCase() === "production";
		this.maxManifestTtlHours = config.maxManifestTtlHours ?? DEFAULT_MAX_MANIFEST_TTL_HOURS;
		this.canaryWindowHours = config.canaryWindowHours ?? DEFAULT_CANARY_WINDOW_HOURS;
		this.canaryRollbackThresholdBps =
			config.canaryRollbackThresholdBps ?? DEFAULT_CANARY_ROLLBACK_THRESHOLD_BPS;
		this.canaryMinSampleSize = config.canaryMinSampleSize ?? DEFAULT_CANARY_MIN_SAMPLE_SIZE;
		this.globalKillSwitchForced = Boolean(config.globalKillSwitchForced);
		this.allowedArtifactHosts =
			config.allowedArtifactHosts && config.allowedArtifactHosts.length > 0
				? new Set(config.allowedArtifactHosts.map((h) => h.trim().toLowerCase()))
				: null;
		this.nowFn = config.nowFn ?? Date.now;
		this.logger = config.logger ?? createControlPlaneLogger(true);
	}

	hasConfiguredRootKeys(): boolean {
		return Object.keys(this.trustedRootPublicKeys).length > 0;
	}

	private assertAllowedArtifactHost(rawUrl: string): void {
		if (!this.allowedArtifactHosts) {
			if (this.isProduction) {
				throw new ControlPlaneBillingError(
					503,
					"RELEASE_ALLOWED_HOSTS_NOT_CONFIGURED",
					"Не задан список доверенных хостов артефактов обновлений.",
				);
			}
			return;
		}
		const host = new URL(rawUrl).hostname.toLowerCase();
		if (!this.allowedArtifactHosts.has(host)) {
			throw new ControlPlaneBillingError(
				400,
				"DISALLOWED_ARTIFACT_HOST",
				`Хост артефакта "${host}" не входит в доверенный список.`,
			);
		}
	}

	async publishRelease(rawInput: PublishReleaseArtifactInput): Promise<ReleaseArtifactWithRollout> {
		const parsed = PublishReleaseArtifactInputSchema.safeParse(rawInput);
		if (!parsed.success) {
			throw new ControlPlaneBillingError(
				400,
				"INVALID_RELEASE_MANIFEST",
				"Манифест релиза не прошёл проверку структуры.",
				{ issues: parsed.error.issues },
			);
		}

		if (parseMigrationOrdinal(parsed.data.manifest.minSchemaVersion) === null) {
			throw new ControlPlaneBillingError(
				400,
				"INVALID_RELEASE_MANIFEST",
				"Некорректная версия схемы minSchemaVersion в манифесте релиза.",
			);
		}

		if (!this.hasConfiguredRootKeys()) {
			throw new ControlPlaneBillingError(
				503,
				"RELEASE_ROOT_KEYS_NOT_CONFIGURED",
				"Сервер не настроен для проверки подписи релизов (отсутствуют корневые открытые ключи).",
			);
		}

		this.assertAllowedArtifactHost(parsed.data.manifest.artifactUrl);
		if (parsed.data.manifest.blockmapUrl) {
			this.assertAllowedArtifactHost(parsed.data.manifest.blockmapUrl);
		}

		const verified = verifyReleaseManifestEd25519(
			parsed.data.manifest,
			this.trustedRootPublicKeys,
			{
				nowMs: this.nowFn(),
				maxManifestTtlHours: this.maxManifestTtlHours,
				logger: this.logger,
			},
		);
		if (!verified.ok) {
			throw new ControlPlaneBillingError(
				400,
				verified.reason,
				verified.message,
			);
		}

		return this.repository.publishReleaseArtifact(parsed.data);
	}

	listReleases(filter?: ListReleaseArtifactsFilter): Promise<readonly ReleaseArtifactWithRollout[]> {
		return this.repository.listReleaseArtifacts(filter);
	}

	getReleaseById(releaseId: string): Promise<ReleaseArtifactWithRollout | null> {
		return this.repository.getReleaseArtifactById(releaseId);
	}

	async setKillSwitch(
		releaseId: string,
		rawInput: SetReleaseKillSwitchInput,
	): Promise<ReleaseArtifactWithRollout> {
		const parsed = SetReleaseKillSwitchInputSchema.safeParse(rawInput);
		if (!parsed.success) {
			throw new ControlPlaneBillingError(
				400,
				"VALIDATION_ERROR",
				"Некорректные параметры остановки выпуска.",
				{ issues: parsed.error.issues },
			);
		}
		const updated = await this.repository.setReleaseKillSwitch(releaseId, parsed.data);
		this.logger.warn(
			{
				audit: "release_kill_switch_changed",
				releaseId,
				active: parsed.data.active,
				rolloutPct: updated.rollout.rolloutPct,
				reason: updated.rollout.killSwitchReason,
				changedAtIso: new Date(this.nowFn()).toISOString(),
			},
			"Release kill-switch state updated",
		);
		return updated;
	}

	upsertTenantPin(input: UpsertTenantReleasePinInput): Promise<TenantReleasePinRecord> {
		return this.repository.upsertTenantReleasePin(input);
	}

	async recordNodeHeartbeat(
		rawInput: FleetNodeReleaseHeartbeatInput,
	): Promise<{
		readonly heartbeat: FleetNodeReleaseHeartbeatRecord;
		readonly canaryStats: FleetCanaryRollbackStats;
	}> {
		const parsed = FleetNodeReleaseHeartbeatInputSchema.safeParse(rawInput);
		if (!parsed.success) {
			throw new ControlPlaneBillingError(
				400,
				"VALIDATION_ERROR",
				"Некорректный формат телеметрии узла.",
				{ issues: parsed.error.issues },
			);
		}
		const heartbeat = await this.repository.upsertFleetNodeReleaseHeartbeat(parsed.data);
		const canaryStats = await this.computeFleetCanaryRollbackStats({
			platform: parsed.data.platform,
		});
		return { heartbeat, canaryStats };
	}

	computeFleetCanaryRollbackStats(
		query?: CanaryRollbackStatsQuery,
	): Promise<FleetCanaryRollbackStats> {
		return this.repository.getFleetCanaryRollbackStats({
			platform: query?.platform,
			windowHours: query?.windowHours ?? this.canaryWindowHours,
			rollbackThresholdBps: query?.rollbackThresholdBps ?? this.canaryRollbackThresholdBps,
			minCanarySample: query?.minCanarySample ?? this.canaryMinSampleSize,
			nowMs: query?.nowMs ?? this.nowFn(),
		});
	}

	async evaluateUpdateForNode(
		rawInput: EvaluateNodeUpdateInput,
	): Promise<NodeUpdateEvaluationResult> {
		const parsed = EvaluateNodeUpdateInputSchema.safeParse(rawInput);
		if (!parsed.success) {
			throw new ControlPlaneBillingError(
				400,
				"VALIDATION_ERROR",
				"Некорректный запрос проверки обновлений.",
				{ issues: parsed.error.issues },
			);
		}
		const input = parsed.data;
		const nowMs = this.nowFn();

		// 1. Pinned clinics stay immune to auto-rollout and global kill-switches.
		if (input.tenantId) {
			const pin = await this.repository.getTenantReleasePin(input.tenantId, input.platform);
			if (pin) {
				return {
					platform: input.platform,
					requestedChannel: input.channel,
					effectiveChannel: "pinned",
					currentVersion: input.currentVersion,
					targetVersion: pin.pinnedVersion,
					pinnedVersion: pin.pinnedVersion,
					updateAvailable: false,
					updateAllowed: false,
					rolloutPct: 0,
					inRolloutBucket: false,
					killSwitchActive: false,
					canaryRollbackRateBps: 0,
					activeCanaryNodes: 0,
					blockedReason: "PINNED",
					reason: "Для этой клиники закреплена фиксированная версия.",
					manifest: null,
				};
			}
		}

		if (input.channel === "pinned") {
			return {
				platform: input.platform,
				requestedChannel: input.channel,
				effectiveChannel: "pinned",
				currentVersion: input.currentVersion,
				targetVersion: input.currentVersion,
				pinnedVersion: input.currentVersion,
				updateAvailable: false,
				updateAllowed: false,
				rolloutPct: 0,
				inRolloutBucket: false,
				killSwitchActive: false,
				canaryRollbackRateBps: 0,
				activeCanaryNodes: 0,
				blockedReason: "PINNED",
				reason: "Узел закреплён на текущей версии.",
				manifest: null,
			};
		}

		// 2. Fleet-wide canary rollback stats across ALL tenants (Zero-PHI aggregate).
		const canaryStats = await this.computeFleetCanaryRollbackStats({
			platform: input.platform,
			nowMs,
		});

		const candidates = await this.repository.listReleaseArtifacts({
			platform: input.platform,
			channel: input.channel,
			includeRevoked: false,
			limit: 5,
		});
		const latest = candidates[0];
		if (!latest) {
			return {
				platform: input.platform,
				requestedChannel: input.channel,
				effectiveChannel: input.channel,
				currentVersion: input.currentVersion,
				targetVersion: null,
				pinnedVersion: null,
				updateAvailable: false,
				updateAllowed: false,
				rolloutPct: 0,
				inRolloutBucket: false,
				killSwitchActive: this.globalKillSwitchForced || canaryStats.killSwitchTriggered,
				canaryRollbackRateBps: canaryStats.rollbackRateBps,
				activeCanaryNodes: canaryStats.activeCanaryNodes,
				blockedReason: "NO_RELEASE_AVAILABLE",
				reason: "Для выбранного канала пока нет опубликованных обновлений.",
				manifest: null,
			};
		}

		const { artifact, rollout } = latest;
		const versionComparison =
			input.currentVersionSeq === 0
				? compareReleaseVersions(artifact.version, input.currentVersion)
				: null;
		const versionNewer =
			input.currentVersionSeq > 0
				? artifact.versionSeq > input.currentVersionSeq
				: versionComparison !== null && versionComparison > 0;

		const killSwitchActive =
			this.globalKillSwitchForced ||
			canaryStats.killSwitchTriggered ||
			rollout.killSwitchActive;

		const bucket = computeReleaseRolloutBucket(input.nodeFingerprint);
		const inRolloutBucket =
			rollout.rolloutPct >= 100
				? true
				: rollout.rolloutPct <= 0
					? false
					: bucket < rollout.rolloutPct;

		if (!versionNewer) {
			return {
				platform: input.platform,
				requestedChannel: input.channel,
				effectiveChannel: input.channel,
				currentVersion: input.currentVersion,
				targetVersion: artifact.version,
				pinnedVersion: null,
				updateAvailable: false,
				updateAllowed: false,
				rolloutPct: rollout.rolloutPct,
				inRolloutBucket,
				killSwitchActive,
				canaryRollbackRateBps: canaryStats.rollbackRateBps,
				activeCanaryNodes: canaryStats.activeCanaryNodes,
				blockedReason: "UP_TO_DATE",
				reason: "Установлена актуальная версия.",
				manifest: null,
			};
		}

		if (killSwitchActive) {
			return {
				platform: input.platform,
				requestedChannel: input.channel,
				effectiveChannel: input.channel,
				currentVersion: input.currentVersion,
				targetVersion: artifact.version,
				pinnedVersion: null,
				updateAvailable: true,
				updateAllowed: false,
				rolloutPct: rollout.rolloutPct,
				inRolloutBucket,
				killSwitchActive: true,
				canaryRollbackRateBps: canaryStats.rollbackRateBps,
				activeCanaryNodes: canaryStats.activeCanaryNodes,
				blockedReason: "KILL_SWITCH_ACTIVE",
				reason:
					rollout.killSwitchReason ??
					"Автообновление временно приостановлено из-за откатов на раннем канале.",
				manifest: null,
			};
		}

		// Fail-closed re-verification of stored manifest expiry & Ed25519 signature.
		const signedManifest = artifactToSignedManifest(artifact);
		if (isReleaseManifestExpired(signedManifest, nowMs)) {
			return {
				platform: input.platform,
				requestedChannel: input.channel,
				effectiveChannel: input.channel,
				currentVersion: input.currentVersion,
				targetVersion: artifact.version,
				pinnedVersion: null,
				updateAvailable: true,
				updateAllowed: false,
				rolloutPct: rollout.rolloutPct,
				inRolloutBucket,
				killSwitchActive: false,
				canaryRollbackRateBps: canaryStats.rollbackRateBps,
				activeCanaryNodes: canaryStats.activeCanaryNodes,
				blockedReason: "MANIFEST_EXPIRED",
				reason: "Срок действия манифеста обновления истёк.",
				manifest: null,
			};
		}

		if (!this.hasConfiguredRootKeys() && this.isProduction) {
			return {
				platform: input.platform,
				requestedChannel: input.channel,
				effectiveChannel: input.channel,
				currentVersion: input.currentVersion,
				targetVersion: artifact.version,
				pinnedVersion: null,
				updateAvailable: true,
				updateAllowed: false,
				rolloutPct: rollout.rolloutPct,
				inRolloutBucket,
				killSwitchActive: false,
				canaryRollbackRateBps: canaryStats.rollbackRateBps,
				activeCanaryNodes: canaryStats.activeCanaryNodes,
				blockedReason: "SIGNATURE_INVALID",
				reason: "Не настроены доверенные корневые открытые ключи проверки релизов.",
				manifest: null,
			};
		}

		if (!this.allowedArtifactHosts && this.isProduction) {
			return {
				platform: input.platform,
				requestedChannel: input.channel,
				effectiveChannel: input.channel,
				currentVersion: input.currentVersion,
				targetVersion: artifact.version,
				pinnedVersion: null,
				updateAvailable: true,
				updateAllowed: false,
				rolloutPct: rollout.rolloutPct,
				inRolloutBucket,
				killSwitchActive: false,
				canaryRollbackRateBps: canaryStats.rollbackRateBps,
				activeCanaryNodes: canaryStats.activeCanaryNodes,
				blockedReason: "SIGNATURE_INVALID",
				reason: "Не задан список доверенных хостов артефактов обновлений.",
				manifest: null,
			};
		}

		if (this.hasConfiguredRootKeys()) {
			const verifyRes = verifyReleaseManifestEd25519(
				signedManifest,
				this.trustedRootPublicKeys,
				{
					nowMs,
					maxManifestTtlHours: this.maxManifestTtlHours,
					logger: this.logger,
				},
			);
			if (!verifyRes.ok) {
				return {
					platform: input.platform,
					requestedChannel: input.channel,
					effectiveChannel: input.channel,
					currentVersion: input.currentVersion,
					targetVersion: artifact.version,
					pinnedVersion: null,
					updateAvailable: true,
					updateAllowed: false,
					rolloutPct: rollout.rolloutPct,
					inRolloutBucket,
					killSwitchActive: false,
					canaryRollbackRateBps: canaryStats.rollbackRateBps,
					activeCanaryNodes: canaryStats.activeCanaryNodes,
					blockedReason: "SIGNATURE_INVALID",
					reason: verifyRes.message,
					manifest: null,
				};
			}
		}

		if (input.nativeVersionCode < artifact.minNativeVersionCode) {
			return {
				platform: input.platform,
				requestedChannel: input.channel,
				effectiveChannel: input.channel,
				currentVersion: input.currentVersion,
				targetVersion: artifact.version,
				pinnedVersion: null,
				updateAvailable: true,
				updateAllowed: false,
				rolloutPct: rollout.rolloutPct,
				inRolloutBucket,
				killSwitchActive: false,
				canaryRollbackRateBps: canaryStats.rollbackRateBps,
				activeCanaryNodes: canaryStats.activeCanaryNodes,
				blockedReason: "MIN_NATIVE_VERSION_REQUIRED",
				reason: "Сначала обновите установленное приложение до новой базовой версии.",
				manifest: null,
			};
		}

		const requiredOrdinal = parseMigrationOrdinal(artifact.minSchemaVersion);
		if (requiredOrdinal === null) {
			return {
				platform: input.platform,
				requestedChannel: input.channel,
				effectiveChannel: input.channel,
				currentVersion: input.currentVersion,
				targetVersion: artifact.version,
				pinnedVersion: null,
				updateAvailable: true,
				updateAllowed: false,
				rolloutPct: rollout.rolloutPct,
				inRolloutBucket,
				killSwitchActive: false,
				canaryRollbackRateBps: canaryStats.rollbackRateBps,
				activeCanaryNodes: canaryStats.activeCanaryNodes,
				blockedReason: "MIN_SCHEMA_VERSION_REQUIRED",
				reason: "Не удалось определить требуемую версию структуры базы данных.",
				manifest: null,
			};
		}
		if (input.migrationHead) {
			const currentOrdinal = parseMigrationOrdinal(input.migrationHead);
			if (currentOrdinal === null || currentOrdinal < requiredOrdinal) {
				return {
					platform: input.platform,
					requestedChannel: input.channel,
					effectiveChannel: input.channel,
					currentVersion: input.currentVersion,
					targetVersion: artifact.version,
					pinnedVersion: null,
					updateAvailable: true,
					updateAllowed: false,
					rolloutPct: rollout.rolloutPct,
					inRolloutBucket,
					killSwitchActive: false,
					canaryRollbackRateBps: canaryStats.rollbackRateBps,
					activeCanaryNodes: canaryStats.activeCanaryNodes,
					blockedReason: "MIN_SCHEMA_VERSION_REQUIRED",
					reason: "Требуется предварительное обновление структуры базы данных.",
					manifest: null,
				};
			}
		}

		if (!inRolloutBucket) {
			return {
				platform: input.platform,
				requestedChannel: input.channel,
				effectiveChannel: input.channel,
				currentVersion: input.currentVersion,
				targetVersion: artifact.version,
				pinnedVersion: null,
				updateAvailable: true,
				updateAllowed: false,
				rolloutPct: rollout.rolloutPct,
				inRolloutBucket: false,
				killSwitchActive: false,
				canaryRollbackRateBps: canaryStats.rollbackRateBps,
				activeCanaryNodes: canaryStats.activeCanaryNodes,
				blockedReason: "OUTSIDE_ROLLOUT_BUCKET",
				reason: "Обновление выходит поэтапно, узел ожидает своей очереди.",
				manifest: null,
			};
		}

		return {
			platform: input.platform,
			requestedChannel: input.channel,
			effectiveChannel: input.channel,
			currentVersion: input.currentVersion,
			targetVersion: artifact.version,
			pinnedVersion: null,
			updateAvailable: true,
			updateAllowed: true,
			rolloutPct: rollout.rolloutPct,
			inRolloutBucket: true,
			killSwitchActive: false,
			canaryRollbackRateBps: canaryStats.rollbackRateBps,
			activeCanaryNodes: canaryStats.activeCanaryNodes,
			blockedReason: null,
			reason: "Обновление готово к установке.",
			manifest: signedManifest,
		};
	}
}
