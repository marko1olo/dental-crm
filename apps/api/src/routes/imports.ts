import {
	type ImportIntakeResponse,
	type ImportPreviewRequest,
	type ImportPreviewResponse,
	type ImportPreviewRow,
	importCommitRequestSchema,
	importCommitResponseSchema,
	importIntakeRequestSchema,
	importIntakeResponseSchema,
	importPreviewRequestSchema,
	importPreviewResponseSchema,
	normalizeDate,
	normalizePhone,
	splitLine,
} from "@dental/shared";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	requireClinicalMutationContext,
	requireClinicalReadContext,
} from "../security/tenantContext.js";
import type { TenantDb } from "../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import { auditEvents, importBatches, patients } from "../db/schema.js";

const headerAliases: Record<
	string,
	keyof Pick<ImportPreviewRow, "fullName" | "phone" | "birthDate" | "notes">
> = {
	fio: "fullName",
	"full name": "fullName",
	fullname: "fullName",
	name: "fullName",
	фио: "fullName",
	пациент: "fullName",
	имя: "fullName",
	клиент: "fullName",
	patient: "fullName",
	"patient name": "fullName",
	наименование: "fullName",
	phone: "phone",
	tel: "phone",
	telephone: "phone",
	mobile: "phone",
	cellphone: "phone",
	whatsapp: "phone",
	телефон: "phone",
	номер: "phone",
	моб: "phone",
	мобильный: "phone",
	контакт: "phone",
	birthdate: "birthDate",
	birthday: "birthDate",
	dob: "birthDate",
	born: "birthDate",
	"дата рождения": "birthDate",
	др: "birthDate",
	"д.р.": "birthDate",
	рождение: "birthDate",
	comment: "notes",
	comments: "notes",
	notes: "notes",
	note: "notes",
	memo: "notes",
	примечание: "notes",
	комментарий: "notes",
	заметка: "notes",
	коммент: "notes",
};

type ImportPayloadSchema<T> = {
	safeParse: (
		value: unknown,
	) => { success: true; data: T } | { success: false };
};

function parseImportPayload<T>(
	schema: ImportPayloadSchema<T>,
	value: unknown,
	message: string,
) {
	const parsed = schema.safeParse(value);
	if (parsed.success) return { ok: true as const, data: parsed.data };
	return {
		ok: false as const,
		response: {
			error: "ImportValidationError",
			message,
		},
	};
}

function detectDelimiter(headerLine: string) {
	const candidates = [";", ",", "\t"];
	return (
		candidates
			.map((delimiter) => ({
				delimiter,
				count: headerLine.split(delimiter).length,
			}))
			.sort((left, right) => right.count - left.count)[0]?.delimiter ?? ";"
	);
}

function normalizeHeader(value: string) {
	return value
		.trim()
		.toLowerCase()
		.replaceAll("_", " ")
		.replaceAll("-", " ")
		.replace(/\s+/g, " ");
}

function escapeCsvCell(value: string | null) {
	if (!value) return "";
	const clean = value.replace(/\s+/g, " ").trim();
	if (!/[;"\n]/.test(clean)) return clean;
	return `"${clean.replaceAll('"', '""')}"`;
}

function hasKnownHeader(line: string) {
	const delimiter = detectDelimiter(line);
	return splitLine(line, delimiter).some(
		(cell) => headerAliases[normalizeHeader(cell)],
	);
}

function extractDateFromText(value: string) {
	return value.match(/\b\d{1,2}[./-]\d{1,2}[./-]\d{4}\b/)?.[0] ?? null;
}

function extractPhoneFromText(value: string) {
	const withPrefix = value.match(
		/(?:\+7|7|8)[\s(.-]*\d{3}[\s). -]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}/,
	);
	const withoutPrefix = value.match(
		/\b\d{3}[\s). -]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}\b/,
	);
	return normalizePhone(withPrefix?.[0] ?? withoutPrefix?.[0] ?? null);
}

function extractNameFromText(
	value: string,
	phone: string | null,
	birthDate: string | null,
) {
	const phoneMatch =
		value.match(
			/(?:\+7|7|8)[\s(.-]*\d{3}[\s). -]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}/,
		) ?? value.match(/\b\d{3}[\s). -]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}\b/);
	const dateMatch = value.match(/\b\d{1,2}[./-]\d{1,2}[./-]\d{4}\b/);
	const commentMatch =
		/комментарий|примечание|жалоба|нужно|надо|боится|первичный|повторный/gi.exec(
			value,
		);
	const cutAt = [phoneMatch?.index, dateMatch?.index, commentMatch?.index]
		.filter((index): index is number => typeof index === "number" && index > 0)
		.sort((left, right) => left - right)[0];
	let cleaned = (typeof cutAt === "number" ? value.slice(0, cutAt) : value)
		.replace(
			/фио|пациент|клиент|телефон|номер|дата рождения|др|д\.р\.|комментарий|примечание/gi,
			" ",
		)
		.replace(/[:=]/g, " ");
	if (phone) cleaned = cleaned.replace(phone, " ");
	const phoneDigits = phone?.replace(/\D/g, "");
	if (phoneDigits) {
		cleaned = cleaned.replace(
			new RegExp(phoneDigits.split("").join("[\\s().-]*")),
			" ",
		);
	}
	if (birthDate) cleaned = cleaned.replace(birthDate, " ");
	cleaned = cleaned
		.replace(/(?:\+?\d[\s().-]*){10,16}/g, " ")
		.replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{4}\b/g, " ");
	const words = cleaned
		.split(/\s+/)
		.map((part) => part.trim())
		.filter((part) => /^[A-Za-zА-Яа-яЁё-]{2,}$/.test(part));
	return words.slice(0, 4).join(" ") || null;
}

function normalizeImportText(input: ImportPreviewRequest) {
	const lines = input.rawText
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	if (!lines.length) return input.rawText;
	if (hasKnownHeader(lines[0] ?? "")) return input.rawText;

	const rows = lines.map((line) => {
		const phone = extractPhoneFromText(line);
		const rawDate = extractDateFromText(line);
		const birthDate = normalizeDate(rawDate);
		const fullName = extractNameFromText(line, phone, rawDate);
		const notes = line;
		return [fullName, phone, birthDate, notes].map(escapeCsvCell).join(";");
	});

	return ["ФИО;Телефон;Дата рождения;Комментарий", ...rows].join("\n");
}

export async function buildPatientImportIntake(
	orgId: string,
	input: ImportPreviewRequest,
	existingTx?: TenantDb,
): Promise<ImportIntakeResponse> {
	const normalizedText = normalizeImportText(input);
	const notes = [
		"Сначала выполняется распознавание полей, затем preview. Запись в базу только после подтверждения.",
		"Поддержаны табличные выгрузки, вставка из Excel, свободный текст, OCR-текст с фото журнала и надиктовка.",
	];
	if (input.sourceKind === "image_ocr") {
		notes.push(
			"Фото журнала должно проходить OCR/vision worker; этот endpoint принимает распознанный текст и нормализует его.",
		);
	}
	if (input.sourceKind === "voice_dictation") {
		notes.push(
			"Диктовка превращается в текст браузером или AI-worker, затем разбирается тем же безопасным preview.",
		);
	}
	const preview = await buildPatientImportPreview(
		orgId,
		{
			...input,
			rawText: normalizedText,
		},
		existingTx,
	);

	return importIntakeResponseSchema.parse({
		sourceName: input.sourceName,
		sourceKind: input.sourceKind,
		normalizedText,
		preview,
		recognitionNotes: notes,
	});
}

function emptyPreview(sourceName: string): ImportPreviewResponse {
	return importPreviewResponseSchema.parse({
		sourceName,
		totalRows: 0,
		readyRows: 0,
		warningRows: 0,
		blockedRows: 0,
		rows: [],
	});
}

export async function buildPatientImportPreview(
	orgId: string,
	input: ImportPreviewRequest,
	executor?: TenantDb,
): Promise<ImportPreviewResponse> {
	const normalizedRawText = normalizeImportText(input);
	const lines = normalizedRawText
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);

	if (lines.length < 2) {
		return emptyPreview(input.sourceName);
	}

	const headerLine = lines[0];
	if (!headerLine) {
		return emptyPreview(input.sourceName);
	}

	const delimiter = detectDelimiter(headerLine);
	const headerCells = splitLine(headerLine, delimiter).map(normalizeHeader);
	const mappedHeaders = headerCells.map(
		(header) => headerAliases[header] ?? null,
	);

	// Предварительно разбираем строки, чтобы искать дубли только по ключам батча под FORCE RLS
	const parsedRows: ImportPreviewRow[] = [];
	const candidatePhoneSuffixes = new Set<string>();
	const candidateNames = new Set<string>();

	for (let index = 0; index < lines.length - 1; index++) {
		const line = lines[index + 1] ?? "";
		const cells = splitLine(line, delimiter);
		const row: ImportPreviewRow = {
			rowNumber: index + 2,
			fullName: null,
			phone: null,
			birthDate: null,
			notes: null,
			status: "ready",
			warnings: [],
		};

		mappedHeaders.forEach((field, cellIndex) => {
			if (!field) return;
			const value = cells[cellIndex]?.trim() || null;
			if (field === "phone") {
				row.phone = normalizePhone(value);
			} else if (field === "birthDate") {
				row.birthDate = normalizeDate(value);
			} else {
				row[field] = value;
			}
		});

		if (row.phone) {
			const digits = row.phone.replace(/\D/g, "");
			if (digits.length >= 7) {
				candidatePhoneSuffixes.add(digits.slice(-10));
			}
		}
		const normalizedName = row.fullName?.trim().toLowerCase();
		if (normalizedName) {
			candidateNames.add(normalizedName);
		}
		parsedRows.push(row);
	}

	const loadKnownKeys = async (tx: TenantDb) => {
		const knownPhones = new Set<string>();
		const knownNames = new Set<string>();
		const phoneList = [...candidatePhoneSuffixes];
		const nameList = [...candidateNames];
		const keyChunkSize = 500;

		for (let i = 0; i < phoneList.length; i += keyChunkSize) {
			const phoneChunk = phoneList.slice(i, i + keyChunkSize);
			const matched = await tx
				.select({ phone: patients.phone })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, orgId),
						inArray(
							sql`right(regexp_replace(coalesce(${patients.phone}, ''), '\\D', '', 'g'), 10)`,
							phoneChunk,
						),
					),
				);
			for (const p of matched) {
				const normalized = normalizePhone(p.phone);
				if (normalized) knownPhones.add(normalized);
			}
		}

		for (let i = 0; i < nameList.length; i += keyChunkSize) {
			const nameChunk = nameList.slice(i, i + keyChunkSize);
			const matched = await tx
				.select({ fullName: patients.fullName })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, orgId),
						inArray(sql`lower(trim(${patients.fullName}))`, nameChunk),
					),
				);
			for (const p of matched) {
				knownNames.add(p.fullName.trim().toLowerCase());
			}
		}

		return { knownPhones, knownNames };
	};

	const { knownPhones, knownNames } = executor
		? await loadKnownKeys(executor)
		: await withTenantReadCtx(orgId, loadKnownKeys);

	const seenFilePhones = new Set<string>();
	const seenFileNames = new Set<string>();

	const rows: ImportPreviewRow[] = [];
	for (const row of parsedRows) {
		if (!row.fullName) {
			row.status = "blocked";
			row.warnings.push("Нет ФИО пациента");
		}

		/**
		 * Отсутствие телефона — предупреждение, а НЕ причина не переносить пациента.
		 */
		if (!row.phone) {
			row.warnings.push(
				"Нет телефона для связи — пациент будет перенесён, напоминания отправлять будет некуда",
			);
		}

		/**
		 * Дедупликация как против уже существующей базы клиники, так и внутри самого загруженного файла.
		 */
		const normalizedRowName = row.fullName?.trim().toLowerCase() ?? "";
		if (row.phone && (knownPhones.has(row.phone) || seenFilePhones.has(row.phone))) {
			row.status = row.status === "blocked" ? "blocked" : "warning";
			row.warnings.push(
				"Возможный дубль по телефону — карточка не будет создана повторно",
			);
		}

		if (normalizedRowName && (knownNames.has(normalizedRowName) || seenFileNames.has(normalizedRowName))) {
			row.status = row.status === "blocked" ? "blocked" : "warning";
			row.warnings.push(
				"Возможный дубль по ФИО — карточка не будет создана повторно",
			);
		}

		if (row.phone) seenFilePhones.add(row.phone);
		if (normalizedRowName) seenFileNames.add(normalizedRowName);

		rows.push(row);
	}

	const response = {
		sourceName: input.sourceName,
		totalRows: rows.length,
		readyRows: rows.filter((row) => row.status === "ready").length,
		warningRows: rows.filter((row) => row.status === "warning").length,
		blockedRows: rows.filter((row) => row.status === "blocked").length,
		rows,
	};

	return importPreviewResponseSchema.parse(response);
}

/**
 * Организация берётся из проверенного токена запроса.
 *
 * БЫЛО во всех трёх обработчиках:
 *
 *     const [org] = await db.select().from(organizations).limit(1);
 *
 * — первая строка таблицы организаций, без всякой связи с тем, кто прислал
 * запрос. На одной клинике в базе это работает и потому не бросается в глаза.
 * Как только клиник становится две, администратор второй клиники загружает
 * выгрузку своих пациентов в базу первой: `limit(1)` без `order by` возвращает
 * то, что отдаст планировщик, а изоляции арендаторов нет вовсе.
 *
 * requireClinicalReadContext/MutationContext возвращают organizationId, извлечённый
 * из подписанного токена, и сами отвечают клиенту при отказе.
 */
export async function registerImportRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/imports/patients/intake",
		permission: { anyOf: ["patients.read", "patients.write", "settings.write"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ tx, organizationId, request, reply }) => {
			const context = await requireClinicalReadContext(
				request,
				reply,
				"patient import intake",
			);
			if (!context) return;

			const parsed = parseImportPayload(
				importIntakeRequestSchema,
				request.body,
				"Импорт пациентов не проверен: передайте текст, таблицу или распознанную диктовку с названием источника.",
			);
			if (!parsed.ok) return reply.code(400).send(parsed.response);
			const input = parsed.data;
			return await buildPatientImportIntake(organizationId, input, tx);
		},
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/imports/patients/preview",
		permission: { anyOf: ["patients.read", "patients.write", "settings.write"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ tx, organizationId, request, reply }) => {
			const context = await requireClinicalReadContext(
				request,
				reply,
				"patient import preview",
			);
			if (!context) return;

			const parsed = parseImportPayload(
				importPreviewRequestSchema,
				request.body,
				"Предпросмотр импорта пациентов не построен: передайте непустой текст или табличную выгрузку до 120000 символов.",
			);
			if (!parsed.ok) return reply.code(400).send(parsed.response);
			const input = parsed.data;
			return await buildPatientImportPreview(organizationId, input, tx);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/imports/patients/commit",
		permission: { anyOf: ["patients.write", "settings.write"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) => {
			const context = await requireClinicalMutationContext(
				request,
				reply,
				"patient import commit",
			);
			if (!context) return;

			const parsed = parseImportPayload(
				importCommitRequestSchema,
				request.body,
				"Импорт пациентов не выполнен: повторно передайте ту же непустую выгрузку перед записью.",
			);
			if (!parsed.ok) return reply.code(400).send(parsed.response);
			const input = parsed.data;
			return await commitPatientImport(organizationId, input, tx);
		},
	});
}

export async function commitPatientImport(
	orgId: string,
	input: ImportPreviewRequest,
	existingTx?: TenantDb,
) {
	const runCommit = async (tx: TenantDb) => {
		const preview = await buildPatientImportPreview(orgId, input, tx);
		const importedPatientIds: string[] = [];
		/**
		 * Импортируются строки со статусом ready. Пациент без телефона теперь
		 * получает ready с предупреждением (см. buildPatientImportPreview), поэтому
		 * он переносится, а не теряется молча. Статус warning остался только за
		 * дублями — их пропуск и есть желаемое поведение.
		 */
		const validRows = preview.rows.filter(
			(row) => row.status === "ready" && row.fullName,
		);

		if (validRows.length > 0) {
			const batchSize = 200;
			for (let offset = 0; offset < validRows.length; offset += batchSize) {
				const chunkRows = validRows.slice(offset, offset + batchSize);
				const patientPayloads = chunkRows.map((row) => ({
					organizationId: orgId,
					fullName: row.fullName ?? "",
					birthDate: row.birthDate,
					phone: row.phone,
					notes: row.notes,
					status: "active" as const,
				}));

				const insertedPatients = await tx
					.insert(patients)
					.values(patientPayloads)
					.returning();
				importedPatientIds.push(...insertedPatients.map((p) => p.id));

				const auditPayloads = insertedPatients.map((inserted, idx) => ({
					organizationId: orgId,
					entityType: "patient" as const,
					entityId: inserted.id,
					action: "patient_imported" as const,
					reason: `Импорт из ${input.sourceName}, строка ${chunkRows[idx]?.rowNumber}.`,
				}));

				await tx.insert(auditEvents).values(auditPayloads);
			}
		}

		const [batch] = await tx
			.insert(importBatches)
			.values({
				organizationId: orgId,
				sourceName: input.sourceName,
				status: "completed",
				totalRows: preview.totalRows,
				importedRows: importedPatientIds.length,
				skippedRows: preview.totalRows - importedPatientIds.length,
				warningRows: preview.warningRows,
				blockedRows: preview.blockedRows,
			})
			.returning();

		if (batch) {
			await tx.insert(auditEvents).values({
				organizationId: orgId,
				entityType: "import_batch",
				entityId: batch.id,
				action: "import_committed",
				reason: `Импортировано ${importedPatientIds.length}, пропущено ${preview.totalRows - importedPatientIds.length}.`,
			});
		}

		return { importedPatientIds, preview };
	};
	const result = existingTx
		? await runCommit(existingTx)
		: await withTenantWriteCtx(orgId, runCommit);

	return importCommitResponseSchema.parse({
		preview: result.preview,
		importedCount: result.importedPatientIds.length,
		skippedCount: result.preview.totalRows - result.importedPatientIds.length,
		importedPatientIds: result.importedPatientIds,
	});
}
