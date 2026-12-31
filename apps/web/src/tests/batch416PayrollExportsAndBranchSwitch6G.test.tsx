/**
 * batch416PayrollExportsAndBranchSwitch6G.test.tsx
 * Behavioral tests for Batch416 web fixes:
 * 1. payrollCsvExporter: total row has exactly 10 cells with totalGrossRub at column index 9;
 *    fractional hours use RU comma so Excel RU does not convert 1.2/4.5 to dates;
 *    doctor CSV header says "НДФЛ (руб)" instead of hardcoded "НДФЛ 13% (руб)".
 * 2. staffPayrollLedgerHtmlExporter: includes guaranteeTopUpKop in bonuses column.
 * 3. useActiveBranchContext().selectActiveClinic delegates to switchActiveBranchWithIsolation
 *    (clears branch-scoped React Query caches & inventory store; blocks when isDirty with warning toast).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	generateDoctorPayrollCsv,
	generateStaffPayrollCsv,
} from "../components/payroll/exports/payrollCsvExporter";
import { generateStaffPayrollLedgerHtml } from "../components/payroll/exports/staffPayrollLedgerHtmlExporter";
import { calculateConsolidatedStaffPayroll } from "../components/payroll/staffPayrollEngine";
import { useActiveBranchContext } from "../features/network-hq/useNetworkHqApi";
import { onClinicEvent } from "../lib/clinicEventBus";
import { clinicQueryKeys } from "../lib/query/clinicQueryKeys";
import { denteQueryClient } from "../lib/queryClient";
import { useAppStore } from "../store/appStore";
import { useInventoryStore } from "../store/inventoryStore";
import { useClinicShellStore } from "../store/useClinicShellStore";
import { useScheduleStore } from "../store/scheduleStore";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const BRANCH_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BRANCH_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function buildSummaryWithGuaranteeAndFractionalHours() {
	return calculateConsolidatedStaffPayroll({
		clinicName: "Клиника Экспорт 416",
		organizationInn: "7701984512",
		organizationKpp: "770101001",
		periodStartIso: "2026-08-01",
		periodEndIso: "2026-08-31",
		doctors: [
			{
				employeeId: "doc-low",
				employeeTabNumber: "00199",
				employeeFullName: "Врач Гарантия 416",
				specialtyId: "therapist",
				periodStartIso: "2026-08-01",
				periodEndIso: "2026-08-31",
				daysWorked: 12,
				hoursWorked: 4.5,
				applyMinimumGuarantee: true,
				services: [
					{
						id: "srv-low",
						dateIso: "2026-08-05",
						patientName: "Пациент Н",
						medicalCardNumber: "101",
						serviceNameRu: "Осмотр и консультация",
						category: "therapy",
						grossRevenueKop: 2_000_000,
						labCostKop: 0,
						materialCostKop: 0,
					},
				],
			},
		],
	});
}

describe("Batch416: payroll exports (CSV 10 cols, RU comma hours, NDFL header, HTML guaranteeTopUpKop) and branch switch isolation", () => {
	afterEach(() => {
		denteQueryClient.clear();
		useInventoryStore.getState().clearStore();
		useAppStore.setState({ activeClinicId: null, clinicProfileDirty: false });
		useClinicShellStore.setState({ activeBranchId: null });
		useScheduleStore.setState({
			staffScheduleDirtyIds: new Set<string>(),
			chairScheduleDirtyIds: new Set<string>(),
			appointmentScheduleDirtyIds: new Set<string>(),
		});
	});

	it("generateStaffPayrollCsv aligns total row to 10 columns and formats hours with RU comma", () => {
		const summary = buildSummaryWithGuaranteeAndFractionalHours();
		const csv = generateStaffPayrollCsv(summary);
		const lines = csv.replace(/^\uFEFF/, "").split("\r\n");
		const headerLine = lines.find((l) => l.startsWith("№ п/п;"));
		const doctorLine = lines.find((l) => l.includes("Врач Гарантия 416"));
		const totalLine = lines.find((l) => l.startsWith("ИТОГО ПО КЛИНИКЕ;"));

		assert.ok(headerLine, "header line must exist");
		assert.ok(doctorLine, "doctor line must exist");
		assert.ok(totalLine, "total line must exist");

		const headerCols = headerLine.split(";");
		const doctorCols = doctorLine.split(";");
		const totalCols = totalLine.split(";");

		assert.equal(headerCols.length, 10);
		assert.equal(doctorCols.length, 10);
		assert.equal(totalCols.length, 10, "total row must have exactly 10 columns matching header");
		assert.equal(totalCols[8], "", "bonus column in total row must stay empty");
		assert.equal(totalCols[9], "60000.00", "totalGrossRub must align with 'Всего начислено (руб)' column 10");
		assert.equal(doctorCols[6], '"4,5"', "fractional hours must use RU comma instead of dot");
	});

	it("generateDoctorPayrollCsv uses honest 'НДФЛ (руб)' header without hardcoded 13%", () => {
		const csv = generateDoctorPayrollCsv([]);
		assert.ok(csv.includes("НДФЛ (руб)"));
		assert.ok(!csv.includes("НДФЛ 13% (руб)"));
	});

	it("generateStaffPayrollLedgerHtml includes guaranteeTopUpKop in bonuses column", () => {
		const summary = buildSummaryWithGuaranteeAndFractionalHours();
		const doc = summary.records.find((r) => r.role === "doctor");
		assert.ok(doc && doc.role === "doctor");
		assert.ok(doc.guaranteeTopUpKop > 0);

		const html = generateStaffPayrollLedgerHtml(summary);
		assert.ok(html.includes("6000.00"), "base commission must appear");
		assert.ok(html.includes("54000.00"), "guaranteeTopUpKop must be included in bonuses column");
		assert.ok(html.includes("60000.00"), "gross total must appear");
	});

	it("useActiveBranchContext().selectActiveClinic routes through switchActiveBranchWithIsolation and blocks dirty drafts", () => {
		const qc = new QueryClient();
		let capturedSelect: ((id: string | null) => void) | null = null;
		const Probe = () => {
			const ctx = useActiveBranchContext();
			capturedSelect = ctx.selectActiveClinic;
			return null;
		};

		useAppStore.setState({ activeClinicId: BRANCH_A, clinicProfileDirty: false });
		useClinicShellStore.setState({ activeBranchId: BRANCH_A });
		useInventoryStore.getState().setItems([
			{
				id: "inv-1",
				name: "Материал А",
				stockQuantity: 5,
				criticalThreshold: 1,
				unit: "шт",
			},
		]);
		useInventoryStore.setState({ lastFetchedOrgId: ORG_ID });
		denteQueryClient.setQueryData(clinicQueryKeys.billing.cashShift(ORG_ID, `${BRANCH_A}:shift`), { ok: true });
		denteQueryClient.setQueryData(clinicQueryKeys.network.branches(ORG_ID), []);

		renderToStaticMarkup(
			React.createElement(QueryClientProvider, { client: qc }, React.createElement(Probe)),
		);
		assert.ok(capturedSelect, "selectActiveClinic must be captured");

		// Clean switch: isolates inventory store & branch-scoped query cache, updates both stores
		capturedSelect(BRANCH_B);
		assert.equal(useAppStore.getState().activeClinicId, BRANCH_B);
		assert.equal(useClinicShellStore.getState().activeBranchId, BRANCH_B);
		assert.equal(useInventoryStore.getState().items.length, 0, "switchActiveBranchWithIsolation must clear inventory store");
		assert.equal(
			denteQueryClient.getQueryData(clinicQueryKeys.billing.cashShift(ORG_ID, `${BRANCH_A}:shift`)),
			undefined,
			"branch-scoped billing query must be removed",
		);
		assert.deepEqual(
			denteQueryClient.getQueryData(clinicQueryKeys.network.branches(ORG_ID)),
			[],
			"network branches list must be preserved",
		);

		// Dirty draft: switch is blocked and warning toast emitted
		const warnings: string[] = [];
		const off = onClinicEvent("toast:show", (detail) => {
			if (detail.type === "warning") warnings.push(detail.text);
		});
		try {
			useAppStore.setState({ clinicProfileDirty: true });
			capturedSelect(BRANCH_A);
			assert.equal(useAppStore.getState().activeClinicId, BRANCH_B, "dirty switch must be blocked");
			assert.equal(warnings.length, 1, "blocked dirty switch must emit warning toast");
		} finally {
			off();
		}
	});
});
