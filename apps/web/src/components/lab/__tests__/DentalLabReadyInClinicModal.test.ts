/**
 * DentalLabReadyInClinicModal.test.ts — Тесты связки ЗТЛ с расписанием при готовности работы.
 *
 * Мандаты 8b (Качественная интеграция), 8d (Запрет эмодзи), 8e (Врачебная автономия), 8n (Zero dead-ends).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	generateReadyInClinicSmsTemplate,
	generateReadyInClinicWhatsAppTemplate,
	DentalLabReadyInClinicModal,
	type ReadyInClinicLabOrder,
} from "../DentalLabReadyInClinicModal";

describe("DentalLabReadyInClinicModal — Связка ЗТЛ с расписанием и шаблоны уведомлений", () => {
	const sampleOrder: ReadyInClinicLabOrder = {
		id: "lab-ord-101",
		orderNumber: "ЗТЛ-2026-88",
		patientId: "pat-55",
		patientName: "Кузнецов Иван Петрович",
		patientPhone: "+7 (999) 111-22-33",
		doctorName: "Д-р Орлов А.В.",
		doctorId: "doc-12",
		toothFdi: [16, 17],
		material: "Многослойный диоксид циркония",
		colorVita: "A2",
		constructionType: "crown_zirconia",
		clinicName: "DENTE Клиник",
		clinicPhone: "+7 (495) 777-88-99",
		bookingUrl: "https://dente.ru/book",
	};

	it("1. generateReadyInClinicSmsTemplate корректно формирует текст SMS без эмодзи", () => {
		const sms = generateReadyInClinicSmsTemplate(sampleOrder, sampleOrder.clinicName, sampleOrder.clinicPhone);

		assert.ok(sms.includes("Иван"), "Должно содержать имя пациента");
		assert.ok(sms.includes("Многослойный диоксид циркония"), "Должно содержать материал конструкции");
		assert.ok(sms.includes("16, 17"), "Должно содержать формулу зубов FDI");
		assert.ok(sms.includes("Д-р Орлов А.В."), "Должно содержать ФИО врача");
		assert.ok(sms.includes("DENTE Клиник"), "Должно содержать название клиники");
		assert.ok(sms.includes("+7 (495) 777-88-99"), "Должно содержать телефон клиники");

		// Мандат 8d: Никаких эмодзи в медицинских сообщениях
		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		assert.strictEqual(emojiRegex.test(sms), false, "В SMS не должно быть эмодзи (Мандат 8d)");
	});

	it("2. generateReadyInClinicWhatsAppTemplate корректно формирует развернутое сообщение", () => {
		const wa = generateReadyInClinicWhatsAppTemplate(
			sampleOrder,
			sampleOrder.clinicName,
			sampleOrder.clinicPhone,
			sampleOrder.bookingUrl,
		);

		assert.ok(wa.includes("Иван"), "Должно приветствовать пациента по имени");
		assert.ok(wa.includes("ЗТЛ-2026-88"), "Должно содержать номер наряда ЗТЛ");
		assert.ok(wa.includes("16, 17"), "Должно содержать зубы");
		assert.ok(wa.includes("Многослойный диоксид циркония"), "Должно указывать материал");
		assert.ok(wa.includes("доставлена в клинику DENTE Клиник"), "Должно указывать поступление в клинику");
		assert.ok(wa.includes("https://dente.ru/book"), "Должно содержать ссылку для онлайн-записи");

		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		assert.strictEqual(emojiRegex.test(wa), false, "В WhatsApp сообщении не должно быть эмодзи (Мандат 8d)");
	});

	it("3. Обрабатывает одиночные зубы, строковые FDI и дефолты", () => {
		const orderSingle: ReadyInClinicLabOrder = {
			orderNumber: "ЗТЛ-001",
			patientName: "Смирнова Анна",
			toothFdi: "21",
			doctorName: "Д-р Мельников",
		};

		const sms = generateReadyInClinicSmsTemplate(orderSingle);
		assert.ok(sms.includes("Анна"), "Имя извлечено корректно");
		assert.ok(sms.includes("зуб 21"), "Зуб 21 указан");
		assert.ok(sms.includes("ортопедическая конструкция"), "Дефолтный материал применен");

		const orderEmptyTeeth: ReadyInClinicLabOrder = {
			orderNumber: "ЗТЛ-002",
			patientName: "Пациент Без Номера",
		};
		const smsEmpty = generateReadyInClinicSmsTemplate(orderEmptyTeeth);
		assert.equal(smsEmpty.includes("16"), false, "Фантомный зуб 16 не должен подставляться при пустом toothFdi");
		assert.equal(smsEmpty.includes("зуб "), false, "Пустой toothFdi не должен оставлять висячий ярлык 'зуб'");
		assert.ok(smsEmpty.includes("(ортопедическая конструкция)"), "При пустом toothFdi материал рендерится без лишней запятой");
		assert.equal(smsEmpty.includes("  "), false, "В SMS не должно быть двойных пробелов");
		assert.equal(/DENTE/i.test(smsEmpty), false, "При пустом clinicName не должен подставляться бренд DENTE");

		const waEmpty = generateReadyInClinicWhatsAppTemplate(orderEmptyTeeth);
		assert.equal(/DENTE/i.test(waEmpty), false, "При пустом clinicName не должен подставляться бренд DENTE");
		assert.equal(waEmpty.includes("dente.ru"), false, "При пустом bookingUrl не должна подставляться ссылка dente.ru");
		assert.equal(waEmpty.includes("онлайн:"), false, "При пустом bookingUrl хвост онлайн-записи опускается");

		const smsFromOrder = generateReadyInClinicSmsTemplate({
			...orderEmptyTeeth,
			clinicName: "Северный Берег",
			clinicPhone: "+7 (423) 555-00-11",
		});
		assert.ok(smsFromOrder.includes("Северный Берег"), "Должно использовать order.clinicName без второго аргумента");
		assert.ok(smsFromOrder.includes("+7 (423) 555-00-11"), "Должно использовать order.clinicPhone без третьего аргумента");

		const waFromOrder = generateReadyInClinicWhatsAppTemplate({
			...orderEmptyTeeth,
			clinicName: "Северный Берег",
			bookingUrl: "https://sever-clinic.ru/book",
		});
		assert.ok(waFromOrder.includes("Северный Берег"), "Должно использовать order.clinicName");
		assert.ok(waFromOrder.includes("https://sever-clinic.ru/book"), "Должно использовать order.bookingUrl без четвертого аргумента");
	});

	it("4. Модальный компонент рендерится с карточкой пациента и разблокированными кнопками", async () => {
		const React = await import("react");
		const { renderToString } = await import("react-dom/server");
		const html = renderToString(
			React.createElement(DentalLabReadyInClinicModal, {
				isOpen: true,
				onClose: () => {},
				order: sampleOrder,
			}),
		);
		assert.ok(html.includes(sampleOrder.patientName), "Должно отображаться имя пациента");
		assert.ok(html.includes(sampleOrder.orderNumber), "Должен отображаться номер наряда");
		assert.ok(html.includes("Записать на примерку"), "Должна отображаться кнопка записи на примерку");
		const disabledBtns = html.match(/<button\b[^>]*\sdisabled(?:\s*=|\s|>)/gi) ?? [];
		assert.equal(disabledBtns.length, 0, "Кнопки не должны быть disabled (Мандат 8e)");
		const closedHtml = renderToString(
			React.createElement(DentalLabReadyInClinicModal, { isOpen: false, onClose: () => {}, order: sampleOrder }),
		);
		assert.equal(closedHtml, "", "Закрытая модалка не должна рендерить разметку");
	});

	it("5. Формирование сообщений WhatsApp и SMS из реального модуля соответствует заказу ортопедии", () => {
		const waMsg = generateReadyInClinicWhatsAppTemplate(sampleOrder, "DENTE", "+74950001122");
		const smsMsg = generateReadyInClinicSmsTemplate(sampleOrder, "DENTE", "+74950001122");
		assert.ok(waMsg.includes("Иван"), "WhatsApp шаблон включает обращение к пациенту по имени");
		assert.ok(waMsg.includes(sampleOrder.orderNumber), "WhatsApp шаблон включает номер наряда");
		assert.ok(waMsg.includes("Многослойный диоксид циркония"), "WhatsApp шаблон включает материал работы");
		assert.ok(smsMsg.includes("Многослойный диоксид циркония"), "SMS шаблон включает материал работы");
		assert.ok(smsMsg.includes("+74950001122"), "SMS шаблон включает телефон клиники");
		assert.notEqual(waMsg, smsMsg, "Каналы WhatsApp и SMS формируют разные форматы уведомлений");
	});
});
