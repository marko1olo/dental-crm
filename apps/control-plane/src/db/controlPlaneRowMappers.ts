import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
	bigintToSafeKopecksNumber,
	ControlPlaneBillingError,
	type B2BPartnerRecord,
	type ControlPlaneTenantRecord,
	type DeploymentMode,
	type FleetNodeRecord,
	type LegalDpaAcceptanceRecord,
	type PartnerPayoutRecord,
	type RamTier,
	type SaasPaymentMethod,
	type SaasPlanCode,
	type TradeInCreditRecord,
	type WebsiteCheckoutOrderRecord,
} from "../types/controlPlaneTypes.js";
import type { ControlPlaneQueryResultRow } from "./controlPlanePool.js";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function hashAccessToken(rawToken: string): string {
	return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function verifyAccessTokenTimingSafe(
	rawToken: string | undefined,
	expectedHashHex: string | undefined | null,
): boolean {
	if (!rawToken || !expectedHashHex) return false;
	const candidateHex = hashAccessToken(rawToken);
	const left = Buffer.from(candidateHex, "utf8");
	const right = Buffer.from(expectedHashHex, "utf8");
	if (left.byteLength !== right.byteLength) return false;
	return timingSafeEqual(left, right);
}

/**
 * Canonical Russian DPA text (152fz-art6-2026.1) matching apps/website/src/data/legalDocuments.ts.
 */
const CANONICAL_DPA_TEXT_BY_VERSION: Readonly<Record<string, string>> = {
	"152fz-art6-2026.1": [
		"Поручение на обработку персональных данных",
		"152fz-art6-2026.1",
		"1. Роли сторон и предмет поручения",
		"Клиника (Оператор) поручает Лицензиару (Обработчику) обработку персональных данных пациентов и сотрудников исключительно для работы функционала DENTE CRM в облачном или гибридном режиме. Лицензиар не вправе использовать базу пациентов для собственных рассылок, перепродажи или обучения сторонних моделей.",
		"2. Конфиденциальность и меры защиты",
		"Обработчик обязан соблюдать конфиденциальность и требования ст. 18.1 и ст. 19 Федерального закона № 152-ФЗ:",
		"- размещение баз данных и резервных копий на серверах в Российской Федерации;",
		"- логическая изоляция данных каждой клиники на уровне СУБД;",
		"- шифрование сетевых соединений и резервных копий;",
		"- разграничение прав доступа сотрудников, маскировка номеров в списках и журнал обращений;",
		"- сообщение о выявленном инциденте безопасности без неоправданной задержки в сроки, предусмотренные законом (первичное уведомление — в течение 24 часов).",
		"3. Привлечение третьих лиц и прекращение обработки",
		"Обработчик вправе использовать сертифицированные российские дата-центры и каналы доставки сообщений на условиях аналогичной конфиденциальности. По окончании договора обработчик предоставляет клинике выгрузку данных и удаляет рабочие копии в согласованный срок, кроме сведений, обязательных к хранению по закону.",
	].join("\n"),
};

export function computeDefaultDpaTextSha256(
	dpaVersion: string,
	legalBasis = "contract_dpa",
): string {
	const canonicalText = Object.prototype.hasOwnProperty.call(
		CANONICAL_DPA_TEXT_BY_VERSION,
		dpaVersion,
	)
		? CANONICAL_DPA_TEXT_BY_VERSION[dpaVersion]
		: undefined;
	if (canonicalText) {
		return createHash("sha256").update(canonicalText, "utf8").digest("hex");
	}
	return createHash("sha256")
		.update(`dente-dpa:${dpaVersion}:${legalBasis}`, "utf8")
		.digest("hex");
}

export function resolveAndVerifyDpaTextSha256(
	dpaVersion: string,
	suppliedSha256: string | undefined,
	legalBasis = "contract_dpa",
): string {
	const serverSha256 = computeDefaultDpaTextSha256(dpaVersion, legalBasis);
	if (suppliedSha256 === undefined || suppliedSha256.trim().length === 0) {
		return serverSha256;
	}
	const normalized = suppliedSha256.trim().toLowerCase();
	if (normalized !== serverSha256) {
		throw new ControlPlaneBillingError(
			400,
			"DPA_TEXT_SHA256_MISMATCH",
			"Контрольная сумма текста поручения на обработку данных не совпадает с серверной редакцией.",
		);
	}
	return serverSha256;
}

export function deriveIdempotentOrderAccessToken(
	secret: string | undefined,
	idempotencyKey: string | null,
): string | null {
	if (!secret || secret.length < 16 || !idempotencyKey) {
		return null;
	}
	const mac = createHmac("sha256", secret)
		.update(`dente-cp-order-token-v1:${idempotencyKey}`, "utf8")
		.digest("base64url");
	return `dcp_ord_${mac}`;
}

export function validateOptionalUuid(
	value: string | undefined,
	fieldName: string,
): string | null {
	if (value === undefined || value.trim().length === 0) {
		return null;
	}
	const trimmed = value.trim();
	if (!UUID_RE.test(trimmed)) {
		throw new ControlPlaneBillingError(
			400,
			"INVALID_UUID",
			`Поле ${fieldName} должно быть валидным UUID.`,
		);
	}
	return trimmed;
}

export function addUtcMonthsClamped(base: Date, months: number): Date {
	const totalMonths = base.getUTCFullYear() * 12 + base.getUTCMonth() + Math.trunc(months);
	const targetYear = Math.floor(totalMonths / 12);
	const targetMonth = ((totalMonths % 12) + 12) % 12;
	const maxDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
	const clampedDay = Math.min(base.getUTCDate(), maxDay);
	return new Date(
		Date.UTC(
			targetYear,
			targetMonth,
			clampedDay,
			base.getUTCHours(),
			base.getUTCMinutes(),
			base.getUTCSeconds(),
			base.getUTCMilliseconds(),
		),
	);
}

export function isCheckoutOrderPayloadMatch(params: {
	readonly existingOrder: WebsiteCheckoutOrderRecord;
	readonly existingDpa: LegalDpaAcceptanceRecord;
	readonly existingTradeIn: TradeInCreditRecord | null;
	readonly existingDeploymentMode: DeploymentMode;
	readonly input: {
		readonly clinicName: string;
		readonly inn: string;
		readonly contactEmail: string;
		readonly contactPhone: string;
		readonly planCode: SaasPlanCode;
		readonly chairsCount: number;
		readonly months: number;
		readonly paymentMethod: SaasPaymentMethod;
		readonly deploymentMode?: DeploymentMode | undefined;
		readonly referralCode?: string | undefined;
		readonly tradeInSourceCrm?: string | undefined;
		readonly tradeInProofRef?: string | undefined;
		readonly dpaVersion: string;
		readonly dpaTextSha256?: string | undefined;
		readonly countryCode?: string | undefined;
	};
	readonly expectedLegalBasis?: string | undefined;
}): boolean {
	const { existingOrder, existingDpa, existingTradeIn, existingDeploymentMode, input, expectedLegalBasis } = params;
	const requestedRef = input.referralCode?.toUpperCase() ?? null;
	const requestedMode: DeploymentMode = input.deploymentMode ?? "cloud_saas";
	const hasValidTradeIn = Boolean(
		(input.paymentMethod === "trade_in" || input.tradeInSourceCrm) &&
			input.tradeInSourceCrm &&
			input.tradeInProofRef,
	);
	const reqTradeInCrm = hasValidTradeIn ? (input.tradeInSourceCrm ?? null) : null;
	const reqTradeInRef = hasValidTradeIn ? (input.tradeInProofRef ?? null) : null;
	const expectedDpaSha = input.dpaTextSha256?.trim().toLowerCase();
	return (
		existingOrder.clinicName === input.clinicName &&
		existingOrder.inn === input.inn &&
		existingOrder.contactEmail === input.contactEmail &&
		existingOrder.contactPhone === input.contactPhone &&
		existingOrder.planCode === input.planCode &&
		existingOrder.chairsCount === input.chairsCount &&
		existingOrder.months === input.months &&
		existingOrder.paymentMethod === input.paymentMethod &&
		existingDeploymentMode === requestedMode &&
		existingOrder.referralCode === requestedRef &&
		(existingTradeIn?.sourceCrm ?? null) === reqTradeInCrm &&
		(existingTradeIn?.proofRef ?? null) === reqTradeInRef &&
		existingDpa.dpaVersion === input.dpaVersion &&
		(expectedLegalBasis === undefined || existingDpa.legalBasis === expectedLegalBasis) &&
		(expectedDpaSha === undefined || existingDpa.dpaTextSha256.toLowerCase() === expectedDpaSha)
	);
}

export function isPayoutPayloadMatch(params: {
	readonly existing: PartnerPayoutRecord;
	readonly normalizedPartnerCode: string;
	readonly amountKopecks: number;
	readonly bankBik: string;
	readonly accountLast4: string;
}): boolean {
	const { existing, normalizedPartnerCode, amountKopecks, bankBik, accountLast4 } = params;
	return (
		existing.partnerCode === normalizedPartnerCode &&
		existing.amountKopecks === amountKopecks &&
		existing.bankBik === bankBik &&
		existing.accountMasked === `****${accountLast4}`
	);
}

export function buildSlugSuggestions(baseSlug: string): readonly string[] {
	const trimmed = baseSlug.slice(0, 50);
	return [
		`${trimmed}-2`,
		`${trimmed}-clinic`,
		`${trimmed}-dent`,
		`${trimmed}-med`,
		`${trimmed}-pro`,
	];
}

export function readPgErrorCode(err: unknown): string | null {
	if (typeof err !== "object" || err === null) return null;
	const code = Reflect.get(err, "code");
	return typeof code === "string" ? code : null;
}

export function readPgErrorConstraint(err: unknown): string | null {
	if (typeof err !== "object" || err === null) return null;
	const constraint = Reflect.get(err, "constraint");
	return typeof constraint === "string" ? constraint : null;
}

export function readRowString(row: ControlPlaneQueryResultRow, col: string): string {
	const val = Reflect.get(row, col);
	if (typeof val === "string") return val;
	if (val instanceof Date) return val.toISOString();
	throw new Error(`Expected string column "${col}" in control-plane row`);
}

export function readRowNullableString(row: ControlPlaneQueryResultRow, col: string): string | null {
	const val = Reflect.get(row, col);
	if (val === null || val === undefined) return null;
	if (typeof val === "string") return val;
	if (val instanceof Date) return val.toISOString();
	throw new Error(`Expected nullable string column "${col}" in control-plane row`);
}

export function readRowInt(row: ControlPlaneQueryResultRow, col: string): number {
	const val = Reflect.get(row, col);
	if (typeof val === "number" && Number.isInteger(val)) return val;
	if (typeof val === "string" && /^-?\d+$/.test(val)) return Number.parseInt(val, 10);
	throw new Error(`Expected integer column "${col}" in control-plane row`);
}

export function readRowBigInt(row: ControlPlaneQueryResultRow, col: string): bigint {
	const val = Reflect.get(row, col);
	if (typeof val === "bigint") return val;
	if (typeof val === "number" && Number.isSafeInteger(val)) return BigInt(val);
	if (typeof val === "string" && /^-?\d+$/.test(val)) return BigInt(val);
	throw new Error(`Expected bigint column "${col}" in control-plane row`);
}

function parsePlanCode(raw: string): SaasPlanCode {
	if (raw === "solo" || raw === "clinic" || raw === "network") return raw;
	throw new Error(`Unknown plan_code in DB: ${raw}`);
}

function parsePaymentMethod(raw: string): SaasPaymentMethod {
	if (raw === "sbp" || raw === "yookassa" || raw === "invoice_inn" || raw === "trade_in") {
		return raw;
	}
	throw new Error(`Unknown payment_method in DB: ${raw}`);
}

function parseOrderStatus(raw: string): WebsiteCheckoutOrderRecord["status"] {
	if (raw === "pending_payment" || raw === "paid" || raw === "failed" || raw === "refunded") {
		return raw;
	}
	throw new Error(`Unknown order status in DB: ${raw}`);
}

function parseTradeInStatus(raw: string): TradeInCreditRecord["status"] {
	if (raw === "applied" || raw === "verified" || raw === "rejected") return raw;
	throw new Error(`Unknown trade-in status in DB: ${raw}`);
}

function parsePayoutStatus(raw: string): PartnerPayoutRecord["status"] {
	if (raw === "requested" || raw === "paid" || raw === "rejected") return raw;
	throw new Error(`Unknown payout status in DB: ${raw}`);
}

function parseDeploymentMode(raw: string): DeploymentMode {
	if (raw === "cloud_saas" || raw === "desktop_relay" || raw === "air_gapped") return raw;
	throw new Error(`Unknown deployment_mode in DB: ${raw}`);
}

function parseRamTier(raw: string | null): RamTier | null {
	if (raw === null) return null;
	if (raw === "potato" || raw === "standard" || raw === "pro") return raw;
	throw new Error(`Unknown ram_tier in DB: ${raw}`);
}

export function mapOrderRow(row: ControlPlaneQueryResultRow): WebsiteCheckoutOrderRecord {
	return {
		id: readRowString(row, "id"),
		tenantId: readRowString(row, "tenant_id"),
		clinicName: readRowString(row, "clinic_name"),
		inn: readRowString(row, "inn"),
		contactEmail: readRowString(row, "contact_email"),
		contactPhone: readRowString(row, "contact_phone"),
		planCode: parsePlanCode(readRowString(row, "plan_code")),
		chairsCount: readRowInt(row, "chairs_count"),
		months: readRowInt(row, "months"),
		paymentMethod: parsePaymentMethod(readRowString(row, "payment_method")),
		grossAmountKopecks: bigintToSafeKopecksNumber(
			readRowBigInt(row, "gross_amount_kopecks"),
			"gross_amount_kopecks",
		),
		tradeInDiscountKopecks: bigintToSafeKopecksNumber(
			readRowBigInt(row, "trade_in_discount_kopecks"),
			"trade_in_discount_kopecks",
		),
		netAmountKopecks: bigintToSafeKopecksNumber(
			readRowBigInt(row, "net_amount_kopecks"),
			"net_amount_kopecks",
		),
		partnerRewardKopecks: bigintToSafeKopecksNumber(
			readRowBigInt(row, "partner_reward_kopecks"),
			"partner_reward_kopecks",
		),
		referralCode: readRowNullableString(row, "referral_code"),
		status: parseOrderStatus(readRowString(row, "status")),
		paymentUrl: readRowNullableString(row, "payment_url"),
		invoiceNumber: readRowNullableString(row, "invoice_number"),
		licenseToken: readRowNullableString(row, "license_token"),
		createdAt: readRowString(row, "created_at"),
		paidAt: readRowNullableString(row, "paid_at"),
	};
}

export function mapPartnerRow(row: ControlPlaneQueryResultRow): B2BPartnerRecord {
	return {
		id: readRowString(row, "id"),
		partnerCode: readRowString(row, "partner_code"),
		partnerName: readRowString(row, "partner_name"),
		partnerInn: readRowString(row, "partner_inn"),
		commissionBps: readRowInt(row, "commission_bps"),
		totalAccruedKopecks: bigintToSafeKopecksNumber(
			readRowBigInt(row, "total_accrued_kopecks"),
			"total_accrued_kopecks",
		),
		totalPaidKopecks: bigintToSafeKopecksNumber(
			readRowBigInt(row, "total_paid_kopecks"),
			"total_paid_kopecks",
		),
		referredTenantsCount: readRowInt(row, "referred_tenants_count"),
		createdAt: readRowString(row, "created_at"),
	};
}

export function mapDpaRow(row: ControlPlaneQueryResultRow): LegalDpaAcceptanceRecord {
	return {
		id: readRowString(row, "id"),
		tenantId: readRowString(row, "tenant_id"),
		orderId: readRowString(row, "order_id"),
		inn: readRowString(row, "inn"),
		dpaVersion: readRowString(row, "dpa_version"),
		dpaTextSha256: readRowString(row, "dpa_text_sha256"),
		legalBasis: readRowString(row, "legal_basis"),
		acceptedByEmail: readRowString(row, "accepted_by_email"),
		ipHash: readRowString(row, "ip_hash"),
		acceptedAt: readRowString(row, "accepted_at"),
	};
}

export function mapTradeInRow(row: ControlPlaneQueryResultRow): TradeInCreditRecord {
	return {
		id: readRowString(row, "id"),
		orderId: readRowString(row, "order_id"),
		tenantId: readRowString(row, "tenant_id"),
		sourceCrm: readRowString(row, "source_crm"),
		proofRef: readRowString(row, "proof_ref"),
		discountKopecks: bigintToSafeKopecksNumber(
			readRowBigInt(row, "discount_kopecks"),
			"discount_kopecks",
		),
		status: parseTradeInStatus(readRowString(row, "status")),
		createdAt: readRowString(row, "created_at"),
	};
}

export function mapPayoutRow(row: ControlPlaneQueryResultRow): PartnerPayoutRecord {
	return {
		id: readRowString(row, "id"),
		partnerCode: readRowString(row, "partner_code"),
		amountKopecks: bigintToSafeKopecksNumber(
			readRowBigInt(row, "amount_kopecks"),
			"amount_kopecks",
		),
		bankBik: readRowString(row, "bank_bik"),
		accountMasked: readRowString(row, "account_masked"),
		status: parsePayoutStatus(readRowString(row, "status")),
		createdAt: readRowString(row, "created_at"),
		paidAt: readRowNullableString(row, "paid_at"),
	};
}

export function mapTenantRow(row: ControlPlaneQueryResultRow): ControlPlaneTenantRecord {
	return {
		tenantId: readRowString(row, "tenant_id"),
		clinicSlug: readRowNullableString(row, "clinic_slug"),
		androidPackageId: readRowNullableString(row, "android_package_id"),
		deploymentMode: parseDeploymentMode(readRowString(row, "deployment_mode")),
		relayCellId: readRowString(row, "relay_cell_id"),
		createdAt: readRowString(row, "created_at"),
		updatedAt: readRowString(row, "updated_at"),
	};
}

export function mapFleetNodeRow(row: ControlPlaneQueryResultRow): FleetNodeRecord {
	return {
		id: readRowString(row, "id"),
		tenantId: readRowString(row, "tenant_id"),
		nodeFingerprint: readRowString(row, "node_fingerprint"),
		appVersion: readRowString(row, "app_version"),
		pgVersion: readRowNullableString(row, "pg_version"),
		ramTier: parseRamTier(readRowNullableString(row, "ram_tier")),
		lastDrDrillStatus: readRowNullableString(row, "last_dr_drill_status"),
		lastHeartbeatAt: readRowString(row, "last_heartbeat_at"),
	};
}
