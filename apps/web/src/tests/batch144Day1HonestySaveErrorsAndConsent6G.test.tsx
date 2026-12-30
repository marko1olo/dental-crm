import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DEFAULT_PATIENT_FIELD_REQUIREMENTS,
	PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY,
	isUuidV7,
} from "@dental/shared";
import { PatientFieldRequirementsSettings } from "../components/analytics/marketingModules/PatientFieldRequirementsSettings.js";
import { BookingConfirmationView } from "../components/booking/BookingConfirmationView.js";
import {
	INFORMED_CONSENT_SAFE_DEFAULTS,
	resolveInformedConsentSafeDefaults,
} from "../components/documents/informedConsentGuiding.js";
import { generateBlankConsentFallbackHtml } from "../components/documents/paidContract/blankConsentHtml.js";
import { generateBlankContractFallbackHtml } from "../components/documents/paidContract/blankContractHtml.js";
import { Billing1CExportModal } from "../components/finance/Billing1CExportModal.js";
import { OneCExportButton } from "../components/finance/OneCExportButton.js";
import type { ToastEventDetail } from "../components/GlobalToast.js";
import { PatientCreationModal } from "../components/patients/PatientCreationModal.js";
import { DicomAeRoutesCard } from "../components/settings/hardware/imaging/DicomAeRoutesCard.js";
import { useVisitToothHandlers } from "../components/visit/view/viewStateModules/useVisitToothHandlers.js";
import { onClinicEvent } from "../lib/clinicEventBus.js";
import {
	clearInMemoryStorageCache,
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
} from "../lib/safeLocalStorage.js";
import {
	createComponentRunner,
	createHookRunner,
	extractReactTreeText,
	renderElementIdentity,
} from "./helpers/reactHookTestRunner.js";

function getHeaderValue(headers: HeadersInit | undefined, name: string): string {
	if (!headers) return "";
	const lower = name.toLowerCase();
	if (headers instanceof Headers) {
		return headers.get(name) ?? headers.get(lower) ?? "";
	}
	if (Array.isArray(headers)) {
		for (const [k, v] of headers) {
			if (k.toLowerCase() === lower) return v;
		}
		return "";
	}
	for (const [k, v] of Object.entries(headers)) {
		if (k.toLowerCase() === lower) return String(v);
	}
	return "";
}

function getRequestUrl(input: RequestInfo | URL): string {
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.toString();
	return input.url;
}

describe("Batch144: Day-1 honesty, save error surfacing, timer cleanup & UUIDv7 keys", () => {
	it("1. PatientFieldRequirementsSettings: 503 never shows 'Сохранено!' and emits honest error toast with retry; 200 OK succeeds and cleans timer on unmount", async () => {
		clearInMemoryStorageCache();
		safeLocalStorageSetItem(
			PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY,
			JSON.stringify(DEFAULT_PATIENT_FIELD_REQUIREMENTS),
		);

		const toasts: ToastEventDetail[] = [];
		const unsubToast = onClinicEvent("toast:show", (detail) => {
			toasts.push(detail);
		});

		const putKeys: string[] = [];
		let putStatus = 503;

		const prevFetch = globalThis.fetch;
		const prevSetTimeout = globalThis.setTimeout;
		const prevClearTimeout = globalThis.clearTimeout;
		const scheduled2500Ids: Array<ReturnType<typeof setTimeout>> = [];
		const clearedIds = new Set<unknown>();

		globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
			const id = prevSetTimeout(fn, ms, ...rest);
			if (ms === 2500) {
				scheduled2500Ids.push(id);
			}
			return id;
		}) as typeof setTimeout;

		globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout> | undefined) => {
			if (id !== undefined) clearedIds.add(id);
			return prevClearTimeout(id);
		}) as typeof clearTimeout;

		globalThis.fetch = async (input, init) => {
			const method = (init?.method ?? "GET").toUpperCase();
			if (method === "GET") {
				return new Response(
					JSON.stringify({ data: DEFAULT_PATIENT_FIELD_REQUIREMENTS }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			putKeys.push(getHeaderValue(init?.headers, "Idempotency-Key"));
			if (putStatus >= 400) {
				return new Response(
					JSON.stringify({ error: "ServiceUnavailable" }),
					{ status: putStatus, headers: { "Content-Type": "application/json" } },
				);
			}
			const parsedBody =
				typeof init?.body === "string"
					? JSON.parse(init.body)
					: DEFAULT_PATIENT_FIELD_REQUIREMENTS;
			return new Response(
				JSON.stringify({ data: { requirements: parsedBody } }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const runner = createComponentRunner(() =>
			React.createElement(PatientFieldRequirementsSettings),
		);

		try {
			runner.render({});
			await runner.flushAll();

			// Toggle requireSnils so we can verify 503 does not overwrite localStorage silently
			const snilsToggle = runner.findByTestId("toggle-require-snils");
			assert.ok(snilsToggle, "SNILS toggle must be rendered");
			await runner.click(snilsToggle);

			const saveBtn = runner.findByTestId("save-patient-field-requirements-btn");
			assert.ok(saveBtn, "Save button must be rendered");
			await runner.click(saveBtn);

			assert.equal(putKeys.length, 1);
			assert.equal(isUuidV7(putKeys[0] ?? ""), true, "Save must send RFC 9562 UUIDv7 Idempotency-Key");
			assert.equal(
				extractReactTreeText(runner.findByTestId("save-patient-field-requirements-btn")?.props.children as React.ReactNode).includes("Сохранено!"),
				false,
				"503 failure must NEVER display 'Сохранено!'",
			);
			const saveErrToast = toasts[toasts.length - 1];
			assert.ok(saveErrToast, "503 failure must emit toast");
			assert.equal(saveErrToast.type, "error", "Save failure toast must have type 'error'");
			assert.equal(saveErrToast.text.includes("сохранены локально"), false);
			assert.equal(saveErrToast.action?.label, "Повторить");
			assert.equal(
				safeLocalStorageGetItem(PATIENT_FIELD_REQUIREMENTS_STORAGE_KEY)?.includes(`"requireSnils":${!DEFAULT_PATIENT_FIELD_REQUIREMENTS.requireSnils}`),
				false,
				"503 failure must not overwrite cached localStorage snapshot",
			);

			// Also verify reset 503 failure does not lie with warning 'сброшены локально'
			const resetBtn = runner.findButtonByText("По умолчанию");
			assert.ok(resetBtn, "Reset button must be rendered");
			await runner.click(resetBtn);
			const resetErrToast = toasts[toasts.length - 1];
			assert.equal(resetErrToast?.type, "error");
			assert.equal(resetErrToast?.text.includes("сброшены локально"), false);
			assert.equal(resetErrToast?.action?.label, "Повторить");

			// Now retry Save with 200 OK -> shows "Сохранено!" and schedules cleaned timer
			putStatus = 200;
			saveErrToast.action?.onAction();
			await runner.flushAll();

			assert.equal(putKeys.length, 3);
			assert.equal(isUuidV7(putKeys[2] ?? ""), true);
			const afterSuccessBtn = runner.findByTestId("save-patient-field-requirements-btn");
			assert.ok(
				extractReactTreeText(afterSuccessBtn?.props.children as React.ReactNode).includes("Сохранено!"),
				"200 OK must switch button label to 'Сохранено!'",
			);
			const successToast = toasts[toasts.length - 1];
			assert.equal(successToast?.type, "success");
			assert.equal(scheduled2500Ids.length, 1);

			// Unmount must clear the pending 2500ms timer
			runner.unmount();
			const lastTimerId = scheduled2500Ids[0];
			assert.equal(clearedIds.has(lastTimerId), true, "Unmount must clear saved-badge timeout");
		} finally {
			unsubToast();
			globalThis.fetch = prevFetch;
			globalThis.setTimeout = prevSetTimeout;
			globalThis.clearTimeout = prevClearTimeout;
			clearInMemoryStorageCache();
		}
	});

	it("2. useVisitToothHandlers: failed batch sync emits honest error toast with tooth number & retry, and sends UUIDv7 key", async () => {
		const toasts: ToastEventDetail[] = [];
		const unsubToast = onClinicEvent("toast:show", (detail) => {
			toasts.push(detail);
		});

		const sentKeys: string[] = [];
		let shouldFail = true;
		const prevFetch = globalThis.fetch;
		globalThis.fetch = async (_input, init) => {
			sentKeys.push(getHeaderValue(init?.headers, "Idempotency-Key"));
			if (shouldFail) {
				return new Response(
					JSON.stringify({ error: "ServiceUnavailable" }),
					{ status: 503, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(
				JSON.stringify({ success: true }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const runner = createHookRunner(() =>
			useVisitToothHandlers({
				activePatient: { id: "01950000-0000-7000-8000-000000000036", fullName: "Тестовый Пациент" },
				toothStateByCode: {},
				setToothState: () => {},
				visitNoteForm: {},
				updateVisitNoteField: () => {},
				activeStamp: "Caries",
				selectedToothForMenu: null,
				setSelectedToothForMenu: () => {},
				selectedSurfaces: [],
				setSelectedSurfaces: () => {},
			}),
		);

		try {
			const handlers = runner.render({});
			handlers.handleToothClick("36", "Healthy");
			await runner.flushAll();
			await new Promise((resolve) => setTimeout(resolve, 10));

			assert.ok(sentKeys.length >= 1, "Expected batch tooth-state request");
			assert.equal(
				isUuidV7(sentKeys[0] ?? ""),
				true,
				`Expected RFC 9562 UUIDv7 Idempotency-Key, got: ${sentKeys[0] ?? ""}`,
			);
			const errToast = toasts.find((t) => t.type === "error");
			assert.ok(errToast, "Failed persistToothStateBatch must emit error toast (not silent warn)");
			assert.ok(errToast.text.includes("36"), "Error toast must identify failed tooth number");
			assert.equal(errToast.action?.label, "Повторить");

			// Retry succeeds with 200 OK and sends another UUIDv7 key
			shouldFail = false;
			const countBeforeRetry = sentKeys.length;
			errToast.action?.onAction();
			await new Promise((resolve) => setTimeout(resolve, 10));
			assert.equal(sentKeys.length, countBeforeRetry + 1);
			assert.equal(isUuidV7(sentKeys[sentKeys.length - 1] ?? ""), true);
		} finally {
			runner.unmount();
			unsubToast();
			globalThis.fetch = prevFetch;
		}
	});

	it("3. informedConsentGuiding: zero phantom 'Лечащий врач-стоматолог' default when doctor is absent", () => {
		assert.equal(INFORMED_CONSENT_SAFE_DEFAULTS.doctorFullName, "");
		const emptyResolved = resolveInformedConsentSafeDefaults({});
		assert.equal(emptyResolved.doctorFullName, "");
		assert.equal(emptyResolved.doctorFullName.includes("Лечащий врач-стоматолог"), false);

		const filledResolved = resolveInformedConsentSafeDefaults({
			activeDoctorFullName: "Громов Илья Павлович",
		});
		assert.equal(filledResolved.doctorFullName, "Громов Илья Павлович");
	});

	it("4. OneCExportButton & Billing1CExportModal: zero 'Д-2026/01', UUIDv7 exportId, and unmount clears export timer", async () => {
		const sampleItems = [
			{
				id: "srv-1",
				name: "Пломба композитная",
				quantity: 1,
				priceRub: 4500,
				discountRub: 0,
			},
		];

		// Verify Billing1CExportModal does not fabricate Д-2026/01
		const modalHtml = renderToStaticMarkup(
			React.createElement(Billing1CExportModal, {
				isOpen: true,
				onClose: () => {},
				items: sampleItems,
				patientId: "pat-144",
				patientName: "Тестовый Пациент",
				totalRub: 4500,
			}),
		);
		assert.equal(modalHtml.includes("Д-2026/01"), false, "Billing1CExportModal must not default to Д-2026/01");

		let capturedBlob: Blob | null = null;
		const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
		const prevCreateObjectURL = URL.createObjectURL;
		const prevRevokeObjectURL = URL.revokeObjectURL;
		const prevSetTimeout = globalThis.setTimeout;
		const prevClearTimeout = globalThis.clearTimeout;
		const scheduled4000Ids: Array<ReturnType<typeof setTimeout>> = [];
		const clearedIds = new Set<unknown>();

		globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...rest: unknown[]) => {
			const id = prevSetTimeout(fn, ms, ...rest);
			if (ms === 4000) scheduled4000Ids.push(id);
			return id;
		}) as typeof setTimeout;
		globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout> | undefined) => {
			if (id !== undefined) clearedIds.add(id);
			return prevClearTimeout(id);
		}) as typeof clearTimeout;

		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: {
				createElement: () => ({ href: "", download: "", click: () => {} }),
				body: { appendChild: () => {}, removeChild: () => {} },
			},
		});
		URL.createObjectURL = ((obj: Blob) => {
			capturedBlob = obj;
			return "blob:synthetic-1c-test";
		}) as typeof URL.createObjectURL;
		URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;

		const runner = createComponentRunner(() =>
			React.createElement(OneCExportButton, {
				actNumber: "144-01",
				documentDate: "2026-10-12",
				clinicName: "Клиника Тест",
				patientId: "pat-144",
				patientName: "Тестовый Пациент",
				items: sampleItems,
				totalRub: 4500,
			}),
		);

		try {
			runner.render({});
			const btn = runner.findByTestId("1c-export-xml-button");
			assert.ok(btn, "OneCExportButton must render button");
			await runner.click(btn);

			assert.ok(capturedBlob !== null, "Clicking OneCExportButton must generate XML blob");
			const xmlText = await (capturedBlob as Blob).text();
			assert.ok(xmlText.includes("<КоммерческаяИнформация"));
			assert.equal(xmlText.includes("Д-2026/01"), false, "OneCExportButton XML must not emit fabricated Д-2026/01");
			assert.equal(xmlText.includes("<Наименование>Договор</Наименование>"), false);
			assert.equal(scheduled4000Ids.length, 1);

			runner.unmount();
			assert.equal(clearedIds.has(scheduled4000Ids[0]), true, "OneCExportButton unmount must clear reset timer");
		} finally {
			if (prevDocument) Object.defineProperty(globalThis, "document", prevDocument);
			else Reflect.deleteProperty(globalThis, "document");
			URL.createObjectURL = prevCreateObjectURL;
			URL.revokeObjectURL = prevRevokeObjectURL;
			globalThis.setTimeout = prevSetTimeout;
			globalThis.clearTimeout = prevClearTimeout;
		}
	});

	it("5. BookingConfirmationView: zero fabricated DNT-* ticket pill when server referenceNumber is missing", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(BookingConfirmationView, {
				confirmationData: null,
				showArtBackdrop: false,
			}),
		);
		assert.equal(emptyHtml.includes("dbw-ticket-pill"), false);
		assert.equal(emptyHtml.includes("DNT-"), false);

		const realHtml = renderToStaticMarkup(
			React.createElement(BookingConfirmationView, {
				confirmationData: {
					referenceNumber: "SRV-9042",
					date: "2026-10-12",
					time: "15:00",
					patientName: "Тестов И.",
					patientPhone: "+79001112233",
					createdAt: "2026-10-12T10:00:00.000Z",
				},
				showArtBackdrop: false,
			}),
		);
		assert.ok(realHtml.includes("dbw-ticket-pill"));
		assert.ok(realHtml.includes("SRV-9042"));
	});

	it("6. blankContractHtml & blankConsentHtml: blank line suffix without Date.now and zero inline print script/setTimeout", () => {
		const blankContract = generateBlankContractFallbackHtml(null, {});
		assert.ok(blankContract.includes("ДОГОВОР № БЛАНК-________"));
		assert.equal(/ДОГОВОР № БЛАНК-\d{6}/.test(blankContract), false);
		assert.equal(blankContract.includes("<script"), false);
		assert.equal(blankContract.includes("setTimeout"), false);
		assert.equal(blankContract.includes("window.print"), false);

		const numberedContract = generateBlankContractFallbackHtml(null, { contractNumber: "42/2026" });
		assert.ok(numberedContract.includes("ДОГОВОР № БЛАНК-42/2026"));

		const blankConsent = generateBlankConsentFallbackHtml(null, {});
		assert.equal(blankConsent.includes("<script"), false);
		assert.equal(blankConsent.includes("setTimeout"), false);
		assert.equal(blankConsent.includes("window.print"), false);
		assert.ok(blankConsent.includes("________________________"));
	});

	it("7. DicomAeRoutesCard: new route rows use RFC 9562 UUIDv7 localKey instead of Math.random", async () => {
		const prevFetch = globalThis.fetch;
		globalThis.fetch = async (input) => {
			const url = getRequestUrl(input);
			if (url.includes("workstation")) {
				return new Response(JSON.stringify({ workstations: [] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (url.includes("status")) {
				return new Response(
					JSON.stringify({
						isRunning: false,
						port: 11112,
						calledAeTitle: "DENTE_PACS",
						receivedStudiesCount: 0,
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ routes: [] }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const runner = createComponentRunner(() => React.createElement(DicomAeRoutesCard));
		try {
			runner.render({});
			await runner.flushAll();

			const addBtnFirst = runner.findButtonByText("Добавить маршрут");
			assert.ok(addBtnFirst, "Add route button must render in empty state");
			await runner.click(addBtnFirst);

			const addBtnSecond = runner.findButtonByText("Добавить маршрут");
			assert.ok(addBtnSecond, "Add route button must remain visible in header");
			await runner.click(addBtnSecond);

			const routeRows = runner.findAll(
				(el) => el.props["data-testid"] === "dicom-ae-route-row-",
			);
			assert.equal(routeRows.length, 2);
			const key1 = String(routeRows[0]?.key ?? "");
			const key2 = String(routeRows[1]?.key ?? "");
			assert.notEqual(key1, key2);
			assert.ok(key1.startsWith("new-"), `Expected new- prefix, got ${key1}`);
			assert.equal(isUuidV7(key1.slice(4)), true, `Expected UUIDv7 localKey, got ${key1}`);
			assert.equal(isUuidV7(key2.slice(4)), true, `Expected UUIDv7 localKey, got ${key2}`);
		} finally {
			runner.unmount();
			globalThis.fetch = prevFetch;
		}
	});

	it("8. PatientCreationModal: uses deterministic React.useId() key instead of Date.now + Math.random", () => {
		const runner = createHookRunner(() =>
			PatientCreationModal({
				isOpen: true,
				onClose: () => {},
			}),
		);
		try {
			const first = renderElementIdentity(runner.render({}));
			const second = renderElementIdentity(runner.rerender({}));
			assert.match(first.key ?? "", /^patient-creation-:r\d+:$/);
			assert.equal(first.key, second.key, "Key must remain stable across re-renders");
		} finally {
			runner.unmount();
		}
	});
});
