/**
 * scale100kGenerator.ts — Детерминированный потоковый генератор 100 000 строк (F-12)
 * для стресс-бенчмарка под `--max-old-space-size=1536` без материализации в RAM.
 */
import { rublesToKopecks } from "@dental/shared";

export interface Scale100kBatchYield {
	kind: "patient" | "visit" | "payment";
	firstRowNumber: number;
	rows: string[][];
}

export interface Scale100kPlanSummary {
	patientsCount: number;
	visitsCount: number;
	paymentsCount: number;
	totalRows: number;
	expectedNetPaymentsKopecks: bigint;
}

const KOPECK_SUFFIXES = [1, 33, 99, 50, 17, 67, 83, 0] as const;

const SYNTHETIC_SURNAME_PARTS = [
	"Абрикосов", "Багратов", "Веселов", "Гордеев", "Дронов", "Елисеев", "Журавлев", "Звонарев",
	"Измайлов", "Калинин", "Лаврентьев", "Макаров", "Нестеров", "Орловский", "Пахомов", "Разумов",
	"Савельев", "Тарасов", "Уваров", "Филатов", "Харитонов", "Цветков", "Черкасов", "Шестаков",
	"Щербаков", "Юдинцев", "Яковлев", "Алмазов", "Березин", "Воронов", "Громов", "Давыдов",
	"Ермаков", "Жданов", "Захаров", "Игнатьев", "Карпов", "Лебедев", "Мельников", "Новиков",
] as const;

const SYNTHETIC_NAME_PARTS = [
	"Авдей", "Борис", "Вадим", "Глеб", "Даниил", "Егор", "Захар", "Илья", "Кирилл", "Леонид",
	"Максим", "Никита", "Олег", "Павел", "Роман", "Сергей", "Тимур", "Филипп", "Юрий", "Яков",
	"Алина", "Вера", "Дарья", "Елена", "Жанна", "Инна", "Кира", "Лидия", "Мария", "Нина",
] as const;

const SYNTHETIC_PATRONYM_PARTS = [
	"Александрович", "Алексеевич", "Анатольевич", "Андреевич", "Антонович", "Аркадьевич",
	"Артемович", "Борисович", "Вадимович", "Валентинович", "Валерьевич", "Васильевич",
	"Викторович", "Витальевич", "Владимирович", "Владиславович", "Вячеславович", "Геннадьевич",
	"Георгиевич", "Григорьевич", "Данилович", "Денисович", "Дмитриевич", "Евгеньевич",
	"Егорович", "Иванович", "Игоревич", "Ильич", "Кириллович", "Константинович",
	"Леонидович", "Максимович", "Михайлович", "Николаевич", "Олегович", "Павлович", "Петрович",
] as const;

function buildSyntheticUniqueFullName(index: number): string {
	const s1 = SYNTHETIC_SURNAME_PARTS[index % SYNTHETIC_SURNAME_PARTS.length] ?? "Тестов";
	const n1 =
		SYNTHETIC_NAME_PARTS[
			Math.floor(index / SYNTHETIC_SURNAME_PARTS.length) % SYNTHETIC_NAME_PARTS.length
		] ?? "Пациент";
	const p1 =
		SYNTHETIC_PATRONYM_PARTS[
			Math.floor(index / (SYNTHETIC_SURNAME_PARTS.length * SYNTHETIC_NAME_PARTS.length)) %
				SYNTHETIC_PATRONYM_PARTS.length
		] ?? "Иванович";
	return `${s1} ${n1} ${p1}`;
}

/** Вычисляет точную копеечную сумму для индекса платежа (`.01 / .33 / .99` без IEEE-754). */
export function deterministicPaymentKopecks(paymentIndex: number): number {
	const baseRubles = 500 + (paymentIndex % 15) * 250;
	const kopecks = KOPECK_SUFFIXES[paymentIndex % KOPECK_SUFFIXES.length] ?? 0;
	return rublesToKopecks(baseRubles) + kopecks;
}

/**
 * Потоковый генератор F-12 (`100 000` строк: 20K пациентов + 40K визитов + 40K платежей).
 * Выдаёт пачки строго по `chunkSize` (по умолчанию 1000), не создавая 100K-массив в RAM.
 */
export function* streamScale100kFixtureChunks(options?: {
	patientsCount?: number | undefined;
	visitsCount?: number | undefined;
	paymentsCount?: number | undefined;
	chunkSize?: number | undefined;
}): Generator<Scale100kBatchYield, Scale100kPlanSummary> {
	const patientsCount = options?.patientsCount ?? 20_000;
	const visitsCount = options?.visitsCount ?? 40_000;
	const paymentsCount = options?.paymentsCount ?? 40_000;
	const chunkSize = Math.max(250, options?.chunkSize ?? 1_000);

	// 1. 20 000 уникальных синтетических пациентов
	for (let start = 0; start < patientsCount; start += chunkSize) {
		const end = Math.min(patientsCount, start + chunkSize);
		const rows: string[][] = [];
		for (let i = start; i < end; i += 1) {
			const num = String(i + 1).padStart(6, "0");
			const suffix = String(100000000 + i).padStart(9, "0");
			const day = String(1 + (i % 28)).padStart(2, "0");
			const month = String(1 + (Math.floor(i / 28) % 12)).padStart(2, "0");
			const year = String(1940 + (Math.floor(i / 336) % 60));
			rows.push([
				`S100-P-${num}`,
				buildSyntheticUniqueFullName(i),
				`+79${suffix}`,
				`${year}-${month}-${day}`,
			]);
		}
		yield { kind: "patient", firstRowNumber: start + 2, rows };
	}

	// 2. 40 000 клинических приёмов
	for (let start = 0; start < visitsCount; start += chunkSize) {
		const end = Math.min(visitsCount, start + chunkSize);
		const rows: string[][] = [];
		for (let i = start; i < end; i += 1) {
			const pIdx = i % patientsCount;
			const pNum = String(pIdx + 1).padStart(6, "0");
			const vNum = String(i + 1).padStart(6, "0");
			const day = String(1 + (i % 28)).padStart(2, "0");
			const month = String(1 + ((i >> 5) % 12)).padStart(2, "0");
			rows.push([
				`S100-V-${vNum}`,
				`S100-P-${pNum}`,
				`2025-${month}-${day} 10:00`,
				"Плановая санация полости рта",
				"K02.1",
			]);
		}
		yield { kind: "visit", firstRowNumber: start + 2, rows };
	}

	// 3. 40 000 платежей с копейками .01 / .33 / .99 (и периодическими возвратами /20)
	let expectedNet = 0n;
	for (let start = 0; start < paymentsCount; start += chunkSize) {
		const end = Math.min(paymentsCount, start + chunkSize);
		const rows: string[][] = [];
		for (let i = start; i < end; i += 1) {
			const pIdx = i % patientsCount;
			const vIdx = i % visitsCount;
			const pNum = String(pIdx + 1).padStart(6, "0");
			const vNum = String(vIdx + 1).padStart(6, "0");
			const payNum = String(i + 1).padStart(6, "0");
			const kop = deterministicPaymentKopecks(i);
			const isRefund = i % 20 === 19; // Каждый 20-й — возврат меньшей суммы, чтобы нетто > 0
			const signedKop = isRefund ? -Math.floor(kop / 2) : kop;
			expectedNet += BigInt(signedKop);
			rows.push([
				`S100-PAY-${payNum}`,
				`S100-P-${pNum}`,
				`S100-V-${vNum}`,
				String(signedKop),
				isRefund ? "refund" : "payment",
				i % 2 === 0 ? "card" : "cash",
				"2025-10-15",
			]);
		}
		yield { kind: "payment", firstRowNumber: start + 2, rows };
	}

	return {
		patientsCount,
		visitsCount,
		paymentsCount,
		totalRows: patientsCount + visitsCount + paymentsCount,
		expectedNetPaymentsKopecks: expectedNet,
	};
}
