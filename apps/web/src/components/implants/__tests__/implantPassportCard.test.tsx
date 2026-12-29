import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { generateWarrantyPassportRecord } from "@dental/shared";
import { createDefaultPassportRecord } from "../implantQuickPresets";
import { ImplantPassportCard } from "../ImplantPassportCard";

describe("Implant Passport Card Component (Mandates 8e, 8x)", () => {
	it("3. ImplantPassportCard renders complete clinical passport view", () => {
		const data = createDefaultPassportRecord({
			toothFdi: 46,
			brand: "Osstem",
			patientName: "Сидоров А. В.",
		});
		const html = renderToString(<ImplantPassportCard data={data} />);
		assert.ok(html.includes("Паспорт имплантата"));
		assert.ok(html.includes("46"));
		assert.ok(html.includes("Osstem"));
		assert.ok(html.includes("35 Н·см") || html.includes("35 Н/см"));
		assert.ok(html.includes("Сидоров А. В."));
		assert.ok(html.includes("btn-copy-passport-card"));
	});

	it("8. ImplantPassportCard renders capType and zero emojis", () => {
		const record = {
			...createDefaultPassportRecord({
				toothFdi: 46,
				brand: "Straumann",
				patientName: "Сидоров А. В.",
				capType: "plug",
				isqDay0: 74,
			}),
			isWarehouseOverdraft: true,
		};
		const html = renderToString(<ImplantPassportCard data={record} />);
		assert.ok(html.includes("Винт-заглушка (2 этапа)"));
		assert.ok(html.includes("min-h-[44px]") || html.includes("min-h-[36px]"));
		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
		assert.equal(emojiRegex.test(html), false, "Must not contain emojis");
		assert.ok(html.includes("lucide-triangle-alert") || html.includes("lucide-alert-triangle"));
		assert.ok(html.includes("Списание прошло в минус — отложили до прихода накладной."));
		assert.equal(html.includes("овердрафт"), false, "Must not leak warehouse jargon");
	});

	it("11. ImplantPassportCard renders QR-code verification and min-w-0 truncation", () => {
		const record = createDefaultPassportRecord({
			toothFdi: 21,
			brand: "Nobel Biocare",
			patientName: "Константинопольский-Длиннофамильный Александр Владимирович",
			doctorId: "DOC-SURG-77",
		});
		const html = renderToString(<ImplantPassportCard data={record} />);
		assert.ok(html.includes("passport-qr-verification"));
		assert.ok(html.includes("QR проверен"));
		assert.ok(html.includes("truncate"));
		assert.ok(html.includes("min-w-0"));
		assert.equal(html.includes("dente.clinic"), false, "SSR QR URL must not hardcode fake dente.clinic domain");
	});

	it("18. ImplantPassportCard renders printable patient warranty certificate with barcode", () => {
		const record = createDefaultPassportRecord({
			toothFdi: 36,
			brand: "Ankylos",
			patientName: "Кузнецов П. В.",
			patientId: "PAT-0099",
			doctorName: "Др. Васильев",
			catalogArticle: "A-B110-CX",
		});
		const html = renderToString(<ImplantPassportCard data={record} />);
		assert.ok(html.includes("passport-barcode-svg"));
		assert.ok(html.includes("Место для наклейки со стерильной упаковки"));
		assert.ok(html.includes("Гарантийные обязательства клиники"));
		assert.ok(html.includes("Подпись хирурга-имплантолога"));
		assert.ok(html.includes("Подпись пациента"));
		assert.ok(html.includes("М.П."));
		assert.ok(html.includes("36 — Первый моляр нижней челюсти слева"));
		assert.equal(html.includes("REF / Артикул"), false);
		assert.equal(html.includes("LOT / Партия"), false);
		assert.ok(html.includes("Артикул"));
		assert.ok(html.includes("Партия"));
		assert.equal(html.includes("Д-р Васильев"), false, "Must strip redundant 'Д-р ' prefix in passport card");
		assert.ok(html.includes("Васильев"));
		assert.equal(html.includes("(FDI #"), false);
	});

	it("24. ImplantPassportCard renders messenger sharing buttons for WhatsApp and Telegram", () => {
		const record = createDefaultPassportRecord({ toothFdi: 46, brand: "Osstem", patientName: "Алексеев Д. М." });
		const html = renderToString(<ImplantPassportCard data={record} />);
		assert.ok(html.includes("btn-share-whatsapp"));
		assert.ok(html.includes("btn-share-telegram"));
		assert.ok(html.includes("anatomical-jaw-arch"));
		assert.ok(html.includes("Печать паспорта"));
		assert.equal(html.includes("Печать А5"), false, "Must not render duplicate desktop/mobile print labels");
	});

	it("35. ImplantPassportCardHeader hides action buttons on print", () => {
		const record = createDefaultPassportRecord({ toothFdi: 46, brand: "Dentium", patientName: "Смирнов В. А." });
		const html = renderToString(<ImplantPassportCard data={record} />);
		assert.ok(html.includes("print:hidden"));
		assert.ok(html.includes("btn-share-whatsapp"));
		assert.ok(html.includes("btn-share-telegram"));
	});

	it("37. Implant passport renders osteointegration date and zero Soviet order codes", () => {
		const record = createDefaultPassportRecord({ toothFdi: 46, brand: "Straumann", patientName: "Васильев В. В." });
		const html = renderToString(<ImplantPassportCard data={record} />);
		assert.ok(html.includes("passport-osteointegration-notice"));
		assert.ok(html.includes("Контроль остеоинтеграции"));
		assert.ok(html.includes("passport-osteo-date"));
		assert.ok(!html.includes("043/у"));
		assert.ok(!html.includes("804н"));
		assert.ok(!html.includes("54-ФЗ"));
		assert.ok(!/\sdisabled(?==|\s|>|\/)/i.test(html));
		assert.ok(!/aria-disabled="true"/i.test(html));
	});

	it("38. icon-only action buttons keep testids, aria-labels, and dente-ui-btn--icon-only", () => {
		const record = createDefaultPassportRecord({ toothFdi: 46, brand: "Osstem", patientName: "Иванов И. И." });
		const html = renderToString(<ImplantPassportCard data={record} />);
		for (const [testId, label] of [
			["btn-share-whatsapp", "Поделиться в WhatsApp"],
			["btn-share-telegram", "Поделиться в Telegram"],
			["btn-copy-passport-card", "Скопировать данные паспорта"],
		] as const) {
			const match = html.match(new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`));
			assert.ok(match, `Missing button ${testId}`);
			assert.ok(match[0].includes(`aria-label="${label}"`), `Missing aria-label on ${testId}`);
			assert.ok(match[0].includes("dente-ui-btn--icon-only"), `Expected icon-only class on ${testId}`);
		}
	});

	it("39. renders honest empty state without phantom #46, null/SSOT ids, or ISQ 0 red badge when toothFdi is null", () => {
		const record = {
			...generateWarrantyPassportRecord({ toothFdi: 0 }),
			passportId: "IMP-SSOT-null-763802",
			isqDay0: 0,
		};
		assert.equal(record.toothFdi, null);
		assert.equal(record.patientName, "");
		assert.equal(record.doctorName, "");
		const html = renderToString(<ImplantPassportCard data={record} onEditParameters={() => {}} />);
		assert.ok(html.includes("Зуб не выбран"));
		assert.equal((html.match(/Зуб не выбран/g) || []).length, 1, "Must not repeat 'Зуб не выбран' across header/localization/legend");
		assert.equal(html.includes("Анатомическая зубная дуга"), false);
		assert.ok(html.includes("Зубная дуга"));
		assert.ok(html.includes("grid-cols-8"), "Must render full-width 4-quadrant mobile tooth grid");
		assert.equal(html.includes("Локализация:"), false, "Must hide empty localization row when tooth is not selected");
		assert.ok(html.includes("Номер появится после сохранения"));
		assert.equal(html.includes("присвоится"), false, "Must not use passive reflexive 'присвоится'");
		assert.ok(html.includes("Штрихкод появится, когда укажете партию"));
		assert.equal(html.includes("Коды появятся после внесения партии"), false, "Must not repeat barcode empty message");
		assert.ok(html.includes("Схема зубного ряда (зуб не выбран)"));
		assert.ok(html.includes("ISQ не измерен"));
		assert.ok(html.includes("Заполнить параметры имплантата"));
		assert.equal(html.includes("FDI #46"), false);
		assert.equal(html.includes("#null"), false);
		assert.equal(html.includes("IMP-SSOT"), false);
		assert.equal(html.includes("____"), false);
		assert.equal(html.includes("(FDI #"), false);
		assert.equal(html.includes("Имплантат #— ()"), false);
		assert.equal(html.includes("ISQ 0 из 100"), false);
		assert.equal(html.includes("Низкая стабильность"), false);
		assert.equal(html.includes("Ø 0 × 0"), false);
		assert.equal(html.includes("Maxilla"), false);
		assert.equal(html.includes("Mandibula"), false);
		assert.equal(/#\s*0\b/.test(html), false, "Must not render tooth #0");
		assert.equal(html.includes("Пациент не выбран"), false);
		assert.equal(html.includes("Врач-хирург"), false);
	});

	it("40. hideHeaderTitle removes duplicate card heading/A5 badge inside modal while keeping ID hint and actions", () => {
		const record = {
			...generateWarrantyPassportRecord({ toothFdi: 46 }),
			passportId: "",
		};
		const html = renderToString(<ImplantPassportCard data={record} hideHeaderTitle />);
		assert.equal(html.includes("<h4"), false, "Modal-embedded card must not duplicate heading");
		assert.equal(html.includes(">А5<"), false, "Modal-embedded card must not duplicate A5 badge");
		assert.ok(html.includes("Номер появится после сохранения"));
		assert.equal(html.includes("присвоится"), false);
		assert.ok(html.includes("Печать паспорта"));
	});
});
