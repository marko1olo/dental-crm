import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	build2GisUrl,
	buildSmsUrl,
	buildWhatsAppUrl,
	buildYandexMapsUrl,
	generateAppointmentSmsMessage,
	generateAppointmentWhatsAppMessage,
	getPreparationInstructionForReason,
} from "./generateAppointmentWhatsAppMessage";

describe("generateAppointmentWhatsAppMessage Suite", () => {
	it("generates structured appointment reminder with patient name, clinic name and date", () => {
		const text = generateAppointmentWhatsAppMessage({
			patientName: "Алексей Смирнов",
			doctorName: "Д-р Иванов А.С.",
			appointmentStartsAt: "2026-08-21T10:00:00.000Z",
			clinicName: "Клиника DENTE",
			clinicAddress: "ул. Ленина, д. 42",
			clinicPhone: "+7 (495) 123-45-67",
		});

		assert.ok(text.includes("Здравствуйте, Алексей Смирнов!"));
		assert.ok(text.includes("Клиника DENTE по адресу: ул. Ленина, д. 42"));
		assert.ok(text.includes("Д-р Иванов А.С."));
		assert.ok(text.includes("+7 (495) 123-45-67"));
		assert.ok(text.includes("Пожалуйста, подтвердите визит ответным сообщением ДА"));
	});

	it("tailors surgical preparation instruction: aspirin prohibition for extractions and implants", () => {
		const instruction = getPreparationInstructionForReason("Удаление сложного зуба мудрости и имплантация");
		assert.ok(instruction?.includes("аспирина"));
		assert.ok(instruction?.includes("24 часа"));

		const text = generateAppointmentWhatsAppMessage({
			patientName: "Елена Кузнецова",
			appointmentStartsAt: "2026-08-21T14:00:00.000Z",
			treatmentReason: "Удаление зуба",
		});
		assert.ok(text.includes("Памятка к приему"));
		assert.ok(text.includes("аспирина"));
	});

	it("tailors hygiene preparation instruction: coffee/smoking prohibition", () => {
		const instruction = getPreparationInstructionForReason("Комплексная гигиена полости рта Air Flow");
		assert.ok(instruction?.includes("красящих продуктов"));
		assert.ok(instruction?.includes("2 часа"));
	});

	it("tailors therapy preparation instruction: meal before local anesthesia", () => {
		const instruction = getPreparationInstructionForReason("Лечение глубокого кариеса с анестезией");
		assert.ok(instruction?.includes("Рекомендуем перекусить за 1–1.5 часа"));
	});

	it("tailors orthodontics preparation instruction: aligners and cases", () => {
		const instruction = getPreparationInstructionForReason("Ортодонтия: коррекция элайнеров");
		assert.ok(instruction?.includes("каппы/элайнеры и защитный кейс"));
	});

	it("tailors consultation preparation instruction: bring CT / X-rays", () => {
		const instruction = getPreparationInstructionForReason("Первичная консультация ортопеда");
		assert.ok(instruction?.includes("КТ / ОПТГ"));
	});

	it("tailors orthopedics preparation instruction: crowns, veneers and prosthetics", () => {
		const instruction = getPreparationInstructionForReason("Примерка металлокерамической коронки и слепки");
		assert.ok(instruction?.includes("съемными конструкциями или протезами"));
	});

	it("tailors periodontics preparation instruction: gums and vector", () => {
		const instruction = getPreparationInstructionForReason("Вектор-терапия десен и кюретаж пародонтальных карманов");
		assert.ok(instruction?.includes("мягкую гигиену полости рта"));
	});

	it("tailors pediatric dentistry preparation instruction: children", () => {
		const instruction = getPreparationInstructionForReason("Детский прием: лечение молочного зуба");
		assert.ok(instruction?.includes("ребенок отдохнул и поел"));
		assert.ok(instruction?.includes("любимую игрушку"));
	});

	it("generates concise SMS message correctly", () => {
		const sms = generateAppointmentSmsMessage({
			patientName: "Ольга",
			doctorName: "Д-р Петров",
			appointmentStartsAt: "2026-08-21T11:00:00.000Z",
			clinicName: "Клиника DENTE",
			clinicPhone: "+74951234567",
		});

		assert.ok(sms.includes("Ольга, запись в Клиника DENTE"));
		assert.ok(sms.includes("Д-р Петров"));
		assert.ok(sms.includes("+74951234567"));

		const smsUrl = buildSmsUrl("+7 (999) 000-11-22", "Тест");
		assert.equal(smsUrl, "sms:+79990001122?body=%D0%A2%D0%B5%D1%81%D1%82");
	});

	it("localizes SMS reminders across es-ES, en-US, de-DE, and ar-AE in clinic timezone without diagnoses or Cyrillic leakage", () => {
		const cases = [
			{ locale: "es-ES" as const, expected: "Carlos Navarro, cita en DENTE Madrid:", expectedTime: "10:30" },
			{ locale: "en-US" as const, expected: "Carlos Navarro, appointment at DENTE Madrid:", expectedTime: "10:30" },
			{ locale: "de-DE" as const, expected: "Carlos Navarro, Termin in DENTE Madrid:", expectedTime: "10:30" },
			{ locale: "ar-AE" as const, expected: "Carlos Navarro، موعدكم في DENTE Madrid:", expectedTime: "10:30" },
		];
		for (const item of cases) {
			const sms = generateAppointmentSmsMessage({
				patientName: "Carlos Navarro",
				doctorName: "Dra. Serrano",
				appointmentStartsAt: "2026-12-10T09:30:00.000Z",
				clinicName: "DENTE Madrid",
				clinicPhone: "+34910000111",
				treatmentReason: "Pulpitis aguda K04.0",
				locale: item.locale,
				timezone: "Europe/Madrid",
			});
			assert.ok(sms.includes(item.expected), `[${item.locale}] Got: ${sms}`);
			assert.ok(sms.includes(item.expectedTime), `[${item.locale}] Expected Europe/Madrid 10:30, got: ${sms}`);
			assert.equal(sms.includes("K04.0") || sms.includes("Pulpitis"), false, `[${item.locale}] Must not leak diagnosis in SMS`);
			assert.equal(/[А-Яа-яЁё]|₽|\+7/.test(sms), false, `[${item.locale}] Cyrillic/₽/+7 leaked in SMS: ${sms}`);
		}
		const fallbackSms = generateAppointmentSmsMessage({
			patientName: "John Doe",
			appointmentStartsAt: "2026-12-10T23:30:00.000Z",
			clinicName: "DENTE Madrid",
			locale: "es-ES",
			timezone: "Europe/Madrid",
		});
		assert.ok(fallbackSms.includes("11/12") && fallbackSms.includes("00:30"), `Midnight shift in Europe/Madrid failed: ${fallbackSms}`);
	});

	it("normalizes phone numbers in buildWhatsAppUrl correctly", () => {
		const url1 = buildWhatsAppUrl("+7 (999) 111-22-33", "Привет");
		assert.equal(url1, "https://wa.me/79991112233?text=%D0%9F%D1%80%D0%B8%D0%B2%D0%B5%D1%82");

		const url2 = buildWhatsAppUrl("89991112233", "ДА");
		assert.equal(url2, "https://wa.me/79991112233?text=%D0%94%D0%90");
	});

	it("generates correct navigation route URLs for Yandex Maps and 2GIS", () => {
		const yandexUrl = buildYandexMapsUrl("г. Москва, ул. Ленина, д. 42");
		assert.ok(yandexUrl.startsWith("https://yandex.ru/maps/?text="));
		assert.ok(yandexUrl.includes("%D0%9C%D0%BE%D1%81%D0%BA%D0%B2%D0%B0"));

		const gisUrl = build2GisUrl("г. Москва, ул. Ленина, д. 42");
		assert.ok(gisUrl.startsWith("https://2gis.ru/search/"));
	});

	it("renders custom message template with dynamic tokens {clinicName}, {patientName}, {dateTime}, {doctorName}, {cabinetName}", () => {
		const appointmentDate = new Date("2026-08-25T14:30:00");
		const expectedTime = appointmentDate.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
		const text = generateAppointmentWhatsAppMessage({
			patientName: "Иван Сергеевич",
			doctorName: "Д-р Кузнецов",
			doctorSpecialty: "терапевт",
			appointmentStartsAt: appointmentDate.toISOString(),
			clinicName: "Клиника DENTE",
			clinicAddress: "ул. Тверская, д. 10",
			cabinetName: "Кабинет 3",
			customTemplate:
				"Здравствуйте, {patientName}! Ждем вас в {clinicName} ({cabinetName}): {dateTime} к доктору {doctorName}.",
		});

		assert.ok(text.includes("Здравствуйте, Иван Сергеевич!"));
		assert.ok(text.includes("Клиника DENTE (Кабинет 3)"));
		assert.ok(text.includes(expectedTime));
		assert.ok(text.includes("Д-р Кузнецов"));
	});

	it("generates 1-click visit confirmation message (type: confirmation)", () => {
		const text = generateAppointmentWhatsAppMessage({
			patientName: "Мария Петрова",
			doctorName: "Д-р Смирнова А.В.",
			appointmentStartsAt: "2026-08-25T16:00:00",
			clinicName: "Клиника DENTE",
			clinicAddress: "ул. Ленина, д. 5",
			cabinetName: "Кабинет 2",
			messageType: "confirmation",
		});

		assert.ok(text.includes("Здравствуйте, Мария Петрова!"));
		assert.ok(text.includes("успешно подтверждена"));
		assert.ok(text.includes("Д-р Смирнова А.В."));
		assert.ok(text.includes("Кабинет 2"));
		assert.ok(text.includes("ул. Ленина, д. 5"));
	});

	it("generates 1-click time shift message (type: time_shift)", () => {
		const baseDate = new Date("2026-08-25T10:00:00");
		const shiftedDate = new Date(baseDate.getTime() + 30 * 60000);
		const expectedShiftedTime = shiftedDate.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });

		const text = generateAppointmentWhatsAppMessage({
			patientName: "Дмитрий",
			doctorName: "Д-р Иванов",
			appointmentStartsAt: baseDate.toISOString(),
			clinicName: "Клиника DENTE",
			shiftedMinutes: 30,
			messageType: "time_shift",
		});

		assert.ok(text.includes("Здравствуйте, Дмитрий!"));
		assert.ok(text.includes(`скорректировано на ${expectedShiftedTime}`));
		assert.ok(text.includes("Д-р Иванов"));
		assert.ok(text.includes("Приносим извинения"));
	});

	it("integrates +15, +30, +45 min time shifts and substitutes {newTime} and {shiftedMinutes}", () => {
		const baseDate = new Date("2026-08-25T11:00:00");

		for (const shift of [15, 30, 45]) {
			const shiftedDate = new Date(baseDate.getTime() + shift * 60000);
			const expectedShiftedTime = shiftedDate.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });

			const text = generateAppointmentWhatsAppMessage({
				patientName: "Анна",
				doctorName: "Д-р Сидоров",
				appointmentStartsAt: baseDate.toISOString(),
				clinicName: "Клиника DENTE",
				shiftedMinutes: shift,
				customTemplate:
					"Пациент {patientName}: прием перенесен на {newTime} (задержка {shiftedMinutes} мин).",
			});

			assert.ok(text.includes("Пациент Анна:"));
			assert.ok(text.includes(`прием перенесен на ${expectedShiftedTime}`));
			assert.ok(text.includes(`задержка ${shift} мин`));
		}
	});

	it("formats WhatsApp URL safely without spaces, normalizing 10-digit, 11-digit and Russian phones", () => {
		const url10 = buildWhatsAppUrl("9991234567", "Тестовое сообщение");
		assert.equal(url10, "https://wa.me/79991234567?text=%D0%A2%D0%B5%D1%81%D1%82%D0%BE%D0%B2%D0%BE%D0%B5%20%D1%81%D0%BE%D0%BE%D0%B1%D1%89%D0%B5%D0%BD%D0%B8%D0%B5");

		const urlFormatted = buildWhatsAppUrl("+7 (999) 765-43-21", "Прием перенесен на 15:30");
		assert.equal(urlFormatted, "https://wa.me/79997654321?text=%D0%9F%D1%80%D0%B8%D0%B5%D0%BC%20%D0%BF%D0%B5%D1%80%D0%B5%D0%BD%D0%B5%D1%81%D0%B5%D0%BD%20%D0%BD%D0%B0%2015%3A30");
		assert.ok(!urlFormatted.includes(" "));
	});
});

