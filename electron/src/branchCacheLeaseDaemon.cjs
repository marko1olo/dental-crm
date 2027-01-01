"use strict";

/**
 * DENTE Dental CRM — Branch Cache Node Offline Escrow Lease Daemon (HYB-GAP-4 / DDL 0334)
 *
 * Runs on regional clinic `.exe` (`nodeRole = "branch_cache"`):
 * - Periodically refreshes the signed `0334` `Branch Offline Lease` via `POST /api/sync/branch-lease/refresh`.
 * - Durably stores signed deposit escrow quotas (`branch_deposit_escrow_reserves`) on disk via
 *   `writeJsonDurableSync` with strict `expires_at`, integer `*Kopecks`, and Cross-INN fiscal isolation.
 * - Tracks offline deposit deductions idempotently by `clientMutationId` (UUIDv7) and automatically
 *   executes `POST /api/sync/branch-lease/settle` + re-refresh as soon as WAN connectivity returns.
 */

const crypto = require("node:crypto");
const path = require("node:path");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { isHttpsOrStrictLoopbackUrl } = require("./lanBeaconDesktopBridge.cjs");
const {
	generateUuidV7,
	readJsonDurableSync,
	writeJsonDurableSync,
} = require("./zeroBrickFleetGuard.cjs");

const logger = createDesktopLogger("BranchCacheLeaseDaemon");

const DEFAULT_LEASE_REFRESH_INTERVAL_MS = 5 * 60_000;
const DEFAULT_MAX_LEASE_TTL_MS = 24 * 60 * 60_000;

function generateIdempotencyKey() {
	return generateUuidV7();
}

function toSafeKopecksInt(val) {
	if (typeof val === "bigint") {
		const n = Number(val);
		if (!Number.isSafeInteger(n) || n < 0) return null;
		return n;
	}
	if (typeof val === "number") {
		if (!Number.isSafeInteger(val) || val < 0) return null;
		return val;
	}
	if (typeof val === "string" && /^\d+$/.test(val.trim())) {
		const n = Number.parseInt(val.trim(), 10);
		if (!Number.isSafeInteger(n) || n < 0) return null;
		return n;
	}
	return null;
}

function resolveLeaseStatePath(userDataDir) {
	if (!userDataDir || typeof userDataDir !== "string") {
		throw new Error("userDataDir is required for BranchCacheLeaseDaemon");
	}
	return path.join(path.resolve(userDataDir), "branch-lease", "lease-state.json");
}

function buildInitialLeaseState() {
	return {
		version: 1,
		wanOnline: true,
		status: "no_lease",
		activeLease: null,
		pendingSettlements: [],
		settledMutationIds: [],
		lastRefreshAtIso: null,
		lastSettleAtIso: null,
		lastError: null,
		updatedAtIso: new Date().toISOString(),
	};
}

const CANONICAL_WALLET_SOURCE_TYPES = new Set(["family_group", "patient_advance"]);

function normalizeWalletSourceType(rawType, { allowLegacyAlias = false } = {}) {
	const cleaned = String(rawType || "").trim();
	if (CANONICAL_WALLET_SOURCE_TYPES.has(cleaned)) return cleaned;
	if (allowLegacyAlias && cleaned === "family_deposit") return "family_group";
	return null;
}

function normalizeEscrowReserves(rawReserves, options = {}) {
	if (!Array.isArray(rawReserves)) return [];
	const normalized = [];
	for (const item of rawReserves) {
		if (!item || typeof item !== "object") continue;
		const walletId = String(item.walletId || item.wallet_id || "").trim();
		const walletSourceType = normalizeWalletSourceType(
			item.walletSourceType || item.wallet_source_type || "family_group",
			options,
		);
		const sourceLegalInn = String(item.sourceLegalInn || item.source_legal_inn || "").trim();
		const reservedKopecks = toSafeKopecksInt(
			item.reservedKopecks ??
				item.reserved_kopecks ??
				item.reserveKopecks ??
				item.reserve_kopecks ??
				item.offlineSpendReserveKopecks ??
				item.offline_spend_reserve_kopecks,
		);
		const spentOfflineKopecks = toSafeKopecksInt(item.spentOfflineKopecks ?? item.spent_offline_kopecks ?? 0);
		if (!walletId || !walletSourceType || reservedKopecks === null || spentOfflineKopecks === null) continue;
		normalized.push({
			walletSourceType,
			walletId,
			sourceLegalInn,
			reservedKopecks,
			spentOfflineKopecks,
		});
	}
	return normalized;
}

function normalizeEscrowRequests(rawRequests) {
	if (!Array.isArray(rawRequests)) return [];
	const out = [];
	for (const item of rawRequests) {
		if (!item || typeof item !== "object") continue;
		const walletSourceType = normalizeWalletSourceType(item.walletSourceType);
		const walletId = String(item.walletId || "").trim();
		const requestedReserveKopecks = toSafeKopecksInt(item.requestedReserveKopecks ?? item.reserveKopecks);
		if (!walletSourceType || !walletId || requestedReserveKopecks === null) continue;
		out.push({ walletSourceType, walletId, requestedReserveKopecks });
	}
	return out;
}

/**
 * Canonical JSON payload mirroring `apps/api/src/services/fiscal/hybridBranchLeaseService.ts`.
 */
function buildCanonicalLeaseSigningPayload(lease) {
	return JSON.stringify({
		leaseId: lease.leaseId,
		organizationId: lease.organizationId || "",
		clinicId: lease.clinicId,
		deviceId: lease.deviceId,
		legalInn: lease.legalInn,
		leaseEpoch: lease.leaseEpoch,
		issuedAtIso: lease.issuedAtIso || "",
		expiresAtIso: lease.expiresAtIso,
		maxOfflineReceipts: Number.isInteger(lease.maxOfflineReceipts) ? lease.maxOfflineReceipts : 0,
		escrowReserves: (lease.escrowReserves || []).map((r) => ({
			walletSourceType: r.walletSourceType,
			walletId: r.walletId,
			reserveKopecks: r.reservedKopecks,
		})),
	});
}

function verifyBranchLeaseEd25519Signature({
	canonicalPayload,
	signatureB64,
	publicKeyPem,
	expectedLease,
}) {
	if (typeof publicKeyPem !== "string" || !publicKeyPem.trim()) {
		return { valid: false, code: "LEASE_PUBLIC_KEY_MISSING", error: "Не настроен закреплённый публичный ключ Ed25519 для проверки офлайн-аренды." };
	}
	if (typeof signatureB64 !== "string" || !signatureB64.trim()) {
		return { valid: false, code: "LEASE_SIGNATURE_MISSING", error: "В ответе сервера отсутствует Ed25519-подпись офлайн-аренды." };
	}
	if (typeof canonicalPayload !== "string" || !canonicalPayload) {
		return { valid: false, code: "LEASE_PAYLOAD_MISSING", error: "Отсутствует канонический payload офлайн-аренды." };
	}
	const sigBytes = Buffer.from(signatureB64.trim(), "base64");
	if (sigBytes.length !== 64) {
		return { valid: false, code: "LEASE_SIGNATURE_INVALID", error: "Некорректная длина Ed25519-подписи офлайн-аренды." };
	}
	let pubKey;
	try {
		pubKey = crypto.createPublicKey(publicKeyPem.trim());
	} catch (err) {
		return {
			valid: false,
			code: "LEASE_PUBLIC_KEY_INVALID",
			error: `Некорректный публичный ключ Ed25519: ${err instanceof Error ? err.message : String(err)}`,
		};
	}
	if (pubKey.asymmetricKeyType !== "ed25519") {
		return { valid: false, code: "LEASE_PUBLIC_KEY_INVALID", error: "Закреплённый ключ не является ключом Ed25519." };
	}
	let verified = false;
	try {
		verified = crypto.verify(null, Buffer.from(canonicalPayload, "utf8"), pubKey, sigBytes);
	} catch {
		verified = false;
	}
	if (!verified) {
		return { valid: false, code: "LEASE_SIGNATURE_INVALID", error: "Ed25519-подпись офлайн-аренды недействительна." };
	}
	if (expectedLease) {
		let parsed;
		try {
			parsed = JSON.parse(canonicalPayload);
		} catch {
			return { valid: false, code: "LEASE_PAYLOAD_MALFORMED", error: "Канонический payload офлайн-аренды не является JSON." };
		}
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return { valid: false, code: "LEASE_PAYLOAD_MALFORMED", error: "Канонический payload офлайн-аренды должен быть объектом." };
		}
		const fieldsMatch =
			parsed.leaseId === expectedLease.leaseId &&
			parsed.clinicId === expectedLease.clinicId &&
			parsed.deviceId === expectedLease.deviceId &&
			parsed.legalInn === expectedLease.legalInn &&
			Number(parsed.leaseEpoch) === Number(expectedLease.leaseEpoch) &&
			parsed.expiresAtIso === expectedLease.expiresAtIso;
		if (!fieldsMatch) {
			return { valid: false, code: "LEASE_PAYLOAD_MISMATCH", error: "Поля офлайн-аренды не совпадают с подписанным payload." };
		}
		const signedReserves = Array.isArray(parsed.escrowReserves) ? parsed.escrowReserves : null;
		if (!signedReserves || signedReserves.length !== expectedLease.escrowReserves.length) {
			return { valid: false, code: "LEASE_PAYLOAD_MISMATCH", error: "Список резервов не совпадает с подписанным payload." };
		}
		for (let i = 0; i < signedReserves.length; i += 1) {
			const s = signedReserves[i];
			const e = expectedLease.escrowReserves[i];
			if (
				!s ||
				s.walletSourceType !== e.walletSourceType ||
				s.walletId !== e.walletId ||
				toSafeKopecksInt(s.reserveKopecks) !== e.reservedKopecks
			) {
				return { valid: false, code: "LEASE_PAYLOAD_MISMATCH", error: "Квоты депозитов не совпадают с подписанным payload." };
			}
		}
	}
	return { valid: true };
}

function createBranchCacheLeaseDaemon(options = {}) {
	const statePath = resolveLeaseStatePath(options.userDataDir);
	const fetchFn = options.fetchFn || globalThis.fetch;
	const refreshIntervalMs = Math.max(
		50,
		Number(options.refreshIntervalMs) || DEFAULT_LEASE_REFRESH_INTERVAL_MS,
	);

	const getCloudApiBaseUrl = () => {
		const raw = typeof options.cloudApiBaseUrl === "function" ? options.cloudApiBaseUrl() : options.cloudApiBaseUrl;
		return raw ? String(raw).replace(/\/+$/, "") : "";
	};
	const getAuthToken = () => {
		const raw = typeof options.authToken === "function" ? options.authToken() : options.authToken;
		return typeof raw === "string" ? raw.trim() : "";
	};
	const getIdentity = () => ({
		clinicId: typeof options.clinicId === "function" ? options.clinicId() : options.clinicId || null,
		deviceId: typeof options.deviceId === "function" ? options.deviceId() : options.deviceId || null,
		legalInn: typeof options.legalInn === "function" ? options.legalInn() : options.legalInn || "",
	});
	const getLeasePublicKeyPem = () => {
		const raw = typeof options.leasePublicKeyPem === "function"
			? options.leasePublicKeyPem()
			: options.leasePublicKeyPem;
		return typeof raw === "string" ? raw.trim() : "";
	};

	let state = readJsonDurableSync(statePath) || buildInitialLeaseState();
	if (state.activeLease && Array.isArray(state.activeLease.escrowReserves)) {
		state = {
			...state,
			activeLease: {
				...state.activeLease,
				escrowReserves: normalizeEscrowReserves(state.activeLease.escrowReserves, { allowLegacyAlias: true }),
			},
		};
	}
	if (Array.isArray(state.pendingSettlements)) {
		state = {
			...state,
			pendingSettlements: state.pendingSettlements
				.map((entry) => {
					const walletSourceType = normalizeWalletSourceType(entry?.walletSourceType, { allowLegacyAlias: true });
					if (!walletSourceType) return null;
					return { ...entry, walletSourceType };
				})
				.filter(Boolean),
		};
	}
	let timer = null;
	let isBusy = false;
	let stopped = false;

	function persistState(patch) {
		state = {
			...state,
			...patch,
			updatedAtIso: new Date().toISOString(),
		};
		writeJsonDurableSync(statePath, state);
		if (typeof options.onStatusChange === "function") {
			try {
				options.onStatusChange(getLeaseStatus());
			} catch (err) {
				logger.warn("Branch lease status listener threw", {
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}
		return state;
	}

	function isLeaseExpired(lease, nowMs = Date.now()) {
		if (!lease || !lease.expiresAtIso) return true;
		const expiresMs = Date.parse(lease.expiresAtIso);
		return !Number.isFinite(expiresMs) || expiresMs <= nowMs;
	}

	function getLeaseStatus(nowMs = Date.now()) {
		const lease = state.activeLease;
		const expired = isLeaseExpired(lease, nowMs);
		const expiresMs = lease?.expiresAtIso ? Date.parse(lease.expiresAtIso) : 0;
		const remainingMs = lease && !expired ? Math.max(0, expiresMs - nowMs) : 0;
		const effectiveStatus =
			state.status === "overdraft_reconciliation"
				? "overdraft_reconciliation"
				: !lease
					? "no_lease"
					: expired
						? "expired"
						: "active";

		const reservesWithAvailable = (lease?.escrowReserves || []).map((r) => ({
			...r,
			availableKopecks: Math.max(0, r.reservedKopecks - r.spentOfflineKopecks),
		}));

		return {
			status: effectiveStatus,
			wanOnline: state.wanOnline,
			running: Boolean(timer),
			leaseId: lease?.leaseId || null,
			leaseEpoch: lease?.leaseEpoch ?? 0,
			organizationId: lease?.organizationId || null,
			clinicId: lease?.clinicId || null,
			deviceId: lease?.deviceId || null,
			legalInn: lease?.legalInn || null,
			expiresAtIso: lease?.expiresAtIso || null,
			remainingMs,
			signatureEd25519Present: Boolean(lease?.signatureEd25519),
			signatureEd25519Verified: Boolean(lease?.signatureVerifiedAtIso),
			escrowReserves: reservesWithAvailable,
			pendingSettlementsCount: state.pendingSettlements.length,
			lastRefreshAtIso: state.lastRefreshAtIso,
			lastSettleAtIso: state.lastSettleAtIso,
			lastError: state.lastError,
			statePath,
		};
	}

	async function refreshLease(overrides = {}) {
		const baseUrl = (overrides.cloudApiBaseUrl || getCloudApiBaseUrl()).replace(/\/+$/, "");
		if (!baseUrl) {
			return { ok: false, reason: "cloud_api_url_missing", status: getLeaseStatus() };
		}
		if (!isHttpsOrStrictLoopbackUrl(baseUrl)) {
			logger.warn("Blocked branch lease refresh to untrusted cloudApiBaseUrl");
			return { ok: false, reason: "untrusted_cloud_api_url", status: getLeaseStatus() };
		}
		const identity = {
			...getIdentity(),
			...(overrides.clinicId ? { clinicId: overrides.clinicId } : {}),
			...(overrides.deviceId ? { deviceId: overrides.deviceId } : {}),
			...(overrides.legalInn ? { legalInn: overrides.legalInn } : {}),
		};
		if (!identity.clinicId || !identity.deviceId) {
			return { ok: false, reason: "clinic_or_device_id_missing", status: getLeaseStatus() };
		}

		const headers = {
			"Content-Type": "application/json",
			"Idempotency-Key": generateIdempotencyKey(),
		};
		const token = overrides.authToken || getAuthToken();
		if (token) headers.Authorization = `Bearer ${token}`;

		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), Number(overrides.timeoutMs) || 8_000);
		if (typeof timeout.unref === "function") timeout.unref();

		try {
			const rawTtlMinutes =
				overrides.ttlMinutes ??
				options.ttlMinutes ??
				Math.floor(DEFAULT_MAX_LEASE_TTL_MS / 60_000);
			const ttlMinutes = Math.min(1440, Math.max(15, Math.round(Number(rawTtlMinutes) || 240)));
			const rawMaxReceipts = overrides.maxOfflineReceipts ?? options.maxOfflineReceipts ?? 500;
			const requestedMaxOfflineReceipts = Math.min(5000, Math.max(1, Math.round(Number(rawMaxReceipts) || 500)));
			const rawEscrowRequests =
				overrides.escrowRequests ??
				(typeof options.escrowRequests === "function" ? options.escrowRequests() : options.escrowRequests) ??
				[];
			const escrowRequests = normalizeEscrowRequests(rawEscrowRequests);

			const res = await fetchFn(`${baseUrl}/api/sync/branch-lease/refresh`, {
				method: "POST",
				headers,
				body: JSON.stringify({
					clinicId: identity.clinicId,
					deviceId: identity.deviceId,
					ttlMinutes,
					maxOfflineReceipts: requestedMaxOfflineReceipts,
					escrowRequests,
				}),
				signal: controller.signal,
			});

			if (!res.ok) {
				const errCode = res.status === 409 ? "LEASE_CONFLICT" : `HTTP_${res.status}`;
				persistState({ wanOnline: res.status < 500, lastError: errCode });
				return { ok: false, statusCode: res.status, error: errCode, status: getLeaseStatus() };
			}

			const payload = await res.json();
			const leaseData = payload?.lease || payload?.data || payload;
			const leaseId = String(leaseData?.leaseId || leaseData?.id || "").trim();
			const expiresAtIso = String(leaseData?.expiresAt || leaseData?.expires_at || leaseData?.expiresAtIso || "").trim();
			const leaseEpoch = Number(leaseData?.leaseEpoch ?? leaseData?.lease_epoch ?? 1);
			if (!leaseId || !expiresAtIso || !Number.isFinite(Date.parse(expiresAtIso))) {
				throw new Error("Invalid branch lease payload: missing leaseId or valid expiresAt");
			}
			const currentEpoch = state.activeLease?.leaseEpoch ?? 0;
			if (leaseEpoch < currentEpoch) {
				throw new Error(`Stale lease_epoch received (${leaseEpoch} < ${currentEpoch})`);
			}

			const rawReserves = payload?.reserves || leaseData.escrowReserves || leaseData.escrow_reserves || [];
			const reserves = normalizeEscrowReserves(rawReserves);
			const issuedAtIso = String(leaseData.issuedAtIso || leaseData.issuedAt || leaseData.issued_at || "").trim();
			const organizationId = String(leaseData.organizationId || leaseData.organization_id || "").trim();
			const maxOfflineReceipts = Number.isInteger(Number(leaseData.maxOfflineReceipts ?? leaseData.max_offline_receipts))
				? Number(leaseData.maxOfflineReceipts ?? leaseData.max_offline_receipts)
				: 0;
			const signatureEd25519 = String(
				leaseData.ed25519SignatureB64 ||
					leaseData.ed25519_signature_b64 ||
					leaseData.signatureEd25519 ||
					leaseData.signature_ed25519 ||
					"",
			).trim();
			const activeLeaseCandidate = {
				leaseId,
				leaseEpoch,
				organizationId,
				clinicId: String(leaseData.clinicId || leaseData.clinic_id || identity.clinicId),
				deviceId: String(leaseData.deviceId || leaseData.device_id || identity.deviceId),
				legalInn: String(leaseData.legalInn || leaseData.legal_inn || identity.legalInn),
				issuedAtIso,
				expiresAtIso,
				maxOfflineReceipts,
				signatureEd25519,
				escrowReserves: reserves,
			};
			const canonicalPayload =
				typeof payload?.canonicalPayload === "string" && payload.canonicalPayload
					? payload.canonicalPayload
					: typeof leaseData.canonicalPayload === "string" && leaseData.canonicalPayload
						? leaseData.canonicalPayload
						: buildCanonicalLeaseSigningPayload(activeLeaseCandidate);
			const pinnedPubKeyPem =
				(typeof overrides.leasePublicKeyPem === "string" && overrides.leasePublicKeyPem.trim()) ||
				getLeasePublicKeyPem();
			const sigCheck = verifyBranchLeaseEd25519Signature({
				canonicalPayload,
				signatureB64: signatureEd25519,
				publicKeyPem: pinnedPubKeyPem,
				expectedLease: activeLeaseCandidate,
			});
			if (!sigCheck.valid) {
				persistState({ wanOnline: true, lastError: sigCheck.code });
				logger.warn("Rejected unverified branch offline lease (fail-closed)", {
					code: sigCheck.code,
					leaseId,
				});
				return {
					ok: false,
					code: sigCheck.code,
					error: sigCheck.error,
					status: getLeaseStatus(),
				};
			}

			const activeLease = {
				...activeLeaseCandidate,
				canonicalPayload,
				signatureVerifiedAtIso: new Date().toISOString(),
			};

			persistState({
				wanOnline: true,
				status: "active",
				activeLease,
				lastRefreshAtIso: new Date().toISOString(),
				lastError: null,
			});

			return { ok: true, lease: activeLease, status: getLeaseStatus() };
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			persistState({ wanOnline: false, lastError: msg });
			logger.warn("Branch offline lease refresh failed (preserving local lease if unexpired)", { error: msg });
			return { ok: false, error: msg, status: getLeaseStatus() };
		} finally {
			clearTimeout(timeout);
		}
	}

	/**
	 * Applies an offline deposit deduction strictly within the signed `0334` escrow quota.
	 * Never blocks cash/card checkout if quota is exhausted; returns honest `ESCROW_QUOTA_EXCEEDED`.
	 */
	function consumeOfflineEscrow({
		walletSourceType = "family_group",
		walletId,
		sourceLegalInn,
		amountKopecks,
		clientMutationId,
		nowMs = Date.now(),
	}) {
		const canonicalSourceType = normalizeWalletSourceType(walletSourceType);
		if (!canonicalSourceType) {
			return {
				ok: false,
				code: "INVALID_WALLET_SOURCE_TYPE",
				error: "Поддерживаются только кошельки family_group и patient_advance.",
			};
		}
		const safeAmount = toSafeKopecksInt(amountKopecks);
		if (!safeAmount || safeAmount <= 0) {
			return { ok: false, code: "INVALID_AMOUNT_KOPECKS", error: "Сумма списания должна быть положительным целым числом копеек." };
		}
		const cleanMutationId = String(clientMutationId || "").trim();
		if (!cleanMutationId) {
			return { ok: false, code: "MISSING_CLIENT_MUTATION_ID", error: "Требуется UUIDv7 clientMutationId." };
		}
		if (
			state.settledMutationIds.includes(cleanMutationId) ||
			state.pendingSettlements.some((s) => s.clientMutationId === cleanMutationId)
		) {
			return { ok: true, alreadyApplied: true, code: "IDEMPOTENT_DUPLICATE", status: getLeaseStatus(nowMs) };
		}

		const lease = state.activeLease;
		if (!lease || isLeaseExpired(lease, nowMs)) {
			return {
				ok: false,
				code: "LEASE_EXPIRED",
				error: "Офлайн-лимит депозитов истёк. Примите оплату наличными, картой или СБП.",
			};
		}

		const normalizedSourceInn = String(sourceLegalInn || "").trim();
		if (lease.legalInn && normalizedSourceInn && normalizedSourceInn !== lease.legalInn) {
			return {
				ok: false,
				code: "CROSS_INN_ESCROW_FORBIDDEN",
				error: "Запрещено списывать в офлайне аванс другого юридического лица или ИНН.",
			};
		}

		const targetIdx = lease.escrowReserves.findIndex(
			(r) => r.walletId === walletId && r.walletSourceType === canonicalSourceType,
		);
		if (targetIdx === -1) {
			return {
				ok: false,
				code: "WALLET_NOT_RESERVED",
				error: "Кошелёк не зарезервирован в офлайн-квоте этого филиала.",
				availableKopecks: 0,
			};
		}

		const reserve = lease.escrowReserves[targetIdx];
		if (lease.legalInn && reserve.sourceLegalInn && reserve.sourceLegalInn !== lease.legalInn) {
			return {
				ok: false,
				code: "CROSS_INN_ESCROW_FORBIDDEN",
				error: "Несовпадение ИНН источника депозита и кассы филиала.",
			};
		}

		const availableKopecks = Math.max(0, reserve.reservedKopecks - reserve.spentOfflineKopecks);
		if (safeAmount > availableKopecks) {
			return {
				ok: false,
				code: "ESCROW_QUOTA_EXCEEDED",
				availableKopecks,
				requestedKopecks: safeAmount,
				error: "Недостаточно офлайн-квоты депозита; остаток можно принять картой или наличными.",
			};
		}

		const nextReserves = lease.escrowReserves.map((r, idx) =>
			idx === targetIdx ? { ...r, spentOfflineKopecks: r.spentOfflineKopecks + safeAmount } : r,
		);
		const settlementEntry = {
			clientMutationId: cleanMutationId,
			walletSourceType: canonicalSourceType,
			walletId,
			sourceLegalInn: reserve.sourceLegalInn || lease.legalInn,
			amountKopecks: safeAmount,
			spentAtIso: new Date(nowMs).toISOString(),
		};

		persistState({
			activeLease: { ...lease, escrowReserves: nextReserves },
			pendingSettlements: [...state.pendingSettlements, settlementEntry],
		});

		return {
			ok: true,
			alreadyApplied: false,
			remainingWalletKopecks: availableKopecks - safeAmount,
			settlementEntry,
			status: getLeaseStatus(nowMs),
		};
	}

	async function settlePendingOnReconnect(overrides = {}) {
		if (state.pendingSettlements.length === 0) {
			return { ok: true, settledCount: 0, status: getLeaseStatus() };
		}
		if (!state.activeLease) {
			return { ok: false, reason: "no_active_lease_to_settle", status: getLeaseStatus() };
		}
		const baseUrl = (overrides.cloudApiBaseUrl || getCloudApiBaseUrl()).replace(/\/+$/, "");
		if (!baseUrl) {
			return { ok: false, reason: "cloud_api_url_missing", status: getLeaseStatus() };
		}
		if (!isHttpsOrStrictLoopbackUrl(baseUrl)) {
			logger.warn("Blocked branch lease settle to untrusted cloudApiBaseUrl");
			return { ok: false, reason: "untrusted_cloud_api_url", status: getLeaseStatus() };
		}

		const batch = [...state.pendingSettlements];
		const mutationIds = batch.map((s) => s.clientMutationId);
		const headers = {
			"Content-Type": "application/json",
			"Idempotency-Key": generateIdempotencyKey(),
		};
		const token = overrides.authToken || getAuthToken();
		if (token) headers.Authorization = `Bearer ${token}`;

		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), Number(overrides.timeoutMs) || 10_000);
		if (typeof timeout.unref === "function") timeout.unref();

		try {
			const mutations = batch.map((s) => {
				const canonicalType = normalizeWalletSourceType(s.walletSourceType, { allowLegacyAlias: true });
				if (!canonicalType) {
					throw new Error(`Invalid walletSourceType for offline lease settle: ${String(s.walletSourceType)}`);
				}
				return {
					mutationId: s.clientMutationId,
					walletSourceType: canonicalType,
					walletId: s.walletId,
					spentKopecks: s.amountKopecks,
				};
			});
			const res = await fetchFn(`${baseUrl}/api/sync/branch-lease/settle`, {
				method: "POST",
				headers,
				body: JSON.stringify({
					leaseId: state.activeLease.leaseId,
					mutations,
					releaseUnusedEscrow: overrides.releaseUnusedEscrow !== false,
				}),
				signal: controller.signal,
			});

			if (res.status === 409) {
				persistState({
					wanOnline: true,
					status: "overdraft_reconciliation",
					lastError: "LEASE_REVOKED_OR_OVERDRAFT_RECONCILIATION",
				});
				return {
					ok: false,
					statusCode: 409,
					code: "OVERDRAFT_RECONCILIATION_REQUIRED",
					status: getLeaseStatus(),
				};
			}

			if (!res.ok) {
				persistState({ wanOnline: res.status < 500, lastError: `SETTLE_HTTP_${res.status}` });
				return { ok: false, statusCode: res.status, error: `SETTLE_HTTP_${res.status}`, status: getLeaseStatus() };
			}

			const settledSet = new Set(mutationIds);
			const remainingPending = state.pendingSettlements.filter((s) => !settledSet.has(s.clientMutationId));
			const boundedHistory = [...state.settledMutationIds, ...mutationIds].slice(-500);

			persistState({
				wanOnline: true,
				pendingSettlements: remainingPending,
				settledMutationIds: boundedHistory,
				lastSettleAtIso: new Date().toISOString(),
				lastError: null,
			});

			return {
				ok: true,
				settledCount: batch.length,
				remainingPendingCount: remainingPending.length,
				status: getLeaseStatus(),
			};
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			persistState({ wanOnline: false, lastError: msg });
			logger.warn("Branch offline lease settle deferred due to WAN error", { error: msg });
			return { ok: false, error: msg, status: getLeaseStatus() };
		} finally {
			clearTimeout(timeout);
		}
	}

	async function onWanRecovered(overrides = {}) {
		if (stopped) return { ok: false, skipped: true, reason: "stopped" };
		if (isBusy) return { ok: false, skipped: true, reason: "daemon_busy" };
		isBusy = true;
		try {
			const settleResult = await settlePendingOnReconnect(overrides);
			if (stopped) {
				return {
					ok: false,
					skipped: true,
					reason: "stopped",
					settleResult,
					status: getLeaseStatus(),
				};
			}
			const refreshResult = await refreshLease(overrides);
			return {
				ok: settleResult.ok && refreshResult.ok,
				settleResult,
				refreshResult,
				status: getLeaseStatus(),
			};
		} finally {
			isBusy = false;
		}
	}

	function start() {
		if (timer) return;
		stopped = false;
		timer = setInterval(() => {
			if (stopped || isBusy) return;
			void onWanRecovered().catch((err) => {
				logger.warn("Periodic branch lease recovery tick failed", {
					error: err instanceof Error ? err.message : String(err),
				});
			});
		}, refreshIntervalMs);
		if (typeof timer.unref === "function") timer.unref();
	}

	function stop() {
		stopped = true;
		if (timer) {
			clearInterval(timer);
			timer = null;
		}
	}

	return {
		start,
		stop,
		refreshLease,
		consumeOfflineEscrow,
		settlePendingOnReconnect,
		onWanRecovered,
		getLeaseStatus,
	};
}

module.exports = {
	DEFAULT_LEASE_REFRESH_INTERVAL_MS,
	DEFAULT_MAX_LEASE_TTL_MS,
	toSafeKopecksInt,
	buildCanonicalLeaseSigningPayload,
	verifyBranchLeaseEd25519Signature,
	createBranchCacheLeaseDaemon,
};
