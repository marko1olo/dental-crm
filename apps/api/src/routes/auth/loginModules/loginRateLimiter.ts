/**
 * loginRateLimiter.ts
 *
 * Защита от перебора PIN-кода сотрудников (Brute-Force Protection).
 * Ограничение: максимум 5 неудачных попыток ввода PIN, затем блокировка на 5 минут (300 секунд).
 */

import { BoundedTtlMap } from "../../../lib/boundedTtlMap.js";

interface RateLimitEntry {
	failedAttempts: number;
	lockoutUntil: number;
	firstAttemptAt: number;
	lastAttemptAt: number;
}

const PIN_MAX_ATTEMPTS = 5;
const PIN_LOCKOUT_MS = 5 * 60 * 1000; // 5 минут (300 секунд)
const PIN_WINDOW_MS = 10 * 60 * 1000; // Окно сброса счётчика при отсутствии активности
export const MAX_PIN_RATE_LIMIT_ENTRIES = 5000; // Лимит записей в памяти для защиты от OOM

const PASSWORD_IDENTITY_MAX_ATTEMPTS = 10;
const PASSWORD_IP_MAX_ATTEMPTS = 30;
const PASSWORD_LOCKOUT_MS = 15 * 60 * 1000; // 15 минут (900 секунд)
const PASSWORD_WINDOW_MS = 15 * 60 * 1000;
export const MAX_PASSWORD_RATE_LIMIT_ENTRIES = 5000;

const pinRateLimitMap = new BoundedTtlMap<string, RateLimitEntry>({
	maxEntries: MAX_PIN_RATE_LIMIT_ENTRIES,
	ttlMs: PIN_WINDOW_MS,
});
const pinUserIpKeysMap = new BoundedTtlMap<string, Set<string>>({
	maxEntries: MAX_PIN_RATE_LIMIT_ENTRIES,
	ttlMs: PIN_WINDOW_MS,
});
const passwordIdentityRateLimitMap = new BoundedTtlMap<string, RateLimitEntry>({
	maxEntries: MAX_PASSWORD_RATE_LIMIT_ENTRIES,
	ttlMs: PASSWORD_WINDOW_MS,
});
const passwordIpRateLimitMap = new BoundedTtlMap<string, RateLimitEntry>({
	maxEntries: MAX_PASSWORD_RATE_LIMIT_ENTRIES,
	ttlMs: PASSWORD_WINDOW_MS,
});
let lastPeriodicCleanup = 0;
let cleanupIntervalTimer: NodeJS.Timeout | null = null;

function ensureCleanupTimer(): void {
	if (!cleanupIntervalTimer && typeof setInterval === "function") {
		const timer = setInterval(() => {
			cleanupExpiredPinRateLimits();
		}, 60_000);
		timer.unref();
		cleanupIntervalTimer = timer;
	}
}

export function stopPinRateLimiterCleanup(): void {
	if (cleanupIntervalTimer) {
		clearInterval(cleanupIntervalTimer);
		cleanupIntervalTimer = null;
	}
}

export function isPinRateLimiterCleanupRunning(): boolean {
	return cleanupIntervalTimer !== null;
}

/**
 * Очистка устаревших записей rate limiter (Garbage Collection).
 */
export function cleanupExpiredPinRateLimits(currentTime?: number): number {
	const now = currentTime ?? Date.now();
	let evictedCount = pinRateLimitMap.pruneExpired(now);

	for (const [key, entry] of pinRateLimitMap.entries()) {
		if (entry.lockoutUntil > 0 && now > entry.lockoutUntil) {
			pinRateLimitMap.delete(key);
			evictedCount++;
		} else if (entry.lockoutUntil === 0 && now - entry.firstAttemptAt > PIN_WINDOW_MS) {
			pinRateLimitMap.delete(key);
			evictedCount++;
		}
	}

	evictedCount += pinUserIpKeysMap.pruneExpired(now);
	evictedCount += prunePasswordRateLimitMap(passwordIdentityRateLimitMap, now);
	evictedCount += prunePasswordRateLimitMap(passwordIpRateLimitMap, now);

	lastPeriodicCleanup = now;
	return evictedCount;
}

function prunePasswordRateLimitMap(
	map: BoundedTtlMap<string, RateLimitEntry>,
	now: number,
): number {
	let evicted = map.pruneExpired(now);
	for (const [key, entry] of map.entries()) {
		if (entry.lockoutUntil > 0 && now > entry.lockoutUntil) {
			map.delete(key);
			evicted++;
		} else if (entry.lockoutUntil === 0 && now - entry.firstAttemptAt > PASSWORD_WINDOW_MS) {
			map.delete(key);
			evicted++;
		}
	}
	return evicted;
}

export function getStaffPinRateLimitKey(
	orgId: string,
	userIdOrIp?: string,
	ip?: string,
): string {
	// Мандат безопасности [SEC-04]: IP-ключ учитывает orgId и IP терминала/клиента,
	// исключая обход rate limit через ротацию userId с одного IP.
	const effectiveIp = (ip || (userIdOrIp?.includes(".") || userIdOrIp?.includes(":") ? userIdOrIp : "unknown-ip")).trim();
	return `pin:${orgId}:${effectiveIp}`;
}

export function getStaffPinUserRateLimitKey(
	orgId: string,
	userId: string,
): string {
	// Дополнительный ключ по паре (orgId, userId): смена IP не обходит лимит одного сотрудника.
	return `pin-user:${orgId}:${userId.trim()}`;
}

export function getStaffPinRateLimitKeys(
	orgId: string,
	userId: string | undefined,
	ip: string,
): { ipKey: string; userKey: string | null } {
	const ipKey = getStaffPinRateLimitKey(orgId, userId || "chairside", ip);
	const userKey = userId?.trim() ? getStaffPinUserRateLimitKey(orgId, userId) : null;
	return { ipKey, userKey };
}

export interface PinRateLimitStatus {
	allowed: boolean;
	remainingAttempts: number;
	retryAfterSeconds?: number;
}

export function checkStaffPinRateLimit(key: string): PinRateLimitStatus {
	ensureCleanupTimer();
	const now = Date.now();
	const entry = pinRateLimitMap.get(key);

	if (!entry) {
		return { allowed: true, remainingAttempts: PIN_MAX_ATTEMPTS };
	}

	// Если время блокировки ещё не истекло
	if (entry.lockoutUntil > now) {
		const retryAfterSeconds = Math.max(
			1,
			Math.ceil((entry.lockoutUntil - now) / 1000),
		);
		return {
			allowed: false,
			remainingAttempts: 0,
			retryAfterSeconds,
		};
	}

	// Если окно устарело — очищаем
	if (now - entry.firstAttemptAt > PIN_WINDOW_MS) {
		pinRateLimitMap.delete(key);
		return { allowed: true, remainingAttempts: PIN_MAX_ATTEMPTS };
	}

	const remaining = Math.max(0, PIN_MAX_ATTEMPTS - entry.failedAttempts);
	return {
		allowed: true,
		remainingAttempts: remaining,
	};
}

export function recordStaffPinFailure(key: string): PinRateLimitStatus {
	ensureCleanupTimer();
	const now = Date.now();

	// Throttled lazy GC every 30s when map is non-empty
	if (now - lastPeriodicCleanup > 30_000 && pinRateLimitMap.size > 100) {
		cleanupExpiredPinRateLimits(now);
	}

	// BoundedTtlMap enforces O(1) LRU eviction on capacity inside set().
	const entry = pinRateLimitMap.get(key);

	if (!entry || now - entry.firstAttemptAt > PIN_WINDOW_MS) {
		const newEntry: RateLimitEntry = {
			failedAttempts: 1,
			lockoutUntil: 0,
			firstAttemptAt: now,
			lastAttemptAt: now,
		};
		pinRateLimitMap.set(key, newEntry, PIN_WINDOW_MS);
		return {
			allowed: true,
			remainingAttempts: PIN_MAX_ATTEMPTS - 1,
		};
	}

	entry.failedAttempts += 1;
	entry.lastAttemptAt = now;

	if (entry.failedAttempts >= PIN_MAX_ATTEMPTS) {
		entry.lockoutUntil = now + PIN_LOCKOUT_MS;
		pinRateLimitMap.set(key, entry, PIN_LOCKOUT_MS);
		const retryAfterSeconds = Math.ceil(PIN_LOCKOUT_MS / 1000);
		return {
			allowed: false,
			remainingAttempts: 0,
			retryAfterSeconds,
		};
	}

	pinRateLimitMap.set(key, entry, PIN_WINDOW_MS);
	return {
		allowed: true,
		remainingAttempts: PIN_MAX_ATTEMPTS - entry.failedAttempts,
	};
}

export function resetStaffPinRateLimit(key: string): void {
	pinRateLimitMap.delete(key);
}

/**
 * Регистрирует неудачную попытку ввода PIN по IP и пользователю,
 * запоминая связь userKey -> ipKey для точечного снятия блокировки администратором.
 */
export function recordStaffPinFailureForUser(
	orgId: string,
	userId: string | undefined,
	ip: string,
): PinRateLimitStatus {
	const { ipKey, userKey } = getStaffPinRateLimitKeys(orgId, userId, ip);
	const ipStatus = recordStaffPinFailure(ipKey);
	if (userKey) {
		const trackedIps = pinUserIpKeysMap.get(userKey) ?? new Set<string>();
		trackedIps.add(ipKey);
		pinUserIpKeysMap.set(userKey, trackedIps, PIN_WINDOW_MS);
		const userStatus = recordStaffPinFailure(userKey);
		if (!userStatus.allowed || !ipStatus.allowed) {
			return {
				allowed: false,
				remainingAttempts: 0,
				retryAfterSeconds: Math.max(
					ipStatus.retryAfterSeconds ?? 0,
					userStatus.retryAfterSeconds ?? 0,
				) || Math.ceil(PIN_LOCKOUT_MS / 1000),
			};
		}
		return {
			allowed: true,
			remainingAttempts: Math.min(ipStatus.remainingAttempts, userStatus.remainingAttempts),
		};
	}
	return ipStatus;
}

/**
 * Снимает все активные PIN-блокировки для указанного сотрудника в организации:
 * `userKey` + все IP-ключи этой организации (`pin:${orgId}:*`), чтобы общий планшет
 * в кабинете/на ресепшене мгновенно разблокировался без 5-минутного ожидания у кресла.
 */
export function resetAllPinRateLimitsForUser(
	orgId: string,
	userId: string,
): number {
	const userKey = getStaffPinUserRateLimitKey(orgId, userId);
	const orgIpPrefix = `pin:${orgId}:`;
	let cleared = 0;
	if (pinRateLimitMap.delete(userKey)) {
		cleared += 1;
	}
	const trackedIps = pinUserIpKeysMap.get(userKey);
	if (trackedIps) {
		for (const ipKey of trackedIps) {
			if (pinRateLimitMap.delete(ipKey)) {
				cleared += 1;
			}
		}
		pinUserIpKeysMap.delete(userKey);
	}
	for (const key of Array.from(pinRateLimitMap.keys())) {
		if (key.startsWith(orgIpPrefix)) {
			if (pinRateLimitMap.delete(key)) {
				cleared += 1;
			}
		}
	}
	return cleared;
}

// ─── Password Login Brute-Force Protection (Per-Identity + Per-IP) ────────────

function normalizePasswordIdentityKey(identity: string): string {
	return `pw-id:${identity.trim().toLowerCase()}`;
}

function normalizePasswordIpKey(ip: string): string {
	const normalized = ip.trim() || "unknown-ip";
	return `pw-ip:${normalized}`;
}

function checkMapEntry(
	map: BoundedTtlMap<string, RateLimitEntry>,
	key: string,
	maxAttempts: number,
	now: number,
): PinRateLimitStatus {
	const entry = map.get(key);
	if (!entry) {
		return { allowed: true, remainingAttempts: maxAttempts };
	}
	if (entry.lockoutUntil > now) {
		const retryAfterSeconds = Math.max(
			1,
			Math.ceil((entry.lockoutUntil - now) / 1000),
		);
		return {
			allowed: false,
			remainingAttempts: 0,
			retryAfterSeconds,
		};
	}
	if (now - entry.firstAttemptAt > PASSWORD_WINDOW_MS) {
		map.delete(key);
		return { allowed: true, remainingAttempts: maxAttempts };
	}
	return {
		allowed: true,
		remainingAttempts: Math.max(0, maxAttempts - entry.failedAttempts),
	};
}

function recordMapFailure(
	map: BoundedTtlMap<string, RateLimitEntry>,
	key: string,
	maxAttempts: number,
	now: number,
): PinRateLimitStatus {
	const entry = map.get(key);
	if (!entry || now - entry.firstAttemptAt > PASSWORD_WINDOW_MS) {
		const nextEntry: RateLimitEntry = {
			failedAttempts: 1,
			lockoutUntil: 0,
			firstAttemptAt: now,
			lastAttemptAt: now,
		};
		map.set(key, nextEntry, PASSWORD_WINDOW_MS);
		return {
			allowed: true,
			remainingAttempts: Math.max(0, maxAttempts - 1),
		};
	}

	entry.failedAttempts += 1;
	entry.lastAttemptAt = now;

	if (entry.failedAttempts >= maxAttempts) {
		entry.lockoutUntil = now + PASSWORD_LOCKOUT_MS;
		map.set(key, entry, PASSWORD_LOCKOUT_MS);
		return {
			allowed: false,
			remainingAttempts: 0,
			retryAfterSeconds: Math.ceil(PASSWORD_LOCKOUT_MS / 1000),
		};
	}

	map.set(key, entry, PASSWORD_WINDOW_MS);
	return {
		allowed: true,
		remainingAttempts: Math.max(0, maxAttempts - entry.failedAttempts),
	};
}

export interface PasswordLoginRateLimitStatus {
	allowed: boolean;
	remainingAttempts: number;
	retryAfterSeconds?: number;
	blockedBy?: "identity" | "ip";
}

export function checkPasswordLoginRateLimit(
	identity: string,
	ip: string,
): PasswordLoginRateLimitStatus {
	ensureCleanupTimer();
	const now = Date.now();
	const idStatus = checkMapEntry(
		passwordIdentityRateLimitMap,
		normalizePasswordIdentityKey(identity),
		PASSWORD_IDENTITY_MAX_ATTEMPTS,
		now,
	);
	const ipStatus = checkMapEntry(
		passwordIpRateLimitMap,
		normalizePasswordIpKey(ip),
		PASSWORD_IP_MAX_ATTEMPTS,
		now,
	);
	if (!idStatus.allowed) {
		return {
			allowed: false,
			remainingAttempts: 0,
			retryAfterSeconds: idStatus.retryAfterSeconds ?? Math.ceil(PASSWORD_LOCKOUT_MS / 1000),
			blockedBy: "identity",
		};
	}
	if (!ipStatus.allowed) {
		return {
			allowed: false,
			remainingAttempts: 0,
			retryAfterSeconds: ipStatus.retryAfterSeconds ?? Math.ceil(PASSWORD_LOCKOUT_MS / 1000),
			blockedBy: "ip",
		};
	}
	return {
		allowed: true,
		remainingAttempts: Math.min(idStatus.remainingAttempts, ipStatus.remainingAttempts),
	};
}

export function recordPasswordLoginFailure(
	identity: string,
	ip: string,
): PasswordLoginRateLimitStatus {
	ensureCleanupTimer();
	const now = Date.now();
	const idStatus = recordMapFailure(
		passwordIdentityRateLimitMap,
		normalizePasswordIdentityKey(identity),
		PASSWORD_IDENTITY_MAX_ATTEMPTS,
		now,
	);
	const ipStatus = recordMapFailure(
		passwordIpRateLimitMap,
		normalizePasswordIpKey(ip),
		PASSWORD_IP_MAX_ATTEMPTS,
		now,
	);
	if (!idStatus.allowed) {
		return {
			allowed: false,
			remainingAttempts: 0,
			retryAfterSeconds: idStatus.retryAfterSeconds ?? Math.ceil(PASSWORD_LOCKOUT_MS / 1000),
			blockedBy: "identity",
		};
	}
	if (!ipStatus.allowed) {
		return {
			allowed: false,
			remainingAttempts: 0,
			retryAfterSeconds: ipStatus.retryAfterSeconds ?? Math.ceil(PASSWORD_LOCKOUT_MS / 1000),
			blockedBy: "ip",
		};
	}
	return {
		allowed: true,
		remainingAttempts: Math.min(idStatus.remainingAttempts, ipStatus.remainingAttempts),
	};
}

export function resetPasswordLoginRateLimit(
	identity: string,
	_ip?: string,
): void {
	passwordIdentityRateLimitMap.delete(normalizePasswordIdentityKey(identity));
}

export function clearAllPasswordLoginRateLimitsForTesting(): void {
	passwordIdentityRateLimitMap.clear();
	passwordIpRateLimitMap.clear();
}

// Экспорт для unit-тестов
export function clearAllStaffPinRateLimitsForTesting(): void {
	pinRateLimitMap.clear();
	pinUserIpKeysMap.clear();
	passwordIdentityRateLimitMap.clear();
	passwordIpRateLimitMap.clear();
	if (cleanupIntervalTimer) {
		clearInterval(cleanupIntervalTimer);
		cleanupIntervalTimer = null;
	}
}

export function getPinRateLimitMapSizeForTesting(): number {
	return pinRateLimitMap.size;
}
