/**
 * apps/api/src/security/clinicSecurityPolicy.ts
 *
 * SSOT политики безопасности клиники (`organizations.security_policy` JSONB, DDL 0355):
 * - autoLockMinutes: 0 | 5 | 15 | 30 (для solo_doctor дефолт 0, иначе 15)
 * - sessionTtlHours: 12 | 168 | 720 (дефолт 12)
 * - maxConcurrentDevices: 1..5 (дефолт 5)
 */

import { eq } from "drizzle-orm";
import { z } from "zod";
import type { TenantDb } from "../db/rls.js";
import { organizations } from "../db/schema.js";

export const ALLOWED_AUTO_LOCK_MINUTES = [0, 5, 15, 30] as const;
export const ALLOWED_SESSION_TTL_HOURS = [12, 168, 720] as const;
export const MIN_CONCURRENT_DEVICES = 1;
export const MAX_CONCURRENT_DEVICES = 5;

export type AutoLockMinutes = (typeof ALLOWED_AUTO_LOCK_MINUTES)[number];
export type SessionTtlHours = (typeof ALLOWED_SESSION_TTL_HOURS)[number];

export interface ClinicSecurityPolicy {
	readonly autoLockMinutes: AutoLockMinutes;
	readonly sessionTtlHours: SessionTtlHours;
	readonly maxConcurrentDevices: number;
}

export const updateClinicSecurityPolicyBodySchema = z
	.object({
		autoLockMinutes: z
			.union([z.literal(0), z.literal(5), z.literal(15), z.literal(30)])
			.optional(),
		sessionTtlHours: z
			.union([z.literal(12), z.literal(168), z.literal(720)])
			.optional(),
		maxConcurrentDevices: z
			.number()
			.int()
			.min(MIN_CONCURRENT_DEVICES)
			.max(MAX_CONCURRENT_DEVICES)
			.optional(),
	})
	.strict()
	.refine(
		(val) =>
			val.autoLockMinutes !== undefined ||
			val.sessionTtlHours !== undefined ||
			val.maxConcurrentDevices !== undefined,
		{
			message: "Передайте хотя бы один параметр политики безопасности для обновления.",
		},
	);

export function defaultClinicSecurityPolicy(
	clinicMode?: string | null,
): ClinicSecurityPolicy {
	const isSolo = clinicMode === "solo_doctor";
	return {
		autoLockMinutes: isSolo ? 0 : 15,
		sessionTtlHours: 12,
		maxConcurrentDevices: 5,
	};
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAllowedAutoLock(val: unknown): val is AutoLockMinutes {
	return val === 0 || val === 5 || val === 15 || val === 30;
}

function isAllowedSessionTtl(val: unknown): val is SessionTtlHours {
	return val === 12 || val === 168 || val === 720;
}

export function normalizeClinicSecurityPolicy(
	raw: unknown,
	clinicMode?: string | null,
): ClinicSecurityPolicy {
	const fallback = defaultClinicSecurityPolicy(clinicMode);
	if (!isPlainRecord(raw)) {
		return fallback;
	}
	const rawAutoLock = raw.autoLockMinutes;
	const rawTtl = raw.sessionTtlHours;
	const rawMaxDevices = raw.maxConcurrentDevices;

	const autoLockMinutes: AutoLockMinutes = isAllowedAutoLock(rawAutoLock)
		? rawAutoLock
		: fallback.autoLockMinutes;
	const sessionTtlHours: SessionTtlHours = isAllowedSessionTtl(rawTtl)
		? rawTtl
		: fallback.sessionTtlHours;
	const maxConcurrentDevices =
		typeof rawMaxDevices === "number" &&
		Number.isInteger(rawMaxDevices) &&
		rawMaxDevices >= MIN_CONCURRENT_DEVICES &&
		rawMaxDevices <= MAX_CONCURRENT_DEVICES
			? rawMaxDevices
			: fallback.maxConcurrentDevices;

	return {
		autoLockMinutes,
		sessionTtlHours,
		maxConcurrentDevices,
	};
}

export interface ClinicSecurityPolicySnapshot {
	readonly policy: ClinicSecurityPolicy;
	readonly clinicMode: string;
	readonly hasOwnerRecoveryKey: boolean;
	readonly ownerRecoveryKeyGeneratedAt: string | null;
}

export async function readClinicSecurityPolicyInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<ClinicSecurityPolicySnapshot> {
	const [org] = await tx
		.select({
			clinicMode: organizations.clinicMode,
			securityPolicy: organizations.securityPolicy,
			ownerRecoveryKeyHash: organizations.ownerRecoveryKeyHash,
			ownerRecoveryKeyGeneratedAt: organizations.ownerRecoveryKeyGeneratedAt,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	if (!org) {
		throw new Error(`Организация ${organizationId} не найдена при чтении политики безопасности`);
	}
	const clinicMode = org.clinicMode;
	const policy = normalizeClinicSecurityPolicy(org.securityPolicy, clinicMode);
	return {
		policy,
		clinicMode,
		hasOwnerRecoveryKey: Boolean(org.ownerRecoveryKeyHash),
		ownerRecoveryKeyGeneratedAt: org.ownerRecoveryKeyGeneratedAt
			? org.ownerRecoveryKeyGeneratedAt.toISOString()
			: null,
	};
}
