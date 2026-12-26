import crypto from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import {
	isSafePublicHttpsUrl,
	isSafeRelativePortalUrl,
	type PushNotificationTrigger,
	type PushSubscribeInput,
} from "@dental/shared";
import type { TenantDb } from "../../db/rls.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { clinicMobileApps, organizations, pushSubscriptions } from "../../db/schema/index.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { decryptSecretWithKeyRing, encryptSecretWithKeyRing } from "../../security/keyRing.js";
import { WhiteLabelDomainError } from "./errors.js";

const logger = createApiLogger("webPushService");
const VAPID_KEYRING_PURPOSE = "clinic_vapid_private_key";

const PHI_FORBIDDEN_PATTERNS: readonly { readonly code: string; readonly regex: RegExp }[] = [
	{
		code: "ORDER_804N_CODE",
		regex: /(?<![\p{L}\p{N}_])[AАBВ]\d{2}\.\d{2,3}\.\d{3}(?:\.\d{3})?(?![\p{L}\p{N}_]|\.\d)/iu,
	},
	{
		code: "ICD10_CODE",
		regex: /(?<![\p{L}\p{N}_])[A-ZА-ЯЁ]\d{2}(?:\.\d{1,2})?(?![\p{L}\p{N}_])/u,
	},
	{
		code: "TOOTH_NUMBER",
		regex: /(?<![\p{L}\p{N}_])(?:зуб(?:а|ов|ы|у|е|ом)?|единиц[ауы]?)\s*№?\s*[1-8][1-8](?![\p{L}\p{N}_])/iu,
	},
	{ code: "FDI_HASH_TOOTH", regex: /#[1-8][1-8]\b/ },
	{
		code: "CLINICAL_TERM",
		regex: /(?<![\p{L}\p{N}_])(?:(?:пульпит|кариес|периодонтит|пародонтит|гингивит|имплант|удалени|экстракц|эндодонт|пломб|корон(?:к|ок)|брекет|наркоз|диагноз|снимк|ортопантомограмм|анализ|кист|резекц|абсцесс|протез|винир|элайнер|анестез|операци|профгигиен)\p{L}*|снимок|клкт|кт|(?:зуб|корн|корен|нерв|имплант|кист|восьм[её]рк|единиц)\p{L}*\s+(?:\p{L}+\s+){0,2}(?:удал[её]н\p{L}*|удалили|удалить)|(?:удал[её]н\p{L}*|удалили|удалить)\s+(?:\p{L}+\s+){0,2}(?:зуб|корн|корен|нерв|имплант|кист|восьм[её]рк|единиц)\p{L}*)(?![\p{L}\p{N}_])/iu,
	},
	{
		code: "FINANCIAL_AMOUNT",
		regex: /(?<![А-ЯЁа-яёA-Za-z0-9_])\d[\d\s.,]{0,12}\s*(?:₽|руб\.?|коп\.?|долг|задолженност)/i,
	},
	{
		code: "PHONE_NUMBER",
		regex: /(?:\+7|8)[\s-]?\(?\d{3}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}/,
	},
	{
		code: "PATIENT_FULL_NAME",
		regex: /(?<![\p{L}\p{N}_])[А-ЯЁ][а-яё]{2,}\s+[А-ЯЁ][а-яё]{2,}(?:\s+[А-ЯЁ][а-яё]{3,}(?:ич|овна|евна|ична))?(?![\p{L}\p{N}_])/u,
	},
];

export interface SanitizedPushResult {
	payload: PushNotificationTrigger;
	hadPhiLeak: boolean;
	matchedRules: readonly string[];
}

export function detectPushPhiViolations(text: string): string[] {
	const matched: string[] = [];
	for (const rule of PHI_FORBIDDEN_PATTERNS) {
		if (rule.regex.test(text)) {
			matched.push(rule.code);
		}
	}
	return matched;
}

/**
 * 323-ФЗ ст. 13 guard: ensures 0 bytes of medical secrets, diagnoses, tooth numbers, or patient PII
 * ever pass through OS Push / APNs / FCM relays.
 */
export function sanitizePushPayload(
	input: PushNotificationTrigger,
	options?: { readonly strict?: boolean | undefined } | undefined,
): SanitizedPushResult {
	const combined = `${input.title}\n${input.body}`;
	const matchedRules = detectPushPhiViolations(combined);
	if (matchedRules.length > 0 && options?.strict) {
		throw new WhiteLabelDomainError(
			400,
			"PUSH_PHI_FORBIDDEN",
			"Push-уведомление не должно содержать персональные или медицинские данные (323-ФЗ ст. 13).",
			{ matchedRules },
		);
	}
	const safeUrl = isSafeRelativePortalUrl(input.url) ? input.url : "/";
	if (matchedRules.length > 0) {
		return {
			payload: {
				title: "Новое уведомление клиники",
				body: "У клиники есть обновление по вашему визиту. Откройте личный кабинет.",
				url: safeUrl,
				...(input.tag ? { tag: input.tag } : {}),
			},
			hadPhiLeak: true,
			matchedRules,
		};
	}

	return {
		payload: {
			title: input.title.trim().slice(0, 80),
			body: input.body.trim().slice(0, 180),
			url: safeUrl,
			...(input.tag ? { tag: input.tag } : {}),
		},
		hadPhiLeak: false,
		matchedRules: [],
	};
}

export interface VapidKeyPair {
	publicKeyB64Url: string;
	privateKeyB64Url: string;
}

export function generateVapidKeyPair(): VapidKeyPair {
	const ecdh = crypto.createECDH("prime256v1");
	ecdh.generateKeys();
	const publicKeyB64Url = ecdh.getPublicKey().toString("base64url");
	const privateKeyB64Url = ecdh.getPrivateKey().toString("base64url");
	return { publicKeyB64Url, privateKeyB64Url };
}

function buildEcPrivateKeyObjectFromRaw(
	publicKeyB64Url: string,
	privateKeyB64Url: string,
): crypto.KeyObject {
	const pubBytes = Buffer.from(publicKeyB64Url, "base64url");
	if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
		throw new WhiteLabelDomainError(500, "INVALID_VAPID_PUBLIC_KEY", "Некорректный публичный ключ VAPID.");
	}
	const x = pubBytes.subarray(1, 33).toString("base64url");
	const y = pubBytes.subarray(33, 65).toString("base64url");
	const d = Buffer.from(privateKeyB64Url, "base64url").toString("base64url");
	return crypto.createPrivateKey({
		key: { kty: "EC", crv: "P-256", x, y, d },
		format: "jwk",
	});
}

export function signVapidJwt(params: {
	audience: string;
	subject: string;
	publicKeyB64Url: string;
	privateKeyB64Url: string;
	expirationSeconds?: number | undefined;
}): string {
	const header = Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" }), "utf8").toString("base64url");
	const nowSec = Math.floor(Date.now() / 1000);
	const payload = Buffer.from(
		JSON.stringify({
			aud: params.audience,
			exp: nowSec + (params.expirationSeconds ?? 3600),
			sub: params.subject,
		}),
		"utf8",
	).toString("base64url");
	const unsigned = `${header}.${payload}`;
	const privKey = buildEcPrivateKeyObjectFromRaw(params.publicKeyB64Url, params.privateKeyB64Url);
	const signature = crypto.sign("sha256", Buffer.from(unsigned, "utf8"), {
		key: privKey,
		dsaEncoding: "ieee-p1363",
	});
	return `${unsigned}.${signature.toString("base64url")}`;
}

function hkdfSha256(ikm: Buffer, salt: Buffer, info: Buffer, length: number): Buffer {
	const raw = crypto.hkdfSync("sha256", ikm, salt, info, length);
	return Buffer.from(raw);
}

/**
 * RFC 8291 aes128gcm WebPush payload encryption using pure Node crypto.
 */
export function encryptWebPushPayload(params: {
	payloadText: string;
	p256dhB64Url: string;
	authSecretB64Url: string;
}): { readonly body: Buffer; readonly localPublicKey: Buffer } {
	const uaPublic = Buffer.from(params.p256dhB64Url, "base64url");
	const authSecret = Buffer.from(params.authSecretB64Url, "base64url");
	if (uaPublic.length !== 65 || uaPublic[0] !== 0x04 || authSecret.length < 16) {
		throw new WhiteLabelDomainError(
			400,
			"INVALID_WEBPUSH_KEYS",
			"Некорректные ключи подписки p256dh/auth.",
		);
	}

	const asKeypair = crypto.createECDH("prime256v1");
	asKeypair.generateKeys();
	const asPublic = asKeypair.getPublicKey();
	const ecdhSecret = asKeypair.computeSecret(uaPublic);

	const prkKeyInfo = Buffer.concat([Buffer.from("WebPush: info\0", "utf8"), uaPublic, asPublic]);
	const ikm = hkdfSha256(ecdhSecret, authSecret, prkKeyInfo, 32);

	const salt = crypto.randomBytes(16);
	const cek = hkdfSha256(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0", "utf8"), 16);
	const nonce = hkdfSha256(ikm, salt, Buffer.from("Content-Encoding: nonce\0", "utf8"), 12);

	const plaintextWithDelimiter = Buffer.concat([
		Buffer.from(params.payloadText, "utf8"),
		Buffer.from([0x02]),
	]);
	const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
	const ciphertext = Buffer.concat([
		cipher.update(plaintextWithDelimiter),
		cipher.final(),
		cipher.getAuthTag(),
	]);

	const header = Buffer.alloc(16 + 4 + 1 + asPublic.length);
	salt.copy(header, 0);
	header.writeUInt32BE(4096, 16);
	header.writeUInt8(asPublic.length, 20);
	asPublic.copy(header, 21);

	return {
		body: Buffer.concat([header, ciphertext]),
		localPublicKey: asPublic,
	};
}

export type PushHttpTransport = (input: {
	endpoint: string;
	headers: Record<string, string>;
	body: Buffer;
}) => Promise<{ readonly status: number; readonly text: string }>;

export const defaultPushHttpTransport: PushHttpTransport = async ({ endpoint, headers, body }) => {
	if (!isSafePublicHttpsUrl(endpoint)) {
		throw new WhiteLabelDomainError(
			400,
			"UNSAFE_PUSH_ENDPOINT",
			"Push endpoint должен использовать публичный HTTPS-адрес.",
		);
	}
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 10_000);
	try {
		// GOV-P1-9: запрещаем HTTP-редиректы (блок SSRF через 302 -> http://127.0.0.1)
		// Do NOT set manual Content-Length on fetch() with Uint8Array body:
		// undici rejects it with UND_ERR_INVALID_ARG ("invalid content-length header").
		const res = await fetch(endpoint, {
			method: "POST",
			redirect: "error",
			headers: {
				...headers,
			},
			body: new Uint8Array(body),
			signal: controller.signal,
		});
		if (res.status >= 300 && res.status < 400) {
			throw new WhiteLabelDomainError(
				400,
				"UNSAFE_PUSH_REDIRECT",
				"Редиректы на Push endpoint запрещены.",
			);
		}
		const text = await res.text();
		return { status: res.status, text };
	} finally {
		clearTimeout(timer);
	}
};

function buildVapidAad(organizationId: string): string {
	return `clinic_mobile_apps:${organizationId}:vapid`;
}

export async function ensureClinicVapidKeysInTx(
	tx: TenantDb,
	organizationId: string,
): Promise<VapidKeyPair | null> {
	const [appRow] = await tx
		.select({
			id: clinicMobileApps.id,
			vapidPublicKey: clinicMobileApps.vapidPublicKey,
			vapidPrivateKeyEncrypted: clinicMobileApps.vapidPrivateKeyEncrypted,
		})
		.from(clinicMobileApps)
		.where(eq(clinicMobileApps.organizationId, organizationId))
		.orderBy(asc(clinicMobileApps.id))
		.for("update")
		.limit(1);

	if (!appRow) {
		return null;
	}

	if (appRow.vapidPublicKey && appRow.vapidPrivateKeyEncrypted) {
		const priv = decryptSecretWithKeyRing(
			appRow.vapidPrivateKeyEncrypted,
			buildVapidAad(organizationId),
			{ purpose: VAPID_KEYRING_PURPOSE },
		);
		return {
			publicKeyB64Url: appRow.vapidPublicKey,
			privateKeyB64Url: priv,
		};
	}

	const generated = generateVapidKeyPair();
	const encrypted = encryptSecretWithKeyRing(
		generated.privateKeyB64Url,
		buildVapidAad(organizationId),
		{ purpose: VAPID_KEYRING_PURPOSE },
	);

	await tx
		.update(clinicMobileApps)
		.set({
			vapidPublicKey: generated.publicKeyB64Url,
			vapidPrivateKeyEncrypted: encrypted.payload,
			updatedAt: new Date(),
		})
		.where(eq(clinicMobileApps.id, appRow.id));

	return generated;
}

export async function upsertPushSubscription(params: {
	organizationId: string;
	subject: { readonly patientId?: string | undefined; readonly userId?: string | undefined };
	input: PushSubscribeInput;
}): Promise<{ readonly id: string; readonly platform: string; readonly vapidPublicKey: string | null }> {
	if (!params.subject.patientId && !params.subject.userId) {
		throw new WhiteLabelDomainError(
			400,
			"PUSH_SUBJECT_REQUIRED",
			"Не указан владелец push-подписки.",
		);
	}

	return withTenantWriteCtx(params.organizationId, async (tx) => {
		const vapid = await ensureClinicVapidKeysInTx(tx, params.organizationId);
		const now = new Date();

		if (params.input.platform === "webpush" && params.input.endpoint) {
			if (!isSafePublicHttpsUrl(params.input.endpoint)) {
				throw new WhiteLabelDomainError(
					400,
					"UNSAFE_PUSH_ENDPOINT",
					"Push endpoint должен использовать публичный HTTPS-адрес.",
				);
			}
			const [existingSub] = await tx
				.select({
					id: pushSubscriptions.id,
					patientId: pushSubscriptions.patientId,
					userId: pushSubscriptions.userId,
				})
				.from(pushSubscriptions)
				.where(
					and(
						eq(pushSubscriptions.organizationId, params.organizationId),
						eq(pushSubscriptions.endpoint, params.input.endpoint),
					),
				)
				.limit(1);
			if (
				existingSub &&
				((params.subject.patientId &&
					existingSub.patientId &&
					existingSub.patientId !== params.subject.patientId) ||
					(params.subject.userId &&
						existingSub.userId &&
						existingSub.userId !== params.subject.userId))
			) {
				throw new WhiteLabelDomainError(
					409,
					"PUSH_ENDPOINT_OWNED_BY_OTHER_SUBJECT",
					"Этот адрес push-подписки уже привязан к другому пользователю.",
				);
			}
			const [saved] = await tx
				.insert(pushSubscriptions)
				.values({
					organizationId: params.organizationId,
					patientId: params.subject.patientId ?? null,
					userId: params.subject.userId ?? null,
					platform: "webpush",
					endpoint: params.input.endpoint,
					p256dh: params.input.p256dh ?? null,
					authSecret: params.input.auth ?? null,
					userAgent: params.input.userAgent ?? null,
					isActive: true,
					revokedAt: null,
					revokeReason: null,
					failureCount: 0,
					createdAt: now,
					updatedAt: now,
				})
				.onConflictDoUpdate({
					target: [pushSubscriptions.organizationId, pushSubscriptions.endpoint],
					set: {
						p256dh: params.input.p256dh ?? null,
						authSecret: params.input.auth ?? null,
						userAgent: params.input.userAgent ?? null,
						isActive: true,
						revokedAt: null,
						revokeReason: null,
						failureCount: 0,
						updatedAt: now,
					},
				})
				.returning({ id: pushSubscriptions.id, platform: pushSubscriptions.platform });

			if (!saved) {
				throw new WhiteLabelDomainError(500, "PUSH_UPSERT_FAILED", "Не удалось сохранить push-подписку.");
			}
			return { ...saved, vapidPublicKey: vapid?.publicKeyB64Url ?? null };
		}

		if (params.input.fcmToken) {
			const [saved] = await tx
				.insert(pushSubscriptions)
				.values({
					organizationId: params.organizationId,
					patientId: params.subject.patientId ?? null,
					userId: params.subject.userId ?? null,
					platform: params.input.platform,
					fcmToken: params.input.fcmToken,
					userAgent: params.input.userAgent ?? null,
					isActive: true,
					revokedAt: null,
					revokeReason: null,
					failureCount: 0,
					createdAt: now,
					updatedAt: now,
				})
				.onConflictDoUpdate({
					target: [pushSubscriptions.organizationId, pushSubscriptions.fcmToken],
					set: {
						patientId: params.subject.patientId ?? null,
						userId: params.subject.userId ?? null,
						platform: params.input.platform,
						userAgent: params.input.userAgent ?? null,
						isActive: true,
						revokedAt: null,
						revokeReason: null,
						failureCount: 0,
						updatedAt: now,
					},
				})
				.returning({ id: pushSubscriptions.id, platform: pushSubscriptions.platform });

			if (!saved) {
				throw new WhiteLabelDomainError(500, "PUSH_UPSERT_FAILED", "Не удалось сохранить push-подписку.");
			}
			return { ...saved, vapidPublicKey: vapid?.publicKeyB64Url ?? null };
		}

		throw new WhiteLabelDomainError(400, "PUSH_INPUT_INVALID", "Отсутствует endpoint или fcmToken.");
	});
}

export async function revokePushSubscriptionsForPatient(params: {
	tx?: TenantDb | undefined;
	organizationId: string;
	patientId: string;
	endpoint?: string | undefined;
	reason: string;
}): Promise<number> {
	const run = async (tx: TenantDb): Promise<number> => {
		const now = new Date();
		const conditions = [
			eq(pushSubscriptions.organizationId, params.organizationId),
			eq(pushSubscriptions.patientId, params.patientId),
			eq(pushSubscriptions.isActive, true),
		];
		if (params.endpoint) {
			conditions.push(eq(pushSubscriptions.endpoint, params.endpoint));
		}
		const updated = await tx
			.update(pushSubscriptions)
			.set({
				isActive: false,
				revokedAt: now,
				revokeReason: params.reason,
				updatedAt: now,
			})
			.where(and(...conditions))
			.returning({ id: pushSubscriptions.id });
		return updated.length;
	};

	if (params.tx) {
		return run(params.tx);
	}
	return withTenantWriteCtx(params.organizationId, run);
}

export async function revokePushSubscriptionsForStaffUser(params: {
	tx?: TenantDb | undefined;
	organizationId: string;
	userId: string;
	reason: string;
}): Promise<number> {
	const run = async (tx: TenantDb): Promise<number> => {
		const now = new Date();
		const updated = await tx
			.update(pushSubscriptions)
			.set({
				isActive: false,
				revokedAt: now,
				revokeReason: params.reason,
				updatedAt: now,
			})
			.where(
				and(
					eq(pushSubscriptions.organizationId, params.organizationId),
					eq(pushSubscriptions.userId, params.userId),
					eq(pushSubscriptions.isActive, true),
				),
			)
			.returning({ id: pushSubscriptions.id });
		return updated.length;
	};

	if (params.tx) {
		return run(params.tx);
	}
	return withTenantWriteCtx(params.organizationId, run);
}

export interface DispatchPushResult {
	sentCount: number;
	revokedCount: number;
	failedCount: number;
	sanitizedPhiCount: number;
}

function isValidVapidSubject(raw: string): boolean {
	const trimmed = raw.trim();
	if (!trimmed) return false;
	const lower = trimmed.toLowerCase();
	if (lower.includes(".invalid") || lower.includes("@localhost") || lower.includes("//localhost")) {
		return false;
	}
	if (lower.startsWith("mailto:")) {
		const email = trimmed.slice("mailto:".length).trim();
		return /^[^\s@]+@[^\s@.]+\.[^\s@.]+$/.test(email);
	}
	if (lower.startsWith("https://")) {
		try {
			const parsed = new URL(trimmed);
			return parsed.protocol === "https:" && Boolean(parsed.hostname) && parsed.hostname.includes(".");
		} catch (urlErr: unknown) {
			logger.warn(
				{ err: safeLogError(urlErr) },
				"Invalid HTTPS VAPID subject URL rejected",
			);
			return false;
		}
	}
	return false;
}

/**
 * Dispatches 0-PHI generic notifications to active WebPush subscriptions of a patient.
 * Performs network I/O strictly outside PG transactions and revokes expired 404/410 endpoints.
 */
export async function sendZeroPhiPushToPatient(params: {
	organizationId: string;
	patientId: string;
	trigger: PushNotificationTrigger;
	vapidSubject?: string | undefined;
	transport?: PushHttpTransport | undefined;
}): Promise<DispatchPushResult> {
	const sanitized = sanitizePushPayload(params.trigger);
	const payloadJson = JSON.stringify(sanitized.payload);

	const loaded = await withTenantWriteCtx(params.organizationId, async (tx) => {
		const vapid = await ensureClinicVapidKeysInTx(tx, params.organizationId);
		const [orgRow] = await tx
			.select({ email: organizations.email })
			.from(organizations)
			.where(eq(organizations.id, params.organizationId))
			.limit(1);
		const subs = await tx
			.select({
				id: pushSubscriptions.id,
				platform: pushSubscriptions.platform,
				endpoint: pushSubscriptions.endpoint,
				p256dh: pushSubscriptions.p256dh,
				authSecret: pushSubscriptions.authSecret,
			})
			.from(pushSubscriptions)
			.where(
				and(
					eq(pushSubscriptions.organizationId, params.organizationId),
					eq(pushSubscriptions.patientId, params.patientId),
					eq(pushSubscriptions.isActive, true),
				),
			);
		return { vapid, subs, orgEmail: orgRow?.email?.trim() || null };
	});

	if (!loaded.vapid || loaded.subs.length === 0) {
		return {
			sentCount: 0,
			revokedCount: 0,
			failedCount: 0,
			sanitizedPhiCount: sanitized.hadPhiLeak ? 1 : 0,
		};
	}

	const transport = params.transport ?? defaultPushHttpTransport;
	// Apple APNs rejects RFC 2606 .invalid and localhost mailto subjects with 403 BadJwtToken.
	const rawVapidSubject =
		params.vapidSubject?.trim() ||
		process.env.DENTE_VAPID_SUBJECT?.trim() ||
		(loaded.orgEmail ? `mailto:${loaded.orgEmail}` : "");
	if (!isValidVapidSubject(rawVapidSubject)) {
		throw new WhiteLabelDomainError(
			503,
			"VAPID_SUBJECT_NOT_CONFIGURED",
			"Не указан корректный контактный адрес VAPID (DENTE_VAPID_SUBJECT или email клиники). Адреса .invalid и localhost не принимаются.",
		);
	}
	const vapidSubject = rawVapidSubject;

	let sentCount = 0;
	const revokedIds: { id: string; reason: string }[] = [];
	const deliveredIds: string[] = [];
	const failedIds: string[] = [];

	// Execute network calls outside PG transactions
	for (const sub of loaded.subs) {
		if (sub.platform !== "webpush" || !sub.endpoint || !sub.p256dh || !sub.authSecret) {
			continue;
		}
		try {
			if (!isSafePublicHttpsUrl(sub.endpoint)) {
				revokedIds.push({ id: sub.id, reason: "unsafe_endpoint_blocked" });
				continue;
			}
			const endpointUrl = new URL(sub.endpoint);
			const jwt = signVapidJwt({
				audience: endpointUrl.origin,
				subject: vapidSubject,
				publicKeyB64Url: loaded.vapid.publicKeyB64Url,
				privateKeyB64Url: loaded.vapid.privateKeyB64Url,
			});
			const encrypted = encryptWebPushPayload({
				payloadText: payloadJson,
				p256dhB64Url: sub.p256dh,
				authSecretB64Url: sub.authSecret,
			});
			const res = await transport({
				endpoint: sub.endpoint,
				headers: {
					TTL: "86400",
					Urgency: "normal",
					"Content-Encoding": "aes128gcm",
					"Content-Type": "application/octet-stream",
					Authorization: `vapid t=${jwt}, k=${loaded.vapid.publicKeyB64Url}`,
				},
				body: encrypted.body,
			});

			if (res.status >= 200 && res.status < 300) {
				sentCount += 1;
				deliveredIds.push(sub.id);
			} else if (
				res.status === 404 ||
				res.status === 410 ||
				res.text.includes("UNREGISTERED")
			) {
				revokedIds.push({ id: sub.id, reason: `push_gone_${res.status}` });
			} else {
				failedIds.push(sub.id);
			}
		} catch (err) {
			logger.warn(
				{
					err: safeLogError(err),
					organizationId: params.organizationId,
					subscriptionId: sub.id,
				},
				"Failed to dispatch WebPush notification",
			);
			failedIds.push(sub.id);
		}
	}

	if (revokedIds.length > 0 || deliveredIds.length > 0 || failedIds.length > 0) {
		await withTenantWriteCtx(params.organizationId, async (tx) => {
			const now = new Date();
			for (const rev of revokedIds) {
				await tx
					.update(pushSubscriptions)
					.set({
						isActive: false,
						revokedAt: now,
						revokeReason: rev.reason,
						updatedAt: now,
					})
					.where(
						and(
							eq(pushSubscriptions.organizationId, params.organizationId),
							eq(pushSubscriptions.id, rev.id),
						),
					);
			}
			for (const id of deliveredIds) {
				await tx
					.update(pushSubscriptions)
					.set({
						lastPushedAt: now,
						failureCount: 0,
						updatedAt: now,
					})
					.where(
						and(
							eq(pushSubscriptions.organizationId, params.organizationId),
							eq(pushSubscriptions.id, id),
						),
					);
			}
			for (const id of failedIds) {
				const [row] = await tx
					.select({ failureCount: pushSubscriptions.failureCount })
					.from(pushSubscriptions)
					.where(
						and(
							eq(pushSubscriptions.organizationId, params.organizationId),
							eq(pushSubscriptions.id, id),
						),
					)
					.limit(1);
				if (row) {
					const nextCount = row.failureCount + 1;
					await tx
						.update(pushSubscriptions)
						.set({
							failureCount: nextCount,
							isActive: nextCount < 5,
							revokedAt: nextCount >= 5 ? now : null,
							revokeReason: nextCount >= 5 ? "max_delivery_failures" : null,
							updatedAt: now,
						})
						.where(
							and(
								eq(pushSubscriptions.organizationId, params.organizationId),
								eq(pushSubscriptions.id, id),
							),
						);
				}
			}
		});
	}

	return {
		sentCount,
		revokedCount: revokedIds.length,
		failedCount: failedIds.length,
		sanitizedPhiCount: sanitized.hadPhiLeak ? 1 : 0,
	};
}
