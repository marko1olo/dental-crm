import { z } from "zod";

function readOptionalText(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
	for (const key of keys) {
		const candidate = record[key];
		if (typeof candidate === "string" && candidate.trim().length > 0) {
			return candidate;
		}
	}
	return undefined;
}

function readOptionalTooth(record: Record<string, unknown>, keys: readonly string[]): string | number | undefined {
	for (const key of keys) {
		const candidate = record[key];
		if (typeof candidate === "string" || typeof candidate === "number") {
			return candidate;
		}
	}
	return undefined;
}

export const warrantyCertificateItemSchema = z
	.preprocess((val) => {
		if (typeof val === "object" && val !== null && !Array.isArray(val)) {
			const obj: Record<string, unknown> = Object.fromEntries(Object.entries(val));
			const title =
				readOptionalText(obj, ["clinicalWorkTitle", "name", "restorationType"]) ??
				"Стоматологическая работа";
			if (!obj.name) obj.name = title;
			if (!obj.clinicalWorkTitle) obj.clinicalWorkTitle = title;
			const tooth = readOptionalTooth(obj, ["toothNumber", "tooth"]);
			if (!obj.toothNumber && tooth !== undefined) obj.toothNumber = tooth;
			if (!obj.tooth && tooth !== undefined) obj.tooth = tooth;
			const material = readOptionalText(obj, ["material", "materialName"]);
			if (!obj.material && material) obj.material = material;
			if (!obj.materialName && material) obj.materialName = material;
			const shade = readOptionalText(obj, ["color", "shade", "vitaShade"]);
			if (!obj.color && shade) obj.color = shade;
			if (!obj.shade && shade) obj.shade = shade;
			const lot = readOptionalText(obj, ["lot", "lotNumber", "batchCode"]);
			if (!obj.lot && lot) obj.lot = lot;
			return obj;
		}
		return val;
	}, z.object({
		id: z.string().optional(),
		name: z.string().optional(),
		clinicalWorkTitle: z.string().optional(),
		category: z.string().optional(),
		toothNumber: z.union([z.number().int(), z.string()]).optional(),
		tooth: z.union([z.number().int(), z.string()]).optional(),
		surface: z.string().optional(),
		material: z.string().nullable().optional(),
		materialName: z.string().nullable().optional(),
		color: z.string().nullable().optional(),
		shade: z.string().nullable().optional(),
		vitaShade: z.string().nullable().optional(),
		shadeStump: z.string().nullable().optional(),
		lot: z.string().optional(),
		lotNumber: z.string().optional(),
		batchCode: z.string().optional(),
		restorationType: z.string().optional(),
		laboratoryName: z.string().optional(),
		cementationProtocol: z.string().nullable().optional(),
		warrantyMonths: z.number().int().nonnegative().optional(),
		serviceLifeMonths: z.number().int().nonnegative().optional(),
		notes: z.string().optional(),
	}).passthrough());

export type WarrantyCertificateItem = z.infer<typeof warrantyCertificateItemSchema>;

export const createCertificateBodySchema = z.object({
	patientId: z.string().uuid("Некорректный ID пациента"),
	visitId: z.string().uuid().optional().nullable(),
	// F41 (R21): валидация номера ДО записи в БД — строго ограниченный алфавит
	// (буквы/цифры/дефис/точка/слэш/№/скобки/#/пробел), иначе произвольная строка
	// клиента попадает в warrantyCertificates и public_route_index.
	certificateNumber: z
		.string()
		.trim()
		.min(3)
		.max(64)
		.regex(/^[\p{L}\p{N}][\p{L}\p{N} \-./№()#]*$/u, "Недопустимые символы в номере сертификата"),
	status: z.enum(["active", "conditional", "voided"]).default("active"),
	items: z.array(warrantyCertificateItemSchema).min(1, "Требуется хотя бы одна позиция в паспорте"),
	warrantyMonths: z.number().int().positive("Срок гарантии должен быть положительным"),
	serviceLifeMonths: z.number().int().positive("Срок службы должен быть положительным"),
	issuedAt: z.string().optional().nullable(),
	expiresAt: z.string().optional().nullable(),
	nextRecallDate: z.string().optional().nullable(),
	integritySha256: z.string().trim().min(16, "Некорректный хеш целостности"),
	notes: z.string().trim().max(2000).optional().nullable(),
}).strict();

export type CreateCertificateBody = z.infer<typeof createCertificateBodySchema>;
