/**
 * clinicSetupServices.ts — Базовый начальный каталог услуг для автонастройки клиники.
 * Мандаты: 8b (<= 120 строк), 8n (соло-врач), 8x (живой клинический язык), 8bm (*Kopecks BIGINT).
 */

export interface InitialClinicService {
	readonly code: string;
	readonly title: string;
	readonly category: "therapy" | "surgery" | "prosthetics" | "orthodontics" | "hygiene" | "consultation";
	readonly specialty: "therapist" | "surgeon" | "orthopedist" | "orthodontist" | "hygienist" | "universal";
	readonly priceKopecks: number;
	readonly salaryPriceKopecks?: number | undefined;
	readonly durationMinutes: number;
}

export const STANDARD_INITIAL_SERVICES: readonly InitialClinicService[] = [
	{ code: "B01.065.001", title: "Первичный приём и консультация стоматолога-терапевта", category: "consultation", specialty: "therapist", priceKopecks: 100_000, durationMinutes: 30 },
	{ code: "B01.066.001", title: "Первичный приём и консультация стоматолога-хирурга", category: "consultation", specialty: "surgeon", priceKopecks: 120_000, durationMinutes: 30 },
	{ code: "B01.067.001", title: "Первичный приём и консультация стоматолога-ортопеда", category: "consultation", specialty: "orthopedist", priceKopecks: 120_000, durationMinutes: 30 },
	{ code: "B01.003.004.005", title: "Инфильтрационная анестезия препаратом артикаина", category: "therapy", specialty: "therapist", priceKopecks: 65_000, durationMinutes: 10 },
	{ code: "B01.003.004.002", title: "Проводниковая анестезия", category: "therapy", specialty: "therapist", priceKopecks: 75_000, durationMinutes: 10 },
	{ code: "A16.07.002", title: "Лечение поверхностного и среднего кариеса с постановкой пломбы", category: "therapy", specialty: "therapist", priceKopecks: 350_000, durationMinutes: 40 },
	{ code: "A16.07.002.009", title: "Наложение временной пломбы", category: "therapy", specialty: "therapist", priceKopecks: 50_000, durationMinutes: 15 },
	{ code: "A16.07.002.010", title: "Эстетическая реставрация зуба светоотверждаемым нанокомпозитом", category: "therapy", specialty: "therapist", priceKopecks: 520_000, durationMinutes: 60 },
	{ code: "A16.07.030", title: "Механическая и медикаментозная обработка корневого канала", category: "therapy", specialty: "therapist", priceKopecks: 220_000, durationMinutes: 35 },
	{ code: "A16.07.008", title: "Пломбирование корневого канала методом вертикальной конденсации", category: "therapy", specialty: "therapist", priceKopecks: 190_000, durationMinutes: 30 },
	{ code: "A16.07.020", title: "Ультразвуковое удаление зубных отложений (1 челюсть)", category: "hygiene", specialty: "hygienist", priceKopecks: 250_000, durationMinutes: 30 },
	{ code: "A16.07.051", title: "Комплексная профессиональная воздушно-абразивная чистка зубов с полировкой", category: "hygiene", specialty: "hygienist", priceKopecks: 450_000, durationMinutes: 45 },
	{ code: "A16.07.001.001", title: "Удаление временного зуба", category: "surgery", specialty: "surgeon", priceKopecks: 180_000, durationMinutes: 20 },
	{ code: "A16.07.001.002", title: "Простое удаление постоянного зуба", category: "surgery", specialty: "surgeon", priceKopecks: 250_000, durationMinutes: 30 },
	{ code: "A16.07.001.003", title: "Сложное удаление зуба с разъединением корней", category: "surgery", specialty: "surgeon", priceKopecks: 490_000, durationMinutes: 45 },
	{ code: "A16.07.024", title: "Удаление ретинированного или дистопированного зуба мудрости", category: "surgery", specialty: "surgeon", priceKopecks: 780_000, durationMinutes: 60 },
	{ code: "A16.07.054", title: "Установка дентального винтового имплантата", category: "surgery", specialty: "surgeon", priceKopecks: 2_950_000, durationMinutes: 60 },
	{ code: "A16.07.004", title: "Коронка металлокерамическая на каркасе", category: "prosthetics", specialty: "orthopedist", priceKopecks: 1_200_000, durationMinutes: 45 },
	{ code: "A16.07.004.001", title: "Коронка из многослойного диоксида циркония", category: "prosthetics", specialty: "orthopedist", priceKopecks: 1_950_000, durationMinutes: 45 },
	{ code: "A16.07.003", title: "Керамический винир или вкладка", category: "prosthetics", specialty: "orthopedist", priceKopecks: 2_400_000, durationMinutes: 60 },
	{ code: "A16.07.006", title: "Протезирование зуба с использованием имплантата", category: "prosthetics", specialty: "orthopedist", priceKopecks: 2_600_000, durationMinutes: 60 },
	{ code: "A16.07.048", title: "Фиксация вестибулярной металлической брекет-системы (1 зубной ряд)", category: "orthodontics", specialty: "orthodontist", priceKopecks: 3_800_000, durationMinutes: 60 },
	{ code: "A16.07.048.001", title: "Контрольный осмотр и замена ортодонтической дуги", category: "orthodontics", specialty: "orthodontist", priceKopecks: 250_000, durationMinutes: 30 },
];
