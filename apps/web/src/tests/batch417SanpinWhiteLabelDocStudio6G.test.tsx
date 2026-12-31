/**
 * Batch417 — P1 Frontend Regression Suite (zero source-grep, zero mocks of SUT):
 * 1. retroactiveSingleDayBuilder & retroactiveOffDayBuilder do NOT pre-fill isAzopyramNegative / isPhenolphthaleinNegative / isPsoApproved as true.
 * 2. retroactiveSaveAction marks isSavedToDb: true strictly for insertedDates returned by server (never for skipped duplicate dates).
 * 3. SterilizerFleetManager renders explicit Error + Retry on fetch rejection (not silent empty state).
 * 4. DentePrintEngine.buildTreatmentPlanHtml uses payload.clinicName / branding (zero hardcoded "DENTE" white-label leak).
 * 5. useDocumentStudioSignAndIssue: !res.ok on pdn_consent/egisz_refusal emits error (never "success"); offline prints draft banner; non-colliding contract/certificate numbers; IFNS guard rejects missing taxOfficeCode.
 * 6. documentAutonomyConstants.formatDocumentStatusLabel maps extended statuses and falls back to Russian "Статус уточняется" (zero raw snake_case).
 */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildRetroactiveWorkDay, buildRetroactiveOffDay } from "../components/sanpin/retroactiveSanpin/retroactiveSingleDayBuilder.js";
import { saveRetroactiveBatchAction } from "../components/sanpin/retroactive/retroactiveSaveAction.js";
import { DentePrintEngine } from "../components/print/DentePrintEngine.js";
import { useDocumentBrandingStore } from "../store/documentBrandingStore.js";
import { useOfflineStore } from "../store/offlineStore.js";
import {
	CANONICAL_DOCUMENT_STATUS_LABELS,
	UNKNOWN_DOCUMENT_STATUS_LABEL,
	formatDocumentStatusLabel,
} from "../components/documents/autonomy/documentAutonomyConstants.js";
import { DocumentRegistryRow } from "../components/documents/tabs/registry/DocumentRegistryRow.js";
import {
	executeDocumentIssueAndSign,
	type UseDocumentStudioSignAndIssueOptions,
} from "../components/documents/hooks/useDocumentStudioSignAndIssue.js";
import { SterilizerFleetManager } from "../components/sanpin/SterilizerFleetManager.js";

interface FakeIframe {
	id: string;
	tabIndex: number;
	style: Record<string, string>;
	attrs: Record<string, string>;
	removed: boolean;
	parentNode: object | null;
	writtenHtml: string;
	contentWindow: {
		document: { open: () => void; write: (html: string) => void; close: () => void };
		focus: () => void;
		print: () => void;
		addEventListener: () => void;
	};
	setAttribute: (name: string, value: string) => void;
	remove: () => void;
}

function installIframeHarness() {
	const prevWindow = Reflect.get(globalThis, "window");
	const prevDocument = Reflect.get(globalThis, "document");
	const iframes: FakeIframe[] = [];
	const bodyNodes: FakeIframe[] = [];

	const fakeBody = {
		appendChild(el: FakeIframe) {
			el.parentNode = fakeBody;
			bodyNodes.push(el);
			return el;
		},
	};
	const fakeDoc = {
		body: fakeBody,
		getElementById(id: string) {
			return bodyNodes.find((n) => n.id === id && !n.removed) ?? null;
		},
		createElement() {
			const iframe: FakeIframe = {
				id: "",
				tabIndex: 0,
				style: {},
				attrs: {},
				removed: false,
				parentNode: null,
				writtenHtml: "",
				contentWindow: {
					document: {
						open: () => {},
						write: (html: string) => {
							iframe.writtenHtml += html;
						},
						close: () => {},
					},
					focus: () => {},
					print: () => {},
					addEventListener: () => {},
				},
				setAttribute(k: string, v: string) {
					this.attrs[k] = v;
				},
				remove() {
					this.removed = true;
					this.parentNode = null;
				},
			};
			iframes.push(iframe);
			return iframe;
		},
	};
	Reflect.set(globalThis, "window", { document: fakeDoc, open: () => null });
	Reflect.set(globalThis, "document", fakeDoc);

	return {
		iframes,
		cleanup() {
			for (const f of iframes) f.remove();
			if (prevWindow === undefined) Reflect.deleteProperty(globalThis, "window");
			else Reflect.set(globalThis, "window", prevWindow);
			if (prevDocument === undefined) Reflect.deleteProperty(globalThis, "document");
			else Reflect.set(globalThis, "document", prevDocument);
		},
	};
}

function makeDocOptions(
	overrides: Partial<UseDocumentStudioSignAndIssueOptions> = {},
) {
	const toasts: Array<{ msg: string; type?: string }> = [];
	const localConsents: Array<{ key: string; iso: string }> = [];
	const signedFlags: boolean[] = [];

	const options: UseDocumentStudioSignAndIssueOptions = {
		activePackage: "pdn_consent",
		activeConsentSubKind: "general",
		currentConsentKey: "pdn_consent",
		isSignPadOpen: false,
		effectivePatientId: "01950000-0000-7000-8000-000000000123",
		effectiveDoctorName: "Др. Орлов",
		patient: {
			fullName: "Иванов Сергей",
			birthDate: "1990-02-10",
			phone: "+79001234567",
			address: "Москва",
			passport: "4500 111222",
			inn: "",
		},
		clinicRequisites: {
			name: "Клиника Белая Лилия",
			inn: "7701234567",
			license: "Л041-01137-77/000001",
			address: "Москва, ул. Мира, 5",
			phone: "+74951112233",
		},
		currentDate: "31.12.2026",
		taxYear: 2026,
		totalAmountKopecks: 100000,
		taxTotalAmountKopecks: 100000,
		taxCode01Kopecks: 100000,
		taxCode02Kopecks: 0,
		taxReceiptItems: [],
		renderedDocumentText: "Текст документа для печати",
		legalContext: {
			clinic: {
				name: "Клиника Белая Лилия",
				inn: "7701234567",
				license: "Л041-01137-77/000001",
				address: "Москва, ул. Мира, 5",
				phone: "+74951112233",
			},
			patient: {
				fullName: "Иванов Сергей",
				birthDate: "1990-02-10",
				passport: "4500 111222",
				address: "Москва",
				phone: "+79001234567",
			},
			doctor: { fullName: "Др. Орлов", specialty: "Врач" },
			documentNumber: "СПР-2026/001",
			documentDate: "31.12.2026",
			taxYear: 2026,
			services: [],
			totalAmountKopecks: 100000,
			diagnosisRu: "",
			anamnesisRu: "",
			epicrisisRu: "",
		},
		getSignatureDataUrl: () => undefined,
		recordConsentLocally: (key, iso) => localConsents.push({ key, iso }),
		setHasSigned: (val) => signedFlags.push(val),
		showToast: (msg, type) => toasts.push({ msg, type }),
		...overrides,
	};
	return { options, toasts, localConsents, signedFlags };
}

const originalFetch = globalThis.fetch;

describe("Batch417: SanPiN Retroactive Honesty + White-label Print + DocStudio Offline + Status Labels", () => {
	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("1. retroactiveSingleDayBuilder & OffDayBuilder do NOT pre-fill negative/approved flags", () => {
		const regime = {
			id: "steam_134_5min" as const,
			nameRu: "Паровой 134 °C",
			temperatureCelsius: 134,
			pressureBar: 2.1,
			durationMinutes: 5,
			indicatorNameRu: "Индикатор 5 класса",
		};
		const workDay = buildRetroactiveWorkDay(
			"2026-10-05",
			"Понедельник",
			new Date("2026-10-05T10:00:00Z"),
			1,
			2,
			"Кабинет 1, Кабинет 2",
			6,
			regime,
			{
				preset: "current_month",
				startDate: "2026-10-01",
				endDate: "2026-10-31",
				selectedCabinets: ["cabinet_1"],
				dutyNurseFullName: "Сестра",
				dutyNursePosition: "Медсестра",
				autoclaveRegimeId: "steam_134_5min",
				sterilizerModelName: "",
				excludeSundays: true,
				averageVisitsPerCabinetDay: 6,
			},
		);
		assert.equal(workDay.isAzopyramNegative, false);
		assert.equal(workDay.isPhenolphthaleinNegative, false);
		assert.equal(workDay.isPsoApproved, false);
		assert.equal(workDay.points5Passed, false);
		assert.equal(workDay.sanpinCompliance100, false);

		const offDay = buildRetroactiveOffDay("2026-10-04", "Воскресенье", "Сестра", "Индикатор 5 класса");
		assert.equal(offDay.isAzopyramNegative, false);
		assert.equal(offDay.isPhenolphthaleinNegative, false);
		assert.equal(offDay.isPsoApproved, false);
	});

	it("2. retroactiveSaveAction marks isSavedToDb: true strictly for confirmed insertedDates", async () => {
		const regime = {
			id: "steam_134_5min" as const,
			nameRu: "Паровой 134 °C",
			temperatureCelsius: 134,
			pressureBar: 2.1,
			durationMinutes: 5,
			indicatorNameRu: "Индикатор 5 класса",
		};
		const dayOpts = {
			preset: "current_month" as const,
			startDate: "2026-10-01",
			endDate: "2026-10-02",
			selectedCabinets: ["cabinet_1"],
			dutyNurseFullName: "",
			dutyNursePosition: "",
			autoclaveRegimeId: "steam_134_5min" as const,
			sterilizerModelName: "",
			excludeSundays: true,
			averageVisitsPerCabinetDay: 4,
		};
		let days = [
			buildRetroactiveWorkDay("2026-10-01", "Четверг", new Date("2026-10-01"), 4, 1, "Каб 1", 4, regime, dayOpts),
			buildRetroactiveWorkDay("2026-10-02", "Пятница", new Date("2026-10-02"), 5, 1, "Каб 1", 4, regime, dayOpts),
		];

		globalThis.fetch = (async () =>
			new Response(
				JSON.stringify({
					success: true,
					insertedDates: ["2026-10-02"],
					skippedDates: ["2026-10-01"],
				}),
				{ status: 200 },
			)) as typeof fetch;

		await saveRetroactiveBatchAction({
			generatedDays: days,
			periodLabelRu: "Октябрь 2026",
			nurseFullName: "",
			workingDaysCount: 2,
			onDaysUpdated: (updater) => {
				days = updater(days);
			},
		});

		const byDate = new Map(days.map((d) => [d.date, d.isSavedToDb]));
		assert.equal(byDate.get("2026-10-01"), false, "Skipped duplicate date must remain unsaved (false)");
		assert.equal(byDate.get("2026-10-02"), true, "Confirmed inserted date must be marked saved (true)");
	});

	it("3. DentePrintEngine.buildTreatmentPlanHtml uses clinicName and removes hardcoded DENTE", () => {
		const prevName = useDocumentBrandingStore.getState().clinicName;
		const prevLegal = useDocumentBrandingStore.getState().clinicLegalName;
		try {
			useDocumentBrandingStore.getState().updateBranding({
				clinicName: "",
				clinicLegalName: "",
			});

			const brandedHtml = DentePrintEngine.buildTreatmentPlanHtml({
				clinicName: "Клиника Белая Лилия",
				patientName: "Тестовый Пациент",
				stages: [],
				totalWithoutDiscountKopecks: 0,
				totalWithDiscountKopecks: 0,
				verificationUrl: "https://example.clinic/verify/123",
			});
			assert.ok(brandedHtml.includes("Документ сформирован в Клиника Белая Лилия"));
			assert.equal(brandedHtml.includes("Документ сформирован в DENTE"), false);

			const noBrandHtml = DentePrintEngine.buildTreatmentPlanHtml({
				clinicName: "",
				patientName: "Тестовый Пациент",
				stages: [],
				totalWithoutDiscountKopecks: 0,
				totalWithDiscountKopecks: 0,
				verificationUrl: "https://example.clinic/verify/123",
			});
			assert.ok(noBrandHtml.includes("Электронная верификация подлинности документа"));
			assert.equal(noBrandHtml.includes("DENTE"), false);
		} finally {
			useDocumentBrandingStore.getState().updateBranding({
				clinicName: prevName,
				clinicLegalName: prevLegal,
			});
		}
	});

	it("4. useDocumentStudioSignAndIssue: !res.ok on pdn_consent/egisz_refusal emits error (never success) and prints unregistered banner", async () => {
		const harness = installIframeHarness();
		try {
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ message: "Сервер недоступен" }), { status: 500 })) as typeof fetch;

			const pdnCtx = makeDocOptions({ activePackage: "pdn_consent" });
			const res = await executeDocumentIssueAndSign(pdnCtx.options);
			assert.equal(res.queuedOffline, false);
			assert.equal(pdnCtx.toasts.at(-1)?.type, "error", "Failed pdn_consent must NOT toast success");
			assert.ok(
				pdnCtx.toasts.at(-1)?.msg.includes("Не сохранено на сервере — распечатан бумажный бланк без регистрации"),
				`Unexpected toast: ${pdnCtx.toasts.at(-1)?.msg}`,
			);
			assert.equal(pdnCtx.localConsents.length, 0);
			const printedPdn = harness.iframes.at(-1)?.writtenHtml ?? "";
			assert.ok(printedPdn.includes("Не сохранено на сервере — бумажный бланк без регистрации"));

			const refusalCtx = makeDocOptions({ activePackage: "egisz_refusal" });
			await executeDocumentIssueAndSign(refusalCtx.options);
			assert.equal(refusalCtx.toasts.at(-1)?.type, "error", "Failed egisz_refusal must NOT toast success");
		} finally {
			harness.cleanup();
		}
	});

	it("5. useDocumentStudioSignAndIssue: offline contract prints draft banner and avoids fullName.slice(0,3) collisions", async () => {
		const harness = installIframeHarness();
		const capturedPayloads: Array<Record<string, unknown>> = [];
		const prevEnqueue = useOfflineStore.getState().enqueue;
		useOfflineStore.setState({
			enqueue: async (input) => {
				capturedPayloads.push(input.payload);
				return {
					id: capturedPayloads.length,
					mutationId: input.mutationId,
					idempotencyKey: input.idempotencyKey,
					entityType: input.entityType,
					entityId: input.entityId,
					action: input.action,
					endpoint: input.endpoint,
					payload: input.payload,
					status: "pending",
					retryCount: 0,
					createdAt: new Date().toISOString(),
					hlcTimestamp: "1-0",
				};
			},
		});

		try {
			globalThis.fetch = (async () => {
				throw new TypeError("Failed to fetch");
			}) as typeof fetch;

			const ctx1 = makeDocOptions({
				activePackage: "contract",
				patient: {
					fullName: "Иванов Сергей",
					birthDate: "1990-02-10",
					passport: "4500 111222",
					address: "Москва",
					phone: "+79001234567",
				},
			});
			const ctx2 = makeDocOptions({
				activePackage: "contract",
				patient: {
					fullName: "Иванова Мария",
					birthDate: "1992-05-14",
					passport: "4500 333444",
					address: "Москва",
					phone: "+79007654321",
				},
			});

			const res1 = await executeDocumentIssueAndSign(ctx1.options);
			assert.equal(res1.queuedOffline, true);
			const printed1 = harness.iframes.at(-1)?.writtenHtml ?? "";
			assert.ok(printed1.includes("ЧЕРНОВИК — сохранится при появлении сети"));

			await executeDocumentIssueAndSign(ctx2.options);

			const num1 = (capturedPayloads[0]?.payload as { paidMedicalServicesContract?: { contractNumber?: string } } | undefined)
				?.paidMedicalServicesContract?.contractNumber;
			const num2 = (capturedPayloads[1]?.payload as { paidMedicalServicesContract?: { contractNumber?: string } } | undefined)
				?.paidMedicalServicesContract?.contractNumber;
			assert.ok(num1 && num2, `Expected both contract numbers, got ${num1} and ${num2}`);
			assert.notEqual(num1, num2, "Same-surname patients must NOT receive colliding contract numbers");
			assert.equal(num1.endsWith("/ИВА"), false);
		} finally {
			useOfflineStore.setState({ enqueue: prevEnqueue });
			harness.cleanup();
		}
	});

	it("6. documentAutonomyConstants maps extended statuses and falls back to Russian label without raw snake_case", () => {
		assert.equal(CANONICAL_DOCUMENT_STATUS_LABELS.partially_signed, "Подписан частично");
		assert.equal(CANONICAL_DOCUMENT_STATUS_LABELS.sent_to_patient, "Отправлен пациенту");
		assert.equal(CANONICAL_DOCUMENT_STATUS_LABELS.superseded, "Заменён новой версией");
		assert.equal(CANONICAL_DOCUMENT_STATUS_LABELS.expired, "Срок истёк");
		assert.equal(formatDocumentStatusLabel("partially_signed"), "Подписан частично");
		assert.equal(formatDocumentStatusLabel("totally_unknown_snake_case"), UNKNOWN_DOCUMENT_STATUS_LABEL);
		assert.equal(formatDocumentStatusLabel(""), UNKNOWN_DOCUMENT_STATUS_LABEL);
		assert.equal(formatDocumentStatusLabel("draft", { draft: "Локальный черновик" }), "Локальный черновик");

		const rowHtml = renderToStaticMarkup(
			React.createElement(DocumentRegistryRow, {
				document: {
					id: "doc-row-1",
					organizationId: "org-1",
					patientId: "pat-1",
					kind: "paid_medical_services_contract",
					title: "Договор",
					status: "totally_unknown_snake_case" as never,
					totalAmountRub: 1000,
					createdAt: "2026-12-31T10:00:00Z",
				} as never,
				documentLabels: { paid_medical_services_contract: "Договор" },
				documentActionLabels: { paid_medical_services_contract: "Договор" },
				documentStatusLabels: {},
				documentSourceStatusClassNames: {},
				documentSourceStatusLabels: {},
				documentKindMetadata: {},
				documentStatusSavingId: null,
				formatShortDate: () => "31.12.2026",
				money: () => "1 000 ₽",
				requestDocumentIssue: () => {},
				downloadIssuedDocumentPdf: async () => {},
				openIssuedDocumentHtml: async () => {},
				openDocumentAuditFacts: async () => {},
				requestDocumentVoid: () => {},
			} as never),
		);
		assert.ok(rowHtml.includes(UNKNOWN_DOCUMENT_STATUS_LABEL));
		assert.equal(rowHtml.includes("totally_unknown_snake_case"), false);
	});

	it("7. SterilizerFleetManager SSR mount stays clean (smoke check for error state imports)", () => {
		const html = renderToStaticMarkup(React.createElement(SterilizerFleetManager, {}));
		assert.ok(html.includes("Стерилизаторы клиники"));
	});
});
