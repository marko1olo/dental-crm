import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { onAnyClinicEvent, onClinicEvent } from "../../../lib/clinicEventBus.js";
import { denteQueryClient } from "../../../lib/queryClient.js";
import { dispatchOrthopedicsWriteoffInBackground } from "../chairside/useOrthopedicsChairsideActions.js";
import {
	ORTHOPEDIC_CANONICAL_PROTOCOLS,
	formatOrthopedicProtocolStatement,
	createDoctorClinicalOverride,
	applyOrthopedicProtocolToVisit,
	VITA_BLEACH_SHADES,
	VITA_CLASSICAL_SHADES,
	VITA_SHADE_GROUPS,
	ALL_VITA_AND_BLEACH_SHADES,
	type OrthopedicProtocolPreset,
} from "../orthopedicProtocols.js";
import {
	calculateOrthopedicEconomics,
	STANDARD_ZTL_ORDER_PRESETS,
	VITA_CLASSIC_SHADES as CATALOG_VITA_CLASSIC_SHADES,
} from "../orthopedicCatalogData.js";

describe("Orthopedic Protocols & Dental Lab Chairside Engine (Mandate 8e, 8i, 8k, 8n)", () => {
	test("Содержит 4 ключевых этапа протезирования и расширенные ортопедические протоколы (Мандаты 8e, 8k, 8n)", () => {
		assert.ok(ORTHOPEDIC_CANONICAL_PROTOCOLS.length >= 5);

		const ids = ORTHOPEDIC_CANONICAL_PROTOCOLS.map((p) => p.id);
		assert.ok(ids.includes("ortho_prep_zirconia_emax"));
		assert.ok(ids.includes("ortho_impression_scan"));
		assert.ok(ids.includes("ortho_temp_crown_luxatemp"));
		assert.ok(ids.includes("ortho_permanent_cementation"));
		assert.ok(ids.includes("ortho_try_in_framework_crown"));
		assert.ok(ids.includes("ortho_removable_prosthetics"));
		assert.ok(ids.includes("ortho_norm_occlusion"));
	});

	test("Каждый протокол привязан к Этапу 3 плана лечения (stage_3_orthopedics) и Приказу 804н", () => {
		for (const proto of ORTHOPEDIC_CANONICAL_PROTOCOLS) {
			assert.ok(proto.order804nServices.length > 0, `${proto.id} должен содержать услуги 804н`);
			for (const s of proto.order804nServices) {
				assert.equal(
					s.stageKind,
					"stage_3_orthopedics",
					`Услуга ${s.code} в протоколе ${proto.id} должна принадлежать stage_3_orthopedics`,
				);
				assert.match(s.code, /^[A-Z]\d{2}\.\d{2}\.\d{3}/, `Код ${s.code} должен соответствовать формату 804н`);
			}
		}
	});

	test("Протоколы содержат валидные коды МКБ-10 и полные клинические разделы Формы 043/у", () => {
		for (const proto of ORTHOPEDIC_CANONICAL_PROTOCOLS) {
			assert.ok(proto.defaultIcd10.length >= 4, `Код МКБ-10 в ${proto.id} некорректен`);
			assert.ok(proto.anamnesis.trim().length > 20, `Анамнез в ${proto.id} не может быть пустым`);
			assert.ok(proto.objective.trim().length > 20, `Объективный статус в ${proto.id} не может быть пустым`);
			assert.ok(proto.treatment.trim().length > 30, `Лечение в ${proto.id} не может быть пустым`);
			assert.ok(proto.recommendations.trim().length > 10, `Рекомендации в ${proto.id} не могут быть пустыми`);
		}
	});

	test("formatOrthopedicProtocolStatement корректно добавляет зубы, челюсть, материал и цвет", () => {
		const prepProto = ORTHOPEDIC_CANONICAL_PROTOCOLS.find((p) => p.id === "ortho_prep_zirconia_emax")!;
		const formatted = formatOrthopedicProtocolStatement(prepProto, {
			teethFdi: [16, 26],
			jawScope: "upper",
			material: "ZrO2 Multi-Layer",
			colorVita: "A2",
		});

		assert.ok(formatted.objective.includes("[Зуб(ы): 16, 26 · Область: Верхняя челюсть · Материал: ZrO2 Multi-Layer · Цвет: A2]"));
		assert.ok(formatted.treatment.includes("[Зуб(ы): 16, 26 · Область: Верхняя челюсть · Материал: ZrO2 Multi-Layer · Цвет: A2]"));
		assert.ok(formatted.summaryLine.includes("Зуб 16, 26"));
	});

	test("createDoctorClinicalOverride создает валидный объект автономии врача (Мандат 8e п. 7)", () => {
		const override = createDoctorClinicalOverride({
			reason: "Аванс 30%, срочное изготовление каркаса",
			doctorName: "Д-р Иванов А.С.",
		});

		assert.equal(override.doctorClinicalOverride, true);
		assert.equal(override.mandate8e, true);
		assert.equal(override.doctorName, "Д-р Иванов А.С.");
		assert.ok(override.doctorOverrideReason.includes("Аванс 30%"));
		assert.ok(override.timestampIso.length > 10);
		assert.ok(override.notice.includes("Клинический оверрайд врача"));
	});

	test("applyOrthopedicProtocolToVisit генерирует CustomEvents для Формы 043/у, формулы, сметы и счёта (dente-add-services-to-invoice)", () => {
		const cementProto = ORTHOPEDIC_CANONICAL_PROTOCOLS.find((p) => p.id === "ortho_permanent_cementation")!;
		const eventsDispatched: Array<{ type: string; detail: unknown }> = [];
		const allEventNames: string[] = [];
		let callbackServices: unknown = null;

		const originalWindow = globalThis.window;
		const unsubs: Array<() => void> = [];
		try {
			Reflect.set(globalThis, "window", {});
			unsubs.push(
				onAnyClinicEvent((name) => allEventNames.push(String(name))),
				onClinicEvent("soap:apply-protocol", (detail) => eventsDispatched.push({ type: "dente-apply-soap-protocol", detail })),
				onClinicEvent("odontogram:update", (detail) => eventsDispatched.push({ type: "dente-odontogram-update", detail })),
				onClinicEvent("estimate:stage-add", (detail) => eventsDispatched.push({ type: "dente-estimate-stage-add", detail })),
				onClinicEvent("billing:add-services-to-invoice", (detail) => eventsDispatched.push({ type: "dente-add-services-to-invoice", detail })),
			);

			const result = applyOrthopedicProtocolToVisit({
				protocol: cementProto,
				options: {
					toothFdi: 21,
					material: "IPS e.max Press",
					colorVita: "A1",
				},
				showNotification: false,
				copyToClipboard: false,
				onAddToInvoice: (services) => {
					callbackServices = services;
				},
			});

			assert.deepEqual(result.teethNumbers, [21]);
			assert.equal(result.services.length, 3);
			assert.ok(eventsDispatched.some((e) => e.type === "dente-apply-soap-protocol"));
			assert.ok(eventsDispatched.some((e) => e.type === "dente-odontogram-update"));
			assert.ok(eventsDispatched.some((e) => e.type === "dente-estimate-stage-add"));
			assert.ok(
				eventsDispatched.some((e) => e.type === "dente-add-services-to-invoice"),
				"Событие dente-add-services-to-invoice должно быть отправлено для немедленной оплаты у кресла",
			);
			assert.equal(
				allEventNames.includes("inventory:writeoff"),
				false,
				"Мёртвое событие inventory:writeoff (0 подписчиков) не должно отправляться",
			);
			assert.equal(
				allEventNames.includes("inventory:reload"),
				false,
				"inventory:reload не должен отправляться без реального серверного списания",
			);

			const estimateEvent = eventsDispatched.find((e) => e.type === "dente-estimate-stage-add");
			assert.equal((estimateEvent?.detail as { stageKind: string }).stageKind, "stage_3_orthopedics");

			// Проверка структуры dente-add-services-to-invoice
			const invoiceEvent = eventsDispatched.find((e) => e.type === "dente-add-services-to-invoice")!;
			const invoiceDetail = invoiceEvent.detail as {
				toothNumber: number;
				teethNumbers: number[];
				services: Array<{
					code: string;
					nameRu: string;
					name: string;
					priceRub: number;
					suggestedPriceRub: number;
					toothNumber: number;
					stageKind: string;
				}>;
			};
			assert.equal(invoiceDetail.toothNumber, 21);
			assert.deepEqual(invoiceDetail.teethNumbers, [21]);
			assert.ok(invoiceDetail.services.length >= 3);

			for (const s of invoiceDetail.services) {
				assert.ok(s.code, "Услуга должна содержать code");
				assert.ok(s.nameRu, "Услуга должна содержать nameRu");
				assert.ok(s.name, "Услуга должна содержать name");
				assert.equal(typeof s.priceRub, "number", "priceRub должен быть числом");
				assert.ok(s.priceRub > 0, "priceRub должен быть > 0");
				assert.ok("priceKopecks" in s && typeof s.priceKopecks === "number", "priceKopecks должен быть числом");
				assert.ok("amountKopecks" in s && typeof s.amountKopecks === "bigint", "amountKopecks должен быть bigint");
				assert.equal(s.toothNumber, 21, "toothNumber должен совпадать с зубом");
				assert.equal(s.stageKind, "stage_3_orthopedics");
			}

			// Проверка прямого вызова коллбека onAddToInvoice
			assert.ok(Array.isArray(callbackServices), "onAddToInvoice должен быть вызван с массивом услуг");
			assert.equal((callbackServices as Array<unknown>).length, 3);
		} finally {
			for (const unsub of unsubs) unsub();
			if (originalWindow === undefined) {
				Reflect.deleteProperty(globalThis, "window");
			} else {
				Reflect.set(globalThis, "window", originalWindow);
			}
		}
	});

	test("Автоматически привязывает атрибуты заказа ЗТЛ (номер наряда, техник, материал, гарантийный паспорт) к зубу и услуге фиксации A16.07.004", () => {
		const cementProto = ORTHOPEDIC_CANONICAL_PROTOCOLS.find((p) => p.id === "ortho_permanent_cementation")!;
		const eventsDispatched: Array<{ type: string; detail: unknown }> = [];

		const originalWindow = globalThis.window;
		const unsubs: Array<() => void> = [];
		try {
			Reflect.set(globalThis, "window", {});
			unsubs.push(
				onClinicEvent("billing:add-services-to-invoice", (detail) => eventsDispatched.push({ type: "dente-add-services-to-invoice", detail })),
			);

			const result = applyOrthopedicProtocolToVisit({
				protocol: cementProto,
				options: {
					toothFdi: 46,
					material: "ZrO2 Multi-Layer",
					colorVita: "A2",
					labOrderId: "lab-order-402",
					labOrderNumber: "ЗТЛ-402",
					technicianName: "Смирнов А.В.",
					warrantyPassport: "ГП-ЗТЛ-402",
				},
				showNotification: false,
				copyToClipboard: false,
			});

			assert.ok(result.formatted.treatment.includes("Наряд ЗТЛ: ЗТЛ-402"));
			assert.ok(result.formatted.treatment.includes("Техник: Смирнов А.В."));
			assert.ok(result.formatted.treatment.includes("Гарантийный паспорт: ГП-ЗТЛ-402"));

			const invoiceEvent = eventsDispatched.find((e) => e.type === "dente-add-services-to-invoice")!;
			const invoiceDetail = invoiceEvent.detail as {
				labOrderNumber: string;
				technicianName: string;
				warrantyPassport: string;
				services: Array<{
					code: string;
					toothNumber: number;
					labOrderNumber: string;
					technicianName: string;
					materialName: string;
					warrantyPassport: string;
				}>;
			};

			assert.equal(invoiceDetail.labOrderNumber, "ЗТЛ-402");
			assert.equal(invoiceDetail.technicianName, "Смирнов А.В.");
			assert.equal(invoiceDetail.warrantyPassport, "ГП-ЗТЛ-402");

			const a16Service = invoiceDetail.services.find((s) => s.code === "A16.07.004");
			assert.ok(a16Service, "Услуга A16.07.004 должна быть в счёте");
			assert.equal(a16Service.toothNumber, 46);
			assert.equal(a16Service.labOrderNumber, "ЗТЛ-402");
			assert.equal(a16Service.technicianName, "Смирнов А.В.");
			assert.equal(a16Service.materialName, "ZrO2 Multi-Layer");
			assert.equal(a16Service.warrantyPassport, "ГП-ЗТЛ-402");
		} finally {
			if (originalWindow === undefined) {
				Reflect.deleteProperty(globalThis, "window");
			} else {
				Reflect.set(globalThis, "window", originalWindow);
			}
		}
	});

	test("Все ортопедические протоколы содержат канонические коды Приказа 804н", () => {
		const prepProto = ORTHOPEDIC_CANONICAL_PROTOCOLS.find((p) => p.id === "ortho_prep_zirconia_emax")!;
		const tryInProto = ORTHOPEDIC_CANONICAL_PROTOCOLS.find((p) => p.id === "ortho_try_in_framework_crown")!;
		const cementProto = ORTHOPEDIC_CANONICAL_PROTOCOLS.find((p) => p.id === "ortho_permanent_cementation")!;
		const removableProto = ORTHOPEDIC_CANONICAL_PROTOCOLS.find((p) => p.id === "ortho_removable_prosthetics")!;

		// Препарирование и временная коронка (A16.07.004, A16.07.004.001) + слепок/сканирование + окклюзия
		const prepCodes = prepProto.order804nServices.map((s) => s.code);
		assert.ok(prepCodes.includes("A16.07.004"), "Препарирование A16.07.004 обязательно");
		assert.ok(prepCodes.includes("A16.07.004.001"), "Временная коронка A16.07.004.001 обязательна");
		assert.ok(prepCodes.includes("A02.07.010"), "Регистрация окклюзии A02.07.010 обязательна");

		// Примерка конструкции (A16.07.025)
		const tryInCodes = tryInProto.order804nServices.map((s) => s.code);
		assert.ok(tryInCodes.includes("A16.07.025"), "Примерка A16.07.025 обязательна");

		// Постоянная фиксация (A16.07.004, A16.07.004.002, A06.07.007)
		const cementCodes = cementProto.order804nServices.map((s) => s.code);
		assert.ok(cementCodes.includes("A16.07.004"), "Восстановление зуба коронкой A16.07.004 обязательно");
		assert.ok(cementCodes.includes("A16.07.004.002"), "Постоянная фиксация A16.07.004.002 обязательна");
		assert.ok(cementCodes.includes("A06.07.007"), "Рентген-контроль A06.07.007 обязателен");
		const cementFixationService = cementProto.order804nServices.find((s) => s.code === "A16.07.004.002");
		assert.ok(cementFixationService?.nameRu.includes("несъёмной"), "A16.07.004.002 должен использовать орфографию «несъёмной»");
		assert.equal(/несъемн/i.test(cementFixationService?.nameRu ?? ""), false, "A16.07.004.002 не должен содержать «несъемн»");

		// Съемное протезирование (A16.07.035, A16.07.023, A02.07.010)
		const removableCodes = removableProto.order804nServices.map((s) => s.code);
		assert.ok(removableCodes.includes("A16.07.035"), "ЧСПП A16.07.035 обязательно");
		assert.ok(removableCodes.includes("A16.07.023"), "ПСПП A16.07.023 обязательно");
		assert.ok(removableCodes.includes("A02.07.010"), "ЦСЧ валиками A02.07.010 обязательно");
	});

	test("Абсолютный запрет эмодзи в протоколах ортопедии (Мандат 8d)", () => {
		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		for (const proto of ORTHOPEDIC_CANONICAL_PROTOCOLS) {
			assert.equal(emojiRegex.test(proto.titleRu), false, `Emoji в titleRu: ${proto.titleRu}`);
			assert.equal(emojiRegex.test(proto.shortLabel), false, `Emoji в shortLabel: ${proto.shortLabel}`);
			assert.equal(emojiRegex.test(proto.anamnesis), false, `Emoji в anamnesis`);
			assert.equal(emojiRegex.test(proto.objective), false, `Emoji в objective`);
			assert.equal(emojiRegex.test(proto.treatment), false, `Emoji в treatment`);
			assert.equal(emojiRegex.test(proto.recommendations), false, `Emoji в recommendations`);
			for (const s of proto.order804nServices) {
				assert.equal(emojiRegex.test(s.nameRu), false, `Emoji в названии услуги: ${s.nameRu}`);
			}
		}
	});

	test("Шкала VITA Classical и Bleach содержит полные наборы калиброванных оттенков (BL1..BL4, A1..D4)", () => {
		assert.equal(VITA_BLEACH_SHADES.length, 4);
		assert.deepEqual([...VITA_BLEACH_SHADES], ["BL1", "BL2", "BL3", "BL4"]);

		assert.equal(VITA_CLASSICAL_SHADES.length, 16);
		assert.ok(VITA_CLASSICAL_SHADES.includes("A1"));
		assert.ok(VITA_CLASSICAL_SHADES.includes("A2"));
		assert.ok(VITA_CLASSICAL_SHADES.includes("A3"));
		assert.ok(VITA_CLASSICAL_SHADES.includes("A3.5"));
		assert.ok(VITA_CLASSICAL_SHADES.includes("B1"));
		assert.ok(VITA_CLASSICAL_SHADES.includes("B2"));
		assert.ok(VITA_CLASSICAL_SHADES.includes("C1"));
		assert.ok(VITA_CLASSICAL_SHADES.includes("D2"));

		assert.equal(ALL_VITA_AND_BLEACH_SHADES.length, 20);
		assert.equal(VITA_SHADE_GROUPS.length, 5);

		const groupNames = VITA_SHADE_GROUPS.map((g) => g.group);
		assert.deepEqual(groupNames, ["Bleach", "A", "B", "C", "D"]);
	});

	test("Мастер-пресет «✓ Стандартное протезирование коронкой» содержит полный цикл и автосписание БОМ (Мандаты 8e, 8n)", () => {
		const masterProto = ORTHOPEDIC_CANONICAL_PROTOCOLS.find((p) => p.id === "ortho_standard_crown_complete");
		assert.ok(masterProto, "ortho_standard_crown_complete должен присутствовать в реестре протоколов");
		assert.ok(masterProto.shortLabel.includes("Стандартное протезирование"), "Название должно содержать Стандартное протезирование");
		assert.equal(masterProto.quickWriteoffInventory, true, "Должен быть включен флаг быстрого автосписания БОМ");
		assert.ok(masterProto.consumables && masterProto.consumables.length >= 4, "Должен содержать расходные материалы");

		const consumableNames = masterProto.consumables!.map((c) => c.item);
		assert.ok(consumableNames.some((n) => Boolean(n) && (n!.includes("А-силикон") || n!.includes("VPS"))), "Слепочная масса А-силикон");
		assert.ok(consumableNames.some((n) => Boolean(n) && (n!.includes("Бис-акриловый") || n!.includes("провизорных"))), "Временная пластмасса PMMA");
		assert.ok(consumableNames.some((n) => Boolean(n) && (n!.includes("цемент") || n!.includes("СИЦ"))), "Постоянный цемент");

		const serviceCodes = masterProto.order804nServices.map((s) => s.code);
		assert.ok(serviceCodes.includes("A16.07.004"), "A16.07.004 (коронка)");
		assert.ok(serviceCodes.includes("A02.07.010.001"), "A02.07.010.001 (слепок А-силикон)");
		assert.ok(serviceCodes.includes("A02.07.010"), "A02.07.010 (регистрация прикуса)");
		assert.ok(serviceCodes.includes("A16.07.004.001"), "A16.07.004.001 (временная коронка)");
		assert.ok(serviceCodes.includes("A16.07.025"), "A16.07.025 (примерка каркаса)");
		assert.ok(serviceCodes.includes("A16.07.004.002"), "A16.07.004.002 (постоянная цементировка)");
		assert.ok(serviceCodes.includes("A06.07.003"), "A06.07.003 (прицельный рентген-контроль)");
	});

	test("calculateOrthopedicEconomics считает экономику нарядов строго в копейках без float-дрейфа", () => {
		for (const preset of STANDARD_ZTL_ORDER_PRESETS) {
			assert.equal(typeof preset.pricePatientKopecks, "number", `${preset.id}: pricePatientKopecks должен быть в копейках`);
			assert.equal(typeof preset.amountKopecks, "number", `${preset.id}: amountKopecks должен быть в копейках`);
			assert.equal(typeof preset.costMaterialsKopecks, "number", `${preset.id}: costMaterialsKopecks должен быть в копейках`);
			assert.equal("pricePatientRub" in preset, false, `${preset.id}: float pricePatientRub должен быть удалён`);
			assert.equal("costZtlRub" in preset, false, `${preset.id}: float costZtlRub должен быть удалён`);
			assert.equal("costMaterialsRub" in preset, false, `${preset.id}: float costMaterialsRub должен быть удалён`);
		}

		const single = calculateOrthopedicEconomics("zirconia", 1);
		assert.equal(single.unitsCount, 1);
		assert.equal(single.grossPriceKopecks, 2400000n);
		assert.equal(single.ztlCostKopecks, 750000n);
		assert.equal(single.materialsCostKopecks, 120000n);
		assert.equal(single.netMarginKopecks, 1530000n);
		assert.equal(single.marginPercent, 64);
		assert.equal("grossPriceRub" in single, false);

		const triple = calculateOrthopedicEconomics("zirconia", 3);
		assert.equal(triple.unitsCount, 3);
		assert.equal(triple.grossPriceKopecks, 7200000n);
		assert.equal(triple.ztlCostKopecks, 2250000n);
		assert.equal(triple.materialsCostKopecks, 360000n);
		assert.equal(triple.netMarginKopecks, 4590000n);
		assert.equal(triple.marginPercent, 64);

		const allOn4 = calculateOrthopedicEconomics("all_on_4", 1);
		assert.equal(allOn4.grossPriceKopecks, 18000000n);
		assert.equal(allOn4.ztlCostKopecks, 5500000n);
		assert.equal(allOn4.materialsCostKopecks, 850000n);
		assert.equal(allOn4.netMarginKopecks, 11650000n);

		const fallback = calculateOrthopedicEconomics("non_existent_preset", 0);
		assert.equal(fallback.unitsCount, 1);
		assert.equal(fallback.grossPriceKopecks, 2400000n);

		assert.equal(CATALOG_VITA_CLASSIC_SHADES.length, 20);
	});

	test("dispatchOrthopedicsWriteoffInBackground: 200 (вкл. isOverdraft) отправляет UUIDv7 Idempotency-Key, inventory:reload и инвалидирует RQ", async () => {
		const originalFetch = globalThis.fetch;
		const captured: { url: string; method: string; idempotencyKey: string; body: string } = {
			url: "", method: "", idempotencyKey: "", body: "",
		};
		const reloadEvents: unknown[] = [];
		const toasts: Array<{ text: string; type: string }> = [];
		const invalidatedKeys: string[] = [];
		const origInvalidate = denteQueryClient.invalidateQueries.bind(denteQueryClient);
		denteQueryClient.invalidateQueries = (async (filters?: { queryKey?: readonly unknown[] }) => {
			if (Array.isArray(filters?.queryKey) && filters.queryKey.length > 0) {
				invalidatedKeys.push(String(filters.queryKey[0]));
			}
		}) as typeof denteQueryClient.invalidateQueries;
		const unsubReload = onClinicEvent("inventory:reload", (detail) => reloadEvents.push(detail));
		const unsubToast = onClinicEvent("toast:show", (detail) => toasts.push({ text: detail.text, type: detail.type }));

		globalThis.fetch = (async (input, init) => {
			captured.url = String(input);
			captured.method = String(init?.method ?? "");
			const headers = new Headers(init?.headers);
			captured.idempotencyKey = headers.get("Idempotency-Key") ?? "";
			captured.body = typeof init?.body === "string" ? init.body : "";
			return new Response(
				JSON.stringify({ success: true, data: { isOverdraft: true, deductedItems: [{ id: "1" }, { id: "2" }] } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			const cementProto = ORTHOPEDIC_CANONICAL_PROTOCOLS.find((p) => p.id === "ortho_permanent_cementation")!;
			const ok = await dispatchOrthopedicsWriteoffInBackground({
				protocol: cementProto,
				organizationId: "org-ortho-1",
				visitId: "visit-42",
				teethParts: ["16", "26"],
				baseUrl: "http://127.0.0.1:4100",
			});

			assert.equal(ok, true);
			assert.equal(captured.method, "POST");
			assert.equal(captured.url, "http://127.0.0.1:4100/api/inventory/org-ortho-1/quick-writeoff-visit-bundle");
			assert.match(captured.idempotencyKey, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
			const parsedBody = JSON.parse(captured.body) as Record<string, unknown>;
			assert.equal(parsedBody.visitType, "orthopedics_cementation");
			assert.equal(parsedBody.visitId, "visit-42");
			assert.equal("allowOverdraft" in parsedBody, false, ".strict() body on backend forbids unknown keys");
			assert.equal(reloadEvents.length, 1);
			assert.deepEqual(invalidatedKeys.sort(), ["inventory", "warehouse"]);
			assert.ok(toasts.some((t) => t.type === "warning" && t.text.includes("в минус")));
		} finally {
			unsubReload();
			unsubToast();
			denteQueryClient.invalidateQueries = origInvalidate;
			globalThis.fetch = originalFetch;
		}
	});

	test("dispatchOrthopedicsWriteoffInBackground: 500 и сетевой сбой показывают честный error-тост и НЕ шлют inventory:reload", async () => {
		const originalFetch = globalThis.fetch;
		const reloadEvents: unknown[] = [];
		const toasts: Array<{ text: string; type: string }> = [];
		const invalidatedKeys: string[] = [];
		const origInvalidate = denteQueryClient.invalidateQueries.bind(denteQueryClient);
		denteQueryClient.invalidateQueries = (async (filters?: { queryKey?: readonly unknown[] }) => {
			if (Array.isArray(filters?.queryKey) && filters.queryKey.length > 0) {
				invalidatedKeys.push(String(filters.queryKey[0]));
			}
		}) as typeof denteQueryClient.invalidateQueries;
		const unsubReload = onClinicEvent("inventory:reload", (detail) => reloadEvents.push(detail));
		const unsubToast = onClinicEvent("toast:show", (detail) => toasts.push({ text: detail.text, type: detail.type }));
		const prepProto = ORTHOPEDIC_CANONICAL_PROTOCOLS.find((p) => p.id === "ortho_prep_zirconia_emax")!;

		try {
			globalThis.fetch = (async () => new Response(JSON.stringify({ error: "boom" }), { status: 500 })) as typeof fetch;
			const ok500 = await dispatchOrthopedicsWriteoffInBackground({
				protocol: prepProto,
				organizationId: "org-ortho-2",
				baseUrl: "http://127.0.0.1:4100",
			});
			assert.equal(ok500, false);
			assert.equal(reloadEvents.length, 0);
			assert.equal(invalidatedKeys.length, 0);
			assert.ok(toasts.some((t) => t.type === "error" && t.text.includes("500")));

			toasts.length = 0;
			globalThis.fetch = (async () => {
				throw new TypeError("Failed to fetch");
			}) as typeof fetch;
			const okNet = await dispatchOrthopedicsWriteoffInBackground({
				protocol: prepProto,
				organizationId: "org-ortho-2",
				baseUrl: "http://127.0.0.1:4100",
			});
			assert.equal(okNet, false);
			assert.equal(reloadEvents.length, 0);
			assert.equal(invalidatedKeys.length, 0);
			assert.ok(toasts.some((t) => t.type === "error" && t.text.includes("нет связи с сервером")));
		} finally {
			unsubReload();
			unsubToast();
			denteQueryClient.invalidateQueries = origInvalidate;
			globalThis.fetch = originalFetch;
		}
	});

	test("dispatchOrthopedicsWriteoffInBackground: при пустом orgId, пустом baseUrl или отсутствии warehouseBundleType — 0 fetch и 0 reload", async () => {
		const originalFetch = globalThis.fetch;
		let fetchCalls = 0;
		const reloadEvents: unknown[] = [];
		const unsubReload = onClinicEvent("inventory:reload", (detail) => reloadEvents.push(detail));
		globalThis.fetch = (async () => {
			fetchCalls += 1;
			return new Response("{}", { status: 200 });
		}) as typeof fetch;
		const prepProto = ORTHOPEDIC_CANONICAL_PROTOCOLS.find((p) => p.id === "ortho_prep_zirconia_emax")!;
		const tryInProto = ORTHOPEDIC_CANONICAL_PROTOCOLS.find((p) => p.id === "ortho_try_in_framework_crown")!;

		try {
			const resNoOrg = dispatchOrthopedicsWriteoffInBackground({
				protocol: prepProto,
				organizationId: "",
				baseUrl: "http://127.0.0.1:4100",
			});
			const resNoBase = dispatchOrthopedicsWriteoffInBackground({
				protocol: prepProto,
				organizationId: "org-ortho-3",
				baseUrl: "",
			});
			const resNoBundle = dispatchOrthopedicsWriteoffInBackground({
				protocol: tryInProto,
				organizationId: "org-ortho-3",
				baseUrl: "http://127.0.0.1:4100",
			});
			assert.equal(resNoOrg, null);
			assert.equal(resNoBase, null);
			assert.equal(resNoBundle, null);
			assert.equal(fetchCalls, 0);
			assert.equal(reloadEvents.length, 0);
		} finally {
			unsubReload();
			globalThis.fetch = originalFetch;
		}
	});
});
