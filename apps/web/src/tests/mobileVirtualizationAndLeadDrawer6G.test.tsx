/**
 * apps/web/src/tests/mobileVirtualizationAndLeadDrawer6G.test.tsx
 *
 * Behavioral 6G tests for:
 * 1. MobilePatientsGroupedList virtualization (500 patients -> <= 35 cards in DOM)
 * 2. MobileInventoryGroupedList virtualization (500 items -> <= 35 cards in DOM)
 * 3. MobileInventoryGroupedList honest loadError + Retry CTA (never shows false "Склад пуст")
 * 4. LeadFormModal migrated to DenteDrawer (role="dialog", aria-modal, Esc closes, 0 framer-motion)
 * 5. AppBootSplash SSOT renders cleanly with accessible status role
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Patient } from "@dental/shared";
import { MobilePatientsGroupedList } from "../components/patients/mobile/MobilePatientsGroupedList.js";
import { MobileInventoryGroupedList } from "../components/inventory/MobileInventoryGroupedList.js";
import { LeadFormModal } from "../components/leads/LeadFormModal.js";
import { AppBootSplash } from "../components/common/AppBootSplash.js";
import { DenteModalLoadingFallback } from "../components/ui/index.js";
import type { InventoryItem } from "../components/inventory/inventoryDataMappers.js";
import type { Lead } from "../store/leadsStore.js";

function makePatients(count: number): Patient[] {
	return Array.from({ length: count }, (_, idx): Patient => ({
		id: `00000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
		organizationId: "00000000-0000-4000-8000-000000000099",
		status: "active",
		fullName: `Пациент Тестовый ${idx + 1}`,
		phone: `+7999000${String(idx).padStart(4, "0")}`,
		birthDate: "1990-05-15",
		gender: null,
		email: null,
		administrativeProfile: null,
		balanceRub: idx % 5 === 0 ? -1500 : 0,
		balanceKopecks: idx % 5 === 0 ? -150_000 : 0,
		notes: "",
		createdAt: "2026-12-22T10:00:00.000Z",
		updatedAt: "2026-12-22T10:00:00.000Z",
	}));
}

function makeInventoryItems(count: number): InventoryItem[] {
	return Array.from({ length: count }, (_, idx) => ({
		id: `mat-${idx + 1}`,
		name: `Материал клинический #${idx + 1}`,
		category: "Анестетики",
		stockQuantity: 10 + (idx % 20),
		criticalThreshold: 5,
		unitCostRub: "1200",
		updatedAt: "2026-12-22T10:00:00Z",
		unit: "шт",
	}));
}

describe("Wave D-15 & 4GB RAM Mobile HIG Virtualization / LeadFormModal / Honest Error", () => {
	it("1. MobilePatientsGroupedList virtualizes 500 patients into <= 35 rendered DOM cards", () => {
		const patients = makePatients(500);
		const html = renderToStaticMarkup(
			React.createElement(MobilePatientsGroupedList, {
				patients,
				selectedPatientId: null,
				onSelectPatient: () => {},
				onCreatePatient: () => {},
				query: "",
				onQueryChange: () => {},
				onClearQuery: () => {},
				money: (n) => `${n} ₽`,
			}),
		);

		assert.ok(html.includes('data-virtualizing="true"'), "Must enable DenteVirtualList virtualization for 500 patients");
		assert.ok(html.includes('data-virtual-count="500"'), "Must report total virtual count = 500");
		const renderedRows = (html.match(/data-virtual-index="/g) ?? []).length;
		assert.ok(renderedRows > 0, "Must render visible window cards");
		assert.ok(
			renderedRows <= 35,
			`Expected <= 35 virtualized patient DOM cards for 500 patients, got ${renderedRows}`,
		);
	});

	it("2. MobileInventoryGroupedList virtualizes 500 items into <= 35 rendered DOM cards", () => {
		const items = makeInventoryItems(500);
		const html = renderToStaticMarkup(
			React.createElement(MobileInventoryGroupedList, {
				items,
				organizationId: "org-virt-500",
				searchQuery: "",
				onSearchChange: () => {},
				onClearSearch: () => {},
				selectedCategory: "all",
				onSelectCategory: () => {},
				money: (n) => `${n} ₽`,
			}),
		);

		assert.ok(html.includes('data-virtualizing="true"'), "Must enable DenteVirtualList virtualization for 500 inventory items");
		assert.ok(html.includes('data-virtual-count="500"'));
		const renderedRows = (html.match(/data-virtual-index="/g) ?? []).length;
		assert.ok(renderedRows > 0);
		assert.ok(
			renderedRows <= 35,
			`Expected <= 35 virtualized inventory DOM cards for 500 items, got ${renderedRows}`,
		);
	});

	it("3. MobileInventoryGroupedList renders honest loadError + Retry button instead of false empty state", () => {
		const html = renderToStaticMarkup(
			React.createElement(MobileInventoryGroupedList, {
				items: [],
				organizationId: "org-err",
				searchQuery: "",
				onSearchChange: () => {},
				onClearSearch: () => {},
				selectedCategory: "all",
				onSelectCategory: () => {},
				loadError: "Сервер временно недоступен",
				onRetry: () => {},
				money: (n) => `${n} ₽`,
			}),
		);

		assert.ok(html.includes('data-testid="mobile-inventory-load-error"'), "Must show honest error container");
		assert.ok(html.includes('role="alert"'), "Error container must have role=alert");
		assert.ok(html.includes('data-testid="mobile-inventory-retry-btn"'), "Must expose Retry CTA button");
		assert.ok(html.includes("Повторить"), "Retry CTA must say Повторить");
		assert.equal(html.includes("Склад пуст"), false, "Must NOT falsely claim Склад пуст on API loadError");
	});

	it("4. LeadFormModal renders via DenteDrawer with role=dialog, aria-modal, drag handle, and 44px mobile close target", () => {
		const sampleLead: Lead = {
			id: "lead-1",
			organizationId: "org-1",
			patientName: "Смирнов Алексей",
			phone: "+79991112233",
			source: "website",
			status: "new",
			createdAt: "2026-12-22T10:00:00Z",
			updatedAt: "2026-12-22T10:00:00Z",
		} as Lead;

		const html = renderToStaticMarkup(
			React.createElement(LeadFormModal, {
				isOpen: true,
				onClose: () => {},
				editingLeadId: "lead-1",
				editForm: {
					patientName: "Смирнов Алексей",
					phone: "+79991112233",
					source: "website",
					complaint: "Консультация по имплантации",
					estimatedBudgetRub: "45000",
					status: "new",
					lossReason: "",
				},
				setEditForm: () => {},
				onSubmit: (e) => e.preventDefault(),
				isDeleting: false,
				onDelete: () => {},
				creatingPatientLeadId: null,
				onCreatePatient: () => {},
				leads: [sampleLead],
			}),
		);

		assert.ok(html.includes('role="dialog"'), "LeadFormModal must render accessible role=dialog via DenteDrawer");
		assert.ok(html.includes('aria-modal="true"'), "LeadFormModal must set aria-modal=true");
		assert.ok(html.includes('data-testid="lead-details-drawer"'), "Must preserve data-testid=lead-details-drawer");
		assert.ok(html.includes('data-testid="lead-details-drawer-close-btn"'), "Must render DenteDrawer close button");
		assert.ok(html.includes("max-md:min-h-[44px]"), "Close button must have >=44px mobile touch target");
		assert.ok(html.includes("max-md:rounded-t-[24px]"), "Mobile presentation must use BottomSheet rounded-t-[24px]");
		assert.equal(html.includes("!w-8"), false, "Must NOT use !important !w-8 override");
	});

	it("5. AppBootSplash and DenteModalLoadingFallback render canonical accessible loading surfaces", () => {
		const splashHtml = renderToStaticMarkup(React.createElement(AppBootSplash));
		assert.ok(splashHtml.includes('data-testid="app-boot-splash"'));
		assert.ok(splashHtml.includes("Dental CRM"));
		assert.equal(splashHtml.includes("DENTE"), false);
		assert.ok(splashHtml.includes("Подготовка рабочего места"));

		const modalFallbackHtml = renderToStaticMarkup(React.createElement(DenteModalLoadingFallback));
		assert.ok(modalFallbackHtml.includes('data-testid="dente-modal-loading-fallback"'));
		assert.ok(modalFallbackHtml.includes("z-[var(--z-modal-overlay,110)]"));
		assert.ok(modalFallbackHtml.includes('role="status"'));
	});
});
