/**
 * apps/api/src/routes/migrationRoutes/expressImportRoutes.ts
 *
 * Express data import routes with Two-Phase Confirmation Guard (Preview vs Commit).
 * Strict tenant isolation by organizationId and transactional idempotency_keys.
 */

import { createHash, randomUUID } from "node:crypto";
import { formatKopecksRu, normalizePhone } from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { auditEvents, patients, serviceCatalogItems } from "../../db/schema.js";
import { idempotencyKeys } from "../../db/schema/idempotency.js";
import {
	hasEncodingDamage,
	normalizeDecodedText,
} from "../../migration/encoding.js";
import { normalizeMoneyValue } from "../../migration/normalizers/financialAndClinicalNormalizers.js";
import { parseDelimited } from "../../migration/parsers/delimited.js";
import {
	extractIdempotencyKey,
	isValidUuid,
} from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";

const MIGRATION_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const MAX_EXPRESS_IMPORT_ROWS = 5_000;
const MAX_EXPRESS_IMPORT_RAW_TEXT_CHARS = 2_000_000;

export const expressImportBodySchema = z
	.object({
		phase: z.enum(["preview", "commit"]).optional(),
		confirm: z.boolean().optional(),
		dryRun: z.boolean().optional(),
		entityKind: z.enum(["patients", "price_list"]).optional(),
		sourceName: z.string().max(240).optional(),
		rawText: z.string().max(MAX_EXPRESS_IMPORT_RAW_TEXT_CHARS).optional(),
		rows: z.array(z.record(z.string(), z.unknown())).max(MAX_EXPRESS_IMPORT_ROWS).optional(),
	})
	.strict();

export type ExpressImportBody = z.infer<typeof expressImportBodySchema>;

function normalizePatientPhone(raw: string | null | undefined): string {
	return normalizePhone(raw) ?? "";
}

function normalizeNameKey(raw: string | null | undefined): string {
	if (!raw) return "";
	return raw
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/[^\p{L}\s]/gu, " ")
		.split(/\s+/)
		.filter(Boolean)
		.sort()
		.join(" ");
}

function normalizeBirthDate(raw: string | null | undefined): string {
	return (raw ?? "").trim();
}

interface KnownPatientIdentity {
	readonly nameKey: string;
	readonly birthDate: string;
}

function isDuplicatePatientIdentity(
	phone: string,
	nameKey: string,
	birthDate: string,
	byPhone: ReadonlyMap<string, KnownPatientIdentity[]>,
	byNameBirth: ReadonlySet<string>,
): boolean {
	if (nameKey && birthDate && byNameBirth.has(`${nameKey}|${birthDate}`)) {
		return true;
	}
	if (!phone) return false;
	const existing = byPhone.get(phone);
	if (!existing || existing.length === 0) return false;
	// Общий семейный телефон: не схлопываем разных людей (мама + ребёнок с разными ФИО / датами рождения).
	return existing.some((entry) => {
		if (birthDate && entry.birthDate && birthDate !== entry.birthDate) {
			return false;
		}
		if (nameKey && entry.nameKey) {
			return nameKey === entry.nameKey;
		}
		return !nameKey && !entry.nameKey;
	});
}

function rememberPatientIdentity(
	phone: string,
	nameKey: string,
	birthDate: string,
	byPhone: Map<string, KnownPatientIdentity[]>,
	byNameBirth: Set<string>,
): void {
	if (nameKey && birthDate) {
		byNameBirth.add(`${nameKey}|${birthDate}`);
	}
	if (phone) {
		const bucket = byPhone.get(phone);
		const item: KnownPatientIdentity = { nameKey, birthDate };
		if (bucket) bucket.push(item);
		else byPhone.set(phone, [item]);
	}
}

function hasEncodingDamageInValue(value: unknown, depth = 0): boolean {
	if (depth > 8) return false;
	if (typeof value === "string") {
		return hasEncodingDamage(value);
	}
	if (Array.isArray(value)) {
		return value.some((item) => hasEncodingDamageInValue(item, depth + 1));
	}
	if (typeof value === "object" && value !== null) {
		for (const [k, v] of Object.entries(value)) {
			if (hasEncodingDamage(k) || hasEncodingDamageInValue(v, depth + 1)) {
				return true;
			}
		}
	}
	return false;
}

export async function registerExpressImportRoutes(app: FastifyInstance) {
	/**
	 * Экспресс-импорт данных с 2-фазным барьером подтверждения (Two-Phase Guard):
	 * Phase 1: preview / dry_run — анализ колонок (ФИО, Телефон, Баланс), детекция дублей, превью строк.
	 * Phase 2: commit — транзакционная запись в PostgreSQL 18 с idempotency_keys и изоляцией по organizationId.
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/migration/import",
		permission: "settings.write",
		authOptions: MIGRATION_AUTH_OPTIONS,
		handler: async ({ organizationId, runWriteTx, request, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({
					error: "AuthRequired",
					message: "Требуется контекст клиники.",
				});
			}

			const parseResult = expressImportBodySchema.safeParse(request.body ?? {});
			if (!parseResult.success) {
				return reply.code(400).send({
					error: "MigrationValidationError",
					message: "Некорректные параметры тела запроса импорта данных.",
					details: parseResult.error.errors,
				});
			}
			const body = parseResult.data;

			const phase =
				body.phase === "commit" &&
				body.dryRun !== true &&
				(body.confirm === true || body.dryRun === false)
					? "commit"
					: "preview";
			const entityKind =
				body.entityKind === "price_list" ? "price_list" : "patients";
			const sourceName =
				typeof body.sourceName === "string"
					? body.sourceName
					: "express_import.csv";

			let rawRows: Array<Record<string, unknown>> = [];
			if (Array.isArray(body.rows) && body.rows.length > 0) {
				if (hasEncodingDamageInValue(body.rows)) {
					return reply.code(422).send({
						error: "MigrationEncodingError",
						message:
							"В переданных строках повреждена кодировка (нечитаемые символы). Сохраните выгрузку в UTF-8 или Windows-1251 и загрузите снова.",
					});
				}
				rawRows = body.rows;
			} else if (
				typeof body.rawText === "string" &&
				body.rawText.trim().length > 0
			) {
				const cleanRawText = normalizeDecodedText(body.rawText);
				if (hasEncodingDamage(cleanRawText)) {
					return reply.code(422).send({
						error: "MigrationEncodingError",
						message:
							"В файле повреждена кодировка (нечитаемые символы). Сохраните выгрузку в UTF-8 или Windows-1251 и загрузите снова.",
					});
				}
				const delimited = parseDelimited(cleanRawText);
				if (delimited.rows.length > 0) {
					let headers = delimited.columns;
					let dataRows = delimited.rows;
					if (!delimited.hasHeader && delimited.rows.length >= 2) {
						const firstCandidate = delimited.rows[0] ?? [];
						const looksLikeExpressHeader = firstCandidate.some((cell) =>
							/ф.?и.?о|имя|пациент|клиент|тел|phone|баланс|код|услуга|цена|title|name/i.test(
								cell.trim(),
							),
						);
						if (looksLikeExpressHeader) {
							headers = firstCandidate.map((h, idx) => h.trim() || `col_${idx}`);
							dataRows = delimited.rows.slice(1);
						}
					}
					if (dataRows.length > MAX_EXPRESS_IMPORT_ROWS) {
						return reply.code(400).send({
							error: "MigrationValidationError",
							message: `Экспресс-импорт принимает не более ${MAX_EXPRESS_IMPORT_ROWS} строк за раз. Для больших файлов используйте потоковую загрузку.`,
						});
					}
					for (const parts of dataRows) {
						const row: Record<string, string> = {};
						for (let j = 0; j < headers.length; j++) {
							row[headers[j] || `col_${j}`] = (parts[j] ?? "").trim();
						}
						rawRows.push(row);
					}
				}
			}

			if (rawRows.length === 0) {
				return reply.code(400).send({
					error: "MigrationValidationError",
					message:
						"Не переданы данные для разбора и переноса. Загрузите файл CSV/Excel или передайте строки.",
				});
			}

			const firstRow = rawRows[0] || {};
			const keys = Object.keys(firstRow);
			const detectedColumns: Array<{
				key: string;
				label: string;
				field: string;
			}> = [];

			for (const k of keys) {
				const lower = k.toLowerCase();
				if (
					/ф.?и.?о|имя|пациент|клиент|пациентка|фамилия|full.*name|name/i.test(
						lower,
					)
				) {
					detectedColumns.push({ key: k, label: "ФИО", field: "fullName" });
				} else if (/тел|phone|mobile|сот|контакт/i.test(lower)) {
					detectedColumns.push({ key: k, label: "Телефон", field: "phone" });
				} else if (/рожд|д\.?р|birth|dob/i.test(lower)) {
					detectedColumns.push({
						key: k,
						label: "Дата рождения",
						field: "birthDate",
					});
				} else if (/баланс|долг|депозит|balance|debt|аванс/i.test(lower)) {
					detectedColumns.push({
						key: k,
						label: "Баланс/Депозит",
						field: "balanceRub",
					});
				} else if (/код|артикул|номенклатур|code|sku/i.test(lower)) {
					detectedColumns.push({
						key: k,
						label: "Код/Артикул",
						field: "code",
					});
				} else if (
					/наименование|услуга|процедура|название|title|service/i.test(lower)
				) {
					detectedColumns.push({
						key: k,
						label: "Наименование",
						field: "title",
					});
				} else if (/цена|стоимость|тариф|price|cost|base_price/i.test(lower)) {
					detectedColumns.push({
						key: k,
						label: "Цена (руб)",
						field: "priceRub",
					});
				} else {
					detectedColumns.push({ key: k, label: k, field: "note" });
				}
			}

			const nameKey = detectedColumns.find((c) => c.field === "fullName")?.key ?? "";
			const phoneKey = detectedColumns.find((c) => c.field === "phone")?.key ?? "";
			const birthKey = detectedColumns.find((c) => c.field === "birthDate")?.key ?? "";

			const seenByPhone = new Map<string, KnownPatientIdentity[]>();
			const seenNameBirthKeys = new Set<string>();
			let duplicatesCount = 0;
			for (const r of rawRows) {
				const nameVal = String(r[nameKey] ?? "").trim();
				const nameNormKey = normalizeNameKey(nameVal);
				const phoneVal = normalizePatientPhone(String(r[phoneKey] ?? ""));
				const birthVal = normalizeBirthDate(String(r[birthKey] ?? ""));

				if (
					isDuplicatePatientIdentity(
						phoneVal,
						nameNormKey,
						birthVal,
						seenByPhone,
						seenNameBirthKeys,
					)
				) {
					duplicatesCount++;
				} else {
					rememberPatientIdentity(
						phoneVal,
						nameNormKey,
						birthVal,
						seenByPhone,
						seenNameBirthKeys,
					);
				}
			}

			if (phase === "preview") {
				return {
					success: true,
					phase: "preview",
					sourceName,
					entityKind,
					totalRows: rawRows.length,
					detectedColumns,
					duplicatesCount,
					sampleRows: rawRows.slice(0, 5),
					message: `Распознано ${rawRows.length} записей из «${sourceName}». Выявлено возможных дублей: ${duplicatesCount}. Подтвердите импорт для переноса в базу.`,
				};
			}

			const idempotencyKey = extractIdempotencyKey(request);
			if (!idempotencyKey || !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						"Для фазы фиксации импорта (commit) обязателен валидный заголовок Idempotency-Key (UUID/UUIDv7).",
				});
			}
			reply.header("Idempotency-Key", idempotencyKey);
			const managedByPlugin = Boolean(request._idempotencyContext?.useDatabase);
			const payloadHash = createHash("sha256")
				.update(JSON.stringify(body))
				.digest("hex");

			const outcome = await runWriteTx(async (tx) => {
				if (!managedByPlugin) {
					const insertedKeys = await tx
						.insert(idempotencyKeys)
						.values({
							clinicId: organizationId,
							key: idempotencyKey,
							status: "in_flight",
							payloadHash,
						})
						.onConflictDoNothing({
							target: [idempotencyKeys.clinicId, idempotencyKeys.key],
						})
						.returning({ key: idempotencyKeys.key });

					if (insertedKeys.length === 0) {
						const [existingKey] = await tx
							.select()
							.from(idempotencyKeys)
							.where(
								and(
									eq(idempotencyKeys.clinicId, organizationId),
									eq(idempotencyKeys.key, idempotencyKey),
								),
							)
							.orderBy(asc(idempotencyKeys.id))
							.for("update")
							.limit(1);

						if (existingKey && existingKey.status === "completed" && existingKey.responseBody) {
							if (existingKey.payloadHash && existingKey.payloadHash !== payloadHash) {
								return { kind: "conflict" as const };
							}
							return {
								kind: "replay" as const,
								statusCode: existingKey.responseCode,
								body: existingKey.responseBody,
							};
						}
						if (existingKey && existingKey.status === "in_flight") {
							return { kind: "in_flight" as const };
						}
						if (!existingKey) {
							await tx.insert(idempotencyKeys).values({
								clinicId: organizationId,
								key: idempotencyKey,
								status: "in_flight",
								payloadHash,
							});
						}
					}
				}

				let importedRows = 0;
				let skippedDuplicatesCount = 0;
				const rowWarnings: Array<{ rowIndex: number; field: string; rawValue: string; message: string }> = [];

				if (entityKind === "patients") {
					const nameCol = detectedColumns.find((c) => c.field === "fullName")?.key;
					const phoneCol = detectedColumns.find((c) => c.field === "phone")?.key;
					const birthCol = detectedColumns.find((c) => c.field === "birthDate")?.key;
					const balanceCol = detectedColumns.find((c) => c.field === "balanceRub")?.key;

					const batchAuditId = randomUUID();
					const existingPatients = await tx
						.select({
							fullName: patients.fullName,
							phone: patients.phone,
							birthDate: patients.birthDate,
						})
						.from(patients)
						.where(eq(patients.organizationId, organizationId));

					const knownByPhone = new Map<string, KnownPatientIdentity[]>();
					const knownNameBirthKeys = new Set<string>();
					for (const p of existingPatients) {
						rememberPatientIdentity(
							normalizePatientPhone(p.phone),
							normalizeNameKey(p.fullName),
							normalizeBirthDate(p.birthDate),
							knownByPhone,
							knownNameBirthKeys,
						);
					}

					const patientRowsToInsert: Array<
						typeof patients.$inferInsert & { id: string }
					> = [];
					for (let idx = 0; idx < rawRows.length; idx++) {
						const r = rawRows[idx] ?? {};
						const fullName = (nameCol ? String(r[nameCol] ?? "") : "").trim();
						const rawPhone = phoneCol ? String(r[phoneCol] ?? "").trim() : "";
						const normPhone = normalizePatientPhone(rawPhone);
						if (!fullName) {
							rowWarnings.push({
								rowIndex: idx + 1,
								field: "fullName",
								rawValue: rawPhone,
								message: "Не указано ФИО пациента — строка не перенесена.",
							});
							continue;
						}
						const nameNormKey = normalizeNameKey(fullName);
						const birthDate = birthCol ? String(r[birthCol] ?? "").trim() : "";

						if (
							isDuplicatePatientIdentity(
								normPhone,
								nameNormKey,
								normalizeBirthDate(birthDate),
								knownByPhone,
								knownNameBirthKeys,
							)
						) {
							skippedDuplicatesCount++;
							continue;
						}

						const rawBal = balanceCol ? String(r[balanceCol] ?? "").trim() : "";
						let parsedBalanceKop: bigint | null = null;
						if (rawBal) {
							const parsedMoney = normalizeMoneyValue(rawBal);
							if (parsedMoney.value === null) {
								if (parsedMoney.issue !== null) {
									request.log.warn(
										{ rawBal, fullName, rowIndex: idx + 1, issue: parsedMoney.issue },
										"expressImport failed to parse patient balance",
									);
									rowWarnings.push({
										rowIndex: idx + 1,
										field: "balanceRub",
										rawValue: rawBal,
										message: `Не удалось распознать баланс «${rawBal}» — строка не перенесена.`,
									});
									continue;
								}
							} else {
								parsedBalanceKop = BigInt(parsedMoney.value);
							}
						}
						rememberPatientIdentity(
							normPhone,
							nameNormKey,
							normalizeBirthDate(birthDate),
							knownByPhone,
							knownNameBirthKeys,
						);
						const notes =
							parsedBalanceKop !== null && parsedBalanceKop !== 0n
								? `Баланс при переносе: ${formatKopecksRu(parsedBalanceKop)}`
								: null;

						patientRowsToInsert.push({
							id: randomUUID(),
							organizationId,
							fullName,
							phone: normPhone || (rawPhone || null),
							birthDate: birthDate || null,
							notes,
							status: "active" as const,
							createdAt: new Date(),
							updatedAt: new Date(),
						});
					}

					const BATCH_SIZE = 100;
					for (let i = 0; i < patientRowsToInsert.length; i += BATCH_SIZE) {
						const batch = patientRowsToInsert.slice(i, i + BATCH_SIZE);
						if (batch.length > 0) {
							await tx.insert(patients).values(batch);
							await tx.insert(auditEvents).values(
								batch.map((p) => ({
									organizationId,
									entityType: "patient" as const,
									entityId: p.id,
									action: "express_patient_imported" as const,
									reason: `Экспресс-импорт из «${sourceName}»`,
								})),
							);
						}
					}
					importedRows = patientRowsToInsert.length;

					await tx.insert(auditEvents).values({
						organizationId,
						entityType: "import_batch",
						entityId: batchAuditId,
						action: "express_import_committed",
						reason: `Экспресс-импорт пациентов «${sourceName}»: перенесено ${importedRows}, пропущено дублей ${skippedDuplicatesCount}, ошибок строк ${rowWarnings.length}.`,
					});
				} else if (entityKind === "price_list") {
					const codeCol = detectedColumns.find((c) => c.field === "code")?.key;
					const titleCol = detectedColumns.find((c) => c.field === "title")?.key;
					const priceCol = detectedColumns.find((c) => c.field === "priceRub")?.key;

					const batchAuditId = randomUUID();
					const existingItems = await tx
						.select({
							code: serviceCatalogItems.code,
							title: serviceCatalogItems.title,
						})
						.from(serviceCatalogItems)
						.where(eq(serviceCatalogItems.organizationId, organizationId));

					const knownCodes = new Set(
						existingItems.map((i) => i.code.trim().toLowerCase()).filter(Boolean),
					);
					const knownTitles = new Set(
						existingItems.map((i) => i.title.trim().toLowerCase()).filter(Boolean),
					);

					const catalogRowsToInsert: Array<
						typeof serviceCatalogItems.$inferInsert
					> = [];
					for (let idx = 0; idx < rawRows.length; idx++) {
						const r = rawRows[idx] ?? {};
						const title = (titleCol ? String(r[titleCol] ?? "") : "").trim();
						if (!title) {
							rowWarnings.push({
								rowIndex: idx + 1,
								field: "title",
								rawValue: codeCol ? String(r[codeCol] ?? "") : "",
								message: "Не указано название услуги — строка не перенесена.",
							});
							continue;
						}
						const code =
							(codeCol ? String(r[codeCol] ?? "") : "").trim() ||
							`IMP-${idx + 1}`;
						const normCode = code.toLowerCase();
						const normTitle = title.toLowerCase();

						if (knownCodes.has(normCode) || knownTitles.has(normTitle)) {
							skippedDuplicatesCount++;
							continue;
						}

						const rawPrice = priceCol ? String(r[priceCol] ?? "").trim() : "";
						let priceKopBig = 0n;
						if (rawPrice) {
							const parsedMoney = normalizeMoneyValue(rawPrice);
							if (parsedMoney.value === null) {
								if (parsedMoney.issue !== null) {
									request.log.warn(
										{ rawPrice, rowIndex: idx + 1, issue: parsedMoney.issue },
										"expressImport failed to parse service price",
									);
									rowWarnings.push({
										rowIndex: idx + 1,
										field: "priceRub",
										rawValue: rawPrice,
										message: `Не удалось распознать цену «${rawPrice}» — строка не перенесена.`,
									});
									continue;
								}
							} else {
								if (parsedMoney.value < 0) {
									rowWarnings.push({
										rowIndex: idx + 1,
										field: "priceRub",
										rawValue: rawPrice,
										message: `Отрицательная цена «${rawPrice}» — строка не перенесена.`,
									});
									continue;
								}
								priceKopBig = BigInt(parsedMoney.value);
							}
						}
						knownCodes.add(normCode);
						knownTitles.add(normTitle);

						catalogRowsToInsert.push({
							organizationId,
							code,
							title,
							category: "therapy" as const,
							specialty: "universal" as const,
							basePriceKopecks: priceKopBig,
							priceKopecks: priceKopBig,
							durationMinutes: 30,
							isActive: true,
						});
					}

					const BATCH_SIZE = 100;
					for (let i = 0; i < catalogRowsToInsert.length; i += BATCH_SIZE) {
						const batch = catalogRowsToInsert.slice(i, i + BATCH_SIZE);
						if (batch.length > 0) {
							await tx.insert(serviceCatalogItems).values(batch);
						}
					}
					importedRows = catalogRowsToInsert.length;

					await tx.insert(auditEvents).values({
						organizationId,
						entityType: "import_batch",
						entityId: batchAuditId,
						action: "express_pricelist_import_committed",
						reason: `Экспресс-импорт прейскуранта «${sourceName}»: перенесено ${importedRows}, пропущено дублей ${skippedDuplicatesCount}, ошибок строк ${rowWarnings.length}.`,
					});
				}

				const responsePayload: Record<string, unknown> = {
					success: true,
					phase: "commit",
					sourceName,
					entityKind,
					totalRows: rawRows.length,
					importedRows,
					duplicatesCount: Math.max(duplicatesCount, skippedDuplicatesCount),
					skippedDuplicatesCount,
					warnings: rowWarnings,
					message:
						rowWarnings.length > 0
							? `Импорт завершён: перенесли ${importedRows} записей, пропущено строк с ошибками: ${rowWarnings.length}.`
							: `Импорт завершён: перенесли ${importedRows} записей.`,
				};

				await tx
					.update(idempotencyKeys)
					.set({
						status: "completed",
						payloadHash,
						responseCode: 200,
						responseBody: responsePayload,
					})
					.where(
						and(
							eq(idempotencyKeys.clinicId, organizationId),
							eq(idempotencyKeys.key, idempotencyKey),
						),
					);

				return { kind: "committed" as const, body: responsePayload };
			});

			if (outcome.kind === "conflict") {
				return reply.code(409).send({
					error: "IdempotencyPayloadMismatch",
					message: "Ключ Idempotency-Key уже использован с другими данными импорта.",
				});
			}
			if (outcome.kind === "in_flight") {
				reply.header("Retry-After", "1");
				return reply.code(409).send({
					error: "IdempotencyInFlight",
					message: "Запрос с таким ключом Idempotency-Key ещё выполняется. Повторите попытку через секунду.",
				});
			}
			if (outcome.kind === "replay") {
				reply.header("idempotency-replayed", "true");
				return reply.code(outcome.statusCode).send(outcome.body);
			}
			return outcome.body;
		},
	});
}
