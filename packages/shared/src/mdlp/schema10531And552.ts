import { escapeXml } from "../cda/c14n.js";
import { kopecksToNumericString, parseKopecks } from "../money.js";
import { formatMdlpDocDate } from "./schema10560.js";

export type CanonicalMdlpSchemaCode = "10531" | "531" | "552";

export interface MdlpCanonicalItem {
	readonly sgtin: string;
	readonly gtin?: string | undefined;
	readonly serialNumber?: string | undefined;
	readonly costKopecks?: number | null | undefined;
	readonly vatValueKopecks?: number | null | undefined;
	readonly series?: string | null | undefined;
	readonly lot?: string | null | undefined;
	readonly expirationDate?: string | null | undefined;
	readonly tradeName?: string | null | undefined;
	readonly inn?: string | null | undefined;
}

export interface MdlpCanonicalSchemaParams {
	readonly schemaCode: CanonicalMdlpSchemaCode;
	readonly subjectId: string;
	readonly operationDate?: string | Date | null | undefined;
	readonly docNum: string;
	readonly docDate: string;
	readonly withdrawalType?: 13 | 14 | 15 | 16 | number | undefined;
	readonly withdrawalReasonCode?:
		| "medical_care"
		| "registrar_emergency"
		| "defect"
		| "expired"
		| "damage"
		| undefined;
	readonly registrarDeviceId?: string | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly visitId?: string | null | undefined;
	readonly doctorId?: string | null | undefined;
	readonly notes?: string | null | undefined;
	readonly items: readonly MdlpCanonicalItem[];
}

export interface MdlpCanonicalSchemaDocument {
	readonly schemaCode: CanonicalMdlpSchemaCode;
	readonly actionId: 10531 | 531 | 552;
	readonly subjectId: string;
	readonly operationDate: string;
	readonly docNum: string;
	readonly docDate: string;
	readonly withdrawalType: number;
	readonly totalCostKopecks: number;
	readonly items: readonly MdlpCanonicalItem[];
	readonly xmlContent: string;
	readonly jsonContent: Readonly<Record<string, unknown>>;
}

export function validateMdlpCanonicalSchemaParams(
	params: MdlpCanonicalSchemaParams,
): { isValid: boolean; errors: string[] } {
	const errors: string[] = [];
	if (!params.subjectId || params.subjectId.trim().length === 0) {
		errors.push("Идентификатор субъекта обращения МДЛП (subjectId) обязателен.");
	}
	if (!params.docNum || params.docNum.trim().length === 0) {
		errors.push("Номер первичного документа МДЛП (docNum) обязателен.");
	}
	if (!params.docDate || params.docDate.trim().length === 0) {
		errors.push("Дата первичного документа МДЛП (docDate) обязательна.");
	}
	if (!params.items || params.items.length === 0) {
		errors.push("Список препаратов (items) для схемы МДЛП не может быть пустым.");
	} else {
		for (let idx = 0; idx < params.items.length; idx++) {
			const it = params.items[idx];
			if (!it) continue;
			if (!it.sgtin || it.sgtin.trim().length < 20) {
				errors.push(
					`Позиция #${idx + 1}: некорректный SGTIN "${it.sgtin ?? ""}" (требуется >= 20 символов).`,
				);
			}
			if (
				it.costKopecks != null &&
				(!Number.isInteger(it.costKopecks) || it.costKopecks < 0)
			) {
				errors.push(
					`Позиция #${idx + 1}: стоимость должна быть целым неотрицательным числом копеек.`,
				);
			}
		}
	}
	return { isValid: errors.length === 0, errors };
}

/**
 * Генерирует официальный XML-документ ЦРПТ МДЛП по схемам:
 * - 10531: штатное выбытие для медпомощи через аппаратный Регистратор выбытия (РВ)
 * - 531: аварийное ручное выбытие при недоступности РВ (УКЭП)
 * - 552: вывод из оборота по причине боя/брака/истечения срока годности (withdrawal_type = 13)
 */
export function generateMdlpCanonicalSchemaPayload(
	params: MdlpCanonicalSchemaParams,
	options: { version?: "1.37" | "1.38" | string | undefined } = {},
): MdlpCanonicalSchemaDocument {
	const validation = validateMdlpCanonicalSchemaParams(params);
	if (!validation.isValid) {
		throw new Error(
			`Ошибка формирования схемы МДЛП ${params.schemaCode}: ${validation.errors.join("; ")}`,
		);
	}

	const opDate =
		params.operationDate instanceof Date
			? params.operationDate.toISOString()
			: typeof params.operationDate === "string" && params.operationDate
				? params.operationDate
				: new Date().toISOString();

	const schemaVersion = options.version ?? "1.38";
	const formattedDocDate = formatMdlpDocDate(params.docDate);
	const actionId: 10531 | 531 | 552 =
		params.schemaCode === "531"
			? 531
			: params.schemaCode === "552"
				? 552
				: 10531;
	const withdrawalType =
		params.withdrawalType ?? (actionId === 552 ? 13 : 1);

	let totalCostKopecks = 0;
	const sgtinTags = params.items
		.map((it) => {
			const costKop =
				it.costKopecks != null ? Math.max(0, Math.round(it.costKopecks)) : null;
			if (costKop != null) totalCostKopecks += costKop;
			const costTag =
				costKop != null
					? `\n        <cost>${kopecksToNumericString(costKop)}</cost>`
					: "";
			const vatKop =
				it.vatValueKopecks != null
					? Math.max(0, Math.round(it.vatValueKopecks))
					: null;
			const vatTag =
				vatKop != null
					? `\n        <vat_value>${kopecksToNumericString(vatKop)}</vat_value>`
					: "";
			return `      <union>\n        <sgtin>${escapeXml(it.sgtin)}</sgtin>${costTag}${vatTag}\n      </union>`;
		})
		.join("\n");

	const rootTag =
		actionId === 552
			? "withdrawal"
			: actionId === 531
				? "health_care_emergency_withdrawal"
				: "health_care_withdrawal";

	const extraTag =
		actionId === 552
			? `\n    <withdrawal_type>${withdrawalType}</withdrawal_type>`
			: actionId === 10531 && params.registrarDeviceId
				? `\n    <registrar_id>${escapeXml(params.registrarDeviceId)}</registrar_id>`
				: "";

	const xmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<documents version="${escapeXml(schemaVersion)}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <${rootTag} action_id="${actionId}">
    <subject_id>${escapeXml(params.subjectId)}</subject_id>
    <operation_date>${escapeXml(opDate)}</operation_date>
    <doc_num>${escapeXml(params.docNum)}</doc_num>
    <doc_date>${escapeXml(formattedDocDate)}</doc_date>${extraTag}
    <order_details>
${sgtinTags}
    </order_details>
  </${rootTag}>
</documents>`;

	const jsonContent: Record<string, unknown> = {
		action_id: actionId,
		schema_code: params.schemaCode,
		subject_id: params.subjectId,
		operation_date: opDate,
		doc_num: params.docNum,
		doc_date: formattedDocDate,
		withdrawal_type: withdrawalType,
		withdrawal_reason_code: params.withdrawalReasonCode ?? null,
		registrar_device_id: params.registrarDeviceId ?? null,
		patient_id: params.patientId ?? null,
		visit_id: params.visitId ?? null,
		doctor_id: params.doctorId ?? null,
		notes: params.notes ?? null,
		total_cost_kopecks: totalCostKopecks,
		order_details: params.items.map((it) => {
			const costKop =
				it.costKopecks != null ? Math.max(0, Math.round(it.costKopecks)) : null;
			return {
				sgtin: it.sgtin,
				gtin: it.gtin ?? it.sgtin.slice(0, 14),
				serial_number: it.serialNumber ?? it.sgtin.slice(14),
				series: it.series ?? null,
				lot: it.lot ?? null,
				cost_kopecks: costKop,
				cost: costKop != null ? kopecksToNumericString(costKop) : null,
				trade_name: it.tradeName ?? null,
				inn: it.inn ?? null,
			};
		}),
	};

	return {
		schemaCode: params.schemaCode,
		actionId,
		subjectId: params.subjectId,
		operationDate: opDate,
		docNum: params.docNum,
		docDate: formattedDocDate,
		withdrawalType,
		totalCostKopecks,
		items: params.items,
		xmlContent,
		jsonContent,
	};
}

export function safeParseMdlpCanonicalSchemaXml(xml: unknown):
	| { success: true; schemaCode: CanonicalMdlpSchemaCode; sgtins: string[] }
	| { success: false; errors: string[] } {
	if (!xml || typeof xml !== "string") {
		return { success: false, errors: ["Пустой XML-документ МДЛП."] };
	}
	const actionMatch = /action_id="(10531|531|552)"/.exec(xml);
	const rawCode = actionMatch?.[1];
	const schemaCode: CanonicalMdlpSchemaCode | null =
		rawCode === "10531" || rawCode === "531" || rawCode === "552" ? rawCode : null;
	if (!schemaCode) {
		return {
			success: false,
			errors: ["XML не содержит допустимый action_id (10531, 531 или 552)."],
		};
	}
	const sgtins: string[] = [];
	const re = /<sgtin>([^<]+)<\/sgtin>/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(xml)) !== null) {
		if (m[1]?.trim()) {
			sgtins.push(m[1].trim());
		}
	}
	if (sgtins.length === 0) {
		return { success: false, errors: ["В XML отсутствуют коды <sgtin>."] };
	}
	if (schemaCode === "552" && !/<withdrawal_type>13<\/withdrawal_type>/.test(xml)) {
		return {
			success: false,
			errors: ["Схема 552 (бой/брак/просрочка) обязана содержать <withdrawal_type>13</withdrawal_type>."],
		};
	}
	return { success: true, schemaCode, sgtins };
}

export function kopecksFromOptionalCost(
	costKopecks: number | null | undefined,
	costRubFallback?: number | null | undefined,
): number | null {
	if (typeof costKopecks === "number" && Number.isFinite(costKopecks)) {
		return Math.max(0, Math.round(costKopecks));
	}
	if (typeof costRubFallback === "number" && Number.isFinite(costRubFallback)) {
		return Math.max(0, parseKopecks(costRubFallback));
	}
	return null;
}
