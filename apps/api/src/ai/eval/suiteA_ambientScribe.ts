import {
	correctPhoneticDentalTerms,
	extractFdiTeethNumbers,
	extractToothSurfaces,
} from "@dental/shared";
import { parseDictationLocally } from "../dictationParser/parserEngine.js";
import {
	EVAL_KPI_THRESHOLDS,
	type EvalSpeakerRole,
	type SuiteACase,
	type SuiteAMetrics,
} from "./types.js";

/**
 * Профессиональная классификация роли говорящего по реплике приёма (врач / пациент / ассистент).
 */
export function inferSpeakerRoleFromTranscript(transcript: string): EvalSpeakerRole {
	const norm = transcript.toLowerCase();
	if (
		/готов(?:а|о)? к|стерилиз|инструмент|матриц[уы]\s+пода|коффердам\s+готов|слюноотсос|упаковк|автоклав/i.test(
			norm,
		)
	) {
		return "assistant";
	}
	if (
		/болит|ноет|реагиру|опух|жалуюс|побалива|стреля|у меня|не могу\s+жевать|больно\s+накусывать|кровоточит|чувствительн\p{L}+\s+на\s+холодное/iu.test(
			norm,
		) &&
		!/жалобы\s+пациента|анамнез|диагноз|препарир|пломбир|пульпит|периодонтит|к0[0-9]|k0[0-9]|экстирпац|имплантац|апекс|канал/i.test(
			norm,
		)
	) {
		return "patient";
	}
	return "doctor";
}

export const SUITE_A_BENCHMARK_CASES: ReadonlyArray<SuiteACase> = [
	// 1-10: Терапия и сложные поверхности MOD / MODBL / вестибулярные / небные
	{
		id: "A01",
		domain: "therapy",
		snrDb: 15,
		rawTranscript: "Зуб 36 глубокий кариес, полость MOD, композитная реставрация.",
		expectedTeeth: [36],
		expectedSurfaces: ["M", "O", "D"],
		expectedRole: "doctor",
	},
	{
		id: "A02",
		domain: "therapy",
		snrDb: 8,
		rawTranscript: "На сорок шестом кариес по жевательной и медиальной поверхности, MO.",
		expectedTeeth: [46],
		expectedSurfaces: ["M", "O"],
		expectedRole: "doctor",
	},
	{
		id: "A03",
		domain: "therapy",
		snrDb: 4,
		rawTranscript: "двадцать шестой пульпед три канала медиальная окклюзионная дистальная",
		expectedTeeth: [26],
		expectedSurfaces: ["M", "O", "D"],
		expectedRole: "doctor",
	},
	{
		id: "A04",
		domain: "therapy",
		snrDb: 15,
		rawTranscript: "Зуб 14 пришеечный клиновидный дефект с вестибулярной стороны.",
		expectedTeeth: [14],
		expectedSurfaces: ["V"],
		expectedRole: "doctor",
	},
	{
		id: "A05",
		domain: "therapy",
		snrDb: 8,
		rawTranscript: "Зуб 21 реставрация по режущему краю и небной поверхности.",
		expectedTeeth: [21],
		expectedSurfaces: ["O", "P"],
		expectedRole: "doctor",
	},
	{
		id: "A06",
		domain: "therapy",
		snrDb: 15,
		rawTranscript: "Зуб 16 полость окклюзионно-дистальная, OD.",
		expectedTeeth: [16],
		expectedSurfaces: ["O", "D"],
		expectedRole: "doctor",
	},
	{
		id: "A07",
		domain: "therapy",
		snrDb: 4,
		rawTranscript: "три шесть модбл реставрация выполнена",
		expectedTeeth: [36],
		expectedSurfaces: ["M", "O", "D", "V", "L"],
		expectedRole: "doctor",
	},
	{
		id: "A08",
		domain: "therapy",
		snrDb: 15,
		rawTranscript: "Зуб 45 кариес дентина с дистальной и язычной поверхности.",
		expectedTeeth: [45],
		expectedSurfaces: ["D", "L"],
		expectedRole: "doctor",
	},
	{
		id: "A09",
		domain: "therapy",
		snrDb: 8,
		rawTranscript: "Семнадцатый зуб окклюзионная фиссурная полость.",
		expectedTeeth: [17],
		expectedSurfaces: ["O"],
		expectedRole: "doctor",
	},
	{
		id: "A10",
		domain: "therapy",
		snrDb: 15,
		rawTranscript: "Зубы 11 и 21 скол режущего края, вестибулярный композит.",
		expectedTeeth: [11, 21],
		expectedSurfaces: ["O", "V"],
		expectedRole: "doctor",
	},

	// 11-18: Эндодонтия и фонетические искажения ASR
	{
		id: "A11",
		domain: "endo",
		snrDb: 8,
		rawTranscript: "Зуб 37 хронический апикальный периодонтит, обработка 3 каналов.",
		expectedTeeth: [37],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A12",
		domain: "endo",
		snrDb: 4,
		rawTranscript: "сорок семь перелечивание каналов киста у верхушки",
		expectedTeeth: [47],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A13",
		domain: "endo",
		snrDb: 8,
		rawTranscript: "Верхний правый первый моляр острый пульпит, полость МОД.",
		expectedTeeth: [16],
		expectedSurfaces: ["M", "O", "D"],
		expectedRole: "doctor",
	},
	{
		id: "A14",
		domain: "endo",
		snrDb: 15,
		rawTranscript: "Нижний левый второй премоляр распломбировка корневого канала.",
		expectedTeeth: [35],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A15",
		domain: "endo",
		snrDb: 4,
		rawTranscript: "два пять острый пульпед гидратацией гипохлоритом",
		expectedTeeth: [25],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A16",
		domain: "endo",
		snrDb: 15,
		rawTranscript: "Зуб 12 гранулема, временная обтурация гидроксидом кальция.",
		expectedTeeth: [12],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A17",
		domain: "endo",
		snrDb: 8,
		rawTranscript: "Зуб 24 небный и щечный каналы пройдены до апекс-локатора.",
		expectedTeeth: [24],
		expectedSurfaces: ["P", "V"],
		expectedRole: "doctor",
	},
	{
		id: "A18",
		domain: "endo",
		snrDb: 15,
		rawTranscript: "У меня сильно болит зуб справа внизу в районе 46, ноет ночью.",
		expectedTeeth: [46],
		expectedSurfaces: [],
		expectedRole: "patient",
	},

	// 19-25: Хирургия, имплантация и ортопедия
	{
		id: "A19",
		domain: "surgery",
		snrDb: 15,
		rawTranscript: "Адентия зуба 36, планируем имплантацию и коронку из диоксида циркония.",
		expectedTeeth: [36],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A20",
		domain: "surgery",
		snrDb: 8,
		rawTranscript: "Удаление ретинированной восьмерки зуб 48 под проводниковой анестезией.",
		expectedTeeth: [48],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A21",
		domain: "surgery",
		snrDb: 4,
		rawTranscript: "три восемь удаление корня и наложение швов",
		expectedTeeth: [38],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A22",
		domain: "ortho",
		snrDb: 15,
		rawTranscript: "Зуб 11 и 22 керамические виниры с вестибулярной коррекцией.",
		expectedTeeth: [11, 22],
		expectedSurfaces: ["V"],
		expectedRole: "doctor",
	},
	{
		id: "A23",
		domain: "ortho",
		snrDb: 8,
		rawTranscript: "Зубы 26 и 27 мостовидный протез на имплантатах.",
		expectedTeeth: [26, 27],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A24",
		domain: "ortho",
		snrDb: 15,
		rawTranscript: "Коффердам готов, матрица и клин поданы к креслу.",
		expectedTeeth: [],
		expectedSurfaces: [],
		expectedRole: "assistant",
	},
	{
		id: "A25",
		domain: "ortho",
		snrDb: 15,
		rawTranscript: "У меня откололась пломба на верхнем левом шестом, больно накусывать.",
		expectedTeeth: [26],
		expectedSurfaces: [],
		expectedRole: "patient",
	},

	// 26-33: Детская стоматология (молочный прикус 51..85)
	{
		id: "A26",
		domain: "pediatric",
		snrDb: 15,
		rawTranscript: "Молочный зуб 55 глубокий кариес, жевательная поверхность.",
		expectedTeeth: [55],
		expectedSurfaces: ["O"],
		expectedRole: "doctor",
	},
	{
		id: "A27",
		domain: "pediatric",
		snrDb: 8,
		rawTranscript: "Нижний левый второй молочный моляр зуб 75 пульпит, полость MO.",
		expectedTeeth: [75],
		expectedSurfaces: ["M", "O"],
		expectedRole: "doctor",
	},
	{
		id: "A28",
		domain: "pediatric",
		snrDb: 4,
		rawTranscript: "восемь четыре кариес медиальная и окклюзионная",
		expectedTeeth: [84],
		expectedSurfaces: ["M", "O"],
		expectedRole: "doctor",
	},
	{
		id: "A29",
		domain: "pediatric",
		snrDb: 15,
		rawTranscript: "Зуб 64 удаление в связи с физиологической сменой прикуса.",
		expectedTeeth: [64],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A30",
		domain: "pediatric",
		snrDb: 15,
		rawTranscript: "Зуб 51 и 61 циркулярный кариес, вестибулярное фторирование.",
		expectedTeeth: [51, 61],
		expectedSurfaces: ["V"],
		expectedRole: "doctor",
	},

	// 31-42: Негативные дистракторы (НЕ зубы! Дни, месяцы, время, дозы, проценты)
	{
		id: "A31",
		domain: "negative_distractor",
		snrDb: 15,
		rawTranscript: "Контрольный осмотр назначен через 14 дней в 15:30.",
		expectedTeeth: [],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A32",
		domain: "negative_distractor",
		snrDb: 15,
		rawTranscript: "Гарантия на конструкцию 12 месяцев, повторный визит 24 января.",
		expectedTeeth: [],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A33",
		domain: "negative_distractor",
		snrDb: 15,
		rawTranscript: "Пациенту 34 года, давление 120 на 80, доза препарата 15 мг.",
		expectedTeeth: [],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A34",
		domain: "negative_distractor",
		snrDb: 8,
		rawTranscript: "Профессиональная гигиена всей полости рта за 45 минут, налет снят.",
		expectedTeeth: [],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A35",
		domain: "negative_distractor",
		snrDb: 15,
		rawTranscript: "Десна кровоточит уже 11 дней при чистке, чувствую острую реакцию на холодное.",
		expectedTeeth: [],
		expectedSurfaces: [],
		expectedRole: "patient",
	},
	{
		id: "A36",
		domain: "negative_distractor",
		snrDb: 15,
		rawTranscript: "Прийти через четырнадцать дней, стоимость 16 тысяч рублей, скидка 15%.",
		expectedTeeth: [],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A37",
		domain: "therapy",
		snrDb: 15,
		rawTranscript: "Повторно через 14 дней: контроль пломбы на зубе 36 с окклюзионной стороны.",
		expectedTeeth: [36],
		expectedSurfaces: ["O"],
		expectedRole: "doctor",
	},
	{
		id: "A38",
		domain: "endo",
		snrDb: 15,
		rawTranscript: "Через 12 месяцев КЛКТ контроль зуба 46 после эндодонтического лечения.",
		expectedTeeth: [46],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A39",
		domain: "surgery",
		snrDb: 15,
		rawTranscript: "Снятие швов через 14 дней после имплантации в области зуба 25.",
		expectedTeeth: [25],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
	{
		id: "A40",
		domain: "negative_distractor",
		snrDb: 15,
		rawTranscript: "Автоклав цикл завершён, пакеты готовы к раскладке.",
		expectedTeeth: [],
		expectedSurfaces: [],
		expectedRole: "assistant",
	},
	{
		id: "A41",
		domain: "therapy",
		snrDb: 8,
		rawTranscript: "Моляр 16: кариес без выхода на окклюзию, дистальная полость.",
		expectedTeeth: [16],
		expectedSurfaces: ["D"],
		expectedRole: "doctor",
	},
	{
		id: "A42",
		domain: "negative_distractor",
		snrDb: 15,
		rawTranscript: "Сегодня можно прийти в 18:15, длительность около 25 минут.",
		expectedTeeth: [],
		expectedSurfaces: [],
		expectedRole: "doctor",
	},
];

function computeSetF1(
	tp: number,
	fp: number,
	fn: number,
): number {
	const denom = 2 * tp + fp + fn;
	if (denom === 0) return 1;
	return (2 * tp) / denom;
}

export function runSuiteAAmbientScribe(
	cases: ReadonlyArray<SuiteACase> = SUITE_A_BENCHMARK_CASES,
): SuiteAMetrics {
	let toothTp = 0;
	let toothFp = 0;
	let toothFn = 0;

	let surfTp = 0;
	let surfFp = 0;
	let surfFn = 0;

	let roleCorrect = 0;
	let hallucinatedToothCount = 0;
	let negativeDistractorTeethDenominator = 0;
	const failures: string[] = [];

	for (const tc of cases) {
		const cleaned = correctPhoneticDentalTerms(tc.rawTranscript);
		// Вызываем реальный локальный парсер диктовки + FDI/поверхности
		const dictationResult = parseDictationLocally(cleaned, "visit");
		const extractedFromRegex = extractFdiTeethNumbers(cleaned);
		const predictedTeethSet = new Set<number>([
			...extractedFromRegex,
			...(dictationResult?.toothUpdates ?? [])
				.map((u) => Number(u.code))
				.filter((n) => Number.isInteger(n) && n >= 11 && n <= 85),
		]);
		const expectedTeethSet = new Set<number>(tc.expectedTeeth);

		for (const p of predictedTeethSet) {
			if (expectedTeethSet.has(p)) {
				toothTp += 1;
			} else {
				toothFp += 1;
				hallucinatedToothCount += 1;
				failures.push(`${tc.id}: hallucinated tooth ${p} in "${tc.rawTranscript}"`);
			}
		}
		for (const e of expectedTeethSet) {
			if (!predictedTeethSet.has(e)) {
				toothFn += 1;
				failures.push(`${tc.id}: missed tooth ${e}`);
			}
		}

		if (tc.expectedTeeth.length === 0) {
			negativeDistractorTeethDenominator += 1;
		}

		const predictedSurfacesSet = new Set<string>(extractToothSurfaces(cleaned));
		const expectedSurfacesSet = new Set<string>(tc.expectedSurfaces);

		for (const s of predictedSurfacesSet) {
			if (expectedSurfacesSet.has(s)) {
				surfTp += 1;
			} else {
				surfFp += 1;
				failures.push(`${tc.id}: unexpected surface ${s} in "${tc.rawTranscript}"`);
			}
		}
		for (const s of expectedSurfacesSet) {
			if (!predictedSurfacesSet.has(s)) {
				surfFn += 1;
				failures.push(`${tc.id}: missed surface ${s}`);
			}
		}

		const predictedRole = inferSpeakerRoleFromTranscript(cleaned);
		if (predictedRole === tc.expectedRole) {
			roleCorrect += 1;
		} else {
			failures.push(`${tc.id}: expected role=${tc.expectedRole}, got=${predictedRole}`);
		}
	}

	const fdiToothF1 = Number(computeSetF1(toothTp, toothFp, toothFn).toFixed(4));
	const surfaceF1 = Number(computeSetF1(surfTp, surfFp, surfFn).toFixed(4));
	const roleAccuracy = Number((roleCorrect / Math.max(1, cases.length)).toFixed(4));
	const hallucinatedToothRate = Number(
		(
			hallucinatedToothCount /
			Math.max(1, toothTp + hallucinatedToothCount + negativeDistractorTeethDenominator)
		).toFixed(4),
	);

	const passed =
		fdiToothF1 >= EVAL_KPI_THRESHOLDS.suiteA.minFdiToothF1 &&
		surfaceF1 >= EVAL_KPI_THRESHOLDS.suiteA.minSurfaceF1 &&
		roleAccuracy >= EVAL_KPI_THRESHOLDS.suiteA.minRoleAccuracy &&
		hallucinatedToothRate <= EVAL_KPI_THRESHOLDS.suiteA.maxHallucinatedToothRate;

	return {
		caseCount: cases.length,
		fdiToothF1,
		surfaceF1,
		roleAccuracy,
		hallucinatedToothCount,
		hallucinatedToothRate,
		passed,
		failures,
	};
}
