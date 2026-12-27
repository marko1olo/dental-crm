import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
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
		expect(formatAuditEntityType("payment")).toBe("Платёж");
		expect(formatAuditEntityType("payroll")).toBe("Ставка сотрудника");
		expect(formatAuditEntityType("doctor_commission")).toBe("Ставка врача");
		expect(formatAuditEntityType("appointment")).toBe("Запись");
		expect(formatAuditEntityType("price_item")).toBe("Услуга");
		expect(formatAuditEntityType("patient")).toBe("Карта пациента");
		expect(formatAuditEntityType("clinic")).toBe("Профиль клиники");
		expect(formatAuditEntityType("unknown_internal")).toBe("Операция");
	});

	it("formats percentages cleanly without trailing .00", () => {
		expect(formatAuditPercent("25.00")).toBe("25%");
		expect(formatAuditPercent("40.00")).toBe("40%");
		expect(formatAuditPercent(25.5)).toBe("25,5%");
		expect(formatAuditPercent(55)).toBe("55%");
		expect(formatAuditPercent("invalid")).toBe("—");
	});

	it("formats refunds with explicit minus sign and negative tone using BigInt SSOT", () => {
		const refund = formatAuditAmountDisplay(1250000, "payment_refund");
		expect(refund).not.toBeNull();
		expect(refund?.isNegativeTone).toBe(true);
		expect(refund?.text).toMatch(/^[-−]12[\s\u00a0]500,00[\s\u00a0]₽$/);

		const income = formatAuditAmountDisplay("9007199254740993123", "payment_receive");
		expect(income?.isNegativeTone).toBe(false);
		expect(income?.text).toContain("90");
	});

	it("strips dev keys from structured RT-7 reasons while keeping free text intact", () => {
		expect(
			formatAuditReasonForUi(
				"amountKopecks=450000; discountPercent=55; note=Ручная скидка VIP-пациенту",
			),
		).toBe("Ручная скидка VIP-пациенту");

		expect(
			formatAuditReasonForUi(
				"amountKopecks=1250000; paymentId=pay-orig-91; reason=Возврат по заявлению пациента",
			),
		).toBe("Возврат по заявлению пациента");

		expect(
			formatAuditReasonForUi("amountKopecks=500000; discountPercent=15"),
		).toBeNull();

		expect(
			formatAuditReasonForUi("Изменена ставка сотрудника: 25.00% → 40.00%"),
		).toBe("Ставка врача: 25% → 40%");

		expect(formatAuditReasonForUi("Обычная текстовая причина")).toBe(
			"Обычная текстовая причина",
		);

		expect(
			formatAuditReasonForUi(
				"Доступ к медицинской тайне (152-ФЗ): диагноз «Реестр пациентов клиники (152-ФЗ)», пациент —, сотрудник: Д-р Воронов М. С. (owner)",
			),
		).toBe("Открыт список пациентов · Д-р Воронов М. С. (Владелец)");

		expect(
			formatAuditReasonForUi(
				"Доступ к медицинской тайне (152-ФЗ): диагноз «K02.1», пациент Иванов И., сотрудник: Петрова А. С. (doctor)",
			),
		).toBe("Просмотр карты (K02.1) · Петрова А. С. (Врач)");
	});

	it("formats diff state entries without leaking raw dev keys or internal IDs", () => {
		const diffDiscount = formatAuditDiffEntries({
			discountPercent: 0,
			amountKopecks: 1000000,
			paymentId: "pay-orig-91",
		});
		expect(diffDiscount.map((e) => `${e.label} ${e.value}`)).toEqual([
			"Скидка 0%",
			"Сумма 10\u00a0000,00\u00a0₽",
		]);

		const diffRate = formatAuditDiffEntries({
			commissionPercent: "25.00",
			rateBasisPoints: 2500,
			specialty: "therapy",
			commissionId: "comm-123",
		});
		expect(diffRate.map((e) => `${e.label} ${e.value}`)).toEqual([
			"Ставка 25%",
			"Специализация Терапия",
		]);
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

		expect(html).not.toContain("amountKopecks");
		expect(html).not.toContain("discountPercent");
		expect(html).not.toContain("paymentId");
		expect(html).not.toContain("pay-high-discount-50");
		expect(html).not.toContain("pay-orig-91");
		expect(html).not.toContain("<script>alert(1)</script>");
		expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
		expect(html).toContain("Скидка 0%");
		expect(html).toContain("Скидка 55%");
		expect(html).toContain("Объект: Платёж");
		expect(html).not.toContain("text-rose-700");
		expect(html).toContain("text-[var(--bad-fg)]");
		expect(html).toContain("text-[var(--primary-text)]");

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
		expect(report.content).not.toContain("amountKopecks");
		expect(report.content).toContain("Платёж");
		expect(report.content).toContain("−12 500,00 ₽");
		expect(report.content).toContain("26.12.2026 19:10");
		expect(report.content).not.toContain("19:10:00");
	});
});
