import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { generateUuidV7, type Patient } from "@dental/shared";
import { ClinicLocaleProvider } from "../../../i18n/ClinicLocaleContext.js";
import { defaultClinicI18nStore } from "../../../i18n/i18nStore.js";
import { clinicQueryKeys, resolveActiveClinicQueryOrgId } from "../../../lib/query/index.js";
import { useAppStore } from "../../../store/appStore.js";
import {
	buildPatientAdministrativeProfilePayload,
	patientAdministrativeProfileDraftFromPatient,
} from "../../../utils/clinicProfileUtils.js";
import { emptyPatientAdministrativeProfileDraft } from "../../../utils/draftDefaults.js";
import {
	buildActPrintHtml,
	buildInvoicePrintHtml,
} from "../../billing/invoicesPrintHelpers.js";
import type { BillingInvoice } from "../../billing/invoiceTypes.js";
import { generateA4PrintHtml } from "../../documents/studio/generateA4PrintHtml.js";
import { DentePatientLocaleQuickSwitcher } from "../DentePatientLocaleQuickSwitcher.js";
import {
	resolvePatientPreferredLocale,
	savePatientPreferredLocale,
} from "../patientLocalePersistence.js";

function createTestPatient(overrides: Partial<Patient> = {}): Patient {
	const id = overrides.id ?? generateUuidV7();
	const nowIso = new Date().toISOString();
	return {
		id,
		organizationId: generateUuidV7(),
		fullName: "Саидов Тимур Маратович",
		phone: "+79001112233",
		birthDate: "1989-05-12",
		email: "timur@example.test",
		notes: "",
		status: "active",
		balanceKopecks: 0,
		createdAt: nowIso,
		updatedAt: nowIso,
		...overrides,
	};
}

test("resolvePatientPreferredLocale reads administrativeProfile.preferredLocale and rejects invalid codes", () => {
	assert.equal(resolvePatientPreferredLocale(null), null);
	assert.equal(resolvePatientPreferredLocale("invalid"), null);
	assert.equal(
		resolvePatientPreferredLocale({
			administrativeProfile: { preferredLocale: "fr-FR" },
		}),
		null,
	);
	assert.equal(
		resolvePatientPreferredLocale({
			administrativeProfile: { preferredLocale: "ar-AE" },
		}),
		"ar-AE",
	);
	assert.equal(
		resolvePatientPreferredLocale({
			administrativeProfile: { preferredLocale: "es-ES" },
		}),
		"es-ES",
	);
	assert.equal(
		resolvePatientPreferredLocale({
			preferredLocale: "kk-KZ",
		}),
		"kk-KZ",
	);
});

test("savePatientPreferredLocale persists via PUT /api/patients/:id/administrative-profile and updates React Query + Zustand", async () => {
	const patientId = generateUuidV7();
	const initialPatient = createTestPatient({
		id: patientId,
		administrativeProfile: { preferredLocale: "ru-RU" },
	});
	const updatedPatient = createTestPatient({
		id: patientId,
		administrativeProfile: { preferredLocale: "en-US" },
	});

	const prevDashboard = useAppStore.getState().dashboard;
	const queryClient = new QueryClient();
	const orgId = resolveActiveClinicQueryOrgId();
	const calls: Array<{ url: string; method: string; body: string; idempotencyKey: string | null }> = [];

	try {
		useAppStore.getState().setDashboard({
			...(prevDashboard ?? {
				patients: [],
				doctors: [],
				chairs: [],
				appointments: [],
				treatmentPlans: [],
				invoices: [],
				payments: [],
				services: [],
				documents: [],
			}),
			patients: [initialPatient],
		});

		const rejectedEmpty = await savePatientPreferredLocale({
			patientId: "   ",
			preferredLocale: "en-US",
		});
		assert.equal(rejectedEmpty.ok, false);

		const result = await savePatientPreferredLocale({
			patientId,
			preferredLocale: "en-US",
			queryClient,
			fetchFn: async (input, init) => {
				const headers = new Headers(init?.headers);
				calls.push({
					url: String(input),
					method: init?.method ?? "GET",
					body: typeof init?.body === "string" ? init.body : "",
					idempotencyKey: headers.get("Idempotency-Key"),
				});
				return new Response(
					JSON.stringify({ ok: true, data: updatedPatient }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		});

		assert.equal(result.ok, true);
		assert.equal(calls.length, 1);
		assert.equal(
			calls[0]?.url,
			`/api/patients/${encodeURIComponent(patientId)}/administrative-profile`,
		);
		assert.equal(calls[0]?.method, "PUT");
		assert.ok(calls[0]?.idempotencyKey && calls[0].idempotencyKey.length >= 32);
		assert.deepEqual(JSON.parse(calls[0]?.body ?? "{}"), {
			preferredLocale: "en-US",
		});

		const storePatient = useAppStore
			.getState()
			.dashboard?.patients?.find((p) => p.id === patientId);
		assert.equal(resolvePatientPreferredLocale(storePatient), "en-US");

		const cachedDetail = queryClient.getQueryData(
			clinicQueryKeys.patients.detail(orgId, patientId),
		);
		assert.equal(resolvePatientPreferredLocale(cachedDetail), "en-US");

		const failedRes = await savePatientPreferredLocale({
			patientId,
			preferredLocale: "de-DE",
			queryClient,
			fetchFn: async () =>
				new Response(JSON.stringify({ message: "Validation failed" }), {
					status: 400,
					headers: { "Content-Type": "application/json" },
				}),
		});
		assert.equal(failedRes.ok, false);
		if (!failedRes.ok) {
			assert.equal(failedRes.status, 400);
		}
		// Cache remains untouched on HTTP failure
		const afterFailPatient = useAppStore
			.getState()
			.dashboard?.patients?.find((p) => p.id === patientId);
		assert.equal(resolvePatientPreferredLocale(afterFailPatient), "en-US");
	} finally {
		useAppStore.getState().setDashboard(prevDashboard);
		queryClient.clear();
	}
});

test("DentePatientLocaleQuickSwitcher renders inline Запомнить button only when patient locale differs from saved baseline", async () => {
	const prevLocale = defaultClinicI18nStore.getSnapshot().patientPreferredLocale;
	const queryClient = new QueryClient();

	try {
		await defaultClinicI18nStore.setPatientPreferredLocale("ru-RU", {
			syncFormatDefaults: false,
		});
		const matchingHtml = renderToStaticMarkup(
			<QueryClientProvider client={queryClient}>
				<ClinicLocaleProvider store={defaultClinicI18nStore}>
					<DentePatientLocaleQuickSwitcher
						patientId="pat-locale-match"
						savedPreferredLocale="ru-RU"
						testIdPrefix="test-locale"
					/>
				</ClinicLocaleProvider>
			</QueryClientProvider>,
		);
		assert.ok(!matchingHtml.includes("test-locale-save-btn"));

		const defaultUnsetHtml = renderToStaticMarkup(
			<QueryClientProvider client={queryClient}>
				<ClinicLocaleProvider store={defaultClinicI18nStore}>
					<DentePatientLocaleQuickSwitcher
						patientId="pat-locale-unset"
						savedPreferredLocale={null}
						testIdPrefix="test-locale"
					/>
				</ClinicLocaleProvider>
			</QueryClientProvider>,
		);
		assert.ok(!defaultUnsetHtml.includes("test-locale-save-btn"));

		await defaultClinicI18nStore.setPatientPreferredLocale("en-US", {
			syncFormatDefaults: false,
		});
		const dirtyHtml = renderToStaticMarkup(
			<QueryClientProvider client={queryClient}>
				<ClinicLocaleProvider store={defaultClinicI18nStore}>
					<DentePatientLocaleQuickSwitcher
						patientId="pat-locale-dirty"
						savedPreferredLocale="ru-RU"
						testIdPrefix="test-locale"
					/>
				</ClinicLocaleProvider>
			</QueryClientProvider>,
		);
		assert.ok(dirtyHtml.includes("test-locale-save-btn"));
		assert.ok(dirtyHtml.includes("Запомнить"));
	} finally {
		await defaultClinicI18nStore.setPatientPreferredLocale(prevLocale, {
			syncFormatDefaults: false,
		});
		queryClient.clear();
	}
});

test("patientAdministrativeProfileDraftFromPatient preserves preferredLocale round-trip without clobbering empty drafts", () => {
	const emptyPayload = buildPatientAdministrativeProfilePayload(
		emptyPatientAdministrativeProfileDraft(),
	);
	assert.equal("preferredLocale" in emptyPayload, false);

	const patientWithLocale = createTestPatient({
		administrativeProfile: { preferredLocale: "de-DE" },
	});
	const draft = patientAdministrativeProfileDraftFromPatient(patientWithLocale);
	assert.equal(draft.preferredLocale, "de-DE");
	const roundTripped = buildPatientAdministrativeProfilePayload(draft);
	assert.equal(roundTripped.preferredLocale, "de-DE");
});

test("generateA4PrintHtml, buildInvoicePrintHtml, and buildActPrintHtml honor patient locale and RTL direction", async () => {
	await defaultClinicI18nStore.preloadNamespace("en-US", "print");
	await defaultClinicI18nStore.preloadNamespace("es-ES", "print");
	await defaultClinicI18nStore.preloadNamespace("ar-AE", "print");
	const prevLocale = defaultClinicI18nStore.getSnapshot().patientPreferredLocale;

	const sampleInvoice: BillingInvoice = {
		id: "inv-1",
		number: "2026-041",
		patientId: "pat-1",
		patientName: "Ahmed Al-Mansoor",
		doctorName: "Соколова А. В.",
		date: "2026-12-09",
		totalAmountRub: 12500,
		paidAmountRub: 0,
		status: "pending",
		items: [
			{
				id: "item-1",
				code: "A16.07.002",
				name: "Restorative filling",
				quantity: 1,
				priceRub: 12500,
			},
		],
	};

	try {
		await defaultClinicI18nStore.setPatientPreferredLocale("en-US", {
			syncFormatDefaults: false,
		});
		const enInvoiceHtml = buildInvoicePrintHtml(sampleInvoice, "DENTE Clinic", {
			locale: "en-US",
			direction: "ltr",
			translatePatient: defaultClinicI18nStore.tPatient,
		});
		assert.ok(enInvoiceHtml.includes('<html lang="en-US" dir="ltr">'));
		assert.ok(enInvoiceHtml.includes("INVOICE № 2026-041"));
		assert.ok(enInvoiceHtml.includes("Total due:"));

		await defaultClinicI18nStore.setPatientPreferredLocale("es-ES", {
			syncFormatDefaults: false,
		});
		const esInvoiceHtml = buildInvoicePrintHtml(sampleInvoice, "DENTE Clinic", {
			locale: "es-ES",
			direction: "ltr",
			currencyCode: "EUR",
			translatePatient: defaultClinicI18nStore.tPatient,
		});
		assert.ok(esInvoiceHtml.includes('<html lang="es-ES" dir="ltr">'));
		assert.ok(esInvoiceHtml.includes("FACTURA № 2026-041"));
		assert.ok(esInvoiceHtml.includes("Total a pagar:"));
		assert.ok(esInvoiceHtml.includes("€"), `Expected EUR symbol in es-ES invoice without formatAmount, got: ${esInvoiceHtml}`);
		assert.equal(esInvoiceHtml.includes("₽"), false, "Must never leak ₽ in EUR invoice");
		const esDefaultEurHtml = buildInvoicePrintHtml(sampleInvoice, "DENTE Clinic", {
			locale: "es-ES",
			direction: "ltr",
			translatePatient: defaultClinicI18nStore.tPatient,
		});
		assert.ok(esDefaultEurHtml.includes("€") && !esDefaultEurHtml.includes("₽"), "es-ES invoice default currency must be EUR without ₽");
		const esAct = buildActPrintHtml(sampleInvoice, "DENTE Clinic", {
			locale: "es-ES",
			direction: "ltr",
			translatePatient: defaultClinicI18nStore.tPatient,
		});
		assert.ok(esAct.html.includes("CERTIFICADO DE SERVICIOS REALIZADOS"));
		const esA4Html = generateA4PrintHtml({
			clinic: {
				name: "DENTE Clinic",
				inn: "7700000000",
				license: "LO-77-01",
				address: "Madrid",
				phone: "+34612345678",
			},
			patient: {
				fullName: "Carlos Navarro",
				birthDate: "1990-01-01",
				phone: "+34612345678",
				address: "Madrid",
				passportSeriesNumber: "P123",
				passportIssuedBy: "DGP",
				inn: "",
			},
			doctorFullName: "Dra. Serrano",
			currentDate: "09/12/2026",
			totalAmountKopecks: 1_250_000,
			documentText: "ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ\nТерапия",
			locale: "es-ES",
			direction: "ltr",
			translatePatient: defaultClinicI18nStore.tPatient,
		});
		assert.ok(esA4Html.includes('<html lang="es-ES" dir="ltr">'));
		assert.ok(esA4Html.includes("Consentimiento informado para odontología conservadora"));

		await defaultClinicI18nStore.setPatientPreferredLocale("ar-AE", {
			syncFormatDefaults: false,
		});
		const arAct = buildActPrintHtml(sampleInvoice, "DENTE Clinic", {
			locale: "ar-AE",
			direction: "rtl",
			translatePatient: defaultClinicI18nStore.tPatient,
		});
		assert.ok(arAct.html.includes('<html lang="ar-AE" dir="rtl">'));
		assert.ok(arAct.html.includes("محضر إتمام الخدمات الطبية"));

		const arA4Html = generateA4PrintHtml({
			clinic: {
				name: "DENTE Clinic",
				inn: "7700000000",
				license: "LO-77-01",
				address: "Moscow",
				phone: "+74950000000",
			},
			patient: {
				fullName: "Ahmed Al-Mansoor",
				birthDate: "1990-01-01",
				phone: "+971500000000",
				address: "Dubai",
				passportSeriesNumber: "P123",
				passportIssuedBy: "MOI",
				inn: "",
			},
			doctorFullName: "Соколова А. В.",
			currentDate: "09.12.2026",
			totalAmountKopecks: 1_250_000,
			documentText: "ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ\nТерапия",
			locale: "ar-AE",
			direction: "rtl",
			translatePatient: defaultClinicI18nStore.tPatient,
		});
		assert.ok(arA4Html.includes('<html lang="ar-AE" dir="rtl">'));
		assert.ok(arA4Html.includes("direction: rtl;"));
	} finally {
		await defaultClinicI18nStore.setPatientPreferredLocale(prevLocale, {
			syncFormatDefaults: false,
		});
	}
});
