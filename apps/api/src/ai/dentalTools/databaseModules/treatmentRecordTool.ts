/**
 * treatmentRecordTool.ts — Фиксация выполненных процедур и манипуляций в медицинской карте приёма.
 * Мандаты: 8b (<= 120 строк), 8e (автономия врача и 2-фазный Guard), 8x (живой клинический язык).
 */

import { formatKopecksToRub, rublesToKopecks } from "@dental/shared";
import { z } from "zod";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { treatmentItems } from "../../../db/schema.js";
import {
	projectTreatmentItemSnapshot,
	recordAiActionUndoEntry,
} from "../../harness/aiUndoLedgerService.js";
import { type DentalToolContext, type DentalToolEntry, createOpenAIToolDefinition } from "../types.js";
import { kopecksToRub, withToolTenantDb } from "./dbTypes.js";
import { checkToolPermissionWithOverrides, type ToolErrorOutcome } from "./domainToolGuards.js";

export const treatmentRecordSchema = z.object({
	patientId: z.string().uuid("Некорректный UUID пациента").describe("ID пациента"),
	visitId: z.string().uuid("Некорректный UUID визита").optional().describe("ID текущего визита"),
	title: z.string().min(1, "Название процедуры обязательно").describe("Наименование выполненной манипуляции"),
	toothCode: z.string().optional().describe("Номер зуба (FDI)"),
	priceKopecks: z.number().int().nonnegative().optional().describe("Стоимость единицы манипуляции в копейках (приоритетное поле)"),
	priceRub: z.number().min(0).optional().describe("Стоимость манипуляции в рублях (устаревший fallback; предпочтительно priceKopecks)"),
	quantity: z.number().min(1).default(1).describe("Количество"),
	notes: z.string().optional().describe("Клинические примечания к манипуляции"),
	confirmed: z.boolean().optional().default(true).describe("Флаг подтверждения фиксации записи (2-фазный Guard)"),
});

export type TreatmentRecordInput = z.infer<typeof treatmentRecordSchema>;

export interface TreatmentRecordResult {
	readonly success: boolean;
	readonly recordId: string;
	readonly patientId: string;
	readonly title: string;
	readonly toothCode: string | null;
	readonly unitPriceKopecks: number;
	readonly totalPriceKopecks: number;
	readonly totalPriceFormatted: string;
	readonly totalPriceRub: number;
	readonly amountKopecks: number;
	readonly status: string;
	readonly message: string;
}

export async function handleTreatmentRecord(
	args: TreatmentRecordInput,
	context: DentalToolContext,
): Promise<TreatmentRecordResult | ToolErrorOutcome> {
	const permDenied = await checkToolPermissionWithOverrides(context, "clinical.write", {
		allowSoloDoctorOverride: true,
	});
	if (permDenied) return permDenied;
	const orgId = context.organizationId;
	const qty = Math.max(1, Math.round(args.quantity ?? 1));
	const unitKopecks =
		args.priceKopecks !== undefined
			? BigInt(requireSafeKopecksNumber(args.priceKopecks, "priceKopecks"))
			: BigInt(requireSafeKopecksNumber(rublesToKopecks(args.priceRub ?? 0), "priceRub"));
	const kopecks = unitKopecks * BigInt(qty);
	const unitPriceKopecks = requireSafeKopecksNumber(unitKopecks, "unitPriceKopecks");
	const totalPriceKopecks = requireSafeKopecksNumber(kopecks, "totalPriceKopecks");
	const totalPrice = kopecksToRub(totalPriceKopecks);
	const totalPriceFormatted = formatKopecksToRub(kopecks);

	// 2-Phase Confirmation Guard (Мандат 8e)
	if (args.confirmed === false || (context.requireConfirmation && args.confirmed !== true)) {
		return {
			success: false,
			recordId: "",
			patientId: args.patientId,
			title: args.title,
			toothCode: args.toothCode ?? null,
			unitPriceKopecks,
			totalPriceKopecks,
			totalPriceFormatted,
			totalPriceRub: totalPrice,
			amountKopecks: totalPriceKopecks,
			status: "confirmation_required",
			message: `Требуется подтверждение фиксации процедуры «${args.title}» (${totalPriceFormatted}) в карте пациента.`,
		};
	}

	const inserted = await withToolTenantDb(context, async (tx) => {
		const [created] = await tx
			.insert(treatmentItems)
			.values({
				organizationId: orgId,
				patientId: args.patientId,
				visitId: args.visitId ?? null,
				title: args.title,
				toothCode: args.toothCode ?? null,
				quantity: String(qty),
				priceKopecks: kopecks,
				unitPriceKopecks: unitKopecks,
				discountKopecks: 0n,
				status: "completed",
			})
			.returning();

		const effectiveDoctorId = context.doctorId || context.userId;
		if (context.undoBatchId && effectiveDoctorId && created && !context.db) {
			await recordAiActionUndoEntry(tx, {
				organizationId: orgId,
				undoBatchId: context.undoBatchId,
				copilotSessionId: context.copilotSessionId ?? null,
				visitId: args.visitId ?? context.activeVisitId ?? null,
				patientId: args.patientId,
				doctorId: effectiveDoctorId,
				toolName: "record_treatment",
				actionSummaryRu: `Процедура: ${args.title}`,
				entityType: "treatment_items",
				entityId: created.id,
				operationKind: "insert",
				beforeSnapshot: null,
				afterSnapshot: projectTreatmentItemSnapshot(created),
			});
		}

		return created;
	});

	if (!inserted) {
		throw new Error("Не удалось зафиксировать процедуру в карте приёма");
	}

	return {
		success: true,
		recordId: inserted.id,
		patientId: args.patientId,
		title: args.title,
		toothCode: args.toothCode ?? null,
		unitPriceKopecks,
		totalPriceKopecks,
		totalPriceFormatted,
		totalPriceRub: totalPrice,
		amountKopecks: totalPriceKopecks,
		status: "completed",
		message: `Процедура «${args.title}» (${totalPriceFormatted}) зафиксирована в медицинской карте приёма.`,
	};
}

export const treatmentRecordTool: DentalToolEntry<typeof treatmentRecordSchema> = {
	name: "record_treatment",
	description: "Внесение выполненной манипуляции или стоматологической процедуры в карту приёма пациента.",
	schema: treatmentRecordSchema,
	destructive: true,
	titleRu: "Внесение выполненной процедуры в карту",
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition("record_treatment", "Фиксация выполненной процедуры в карте приёма.", treatmentRecordSchema),
	handler: handleTreatmentRecord,
};
