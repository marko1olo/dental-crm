import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import crypto from "node:crypto";
import {
	DLP_EXPORT_APPROVAL_HEADER,
	DLP_EXPORT_APPROVAL_TTL_SECONDS,
	DlpExportApprovalInvalid,
	DlpExportApprovalRequired,
	DlpVerificationFailed,
	DlpVerificationMethodUnavailable,
	OwnerExportOnly,
	type CreateExportApprovalRequest,
	type CreateExportApprovalResponse,
	type DlpExportScope,
	escapeHtml,
	formatShortEntityCode,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import type { TenantDb } from "../../db/client.js";
import { dlpExportApprovals, organizations, users } from "../../db/schema.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { renderIssuedHtmlToPdf } from "../../routes/documents/sharedDocUtils/archiveAndPdfRenderer.js";
import { resolveTelegramRuntimeContextWithDb } from "../../routes/telegram/telegramRuntimeResolver.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import { findActiveDenteTelegramChatLinkBySubject } from "../../telegram/chatLinks.js";
import { sendTelegramTextMessage } from "../../telegramTransport.js";
import { verifyCredential } from "../../utils/cryptoHelper.js";
import { decryptTelegramChatId } from "../../utils/telegramChatRef.js";
import {
	clinicTimeZone,
	DEFAULT_CLINIC_TIME_ZONE,
} from "../reports/managerReports/timezone.js";
import { persistIncidentAndNotifyOwnerAsync } from "./behavioralDlpGuard.js";
import { getEffectiveDlpPolicy } from "./dlpPolicyService.js";

const logger = createApiLogger("dlpExportArmor");

const TELEGRAM_OTP_TTL_MS = 5 * 60 * 1000;
const TELEGRAM_OTP_MAX_ATTEMPTS = 5;
const TELEGRAM_OTP_MAX_CHALLENGES_PER_WINDOW = 3;
const telegramOtpChallenges = new BoundedTtlMap<
	string,
	{ codeHash: string; scope: DlpExportScope; attempts: number }
>({
	maxEntries: 2_000,
	ttlMs: TELEGRAM_OTP_TTL_MS,
});
const telegramOtpIssueRate = new BoundedTtlMap<string, { count: number }>({
	maxEntries: 2_000,
	ttlMs: TELEGRAM_OTP_TTL_MS,
});

function sha256Hex(raw: string | Buffer): string {
	return crypto.createHash("sha256").update(raw).digest("hex");
}

function toPdfHexUtf16Be(text: string): string {
	const buf = Buffer.alloc(2 + text.length * 2);
	buf[0] = 0xfe;
	buf[1] = 0xff;
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		buf[2 + i * 2] = (code >> 8) & 0xff;
		buf[3 + i * 2] = code & 0xff;
	}
	return `<${buf.toString("hex").toUpperCase()}>`;
}

function escapePdfAscii(text: string): string {
	const ascii = text.replace(/[^\x20-\x7e]/g, " ");
	return ascii.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export function resetDlpExportChallengesForTests(): void {
	telegramOtpChallenges.clear();
	telegramOtpIssueRate.clear();
}

export async function issueTelegramExportOtpChallenge(params: {
	organizationId: string;
	ownerUserId: string;
	exportScope: DlpExportScope;
}): Promise<{ ok: true; expiresInSeconds: number } | { ok: false; error: string; message: string }> {
	const { organizationId, ownerUserId, exportScope } = params;
	const rateKey = `${organizationId}:${ownerUserId}`;
	const issuedEntry = telegramOtpIssueRate.get(rateKey);
	if (issuedEntry && issuedEntry.count >= TELEGRAM_OTP_MAX_CHALLENGES_PER_WINDOW) {
		return {
			ok: false,
			error: "DlpOtpRateLimited",
			message: "Слишком много запросов одноразового кода. Повторите попытку через 5 минут.",
		};
	}
	const runtime = await resolveTelegramRuntimeContextWithDb(organizationId);
	if (!runtime.ok || runtime.context.settings.mode === "disabled" || !runtime.context.botToken) {
		return {
			ok: false,
			error: DlpVerificationMethodUnavailable,
			message: "Telegram-бот клиники не настроен для отправки одноразового кода.",
		};
	}

	const chatLink = await findActiveDenteTelegramChatLinkBySubject(
		{ organizationId },
		"staff",
		ownerUserId,
	);
	if (!chatLink?.chatTransportRef) {
		return {
			ok: false,
			error: DlpVerificationMethodUnavailable,
			message: "У владельца клиники не привязан Telegram-чат для получения кода.",
		};
	}
	const chatId = decryptTelegramChatId(chatLink.chatTransportRef);
	if (!chatId) {
		return {
			ok: false,
			error: DlpVerificationMethodUnavailable,
			message: "Не удалось расшифровать привязку Telegram-чата владельца.",
		};
	}

	const otpCode = String(crypto.randomInt(100000, 999999));
	telegramOtpChallenges.set(rateKey, {
		codeHash: sha256Hex(otpCode),
		scope: exportScope,
		attempts: 0,
	});
	telegramOtpIssueRate.set(rateKey, {
		count: (issuedEntry?.count ?? 0) + 1,
	});

	const sent = await sendTelegramTextMessage({
		botToken: runtime.context.botToken,
		chatId,
		text: `Код подтверждения массового экспорта (${exportScope}): ${otpCode}\nСрок действия: 5 минут.`,
		timeoutMs: 5000,
	});
	if (!sent.ok) {
		telegramOtpChallenges.delete(rateKey);
		return {
			ok: false,
			error: DlpVerificationMethodUnavailable,
			message: "Не удалось доставить одноразовый код в Telegram.",
		};
	}
	return { ok: true, expiresInSeconds: 300 };
}

export async function issueExportApprovalToken(params: {
	organizationId: string;
	ownerUserId: string;
	requestBody: CreateExportApprovalRequest;
	tx: TenantDb;
}): Promise<
	| { ok: true; response: CreateExportApprovalResponse }
	| { ok: false; statusCode: number; error: string; message: string }
> {
	const { organizationId, ownerUserId, requestBody, tx } = params;

	const ownerRows = await tx
		.select({
			id: users.id,
			role: users.role,
			isActive: users.isActive,
			passwordHash: users.passwordHash,
		})
		.from(users)
		.where(and(eq(users.organizationId, organizationId), eq(users.id, ownerUserId)))
		.limit(1);

	const orgRows = await tx
		.select({ passwordHash: organizations.passwordHash })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const owner = ownerRows[0];
	if (!owner || !owner.isActive || owner.role !== "owner") {
		return {
			ok: false,
			statusCode: 403,
			error: OwnerExportOnly,
			message: "Подтверждение массового экспорта доступно только активному владельцу клиники.",
		};
	}

	let verified = false;
	if (requestBody.verificationMethod === "password_reauth") {
		const storedHash = owner.passwordHash ?? orgRows[0]?.passwordHash ?? null;
		if (!storedHash) {
			return {
				ok: false,
				statusCode: 400,
				error: DlpVerificationMethodUnavailable,
				message: "Для учётной записи владельца не задан пароль для повторной проверки.",
			};
		}
		verified = await verifyCredential(requestBody.secret, storedHash);
	} else if (requestBody.verificationMethod === "telegram_otp") {
		const challengeKey = `${organizationId}:${ownerUserId}`;
		const challenge = telegramOtpChallenges.get(challengeKey);
		if (!challenge || challenge.scope !== requestBody.exportScope) {
			return {
				ok: false,
				statusCode: 401,
				error: DlpVerificationFailed,
				message: "Одноразовый код в Telegram не найден или истёк.",
			};
		}
		const providedHash = Buffer.from(sha256Hex(requestBody.secret.trim()), "hex");
		const expectedHash = Buffer.from(challenge.codeHash, "hex");
		verified =
			providedHash.length === expectedHash.length &&
			crypto.timingSafeEqual(providedHash, expectedHash);
		if (verified) {
			telegramOtpChallenges.delete(challengeKey);
		} else {
			const nextAttempts = challenge.attempts + 1;
			if (nextAttempts >= TELEGRAM_OTP_MAX_ATTEMPTS) {
				telegramOtpChallenges.delete(challengeKey);
				return {
					ok: false,
					statusCode: 429,
					error: DlpVerificationFailed,
					message: "Превышено число попыток ввода одноразового кода. Запросите новый код.",
				};
			}
			telegramOtpChallenges.set(challengeKey, {
				...challenge,
				attempts: nextAttempts,
			});
		}
	} else {
		return {
			ok: false,
			statusCode: 400,
			error: DlpVerificationMethodUnavailable,
			message:
				"TOTP-генератор не привязан к профилю. Используйте повторный ввод пароля или Telegram-код.",
		};
	}

	if (!verified) {
		return {
			ok: false,
			statusCode: 401,
			error: DlpVerificationFailed,
			message: "Неверный пароль или одноразовый код подтверждения.",
		};
	}

	const rawToken = crypto.randomBytes(32).toString("base64url");
	const tokenHash = sha256Hex(rawToken);
	const expiresAt = new Date(Date.now() + DLP_EXPORT_APPROVAL_TTL_SECONDS * 1000);

	const [inserted] = await tx
		.insert(dlpExportApprovals)
		.values({
			organizationId,
			ownerUserId,
			exportScope: requestBody.exportScope,
			verificationMethod: requestBody.verificationMethod,
			approvalTokenHash: tokenHash,
			expiresAt,
		})
		.returning({ id: dlpExportApprovals.id });

	if (!inserted) {
		throw new Error("Не удалось выпустить токен подтверждения экспорта.");
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "dlp_export_approval",
			entityId: inserted.id,
			action: "issued",
			reason: `scope=${requestBody.exportScope};method=${requestBody.verificationMethod}`,
			actorUserId: ownerUserId,
		},
		tx,
	);

	return {
		ok: true,
		response: {
			ok: true,
			approvalId: inserted.id,
			approvalToken: rawToken,
			headerName: DLP_EXPORT_APPROVAL_HEADER,
			exportScope: requestBody.exportScope,
			verificationMethod: requestBody.verificationMethod,
			expiresAt: expiresAt.toISOString(),
			ttlSeconds: DLP_EXPORT_APPROVAL_TTL_SECONDS,
			singleUse: true,
		},
	};
}

export type ExportArmorAuthorizationResult =
	| {
			allowed: true;
			stepupUsed: boolean;
			approvalId: string | null;
			watermarkPdfExports: boolean;
			actorFullName: string;
			timezone: string;
	  }
	| {
			allowed: false;
			statusCode: number;
			error: string;
			message: string;
	  };

export async function authorizeAndConsumeBulkExport(params: {
	organizationId: string;
	principal: VerifiedPrincipal;
	exportScope: DlpExportScope;
	approvalHeaderValue: string | string[] | undefined;
	ipAddress: string | null;
	userAgent: string | null;
	runReadTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
	runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
}): Promise<ExportArmorAuthorizationResult> {
	const {
		organizationId,
		principal,
		exportScope,
		approvalHeaderValue,
		ipAddress,
		userAgent,
		runReadTx,
		runWriteTx,
	} = params;

	const meta = await runReadTx(async (tx) => {
		const resolved = await getEffectiveDlpPolicy(organizationId, tx);
		const tz = (await clinicTimeZone(organizationId, tx)) ?? DEFAULT_CLINIC_TIME_ZONE;
		let actorFullName = "";
		if (principal.userId) {
			const [u] = await tx
				.select({ fullName: users.fullName })
				.from(users)
				.where(and(eq(users.organizationId, organizationId), eq(users.id, principal.userId)))
				.limit(1);
			if (u?.fullName) actorFullName = u.fullName;
		}
		return { resolved, timezone: tz, actorFullName };
	});

	if (!meta.resolved.effective.shieldActive || !meta.resolved.policy.requireOwnerStepupForExport) {
		return {
			allowed: true,
			stepupUsed: false,
			approvalId: null,
			watermarkPdfExports: meta.resolved.policy.watermarkPdfExports,
			actorFullName: meta.actorFullName,
			timezone: meta.timezone,
		};
	}

	const isVerifiedInteractivePrincipal =
		principal.authMode === "staff_token" || principal.authMode === "demo_showcase";
	if (!isVerifiedInteractivePrincipal || principal.role !== "owner") {
		if (principal.userId) {
			await persistIncidentAndNotifyOwnerAsync({
				organizationId,
				actorUserId: principal.userId,
				triggerKind: "unauthorized_export_attempt",
				observedCount: 1,
				thresholdValue: 1,
				samplePatientIds: [],
				softBlockedUntil: null,
				ipAddress,
				userAgent,
				notifyOwnerTelegram: meta.resolved.policy.notifyOwnerTelegram,
			});
		}
		return {
			allowed: false,
			statusCode: 403,
			error: OwnerExportOnly,
			message:
				"Массовый экспорт базы пациентов и финансовых реестров разрешён только владельцу клиники.",
		};
	}

	const rawToken = Array.isArray(approvalHeaderValue)
		? approvalHeaderValue[0]?.trim()
		: approvalHeaderValue?.trim();

	if (!rawToken) {
		return {
			allowed: false,
			statusCode: 403,
			error: DlpExportApprovalRequired,
			message:
				"Для массовой выгрузки требуется одноразовое подтверждение владельца в заголовке X-Dlp-Export-Approval.",
		};
	}

	const ownerUserId = principal.userId;
	if (!ownerUserId) {
		return {
			allowed: false,
			statusCode: 403,
			error: OwnerExportOnly,
			message:
				"Для массовой выгрузки требуется персонифицированная учётная запись владельца клиники.",
		};
	}

	const tokenHash = sha256Hex(rawToken);
	const consumed = await runWriteTx(async (tx) => {
		const [row] = await tx
			.update(dlpExportApprovals)
			.set({ consumedAt: sql`NOW()` })
			.where(
				and(
					eq(dlpExportApprovals.organizationId, organizationId),
					eq(dlpExportApprovals.approvalTokenHash, tokenHash),
					eq(dlpExportApprovals.exportScope, exportScope),
					isNull(dlpExportApprovals.consumedAt),
					gt(dlpExportApprovals.expiresAt, sql`NOW()`),
					eq(dlpExportApprovals.ownerUserId, ownerUserId),
				),
			)
			.returning({ id: dlpExportApprovals.id, ownerUserId: dlpExportApprovals.ownerUserId });

		if (!row) return null;

		await recordAuditEventInDb(
			organizationId,
			{
				entityType: "bulk_export",
				entityId: row.id,
				action: "exported",
				reason: `scope=${exportScope}`,
				actorUserId: ownerUserId,
			},
			tx,
		);
		return row;
	});

	if (!consumed) {
		return {
			allowed: false,
			statusCode: 403,
			error: DlpExportApprovalInvalid,
			message:
				"Токен подтверждения массового экспорта недействителен, истёк, не соответствует типу выгрузки или уже использован.",
		};
	}

	return {
		allowed: true,
		stepupUsed: true,
		approvalId: consumed.id,
		watermarkPdfExports: meta.resolved.policy.watermarkPdfExports,
		actorFullName: meta.actorFullName,
		timezone: meta.timezone,
	};
}

export async function finalizeExportApprovalStats(params: {
	organizationId: string;
	approvalId: string;
	rowsExported: number | null;
	exportSha256: string;
	actorUserId: string | null;
	runWriteTx: <T>(fn: (tx: TenantDb) => Promise<T>) => Promise<T>;
}): Promise<void> {
	const { organizationId, approvalId, rowsExported, exportSha256, actorUserId, runWriteTx } =
		params;
	try {
		await runWriteTx(async (tx) => {
			await tx
				.update(dlpExportApprovals)
				.set({ rowsExported, exportSha256 })
				.where(
					and(
						eq(dlpExportApprovals.id, approvalId),
						eq(dlpExportApprovals.organizationId, organizationId),
					),
				);
			await recordAuditEventInDb(
				organizationId,
				{
					entityType: "bulk_export",
					entityId: approvalId,
					action: "verified_checksum",
					reason: `rows_exported=${rowsExported};sha256_file=${exportSha256}`,
					actorUserId: actorUserId ?? undefined,
				},
				tx,
			);
		});
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId, approvalId },
			"Не удалось дозаписать контрольную сумму экспорта",
		);
	}
}

export function buildExportPdfWatermarkText(params: {
	actorFullName: string;
	exportedAt?: Date | undefined;
	timezone: string;
	ipAddress: string | null;
}): string {
	const exportedAt = params.exportedAt ?? new Date();
	let formattedDate = exportedAt.toISOString().slice(0, 16).replace("T", " ");
	try {
		const parts = new Intl.DateTimeFormat("ru-RU", {
			timeZone: params.timezone,
			day: "2-digit",
			month: "2-digit",
			year: "numeric",
			hour: "2-digit",
			minute: "2-digit",
			hour12: false,
		}).formatToParts(exportedAt);
		const map = new Map<string, string>();
		for (const p of parts) {
			map.set(p.type, p.value);
		}
		const wallFallback = getClinicWallClockParts(
			exportedAt,
			resolveValidIanaTimeZone(params.timezone),
		);
		const dd = map.get("day") ?? String(wallFallback.day).padStart(2, "0");
		const mm = map.get("month") ?? String(wallFallback.month).padStart(2, "0");
		const yyyy = map.get("year") ?? String(wallFallback.year);
		const hh = map.get("hour") ?? "00";
		const min = map.get("minute") ?? "00";
		formattedDate = `${dd}.${mm}.${yyyy} ${hh}:${min}`;
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), timezone: params.timezone },
			"Неизвестный часовой пояс при форматировании водяного знака PDF",
		);
	}
	const ipPart = params.ipAddress?.trim() || "internal";
	const actorPart = params.actorFullName.trim();
	return actorPart
		? `Конфиденциально · Выгрузил: ${actorPart} · ${formattedDate} (${params.timezone}) · IP ${ipPart}`
		: `Конфиденциально · ${formattedDate} (${params.timezone}) · IP ${ipPart}`;
}

export function injectPdfExportWatermarkHtml(html: string, watermarkText: string): string {
	const safeWatermark = escapeHtml(watermarkText);
	const styleAndLayer = `<style>
.dente-dlp-watermark-overlay {
	position: fixed;
	inset: 0;
	pointer-events: none;
	z-index: 9999;
	display: flex;
	flex-wrap: wrap;
	align-content: space-around;
	justify-content: space-around;
	overflow: hidden;
	opacity: 0.14;
}
.dente-dlp-watermark-item {
	transform: rotate(-32deg);
	font-family: Arial, sans-serif;
	font-size: 13px;
	font-weight: 700;
	color: #0f172a;
	white-space: nowrap;
	padding: 36px 24px;
}
</style>
<div class="dente-dlp-watermark-overlay" aria-hidden="true">
	<div class="dente-dlp-watermark-item">${safeWatermark}</div>
	<div class="dente-dlp-watermark-item">${safeWatermark}</div>
	<div class="dente-dlp-watermark-item">${safeWatermark}</div>
	<div class="dente-dlp-watermark-item">${safeWatermark}</div>
</div>`;

	if (/<body[^>]*>/i.test(html)) {
		return html.replace(/<body([^>]*)>/i, `<body$1>${styleAndLayer}`);
	}
	return `${styleAndLayer}${html}`;
}

/**
 * Pure deterministic valid %PDF-1.4 registry PDF generator with embedded UTF-16BE watermark metadata
 * and diagonal stamped overlay stream. Used as fast fallback if Chromium/Edge binary is absent.
 */
export function buildDeterministicWatermarkedPdfBuffer(params: {
	title: string;
	watermarkText: string;
	headers: readonly string[];
	rows: ReadonlyArray<ReadonlyArray<string>>;
}): Buffer {
	const previewRows = params.rows.slice(0, 32);
	const textLines: string[] = [
		`DENTE REGISTRY EXPORT - ${params.title}`,
		`WATERMARK: ${params.watermarkText}`,
		params.headers.join(" | "),
		...previewRows.map((row) => row.join(" | ")),
	];

	const streamCommands: string[] = [
		"q",
		"0.85 0.88 0.90 rg",
		"BT /F1 12 Tf 0.848 0.530 -0.530 0.848 60 220 Tm",
		`(${escapePdfAscii(params.watermarkText)}) Tj ET`,
		"BT /F1 12 Tf 0.848 0.530 -0.530 0.848 60 520 Tm",
		`(${escapePdfAscii(params.watermarkText)}) Tj ET`,
		"Q",
		"0.08 0.12 0.18 rg",
		"BT /F1 10 Tf 40 790 Td 14 TL",
	];
	for (const line of textLines) {
		streamCommands.push(`(${escapePdfAscii(line).slice(0, 96)}) Tj T*`);
	}
	streamCommands.push("ET");
	const contentStream = streamCommands.join("\n");

	const objects: string[] = [
		"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
		"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
		"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
		"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
		`5 0 obj\n<< /Length ${Buffer.byteLength(contentStream, "utf8")} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
		`6 0 obj\n<< /Title ${toPdfHexUtf16Be(params.title)} /Subject ${toPdfHexUtf16Be(params.watermarkText)} /Keywords ${toPdfHexUtf16Be(params.watermarkText)} >>\nendobj\n`,
	];

	let pdf = `%PDF-1.4\n% ${params.watermarkText}\n`;
	const offsets: number[] = [0];
	for (const obj of objects) {
		offsets.push(Buffer.byteLength(pdf, "utf8"));
		pdf += obj;
	}
	const xrefStart = Buffer.byteLength(pdf, "utf8");
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (let i = 1; i <= objects.length; i += 1) {
		const off = offsets[i] ?? 0;
		pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
	}
	pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
	return Buffer.from(pdf, "utf8");
}

export async function renderWatermarkedPatientsPdfExport(params: {
	watermarkText: string;
	watermarkEnabled: boolean;
	rows: ReadonlyArray<{
		id: string;
		fullName: string;
		phone: string | null;
		birthDate: string | null;
		status: string;
		balanceRub: number;
	}>;
	skipHeadlessBrowser?: boolean | undefined;
}): Promise<{ pdf: Buffer; sha256: string }> {
	const tableRowsHtml = params.rows
		.map(
			(row) =>
				`<tr><td>${escapeHtml(row.fullName)}</td><td>${escapeHtml(row.phone ?? "—")}</td><td>${escapeHtml(row.birthDate ?? "—")}</td><td>${escapeHtml(row.status)}</td><td style="text-align:right">${row.balanceRub.toFixed(2)} ₽</td></tr>`,
		)
		.join("");

	const baseHtml = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<title>Реестр пациентов</title>
<style>
	body { font-family: Arial, sans-serif; font-size: 11px; color: #0f172a; margin: 24px; }
	h1 { font-size: 16px; margin-bottom: 12px; }
	table { width: 100%; border-collapse: collapse; }
	th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
	th { background: #f1f5f9; }
</style>
</head>
<body>
	<h1>Реестр пациентов (${params.rows.length})</h1>
	<table>
		<thead>
			<tr><th>ФИО</th><th>Телефон</th><th>Дата рождения</th><th>Статус</th><th>Баланс</th></tr>
		</thead>
		<tbody>${tableRowsHtml}</tbody>
	</table>
</body>
</html>`;

	const finalHtml = params.watermarkEnabled
		? injectPdfExportWatermarkHtml(baseHtml, params.watermarkText)
		: baseHtml;

	if (!params.skipHeadlessBrowser) {
		const rendered = await renderIssuedHtmlToPdf(finalHtml);
		if (rendered.ok) {
			return { pdf: rendered.pdf, sha256: sha256Hex(rendered.pdf) };
		}
	}

	const fallbackPdf = buildDeterministicWatermarkedPdfBuffer({
		title: "Реестр пациентов",
		watermarkText: params.watermarkEnabled ? params.watermarkText : "DENTE Export",
		headers: ["ID", "Full Name", "Phone", "Status", "Balance"],
		rows: params.rows.map((r) => [
			formatShortEntityCode(r.id, 8),
			r.fullName,
			r.phone ?? "-",
			r.status,
			String(r.balanceRub),
		]),
	});
	return { pdf: fallbackPdf, sha256: sha256Hex(fallbackPdf) };
}
