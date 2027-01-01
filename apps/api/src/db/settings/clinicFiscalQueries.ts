/**
 * clinicFiscalQueries.ts — PostgreSQL 18 SSOT persistence for 54-FZ Fiscalization,
 * Taxation System (СНО: УСН 6%, УСН 15%, ПСН, ОСНО), OFD Operator, FFD 1.2,
 * and KKT Hardware Register binding (`organizations` + `cash_boxes`).
 */

import { ffd12AgentSignSchema, kopecksToRubles, type Ffd12AgentSign } from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { toSafeKopecksNumber } from "../../core/safeJson.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { toPlainRecord } from "../../lib/safeHttpJson.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../rls.js";
import * as schema from "../schema.js";
import {
	CANONICAL_CASH_BOXES,
	ensureOrganizationCashBoxes,
} from "../seeds/seed_cash_and_reasons.js";
import { useInMemory } from "./types.js";

export type CanonicalTaxationSystem =
	| "usn_income"
	| "usn_income_expense"
	| "psn"
	| "osn"
	| "eshn";

export type CanonicalOfdProvider =
	| "platforma_ofd"
	| "taxcom"
	| "sbis"
	| "first_ofd"
	| "kontur_ofd";

export interface CashBoxHardwareSummary {
	id: string;
	name: string;
	type: string;
	isMain: boolean;
	isCashless: boolean;
	kkmModel: string | null;
	kkmSerialNumber: string | null;
	kkmActive: boolean;
	branchId: string | null;
	balanceKopecks: number;
	balanceRub: number;
}

export interface ClinicFiscalSettingsDto {
	organizationId: string;
	taxationSystem: CanonicalTaxationSystem;
	ofdProvider: CanonicalOfdProvider | null;
	ffdVersion: "1.2" | "1.05";
	autoSendReceipt: boolean;
	allowAutonomousBuffer: boolean;
	cashBoxId: string | null;
	cashBoxName: string;
	kkmModel: string | null;
	kkmSerialNumber: string | null;
	branchId: string | null;
	kkmActive: boolean;
	agentSign: Ffd12AgentSign | "none";
	cashBoxes: CashBoxHardwareSummary[];
	updatedAt: string;
}

export interface UpdateClinicFiscalSettingsInput {
	taxationSystem?: string | undefined;
	ofdProvider?: string | null | undefined;
	ffdVersion?: string | undefined;
	autoSendReceipt?: boolean | undefined;
	allowAutonomousBuffer?: boolean | undefined;
	cashBoxId?: string | null | undefined;
	cashBoxName?: string | undefined;
	kkmModel?: string | null | undefined;
	kkmSerialNumber?: string | null | undefined;
	branchId?: string | null | undefined;
	kkmActive?: boolean | undefined;
	agentSign?: Ffd12AgentSign | "none" | null | undefined;
}

export function normalizeFiscalAgentSign(
	raw: unknown,
): Ffd12AgentSign | "none" {
	if (raw === null || raw === undefined || raw === "" || raw === "none") {
		return "none";
	}
	const parsed = ffd12AgentSignSchema.safeParse(raw);
	return parsed.success ? parsed.data : "none";
}

export function normalizeTaxationSystem(
	raw: unknown,
): CanonicalTaxationSystem {
	if (typeof raw !== "string") return "usn_income";
	const normalized = raw.trim().toLowerCase();
	if (normalized === "usn_income_expense" || normalized === "usn15") {
		return "usn_income_expense";
	}
	if (normalized === "psn" || normalized === "patent") {
		return "psn";
	}
	if (normalized === "osn" || normalized === "osno") {
		return "osn";
	}
	if (normalized === "eshn" || normalized === "esxn") {
		return "eshn";
	}
	return "usn_income";
}

export function normalizeTaxationSystemStrict(
	raw: unknown,
): CanonicalTaxationSystem {
	if (typeof raw !== "string" || raw.trim().length === 0) {
		throw new RangeError("Не указана система налогообложения клиники.");
	}
	const normalized = raw.trim().toLowerCase();
	if (normalized === "usn_income" || normalized === "usn6") {
		return "usn_income";
	}
	if (normalized === "usn_income_expense" || normalized === "usn15") {
		return "usn_income_expense";
	}
	if (normalized === "psn" || normalized === "patent") {
		return "psn";
	}
	if (normalized === "osn" || normalized === "osno") {
		return "osn";
	}
	if (normalized === "eshn" || normalized === "esxn") {
		return "eshn";
	}
	throw new RangeError(`Неизвестная система налогообложения: «${raw.trim()}».`);
}

export function normalizeOfdProvider(raw: unknown): CanonicalOfdProvider | null {
	if (typeof raw !== "string") return null;
	const normalized = raw.trim().toLowerCase();
	if (
		normalized === "platforma_ofd" ||
		normalized === "taxcom" ||
		normalized === "sbis" ||
		normalized === "first_ofd" ||
		normalized === "kontur_ofd"
	) {
		return normalized;
	}
	return null;
}

export class CashBoxNotFoundError extends Error {
	readonly statusCode = 404;
	readonly code = "CashBoxNotFound";

	constructor(cashBoxId: string) {
		super(`Касса «${cashBoxId}» не найдена в текущей организации.`);
		this.name = "CashBoxNotFoundError";
	}
}

export const MEMORY_FISCAL_SETTINGS_MAX_ENTRIES = 500;
const memoryFiscalSettings = new BoundedTtlMap<string, ClinicFiscalSettingsDto>({
	maxEntries: MEMORY_FISCAL_SETTINGS_MAX_ENTRIES,
});

function buildClinicFiscalSettingsDto(
	org: typeof schema.organizations.$inferSelect,
	boxes: Array<typeof schema.cashBoxes.$inferSelect>,
): ClinicFiscalSettingsDto {
	const mainBox =
		boxes.find((b) => b.isMain || b.type === "main") ?? boxes[0] ?? null;

	const flags = toPlainRecord(org.workspaceFeatureFlags);

	const taxationSystem = normalizeTaxationSystem(flags.taxationSystem);
	const ofdProvider = normalizeOfdProvider(flags.ofdProvider);
	const ffdVersion = flags.ffdVersion === "1.05" ? "1.05" : "1.2";
	const autoSendReceipt =
		typeof flags.autoSendReceipt === "boolean" ? flags.autoSendReceipt : true;
	const allowAutonomousBuffer =
		typeof flags.allowAutonomousBuffer === "boolean"
			? flags.allowAutonomousBuffer
			: true;

	const kkmModel =
		mainBox?.kkmModel?.trim() ||
		(typeof flags.kkmModel === "string" && flags.kkmModel.trim().length > 0
			? flags.kkmModel.trim()
			: null);
	const kkmSerialNumber =
		mainBox?.kkmSerialNumber?.trim() ||
		(typeof flags.kkmSerialNumber === "string" &&
		flags.kkmSerialNumber.trim().length > 0
			? flags.kkmSerialNumber.trim()
			: null);
	const branchId =
		mainBox?.branchId?.trim() ||
		(typeof flags.branchId === "string" && flags.branchId.trim().length > 0
			? flags.branchId.trim()
			: null);
	const kkmActive =
		mainBox?.kkmActive !== undefined ? Boolean(mainBox.kkmActive) : true;
	const agentSign = normalizeFiscalAgentSign(flags.agentSign);

	return {
		organizationId: org.id,
		taxationSystem,
		ofdProvider,
		ffdVersion,
		autoSendReceipt,
		allowAutonomousBuffer,
		cashBoxId: mainBox?.id ?? null,
		cashBoxName: mainBox?.name || "Основная",
		kkmModel,
		kkmSerialNumber,
		branchId,
		kkmActive,
		agentSign,
		cashBoxes: boxes.map((b) => {
			const balanceKopecks = toSafeKopecksNumber(b.balanceKopecks);
			return {
				id: b.id,
				name: b.name,
				type: b.type,
				isMain: Boolean(b.isMain),
				isCashless: Boolean(b.isCashless),
				kkmModel: b.kkmModel ?? null,
				kkmSerialNumber: b.kkmSerialNumber ?? null,
				kkmActive: Boolean(b.kkmActive),
				branchId: b.branchId ?? null,
				balanceKopecks,
				balanceRub: kopecksToRubles(balanceKopecks),
			};
		}),
		updatedAt: org.updatedAt.toISOString(),
	};
}

async function loadFiscalOrgAndBoxes(
	tx: TenantDb,
	organizationId: string,
): Promise<{
	org: typeof schema.organizations.$inferSelect;
	boxes: Array<typeof schema.cashBoxes.$inferSelect>;
}> {
	const [org] = await tx
		.select()
		.from(schema.organizations)
		.where(eq(schema.organizations.id, organizationId))
		.limit(1);
	if (!org) {
		throw new Error("Организация не найдена в базе данных.");
	}
	const boxes = await tx
		.select()
		.from(schema.cashBoxes)
		.where(eq(schema.cashBoxes.organizationId, organizationId))
		.orderBy(asc(schema.cashBoxes.displayOrder), asc(schema.cashBoxes.createdAt));
	return { org, boxes };
}

export async function getClinicFiscalSettingsFromDb(
	organizationId: string,
	externalTx?: TenantDb | undefined,
): Promise<ClinicFiscalSettingsDto> {
	if (useInMemory()) {
		const cached = memoryFiscalSettings.get(organizationId);
		if (cached) return cached;
		const fallback: ClinicFiscalSettingsDto = {
			organizationId,
			taxationSystem: "usn_income",
			ofdProvider: null,
			ffdVersion: "1.2",
			autoSendReceipt: true,
			allowAutonomousBuffer: true,
			cashBoxId: null,
			cashBoxName: "Основная",
			kkmModel: null,
			kkmSerialNumber: null,
			branchId: null,
			kkmActive: true,
			agentSign: "none",
			cashBoxes: [],
			updatedAt: new Date().toISOString(),
		};
		memoryFiscalSettings.set(organizationId, fallback);
		return fallback;
	}

	if (externalTx) {
		const { org, boxes } = await loadFiscalOrgAndBoxes(externalTx, organizationId);
		return buildClinicFiscalSettingsDto(org, boxes);
	}

	const readOutcome = await withTenantReadCtx(organizationId, async (tx) => {
		const { org, boxes } = await loadFiscalOrgAndBoxes(tx, organizationId);
		const existingTypes = new Set(boxes.map((b) => b.type));
		const missingCanonical = CANONICAL_CASH_BOXES.some(
			(def) => !existingTypes.has(def.type),
		);
		if (missingCanonical) {
			return null;
		}
		return buildClinicFiscalSettingsDto(org, boxes);
	});
	if (readOutcome) {
		return readOutcome;
	}

	return await withTenantWriteCtx(organizationId, async (tx) => {
		await ensureOrganizationCashBoxes(tx, organizationId);
		const { org, boxes } = await loadFiscalOrgAndBoxes(tx, organizationId);
		return buildClinicFiscalSettingsDto(org, boxes);
	});
}

export async function updateClinicFiscalSettingsInDb(
	organizationId: string,
	input: UpdateClinicFiscalSettingsInput,
	externalTx?: TenantDb | undefined,
): Promise<ClinicFiscalSettingsDto> {
	if (useInMemory()) {
		const current = await getClinicFiscalSettingsFromDb(organizationId);
		if (input.cashBoxId && !current.cashBoxes.some((b) => b.id === input.cashBoxId)) {
			throw new CashBoxNotFoundError(input.cashBoxId);
		}
		const updated: ClinicFiscalSettingsDto = {
			...current,
			taxationSystem:
				input.taxationSystem !== undefined
					? normalizeTaxationSystemStrict(input.taxationSystem)
					: current.taxationSystem,
			ofdProvider:
				input.ofdProvider !== undefined
					? normalizeOfdProvider(input.ofdProvider)
					: current.ofdProvider,
			ffdVersion:
				input.ffdVersion === "1.05"
					? "1.05"
					: input.ffdVersion === "1.2"
						? "1.2"
						: current.ffdVersion,
			autoSendReceipt:
				input.autoSendReceipt !== undefined
					? Boolean(input.autoSendReceipt)
					: current.autoSendReceipt,
			allowAutonomousBuffer:
				input.allowAutonomousBuffer !== undefined
					? Boolean(input.allowAutonomousBuffer)
					: current.allowAutonomousBuffer,
			cashBoxName: input.cashBoxName?.trim() || current.cashBoxName,
			kkmModel:
				input.kkmModel !== undefined
					? (input.kkmModel?.trim() || null)
					: current.kkmModel,
			kkmSerialNumber:
				input.kkmSerialNumber !== undefined
					? (input.kkmSerialNumber?.trim() || null)
					: current.kkmSerialNumber,
			branchId:
				input.branchId !== undefined
					? (input.branchId?.trim() || null)
					: current.branchId,
			kkmActive:
				input.kkmActive !== undefined ? Boolean(input.kkmActive) : current.kkmActive,
			agentSign:
				input.agentSign !== undefined
					? normalizeFiscalAgentSign(input.agentSign)
					: current.agentSign,
			updatedAt: new Date().toISOString(),
		};
		memoryFiscalSettings.set(organizationId, updated);
		return updated;
	}

	const runUpdate = async (tx: TenantDb) => {
		const [org] = await tx
			.select()
			.from(schema.organizations)
			.where(eq(schema.organizations.id, organizationId))
			.orderBy(asc(schema.organizations.id))
			.for("no key update")
			.limit(1);
		if (!org) {
			throw new Error("Организация не найдена в базе данных.");
		}

		await ensureOrganizationCashBoxes(tx, organizationId);

		const boxes = await tx
			.select()
			.from(schema.cashBoxes)
			.where(eq(schema.cashBoxes.organizationId, organizationId))
			.orderBy(asc(schema.cashBoxes.displayOrder), asc(schema.cashBoxes.createdAt));

		const targetBox = input.cashBoxId
			? boxes.find((b) => b.id === input.cashBoxId)
			: (boxes.find((b) => b.isMain || b.type === "main") ?? boxes[0]);
		if (input.cashBoxId && !targetBox) {
			throw new CashBoxNotFoundError(input.cashBoxId);
		}

		const existingFlags = toPlainRecord(org.workspaceFeatureFlags);
		const nextFlags: Record<string, unknown> = { ...existingFlags };

		if (input.taxationSystem !== undefined) {
			nextFlags.taxationSystem = normalizeTaxationSystemStrict(input.taxationSystem);
		}
		if (input.ofdProvider !== undefined) {
			nextFlags.ofdProvider = normalizeOfdProvider(input.ofdProvider);
		}
		if (input.ffdVersion !== undefined) {
			nextFlags.ffdVersion = input.ffdVersion === "1.05" ? "1.05" : "1.2";
		}
		if (input.autoSendReceipt !== undefined) {
			nextFlags.autoSendReceipt = Boolean(input.autoSendReceipt);
		}
		if (input.allowAutonomousBuffer !== undefined) {
			nextFlags.allowAutonomousBuffer = Boolean(input.allowAutonomousBuffer);
		}
		if (input.kkmModel !== undefined) {
			if (input.kkmModel === null || input.kkmModel.trim().length === 0) {
				delete nextFlags.kkmModel;
			} else {
				nextFlags.kkmModel = input.kkmModel.trim();
			}
		}
		if (input.kkmSerialNumber !== undefined) {
			if (input.kkmSerialNumber === null || input.kkmSerialNumber.trim().length === 0) {
				delete nextFlags.kkmSerialNumber;
			} else {
				nextFlags.kkmSerialNumber = input.kkmSerialNumber.trim();
			}
		}
		if (input.branchId !== undefined) {
			if (input.branchId === null || input.branchId.trim().length === 0) {
				delete nextFlags.branchId;
			} else {
				nextFlags.branchId = input.branchId.trim();
			}
		}
		if (input.agentSign !== undefined) {
			const normalizedAgent = normalizeFiscalAgentSign(input.agentSign);
			if (normalizedAgent === "none") {
				delete nextFlags.agentSign;
			} else {
				nextFlags.agentSign = normalizedAgent;
			}
		}

		await tx
			.update(schema.organizations)
			.set({
				workspaceFeatureFlags: nextFlags,
				updatedAt: new Date(),
			})
			.where(eq(schema.organizations.id, organizationId));

		if (targetBox) {
			const boxUpdate: Partial<typeof schema.cashBoxes.$inferInsert> = {
				updatedAt: new Date(),
			};
			if (input.cashBoxName !== undefined && input.cashBoxName.trim().length > 0) {
				boxUpdate.name = input.cashBoxName.trim();
			}
			if (input.kkmModel !== undefined) {
				boxUpdate.kkmModel = input.kkmModel ? input.kkmModel.trim() : null;
			}
			if (input.kkmSerialNumber !== undefined) {
				boxUpdate.kkmSerialNumber = input.kkmSerialNumber
					? input.kkmSerialNumber.trim()
					: null;
			}
			if (input.branchId !== undefined) {
				boxUpdate.branchId = input.branchId ? input.branchId.trim() : null;
			}
			if (input.kkmActive !== undefined) {
				boxUpdate.kkmActive = Boolean(input.kkmActive);
			}

			await tx
				.update(schema.cashBoxes)
				.set(boxUpdate)
				.where(
					and(
						eq(schema.cashBoxes.id, targetBox.id),
						eq(schema.cashBoxes.organizationId, organizationId),
					),
				);
		}

		return getClinicFiscalSettingsFromDb(organizationId, tx);
	};
	return externalTx
		? await runUpdate(externalTx)
		: await withTenantWriteCtx(organizationId, runUpdate);
}
