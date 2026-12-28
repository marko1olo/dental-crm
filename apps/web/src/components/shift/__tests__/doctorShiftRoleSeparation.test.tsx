import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString, renderToStaticMarkup } from "react-dom/server";
import {
	reduceShiftSecondaryAccordionState,
	ShiftSecondaryAccordion,
} from "../../../shiftViewModules/ShiftSecondaryAccordion";
import { DoctorShiftCashSection } from "../DoctorShiftCashSection";
import {
	DoctorShiftEarningsCard,
	isDoctorEarningsRoleVisible,
} from "../cashSection/DoctorShiftEarningsCard";
import { buildDoctor30dSparklineStats } from "../cashSection/useDoctorShiftEarnings30d";
import { MobileShiftBottomBar } from "../mobileCockpit/MobileShiftBottomBar";
import { MobileShiftHeroCard } from "../mobileCockpit/MobileShiftHeroCard";

function cleanSsrHtml(html: string): string {
	return html.replace(/<!--.*?-->/g, "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
}

describe("Mandate 8e & 8n: Doctor Shift Role Separation Invariant", () => {
	it("renders DoctorShiftEarningsCard when userRole is 'doctor'", () => {
		const rawHtml = renderToString(
			<DoctorShiftCashSection
				totalRevenueRub={150000}
				doctorCommissionPct={35}
				estimatedDoctorPayoutRub={52500}
				doctorFullName="Д-р Иванов И.И."
				clinicName="ООО Денте"
				userRole="doctor"
				completedPatientsCount={5}
				totalAppointmentsCount={6}
			/>
		);
		const html = cleanSsrHtml(rawHtml);

		// Must render the clinical earnings card
		assert.ok(html.includes("doctor-shift-earnings-card"), "Must have doctor-shift-earnings-card testid");
		assert.ok(html.includes("Выработка за день"), "Must have earnings card title");
		assert.ok(html.includes("Врач: Иванов И.И."), "Must display doctor full name cleanly without redundant Д-р prefix");
		assert.equal(html.includes("Врач: Д-р"), false, "Must never duplicate Врач: Д-р");
		assert.ok(html.includes("Ставка 35%"), "Must display honorarium rate");
		assert.ok(html.includes("52 500"), "Must display estimated doctor payout");
		assert.ok(html.includes("150 000"), "Must display total service revenue");
		assert.ok(html.includes("5"), "Must display completed patients");
		assert.ok(html.includes("из 6"), "Must display total appointments");

		// STRICT PROHIBITION: Doctor MUST NOT see safe encashment or cash drawer counting
		assert.strictEqual(html.includes("Инкассация наличной выручки"), false, "Doctor must NOT see encashment");
		assert.strictEqual(html.includes("Денежный ящик"), false, "Doctor must NOT see cash drawer");
		assert.strictEqual(html.includes("Размен 5 000"), false, "Doctor must NOT see change float");
		assert.strictEqual(html.includes("Провести инкассацию"), false, "Doctor must NOT see encashment action button");
	});

	it("renders cashier operations when userRole is administrator", () => {
		const rawHtml = renderToString(
			<DoctorShiftCashSection
				totalRevenueRub={150000}
				doctorCommissionPct={35}
				estimatedDoctorPayoutRub={52500}
				doctorFullName="Д-р Иванов И.И."
				clinicName="ООО Денте"
				userRole="administrator"
				cashSummary={{
					totalRevenueRub: 150000,
					cashRub: 45000,
					cardRub: 75000,
					sbpRub: 30000,
					depositRub: 0,
				}}
			/>
		);
		const html = cleanSsrHtml(rawHtml);

		// Admin sees cashier controls and cash breakdown
		assert.ok(html.includes("Наличные в кассе"), "Admin must see cash breakdown");
		assert.ok(html.includes("Инкассация"), "Admin must see encashment section");
		assert.ok(html.includes("Денежный ящик"), "Admin must see cash drawer");
	});

	it("Mobile: hides cash-in/out button when userRole is 'doctor'", () => {
		const rawHtml = renderToString(
			<MobileShiftBottomBar
				isShiftOpen={true}
				onToggleShift={() => {}}
				userRole="doctor"
			/>
		);
		const html = cleanSsrHtml(rawHtml);

		// Doctor does not see "Касса" button (btn-mobile-cash-ops)
		assert.strictEqual(html.includes("btn-mobile-cash-ops"), false, "Doctor must not see cash ops button");
		// Doctor sees "Расходники" and primary toggle
		assert.ok(html.includes("btn-mobile-consumables"), "Doctor must see consumables");
		assert.ok(html.includes("btn-mobile-primary-shift-toggle"), "Doctor must see shift toggle button");
	});

	it("Mobile: shows cash-in/out button when userRole is undefined or administrator", () => {
		const rawHtml = renderToString(
			<MobileShiftBottomBar
				isShiftOpen={true}
				onToggleShift={() => {}}
				userRole="administrator"
			/>
		);
		const html = cleanSsrHtml(rawHtml);

		assert.ok(html.includes("btn-mobile-cash-ops"), "Admin must see cash ops button");
		assert.ok(html.includes("btn-mobile-consumables"), "Admin must see consumables");
	});

	it("Mobile Hero: hides cash drawer channels when userRole is 'doctor'", () => {
		const rawHtml = renderToString(
			<MobileShiftHeroCard
				doctorName="Д-р Смирнова Е.В."
				totalRevenueRub={50000}
				cashInDrawerRub={20000}
				cardSumRub={20000}
				sbpSumRub={10000}
				doctorCommissionPct={30}
				estimatedDoctorPayoutRub={15000}
				userRole="doctor"
			/>
		);
		const html = cleanSsrHtml(rawHtml);

		assert.ok(html.includes("Выручка за день"), "Must show daily revenue");
		assert.ok(html.includes("Начислено врачу (30%):"), "Must show doctor payout strip");
		// Channels grid is hidden for doctor
		assert.strictEqual(html.includes("mobile-shift-channels-grid"), false, "Must hide cash drawer channels for doctor");
	});

	it("DoctorShiftEarningsCard renders 30d DenteSparkline with isolated SVG useId(), DenteMoney kopecks, zero inline hex/style bloat, and Solo 8n copy", () => {
		const series30d = [
			{ date: "2026-11-01", grossRevenueKopecks: 3_000_000, netBaseKopecks: 2_800_000, doctorEarnedKopecks: 840_000, appointmentsCount: 3 },
			{ date: "2026-11-02", grossRevenueKopecks: 0, netBaseKopecks: 0, doctorEarnedKopecks: 0, appointmentsCount: 0 },
			{ date: "2026-11-03", grossRevenueKopecks: 4_500_000, netBaseKopecks: 4_200_000, doctorEarnedKopecks: 1_260_000, appointmentsCount: 5 },
		];
		const stats = buildDoctor30dSparklineStats(series30d);
		assert.equal(stats.totalEarned30dKopecks, 2_100_000);
		assert.equal(stats.activeDaysCount, 2);
		assert.equal(stats.totalAppointments30d, 8);
		assert.deepEqual(stats.sparklineValues, [840_000, 0, 1_260_000]);
		assert.deepEqual(stats.sparklinePoints, [
			{ label: "01.11", value: 840_000 },
			{ label: "02.11", value: 0 },
			{ label: "03.11", value: 1_260_000 },
		]);

		const emptyStats = buildDoctor30dSparklineStats([
			{ date: "2026-11-01", grossRevenueKopecks: 0, netBaseKopecks: 0, doctorEarnedKopecks: 0, appointmentsCount: 0 },
		]);
		assert.equal(emptyStats.hasSeriesData, false);
		assert.equal(emptyStats.sparklineValues.length, 0);

		const rawHtml = renderToStaticMarkup(
			<div className="space-y-2">
				<DoctorShiftEarningsCard
					totalRevenueRub={150000}
					doctorCommissionPct={35}
					estimatedDoctorPayoutRub={52500}
					totalRevenueKopecks={15_000_000}
					estimatedDoctorPayoutKopecks={5_250_000}
					doctorFullName="Д-р Орлов А.В."
					userRole="doctor"
					clinicMode="solo_doctor"
					completedPatientsCount={4}
					totalAppointmentsCount={6}
					timeseries30d={series30d}
					onPrintStatement={() => {}}
				/>
				<DoctorShiftEarningsCard
					totalRevenueRub={90000}
					doctorCommissionPct={30}
					estimatedDoctorPayoutRub={27000}
					userRole="solo_doctor"
					timeseries30d={series30d}
				/>
			</div>,
		);
		const html = cleanSsrHtml(rawHtml);
		assert.ok(html.includes("doctor-30d-earnings-sparkline"), "Must render 30d sparkline container");
		assert.ok(html.includes("Личный доход за 30 дней"), "Must adapt copy for solo_doctor (Mandate 8n)");
		assert.ok(html.includes("21 000,00 ₽"), "Must render exact 30d earned kopecks via DenteMoney");
		assert.ok(html.includes("2 активных дня · 8 приёмов"), "Must use proper Russian pluralization");
		assert.ok(html.includes('data-testid="doctor-shift-completion-ring"'), "Must render DenteRingGauge for shift appointment completion");
		assert.ok(html.includes('aria-valuenow="67"'), "4 of 6 completed appointments should show 67%");
		assert.ok(html.includes('data-sparkline-interactive="true"'), "30d doctor sparkline must be interactive");

		const proportionalStats = buildDoctor30dSparklineStats(
			[
				{ date: "2026-12-01", grossRevenueKopecks: 1_000_000, netBaseKopecks: 0, doctorEarnedKopecks: 0, appointmentsCount: 1 },
				{ date: "2026-12-02", grossRevenueKopecks: 3_000_000, netBaseKopecks: 0, doctorEarnedKopecks: 0, appointmentsCount: 2 },
			],
			1_000_000,
			4_000_000,
		);
		assert.equal(proportionalStats.hasSeriesData, true);
		assert.deepEqual(proportionalStats.sparklineValues, [250_000, 750_000]);
		assert.equal(html.includes("style="), false, "Must have zero inline style attributes");
		assert.equal(html.includes("Физиологическая норма"), false, "Must have zero norm duplicates");
		assert.equal((html.match(/data-testid="btn-doctor-statement"/g) ?? []).length, 1, "Must render a single print statement button without duplicate");

		const gradIds = [...html.matchAll(/<linearGradient[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
		assert.equal(gradIds.length, 2, "Two mounted cards must each emit a linearGradient");
		assert.equal(new Set(gradIds).size, 2, "SVG gradient IDs must be isolated across instances via useId()");
	});

	it("Mandate 8n RBAC: hides DoctorShiftEarningsCard (0px) in irrelevant roles (registrar, assistant, curator)", () => {
		assert.equal(isDoctorEarningsRoleVisible("doctor"), true);
		assert.equal(isDoctorEarningsRoleVisible("solo_doctor"), true);
		assert.equal(isDoctorEarningsRoleVisible("registrar"), false);
		assert.equal(isDoctorEarningsRoleVisible("assistant"), false);
		assert.equal(isDoctorEarningsRoleVisible("curator"), false);

		for (const role of ["registrar", "assistant", "curator", "nurse", "marketer"]) {
			const html = renderToStaticMarkup(
				<DoctorShiftCashSection
					totalRevenueRub={50000}
					doctorCommissionPct={30}
					estimatedDoctorPayoutRub={15000}
					userRole={role}
				/>,
			);
			assert.equal(html, "", `Role ${role} must render 0px empty output for DoctorShiftCashSection`);
		}
	});

	it("ShiftSecondaryAccordion expands, switches tabs, and collapses cleanly via SSR + reducer state", () => {
		let state = { activeTab: "emk" as const, isExpanded: false };
		const collapsedHtml = cleanSsrHtml(renderToStaticMarkup(<ShiftSecondaryAccordion />));
		assert.ok(collapsedHtml.includes('data-testid="btn-shift-secondary-toggle"'), "Toggle button must render");
		assert.ok(collapsedHtml.includes('aria-expanded="false"'), "Initial aria-expanded must be false");
		assert.ok(collapsedHtml.includes("Развернуть"), "Initial label must be Развернуть");
		assert.equal(
			collapsedHtml.includes("Загружаем журнал контроля качества медкарт…"),
			false,
			"Collapsed accordion must not mount EMK board",
		);

		state = reduceShiftSecondaryAccordionState(state, { type: "toggle" });
		assert.deepEqual(state, { activeTab: "emk", isExpanded: true });
		const expandedEmkHtml = cleanSsrHtml(
			renderToStaticMarkup(
				<ShiftSecondaryAccordion
					initialExpanded={state.isExpanded}
					initialTab={state.activeTab}
				/>,
			),
		);
		assert.ok(expandedEmkHtml.includes('aria-expanded="true"'));
		assert.ok(expandedEmkHtml.includes("Свернуть"), "Expanded label must switch to Свернуть");
		assert.ok(
			expandedEmkHtml.includes("Загружаем журнал контроля качества медкарт…"),
			"Expanding must mount EmkControlBoard",
		);
		assert.equal(expandedEmkHtml.includes("ЭМК"), false, "Must not leak EMK acronym into visible UI");

		state = reduceShiftSecondaryAccordionState(state, {
			type: "select_tab",
			tab: "intelligence",
		});
		assert.deepEqual(state, { activeTab: "intelligence", isExpanded: true });
		const expandedIntelHtml = cleanSsrHtml(
			renderToStaticMarkup(
				<ShiftSecondaryAccordion
					initialExpanded={state.isExpanded}
					initialTab={state.activeTab}
				/>,
			),
		);
		assert.equal(
			expandedIntelHtml.includes("Загружаем журнал контроля качества медкарт…"),
			false,
			"Switching to Контроль смены tab must swap tab content",
		);
		assert.ok(expandedIntelHtml.includes('data-testid="tab-shift-secondary-intelligence"'));

		state = reduceShiftSecondaryAccordionState(state, { type: "toggle" });
		assert.deepEqual(state, { activeTab: "intelligence", isExpanded: false });
		const reCollapsedHtml = cleanSsrHtml(
			renderToStaticMarkup(
				<ShiftSecondaryAccordion
					initialExpanded={state.isExpanded}
					initialTab={state.activeTab}
				/>,
			),
		);
		assert.ok(reCollapsedHtml.includes('aria-expanded="false"'));
		assert.ok(reCollapsedHtml.includes("Развернуть"), "Second toggle must collapse back to Развернуть");
	});
});
