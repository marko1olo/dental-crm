/**
 * apps/web/src/components/catalog/__tests__/pricelistStudioSSOT.test.tsx
 *
 * Исчерпывающий Red Team аудит и верификация канонического SSOT прейскуранта.
 * Проверяет: 0 float-ошибок, 6 клинических категорий, автономию врача (Мандат 8e),
 * отсутствие канцелярита (Мандат 8x), быстрый поиск, Apple HIG и Direct Launchers.
 */

import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it } from "node:test";
import {
	CANONICAL_CLINICAL_BUNDLES,
	CANONICAL_CLINICAL_CATEGORIES,
	CANONICAL_PRICELIST_PRESETS,
	calculateMarginKopecks,
	calculateMarginPercent,
	calculatePricelistStats,
	filterPricelist,
	formatKopecksToRubles,
	parseRublesToKopecks,
	loadCanonicalPricelist,
	normalizeCategoryToBackend,
	normalizeCategoryFromBackend,
	getSpecialtyForCategory,
	getCategoryDisplayLabel,
} from "../pricelistCatalogData";
import {
	PricelistStudioModal,
	ServicePriceListStudioModal,
	type PricelistInputItem,
} from "../PricelistStudioModal";
import { PriceItemEditModal } from "../../settings/pricesTab/PriceItemEditModal";
import { WorkspaceStudioOverlayHost } from "../../appLayout/WorkspaceStudioOverlayHost";
import { resolveClinicRoute } from "../../../router/routeResolver";
import { setRuntimeDemoMode } from "../../../lib/demoMode";

describe("Канонический SSOT прейскуранта DENTE CRM", () => {
	describe("1. Финансовая целочисленная математика (0 float-ошибок)", () => {
		it("форматирует копейки в человекочитаемые рубли", () => {
			assert.equal(formatKopecksToRubles(0), "0\u00A0₽");
			assert.equal(formatKopecksToRubles(50000), "500\u00A0₽");
			assert.equal(formatKopecksToRubles(450000), "4\u00A0500\u00A0₽");
			assert.equal(formatKopecksToRubles(3500000), "35\u00A0000\u00A0₽");
		});

		it("надежно парсит строки цен в копейки без искажений", () => {
			assert.equal(parseRublesToKopecks("4 500 ₽"), 450000);
			assert.equal(parseRublesToKopecks("35000"), 3500000);
			assert.equal(parseRublesToKopecks("4500,50"), 450050);
			assert.equal(parseRublesToKopecks("1 200.00 руб"), 120000);
			assert.equal(parseRublesToKopecks("мусор"), 0);
		});

		it("вычисляет маржинальность в копейках и процентах", () => {
			const marginKop = calculateMarginKopecks(450000, 70000);
			assert.equal(marginKop, 380000);
			const marginPct = calculateMarginPercent(450000, 70000);
			assert.equal(marginPct, 84); // (3800/4500)*100 = 84%
		});
	});

	describe("2. Клиническая полнота РФ (Мандаты 8x, 8n)", () => {
		it("содержит ровно 8 канонических категорий частной стоматологии", () => {
			assert.equal(CANONICAL_CLINICAL_CATEGORIES.length, 8);
			const keys = CANONICAL_CLINICAL_CATEGORIES.map((c) => c.key);
			assert.deepEqual(keys, [
				"therapy",
				"surgery",
				"orthopedics",
				"orthodontics",
				"implantology",
				"pediatric",
				"hygiene",
				"diagnostics",
			]);
		});

		it("использует живой русский язык без советских приказов 804н", () => {
			for (const cat of CANONICAL_CLINICAL_CATEGORIES) {
				assert.ok(!cat.title.includes("804н"), "Заголовок не должен содержать 804н");
				assert.ok(!cat.title.includes("номенклатура Минздрава"), "Без канцелярита");
				assert.ok(cat.description.length > 10, "Категория должна иметь клиническое описание");
			}
		});

		it("базовый пресет включает все 10 золотых позиций частной клиники", () => {
			const titles = CANONICAL_PRICELIST_PRESETS.map((p) => p.title);
			assert.ok(titles.includes("Консультация стоматолога (первичная)"));
			assert.ok(titles.includes("Прицельный снимок / Визиография"));
			assert.ok(titles.includes("Лечение кариеса (световая пломба)"));
			assert.ok(titles.includes("Эндодонтическое лечение (1 канал)"));
			assert.ok(titles.includes("Профессиональная гигиена полости рта (воздушно-абразивная чистка + УЗ)"));
			assert.ok(titles.includes("Удаление зуба (простое)"));
			assert.ok(titles.includes("Удаление зуба мудрости (сложное)"));
			assert.ok(titles.includes("Металлокерамическая коронка"));
			assert.ok(titles.includes("Коронка из диоксида циркония"));
			assert.ok(titles.includes("Установка дентального имплантата (этап 1)"));
		});

		it("содержит готовые клинические комплексы (Мандаты 8e, 8n)", () => {
			assert.ok(CANONICAL_CLINICAL_BUNDLES.length >= 4);
			const bundleTitles = CANONICAL_CLINICAL_BUNDLES.map((b) => b.shortTitle);
			assert.ok(bundleTitles.includes("Лечение кариеса"));
			assert.ok(bundleTitles.includes("Профгигиена полости рта"));
			assert.ok(bundleTitles.includes("Простое удаление зуба"));
			assert.ok(bundleTitles.includes("Сложное удаление зуба"));

			for (const b of CANONICAL_CLINICAL_BUNDLES) {
				assert.ok(b.priceKopecks > 0, "Цена пакета должна быть положительной");
				assert.ok(b.items.length >= 3, "Пакет должен содержать минимум 3 манипуляции");
			}
		});

		it("считает сводную статистику прейскуранта", () => {
			const stats = calculatePricelistStats(CANONICAL_PRICELIST_PRESETS);
			assert.ok(stats.totalItems >= 14);
			assert.equal(stats.activeItems, stats.totalItems);
			assert.ok(stats.avgMarginPercent > 60);
			assert.ok(stats.totalRevenuePotentialKopecks > 10000000);
		});
	});

	describe("3. Быстрый поиск и фильтрация", () => {
		it("фильтрует по выбранной категории", () => {
			const surgeryItems = filterPricelist(
				CANONICAL_PRICELIST_PRESETS,
				"surgery",
				"",
			);
			assert.ok(surgeryItems.length >= 3);
			assert.ok(surgeryItems.every((i) => i.category === "surgery"));
		});

		it("выполняет регистронезависимый поиск по названию", () => {
			const found = filterPricelist(CANONICAL_PRICELIST_PRESETS, "all", "кариес");
			assert.ok(found.length >= 1);
			assert.ok(found[0]?.title.includes("кариеса"));
		});

		it("выполняет поиск по коду артикула", () => {
			const found = filterPricelist(CANONICAL_PRICELIST_PRESETS, "all", "ИМПЛ-01");
			assert.equal(found.length, 1);
			assert.equal(found[0]?.title, "Установка дентального имплантата (этап 1)");

			const foundSurg = filterPricelist(CANONICAL_PRICELIST_PRESETS, "all", "ХИР-03");
			assert.equal(foundSurg.length, 1);
			assert.equal(foundSurg[0]?.title, "Резекция верхушки корня зуба");
		});
	});

	describe("4. Компонент PricelistStudioModal (Мандат 8e, Apple HIG)", () => {
		it("не рендерится в DOM при isOpen=false", () => {
			const html = renderToString(
				<PricelistStudioModal isOpen={false} onClose={() => {}} />,
			);
			assert.equal(html, "");
		});

		it("рендерит честное пустое состояние Дня 1 в боевом режиме и типовой пресет только в демо-режиме", () => {
			setRuntimeDemoMode(false);
			try {
				const prodHtml = renderToString(
					<PricelistStudioModal isOpen={true} onClose={() => {}} />,
				);
				assert.ok(prodHtml.includes("Прейскурант услуг"));
				assert.ok(prodHtml.includes("Поиск по названию, коду или процедуре..."));
				assert.ok(prodHtml.includes("Добавить услугу"));
				assert.ok(prodHtml.includes("Все категории"));
				assert.ok(prodHtml.includes("Печать A4"));
				assert.ok(prodHtml.includes("Экспорт"));
				assert.ok(prodHtml.includes("Прайс-лист пуст"));
				assert.ok(prodHtml.includes("Загрузить типовой прайс"));
				assert.equal(prodHtml.includes("Лечение кариеса (световая пломба)"), false);
				assert.equal(prodHtml.includes("Установка дентального имплантата (этап 1)"), false);
				assert.equal(prodHtml.includes("41\u00A0500\u00A0₽"), false, "Prod Day-1 quick bundle chips must not leak template prices");
			} finally {
				setRuntimeDemoMode(null);
			}

			setRuntimeDemoMode(true);
			try {
				const demoHtml = renderToString(
					<PricelistStudioModal isOpen={true} onClose={() => {}} />,
				);
				assert.ok(demoHtml.includes("Лечение кариеса (световая пломба)"));
				assert.ok(demoHtml.includes("Установка дентального имплантата (этап 1)"));
				assert.ok(demoHtml.includes("41\u00A0500\u00A0₽"), "Demo mode keeps showcase bundle prices");
			} finally {
				setRuntimeDemoMode(null);
			}
		});

		it("рендерит нативный Bottom Sheet формы добавления (Apple HIG, Мандат 8e)", () => {
			const html = renderToString(
				<PriceItemEditModal
					isOpen={true}
					editingItem={null}
					formCode="ТЕР-99"
					formTitle="Новая услуга"
					formCategory="therapy"
					formPriceRub="4200"
					formCostRub="800"
					formDuration="45"
					onCodeChange={() => {}}
					onTitleChange={() => {}}
					onCategoryChange={() => {}}
					onPriceChange={() => {}}
					onCostChange={() => {}}
					onDurationChange={() => {}}
					onClose={() => {}}
					onSubmit={() => {}}
				/>,
			);
			assert.ok(
				html.includes('data-testid="price-item-edit-modal"'),
				"Модалка должна рендериться через канонический ResponsiveModalSurface",
			);
			assert.ok(
				html.includes("w-9 h-1.5 rounded-full") && html.includes("touch-pan-y"),
				"Должен быть нативный мобильный Drag Handle (ResponsiveModalSurface, Apple HIG)",
			);
			assert.ok(html.includes("Новая услуга клиники"), "Заголовок новой услуги");
			assert.ok(html.includes("Добавить услугу"), "Кнопка сохранения");
			assert.ok(!/\sdisabled(?=[=\s>\/])/i.test(html), "Кнопка НИКОГДА не заблокирована (Мандат 8e)");
		});
	});

	describe("5. Pricelist Deep Links & Studio Overlay Host", () => {
		it("resolves #pricelist into persistent workspace view without orphan rendering", () => {
			const html = renderToString(<WorkspaceStudioOverlayHost />);
			assert.equal(html, "");
			assert.equal(resolveClinicRoute("", "#pricelist").view, "pricelist");
		});
	});

	describe("6. Red Team инквизиция дефектов (DEF-PRICE-01..05)", () => {
		it("нормализует категории фронтенда в бэкендовую схему serviceCategorySchema (DEF-PRICE-01)", () => {
			assert.equal(normalizeCategoryToBackend("orthopedics"), "prosthetics");
			assert.equal(normalizeCategoryToBackend("diagnostics"), "imaging");
			assert.equal(normalizeCategoryToBackend("implantology"), "surgery");
			assert.equal(normalizeCategoryToBackend("pediatric"), "therapy");
			assert.equal(normalizeCategoryToBackend("therapy"), "therapy");
			assert.equal(normalizeCategoryToBackend("surgery"), "surgery");
			assert.equal(normalizeCategoryToBackend("hygiene"), "hygiene");
		});

		it("нормализует категории бэкенда в студийные категории прейскуранта (DEF-PRICE-01)", () => {
			assert.equal(normalizeCategoryFromBackend("prosthetics"), "orthopedics");
			assert.equal(normalizeCategoryFromBackend("imaging"), "diagnostics");
			assert.equal(normalizeCategoryFromBackend("consultation"), "diagnostics");
			assert.equal(normalizeCategoryFromBackend("documents"), "diagnostics");
			assert.equal(normalizeCategoryFromBackend("surgery"), "surgery");
			assert.equal(normalizeCategoryFromBackend("therapy"), "therapy");
		});

		it("динамически определяет специальность врача без тотального хардкода therapist (DEF-PRICE-04)", () => {
			assert.equal(getSpecialtyForCategory("surgery"), "surgeon");
			assert.equal(getSpecialtyForCategory("implantology"), "surgeon");
			assert.equal(getSpecialtyForCategory("orthopedics"), "orthopedist");
			assert.equal(getSpecialtyForCategory("prosthetics"), "orthopedist");
			assert.equal(getSpecialtyForCategory("orthodontics"), "orthodontist");
			assert.equal(getSpecialtyForCategory("hygiene"), "hygienist");
			assert.equal(getSpecialtyForCategory("pediatric"), "pediatric");
			assert.equal(getSpecialtyForCategory("diagnostics"), "radiologist");
			assert.equal(getSpecialtyForCategory("imaging"), "radiologist");
			assert.equal(getSpecialtyForCategory("therapy"), "therapist");
		});

		it("преобразует категории в человекочитаемые русские названия без утечки английских энумов (DEF-PRICE-03)", () => {
			assert.equal(getCategoryDisplayLabel("prosthetics"), "Ортопедия");
			assert.equal(getCategoryDisplayLabel("imaging"), "Диагностика");
			assert.equal(getCategoryDisplayLabel("consultation"), "Консультация");
			assert.equal(getCategoryDisplayLabel("orthopedics"), "Ортопедия");
			assert.equal(getCategoryDisplayLabel("surgery"), "Хирургия");
			assert.equal(getCategoryDisplayLabel("therapy"), "Терапия");
		});

		it("корректно сохраняет нулевую цену (0 ₽) и не превращает её в 3500 ₽ (DEF-PRICE-05)", () => {
			const freeItem: PricelistInputItem = {
				id: "srv-free",
				title: "Бесплатный профилактический осмотр",
				category: "therapy",
				priceRub: 0,
				basePriceRub: 0,
				durationMin: 15,
			};

			const html = renderToString(
				<PricelistStudioModal
					isOpen={true}
					onClose={() => {}}
					initialItems={[freeItem]}
				/>,
			);

			assert.ok(html.includes("0\u00A0₽"), "Цена должна быть строго 0 ₽");
			assert.ok(!html.includes("3\u00A0500\u00A0₽"), "0 ₽ не должно мутировать в 3500 ₽");
		});
	});
});
