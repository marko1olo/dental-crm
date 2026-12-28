/**
 * studioModalFooterEmptyState.test.tsx — Поведенческие тесты подвала студии планов лечения (B.1, Мандаты 8bi, 8e).
 * Проверяет отсутствие фальшивого «Выбранный вариант: «Оптимум» — 0 ₽» на пустом плане,
 * сохранение реальной суммы на заполненном плане и разблокированный Primary CTA.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StudioModalFooter } from "../studioModules/StudioModalFooter";
import { TreatmentPlanStudioModal } from "../TreatmentPlanStudioModal";

describe("B.1 StudioModalFooter — честный Empty State без «0 ₽» и разблокированный CTA", () => {
	it("1. На пустом плане (hasItems=false) скрывает «Выбранный вариант: «Оптимум» — 0 ₽» и показывает честную подсказку", () => {
		const html = renderToStaticMarkup(
			React.createElement(StudioModalFooter, {
				sanitizedActiveTitle: "Оптимум",
				activeTierTotalRub: 0,
				hasItems: false,
				handleSaveDraft: () => {},
				handleApprove: () => {},
			}),
		);

		assert.ok(html.includes('data-testid="studio-footer-empty-hint"'));
		assert.ok(html.includes("План пока пуст"));
		assert.equal(html.includes("Выбранный вариант:"), false);
		assert.equal(html.includes("0 ₽"), false);
		assert.equal(html.includes("0&nbsp;₽"), false);
		assert.equal(/<button[^>]*\sdisabled(?:\s*=|[\s>])/i.test(html), false, "Primary CTA и Черновик не должны быть disabled (8e)");
	});

	it("2. Без явного hasItems при activeTierTotalRub <= 0 также не выводит фальшивые 0 ₽", () => {
		const html = renderToStaticMarkup(
			React.createElement(StudioModalFooter, {
				sanitizedActiveTitle: "Оптимум",
				activeTierTotalRub: 0,
				handleSaveDraft: () => {},
				handleApprove: () => {},
			}),
		);

		assert.ok(html.includes('data-testid="studio-footer-empty-hint"'));
		assert.equal(html.includes("Выбранный вариант:"), false);
	});

	it("3. На заполненном плане (hasItems=true, 45 000 ₽) отображает выбранный вариант и точную сумму", () => {
		const html = renderToStaticMarkup(
			React.createElement(StudioModalFooter, {
				sanitizedActiveTitle: "Оптимум",
				activeTierTotalRub: 45000,
				hasItems: true,
				handleSaveDraft: () => {},
				handleApprove: () => {},
			}),
		);

		assert.equal(html.includes('data-testid="studio-footer-empty-hint"'), false);
		assert.ok(html.includes("Выбранный вариант:"));
		assert.ok(html.includes("«Оптимум»"));
		assert.ok(html.includes("45") && html.includes("000"));
	});

	it("4. На заполненном плане со 100% скидкой врача (hasItems=true, activeTierTotalRub=0) не подменяет итог заглушкой пустого плана", () => {
		const html = renderToStaticMarkup(
			React.createElement(StudioModalFooter, {
				sanitizedActiveTitle: "Оптимум",
				activeTierTotalRub: 0,
				hasItems: true,
				handleSaveDraft: () => {},
				handleApprove: () => {},
			}),
		);

		assert.equal(html.includes('data-testid="studio-footer-empty-hint"'), false);
		assert.ok(html.includes("Выбранный вариант:"));
		assert.ok(html.includes("«Оптимум»"));
	});

	it("5. TreatmentPlanStudioModal на пустом плане (вкладка Витрина) не рендерит «Выбранный вариант: «Оптимум» — 0 ₽» в футере", () => {
		const html = renderToStaticMarkup(
			React.createElement(TreatmentPlanStudioModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Тестовый Пациент",
				initialActiveTab: "showcase",
				initialStages: [],
				isDemoMode: false,
			}),
		);

		assert.ok(html.includes('data-testid="patient-showcase-studio"'));
		assert.ok(html.includes('data-testid="studio-footer-empty-hint"'));
		assert.equal(html.includes("Выбранный вариант:"), false);
		assert.equal(/«Оптимум»\s*[—-]\s*0[\s\u00a0]₽/.test(html), false);
	});
});
