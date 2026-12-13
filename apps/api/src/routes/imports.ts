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
import { and, eq, inArray, sql } from "drizzle-orm";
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
import {
	PATIENT_HEADER_FIELD_ALIASES,
	buildDryRunReconciliationPdfBuffer,
	buildTrojanAuditPdfBuffer,
	buildTrojanRevenueAuditFromSanitized,
	detectTextDelimiter,
	normalizePatientImportText,
	normalizeTextHeader,
	runTortureSanitizationAndReconcile,
	sanitizeDateValue,
	sanitizePhoneValue,
	serializeDryRunReconciliationJson,
	serializeTrojanRevenueAuditJson,
	tortureImportRequestSchema,
} from "../services/imports/index.js";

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

export async function buildPatientImportIntake(
	orgId: string,
	input: ImportPreviewRequest,
	existingTx?: TenantDb,
): Promise<ImportIntakeResponse> {
	const normalizedText = normalizePatientImportText(input.rawText);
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
	const normalizedRawText = normalizePatientImportText(input.rawText);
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

	const delimiter = detectTextDelimiter(headerLine);
	const headerCells = splitLine(headerLine, delimiter).map(normalizeTextHeader);
	const mappedHeaders = headerCells.map(
		(header) => PATIENT_HEADER_FIELD_ALIASES[header] ?? null,
	);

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
				row.phone = sanitizePhoneValue(value).primaryPhone ?? normalizePhone(value);
			} else if (field === "birthDate") {
				row.birthDate = sanitizeDateValue(value, { rejectFuture: true }).dateIso ?? normalizeDate(value);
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
		if (!row.phone) {
			row.warnings.push(
				"Нет телефона для связи — пациент будет перенесён, напоминания отправлять будет некуда",
			);
		}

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

	return importPreviewResponseSchema.parse({
		sourceName: input.sourceName,
		totalRows: rows.length,
		readyRows: rows.filter((row) => row.status === "ready").length,
		warningRows: rows.filter((row) => row.status === "warning").length,
		blockedRows: rows.filter((row) => row.status === "blocked").length,
		rows,
	});
}

export async function registerImportRoutes(app: FastifyInstance) {
	const importAuthOptions = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
	} as const;

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/imports/patients/intake",
		permission: { anyOf: ["patients.read", "patients.write", "settings.write"] },
		authOptions: importAuthOptions,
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
			return await buildPatientImportIntake(organizationId, parsed.data, tx);
		},
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/imports/patients/preview",
		permission: { anyOf: ["patients.read", "patients.write", "settings.write"] },
		authOptions: importAuthOptions,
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
			return await buildPatientImportPreview(organizationId, parsed.data, tx);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/imports/patients/commit",
		permission: { anyOf: ["patients.write", "settings.write"] },
		authOptions: importAuthOptions,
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
			return await commitPatientImport(organizationId, parsed.data, tx);
		},
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/imports/torture/dry-run",
		permission: { anyOf: ["patients.read", "patients.write", "settings.write"] },
		authOptions: importAuthOptions,
		bodySchema: tortureImportRequestSchema,
		validationErrorCode: "ImportTortureValidationError",
		validationErrorMessage: "Некорректные параметры сухого прогона миграции.",
		handler: async ({ organizationId, body, request }) => {
			const { sanitized, reconciliation } = await runTortureSanitizationAndReconcile(body);
			const trojanAudit = buildTrojanRevenueAuditFromSanitized({
				clinicName: body.clinicName,
				sourceSystem: body.sourceSystem,
				clinicTimezone: body.clinicTimezone,
				referenceDateIso: body.referenceDateIso,
				sanitized,
			});
			if (!reconciliation.canApproveCutover) {
				request.log.warn(
					{
						organizationId,
						deltaAdvancesKopecks: reconciliation.deltaAdvancesKopecks.toString(),
						deltaDebtsKopecks: reconciliation.deltaDebtsKopecks.toString(),
					},
					"Dry-run reconciliation detected money delta; cutover blocked",
				);
			}
			return {
				ok: true,
				organizationId,
				sanitization: {
					sourceName: sanitized.report.sourceName,
					detectedEncoding: sanitized.report.detectedEncoding,
					encodingConfidence: sanitized.report.encodingConfidence,
					totalInputPatients: sanitized.report.totalInputPatients,
					sanitizedPatientsCount: sanitized.report.sanitizedPatientsCount,
					quarantinedPatientsCount: sanitized.report.quarantinedPatientsCount,
					duplicatesMergedCount: sanitized.report.duplicatesMergedCount,
					countsByHazard: sanitized.report.countsByHazard,
					warningsCount: sanitized.report.warnings.length,
					warnings: sanitized.report.warnings.slice(0, 50),
				},
				reconciliation: serializeDryRunReconciliationJson(reconciliation),
				trojanAudit: serializeTrojanRevenueAuditJson(trojanAudit),
			};
		},
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/imports/torture/reconciliation.pdf",
		permission: { anyOf: ["patients.read", "patients.write", "settings.write"] },
		authOptions: importAuthOptions,
		bodySchema: tortureImportRequestSchema,
		validationErrorCode: "ImportTortureValidationError",
		validationErrorMessage: "Некорректные параметры генерации Акта Сверки.",
		handler: async ({ body, reply }) => {
			const { reconciliation } = await runTortureSanitizationAndReconcile(body);
			const pdfBuffer = buildDryRunReconciliationPdfBuffer(reconciliation);
			return reply
				.header("Content-Type", "application/pdf")
				.header("Content-Disposition", 'attachment; filename="dente-reconciliation-act.pdf"')
				.send(pdfBuffer);
		},
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/imports/torture/revenue-audit.pdf",
		permission: { anyOf: ["patients.read", "patients.write", "settings.write"] },
		authOptions: importAuthOptions,
		bodySchema: tortureImportRequestSchema,
		validationErrorCode: "ImportTortureValidationError",
		validationErrorMessage: "Некорректные параметры генерации аудита выручки.",
		handler: async ({ body, reply }) => {
			const { sanitized } = await runTortureSanitizationAndReconcile(body);
			const trojanAudit = buildTrojanRevenueAuditFromSanitized({
				clinicName: body.clinicName,
				sourceSystem: body.sourceSystem,
				clinicTimezone: body.clinicTimezone,
				referenceDateIso: body.referenceDateIso,
				sanitized,
			});
			const pdfBuffer = buildTrojanAuditPdfBuffer(trojanAudit);
			return reply
				.header("Content-Type", "application/pdf")
				.header("Content-Disposition", 'attachment; filename="dente-trojan-revenue-audit.pdf"')
				.send(pdfBuffer);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/imports/torture/commit",
		permission: { anyOf: ["patients.write", "settings.write"] },
		authOptions: importAuthOptions,
		idempotency: "optional_header",
		bodySchema: tortureImportRequestSchema,
		validationErrorCode: "ImportTortureValidationError",
		validationErrorMessage: "Некорректные данные для фиксации миграции.",
		handler: async ({ tx, organizationId, body, request, reply }) => {
			const { sanitized, reconciliation } = await runTortureSanitizationAndReconcile(body);
			if (!reconciliation.canApproveCutover) {
				request.log.warn(
					{ organizationId, blockers: reconciliation.blockers },
					"Torture migration commit blocked by reconciliation gate",
				);
				return reply.code(409).send({
					error: "CUTOVER_RECONCILIATION_BLOCKED",
					message: "Переключение заблокировано: Акт Сверки выявил расхождение сумм авансов или долгов.",
					reconciliation: serializeDryRunReconciliationJson(reconciliation),
				});
			}

			const readyPatients = sanitized.patients.filter(
				(p) => !p.quarantined && p.fullName !== "Не указано",
			);
			const importedPatientIds: string[] = [];
			const batchSize = 200;
			for (let offset = 0; offset < readyPatients.length; offset += batchSize) {
				const chunk = readyPatients.slice(offset, offset + batchSize);
				const payloads = chunk.map((p) => ({
					organizationId,
					fullName: p.fullName,
					birthDate: p.birthDate,
					phone: p.phone,
					email: p.email,
					notes: p.notes,
					status: "active" as const,
				}));
				const inserted = await tx.insert(patients).values(payloads).returning();
				importedPatientIds.push(...inserted.map((row) => row.id));
			}

			const [batch] = await tx
				.insert(importBatches)
				.values({
					organizationId,
					sourceName: body.sourceName,
					status: "completed",
					totalRows: sanitized.report.totalInputPatients,
					importedRows: importedPatientIds.length,
					skippedRows: sanitized.report.totalInputPatients - importedPatientIds.length,
					warningRows: sanitized.report.warnings.length,
					blockedRows: sanitized.report.quarantinedPatientsCount,
				})
				.returning();

			if (batch) {
				await tx.insert(auditEvents).values({
					organizationId,
					entityType: "import_batch",
					entityId: batch.id,
					action: "torture_import_committed",
					reason: `Санированный перенос (${body.sourceName}): перенесено ${importedPatientIds.length}, объединено дублей ${sanitized.report.duplicatesMergedCount}, дельта 0,00 руб.`,
				});
			}

			return {
				ok: true,
				importedCount: importedPatientIds.length,
				duplicatesMergedCount: sanitized.report.duplicatesMergedCount,
				reconciliation: serializeDryRunReconciliationJson(reconciliation),
			};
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
