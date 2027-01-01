import crypto, { randomInt } from "node:crypto";
import { and, desc, eq, gte, inArray, isNull, or } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { hashCredential, verifyCredential } from "../../utils/cryptoHelper.js";

export const PEP_OTP_MAX_ATTEMPTS = 5;
export const PEP_OTP_TTL_MS = 10 * 60 * 1000;
export const PEP_OTP_COOLDOWN_MS = 30 * 1000;

export function normalizeOtpPhone(rawPhone: string): string {
	return rawPhone.replace(/[^\d+]/g, "");
}

export function maskPhoneForLog(phone: string): string {
	const digits = phone.replace(/\D/g, "");
	if (digits.length < 4) return "***";
	return `+${digits.slice(0, 1)}***${digits.slice(-4)}`;
}

export interface IssuePepSmsOtpParams {
	tx: TenantDb;
	organizationId: string;
	patientId: string;
	phone: string;
	smsBody: (otpCode: string) => string;
	dedupeScopeKey: string;
	documentId?: string | undefined;
	targetEntityType?: string | undefined;
	targetEntityId?: string | undefined;
	purpose?: string | undefined;
	clinicId?: string | undefined;
	enforceCooldown?: boolean | undefined;
	cooldownMs?: number | undefined;
	ttlMs?: number | undefined;
	now?: Date | undefined;
}

export type IssuePepSmsOtpResult =
	| {
			status: "sent";
			deliveryStatus: "queued";
			otpCode: string;
			codeHash: string;
			cleanPhone: string;
			maskedPhone: string;
			expiresAt: Date;
			outboxId: string;
	  }
	| {
			status: "rate_limited";
			retryAfterSec: number;
	  };

export async function issuePepSmsOtpInTx(
	params: IssuePepSmsOtpParams,
): Promise<IssuePepSmsOtpResult> {
	const {
		tx,
		organizationId,
		patientId,
		phone,
		smsBody,
		dedupeScopeKey,
		documentId,
		targetEntityType,
		targetEntityId,
		purpose,
		clinicId,
		enforceCooldown = true,
		cooldownMs = PEP_OTP_COOLDOWN_MS,
		ttlMs = PEP_OTP_TTL_MS,
		now = new Date(),
	} = params;

	const cleanPhone = normalizeOtpPhone(phone);

	const resolvedTargetType =
		targetEntityType ?? (documentId ? "document" : null);
	const resolvedTargetId = targetEntityId ?? documentId ?? null;
	const resolvedPurpose =
		purpose ?? (documentId ? "pep_sign_document" : "pep_sign_consent");

	if (enforceCooldown && cooldownMs > 0) {
		const cooldownThreshold = new Date(now.getTime() - cooldownMs);
		const cooldownConditions = [
			eq(schema.portalOtpCodes.organizationId, organizationId),
			eq(schema.portalOtpCodes.patientId, patientId),
			gte(schema.portalOtpCodes.createdAt, cooldownThreshold),
		];
		if (resolvedTargetType && resolvedTargetId) {
			cooldownConditions.push(eq(schema.portalOtpCodes.targetEntityType, resolvedTargetType));
			cooldownConditions.push(eq(schema.portalOtpCodes.targetEntityId, resolvedTargetId));
		} else {
			cooldownConditions.push(isNull(schema.portalOtpCodes.targetEntityId));
		}
		const [recentOtp] = await tx
			.select({ createdAt: schema.portalOtpCodes.createdAt })
			.from(schema.portalOtpCodes)
			.where(and(...cooldownConditions))
			.orderBy(desc(schema.portalOtpCodes.createdAt))
			.limit(1);

		if (recentOtp) {
			const elapsedMs = now.getTime() - recentOtp.createdAt.getTime();
			const retryAfterSec = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000));
			return { status: "rate_limited", retryAfterSec };
		}
	}

	// Scope invalidation to the same target entity so concurrent OTPs for different docs/packets do not kill each other
	const consumeConditions = [
		eq(schema.portalOtpCodes.organizationId, organizationId),
		eq(schema.portalOtpCodes.patientId, patientId),
		isNull(schema.portalOtpCodes.consumedAt),
	];
	if (resolvedTargetType && resolvedTargetId) {
		consumeConditions.push(eq(schema.portalOtpCodes.targetEntityType, resolvedTargetType));
		consumeConditions.push(eq(schema.portalOtpCodes.targetEntityId, resolvedTargetId));
	} else {
		consumeConditions.push(isNull(schema.portalOtpCodes.targetEntityId));
	}
	await tx
		.update(schema.portalOtpCodes)
		.set({ consumedAt: now })
		.where(and(...consumeConditions));

	const otpCode = randomInt(100000, 1000000).toString();
	const codeHash = await hashCredential(otpCode);
	const expiresAt = new Date(now.getTime() + ttlMs);

	const dedupeKey = `pep:otp:${dedupeScopeKey}:${now.getTime()}:${crypto.randomUUID().slice(0, 8)}`;
	const [outboxRow] = await tx
		.insert(schema.communicationOutbox)
		.values({
			organizationId,
			...(clinicId !== undefined ? { clinicId } : {}),
			patientId,
			channel: "sms",
			intent: "transactional_reply",
			scope: "service",
			recipientAddress: cleanPhone,
			body: smsBody(otpCode),
			status: "queued",
			dedupeKey,
		})
		.returning({ id: schema.communicationOutbox.id });

	await tx.insert(schema.portalOtpCodes).values({
		organizationId,
		patientId,
		phone: cleanPhone,
		codeHash,
		channel: "sms",
		deliveryStatus: "pending",
		targetEntityType: resolvedTargetType,
		targetEntityId: resolvedTargetId,
		outboxMessageId: outboxRow?.id ?? null,
		purpose: resolvedPurpose,
		expiresAt,
	});

	return {
		status: "sent",
		deliveryStatus: "queued",
		otpCode,
		codeHash,
		cleanPhone,
		maskedPhone: maskPhoneForLog(cleanPhone),
		expiresAt,
		outboxId: outboxRow?.id ?? "",
	};
}

export interface VerifyPepOtpParams {
	tx: TenantDb;
	organizationId: string;
	patientId: string;
	enteredCode: string;
	consume: boolean;
	documentId?: string | undefined;
	targetEntityType?: string | undefined;
	targetEntityId?: string | undefined;
	now?: Date | undefined;
}

export type VerifyPepOtpOutcome =
	| {
			ok: true;
			otpId: string;
			phone: string | null;
			codeHash: string;
			deliveryStatus: string;
			outboxId: string | null;
	  }
	| {
			ok: false;
			reason: "not_found" | "attempts_exceeded" | "invalid_code" | "wrong_document";
			attemptCount: number;
			maxAttempts: number;
	  };

export async function verifyPepOtpInTx(
	params: VerifyPepOtpParams,
): Promise<VerifyPepOtpOutcome> {
	const {
		tx,
		organizationId,
		patientId,
		enteredCode,
		consume,
		documentId,
		targetEntityType,
		targetEntityId,
		now = new Date(),
	} = params;

	const effectiveTargetType = targetEntityType ?? (documentId ? "document" : null);
	const effectiveTargetId = targetEntityId ?? documentId ?? null;
	if (
		effectiveTargetId &&
		!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(effectiveTargetId)
	) {
		return {
			ok: false,
			reason: "wrong_document",
			attemptCount: 0,
			maxAttempts: PEP_OTP_MAX_ATTEMPTS,
		};
	}

	const baseConditions = [
		eq(schema.portalOtpCodes.organizationId, organizationId),
		eq(schema.portalOtpCodes.patientId, patientId),
		inArray(schema.portalOtpCodes.deliveryStatus, ["sent", "pending"]),
		isNull(schema.portalOtpCodes.consumedAt),
		gte(schema.portalOtpCodes.expiresAt, now),
	];

	const selectOtpFields = {
		id: schema.portalOtpCodes.id,
		codeHash: schema.portalOtpCodes.codeHash,
		phone: schema.portalOtpCodes.phone,
		attemptCount: schema.portalOtpCodes.attemptCount,
		deliveryStatus: schema.portalOtpCodes.deliveryStatus,
		deliveryErrorClass: schema.portalOtpCodes.deliveryErrorClass,
		targetEntityType: schema.portalOtpCodes.targetEntityType,
		targetEntityId: schema.portalOtpCodes.targetEntityId,
		outboxMessageId: schema.portalOtpCodes.outboxMessageId,
		verifiedAt: schema.portalOtpCodes.verifiedAt,
	};

	const scopedFilter =
		effectiveTargetType && effectiveTargetId
			? or(
					and(
						eq(schema.portalOtpCodes.targetEntityType, effectiveTargetType),
						eq(schema.portalOtpCodes.targetEntityId, effectiveTargetId),
					),
					isNull(schema.portalOtpCodes.targetEntityId),
				)
			: effectiveTargetType
				? or(
						eq(schema.portalOtpCodes.targetEntityType, effectiveTargetType),
						isNull(schema.portalOtpCodes.targetEntityType),
					)
				: undefined;

	let [latestOtp] = await tx
		.select(selectOtpFields)
		.from(schema.portalOtpCodes)
		.where(scopedFilter ? and(...baseConditions, scopedFilter) : and(...baseConditions))
		.orderBy(desc(schema.portalOtpCodes.createdAt))
		.limit(1)
		.for("update");

	if (!latestOtp && effectiveTargetType && effectiveTargetId) {
		const [otherTargetOtp] = await tx
			.select({ attemptCount: schema.portalOtpCodes.attemptCount })
			.from(schema.portalOtpCodes)
			.where(and(...baseConditions))
			.orderBy(desc(schema.portalOtpCodes.createdAt))
			.limit(1);
		if (otherTargetOtp) {
			return {
				ok: false,
				reason: "wrong_document",
				attemptCount: otherTargetOtp.attemptCount,
				maxAttempts: PEP_OTP_MAX_ATTEMPTS,
			};
		}
	}

	if (!latestOtp) {
		return {
			ok: false,
			reason: "not_found",
			attemptCount: 0,
			maxAttempts: PEP_OTP_MAX_ATTEMPTS,
		};
	}

	const isAlreadyVerified = Boolean(
		latestOtp.verifiedAt ||
			(latestOtp.deliveryErrorClass &&
				latestOtp.deliveryErrorClass.startsWith("verified:")),
	);
	if (!consume && isAlreadyVerified) {
		return {
			ok: false,
			reason: "not_found",
			attemptCount: latestOtp.attemptCount,
			maxAttempts: PEP_OTP_MAX_ATTEMPTS,
		};
	}

	const legacyBindingRaw = isAlreadyVerified && latestOtp.deliveryErrorClass?.startsWith("verified:")
		? latestOtp.deliveryErrorClass.slice("verified:".length)
		: (latestOtp.deliveryErrorClass ?? "");

	if (latestOtp.attemptCount >= PEP_OTP_MAX_ATTEMPTS) {
		await tx
			.update(schema.portalOtpCodes)
			.set({ consumedAt: now })
			.where(
				and(
					eq(schema.portalOtpCodes.id, latestOtp.id),
					eq(schema.portalOtpCodes.organizationId, organizationId),
				),
			);
		return {
			ok: false,
			reason: "attempts_exceeded",
			attemptCount: latestOtp.attemptCount,
			maxAttempts: PEP_OTP_MAX_ATTEMPTS,
		};
	}

	const boundDocId =
		latestOtp.targetEntityType === "document" && latestOtp.targetEntityId
			? latestOtp.targetEntityId
			: legacyBindingRaw.startsWith("doc:")
				? legacyBindingRaw.slice("doc:".length)
				: null;

	if (documentId && boundDocId && boundDocId !== documentId) {
		return {
			ok: false,
			reason: "wrong_document",
			attemptCount: latestOtp.attemptCount,
			maxAttempts: PEP_OTP_MAX_ATTEMPTS,
		};
	}

	if (
		targetEntityType &&
		targetEntityId &&
		latestOtp.targetEntityType === targetEntityType &&
		latestOtp.targetEntityId &&
		latestOtp.targetEntityId !== targetEntityId
	) {
		return {
			ok: false,
			reason: "wrong_document",
			attemptCount: latestOtp.attemptCount,
			maxAttempts: PEP_OTP_MAX_ATTEMPTS,
		};
	}

	const isValid = await verifyCredential(enteredCode.trim(), latestOtp.codeHash);
	if (!isValid) {
		const nextAttemptCount = latestOtp.attemptCount + 1;
		await tx
			.update(schema.portalOtpCodes)
			.set({
				attemptCount: nextAttemptCount,
				...(nextAttemptCount >= PEP_OTP_MAX_ATTEMPTS ? { consumedAt: now } : {}),
			})
			.where(
				and(
					eq(schema.portalOtpCodes.id, latestOtp.id),
					eq(schema.portalOtpCodes.organizationId, organizationId),
				),
			);

		return {
			ok: false,
			reason:
				nextAttemptCount >= PEP_OTP_MAX_ATTEMPTS
					? "attempts_exceeded"
					: "invalid_code",
			attemptCount: nextAttemptCount,
			maxAttempts: PEP_OTP_MAX_ATTEMPTS,
		};
	}

	if (consume) {
		await tx
			.update(schema.portalOtpCodes)
			.set({
				consumedAt: now,
				...(latestOtp.verifiedAt ? {} : { verifiedAt: now }),
			})
			.where(
				and(
					eq(schema.portalOtpCodes.id, latestOtp.id),
					eq(schema.portalOtpCodes.organizationId, organizationId),
				),
			);
	} else {
		await tx
			.update(schema.portalOtpCodes)
			.set({ verifiedAt: now })
			.where(
				and(
					eq(schema.portalOtpCodes.id, latestOtp.id),
					eq(schema.portalOtpCodes.organizationId, organizationId),
				),
			);
	}

	return {
		ok: true,
		otpId: latestOtp.id,
		phone: latestOtp.phone,
		codeHash: latestOtp.codeHash,
		deliveryStatus: consume ? "consumed" : "verified",
		outboxId: latestOtp.outboxMessageId ?? null,
	};
}
