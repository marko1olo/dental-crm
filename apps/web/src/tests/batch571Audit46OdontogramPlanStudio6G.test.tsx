import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { toExactKopecks } from "@dental/shared/money";
import { WheelerToothArch } from "../components/odontogram/WheelerToothArch";
import { OdontogramBatchBar } from "../components/odontogram/OdontogramBatchBar";
import { OdontogramActiveViewSlot } from "../components/odontogram/OdontogramActiveViewSlot";
import { resolveAppointmentSpanOnDate } from "../components/schedule/grid/useScheduleGridController";
import { ScheduleMobileGridMode } from "../components/schedule/mobile/ScheduleMobileGridMode";
import { applyDoctorFixedDiscountToStages } from "../components/treatment-plans/treatmentPlanDoctorDiscounts";
import { calculateItemPricing } from "../components/treatment-plans/itemFactory/planItemPriceCalculation";
import { createBundleInvoiceExport } from "../components/treatment-plans/bundlesEngine/bundleInvoiceExporter";
import { assembleTreatmentPlanStages } from "../components/treatment-plans/autoGenerator/autoGenStagesBuilder";
import type { TreatmentPlanStage } from "../components/treatment-plans/types";

describe("Batch571 — Audit46 Schedule Midnight, Odontogram Dentition & TreatmentPlan Math (6G)", () => {
	it("1. resolveAppointmentSpanOnDate handles cross-midnight 23:30–00:30 across Moscow/Samara/Vladivostok without slicing UTC", () => {
		const formatInTz = (tz: string) => (iso: string) => {
			const parts = new Intl.DateTimeFormat("sv-SE", {
				timeZone: tz,
				year: "numeric",
				month: "2-digit",
				day: "2-digit",
				hour: "2-digit",
				minute: "2-digit",
				hour12: false,
			}).formatToParts(new Date(iso));
			const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
			return `${get("year")}-${get("month")}-${get("day")}T${get("hour") === "24" ? "00" : get("hour")}:${get("minute")}`;
		};

		// Vladivostok (+10): 2029-07-10 23:30 -> 2029-07-11 00:45
		const apptVlad = {
			startsAt: "2029-07-10T13:30:00.000Z",
			endsAt: "2029-07-10T14:45:00.000Z",
		};
		const day10Vlad = resolveAppointmentSpanOnDate(apptVlad, "2029-07-10", formatInTz("Asia/Vladivostok"), "Asia/Vladivostok");
		const day11Vlad = resolveAppointmentSpanOnDate(apptVlad, "2029-07-11", formatInTz("Asia/Vladivostok"), "Asia/Vladivostok");
		assert.ok(day10Vlad && day10Vlad.startMin === 23 * 60 + 30 && day10Vlad.endsAfterDay === true);
		assert.ok(day11Vlad && day11Vlad.startMin === 0 && day11Vlad.endMin === 45 && day11Vlad.startsBeforeDay === true);

		// Samara (+04): 2029-07-10 23:30 -> 2029-07-11 00:30
		const apptSamara = {
			startsAt: "2029-07-10T19:30:00.000Z",
			endsAt: "2029-07-10T20:30:00.000Z",
		};
		const day11Samara = resolveAppointmentSpanOnDate(apptSamara, "2029-07-11", formatInTz("Europe/Samara"), "Europe/Samara");
		assert.ok(day11Samara && day11Samara.startMin === 0 && day11Samara.endMin === 30);

		// Moscow (+03): appointment ending cleanly at midnight 00:00 does NOT bleed onto next day
		const apptMidnightEnd = {
			startsAt: "2029-07-10T20:30:00.000Z",
			endsAt: "2029-07-10T21:00:00.000Z",
		};
		assert.equal(
			resolveAppointmentSpanOnDate(apptMidnightEnd, "2029-07-11", formatInTz("Europe/Moscow"), "Europe/Moscow"),
			null,
		);
	});

	it("2. ScheduleMobileGridMode filters by selectedChairId and selectedDoctorId and includes cross-midnight appointment", () => {
		const html = renderToStaticMarkup(
			React.createElement(ScheduleMobileGridMode, {
				chairs: [
					{ id: "c-1", name: "Кабинет 1" },
					{ id: "c-2", name: "Кабинет 2" },
				],
				appointments: [
					{
						id: "a-1",
						organizationId: "org-1",
						patientId: "p-1",
						doctorUserId: "d-1",
						chairId: "c-1",
						status: "planned",
						startsAt: "2029-07-10T13:30:00.000Z",
						endsAt: "2029-07-10T15:00:00.000Z",
						reason: "Осмотр",
					},
					{
						id: "a-2",
						organizationId: "org-1",
						patientId: "p-2",
						doctorUserId: "d-2",
						chairId: "c-1",
						status: "planned",
						startsAt: "2029-07-10T23:00:00.000Z",
						endsAt: "2029-07-10T23:30:00.000Z",
						reason: "Другой врач",
					},
				],
				effectiveDateKey: "2029-07-11",
				selectedChairId: "c-1",
				selectedDoctorId: "d-1",
				timezone: "Asia/Vladivostok",
				toDateTimeLocalValue: (iso: string, tz?: string | null) => {
					const parts = new Intl.DateTimeFormat("sv-SE", {
						timeZone: tz || "Asia/Vladivostok",
						year: "numeric",
						month: "2-digit",
						day: "2-digit",
						hour: "2-digit",
						minute: "2-digit",
						hour12: false,
					}).formatToParts(new Date(iso));
					const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
					return `${get("year")}-${get("month")}-${get("day")}T${get("hour") === "24" ? "00" : get("hour")}:${get("minute")}`;
				},
				dashboard: {
					patients: [
						{ id: "p-1", fullName: "Тестовый Первый" },
						{ id: "p-2", fullName: "Тестовый Второй" },
					],
					clinicSettings: { staff: [], chairs: [], profile: {} },
				} as never,
				patientName: (pts, id) => pts.find((p) => p.id === id)?.fullName ?? "Пациент",
				appointmentLabels: { planned: "Запланирован" },
				onSelectMobileAppt: () => {},
			}),
		);

		assert.ok(html.includes("schedule-mobile-chair-card-c-1"));
		assert.equal(html.includes("schedule-mobile-chair-card-c-2"), false, "Unselected chair must be hidden");
		assert.ok(html.includes("schedule-mobile-grid-card-a-1"), "Cross-midnight appointment for d-1 must be visible");
		assert.equal(html.includes("schedule-mobile-grid-card-a-2"), false, "Appointment for d-2 must be filtered out");
		assert.equal(html.includes("font-mono"), false, "Must use font-sans tabular-nums instead of font-mono");
	});

	it("3. WheelerToothArch respects isPediatric/pediatricMode/isMixed without default='adult' override and renders proper mobile FDI hint", () => {
		const pediatricHtml = renderToStaticMarkup(
			React.createElement(WheelerToothArch, { isPediatric: true, mode: "interactive" }),
		);
		assert.ok(pediatricHtml.includes('data-dentition-mode="pediatric"'));
		assert.ok(pediatricHtml.includes("55–65 / 85–75"));
		assert.equal(pediatricHtml.includes("18–28 / 48–38"), false);

		const mixedHtml = renderToStaticMarkup(
			React.createElement(WheelerToothArch, { mixedDentition: true, mode: "interactive" }),
		);
		assert.ok(mixedHtml.includes('data-dentition-mode="mixed"'));
		assert.ok(mixedHtml.includes("Сменный прикус"));

		// OdontogramActiveViewSlot passes effectiveIsPediatric consistently to arch & batch bar
		const slotHtml = renderToStaticMarkup(
			React.createElement(OdontogramActiveViewSlot, {
				activeMode: "anatomical_svg",
				sharedViewProps: { pediatricMode: true },
				showPulpAndCanals: false,
				activeStampTool: null,
				setActiveStampTool: () => {},
				handleQuickTriggerState: () => {},
				selectedTeeth: [55],
				isLiveInvoiceOpen: false,
				setIsLiveInvoiceOpen: () => {},
				teethData: [],
				onQuickStateChange: () => {},
			}),
		);
		assert.ok(slotHtml.includes('data-dentition-mode="pediatric"'), "Slot must pass pediatricMode to WheelerToothArch");
		assert.equal(slotHtml.includes("font-mono"), false, "Batch bar badge must use font-sans tabular-nums");

		// OdontogramBatchBar separates mobile icon-only buttons from desktop text buttons
		const batchHtml = renderToStaticMarkup(
			React.createElement(OdontogramBatchBar, {
				selectedTeeth: [55, 65],
				onInvertSelection: () => {},
				onClearSelection: () => {},
				isMixed: true,
			}),
		);
		assert.ok(batchHtml.includes("batch-invert-selection-mobile-btn"));
		assert.ok(batchHtml.includes("batch-clear-selection-mobile-btn"));
	});

	it("4. applyDoctorFixedDiscountToStages allocates exact kopecks via allocateGlobalDiscountCents without drift across quantities", () => {
		const stages: TreatmentPlanStage[] = [
			{
				id: "s1",
				stageNumber: 1,
				stageKind: "stage_1_therapy",
				title: "Терапия",
				subtitle: "",
				clinicalGoal: "",
				totalRub: 300,
				totalKopecks: toExactKopecks(30_000),
				estimatedVisits: 1,
				estimatedWeeks: 1,
				items: [
					{ id: "i1", name: "Услуга 1", category: "t", quantity: 1, unitPriceRub: 100, priceRub: 100, discountRub: 0, stageKind: "stage_1_therapy" },
					{ id: "i2", name: "Услуга 2", category: "t", quantity: 1, unitPriceRub: 100, priceRub: 100, discountRub: 0, stageKind: "stage_1_therapy" },
					{ id: "i3", name: "Услуга 3", category: "t", quantity: 1, unitPriceRub: 100, priceRub: 100, discountRub: 0, stageKind: "stage_1_therapy" },
				],
			},
		];
		const discounted = applyDoctorFixedDiscountToStages(stages, 100);
		const sumDiscountKop = discounted[0]!.items.reduce((acc, it) => acc + Math.round((it.discountRub ?? 0) * 100), 0);
		assert.equal(sumDiscountKop, 10_000, "Fixed 100 RUB discount across 3 equal lines must total exactly 10 000 kopecks");
		assert.equal(discounted[0]!.totalKopecks, 20_000, "Net total must be exactly 20 000 kopecks");

		// calculateItemPricing keeps exact kopecks without Math.round(kopecksToRubles(...))
		// 100.50 ₽ = 10050 коп; 15% per unit = 1507 коп (banker/half-up per percentageOfKopecks: 1507.5 -> 1507); x3 = 4521 коп
		const itemPricing = calculateItemPricing(100.5, 3, 15);
		assert.equal(itemPricing.totalDiscountKopecks, 4521);
		assert.equal(itemPricing.discountRub, 45.21);
		assert.equal(itemPricing.totalPriceRub, 256.29);

		// assembleTreatmentPlanStages preserves kopecks in totalRub
		const assembled = assembleTreatmentPlanStages(
			[{ id: "x1", name: "A", category: "t", quantity: 1, unitPriceRub: 100.35, priceRub: 100.35, discountRub: 0, stageKind: "stage_1_therapy" }],
			[],
			[],
			false,
			undefined,
			0,
			false,
		);
		assert.equal(assembled[0].totalRub, 100.35);

		// createBundleInvoiceExport preserves kopecks
		const bundleExp = createBundleInvoiceExport("caries_turnkey", {
			toothNumber: 16,
			discountPercent: 19.99,
			isDemoMode: true,
		});
		assert.equal(bundleExp.discountRub, 1499.25);
		assert.equal(bundleExp.netTotalRub, 6000.75);
	});
});
