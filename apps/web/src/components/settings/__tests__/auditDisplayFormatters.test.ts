import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AuditLogEventsTable } from "../auditModules/AuditLogEventsTable";
import {
	buildAuditReportMarkdown,
	formatAuditAmountDisplay,
	formatAuditDiffEntries,
	formatAuditEntityType,
	formatAuditPercent,
	formatAuditReasonForUi,
} from "../auditModules/auditDisplayFormatters";
import type { StaffAuditRow } from "../auditModules/AuditLogFilterBar";

describe("auditDisplayFormatters (R2 anti-leak & CFO clarity)", () => {
	it("maps entityType keys to clean Russian labels", () => {
		assert.equal(formatAuditEntityType("payment"), "Платёж");
		assert.equal(formatAuditEntityType("payroll"), "Ставка сотрудника");
		assert.equal(formatAuditEntityType("doctor_commission"), "Ставка врача");
		assert.equal(formatAuditEntityType("appointment"), "Запись");
		assert.equal(formatAuditEntityType("price_item"), "Услуга");
		assert.equal(formatAuditEntityType("patient"), "Карта пациента");
		assert.equal(formatAuditEntityType("clinic"), "Профиль клиники");
		assert.equal(formatAuditEntityType("unknown_internal"), "Операция");
	});

	it("formats percentages cleanly without trailing .00", () => {
		assert.equal(formatAuditPercent("25.00"), "25%");
		assert.equal(formatAuditPercent("40.00"), "40%");
		assert.equal(formatAuditPercent(25.5), "25,5%");
		assert.equal(formatAuditPercent(55), "55%");
		assert.equal(formatAuditPercent("invalid"), "—");
	});

	it("formats refunds with explicit minus sign and negative tone using BigInt SSOT", () => {
		const refund = formatAuditAmountDisplay(1250000, "payment_refund");
		assert.notEqual(refund, null);
		assert.equal(refund?.isNegativeTone, true);
		assert.match(refund?.text ?? "", /^[-−]12[\s\u00a0]500,00[\s\u00a0]₽$/);

		const income = formatAuditAmountDisplay("9007199254740993123", "payment_receive");
		assert.equal(income?.isNegativeTone, false);
		assert.ok(income?.text.includes("90"));
	});

	it("strips dev keys from structured RT-7 reasons while keeping free text intact", () => {
		assert.equal(
			formatAuditReasonForUi(
				"amountKopecks=450000; discountPercent=55; note=Ручная скидка VIP-пациенту",
			),
			"Ручная скидка VIP-пациенту",
		);

		assert.equal(
			formatAuditReasonForUi(
				"amountKopecks=1250000; paymentId=pay-orig-91; reason=Возврат по заявлению пациента",
			),
			"Возврат по заявлению пациента",
		);

		assert.equal(
			formatAuditReasonForUi("amountKopecks=500000; discountPercent=15"),
			null,
		);

		assert.equal(
			formatAuditReasonForUi("Изменена ставка сотрудника: 25.00% → 40.00%"),
			"Ставка врача: 25% → 40%",
		);

		assert.equal(
			formatAuditReasonForUi("Обычная текстовая причина"),
			"Обычная текстовая причина",
		);

		assert.equal(
			formatAuditReasonForUi(
				"Доступ к медицинской тайне (152-ФЗ): диагноз «Реестр пациентов клиники (152-ФЗ)», пациент —, сотрудник: Д-р Воронов М. С. (owner)",
			),
			"Открыт список пациентов · Д-р Воронов М. С. (Владелец)",
		);

		assert.equal(
			formatAuditReasonForUi(
				"Доступ к медицинской тайне (152-ФЗ): диагноз «K02.1», пациент Иванов И., сотрудник: Петрова А. С. (doctor)",
			),
			"Просмотр карты (K02.1) · Петрова А. С. (Врач)",
		);
	});

	it("formats diff state entries without leaking raw dev keys or internal IDs", () => {
		const diffDiscount = formatAuditDiffEntries({
			discountPercent: 0,
			amountKopecks: 1000000,
			paymentId: "pay-orig-91",
		});
		assert.deepEqual(
			diffDiscount.map((e) => `${e.label} ${e.value}`),
			["Скидка 0%", "Сумма 10\u00a0000,00\u00a0₽"],
		);

		const diffRate = formatAuditDiffEntries({
			commissionPercent: "25.00",
			rateBasisPoints: 2500,
			specialty: "therapy",
			commissionId: "comm-123",
		});
		assert.deepEqual(
			diffRate.map((e) => `${e.label} ${e.value}`),
			["Ставка 25%", "Специализация Терапия"],
		);
	});

	it("escapes XSS payloads in AuditLogEventsTable and leaks zero dev keys in rendered HTML", () => {
		const rows: StaffAuditRow[] = [
			{
				id: "row-1",
				timestamp: "2026-12-26T18:15:00.000Z",
				actionType: "payment_receive",
				actorName: "Соколова Елена Сергеевна",
				actorRole: "owner",
				entityType: "payment",
				entityId: "pay-high-discount-50",
				ipAddress: "192.168.1.24",
				reason: "amountKopecks=450000; discountPercent=55; note=<script>alert(1)</script> VIP",
				amountKopecks: 450000,
				discountPercent: 55,
				oldState: { discountPercent: 0, amountKopecks: 1000000 },
				newState: { discountPercent: 55, amountKopecks: 450000 },
			},
			{
				id: "row-2",
				timestamp: "2026-12-26T16:10:00.000Z",
				actionType: "payment_refund",
				actorName: "Орлова Анна Дмитриевна",
				actorRole: "administrator",
				entityType: "payment",
				entityId: "refund-300",
				ipAddress: "192.168.1.18",
				reason: "amountKopecks=1250000; paymentId=pay-orig-91; reason=Возврат по заявлению",
				amountKopecks: 1250000,
				discountPercent: null,
			},
		];

		const html = renderToStaticMarkup(
			React.createElement(AuditLogEventsTable, {
				rows,
				expandedRowId: "row-1",
				onToggleExpand: () => {},
				formatDateTimeRu: (iso) => iso,
				clinicTimezone: "Europe/Moscow",
			}),
		);

		assert.ok(!html.includes("amountKopecks"));
		assert.ok(!html.includes("discountPercent"));
		assert.ok(!html.includes("paymentId"));
		assert.ok(!html.includes("pay-high-discount-50"));
		assert.ok(!html.includes("pay-orig-91"));
		assert.ok(!html.includes("<script>alert(1)</script>"));
		assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.ok(html.includes("Скидка 0%"));
		assert.ok(html.includes("Скидка 55%"));
		assert.ok(html.includes("Объект: Платёж"));
		assert.ok(!html.includes("text-rose-700"));
		assert.ok(html.includes("text-[var(--bad-fg)]"));
		assert.ok(html.includes("text-[var(--primary-text)]"));

		const report = buildAuditReportMarkdown(
			[
				{
					timestamp: "2026-12-26T16:10:00.000Z",
					actionLabel: "Возврат чека",
					entityType: "payment",
					actorName: "Орлова Анна",
					actorRoleLabel: "Администратор",
					amountText: "−12 500,00 ₽",
					reasonText: "Возврат по заявлению",
				},
			],
			"Europe/Moscow",
		);
		assert.ok(!report.content.includes("amountKopecks"));
		assert.ok(report.content.includes("Платёж"));
		assert.ok(report.content.includes("−12 500,00 ₽"));
		assert.ok(report.content.includes("26.12.2026 19:10"));
		assert.ok(!report.content.includes("19:10:00"));
	});
});
