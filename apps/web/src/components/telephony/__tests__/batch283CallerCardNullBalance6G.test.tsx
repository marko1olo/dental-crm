import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import type { PatientFinancialSummary } from "@dental/shared";
import { IncomingCallerCardCompact } from "../incomingCallerCard/IncomingCallerCardCompact";
import { IncomingCallerFinancialStatus } from "../incomingCallerCard/IncomingCallerFinancialStatus";
import { TelephonyDrawerFinancialAndUpcoming } from "../TelephonyDrawerFinancialAndUpcoming";
import { isCallerLookupResult } from "../incomingCallDataModules/useServerCallerLookup";

const BASE_PROPS = {
	callerName: "Смирнов Алексей",
	formattedPhone: "+7 (916) 111-22-33",
	rawPhone: "+79161112233",
	initials: "СА",
	avatarColors: { bg: "#0d9488", text: "#ffffff" },
	isKnownPatient: true,
	resolvedCategory: "Постоянный" as const,
	somaticAlerts: [],
	allergyAlerts: [],
	acutePainAlerts: [],
	upcomingAppointment: null,
};

function makeSummary(overrides: Partial<PatientFinancialSummary>): PatientFinancialSummary {
	return {
		balanceRub: 0,
		formattedBalance: "0 ₽",
		hasDebt: false,
		debtRub: 0,
		formattedDebt: "0 ₽",
		hasInsurance: false,
		insuranceName: null,
		policyNumber: null,
		...overrides,
	};
}

describe("Batch283 — Caller card honest null balance rendering & lookup guard", () => {
	it("IncomingCallerCardCompact shows 'Не рассчитан' without '0 ₽', 'NaN', or red debt when balanceRub is null", () => {
		const nullSummary = makeSummary({
			balanceRub: null,
			formattedBalance: "Не рассчитан",
			hasDebt: false,
			debtRub: null,
			formattedDebt: "Не рассчитан",
		});
		const html = renderToStaticMarkup(
			<IncomingCallerCardCompact
				{...BASE_PROPS}
				hasDebt={false}
				hasDms={false}
				financialSummary={nullSummary}
			/>,
		);
		assert.ok(html.includes('data-testid="incoming-caller-balance-unverified"'));
		assert.ok(html.includes("Не рассчитан"));
		assert.equal(html.includes("0 ₽"), false);
		assert.equal(html.includes("NaN"), false);
		assert.equal(html.includes("Аванс:"), false);
		assert.equal(html.includes("Долг:"), false);
		assert.equal(html.includes("text-[var(--bad-fg)]"), false);
		assert.equal(html.includes("text-[var(--danger)]"), false);
	});

	it("IncomingCallerCardCompact resists contradictory hasDebt:true with empty strings when balanceRub is null", () => {
		const adversarialNull = makeSummary({
			balanceRub: null,
			formattedBalance: "",
			hasDebt: true,
			debtRub: null,
			formattedDebt: "",
			hasInsurance: true,
		});
		const html = renderToStaticMarkup(
			<IncomingCallerCardCompact
				{...BASE_PROPS}
				hasDebt={true}
				hasDms={true}
				financialSummary={adversarialNull}
			/>,
		);
		assert.ok(html.includes("Не рассчитан"));
		assert.ok(html.includes("ДМС"));
		assert.equal(html.includes("0 ₽"), false);
		assert.equal(html.includes("NaN"), false);
		assert.equal(html.includes("Аванс:"), false);
		assert.equal(html.includes("Долг:"), false);
		assert.equal(html.includes("text-[var(--bad-fg)]"), false);
		assert.equal(html.includes("text-[var(--danger)]"), false);
	});

	it("IncomingCallerCardCompact handles 0 (quiet vs DMS), -1500 (debt), and 2000 (advance)", () => {
		const zeroHtml = renderToStaticMarkup(
			<IncomingCallerCardCompact
				{...BASE_PROPS}
				hasDebt={false}
				hasDms={false}
				financialSummary={makeSummary({ balanceRub: 0, formattedBalance: "0 ₽" })}
			/>,
		);
		assert.equal(zeroHtml.includes("Баланс"), false, "0 balance without DMS must keep 0px noise");

		const zeroDmsHtml = renderToStaticMarkup(
			<IncomingCallerCardCompact
				{...BASE_PROPS}
				hasDebt={false}
				hasDms={true}
				financialSummary={makeSummary({
					balanceRub: 0,
					formattedBalance: "0 ₽",
					hasInsurance: true,
				})}
			/>,
		);
		assert.ok(zeroDmsHtml.includes("ДМС"));
		assert.ok(zeroDmsHtml.includes("0 ₽"));
		assert.equal(zeroDmsHtml.includes("Аванс:"), false, "Zero balance with DMS must not say 'Аванс'");

		const debtHtml = renderToStaticMarkup(
			<IncomingCallerCardCompact
				{...BASE_PROPS}
				hasDebt={true}
				hasDms={false}
				financialSummary={makeSummary({
					balanceRub: -1500,
					formattedBalance: "-1 500 ₽",
					hasDebt: true,
					debtRub: 1500,
					formattedDebt: "1 500 ₽",
				})}
			/>,
		);
		assert.ok(debtHtml.includes("Долг:"));
		assert.ok(debtHtml.includes("1 500 ₽"));
		assert.ok(debtHtml.includes("text-[var(--bad-fg)]"));
		assert.equal(debtHtml.includes("Не рассчитан"), false);

		const advanceHtml = renderToStaticMarkup(
			<IncomingCallerCardCompact
				{...BASE_PROPS}
				hasDebt={false}
				hasDms={false}
				financialSummary={makeSummary({
					balanceRub: 2000,
					formattedBalance: "+2 000 ₽",
				})}
			/>,
		);
		assert.ok(advanceHtml.includes("Аванс:"));
		assert.ok(advanceHtml.includes("+2 000 ₽"));
		assert.ok(advanceHtml.includes("text-[var(--ok-fg)]"));
		assert.equal(advanceHtml.includes("++"), false);
		assert.equal(advanceHtml.includes("Не рассчитан"), false);
	});

	it("IncomingCallerFinancialStatus and TelephonyDrawerFinancialAndUpcoming render 'Не рассчитан' on null balanceRub", () => {
		const adversarialNull = makeSummary({
			balanceRub: null,
			formattedBalance: "",
			hasDebt: true,
			debtRub: null,
			formattedDebt: "",
		});
		const statusHtml = renderToStaticMarkup(
			<IncomingCallerFinancialStatus
				financialSummary={adversarialNull}
				isKnownPatient={true}
				hasDebt={true}
				hasDms={false}
			/>,
		);
		assert.ok(statusHtml.includes('data-testid="incoming-caller-financial-balance-unverified"'));
		assert.ok(statusHtml.includes("Не рассчитан"));
		assert.equal(statusHtml.includes("0 ₽"), false);
		assert.equal(statusHtml.includes("NaN"), false);
		assert.equal(statusHtml.includes("Есть задолженность"), false);
		assert.equal(statusHtml.includes("text-[var(--bad-fg)]"), false);
		assert.equal(statusHtml.includes("text-[var(--danger)]"), false);

		const drawerHtml = renderToStaticMarkup(
			<TelephonyDrawerFinancialAndUpcoming
				isKnownPatient={true}
				financialSummary={adversarialNull}
				upcomingAppointment={null}
				lastVisitSummary={null}
				onSendWhatsApp={() => {}}
				onCopySms={() => {}}
			/>,
		);
		assert.ok(drawerHtml.includes("Не рассчитан"));
		assert.equal(drawerHtml.includes("0 ₽"), false);
		assert.equal(drawerHtml.includes("NaN"), false);
		assert.equal(drawerHtml.includes("text-[var(--danger)]"), false);
		assert.equal(drawerHtml.includes("text-[var(--success-ink)]"), false);
	});

	it("isCallerLookupResult accepts finite numbers and null, rejects NaN, Infinity, strings, and missing balanceRub", () => {
		const base = {
			found: true,
			somaticAlerts: [],
			allergyAlerts: [],
			acutePainAlerts: [],
		};
		assert.equal(
			isCallerLookupResult({ ...base, financialSummary: { balanceRub: null, debtRub: null } }),
			true,
		);
		assert.equal(
			isCallerLookupResult({ ...base, financialSummary: { balanceRub: -1500, debtRub: 1500 } }),
			true,
		);
		assert.equal(
			isCallerLookupResult({ ...base, financialSummary: { balanceRub: Number.NaN, debtRub: 0 } }),
			false,
		);
		assert.equal(
			isCallerLookupResult({
				...base,
				financialSummary: { balanceRub: Number.POSITIVE_INFINITY, debtRub: 0 },
			}),
			false,
		);
		assert.equal(
			isCallerLookupResult({ ...base, financialSummary: { balanceRub: "0", debtRub: 0 } }),
			false,
		);
		assert.equal(
			isCallerLookupResult({ ...base, financialSummary: { balanceRub: 0, debtRub: "bad" } }),
			false,
		);
		assert.equal(
			isCallerLookupResult({ ...base, financialSummary: {} }),
			false,
		);
	});
});
