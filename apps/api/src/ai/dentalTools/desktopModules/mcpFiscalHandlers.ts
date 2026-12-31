/**
 * @file mcpFiscalHandlers.ts
 * @description Обработчики вызовов фискальных регистраторов Атол и Штрих-М 54-ФЗ.
 */

import {
	canonicalTenderTypeSchema,
	multiplyKopecks,
	rublesToKopecks,
	type CanonicalTenderType,
	type Ffd12TaxationSystem,
	type Ffd12VatRate,
} from "@dental/shared";
import { and, desc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import type { TenantDb } from "../../../db/client.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { clinics, organizations } from "../../../db/schema.js";
import { clinicTaxProfiles } from "../../../db/schema/v3F1F2FiscalAndFleet.js";
import { isPlainRecord, toPlainRecord } from "../../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { resolveAcquiringFiscalTaxationInTx } from "../../../routes/sberbankRoutes/fiscalTaxation.js";
import { LanKktDriverService } from "../../../services/hardware/lanKktDriverService.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import type { DentalToolContext } from "../types.js";

const logger = createApiLogger("mcpFiscalHandlers");

const VALID_EXPLICIT_TAX_SYSTEMS = new Set<string>([
	"osn",
	"osno",
	"usn_income",
	"usn6",
	"usn_income_expense",
	"usn15",
	"esxn",
	"eshn",
	"psn",
	"patent",
]);

function normalizeExplicitTaxationSystem(raw: unknown): Ffd12TaxationSystem | null {
	if (typeof raw !== "string") return null;
	const normalized = raw.trim().toLowerCase();
	if (!VALID_EXPLICIT_TAX_SYSTEMS.has(normalized)) return null;
	if (normalized === "osn" || normalized === "osno") return "osn";
	if (normalized === "usn_income_expense" || normalized === "usn15") return "usn_income_expense";
	if (normalized === "esxn" || normalized === "eshn") return "esxn";
	if (normalized === "psn" || normalized === "patent") return "psn";
	return "usn_income";
}

function isUuidLike(value: string | undefined): value is string {
	return Boolean(
		value &&
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.trim()),
	);
}

type TenantFiscalTaxationResolution =
	| {
			readonly ok: true;
			readonly taxationSystem: Ffd12TaxationSystem;
			readonly vatRate: Ffd12VatRate;
			readonly timeZone?: string | null | undefined;
	  }
	| {
			readonly ok: false;
			readonly status: "TAXATION_SYSTEM_NOT_CONFIGURED" | "VAT_RATE_NOT_CONFIGURED";
			readonly error: string;
	  };

async function resolveClinicTimeZoneForMcpInTx(
	tx: TenantDb,
	orgId: string,
	clinicId: string | null,
): Promise<string | null> {
	if (clinicId) {
		const [branch] = await tx
			.select({ timezone: clinics.timezone })
			.from(clinics)
			.where(and(eq(clinics.organizationId, orgId), eq(clinics.id, clinicId)))
			.limit(1);
		if (branch?.timezone) return branch.timezone;
	}
	return await clinicTimeZone(orgId, tx);
}

async function resolveMcpClinicTimeZone(
	context?: DentalToolContext,
): Promise<string | undefined> {
	const orgId = context?.organizationId?.trim();
	if (!isUuidLike(orgId)) return undefined;
	const clinicId = isUuidLike(context?.branchId) ? context.branchId.trim() : null;
	try {
		const tz = await withTenantReadCtx(orgId, (tx) =>
			resolveClinicTimeZoneForMcpInTx(tx, orgId, clinicId),
		);
		return tz ?? undefined;
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId: orgId, clinicId },
			"[mcpFiscalHandlers] Не удалось определить часовой пояс клиники для ККТ",
		);
		return undefined;
	}
}

async function findActiveClinicTaxProfileIdInTx(
	tx: TenantDb,
	orgId: string,
	clinicId: string | null,
): Promise<string | null> {
	const profileScope = clinicId
		? or(eq(clinicTaxProfiles.clinicId, clinicId), isNull(clinicTaxProfiles.clinicId))
		: isNull(clinicTaxProfiles.clinicId);
	const [profileRow] = await tx
		.select({ id: clinicTaxProfiles.id })
		.from(clinicTaxProfiles)
		.where(
			and(
				eq(clinicTaxProfiles.organizationId, orgId),
				profileScope,
				lte(clinicTaxProfiles.effectiveFrom, sql`CURRENT_DATE`),
				or(isNull(clinicTaxProfiles.effectiveTo), gte(clinicTaxProfiles.effectiveTo, sql`CURRENT_DATE`)),
			),
		)
		.orderBy(
			sql`(${clinicTaxProfiles.clinicId} IS NOT NULL) DESC`,
			desc(clinicTaxProfiles.effectiveFrom),
			desc(clinicTaxProfiles.createdAt),
		)
		.limit(1);
	return profileRow?.id ?? null;
}

const VALID_EXPLICIT_VAT_RATES = new Set<Ffd12VatRate>([
	"vat_none",
	"vat_0",
	"vat_5",
	"vat_7",
	"vat_10",
	"vat_20",
	"vat_22",
	"vat_5_105",
	"vat_7_107",
	"vat_10_110",
	"vat_20_120",
	"vat_22_122",
]);

function normalizeExplicitVatRate(raw: unknown): Ffd12VatRate | null {
	if (typeof raw !== "string") return null;
	const normalized = raw.trim().toLowerCase();
	for (const rate of VALID_EXPLICIT_VAT_RATES) {
		if (rate === normalized) return rate;
	}
	return null;
}

async function resolveTenantFiscalTaxationForMcp(
	args: Record<string, unknown>,
	context?: DentalToolContext,
): Promise<TenantFiscalTaxationResolution> {
	const explicitFromArgs = normalizeExplicitTaxationSystem(args.taxationSystem);
	if (explicitFromArgs) {
		const explicitVat = normalizeExplicitVatRate(args.vatRate);
		if (explicitVat) {
			return {
				ok: true,
				taxationSystem: explicitFromArgs,
				vatRate: explicitVat,
			};
		}
		// Never silently default to vat_none (including USN under 2025/2026 VAT rules and OSN).
		// Require either explicit args.vatRate or an active tenant clinic_tax_profiles row.
		const orgIdForVat = context?.organizationId?.trim();
		if (!isUuidLike(orgIdForVat)) {
			return {
				ok: false,
				status: "VAT_RATE_NOT_CONFIGURED",
				error:
					"VAT_RATE_NOT_CONFIGURED: ставка НДС (тег 1199) не указана и профиль налогообложения клиники не подключён. Передайте vatRate явно или настройте налоги клиники.",
			};
		}
		const clinicIdForVat = isUuidLike(context?.branchId) ? context.branchId.trim() : null;
		try {
			return await withTenantReadCtx(orgIdForVat, async (tx) => {
				const profileId = await findActiveClinicTaxProfileIdInTx(tx, orgIdForVat, clinicIdForVat);
				if (!profileId) {
					return {
						ok: false as const,
						status: "VAT_RATE_NOT_CONFIGURED" as const,
						error:
							"VAT_RATE_NOT_CONFIGURED: не найден активный профиль НДС клиники (тег 1199). Передайте vatRate явно или настройте профиль налогообложения.",
					};
				}
				const resolved = await resolveAcquiringFiscalTaxationInTx(tx, orgIdForVat, clinicIdForVat);
				const timeZone = await resolveClinicTimeZoneForMcpInTx(tx, orgIdForVat, clinicIdForVat);
				return {
					ok: true as const,
					taxationSystem: explicitFromArgs,
					vatRate: resolved.vatRate,
					timeZone,
				};
			});
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : String(err);
			return {
				ok: false,
				status: "VAT_RATE_NOT_CONFIGURED",
				error: `VAT_RATE_NOT_CONFIGURED: не удалось определить ставку НДС клиники (${message}).`,
			};
		}
	}

	const orgId = context?.organizationId?.trim();
	if (!isUuidLike(orgId)) {
		return {
			ok: false,
			status: "TAXATION_SYSTEM_NOT_CONFIGURED",
			error:
				"TAXATION_SYSTEM_NOT_CONFIGURED: система налогообложения клиники не задана (укажите СНО в настройках клиники или передайте taxationSystem явно).",
		};
	}

	const clinicId = isUuidLike(context?.branchId) ? context.branchId.trim() : null;

	try {
		return await withTenantReadCtx(orgId, async (tx) => {
			// Ensure taxation is ACTUALLY configured in clinic_tax_profiles OR organizations.workspaceFeatureFlags
			// before delegating to resolveAcquiringFiscalTaxationInTx (which otherwise silently defaults to usn_income).
			const profileId = await findActiveClinicTaxProfileIdInTx(tx, orgId, clinicId);

			const [orgRow] = await tx
				.select({ workspaceFeatureFlags: organizations.workspaceFeatureFlags })
				.from(organizations)
				.where(eq(organizations.id, orgId))
				.limit(1);
			const flags = toPlainRecord(orgRow?.workspaceFeatureFlags);
			const hasConfiguredFlag = normalizeExplicitTaxationSystem(flags.taxationSystem) !== null;

			if (!profileId && !hasConfiguredFlag) {
				return {
					ok: false as const,
					status: "TAXATION_SYSTEM_NOT_CONFIGURED" as const,
					error:
						"TAXATION_SYSTEM_NOT_CONFIGURED: в настройках клиники не задана система налогообложения (тег 1055). Настройте СНО перед пробитием чека.",
				};
			}

			const resolved = await resolveAcquiringFiscalTaxationInTx(tx, orgId, clinicId);
			const timeZone = await resolveClinicTimeZoneForMcpInTx(tx, orgId, clinicId);
			return {
				ok: true as const,
				taxationSystem: resolved.taxationSystem,
				vatRate: resolved.vatRate,
				timeZone,
			};
		});
	} catch (err: unknown) {
		const message = err instanceof Error ? err.message : String(err);
		return {
			ok: false,
			status: "TAXATION_SYSTEM_NOT_CONFIGURED",
			error: `TAXATION_SYSTEM_NOT_CONFIGURED: не удалось прочитать систему налогообложения клиники (${message}).`,
		};
	}
}

function mapTenderToReceiptPayments(
	paymentType: CanonicalTenderType,
	totalKopecks: number,
):
	| {
			readonly ok: true;
			readonly cashKopecks: number;
			readonly electronicCardKopecks: number;
			readonly sbpKopecks: number;
			readonly prepaidKopecks: number;
			readonly creditKopecks: number;
	  }
	| { readonly ok: false; readonly error: string } {
	switch (paymentType) {
		case "cash":
			return { ok: true, cashKopecks: totalKopecks, electronicCardKopecks: 0, sbpKopecks: 0, prepaidKopecks: 0, creditKopecks: 0 };
		case "card":
		case "bank_transfer":
		case "other":
			return { ok: true, cashKopecks: 0, electronicCardKopecks: totalKopecks, sbpKopecks: 0, prepaidKopecks: 0, creditKopecks: 0 };
		case "sbp":
			return { ok: true, cashKopecks: 0, electronicCardKopecks: 0, sbpKopecks: totalKopecks, prepaidKopecks: 0, creditKopecks: 0 };
		case "deposit":
		case "family_wallet":
			return { ok: true, cashKopecks: 0, electronicCardKopecks: 0, sbpKopecks: 0, prepaidKopecks: totalKopecks, creditKopecks: 0 };
		case "credit":
			return { ok: true, cashKopecks: 0, electronicCardKopecks: 0, sbpKopecks: 0, prepaidKopecks: 0, creditKopecks: totalKopecks };
		case "insurance":
		case "certificate":
		case "loyalty_points":
			return {
				ok: false,
				error: `Способ оплаты '${paymentType}' требует встречного предоставления (тег 1217) — проведите оплату через экран кассы клиники.`,
			};
	}
}

function optionalString(value: unknown): string | undefined {
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function toFiscalNumberOrString(value: unknown): number | string | null | undefined {
	return typeof value === "number" || typeof value === "string" ? value : null;
}

const STRICT_INTEGER_RE = /^-?\d+$/;

function parseStrictFiscalKopecksArg(
	raw: unknown,
	field: string,
	allowNullishZero: boolean,
): number {
	if (raw === null || raw === undefined) {
		if (allowNullishZero) return 0;
		throw new RangeError(`${field} не указан`);
	}
	if (typeof raw === "number" || typeof raw === "bigint") {
		return requireSafeKopecksNumber(raw, field);
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (STRICT_INTEGER_RE.test(trimmed)) {
			return requireSafeKopecksNumber(BigInt(trimmed), field);
		}
	}
	throw new RangeError(`${field} должен быть целым числом копеек: ${String(raw)}`);
}

function parseFiscalNumberArg(raw: unknown, field: string): number {
	if (typeof raw === "number") {
		if (!Number.isFinite(raw)) {
			throw new RangeError(`${field} должен быть конечным числом: ${String(raw)}`);
		}
		return raw;
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (trimmed.length > 0) {
			const parsed = Number(trimmed);
			if (Number.isFinite(parsed)) return parsed;
		}
	}
	throw new RangeError(`${field} должен быть конечным числом: ${String(raw)}`);
}

function parseFiscalRawItems(value: unknown): FiscalReceiptRawItem[] {
	if (!Array.isArray(value)) return [];
	const items: FiscalReceiptRawItem[] = [];
	for (const entry of value) {
		if (!isPlainRecord(entry)) continue;
		items.push({
			name: typeof entry.name === "string" ? entry.name : null,
			priceKopecks:
				typeof entry.priceKopecks === "number" || typeof entry.priceKopecks === "bigint"
					? entry.priceKopecks
					: null,
			priceRub: toFiscalNumberOrString(entry.priceRub),
			quantity: toFiscalNumberOrString(entry.quantity),
			amountKopecks:
				typeof entry.amountKopecks === "number" || typeof entry.amountKopecks === "bigint"
					? entry.amountKopecks
					: null,
			amountRub: toFiscalNumberOrString(entry.amountRub),
		});
	}
	return items;
}

export interface FiscalReceiptRawItem {
	name?: string | null | undefined;
	priceKopecks?: number | bigint | null | undefined;
	priceRub?: number | string | null | undefined;
	quantity?: number | string | null | undefined;
	amountKopecks?: number | bigint | null | undefined;
	amountRub?: number | string | null | undefined;
}

export interface FiscalMcpHandlerDeps {
	readonly printFiscalReceiptFn?: typeof LanKktDriverService.printFiscalReceipt | undefined;
	readonly resolveCashierFullNameFn?:
		| ((orgId: string, explicitFullName?: string) => Promise<string>)
		| undefined;
}

type CashierResolution =
	| { readonly ok: true; readonly cashierFullName: string }
	| { readonly ok: false; readonly status: "CASHIER_RESOLUTION_FAILED"; readonly error: string };

async function resolveMcpCashierFullName(
	args: Record<string, unknown>,
	context?: DentalToolContext,
	deps?: FiscalMcpHandlerDeps,
): Promise<CashierResolution> {
	const explicit = optionalString(args.cashierName)?.trim();
	if (explicit) {
		return { ok: true, cashierFullName: explicit };
	}
	const orgId = context?.organizationId?.trim();
	if (!isUuidLike(orgId)) {
		return { ok: true, cashierFullName: "" };
	}
	try {
		const resolved = deps?.resolveCashierFullNameFn
			? await deps.resolveCashierFullNameFn(orgId, undefined)
			: await withTenantReadCtx(orgId, (tx) =>
					resolveEffectiveCashierFullName(tx, orgId, undefined),
				);
		return { ok: true, cashierFullName: resolved.trim() };
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId: orgId },
			"[mcpFiscalHandlers] Failed to resolve cashier full name from PG18",
		);
		return {
			ok: false,
			status: "CASHIER_RESOLUTION_FAILED",
			error:
				"Не удалось определить кассира из списка сотрудников. Укажите ФИО кассира вручную или повторите попытку.",
		};
	}
}

export async function handleAtolCall(
	toolName: string,
	args: Record<string, unknown>,
	context?: DentalToolContext,
	deps?: FiscalMcpHandlerDeps,
): Promise<{ success: boolean; data?: unknown; error?: string; status?: string } | null> {
	if (toolName === "get_kkt_status") {
		const status = await LanKktDriverService.checkDeviceStatus();
		if (!status.online) {
			return {
				success: false,
				status: "DEVICE_NOT_CONNECTED",
				error: status.error || "Фискальный регистратор АТОЛ недоступен в локальной сети (DEVICE_NOT_CONNECTED).",
			};
		}
		const shiftOpen =
			typeof status.shiftOpenedAt === "string" && status.shiftOpenedAt.length > 0
				? !status.shiftExceeded24h
				: status.shiftOpenedAt === null
					? false
					: null;
		return {
			success: true,
			data: {
				model: status.modelName,
				online: status.online,
				shiftOpen,
				shiftOpenedAt: status.shiftOpenedAt ?? null,
				shiftExceeded24h: status.shiftExceeded24h ?? null,
				paperPresent: status.paperOk,
				coverClosed: status.coverClosed,
				fnFiscalized: status.fnFiscalized,
				fnSerial: status.fnSerial,
				kktSerialNumber: status.kktSerialNumber,
				latencyMs: status.latencyMs,
				deviceDateTime: new Date().toISOString(),
			},
		};
	}

	if (toolName === "open_shift") {
		const cashier = await resolveMcpCashierFullName(args, context, deps);
		if (!cashier.ok) {
			return { success: false, status: cashier.status, error: cashier.error };
		}
		const cashierName = cashier.cashierFullName;
		const cashierInn = optionalString(args.cashierInn);
		const timeZone = await resolveMcpClinicTimeZone(context);
		const shiftResult = await LanKktDriverService.openShift(
			{
				cashierName,
				cashierInn,
			},
			timeZone ? { timeZone } : undefined,
		);
		if (!shiftResult.success) {
			return {
				success: false,
				status: "DEVICE_NOT_CONNECTED",
				error: shiftResult.errorMessage || "Сбой открытия смены на ККТ (DEVICE_NOT_CONNECTED).",
			};
		}
		return {
			success: true,
			data: {
				shiftNumber: shiftResult.shiftNumber,
				openedAt: shiftResult.issuedAt,
				cashier: cashierName,
				fiscalDocumentNumber: shiftResult.fiscalDocumentNumber,
				fiscalSign: shiftResult.fiscalSign,
				fnSerial: shiftResult.fnSerial,
				message: `Смена №${shiftResult.shiftNumber} открыта на фискальном регистраторе Атол.`,
			},
		};
	}

	if (toolName === "print_receipt") {
		let totalKopecks: number;
		try {
			totalKopecks = parseStrictFiscalKopecksArg(args.totalKopecks, "totalKopecks", true);
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err), organizationId: context?.organizationId, toolName },
				"[mcpFiscalHandlers] Некорректная сумма totalKopecks для чека",
			);
			return {
				success: false,
				error: `Ошибка валидации чека: ${err instanceof Error ? err.message : "totalKopecks должен быть целым неотрицательным числом копеек."}`,
			};
		}
		if (totalKopecks < 0) {
			return {
				success: false,
				error: "Ошибка валидации чека: totalKopecks должен быть целым неотрицательным числом копеек.",
			};
		}
		const paymentTypeRaw = String(args.paymentType || "cash");
		const tenderValidation = canonicalTenderTypeSchema.safeParse(paymentTypeRaw);
		if (!tenderValidation.success) {
			return {
				success: false,
				error: `Ошибка валидации оплаты: недопустимый способ расчета '${paymentTypeRaw}'. Разрешены: ${canonicalTenderTypeSchema.options.join(", ")}.`,
			};
		}
		const paymentType = tenderValidation.data;
		const mappedPayments = mapTenderToReceiptPayments(paymentType, totalKopecks);
		if (!mappedPayments.ok) {
			return {
				success: false,
				error: mappedPayments.error,
			};
		}

		const rawItems: FiscalReceiptRawItem[] = parseFiscalRawItems(args.items);
		const resolvedPatientId =
			typeof args.patientId === "string" && args.patientId.trim()
				? args.patientId.trim()
				: context?.patientId && context.patientId.trim()
					? context.patientId.trim()
					: undefined;
		if (!resolvedPatientId) {
			return {
				success: false,
				error: "Пациент не выбран",
			};
		}
		const customerContact =
			typeof args.customerContact === "string" && args.customerContact.trim()
				? args.customerContact.trim()
				: undefined;
		const taxation = await resolveTenantFiscalTaxationForMcp(args, context);
		if (!taxation.ok) {
			return {
				success: false,
				status: taxation.status,
				error: taxation.error,
			};
		}
		const cashier = await resolveMcpCashierFullName(args, context, deps);
		if (!cashier.ok) {
			return {
				success: false,
				status: cashier.status,
				error: cashier.error,
			};
		}
		let receiptItems: ReturnType<typeof FiscalReceiptFactory.buildFfd12Receipt>["items"];
		try {
			receiptItems =
				rawItems.length > 0
					? rawItems.map((item: FiscalReceiptRawItem) => {
							const priceKop =
								item.priceKopecks !== null && item.priceKopecks !== undefined
									? requireSafeKopecksNumber(item.priceKopecks, "item.priceKopecks")
									: item.priceRub !== null && item.priceRub !== undefined
										? requireSafeKopecksNumber(
												rublesToKopecks(parseFiscalNumberArg(item.priceRub, "item.priceRub")),
												"item.priceRub",
											)
										: 0;
							if (priceKop < 0) {
								throw new RangeError(`item.priceKopecks не может быть отрицательным: ${priceKop}`);
							}
							const qty =
								item.quantity !== null && item.quantity !== undefined
									? parseFiscalNumberArg(item.quantity, "item.quantity")
									: 1;
							if (qty <= 0) {
								throw new RangeError(`item.quantity должен быть больше 0: ${qty}`);
							}
							const amountKop =
								item.amountKopecks !== null && item.amountKopecks !== undefined
									? requireSafeKopecksNumber(item.amountKopecks, "item.amountKopecks")
									: requireSafeKopecksNumber(
											multiplyKopecks(priceKop, Math.max(1, Math.round(qty))),
											"item.amountKopecks",
										);
							if (amountKop < 0) {
								throw new RangeError(`item.amountKopecks не может быть отрицательным: ${amountKop}`);
							}
							return {
								name: String(item.name || "Стоматологические услуги"),
								priceKopecks: priceKop,
								quantity: qty,
								amountKopecks: amountKop,
								method: "full_payment" as const,
								subject: "service" as const,
								vatRate: taxation.vatRate,
							};
						})
					: [
							{
								name: "Стоматологические услуги",
								priceKopecks: totalKopecks,
								quantity: 1,
								amountKopecks: totalKopecks,
								method: "full_payment" as const,
								subject: "service" as const,
								vatRate: taxation.vatRate,
							},
						];
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err), organizationId: context?.organizationId, toolName },
				"[mcpFiscalHandlers] Некорректная позиция чека",
			);
			return {
				success: false,
				error: `Ошибка валидации позиции чека: ${err instanceof Error ? err.message : "некорректная сумма или количество."}`,
			};
		}
		const payload = FiscalReceiptFactory.buildFfd12Receipt({
			operationType: "income",
			taxationSystem: taxation.taxationSystem,
			patientId: resolvedPatientId,
			payerType: "physical_person",
			addendumConfirmed: true,
			cashierFullName: cashier.cashierFullName,
			cashierInn: optionalString(args.cashierInn),
			customerContact,
			totalKopecks,
			cashKopecks: mappedPayments.cashKopecks,
			electronicCardKopecks: mappedPayments.electronicCardKopecks,
			sbpKopecks: mappedPayments.sbpKopecks,
			prepaidKopecks: mappedPayments.prepaidKopecks,
			creditKopecks: mappedPayments.creditKopecks,
			items: receiptItems,
		});

		const timeZone =
			taxation.timeZone !== undefined
				? (taxation.timeZone ?? undefined)
				: await resolveMcpClinicTimeZone(context);
		const printFn = deps?.printFiscalReceiptFn ?? LanKktDriverService.printFiscalReceipt;
		const printResult = await printFn(
			payload,
			timeZone ? { timeZone } : undefined,
		);

		if (!printResult.success) {
			return {
				success: false,
				status: "DEVICE_NOT_CONNECTED",
				error:
					printResult.errorMessage ||
					"Ошибка печати чека: ККТ недоступна (DEVICE_NOT_CONNECTED).",
			};
		}

		return {
			success: true,
			data: {
				fiscalDocumentNumber: printResult.fiscalDocumentNumber,
				fiscalSign: printResult.fiscalSign,
				totalKopecks,
				paymentType,
				fnSerial: printResult.fnSerial,
				ofdVerificationUrl: printResult.ofdVerificationUrl,
				printedAt: printResult.receiptIssuedAt,
				message: "Чек фискализирован и передан в ОФД.",
			},
		};
	}

	if (toolName === "close_z_report") {
		const cashier = await resolveMcpCashierFullName(args, context, deps);
		if (!cashier.ok) {
			return { success: false, status: cashier.status, error: cashier.error };
		}
		const timeZone = await resolveMcpClinicTimeZone(context);
		const shiftResult = await LanKktDriverService.closeShift(
			{
				cashierName: cashier.cashierFullName,
			},
			timeZone ? { timeZone } : undefined,
		);
		if (!shiftResult.success) {
			return {
				success: false,
				status: "DEVICE_NOT_CONNECTED",
				error: shiftResult.errorMessage || "Сбой закрытия смены (DEVICE_NOT_CONNECTED).",
			};
		}
		return {
			success: true,
			data: {
				shiftNumber: shiftResult.shiftNumber,
				closedAt: shiftResult.issuedAt,
				zReportNumber: shiftResult.fiscalDocumentNumber || shiftResult.shiftNumber,
				fiscalSign: shiftResult.fiscalSign,
				fnSerial: shiftResult.fnSerial,
				message: "Смена закрыта с гашением (Z-отчёт сформирован).",
			},
		};
	}

	return null;
}

export async function handleShtrihCall(
	toolName: string,
	args: Record<string, unknown>,
	context?: DentalToolContext,
	deps?: FiscalMcpHandlerDeps,
): Promise<{ success: boolean; data?: unknown; error?: string; status?: string } | null> {
	if (toolName === "get_device_metrics") {
		const status = await LanKktDriverService.checkDeviceStatus({ model: "shtrikh_m_tcp" });
		if (!status.online) {
			return {
				success: false,
				status: "DEVICE_NOT_CONNECTED",
				error: status.error || "Устройство ШТРИХ-М недоступно (DEVICE_NOT_CONNECTED).",
			};
		}
		return {
			success: true,
			data: {
				model: status.modelName,
				online: status.online,
				paperOk: status.paperOk,
				fnFiscalized: status.fnFiscalized,
				fnSerial: status.fnSerial,
				lastCheckAt: status.lastCheckAt,
			},
		};
	}

	if (toolName === "fiscal_sale") {
		let totalKopecks: number;
		try {
			totalKopecks = parseStrictFiscalKopecksArg(args.totalKopecks, "totalKopecks", false);
		} catch (err: unknown) {
			logger.warn(
				{ err: safeLogError(err), organizationId: context?.organizationId, toolName },
				"[mcpFiscalHandlers] Некорректная сумма totalKopecks для чека Штрих-М",
			);
			return {
				success: false,
				error: `Ошибка валидации чека Штрих-М: ${err instanceof Error ? err.message : "totalKopecks должен быть целым неотрицательным числом копеек."}`,
			};
		}
		if (totalKopecks < 0) {
			return {
				success: false,
				error: "Ошибка валидации чека Штрих-М: totalKopecks должен быть целым неотрицательным числом копеек.",
			};
		}
		const resolvedPatientId =
			typeof args.patientId === "string" && args.patientId.trim()
				? args.patientId.trim()
				: context?.patientId && context.patientId.trim()
					? context.patientId.trim()
					: undefined;
		if (!resolvedPatientId) {
			return {
				success: false,
				error: "Пациент не выбран",
			};
		}
		const customerContact =
			typeof args.customerContact === "string" && args.customerContact.trim()
				? args.customerContact.trim()
				: undefined;
		const shtrikhTaxation = await resolveTenantFiscalTaxationForMcp(args, context);
		if (!shtrikhTaxation.ok) {
			return {
				success: false,
				status: shtrikhTaxation.status,
				error: shtrikhTaxation.error,
			};
		}
		const shtrikhCashier = await resolveMcpCashierFullName(args, context, deps);
		if (!shtrikhCashier.ok) {
			return {
				success: false,
				status: shtrikhCashier.status,
				error: shtrikhCashier.error,
			};
		}
		const shtrikhPayload = FiscalReceiptFactory.buildFfd12Receipt({
			operationType: "income",
			taxationSystem: shtrikhTaxation.taxationSystem,
			patientId: resolvedPatientId,
			payerType: "physical_person",
			addendumConfirmed: true,
			cashierFullName: shtrikhCashier.cashierFullName,
			customerContact,
			totalKopecks,
			cashKopecks: totalKopecks,
			items: [
				{
					name: "Стоматологические услуги",
					priceKopecks: totalKopecks,
					quantity: 1,
					amountKopecks: totalKopecks,
					method: "full_payment",
					subject: "service",
					vatRate: shtrikhTaxation.vatRate,
				},
			],
		});
		const timeZone =
			shtrikhTaxation.timeZone !== undefined
				? (shtrikhTaxation.timeZone ?? undefined)
				: await resolveMcpClinicTimeZone(context);
		const printFn = deps?.printFiscalReceiptFn ?? LanKktDriverService.printFiscalReceipt;
		const printResult = await printFn(
			shtrikhPayload,
			{ model: "shtrikh_m_tcp", ...(timeZone ? { timeZone } : {}) },
		);

		if (!printResult.success) {
			return {
				success: false,
				status: "DEVICE_NOT_CONNECTED",
				error:
					printResult.errorMessage ||
					"Устройство ШТРИХ-М недоступно (DEVICE_NOT_CONNECTED).",
			};
		}

		return {
			success: true,
			data: {
				fiscalReceiptNum: printResult.fiscalDocumentNumber,
				fiscalSign: printResult.fiscalSign,
				totalKopecks,
				status: "printed",
			},
		};
	}

	return null;
}
