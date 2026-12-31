/**
 * createInvoiceDraftTool.ts — Формирование черновика счета/сметы по согласованным стоматологическим услугам.
 * Мандаты: 8b (<= 120 строк), 8e (свобода скидок до 100%, 2-фазный Guard), 8n (целочисленные копейки amountKopecks).
 */

import { allocateGlobalDiscountCents, formatKopecksToRub, rublesToKopecks } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { invoiceItems, patientInvoices, patients, treatmentItems } from "../../../db/schema.js";
import {
	projectPatientInvoiceSnapshot,
	projectTreatmentItemSnapshot,
	recordAiActionUndoEntry,
} from "../../harness/aiUndoLedgerService.js";
import { type DentalToolContext, type DentalToolEntry, createOpenAIToolDefinition } from "../types.js";
import { kopecksToRub, type ToolDbClient, withToolTenantDb } from "./dbTypes.js";
import {
	buildForbiddenOutcome,
	checkToolPermissionWithOverrides,
	effectiveUserRole,
	type ToolErrorOutcome,
} from "./domainToolGuards.js";

export const createInvoiceDraftSchema = z
	.object({
		patientId: z.string().uuid("Некорректный UUID пациента").optional().describe("ID пациента (если опущен, берется из контекста открытой карты)"),
		visitId: z.string().uuid("Некорректный UUID визита").optional().describe("ID визита"),
		items: z
			.array(
				z
					.object({
						title: z.string().describe("Наименование услуги"),
						priceKopecks: z.number().int().min(0).optional().describe("Цена единицы услуги в копейках (Мандат 8bm)"),
						priceRub: z.number().min(0).optional().describe("Цена в рублях (legacy/fallback)"),
						unitKopecks: z.number().int().min(0).optional().describe("Цена единицы услуги в копейках"),
						lineKopecks: z.number().int().min(0).optional().describe("Общая стоимость позиции в копейках"),
						quantity: z.number().min(1).default(1).describe("Количество"),
						serviceCode: z.string().optional().describe("Код услуги в прейскуранте"),
						regulatoryCode: z.string().optional().describe("Регуляторный код услуги"),
						toothCode: z.string().optional().describe("Номер зуба"),
					})
					.strict(),
			)
			.min(1, "Счет должен содержать хотя бы одну услугу")
			.describe("Список оказанных услуг"),
		discountKopecks: z.number().int().min(0).default(0).optional().describe("Скидка врача в копейках (Мандат 8bm, 8e)"),
		discountRub: z.number().min(0).default(0).optional().describe("Скидка врача в рублях (legacy/fallback)"),
		confirmed: z.boolean().optional().default(false).describe("Флаг подтверждения сметы (2-фазный Guard)"),
	})
	.strict();

export type CreateInvoiceDraftInput = z.infer<typeof createInvoiceDraftSchema>;

export interface CreateInvoiceDraftResult {
	readonly success: boolean;
	readonly invoiceId: string;
	readonly patientId: string;
	readonly itemsCount: number;
	readonly subtotalRub: number;
	readonly discountRub: number;
	readonly totalAmountRub: number;
	readonly amountKopecks: number;
	readonly subtotalKopecks: number;
	readonly discountKopecks: number;
	readonly status: string;
	readonly message: string;
}

export async function handleCreateInvoiceDraft(
	args: CreateInvoiceDraftInput,
	context: DentalToolContext,
): Promise<CreateInvoiceDraftResult | ToolErrorOutcome> {
	const role = effectiveUserRole(context);
	if (!role) {
		return buildForbiddenOutcome("Роль сотрудника не определена. Авторизуйтесь для формирования счёта.");
	}
	const clinicalDenied = await checkToolPermissionWithOverrides(context, "clinical.write", {
		allowSoloDoctorOverride: true,
	});
	if (clinicalDenied) {
		const financeDenied = await checkToolPermissionWithOverrides(context, "finance.write", {
			allowSoloDoctorOverride: true,
		});
		if (financeDenied) {
			return financeDenied;
		}
	}
	const orgId = context.organizationId;
	const patientId = args.patientId || context.patientId;
	if (!patientId) {
		throw new Error("MISSING_PATIENT_CONTEXT: Не указан пациент (patientId отсутствует в аргументах и контексте)");
	}

	let subtotalKopecks = 0n;
	const processedItems = args.items.map((item) => {
		const qty = BigInt(Math.max(1, Math.round(item.quantity ?? 1)));
		const unitKopecks = item.priceKopecks !== undefined
			? BigInt(requireSafeKopecksNumber(item.priceKopecks, "priceKopecks"))
			: item.unitKopecks !== undefined
			? BigInt(requireSafeKopecksNumber(item.unitKopecks, "unitKopecks"))
			: BigInt(requireSafeKopecksNumber(rublesToKopecks(item.priceRub ?? 0), "priceRub"));
		const lineKopecks = item.lineKopecks !== undefined
			? BigInt(requireSafeKopecksNumber(item.lineKopecks, "lineKopecks"))
			: unitKopecks * qty;
		subtotalKopecks += lineKopecks;
		return {
			...item,
			qtyNumber: Number(qty),
			unitKopecks,
			lineKopecks,
			unitPriceKopecks: requireSafeKopecksNumber(unitKopecks, "unitPriceKopecks"),
			priceKopecks: requireSafeKopecksNumber(lineKopecks, "priceKopecks"),
		};
	});

	const validatedDiscountKop =
		args.discountKopecks !== undefined
			? requireSafeKopecksNumber(args.discountKopecks, "discountKopecks")
			: 0;
	const discountKopecks = validatedDiscountKop > 0
		? BigInt(validatedDiscountKop)
		: BigInt(requireSafeKopecksNumber(rublesToKopecks(args.discountRub ?? 0), "discountRub"));
	const totalKopecks = subtotalKopecks > discountKopecks ? subtotalKopecks - discountKopecks : 0n;

	const subtotalKopecksNum = requireSafeKopecksNumber(subtotalKopecks, "subtotalKopecks");
	const discountKopecksNum = requireSafeKopecksNumber(discountKopecks, "discountKopecks");
	const totalKopecksNum = requireSafeKopecksNumber(totalKopecks, "amountKopecks");
	const subtotalRub = kopecksToRub(subtotalKopecksNum);
	const discountRub = kopecksToRub(discountKopecksNum);
	const totalAmountRub = kopecksToRub(totalKopecksNum);
	const totalFormatted = formatKopecksToRub(totalKopecks);

	// 2-Phase Confirmation Guard (Мандат 8e)
	if (args.confirmed === false || (context.requireConfirmation && args.confirmed !== true)) {
		return {
			success: false,
			invoiceId: "",
			patientId,
			itemsCount: args.items.length,
			subtotalRub,
			discountRub,
			totalAmountRub,
			amountKopecks: totalKopecksNum,
			subtotalKopecks: subtotalKopecksNum,
			discountKopecks: discountKopecksNum,
			status: "confirmation_required",
			message: `Требуется подтверждение выставления счёта на сумму ${totalFormatted}.`,
		};
	}

	async function saveInvoiceInDb(tx: ToolDbClient): Promise<string> {
		if (!patientId) {
			throw new Error("MISSING_PATIENT_CONTEXT: Не указан пациент");
		}

		const [pat] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
			.limit(1);
		if (!pat) {
			throw new Error("PATIENT_NOT_FOUND_IN_ORG: Пациент не найден в текущей клинике.");
		}

		const [inserted] = await tx
			.insert(patientInvoices)
			.values({
				organizationId: orgId,
				patientId,
				visitId: args.visitId ?? null,
				totalPriceKopecks: totalKopecks,
				status: "draft",
			})
			.returning();

		if (!inserted) {
			throw new Error("Не удалось создать счет");
		}

		const allocatedDiscounts = allocateGlobalDiscountCents(
			processedItems.map((item, idx) => ({ id: String(idx), amountCents: item.lineKopecks })),
			discountKopecks,
		);
		const insertedTreatItems: Array<typeof treatmentItems.$inferSelect> = [];

		for (let i = 0; i < processedItems.length; i++) {
			const item = processedItems[i];
			if (!item) continue;
			const itemDiscountKop = allocatedDiscounts.get(String(i)) ?? 0n;
			const netLineKopecks = item.lineKopecks > itemDiscountKop ? item.lineKopecks - itemDiscountKop : 0n;
			const discountBps = item.lineKopecks > 0n ? (itemDiscountKop * 10000n) / item.lineKopecks : 0n;
			const discountPercentStr =
				discountBps === 0n
					? "0"
					: `${(discountBps / 100n).toString()}.${(discountBps % 100n).toString().padStart(2, "0")}`;

			// Канонические позиции счёта для кассы (сумма строк === totalPriceKopecks)
			await tx.insert(invoiceItems).values({
				organizationId: orgId,
				invoiceId: inserted.id,
				name: item.title,
				quantity: String(item.qtyNumber),
				unitPriceKopecks: item.unitKopecks,
				discountPercent: discountPercentStr,
				totalPriceKopecks: netLineKopecks,
				serviceCode: item.serviceCode ?? item.regulatoryCode ?? null,
				toothCode: item.toothCode ?? null,
			});

			// Сохраняем черновик позиции плана без пометки факта оказания услуги
			const [createdTreat] = await tx
				.insert(treatmentItems)
				.values({
					organizationId: orgId,
					patientId,
					visitId: args.visitId ?? null,
					invoiceId: inserted.id,
					title: item.title,
					toothCode: item.toothCode ?? null,
					quantity: String(item.qtyNumber),
					priceKopecks: netLineKopecks,
					unitPriceKopecks: item.unitKopecks,
					discountKopecks: itemDiscountKop,
					status: "proposed",
				})
				.returning();
			if (createdTreat) {
				insertedTreatItems.push(createdTreat);
			}
		}

		const effectiveDoctorId = context.doctorId || context.userId;
		if (context.undoBatchId && effectiveDoctorId && !context.db) {
			for (const createdTreat of insertedTreatItems) {
				await recordAiActionUndoEntry(tx, {
					organizationId: orgId,
					undoBatchId: context.undoBatchId,
					copilotSessionId: context.copilotSessionId ?? null,
					visitId: args.visitId ?? context.activeVisitId ?? null,
					patientId,
					doctorId: effectiveDoctorId,
					toolName: "create_invoice_draft",
					actionSummaryRu: `Позиция черновика счёта: ${createdTreat.title}`,
					entityType: "treatment_items",
					entityId: createdTreat.id,
					operationKind: "insert",
					beforeSnapshot: null,
					afterSnapshot: projectTreatmentItemSnapshot(createdTreat),
				});
			}
			await recordAiActionUndoEntry(tx, {
				organizationId: orgId,
				undoBatchId: context.undoBatchId,
				copilotSessionId: context.copilotSessionId ?? null,
				visitId: args.visitId ?? context.activeVisitId ?? null,
				patientId,
				doctorId: effectiveDoctorId,
				toolName: "create_invoice_draft",
				actionSummaryRu: `Счёт в кассу на ${totalFormatted}`,
				entityType: "patient_invoices",
				entityId: inserted.id,
				operationKind: "insert",
				beforeSnapshot: null,
				afterSnapshot: projectPatientInvoiceSnapshot(inserted),
			});
		}

		return inserted.id;
	}

	const insertedId = await withToolTenantDb(context, saveInvoiceInDb);

	return {
		success: true,
		invoiceId: insertedId,
		patientId,
		itemsCount: args.items.length,
		subtotalRub,
		discountRub,
		totalAmountRub,
		amountKopecks: totalKopecksNum,
		subtotalKopecks: subtotalKopecksNum,
		discountKopecks: discountKopecksNum,
		status: "draft_in_cashier",
		message: `Создали счёт на ${totalFormatted} и отправили в кассу.`,
	};
}

export const createInvoiceDraftTool: DentalToolEntry<typeof createInvoiceDraftSchema> = {
	name: "create_invoice_draft",
	description: "Формирование черновика счета/сметы по согласованным услугам для передачи в кассу клиники.",
	schema: createInvoiceDraftSchema,
	destructive: true,
	titleRu: "Формирование счёта на оплату",
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition("create_invoice_draft", "Создание счёта в кассу по перечню оказанных стоматологических услуг.", createInvoiceDraftSchema),
	handler: handleCreateInvoiceDraft,
};
