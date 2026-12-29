/**
 * printDocumentTool.ts — Печать и экспорт медицинских карт, согласий и актов.
 * Мандаты: 8b (<= 120 строк), 8e (печать в любой момент), 8x (живой язык).
 */

import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DocumentKind } from "@dental/shared";
import { type DentalToolContext, type DentalToolEntry, createOpenAIToolDefinition } from "../types.js";
import { createGeneratedDocumentInDb } from "../../../db/documentQuery.js";
import { aiLogger } from "../../aiLogger.js";
import { checkToolPermissionWithOverrides } from "./domainToolGuards.js";

const DOCUMENT_KIND_MAP: Record<string, DocumentKind> = {
	emr_card: "dental_medical_card_043u",
	dental_medical_card: "dental_medical_card_043u",
	clinical_record_entry: "dental_medical_card_043u",
	informed_consent: "informed_consent",
	treatment_act: "completed_works_act",
	invoice_receipt: "payment_receipt",
	prescription: "prescription_medication_order",
	warranty_memo: "warranty_service_memo",
};

const DOCUMENT_TITLE_MAP: Record<string, string> = {
	emr_card: "Медицинская карта приёма",
	dental_medical_card: "Медицинская карта приёма",
	clinical_record_entry: "Медицинская карта приёма",
	informed_consent: "Информированное добровольное согласие",
	treatment_act: "Акт выполненных работ",
	invoice_receipt: "Квитанция об оплате медицинских услуг",
	prescription: "Рецептурный бланк",
	warranty_memo: "Гарантийный талон и памятка пациента",
};

export const printDocumentSchema = z.object({
	documentType: z
		.preprocess(
			(val) => (val === "form_043" ? "emr_card" : val),
			z.enum([
				"emr_card",
				"dental_medical_card",
				"clinical_record_entry",
				"informed_consent",
				"treatment_act",
				"invoice_receipt",
				"prescription",
				"warranty_memo",
			]),
		)
		.describe("Тип формируемого клинического/финансового документа"),
	patientId: z.string().uuid("Некорректный UUID пациента").describe("ID пациента"),
	visitId: z.string().uuid("Некорректный UUID визита").optional().describe("ID визита"),
	format: z
		.enum(["pdf", "system_printer", "raw_esc_pos"])
		.default("pdf")
		.describe("Формат вывода: pdf (экспорт), system_printer (печать на принтер), raw_esc_pos (кассовая лента)"),
	printerName: z.string().optional().describe("Имя целевого принтера (для system_printer)"),
});

export type PrintDocumentInput = z.infer<typeof printDocumentSchema>;

export interface PrintDocumentResult {
	readonly success: boolean;
	readonly code?: string | undefined;
	readonly error?: string | undefined;
	readonly documentId: string;
	readonly documentType: string;
	readonly patientId: string;
	readonly format: string;
	readonly printJobId: string;
	readonly downloadUrl: string;
	readonly actionDirective: "TRIGGER_BROWSER_PRINT" | "DESKTOP_PRINT_DISPATCHED" | "NONE";
	readonly message: string;
}

export async function handlePrintDocument(args: PrintDocumentInput, context: DentalToolContext): Promise<PrintDocumentResult> {
	const isDesktop = context.runtimeMode === "desktop_native";
	const jobId = `job_${Date.now()}_${randomUUID().slice(0, 8)}`;
	const canonicalDocType = args.documentType === "emr_card" ? "emr_card" : args.documentType;
	const targetKind = DOCUMENT_KIND_MAP[canonicalDocType] ?? "dental_medical_card_043u";
	const targetTitle = DOCUMENT_TITLE_MAP[canonicalDocType] ?? "Медицинская карта приёма";

	if (!context.organizationId) {
		return {
			success: false,
			code: "ORGANIZATION_REQUIRED",
			error: "Не определена клиника для сохранения документа.",
			documentId: "",
			documentType: canonicalDocType,
			patientId: args.patientId,
			format: args.format,
			printJobId: jobId,
			downloadUrl: "",
			actionDirective: "NONE",
			message: "Не удалось сформировать документ: не определена клиника. Повторите попытку.",
		};
	}

	const permDenied = await checkToolPermissionWithOverrides(context, "clinical.write", {
		allowSoloDoctorOverride: true,
	});
	if (permDenied) {
		return {
			success: false,
			code: permDenied.code,
			error: permDenied.error,
			documentId: "",
			documentType: canonicalDocType,
			patientId: args.patientId,
			format: args.format,
			printJobId: jobId,
			downloadUrl: "",
			actionDirective: "NONE",
			message: permDenied.message,
		};
	}

	let docId = "";
	try {
		const created = await createGeneratedDocumentInDb(context.organizationId, {
			patientId: args.patientId,
			visitId: args.visitId ?? null,
			kind: targetKind,
			title: targetTitle,
		});
		if (!created?.id) {
			return {
				success: false,
				code: "DOCUMENT_PERSIST_FAILED",
				error: "Сервер не вернул идентификатор сохранённого документа.",
				documentId: "",
				documentType: canonicalDocType,
				patientId: args.patientId,
				format: args.format,
				printJobId: jobId,
				downloadUrl: "",
				actionDirective: "NONE",
				message: "Не удалось сохранить документ в карте пациента. Печать не запускалась — повторите попытку.",
			};
		}
		docId = created.id;
	} catch (docErr) {
		aiLogger.warn("printDocumentTool", "DB write failed for print_document", docErr);
		return {
			success: false,
			code: "DOCUMENT_PERSIST_FAILED",
			error: docErr instanceof Error ? docErr.message : "Ошибка сохранения документа в базе данных.",
			documentId: "",
			documentType: canonicalDocType,
			patientId: args.patientId,
			format: args.format,
			printJobId: jobId,
			downloadUrl: "",
			actionDirective: "NONE",
			message: "Не удалось сохранить документ в базе клиники. Печать не запускалась — проверьте связь и повторите.",
		};
	}

	const downloadUrl = `/api/documents/${docId}/pdf`;
	const actionDirective = isDesktop ? "DESKTOP_PRINT_DISPATCHED" : "TRIGGER_BROWSER_PRINT";
	const message = isDesktop
		? `Документ «${targetTitle}» направлен в очередь печати Windows (${args.printerName || "принтер по умолчанию"}).`
		: `Сформирован документ «${targetTitle}». Готов к печати или скачиванию PDF.`;

	return {
		success: true,
		documentId: docId,
		documentType: canonicalDocType,
		patientId: args.patientId,
		format: args.format,
		printJobId: jobId,
		downloadUrl,
		actionDirective,
		message,
	};
}

export const printDocumentTool: DentalToolEntry<typeof printDocumentSchema> = {
	name: "print_document",
	description: "Печать или экспорт в PDF медицинской карты приёма, информированных согласий и финансовых актов.",
	schema: printDocumentSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition("print_document", "Печать и экспорт в PDF медицинской карты приёма, согласий и финансовых актов.", printDocumentSchema),
	handler: handlePrintDocument,
};
