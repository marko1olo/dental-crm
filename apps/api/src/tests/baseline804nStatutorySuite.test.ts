import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	SHARED_BASELINE_API_SERVICES,
	SHARED_BASELINE_WEB_SERVICES,
} from "@dental/shared";
import { BASELINE_804N_PRICELIST_SERVICES } from "../services/clinical/statutoryCatalogs.js";
import { seedBaseline804nServicesInDb } from "../db/pricelistQuery.js";

describe("Серверный каталог базовых услуг 804н и функция сидирования", () => {
	it("содержит ровно 34 канонические уникальные услуги, совпадающие 1:1 с @dental/shared и Web", () => {
		assert.equal(BASELINE_804N_PRICELIST_SERVICES.length, 34);
		assert.equal(BASELINE_804N_PRICELIST_SERVICES, SHARED_BASELINE_API_SERVICES);
		assert.equal(BASELINE_804N_PRICELIST_SERVICES.length, SHARED_BASELINE_WEB_SERVICES.length);
		assert.deepEqual(
			BASELINE_804N_PRICELIST_SERVICES.map((service) => service.code),
			SHARED_BASELINE_WEB_SERVICES.map((service) => service.code804n),
		);
		assert.deepEqual(
			BASELINE_804N_PRICELIST_SERVICES.map((service) => service.basePriceKopecks),
			SHARED_BASELINE_WEB_SERVICES.map((service) => service.basePriceKopecks),
		);
		const codes = BASELINE_804N_PRICELIST_SERVICES.map((service) => service.code);
		const titles = BASELINE_804N_PRICELIST_SERVICES.map((service) => service.title);
		assert.equal(new Set(codes).size, codes.length, "Обнаружены дублирующиеся коды услуг в BASELINE_804N_PRICELIST_SERVICES");
		assert.equal(new Set(titles).size, titles.length, "Обнаружены дублирующиеся названия услуг в BASELINE_804N_PRICELIST_SERVICES");
	});

	it("каждая услуга имеет понятное клиническое название и валидную категорию", () => {
		const validCategories = new Set(["therapy", "prosthetics", "surgery", "hygiene", "consultation", "imaging"]);
		for (const service of BASELINE_804N_PRICELIST_SERVICES) {
			assert.ok(
				service.title && service.title.trim().length >= 5,
				`Слишком короткое или пустое название услуги: ${service.code}`,
			);
			assert.ok(
				validCategories.has(service.category),
				`Невалидная категория услуги «${service.title}»: ${service.category}`,
			);
		}
	});

	it("цены в рублях и копейках точны до копейки (Мандат 8b)", () => {
		for (const service of BASELINE_804N_PRICELIST_SERVICES) {
			assert.ok(service.basePriceRub > 0, `Услуга ${service.code} имеет нулевую или отрицательную цену`);
			assert.equal(
				service.basePriceKopecks,
				Math.round(service.basePriceRub * 100),
				`Расхождение копеек у ${service.code}`,
			);
		}
	});

	it("каждая услуга имеет налоговый вычет (taxDeductible: true) и активный статус", () => {
		for (const service of BASELINE_804N_PRICELIST_SERVICES) {
			assert.equal(service.taxDeductible, true);
			assert.equal(service.active, true);
			assert.ok(service.durationMinutes > 0);
		}
	});

	it("A16.07.053 = снятие, A16.07.049 = повторная фиксация, A16.07.001.001..003 без сдвига, A16.07.006.004 = на имплантате", () => {
		const byCode = new Map(BASELINE_804N_PRICELIST_SERVICES.map((s) => [s.code, s]));
		const removeFixed = byCode.get("A16.07.053");
		assert.ok(removeFixed);
		assert.match(removeFixed.title, /снятие несъёмной/i);
		assert.doesNotMatch(removeFixed.title, /фиксация/i);

		const refix = byCode.get("A16.07.049");
		assert.ok(refix);
		assert.match(refix.title, /повторная фиксация/i);

		assert.match(byCode.get("A16.07.001.001")?.title ?? "", /временного зуба/i);
		assert.match(byCode.get("A16.07.001.002")?.title ?? "", /постоянного зуба/i);
		assert.match(byCode.get("A16.07.001.003")?.title ?? "", /сложное с разъединением корней/i);
		assert.match(byCode.get("A16.07.024")?.title ?? "", /ретинированного/i);
		assert.match(byCode.get("A16.07.006.004")?.title ?? "", /на имплантате/i);
		assert.equal(byCode.get("A16.07.006.004")?.basePriceRub, 26000);
		assert.equal(byCode.get("A16.07.030.003")?.basePriceRub, 2000);
		assert.match(byCode.get("A16.07.091")?.title ?? "", /снятие временной пломбы/i);
		assert.match(byCode.get("A16.07.008.001")?.title ?? "", /корневого канала зуба пастой/i);
		assert.match(byCode.get("A16.07.003")?.title ?? "", /вкладками, виниром/i);
		assert.equal(byCode.has("A16.07.003.001"), false);
		assert.match(byCode.get("A16.30.069")?.title ?? "", /снятие послеоперационных швов/i);
		assert.equal(byCode.has("A16.01.008"), false);
		assert.match(byCode.get("A22.07.002")?.title ?? "", /ультразвуковое удаление/i);
		assert.match(byCode.get("A16.07.051")?.title ?? "", /профессиональная гигиена/i);
		assert.match(byCode.get("A11.07.012")?.title ?? "", /глубокое фторирование/i);
		assert.match(byCode.get("A16.07.055")?.title ?? "", /синус-лифтинг/i);
		assert.match(byCode.get("A06.07.003")?.title ?? "", /прицельная внутриротовая контактная рентгенография/i);
		assert.equal(byCode.has("A06.07.012"), false);
	});

	it("функция seedBaseline804nServicesInDb отклоняет несуществующую организацию по FK PostgreSQL без падения схемы", async () => {
		await assert.rejects(
			() => seedBaseline804nServicesInDb("01900000-0000-7000-8000-000000000001"),
			(err: unknown) => err instanceof Error && err.message.length > 0,
		);
	});
});
