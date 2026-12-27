import {
	clinicLocaleCodeSchema,
	type CreatePatientInput,
	type Patient,
	type PatientAdministrativeProfile,
	patientSchema,
	type UpdatePatientAdministrativeProfileInput,
	type UpdatePatientInput,
} from "@dental/shared";
import { and, desc, eq, getTableColumns, isNull, or, sql } from "drizzle-orm";
import { escapeLikePattern } from "../../lib/sqlLike.js";
import {
	buildDescTimestampIdKeysetCondition,
	parseIsoTimestampCursor,
	pgTimestampUtcMicrosExpr,
} from "../keysetPagination.js";
import { isPlainRecord, toPlainRecord, toPlainRecordOrNull } from "../../lib/safeHttpJson.js";
import {
	convertQwertyMistype,
	extractPhoneSearchNeedle,
	phoneKey,
	transliterateLatinToCyrillic,
} from "../../services/patients/duplicateDetection.js";
import {
	createPatient as createPatientInMemory,
	patients as inMemoryPatients,
	updatePatientAdministrativeProfile as updatePatientAdministrativeProfileInMemory,
	updatePatient as updatePatientInMemory,
} from "../../sampleData.js";
import { dbRaw, type TenantDb, transactionStorage } from "../client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../rls.js";
import * as schema from "../schema.js";
import { patientAccountBalancesRub } from "./patientBalanceAndDebtsQuery.js";
import type { GetPatientsOptions, PatientsKeysetPage } from "./types.js";
import { explicitProductionModeActive } from "../../security/bypass.js";

export function useInMemory(): boolean {
	// Fail-closed: fixture-режим (sampleData с фиктивными пациентами) не
	// активируется в production — при ошибочно заданной переменной на бою
	// чтение пациентов должно упасть на БД, а не молча отдавать fixture.
	// In-memory допустим только вне явно названного production.
	return !explicitProductionModeActive() && process.env.DENTAL_STATE_PERSISTENCE === "off";
}

function hasDirectDbMocks(): boolean {
	return (
		Object.hasOwn(dbRaw, "select") ||
		Object.hasOwn(dbRaw, "insert") ||
		Object.hasOwn(dbRaw, "update") ||
		Object.hasOwn(dbRaw, "delete")
	);
}

async function withPatientTenantExecutor<T>(
	organizationId: string,
	mode: "read" | "write",
	tx: TenantDb | undefined,
	fn: (executor: TenantDb) => Promise<T>,
): Promise<T> {
	if (tx) return fn(tx);
	const activeTx = transactionStorage.getStore();
	if (activeTx) return fn(activeTx);
	if (hasDirectDbMocks()) return fn(dbRaw);
	return mode === "read"
		? withTenantReadCtx(organizationId, fn)
		: withTenantWriteCtx(organizationId, fn);
}

/**
 * Отметка времени из строки таблицы в ISO-строку.
 *
 * ЗАЧЕМ ОТДЕЛЬНАЯ ФУНКЦИЯ: раньше здесь стояло `p.createdAt.toISOString()`, и
 * строка без этого поля роняла запрос с «Cannot read properties of undefined
 * (reading 'toISOString')» изнутри Array.map — по такому сообщению невозможно
 * понять, ни какой пациент, ни какое поле. Драйвер к тому же отдаёт timestamptz
 * то объектом Date, то строкой, в зависимости от пути (RETURNING, JSON-обмен
 * между процессами), поэтому оба вида принимаются, а отсутствие значения
 * называется прямо.
 */
export function rowTimestampToIso(
	value: unknown,
	field: string,
	patientId: unknown,
): string {
	if (value instanceof Date) {
		if (Number.isNaN(value.getTime())) {
			throw new Error(
				`Пациент ${String(patientId)}: поле ${field} содержит недопустимую дату.`,
			);
		}
		return value.toISOString();
	}
	if (typeof value === "string" && value.trim()) {
		const parsed = new Date(value);
		if (Number.isNaN(parsed.getTime())) {
			throw new Error(
				`Пациент ${String(patientId)}: поле ${field} не разбирается как дата: ${value}`,
			);
		}
		return parsed.toISOString();
	}
	throw new Error(
		`Пациент ${String(patientId)}: в строке таблицы нет поля ${field}. ` +
			"Карточка не собрана: подставлять текущее время нельзя, оно исказит историю.",
	);
}

/** Maps a Drizzle $inferSelect row to a validated Patient DTO via Zod parse.
 *  No type assertions — Zod validates at the DB/API boundary and returns the typed object.
 *  Экспортируется, чтобы преобразование строки проверялось тестом напрямую.
 *
 *  `balanceRub` приходит вторым аргументом из `patientAccountBalancesRub`
 *  (единый дом формулы долга, `money/patientDebt.ts`): строка таблицы `patients`
 *  денег не содержит, поэтому вычислить сальдо здесь нечем.
 *
 *  `null` и отсутствующий аргумент означают «сальдо не передано»: поле в объект
 *  не кладётся вовсе, и его заполняет умолчание контракта
 *  (`moneyRubSchema.default(0)`). Раньше здесь стояла явная константа
 *  `balanceRub: 0` — она выглядела измеренным нулём и была им ноль раз из семи
 *  на живых данных. Все четыре боевых пути этого файла передают сальдо явно. */
function isNonArrayObject<T extends object>(value: T | null | undefined): value is T {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mergePartialAdminProfile(
	base: Partial<PatientAdministrativeProfile>,
	patch: Record<string, unknown>,
): Partial<PatientAdministrativeProfile> {
	const out: Partial<PatientAdministrativeProfile> = { ...base };
	for (const [key, val] of Object.entries(patch)) {
		if (val !== undefined) {
			Reflect.set(out, key, val);
		}
	}
	return out;
}

function readLegacyStringProp(target: object, key: string): string {
	const val: unknown = Reflect.get(target, key);
	return typeof val === "string" ? val : "";
}

function readAllergiesField(record: Record<string, unknown> | null): string | string[] | undefined {
	if (!record) return undefined;
	const val = record.allergies;
	if (typeof val === "string") return val;
	if (Array.isArray(val) && val.every((item): item is string => typeof item === "string")) {
		return val;
	}
	return undefined;
}

function readStringField(record: Record<string, unknown> | null, key: string): string | undefined {
	if (!record) return undefined;
	const val = record[key];
	return typeof val === "string" ? val : undefined;
}

// D2: колонки gender в таблице patients нет, пол живёт в jsonb
// administrative_profile. Верхнеуровневое поле схемы обязано отражать
// сохранённые данные, а не молча деградировать до null; мусор в jsonb —
// это null, а не падение parse.
function readGenderField(record: Record<string, unknown> | null): "male" | "female" | "other" | null {
	const val = record?.gender;
	return val === "male" || val === "female" || val === "other" ? val : null;
}

export function rowToPatient(
	p: typeof schema.patients.$inferSelect,
	balanceRub: number | null = null,
): Patient {
	const adminProfile = toPlainRecordOrNull(p.administrativeProfile);
	const safetyProfile = toPlainRecordOrNull(adminProfile?.clinicalSafetyProfile);
	const extractedAllergies =
		readAllergiesField(adminProfile) ??
		readAllergiesField(safetyProfile) ??
		null;
	const extractedSomaticNotes =
		readStringField(adminProfile, "somaticNotes") ??
		readStringField(safetyProfile, "somaticNotes") ??
		null;
	const extractedGender = readGenderField(adminProfile);

	const rawPreferredLocale = adminProfile?.preferredLocale;
	const parsedPreferredLocale = clinicLocaleCodeSchema.safeParse(rawPreferredLocale);
	const sanitizedAdminProfile = adminProfile
		? {
				...adminProfile,
				// Мусорное значение gender в jsonb не должно ронять patientSchema.parse
				// (nested enum): приводим к известному значению или null.
				gender: extractedGender ?? null,
				...(adminProfile.clinicalSafetyProfile !== undefined
					? { clinicalSafetyProfile: safetyProfile }
					: {}),
				...(rawPreferredLocale !== undefined
					? {
							preferredLocale:
								rawPreferredLocale === null
									? null
									: parsedPreferredLocale.success
										? parsedPreferredLocale.data
										: null,
						}
					: {}),
			}
		: null;

	return patientSchema.parse({
		id: p.id,
		organizationId: p.organizationId,
		status: p.status,
		fullName: p.fullName,
		birthDate: p.birthDate,
		phone: p.phone,
		email: p.email,
		notes: p.notes,
		allergies: extractedAllergies,
		somaticNotes: extractedSomaticNotes,
		gender: extractedGender,
		weightKg: p.weightKg !== null && p.weightKg !== undefined && p.weightKg !== "" ? Number(p.weightKg) : null,
		isAnonymous: typeof adminProfile?.isAnonymous === "boolean" ? adminProfile.isAnonymous : false,
		anonymousCode: typeof adminProfile?.anonymousCode === "string" ? adminProfile.anonymousCode : null,
		administrativeProfile: sanitizedAdminProfile,
		familyGroupId: p.familyGroupId ?? null,
		mergedIntoPatientId: p.mergedIntoPatientId ?? null,
		...(balanceRub === null ? {} : { balanceRub }),
		createdAt: rowTimestampToIso(p.createdAt, "created_at", p.id),
		updatedAt: rowTimestampToIso(p.updatedAt, "updated_at", p.id),
	});
}

export async function getPatientByIdFromDb(
	organizationId: string,
	id: string,
	tx?: TenantDb,
): Promise<Patient | null> {
	if (useInMemory()) {
		return inMemoryPatients.find((p) => p.id === id) ?? null;
	}
	return withPatientTenantExecutor(organizationId, "read", tx, async (client) => {
		const [p] = await client
			.select()
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.organizationId, organizationId),
					eq(schema.patients.id, id),
				),
			);
		if (!p) return null;
		const balances = await patientAccountBalancesRub(organizationId, [p.id], client);
		return rowToPatient(p, balances.get(p.id) ?? null);
	});
}

const PATIENT_SEARCH_TEXT_EXPR = sql`(
	coalesce(${schema.patients.fullName}, '') || ' ' ||
	coalesce(${schema.patients.phone}, '') || ' ' ||
	regexp_replace(coalesce(${schema.patients.phone}, ''), '\\D', '', 'g') || ' ' ||
	coalesce(${schema.patients.email}, '') || ' ' ||
	coalesce(public.dente_date_iso_immutable(${schema.patients.birthDate}), '') || ' ' ||
	coalesce(${schema.patients.administrativeProfile}->>'snils', '') || ' ' ||
	coalesce(${schema.patients.administrativeProfile}->>'insurancePolicyNumber', '') || ' ' ||
	coalesce(${schema.patients.administrativeProfile}->>'cardNumber', '') || ' ' ||
	cast(${schema.patients.id} as text)
)`;

export async function getPatientsPageFromDb(
	organizationId: string,
	options: GetPatientsOptions = {},
	tx?: TenantDb,
): Promise<PatientsKeysetPage> {
	if (useInMemory()) {
		let list: Patient[] = inMemoryPatients;
		if (!options.includeMerged) {
			list = list.filter((p) => !p.mergedIntoPatientId);
		}
		if (options.includeArchived === false) {
			list = list.filter((p) => p.status !== "archived");
		}
		if (options.search && options.search.trim().length > 0) {
			const qLower = options.search.trim().toLowerCase();
			const qNormalized = qLower.replace(/ё/g, "е");
			const qwertySearch = convertQwertyMistype(qLower).replace(/ё/g, "е");
			const translitSearch = transliterateLatinToCyrillic(qLower).replace(/ё/g, "е");
			const searchDigits = qLower.replace(/\D/g, "");
			const searchPk = phoneKey(qLower);
			const searchPhoneNeedle = extractPhoneSearchNeedle(qLower);

			list = list.filter((p) => {
				const nameStr = typeof p.fullName === "string" ? p.fullName : "";
				const nameLower = nameStr.toLowerCase().replace(/ё/g, "е");
				const nameMatch =
					nameLower.includes(qNormalized) ||
					(qwertySearch !== qNormalized && nameLower.includes(qwertySearch)) ||
					(translitSearch !== qNormalized && nameLower.includes(translitSearch));

				const pPhone = typeof p.phone === "string" ? p.phone : "";
				const phoneDigits = pPhone.replace(/\D/g, "");
				const phonePk = phoneKey(pPhone);
				const phoneMatch =
					pPhone.toLowerCase().includes(qLower) ||
					(searchDigits.length >= 4 && phoneDigits.includes(searchDigits)) ||
					(searchPhoneNeedle !== null && phoneDigits.includes(searchPhoneNeedle)) ||
					(searchPk !== null && phonePk !== null && searchPk === phonePk);

				const pEmail = typeof p.email === "string" ? p.email : "";
				const emailMatch = pEmail.toLowerCase().includes(qLower);

				const pBirth = typeof p.birthDate === "string" ? p.birthDate : "";
				const birthMatch =
					pBirth.length > 0 &&
					(pBirth.toLowerCase().includes(qLower) ||
						(searchDigits.length >= 4 && pBirth.replace(/\D/g, "").includes(searchDigits)));

				const adminProf = toPlainRecordOrNull(p.administrativeProfile);
				const pSnils = String(adminProf?.snils || readLegacyStringProp(p, "snils"));
				const snilsDigits = pSnils.replace(/\D/g, "");
				const snilsMatch =
					pSnils.length > 0 &&
					(pSnils.toLowerCase().includes(qLower) ||
						(searchDigits.length >= 4 && snilsDigits.includes(searchDigits)));

				const pOms = String(
					adminProf?.insurancePolicyNumber ||
						readLegacyStringProp(p, "omsPolicyNumber") ||
						readLegacyStringProp(p, "insurancePolicyNumber"),
				);
				const omsDigits = pOms.replace(/\D/g, "");
				const omsMatch =
					pOms.length > 0 &&
					(pOms.toLowerCase().includes(qLower) ||
						(searchDigits.length >= 4 && omsDigits.includes(searchDigits)));

				const pCard = String(
					adminProf?.cardNumber ||
						readLegacyStringProp(p, "cardNumber") ||
						readLegacyStringProp(p, "medicalCardNumber") ||
						p.id ||
						"",
				);
				const cardMatch = pCard.length > 0 && pCard.toLowerCase().includes(qLower);

				return Boolean(nameMatch || phoneMatch || emailMatch || birthMatch || snilsMatch || omsMatch || cardMatch);
			});
		}
		const useUpdatedAtOrder =
			Boolean(options.updatedAtCursor) || options.sortBy === "updatedAt";
		list = [...list].sort((a, b) => {
			const aTs = useUpdatedAtOrder ? a.updatedAt : a.createdAt;
			const bTs = useUpdatedAtOrder ? b.updatedAt : b.createdAt;
			const tsDiff = new Date(bTs).getTime() - new Date(aTs).getTime();
			if (tsDiff !== 0) return tsDiff;
			return b.id.localeCompare(a.id);
		});
		if (options.updatedAtCursor) {
			const cursorMs = new Date(options.updatedAtCursor.updatedAt).getTime();
			if (!Number.isNaN(cursorMs)) {
				const cursorId = options.updatedAtCursor.id;
				list = list.filter((p) => {
					const rowMs = new Date(p.updatedAt).getTime();
					return rowMs < cursorMs || (rowMs === cursorMs && p.id < cursorId);
				});
			}
		} else if (options.cursor) {
			const cursorMs = new Date(options.cursor.createdAt).getTime();
			if (!Number.isNaN(cursorMs)) {
				const cursorId = options.cursor.id;
				list = list.filter((p) => {
					const rowMs = new Date(p.createdAt).getTime();
					return rowMs < cursorMs || (rowMs === cursorMs && p.id < cursorId);
				});
			}
		}
		const effectiveInMemoryLimit =
			options.limit !== undefined && options.limit > 0
				? Math.min(options.limit, 1000)
				: 1000;
		list = list.slice(0, effectiveInMemoryLimit);
		const cursorsById = new Map<string, { createdAtUs: string; updatedAtUs: string }>();
		for (const p of list) {
			cursorsById.set(p.id, { createdAtUs: p.createdAt, updatedAtUs: p.updatedAt });
		}
		return { patients: list, cursorsById };
	}
	try {
		const baseFilter = eq(schema.patients.organizationId, organizationId);
		const conditions = [baseFilter];
		if (!options.includeMerged) {
			conditions.push(isNull(schema.patients.mergedIntoPatientId));
		}
		if (options.includeArchived === false) {
			conditions.push(sql`${schema.patients.status} <> 'archived'`);
		}
		if (options.updatedAtCursor) {
			const parsedRaw =
				typeof options.updatedAtCursor.updatedAt === "string"
					? parseIsoTimestampCursor(options.updatedAtCursor.updatedAt)
					: null;
			const cursorTs =
				options.updatedAtCursor.updatedAt instanceof Date
					? options.updatedAtCursor.updatedAt
					: (parsedRaw?.ts ?? new Date(options.updatedAtCursor.updatedAt));
			const tsIsoUs = options.updatedAtCursor.tsIsoUs ?? parsedRaw?.tsIsoUs;
			if (!Number.isNaN(cursorTs.getTime())) {
				const cursorCond = buildDescTimestampIdKeysetCondition(
					schema.patients.updatedAt,
					schema.patients.id,
					{ ts: cursorTs, tsIsoUs, id: options.updatedAtCursor.id },
				);
				if (cursorCond) {
					conditions.push(cursorCond);
				}
			}
		} else if (options.cursor) {
			const parsedRaw =
				typeof options.cursor.createdAt === "string"
					? parseIsoTimestampCursor(options.cursor.createdAt)
					: null;
			const cursorTs =
				options.cursor.createdAt instanceof Date
					? options.cursor.createdAt
					: (parsedRaw?.ts ?? new Date(options.cursor.createdAt));
			const tsIsoUs = options.cursor.tsIsoUs ?? parsedRaw?.tsIsoUs;
			if (!Number.isNaN(cursorTs.getTime())) {
				const cursorCond = buildDescTimestampIdKeysetCondition(
					schema.patients.createdAt,
					schema.patients.id,
					{ ts: cursorTs, tsIsoUs, id: options.cursor.id },
				);
				if (cursorCond) {
					conditions.push(cursorCond);
				}
			}
		}
		if (options.search && options.search.trim().length > 0) {
			const raw = options.search.trim();
			const qwerty = convertQwertyMistype(raw);
			const translit = transliterateLatinToCyrillic(raw);
			const rawDigits = raw.replace(/\D/g, "");
			const phoneNeedle = extractPhoneSearchNeedle(raw);
			const isPurePhoneDigitsQuery = rawDigits.length >= 3 && /^[\d+\-()\s]+$/.test(raw);

			if (isPurePhoneDigitsQuery) {
				const phoneSearchDigits =
					phoneNeedle ?? (rawDigits.length >= 10 ? rawDigits.slice(-10) : rawDigits);
				const digitCondition = or(
					sql`regexp_replace(coalesce(${schema.patients.phone}, ''), '\\D', '', 'g') LIKE ${`%${escapeLikePattern(phoneSearchDigits)}%`}`,
					sql`${PATIENT_SEARCH_TEXT_EXPR} ILIKE ${`%${escapeLikePattern(rawDigits)}%`}`,
				);
				if (digitCondition) {
					conditions.push(digitCondition);
				}
			} else {
				const needles = Array.from(
					new Set(
						[raw, qwerty, translit]
							.map((v) => v.toLowerCase().replace(/ё/g, "е"))
							.filter((v) => v.length > 0),
					),
				);
				const searchOr = needles.map(
					(needle) =>
						sql`translate(lower(${PATIENT_SEARCH_TEXT_EXPR}), 'ё', 'е') LIKE ${`%${escapeLikePattern(needle)}%`}`,
				);
				if (rawDigits.length >= 4) {
					const phoneSearchDigits =
						phoneNeedle ?? (rawDigits.length >= 10 ? rawDigits.slice(-10) : rawDigits);
					searchOr.push(
						sql`regexp_replace(coalesce(${schema.patients.phone}, ''), '\\D', '', 'g') LIKE ${`%${escapeLikePattern(phoneSearchDigits)}%`}`,
					);
				}
				const searchCondition = or(...searchOr);
				if (searchCondition) {
					conditions.push(searchCondition);
				}
			}
		}
		const whereClause = and(...conditions);
		return await withPatientTenantExecutor(organizationId, "read", tx, async (executor) => {
			let ptsQuery = executor
				.select({
					...getTableColumns(schema.patients),
					cursorCreatedAtUs: pgTimestampUtcMicrosExpr(schema.patients.createdAt),
					cursorUpdatedAtUs: pgTimestampUtcMicrosExpr(schema.patients.updatedAt),
				})
				.from(schema.patients)
				.where(whereClause)
				.$dynamic();

			const sortByUpdatedAt =
				Boolean(options.updatedAtCursor) || options.sortBy === "updatedAt";
			ptsQuery = sortByUpdatedAt
				? ptsQuery.orderBy(
						desc(schema.patients.updatedAt),
						desc(schema.patients.id),
					)
				: ptsQuery.orderBy(
						desc(schema.patients.createdAt),
						desc(schema.patients.id),
					);
			if (options.limit !== undefined && options.limit > 0) {
				ptsQuery = ptsQuery.limit(Math.min(options.limit, 1000));
			} else {
				ptsQuery = ptsQuery.limit(1000);
			}

			const pts = await ptsQuery;

			const balances = await patientAccountBalancesRub(
				organizationId,
				pts.map((p) => p.id),
				executor,
			);
			const cursorsById = new Map<string, { createdAtUs: string; updatedAtUs: string }>();
			const mappedPatients = pts.map((p) => {
				const patient = rowToPatient(p, balances.get(p.id) ?? null);
				cursorsById.set(p.id, {
					createdAtUs:
						typeof p.cursorCreatedAtUs === "string"
							? p.cursorCreatedAtUs
							: patient.createdAt,
					updatedAtUs:
						typeof p.cursorUpdatedAtUs === "string"
							? p.cursorUpdatedAtUs
							: patient.updatedAt,
				});
				return patient;
			});
			return { patients: mappedPatients, cursorsById };
		});
	} catch (error) {
		/* БЫЛО: при сбое базы возвращался глобальный массив-образец
		   inMemoryPatients. Он не отфильтрован по организации, то есть клиника
		   получала чужой список, и, что важнее, интерфейс показывал этот
		   список как настоящий: на экране «Пациенты» появлялись люди, которых
		   в клинике нет, а настоящие исчезали. По такому списку регистратор
		   мог записать на приём не того человека.
		   Молчаливая подмена данных в медицинской системе опаснее честной
		   ошибки. Режим работы без базы задаётся выше, в useInMemory(). */
		throw error;
	}
}

export async function getPatientsFromDb(
	organizationId: string,
	options: GetPatientsOptions = {},
	tx?: TenantDb,
): Promise<Patient[]> {
	const page = await getPatientsPageFromDb(organizationId, options, tx);
	return page.patients;
}

export async function createPatientInDb(
	organizationId: string,
	input: CreatePatientInput,
	tx?: TenantDb,
): Promise<Patient> {
	if (useInMemory()) {
		return createPatientInMemory(input);
	}
	try {
		const inputAdmin: Partial<PatientAdministrativeProfile> = isNonArrayObject(input.administrativeProfile)
			? input.administrativeProfile
			: {};
		const inputClinicalSafety =
			input.clinicalSafetyProfile !== undefined
				? toPlainRecordOrNull(input.clinicalSafetyProfile)
				: toPlainRecordOrNull(inputAdmin.clinicalSafetyProfile);

		const mergedClinicalSafety: Record<string, unknown> | undefined =
			inputClinicalSafety || input.allergies !== undefined || input.somaticNotes !== undefined
				? {
						...(inputClinicalSafety ?? {}),
						...(input.allergies !== undefined ? { allergies: input.allergies } : {}),
						...(input.somaticNotes !== undefined ? { somaticNotes: input.somaticNotes } : {}),
					}
				: undefined;

		const normalizedAdminAllergies =
			input.allergies === undefined
				? undefined
				: Array.isArray(input.allergies)
					? input.allergies.join(", ")
					: input.allergies;

		const mergedAdminProfile: Partial<PatientAdministrativeProfile> | null =
			input.administrativeProfile ||
			input.isAnonymous !== undefined ||
			input.anonymousCode !== undefined ||
			input.allergies !== undefined ||
			input.somaticNotes !== undefined ||
			mergedClinicalSafety !== undefined
				? {
						...inputAdmin,
						...(input.isAnonymous !== undefined ? { isAnonymous: input.isAnonymous } : {}),
						...(input.anonymousCode !== undefined ? { anonymousCode: input.anonymousCode } : {}),
						...(normalizedAdminAllergies !== undefined
							? { allergies: normalizedAdminAllergies }
							: {}),
						...(mergedClinicalSafety !== undefined
							? { clinicalSafetyProfile: mergedClinicalSafety }
							: {}),
					}
				: null;
		const [created] = await withPatientTenantExecutor(organizationId, "write", tx, (executor) =>
			executor
				.insert(schema.patients)
				.values({
					organizationId,
					fullName: input.fullName,
					birthDate: input.birthDate && input.birthDate.trim().length > 0 ? input.birthDate.trim() : null,
					phone: input.phone ?? null,
					email: input.email ?? null,
					notes: input.notes ?? null,
					weightKg: input.weightKg !== undefined && input.weightKg !== null ? String(input.weightKg) : null,
					administrativeProfile: mergedAdminProfile,
				})
				.returning(),
		);

		if (!created) throw new Error("Не удалось создать карточку пациента в базе данных");

		/* Ноль здесь ИЗМЕРЕН, а не подставлен: идентификатор выдан этой самой
		   вставкой, а treatment_items.patient_id и payments.patient_id — внешние
		   ключи на patients.id, поэтому ни одна денежная строка на него сослаться
		   ещё не могла. Запрос к деньгам был бы запросом с заранее известным
		   пустым ответом. */
		return rowToPatient(created, 0);
	} catch (error) {
		/* БЫЛО: `catch { return createPatientInMemory(input) }`. Любая ошибка
		   базы подменялась записью в оперативную память, и маршрут отвечал 201
		   с пациентом, которого в базе нет. Проверено на живом API: вставка с
		   недопустимым для PostgreSQL значением дала HTTP 201 и идентификатор
		   88679224-…, которому в таблице patients соответствует 0 строк.
		   Регистратор считает пациента созданным, а дальше по этому
		   идентификатору не откроется карточка, не пройдёт запись на приём и
		   не проведётся оплата.
		   Подмена памятью уместна только в режиме без базы — он выше, в
		   useInMemory(). Настоящий сбой базы обязан дойти до маршрута. */
		throw error;
	}
}

export async function updatePatientInDb(
	organizationId: string,
	patientId: string,
	input: UpdatePatientInput,
	tx?: TenantDb,
): Promise<Patient | null> {
	if (useInMemory()) {
		/*
		 * ОТСУТСТВИЕ КАРТЫ — ЭТО `null`, А НЕ ИСКЛЮЧЕНИЕ.
		 *
		 * Подпись объявляет `Promise<Patient | null>`, и ветка базы ниже её
		 * соблюдает: `if (!updated) return null`. А память нет —
		 * `sampleData.updatePatient` БРОСАЕТ `Error("Пациент не найден")`.
		 *
		 * Цена этого расхождения измерена на маршруте: `routes/patients.ts:436`
		 * держит ветку `if (!patient) return sendPatientNotFound(reply)`, и она
		 * НЕДОСТИЖИМА — бросок улетает в `catch` строкой ниже, и оператор получает
		 * 500 с текстом «данные могли быть записаны». Дальше он делает то, что
		 * прямо описано в комментарии того же `catch`: считает, что не
		 * сохранилось, и заводит карточку заново. Появляется дубль уже
		 * существующего пациента — ровно тот дефект, против которого тот
		 * комментарий и написан.
		 *
		 * Проверка существования, а не перехват броска: перехват по тексту
		 * сообщения ломается от правки формулировки, а новый `try/catch` в `db/**`
		 * покраснел бы у стража переписи проглатывающих `catch`
		 * (`tests/noFabricatedDataFallback.test.ts` сверяет её РОВНЫМ равенством
		 * со списком долга).
		 *
		 * Отбор по клинике здесь не нужен и его тут нет: путь без базы держит одну
		 * организацию в памяти процесса. Межарендную проверку делает ветка базы —
		 * `organizationId` в её `where`, и причина этого названа ниже.
		 */
		if (!inMemoryPatients.some((candidate) => candidate.id === patientId))
			return null;
		return updatePatientInMemory(patientId, input);
	}
	try {
		/*
		 * БЫЛО: .set() принимал только fullName/birthDate/phone/email/notes.
		 * UI PatientFamilyCard шлёт PUT с { familyGroupId }, Zod после фикса
		 * контракта поле пропускает, а сюда оно не доходило — patients.family_group_id
		 * никогда не менялся. Создание семьи оставляло пустые группы; оплата с
		 * семейного кошелька падала с 400 «Patient is not a member of this family group».
		 * СТАЛО: если familyGroupId передан — пишем его (null = отвязать). Перед
		 * привязкой проверяем, что группа существует в ЭТОЙ организации: иначе
		 * можно было бы привязать пациента к чужой клинике по угаданному UUID.
		 */
		const hasAdminUpdates =
			input.allergies !== undefined ||
			input.somaticNotes !== undefined ||
			input.clinicalSafetyProfile !== undefined ||
			input.administrativeProfile !== undefined;

		const updateData: {
			fullName?: string;
			birthDate?: string | null;
			phone?: string | null;
			email?: string | null;
			notes?: string | null;
			weightKg?: string | null;
			familyGroupId?: string | null;
			administrativeProfile?: typeof schema.patients.$inferSelect["administrativeProfile"];
			updatedAt: Date;
		} = {
			updatedAt: new Date(),
		};
		if (input.fullName !== undefined) updateData.fullName = input.fullName;
		if (input.birthDate !== undefined) {
			updateData.birthDate =
				input.birthDate && input.birthDate.trim().length > 0
					? input.birthDate.trim()
					: null;
		}
		if (input.phone !== undefined) updateData.phone = input.phone;
		if (input.email !== undefined) updateData.email = input.email;
		if (input.notes !== undefined) updateData.notes = input.notes;
		if (input.weightKg !== undefined)
			updateData.weightKg =
				input.weightKg !== null ? String(input.weightKg) : null;

		return await withPatientTenantExecutor(organizationId, "write", tx, async (executor) => {
			if (input.familyGroupId !== undefined || hasAdminUpdates) {
			const [current] = await executor
				.select({
					familyGroupId: schema.patients.familyGroupId,
					administrativeProfile: schema.patients.administrativeProfile,
				})
				.from(schema.patients)
				.where(
					and(
						eq(schema.patients.id, patientId),
						eq(schema.patients.organizationId, organizationId),
					),
				)
				.limit(1);

			if (!current) {
				return null;
			}

			if (input.familyGroupId !== undefined) {
				if (
					current.familyGroupId &&
					input.familyGroupId !== null &&
					input.familyGroupId !== current.familyGroupId
				) {
					throw new Error(
						"Пациент уже состоит в другой семейной группе. Сначала отвяжите его (familyGroupId: null), затем привяжите к новой.",
					);
				}

				if (input.familyGroupId !== null) {
				const [family] = await executor
					.select({
						id: schema.familyGroups.id,
						headPatientId: schema.familyGroups.headPatientId,
						primaryPatientId: schema.familyGroups.primaryPatientId,
					})
					.from(schema.familyGroups)
					.where(
						and(
							eq(schema.familyGroups.id, input.familyGroupId),
							eq(schema.familyGroups.organizationId, organizationId),
						),
					)
					.limit(1);
				if (!family) {
					throw new Error(
						"Указанная семейная группа не найдена в вашей организации",
					);
				}

				const ownerId = family.headPatientId || family.primaryPatientId;
				if (ownerId && ownerId !== patientId) {
					// Автоматически гарантируем авторизацию родственной связи для списания с семейного депозита (SEV-1 BOLA fix)
					const [existingRel] = await executor
						.select({ id: schema.patientRelationships.id })
						.from(schema.patientRelationships)
						.where(
							and(
								eq(schema.patientRelationships.organizationId, organizationId),
								or(
									and(
										eq(schema.patientRelationships.patientId, ownerId),
										eq(schema.patientRelationships.relatedPatientId, patientId),
									),
									and(
										eq(schema.patientRelationships.patientId, patientId),
										eq(schema.patientRelationships.relatedPatientId, ownerId),
									),
								),
							),
						)
						.limit(1);

					if (existingRel) {
						await executor
							.update(schema.patientRelationships)
							.set({
								canSpendFamilyWallet: true,
								isPrimaryPayer: true,
								updatedAt: new Date(),
							})
							.where(
								and(
									eq(schema.patientRelationships.id, existingRel.id),
									eq(schema.patientRelationships.organizationId, organizationId),
								),
							);
					} else {
						await executor.insert(schema.patientRelationships).values({
							organizationId,
							patientId: ownerId,
							relatedPatientId: patientId,
							relationshipType: "relative",
							isLegalRepresentative: false,
							canViewMedicalRecord: true,
							canSignConsents: false,
							canSpendFamilyWallet: true,
							isPrimaryPayer: true,
							canViewRecords: true,
						});
					}
				}
			}
			updateData.familyGroupId = input.familyGroupId;
		}

		if (hasAdminUpdates) {
			const existingAdmin: Partial<PatientAdministrativeProfile> = isNonArrayObject(
				current.administrativeProfile,
			)
				? current.administrativeProfile
				: {};
			const existingSafety = toPlainRecord(existingAdmin.clinicalSafetyProfile);
			const inputAdminRecord = toPlainRecord(input.administrativeProfile);
			const adminNestedSafety = toPlainRecord(inputAdminRecord.clinicalSafetyProfile);
			const inputSafety = toPlainRecord(input.clinicalSafetyProfile);

			const mergedSafety: Record<string, unknown> = {
				...existingSafety,
				...adminNestedSafety,
				...inputSafety,
				...(input.allergies !== undefined ? { allergies: input.allergies } : {}),
				...(input.somaticNotes !== undefined ? { somaticNotes: input.somaticNotes } : {}),
			};
			const normalizedAdminAllergies =
				input.allergies === undefined
					? undefined
					: Array.isArray(input.allergies)
						? input.allergies.join(", ")
						: input.allergies;

			const mergedAdmin = mergePartialAdminProfile(existingAdmin, {
				...inputAdminRecord,
				...(normalizedAdminAllergies !== undefined
					? { allergies: normalizedAdminAllergies }
					: {}),
				clinicalSafetyProfile: mergedSafety,
			});

			updateData.administrativeProfile = mergedAdmin;
		}
	}

		const [updated] = await executor
			.update(schema.patients)
			.set(updateData)
			/* organizationId обязателен в условии. Без него запись шла только
			   по идентификатору пациента, и клиника переписывала карточку
			   чужой клиники: проверено на живой базе — PUT /api/patients/<uuid
			   чужого пациента> с токеном первой клиники вернул 200 и заменил
			   ФИО и телефон в чужой организации. */
			.where(
				and(
					eq(schema.patients.organizationId, organizationId),
					eq(schema.patients.id, patientId),
				),
			)
			.returning();

		if (!updated) return null;

		/* Сальдо перечитывается и здесь. Правка ФИО или телефона денег не меняет,
		   но ответ этого маршрута — полная карточка пациента, и она уходит на
		   экран: отдать в ней ноль значило бы гасить долг нажатием «Сохранить» в
		   анкете. У пациента с долгом 6 000,00 ₽ так и было бы — проверено
		   маршрутом PUT /api/patients/:id в tests/routes/patientCardBalanceIsReal. */
		const balances = await patientAccountBalancesRub(
			organizationId,
			[updated.id],
			executor,
		);
		return rowToPatient(updated, balances.get(updated.id) ?? null);
		});
	} catch (error) {
		/* См. комментарий в createPatientInDb. Здесь подмена памятью давала
		   HTTP 200 с объектом пациента при том, что в базе не менялось ничего:
		   правка теряется молча и обнаруживается только после перезагрузки
		   карточки. Маршрут уже умеет отвечать честно — «Не удалось сохранить
		   изменения», — но получал успех вместо ошибки. */
		throw error;
	}
}

export async function updatePatientAdministrativeProfileInDb(
	organizationId: string,
	patientId: string,
	input: UpdatePatientAdministrativeProfileInput,
	tx?: TenantDb,
): Promise<Patient | null> {
	if (useInMemory()) {
		return updatePatientAdministrativeProfileInMemory(patientId, input);
	}
	return await withPatientTenantExecutor(organizationId, "write", tx, async (client) => {
		/*
		 * БЫЛО: .set({ administrativeProfile: input }) — целиком перезаписывал
		 * JSONB partial-пейлоадом. Маршрут patients.ts уже мержит existing+input
		 * перед вызовом, но любой другой вызывающий (и будущий) мог снова
		 * стереть ИНН/представителя/loyaltyTier одним PUT с одним полем.
		 * sampleData.updatePatientAdministrativeProfile мержит сам; DB-ветка
		 * этого не делала — расхождение путей.
		 * СТАЛО: читаем текущий профиль в той же организации, мержим, пишем
		 * merged. Partial wipe невозможен даже без merge на маршруте.
		 */
		const [current] = await client
			.select({
				administrativeProfile: schema.patients.administrativeProfile,
			})
			.from(schema.patients)
			.where(
				and(
					eq(schema.patients.organizationId, organizationId),
					eq(schema.patients.id, patientId),
				),
			)
			.limit(1);

		if (!current) return null;

		const existingProfile: Partial<PatientAdministrativeProfile> = isNonArrayObject(
			current.administrativeProfile,
		)
			? current.administrativeProfile
			: {};
		const mergedProfile = mergePartialAdminProfile(
			existingProfile,
			toPlainRecord(input),
		);

		const [updated] = await client
			.update(schema.patients)
			.set({
				administrativeProfile: mergedProfile,
				updatedAt: new Date(),
			})
			/* Тот же пропуск, что и в updatePatientInDb. Здесь маршрут сейчас
			   прикрыт проверкой getPatientByIdFromDb(orgId, ...) перед вызовом,
			   но полагаться на порядок вызовов в маршруте нельзя: ограничение
			   области принадлежит запросу. */
			.where(
				and(
					eq(schema.patients.organizationId, organizationId),
					eq(schema.patients.id, patientId),
				),
			)
			.returning();

		if (!updated) return null;

		/* Та же причина, что в updatePatientInDb: ответ — полная карточка, и
		   сальдо в ней обязано быть настоящим, а не нулём после правки анкеты. */
		const balances = await patientAccountBalancesRub(organizationId, [updated.id], client);
		return rowToPatient(updated, balances.get(updated.id) ?? null);
	});
}
