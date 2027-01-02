/**
 * Поиск дублей пациентов.
 *
 * ЗАЧЕМ ЭТО НУЖНО КЛИНИКЕ
 * Дубли появляются сами: пациент звонит — администратор создаёт «Иванов И.»,
 * через месяц тот же человек приходит и заводится как «Иванов Иван Иванович».
 * Дальше у одного человека две карточки: в одной снимки, в другой оплаты,
 * долг не виден ни там, ни там, напоминание уходит дважды. Через два года
 * работы таких пар в базе сотни.
 *
 * ЧТО БЫЛО. Таблица patient_duplicate_merge_queues существует, виджет
 * PatientDuplicateMergeQueuesWidget её читает, но маршрута
 * /api/crm/patient-duplicate-merge-queues не существует — проверено живым
 * запросом, отвечает 404. Заполнять очередь тоже нечем: ни одного места, где
 * дубли ищутся, в проекте нет. Таблица пуста.
 *
 * РЕШЕНИЕ: искать на месте, а не держать очередь.
 * Очередь устаревает: пациента объединили руками, переименовали, удалили — а
 * запись в очереди осталась и предлагает объединить то, чего уже нет. Поиск по
 * текущим данным всегда точен, а в таблице хранится только человеческое
 * решение «это не дубли, больше не предлагать».
 *
 * ГЛАВНОЕ ПРАВИЛО: совпадение телефона САМО ПО СЕБЕ дублем не является.
 * Муж и жена, мать и ребёнок сплошь записаны на один номер. Такая пара
 * показывается с низкой уверенностью и отдельной пометкой, и объединять её
 * автоматически нельзя ни при каких условиях.
 */

import { rublesToKopecks } from "@dental/shared";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { patientAccountBalancesRub } from "../../db/patientsQueryModules/patientBalanceAndDebtsQuery.js";
import { queryPatientDuplicateCandidates } from "../../db/patientsQueryModules/patientMergeAndArchiveQuery.js";
import { patientDuplicateDecisions } from "../../db/patientsSchema.js";
import { organizations, patientBonusBalances, patients, visits } from "../../db/schema.js";
export * from "./duplicateFuzzyMetrics.js";
import {
	areSurnamesMatching,
	birthDateFuzzySimilarity,
	convertQwertyMistype,
	nameFuzzySimilarity,
	nameKey,
	pairKey,
	phoneFuzzySimilarity,
	phoneKey,
	phoneKeys,
	snilsFuzzySimilarity,
	snilsKey,
	surnameOf,
	transliterateLatinToCyrillic,
} from "./duplicateFuzzyMetrics.js";

import type {
	DuplicateCandidate,
	DuplicateReason,
	DuplicateReport,
	DuplicateSide,
} from "@dental/shared";
export type {
	DuplicateCandidate,
	DuplicateReason,
	DuplicateReport,
	DuplicateSide,
};

const REASON_META: Readonly<
	Record<
		DuplicateReason,
		{ confidence: number; explanation: string; caution: string | null }
	>
> = {
	same_name_and_birth_date: {
		confidence: 0.95,
		explanation: "Полностью совпали фамилия, имя, отчество и дата рождения.",
		caution: null,
	},
	same_name_birth_date_unknown: {
		confidence: 0.75,
		explanation:
			"Совпало полное имя, дата рождения указана только в одной карточке.",
		caution: "Полные тёзки бывают. Сверьте телефон и историю приёмов.",
	},
	same_phone_and_surname: {
		confidence: 0.8,
		explanation: "Совпал номер телефона и фамилия.",
		caution:
			"Родственники с одной фамилией часто указывают один номер. Сверьте имя и дату рождения.",
	},
	same_phone_only: {
		confidence: 0.35,
		explanation: "Совпал только номер телефона, имена разные.",
		caution:
			"Скорее всего это родственники: муж и жена, мать и ребёнок. Объединять нельзя без проверки.",
	},
	same_email: {
		confidence: 0.55,
		explanation: "Совпал адрес электронной почты.",
		caution: "Семья нередко указывает один адрес почты.",
	},
	same_snils: {
		confidence: 0.98,
		explanation: "Полностью совпал государственный СНИЛС (11 цифр).",
		caution: null,
	},
};

// Метрики нечеткого сравнения, расстояния Дамерау — Левенштейна, триграммы,
// гомоглифы и нормализация телефонов/СНИЛС вынесены в duplicateFuzzyMetrics.ts
// (Мандат 8b: строго <= 800 строк на файл).

export type PatientCandidateData = {
	readonly id: string;
	readonly fullName: string;
	readonly birthDate?: string | null | undefined;
	readonly phone?: string | null | undefined;
	readonly snils?: string | null | undefined;
	readonly status?: string | null | undefined;
	readonly mergedIntoPatientId?: string | null | undefined;
	readonly administrativeProfile?: Record<string, unknown> | null | undefined;
};

export type IncomingPatientData = {
	readonly fullName: string;
	readonly birthDate?: string | null | undefined;
	readonly phone?: string | null | undefined;
	readonly snils?: string | null | undefined;
	readonly administrativeProfile?: Record<string, unknown> | null | undefined;
};

export type PatientMatchEvaluation = {
	readonly isDuplicate: boolean;
	readonly isNameOnlyDuplicate: boolean;
	readonly matchScore: number;
	readonly matchConfidencePercent: number;
	readonly reasons: string[];
	readonly explanation: string;
	readonly caution: string | null;
	readonly existingPatient: PatientCandidateData;
};

function extractProfileSnils(
	profile: Record<string, unknown> | null | undefined,
): string | undefined {
	return typeof profile?.snils === "string" ? profile.snils : undefined;
}

/**
 * Строгий нечеткий многофакторный анализ дубля пациента (MPI).
 * Оценивает ФИО + Дата рождения + Телефон + СНИЛС.
 */
export function evaluatePatientMatch(
	existing: PatientCandidateData,
	incoming: IncomingPatientData,
	options: {
		requireDistinguishingData?: boolean | undefined;
		defaultCountryCode?: string | null | undefined;
	} = {},
): PatientMatchEvaluation | null {
	if (existing.status !== "active" || existing.mergedIntoPatientId) {
		return null;
	}

	const existingSnils =
		existing.snils ??
		extractProfileSnils(existing.administrativeProfile) ??
		null;
	const incomingSnils =
		incoming.snils ??
		extractProfileSnils(incoming.administrativeProfile) ??
		null;

	const nameScore = nameFuzzySimilarity(existing.fullName, incoming.fullName);
	const dobScore = birthDateFuzzySimilarity(existing.birthDate, incoming.birthDate);
	const phoneScore = phoneFuzzySimilarity(
		existing.phone,
		incoming.phone,
		options.defaultCountryCode,
	);
	const snilsScore = snilsFuzzySimilarity(existingSnils, incomingSnils);

	const hasIncomingDob = Boolean((incoming.birthDate ?? "").trim());
	const hasIncomingPhone = Boolean(
		phoneKey(incoming.phone ?? null, options.defaultCountryCode),
	);
	const hasIncomingSnils = Boolean(snilsKey(incomingSnils));

	const nothingToDistinguishBy =
		!hasIncomingDob && !hasIncomingPhone && !hasIncomingSnils;

	const reasons: string[] = [];
	let caution: string | null = null;
	let matchScore = 0;
	let isNameOnly = false;

	// Сценарий 1: У нового пациента указано ТОЛЬКО имя
	if (nothingToDistinguishBy) {
		if (nameScore >= 0.98) {
			if (options.requireDistinguishingData === true) {
				isNameOnly = true;
				matchScore = 0.90;
				reasons.push(
					"Полное совпадение ФИО при отсутствии телефона, даты рождения и СНИЛС",
				);
			} else {
				matchScore = 0.75;
				reasons.push("Совпало полное имя, дата рождения не указана");
				caution = "Полные тёзки бывают. Сверьте телефон и историю приёмов.";
			}
		} else {
			return null;
		}

		return {
			isDuplicate: matchScore > 0.85,
			isNameOnlyDuplicate: isNameOnly,
			matchScore,
			matchConfidencePercent: Math.round(matchScore * 100),
			reasons,
			explanation: reasons.join(". "),
			caution,
			existingPatient: existing,
		};
	}

	// Сценарий 2: Проверка СНИЛС (государственный уникальный идентификатор)
	if (snilsScore !== null) {
		if (snilsScore === 1.0) {
			if (nameScore >= 0.70) {
				matchScore = 0.98;
				reasons.push("Полное совпадение СНИЛС (11 цифр)");
				reasons.push(`Совпадение ФИО (${Math.round(nameScore * 100)}%)`);
				if (dobScore === 1.0) reasons.push("Полное совпадение даты рождения");
				if (phoneScore === 1.0) reasons.push("Полное совпадение номера телефона");
			} else if (nameScore >= 0.40) {
				matchScore = 0.90;
				reasons.push(
					"Полное совпадение СНИЛС при частичном изменении ФИО (возможна смена фамилии)",
				);
			}
		} else if (
			snilsScore === 0.0 &&
			snilsKey(existingSnils) &&
			snilsKey(incomingSnils)
		) {
			// У обоих указан валидный СНИЛС и они разные — это разные граждане
			return null;
		}
	}

	// Сценарий 3: Проверка даты рождения
	if (matchScore === 0) {
		if (dobScore !== null && dobScore === 0.0) {
			// Даты рождения указаны у обоих и они РАЗНЫЕ -> разные люди (тёзки или родственники)
			return null;
		}

		if (dobScore !== null && dobScore >= 0.80) {
			// Даты рождения совпадают (или опечатка в 1 день)
			if (nameScore >= 0.80) {
				if (phoneScore !== null && phoneScore >= 0.80) {
					// Имя + ДР + Телефон
					matchScore = 0.98;
					reasons.push(
						`Высокое совпадение ФИО (${Math.round(nameScore * 100)}%)`,
					);
					reasons.push("Совпадение даты рождения");
					reasons.push("Совпадение номера телефона");
				} else if (phoneScore === null) {
					// Имя + ДР (телефон не указан в одном или обоих)
					matchScore = 0.95;
					reasons.push(
						`Высокое совпадение ФИО (${Math.round(nameScore * 100)}%)`,
					);
					reasons.push("Совпадение даты рождения");
				} else if (
					phoneScore === 0.0 &&
					nameScore >= 0.95 &&
					dobScore === 1.0
				) {
					// Полное совпадение ФИО и даты рождения при сменившемся номере
					matchScore = 0.92;
					reasons.push(
						"Полное совпадение ФИО и даты рождения (новый номер телефона)",
					);
				}
			}
		}
	}

	// Сценарий 4: Совпадение телефона
	if (matchScore === 0) {
		if (phoneScore !== null && phoneScore >= 0.80) {
			if (nameScore >= 0.80) {
				// Телефон + Имя (ДР не указана)
				matchScore = 0.90;
				reasons.push("Совпадение номера телефона");
				reasons.push(
					`Высокое совпадение ФИО (${Math.round(nameScore * 100)}%)`,
				);
			} else {
				// Телефон совпал, а имена разные — родственники!
				matchScore = 0.35;
				caution =
					"Совпал только номер телефона, имена разные. Чаще всего это родственники (родитель и ребёнок, супруги).";
				reasons.push("Совпал только номер телефона, имена разные");
			}
		}
	}

	// Сценарий 5: Совпадение только ФИО при заведомо разном телефоне (тёзка с другим номером)
	if (matchScore === 0 && nameScore >= 0.95) {
		if (phoneScore === 0.0 && dobScore === null) {
			// Тёзка с другим телефоном — не блокируем!
			return null;
		}
	}

	if (matchScore === 0) return null;

	const isDuplicate = matchScore > 0.85;
	return {
		isDuplicate,
		isNameOnlyDuplicate: false,
		matchScore,
		matchConfidencePercent: Math.round(matchScore * 100),
		reasons,
		explanation: reasons.join(". "),
		caution,
		existingPatient: existing,
	};
}

type PatientRow = {
	id: string;
	fullName: string;
	phone: string | null;
	email: string | null;
	birthDate: string | null;
	snils?: string | null;
};

export type FindDuplicatesOptions = {
	/** Не показывать совпадения слабее этого порога. */
	readonly minConfidence?: number;
	readonly limit?: number;
};


type SideMetrics = {
	visitsCount: number;
	balanceKopecks: number;
	bonusPoints: number;
};

async function enrichCandidateMetrics(
	executor: TenantDb,
	organizationId: string,
	candidates: DuplicateCandidate[],
): Promise<DuplicateCandidate[]> {
	if (candidates.length === 0) return candidates;
	const idSet = new Set<string>();
	for (const candidate of candidates) {
		idSet.add(candidate.leftPatientId);
		idSet.add(candidate.rightPatientId);
	}
	const patientIds = [...idSet];
	if (patientIds.length === 0) return candidates;

	const [visitCounts, balancesRub, bonusRows] = [
		await executor
			.select({
				patientId: visits.patientId,
				cnt: sql<number>`count(*)::int`,
			})
			.from(visits)
			.where(
				and(
					eq(visits.organizationId, organizationId),
					inArray(visits.patientId, patientIds),
				),
			)
			.groupBy(visits.patientId),
		await patientAccountBalancesRub(organizationId, patientIds, executor),
		await executor
			.select({
				patientId: patientBonusBalances.patientId,
				activePoints: patientBonusBalances.activePoints,
			})
			.from(patientBonusBalances)
			.where(
				and(
					eq(patientBonusBalances.organizationId, organizationId),
					inArray(patientBonusBalances.patientId, patientIds),
				),
			),
	];

	const metricsById = new Map<string, SideMetrics>();
	for (const id of patientIds) {
		const rawRub = balancesRub.get(id);
		const balanceKopecks =
			typeof rawRub === "number" && Number.isFinite(rawRub)
				? rublesToKopecks(rawRub)
				: 0;
		metricsById.set(id, {
			visitsCount: 0,
			balanceKopecks,
			bonusPoints: 0,
		});
	}
	for (const row of visitCounts) {
		const entry = metricsById.get(row.patientId);
		if (entry && Number.isFinite(row.cnt)) {
			entry.visitsCount = row.cnt;
		}
	}
	for (const row of bonusRows) {
		const entry = metricsById.get(row.patientId);
		const parsed = Number(row.activePoints);
		if (entry && Number.isFinite(parsed)) {
			entry.bonusPoints = Math.round(parsed);
		}
	}

	return candidates.map((candidate) => {
		const leftMetrics = metricsById.get(candidate.leftPatientId);
		const rightMetrics = metricsById.get(candidate.rightPatientId);
		return {
			...candidate,
			left: leftMetrics
				? {
						...candidate.left,
						visitsCount: leftMetrics.visitsCount,
						balanceKopecks: leftMetrics.balanceKopecks,
						bonusPoints: leftMetrics.bonusPoints,
					}
				: candidate.left,
			right: rightMetrics
				? {
						...candidate.right,
						visitsCount: rightMetrics.visitsCount,
						balanceKopecks: rightMetrics.balanceKopecks,
						bonusPoints: rightMetrics.bonusPoints,
					}
				: candidate.right,
		};
	});
}

export async function findDuplicateCandidates(
	organizationId: string,
	options: FindDuplicatesOptions = {},
	tx?: TenantDb,
): Promise<DuplicateReport> {
	const minConfidence = Math.max(0, Math.min(1, options.minConfidence ?? 0.3));
	const limit = Math.max(1, Math.min(500, options.limit ?? 100));

	const runScan = async (executor: TenantDb): Promise<DuplicateReport> => {
		const [orgRow] = await executor
			.select({ countryCode: organizations.countryCode })
			.from(organizations)
			.where(eq(organizations.id, organizationId))
			.limit(1);
		const orgCountryCode = orgRow?.countryCode?.trim().toUpperCase() || undefined;

		const rawRows = await executor
			.select({
				id: patients.id,
				fullName: patients.fullName,
				phone: patients.phone,
				email: patients.email,
				birthDate: patients.birthDate,
				administrativeProfile: patients.administrativeProfile,
			})
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.status, "active"),
					isNull(patients.mergedIntoPatientId),
				),
			);

		// Пары, про которые человек уже сказал «это не дубли» или которые объединены.
		const decisions = await executor
			.select({
				leftPatientId: patientDuplicateDecisions.leftPatientId,
				rightPatientId: patientDuplicateDecisions.rightPatientId,
			})
			.from(patientDuplicateDecisions)
			.where(eq(patientDuplicateDecisions.organizationId, organizationId));

		const rows: PatientRow[] = rawRows.map((r) => ({
			id: r.id,
			fullName: r.fullName,
			phone: r.phone,
			email: r.email,
			birthDate: r.birthDate,
			snils:
				isPlainRecord(r.administrativeProfile) &&
				typeof r.administrativeProfile.snils === "string"
					? r.administrativeProfile.snils
					: null,
		}));
		const hidden = new Set(
			decisions.map((row) => pairKey(row.leftPatientId, row.rightPatientId)),
		);

		const byName = new Map<string, PatientRow[]>();
		const byPhone = new Map<string, PatientRow[]>();
		const byEmail = new Map<string, PatientRow[]>();
		const bySnils = new Map<string, PatientRow[]>();
		const byBirthDate = new Map<string, PatientRow[]>();

		for (const row of rows) {
			const name = nameKey(row.fullName);
			if (name) {
				const bucket = byName.get(name) ?? [];
				bucket.push(row);
				byName.set(name, bucket);
			}
			const pKeys = phoneKeys(row.phone, orgCountryCode);
			for (const phone of pKeys) {
				const bucket = byPhone.get(phone) ?? [];
				bucket.push(row);
				byPhone.set(phone, bucket);
			}
			const email = row.email?.trim().toLowerCase();
			if (email) {
				const bucket = byEmail.get(email) ?? [];
				bucket.push(row);
				byEmail.set(email, bucket);
			}
			const snils = snilsKey(row.snils);
			if (snils) {
				const bucket = bySnils.get(snils) ?? [];
				bucket.push(row);
				bySnils.set(snils, bucket);
			}
			const birthDate = row.birthDate?.trim();
			if (birthDate) {
				const bucket = byBirthDate.get(birthDate) ?? [];
				bucket.push(row);
				byBirthDate.set(birthDate, bucket);
			}
		}

		/** Сильнейшая причина на пару: одна пара не должна показываться трижды. */
		const strongest = new Map<string, DuplicateCandidate>();

		const consider = (
			left: PatientRow,
			right: PatientRow,
			reason: DuplicateReason,
		) => {
			const key = pairKey(left.id, right.id);
			if (hidden.has(key)) return;

			const meta = REASON_META[reason];
			if (meta.confidence < minConfidence) return;

			const existing = strongest.get(key);
			if (existing && existing.confidence >= meta.confidence) return;

			// Порядок в паре устойчив, чтобы список не «прыгал» между запросами.
			const [first, second] = left.id < right.id ? [left, right] : [right, left];
			const side = (row: PatientRow): DuplicateSide => ({
				patientId: row.id,
				fullName: row.fullName,
				phone: row.phone,
				birthDate: row.birthDate,
				email: row.email,
				snils: row.snils ?? null,
			});
			strongest.set(key, {
				leftPatientId: first.id,
				leftName: first.fullName,
				left: side(first),
				rightPatientId: second.id,
				rightName: second.fullName,
				right: side(second),
				reason,
				confidence: meta.confidence,
				explanation: meta.explanation,
				caution: meta.caution,
			});
		};

		for (const bucket of byName.values()) {
			if (bucket.length < 2) continue;
			for (let i = 0; i < bucket.length; i += 1) {
				for (let j = i + 1; j < bucket.length; j += 1) {
					const left = bucket[i];
					const right = bucket[j];
					if (!left || !right) continue;
					if (left.birthDate && right.birthDate) {
						if (left.birthDate === right.birthDate)
							consider(left, right, "same_name_and_birth_date");
						// Одинаковое имя и РАЗНЫЕ даты рождения — это два разных человека,
						// а не дубль. Такую пару не предлагаем вовсе.
						continue;
					}
					consider(left, right, "same_name_birth_date_unknown");
				}
			}
		}

		for (const bucket of byPhone.values()) {
			if (bucket.length < 2) continue;
			for (let i = 0; i < bucket.length; i += 1) {
				for (let j = i + 1; j < bucket.length; j += 1) {
					const left = bucket[i];
					const right = bucket[j];
					if (!left || !right) continue;
					// Разные даты рождения при одном телефоне — почти наверняка родня.
					if (
						left.birthDate &&
						right.birthDate &&
						left.birthDate !== right.birthDate
					)
						continue;
					const sameSurname = areSurnamesMatching(
						surnameOf(left.fullName),
						surnameOf(right.fullName),
					);
					consider(
						left,
						right,
						sameSurname ? "same_phone_and_surname" : "same_phone_only",
					);
				}
			}
		}

		for (const bucket of byEmail.values()) {
			if (bucket.length < 2) continue;
			for (let i = 0; i < bucket.length; i += 1) {
				for (let j = i + 1; j < bucket.length; j += 1) {
					const left = bucket[i];
					const right = bucket[j];
					if (!left || !right) continue;
					if (
						left.birthDate &&
						right.birthDate &&
						left.birthDate !== right.birthDate
					)
						continue;
					consider(left, right, "same_email");
				}
			}
		}

		for (const bucket of bySnils.values()) {
			if (bucket.length < 2) continue;
			for (let i = 0; i < bucket.length; i += 1) {
				for (let j = i + 1; j < bucket.length; j += 1) {
					const left = bucket[i];
					const right = bucket[j];
					if (!left || !right) continue;
					consider(left, right, "same_snils");
				}
			}
		}

		// Опечатки в ФИО (1–2 буквы, ё/е, гомоглифы, переставленные слова) при совпадении даты рождения.
		for (const bucket of byBirthDate.values()) {
			if (bucket.length < 2 || bucket.length > 50) continue;
			for (let i = 0; i < bucket.length; i += 1) {
				for (let j = i + 1; j < bucket.length; j += 1) {
					const left = bucket[i];
					const right = bucket[j];
					if (!left || !right) continue;
					if (nameKey(left.fullName) === nameKey(right.fullName)) continue;
					if (nameFuzzySimilarity(left.fullName, right.fullName) >= 0.8) {
						consider(left, right, "same_name_and_birth_date");
					}
				}
			}
		}

		const topCandidates = [...strongest.values()]
			.sort(
				(a, b) =>
					b.confidence - a.confidence || a.leftName.localeCompare(b.leftName),
			)
			.slice(0, limit);

		const candidates = await enrichCandidateMetrics(
			executor,
			organizationId,
			topCandidates,
		);

		return {
			candidates,
			examinedPatients: rows.length,
			dismissedPairs: hidden.size,
			note:
				"Пары по одному телефону показываются с низкой уверенностью и пометкой: чаще всего это " +
				"родственники, а не один человек. Не предлагаются вовсе только полные тёзки с разными " +
				"датами рождения — это заведомо разные люди.",
		};
	};

	return tx ? runScan(tx) : withTenantReadCtx(organizationId, runScan);
}

/** Сводка для карточки пациента: есть ли у него вероятные дубли (O(candidates) вместо O(N²) полного дампа). */
export async function duplicatesForPatient(
	organizationId: string,
	patientId: string,
	tx?: TenantDb,
): Promise<DuplicateCandidate[]> {
	const minConfidence = 0.3;

	const runForPatient = async (executor: TenantDb): Promise<DuplicateCandidate[]> => {
		const [orgRow] = await executor
			.select({ countryCode: organizations.countryCode })
			.from(organizations)
			.where(eq(organizations.id, organizationId))
			.limit(1);
		const orgCountryCode = orgRow?.countryCode?.trim().toUpperCase() || undefined;

		const [targetRow] = await executor
			.select({
				id: patients.id,
				fullName: patients.fullName,
				phone: patients.phone,
				email: patients.email,
				birthDate: patients.birthDate,
				administrativeProfile: patients.administrativeProfile,
			})
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, patientId),
					eq(patients.status, "active"),
					isNull(patients.mergedIntoPatientId),
				),
			)
			.limit(1);

		if (!targetRow) {
			return [];
		}

		const decisionRows = await executor
			.select({
				leftPatientId: patientDuplicateDecisions.leftPatientId,
				rightPatientId: patientDuplicateDecisions.rightPatientId,
			})
			.from(patientDuplicateDecisions)
			.where(
				and(
					eq(patientDuplicateDecisions.organizationId, organizationId),
					or(
						eq(patientDuplicateDecisions.leftPatientId, patientId),
						eq(patientDuplicateDecisions.rightPatientId, patientId),
					),
				),
			);
		const candidateRows = await queryPatientDuplicateCandidates(
			organizationId,
			{
				fullName: targetRow.fullName,
				phone: targetRow.phone,
				email: targetRow.email,
				birthDate: targetRow.birthDate,
				administrativeProfile: isPlainRecord(targetRow.administrativeProfile)
					? targetRow.administrativeProfile
					: null,
			},
			executor,
			patientId,
		);

		if (candidateRows.length === 0) {
			return [];
		}

		const toRow = (r: {
			id: string;
			fullName: string;
			phone?: string | null | undefined;
			email?: string | null | undefined;
			birthDate?: string | null | undefined;
			administrativeProfile?: Record<string, unknown> | unknown | null | undefined;
		}): PatientRow => ({
			id: r.id,
			fullName: r.fullName,
			phone: r.phone ?? null,
			email: r.email ?? null,
			birthDate: r.birthDate ?? null,
			snils:
				isPlainRecord(r.administrativeProfile) &&
				typeof r.administrativeProfile.snils === "string"
					? r.administrativeProfile.snils
					: null,
		});

		const target = toRow(targetRow);
		const hidden = new Set(
			decisionRows.map((row) => pairKey(row.leftPatientId, row.rightPatientId)),
		);
		const targetName = nameKey(target.fullName);
		const targetPhones = new Set(phoneKeys(target.phone, orgCountryCode));
		const targetEmail = target.email?.trim().toLowerCase() ?? "";
		const targetSnils = snilsKey(target.snils);

		const strongest = new Map<string, DuplicateCandidate>();
		const consider = (right: PatientRow, reason: DuplicateReason) => {
			const key = pairKey(target.id, right.id);
			if (hidden.has(key)) return;
			const meta = REASON_META[reason];
			if (meta.confidence < minConfidence) return;
			const existing = strongest.get(key);
			if (existing && existing.confidence >= meta.confidence) return;

			const [first, second] = target.id < right.id ? [target, right] : [right, target];
			const side = (row: PatientRow): DuplicateSide => ({
				patientId: row.id,
				fullName: row.fullName,
				phone: row.phone,
				birthDate: row.birthDate,
				email: row.email,
				snils: row.snils ?? null,
			});
			strongest.set(key, {
				leftPatientId: first.id,
				leftName: first.fullName,
				left: side(first),
				rightPatientId: second.id,
				rightName: second.fullName,
				right: side(second),
				reason,
				confidence: meta.confidence,
				explanation: meta.explanation,
				caution: meta.caution,
			});
		};

		for (const rawCandidate of candidateRows) {
			const candidate = toRow(rawCandidate);
			if (candidate.id === target.id) continue;

			if (targetName && nameKey(candidate.fullName) === targetName) {
				if (target.birthDate && candidate.birthDate) {
					if (target.birthDate === candidate.birthDate) {
						consider(candidate, "same_name_and_birth_date");
					}
				} else {
					consider(candidate, "same_name_birth_date_unknown");
				}
			} else if (
				target.birthDate &&
				candidate.birthDate &&
				target.birthDate === candidate.birthDate &&
				nameFuzzySimilarity(target.fullName, candidate.fullName) >= 0.8
			) {
				consider(candidate, "same_name_and_birth_date");
			}

			const candidatePhones = phoneKeys(candidate.phone, orgCountryCode);
			if (
				targetPhones.size > 0 &&
				candidatePhones.some((p) => targetPhones.has(p)) &&
				!(target.birthDate && candidate.birthDate && target.birthDate !== candidate.birthDate)
			) {
				const sameSurname = areSurnamesMatching(
					surnameOf(target.fullName),
					surnameOf(candidate.fullName),
				);
				consider(candidate, sameSurname ? "same_phone_and_surname" : "same_phone_only");
			}

			const candidateEmail = candidate.email?.trim().toLowerCase() ?? "";
			if (
				targetEmail &&
				candidateEmail === targetEmail &&
				!(target.birthDate && candidate.birthDate && target.birthDate !== candidate.birthDate)
			) {
				consider(candidate, "same_email");
			}

			if (targetSnils && snilsKey(candidate.snils) === targetSnils) {
				consider(candidate, "same_snils");
			}
		}

		const sorted = [...strongest.values()].sort(
			(a, b) => b.confidence - a.confidence || a.leftName.localeCompare(b.leftName),
		);
		return enrichCandidateMetrics(executor, organizationId, sorted);
	};

	return tx ? runForPatient(tx) : withTenantReadCtx(organizationId, runForPatient);
}

/** Проверка существования пациента в организации — нужна маршрутам. */
export async function patientBelongsToOrganization(
	organizationId: string,
	patientId: string,
	tx?: TenantDb,
): Promise<boolean> {
	const check = async (executor: TenantDb) => {
		const [row] = await executor
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(
					eq(patients.id, patientId),
					eq(patients.organizationId, organizationId),
				),
			)
			.limit(1);
		return Boolean(row);
	};
	return tx ? check(tx) : withTenantReadCtx(organizationId, check);
}

export type PatientDuplicateOptions = {
	requireDistinguishingData?: boolean | undefined;
	defaultCountryCode?: string | null | undefined;
};

export type PatientDuplicateCandidate = {
	readonly id: string;
	readonly status?: string | null | undefined;
	readonly fullName: string;
	readonly birthDate?: string | null | undefined;
	readonly phone?: string | null | undefined;
	readonly snils?: string | null | undefined;
	readonly mergedIntoPatientId?: string | null | undefined;
	readonly administrativeProfile?: Record<string, unknown> | null | undefined;
};

export type PatientDuplicateInput = {
	readonly fullName?: string | null | undefined;
	readonly birthDate?: string | null | undefined;
	readonly phone?: string | null | undefined;
	readonly snils?: string | null | undefined;
	readonly administrativeProfile?: Record<string, unknown> | null | undefined;
};

export type PatientDuplicateResult = {
	readonly isDuplicate: boolean;
	readonly isNameOnlyDuplicate: boolean;
	readonly candidate: PatientDuplicateCandidate;
	readonly matchScore: number;
	readonly matchConfidencePercent: number;
	readonly reasons: string[];
	readonly explanation: string;
	readonly caution: string | null;
};

/**
 * Строгий поиск вероятного дубля для входящих данных пациента.
 * Поддерживает эвристики опечаток Qwerty/Йцукен и транслитерации латиницы.
 */
export function findPatientDuplicate(
	patientsList: readonly PatientDuplicateCandidate[],
	input: PatientDuplicateInput,
	ignoredPatientId?: string,
	options: PatientDuplicateOptions = {},
): PatientDuplicateResult | null {
	if (!input.fullName && !input.birthDate && !input.phone && !input.snils) {
		return null;
	}

	const candidatesToTry: PatientDuplicateInput[] = [input];
	if (input.fullName && /[a-zA-Z]/.test(input.fullName)) {
		const qwertyConverted = convertQwertyMistype(input.fullName);
		if (qwertyConverted !== input.fullName) {
			candidatesToTry.push({ ...input, fullName: qwertyConverted });
		}
		const transliterated = transliterateLatinToCyrillic(input.fullName);
		if (transliterated !== input.fullName && transliterated !== qwertyConverted) {
			candidatesToTry.push({ ...input, fullName: transliterated });
		}
	}

	let bestMatch: PatientDuplicateResult | null = null;

	for (const trialInput of candidatesToTry) {
		for (const patient of patientsList) {
			if (patient.id === ignoredPatientId) continue;
			if (patient.status !== "active" || patient.mergedIntoPatientId) continue;

			const evaluation = evaluatePatientMatch(
				{
					id: patient.id,
					fullName: patient.fullName,
					birthDate: patient.birthDate,
					phone: patient.phone,
					snils:
						patient.snils ??
						extractProfileSnils(patient.administrativeProfile) ??
						null,
					status: patient.status,
					mergedIntoPatientId: patient.mergedIntoPatientId,
					administrativeProfile: patient.administrativeProfile,
				},
				{
					fullName: trialInput.fullName ?? "",
					birthDate: trialInput.birthDate,
					phone: trialInput.phone,
					snils:
						trialInput.snils ??
						extractProfileSnils(trialInput.administrativeProfile) ??
						null,
					administrativeProfile: trialInput.administrativeProfile,
				},
				options,
			);

			if (evaluation && evaluation.isDuplicate) {
				if (!bestMatch || evaluation.matchScore > bestMatch.matchScore) {
					bestMatch = {
						isDuplicate: true,
						isNameOnlyDuplicate: evaluation.isNameOnlyDuplicate,
						candidate: patient,
						matchScore: evaluation.matchScore,
						matchConfidencePercent: evaluation.matchConfidencePercent,
						reasons: evaluation.reasons,
						explanation: evaluation.explanation,
						caution: evaluation.caution,
					};
				}
			}
		}
		if (bestMatch && bestMatch.matchScore >= 0.95) break;
	}

	return bestMatch;
}

