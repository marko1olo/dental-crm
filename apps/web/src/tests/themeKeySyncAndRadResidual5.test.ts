import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { toggleTheme } from "../components/appLayout/topBarModules/themeToggleHelper.js";
import { buildPatientWhatsAppGreeting } from "../components/patients/mobileProfile/MobilePatientCommGrid.js";
import { PatientHeaderActionsMenu } from "../components/patients/headerModules/PatientHeaderActionsMenu.js";
import { RadiationSafetyRegistryModal } from "../components/radiology/RadiationSafetyRegistryModal.js";
import { generateDoseSheetHtml } from "../components/radiology/doseSheet/radiationDoseHtmlExport.js";
import {
	DEFAULT_CLINIC_CREDENTIALS,
	DEFAULT_DOCTOR_SIGNATURE,
	renderLegalWatermarkBanners,
} from "../components/radiology/radiologyLegalWatermark.js";
import { RadiologyModuleToolbar } from "../components/radiology/radiologyModule/RadiologyModuleToolbar.js";
import { ReportA4PrintableSheet } from "../components/radiology/reportStudio/ReportA4PrintableSheet.js";
import { DEFAULT_PRINT_SETTINGS } from "../components/radiology/reportStudio/types.js";
import { routeIncomingHotFolder } from "../components/radiology/sensorGateway/hotFolderRouting.js";
import { buildFastPrintPatientMemoHtml } from "../components/visit/view/fastPrintModules/fastPrintConsentAndMemoBuilder.js";
import { buildFastPrintDiarySheetHtml } from "../components/visit/view/fastPrintModules/fastPrintDiaryBuilder.js";
import { DocumentsA4PrintPreview } from "../documentsView/DocumentsA4PrintPreview.js";
import {
	clearClinicScopedLocalStorage,
	clearInMemoryStorageCache,
	flushPendingStorageWrites,
	SAFE_DEVICE_UI_PREF_KEYS,
} from "../lib/safeLocalStorage.js";
import type { ClientLogEntry } from "@dental/shared/logging";
import { clientLogger } from "../services/logging/clientLogger.js";
import {
	A11Y_FONT_STORAGE_KEY,
	A11Y_MODE_STORAGE_KEY,
	LEGACY_THEME_STORAGE_KEY,
	THEME_PREV_STORAGE_KEY,
	THEME_STORAGE_KEY,
	useThemeStore,
} from "../store/themeStore.js";

function createMemoryStorage(): { storage: Storage; map: Map<string, string> } {
	const map = new Map<string, string>();
	const storage: Storage = {
		get length() {
			return map.size;
		},
		clear() {
			map.clear();
		},
		getItem(key: string) {
			return map.has(key) ? (map.get(key) ?? null) : null;
		},
		key(index: number) {
			return Array.from(map.keys())[index] ?? null;
		},
		removeItem(key: string) {
			map.delete(key);
		},
		setItem(key: string, value: string) {
			map.set(key, String(value));
		},
	};
	return { storage, map };
}

function createFakeDom(initialTheme?: string) {
	const docAttrs = new Map<string, string>();
	const bodyAttrs = new Map<string, string>();
	const docClasses = new Set<string>();
	const bodyClasses = new Set<string>();
	if (initialTheme) {
		docAttrs.set("data-theme", initialTheme);
		bodyAttrs.set("data-theme", initialTheme);
		if (initialTheme === "light" || initialTheme === "contrast") {
			docClasses.add("light");
			bodyClasses.add("light");
		} else {
			docClasses.add("dark");
			bodyClasses.add("dark");
		}
	}
	const makeClassList = (set: Set<string>) => ({
		contains: (cls: string) => set.has(cls),
		add: (cls: string) => {
			set.add(cls);
		},
		remove: (cls: string) => {
			set.delete(cls);
		},
	});
	const documentObj = {
		documentElement: {
			classList: makeClassList(docClasses),
			getAttribute: (k: string) => docAttrs.get(k) ?? null,
			setAttribute: (k: string, v: string) => {
				docAttrs.set(k, v);
			},
		},
		body: {
			classList: makeClassList(bodyClasses),
			setAttribute: (k: string, v: string) => {
				bodyAttrs.set(k, v);
			},
		},
	};
	return { documentObj, docAttrs, bodyAttrs, docClasses, bodyClasses };
}

function createRecordingCanvasCtx() {
	const drawnTexts: string[] = [];
	const ctx: Partial<CanvasRenderingContext2D> & {
		fillStyle: string;
		strokeStyle: string;
		lineWidth: number;
		font: string;
		textAlign: CanvasTextAlign;
		textBaseline: CanvasTextBaseline;
	} = {
		fillStyle: "",
		strokeStyle: "",
		lineWidth: 1,
		font: "",
		textAlign: "left",
		textBaseline: "top",
		save() {},
		restore() {},
		fillRect() {},
		beginPath() {},
		arc() {},
		fill() {},
		stroke() {},
		setLineDash() {},
		fillText(text: string) {
			drawnTexts.push(text);
		},
	};
	return { ctx: ctx as CanvasRenderingContext2D, drawnTexts };
}

function findElementByProp(
	node: React.ReactNode,
	predicate: (props: Record<string, unknown>) => boolean,
): React.ReactElement<Record<string, unknown>> | null {
	if (!React.isValidElement<Record<string, unknown>>(node)) return null;
	if (predicate(node.props)) return node;
	const children = node.props.children;
	if (Array.isArray(children)) {
		for (const child of children) {
			if (React.isValidElement(child)) {
				const hit = findElementByProp(child, predicate);
				if (hit) return hit;
			}
		}
		return null;
	}
	return React.isValidElement(children) ? findElementByProp(children, predicate) : null;
}

describe("Theme Key Sync SSOT & Radiology/Print 5th-slice Purity", () => {
	const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	const origLocal = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const origDoc = Object.getOwnPropertyDescriptor(globalThis, "document");

	let lsMap: Map<string, string>;
	let openedUrls: string[];

	beforeEach(() => {
		openedUrls = [];
		const created = createMemoryStorage();
		lsMap = created.map;
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: created.storage,
		});
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				localStorage: created.storage,
				open: (url: string) => {
					openedUrls.push(url);
					return null;
				},
			},
		});
		clearInMemoryStorageCache();
		useThemeStore.getState().reset();
	});

	afterEach(() => {
		clearInMemoryStorageCache();
		if (origWindow) Object.defineProperty(globalThis, "window", origWindow);
		else Reflect.deleteProperty(globalThis, "window");
		if (origLocal) Object.defineProperty(globalThis, "localStorage", origLocal);
		else Reflect.deleteProperty(globalThis, "localStorage");
		if (origDoc) Object.defineProperty(globalThis, "document", origDoc);
		else Reflect.deleteProperty(globalThis, "document");
	});

	it("toggleTheme writes canonical dente_theme_mode immediately, removes legacy dente_theme, and survives reload reset()", () => {
		const dom = createFakeDom("light");
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: dom.documentObj,
		});
		lsMap.set(LEGACY_THEME_STORAGE_KEY, "light");
		clearInMemoryStorageCache();
		useThemeStore.getState().reset();

		toggleTheme();

		// Immediate flush: must already be written to underlying localStorage before any 400ms timer
		assert.equal(lsMap.get(THEME_STORAGE_KEY), "dark");
		assert.equal(lsMap.has(LEGACY_THEME_STORAGE_KEY), false);
		assert.equal(useThemeStore.getState().themeMode, "dark");
		assert.equal(dom.docAttrs.get("data-theme"), "dark");
		assert.equal(dom.bodyAttrs.get("data-theme"), "dark");

		// Simulate full page reload
		clearInMemoryStorageCache();
		useThemeStore.getState().reset();
		assert.equal(useThemeStore.getState().themeMode, "dark");

		// Toggle back from dark to light
		toggleTheme();
		assert.equal(lsMap.get(THEME_STORAGE_KEY), "light");
		assert.equal(useThemeStore.getState().themeMode, "light");
		clearInMemoryStorageCache();
		useThemeStore.getState().reset();
		assert.equal(useThemeStore.getState().themeMode, "light");
	});

	it("migrates legacy dente_theme on read and gives canonical dente_theme_mode strict precedence", () => {
		lsMap.set(LEGACY_THEME_STORAGE_KEY, "dark");
		clearInMemoryStorageCache();
		useThemeStore.getState().reset();
		assert.equal(useThemeStore.getState().themeMode, "dark");

		// Canonical key must win when both exist
		lsMap.set(THEME_STORAGE_KEY, "light");
		lsMap.set(LEGACY_THEME_STORAGE_KEY, "dark");
		clearInMemoryStorageCache();
		useThemeStore.getState().reset();
		assert.equal(useThemeStore.getState().themeMode, "light");

		// Toggling from a non-default dark palette ("night") switches cleanly to light
		const dom = createFakeDom("night");
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: dom.documentObj,
		});
		toggleTheme();
		assert.equal(lsMap.get(THEME_STORAGE_KEY), "light");
		assert.equal(dom.docAttrs.get("data-theme"), "light");
	});

	it("preserves all canonical theme & a11y keys on logout/PIN-switch storage cleanup and warns on persistence failure", () => {
		for (const key of [
			THEME_STORAGE_KEY,
			THEME_PREV_STORAGE_KEY,
			A11Y_MODE_STORAGE_KEY,
			A11Y_FONT_STORAGE_KEY,
			LEGACY_THEME_STORAGE_KEY,
		]) {
			assert.ok(SAFE_DEVICE_UI_PREF_KEYS.has(key), `SAFE_DEVICE_UI_PREF_KEYS must include ${key}`);
		}
		lsMap.set(THEME_STORAGE_KEY, "dark");
		lsMap.set(THEME_PREV_STORAGE_KEY, "calm_teal");
		lsMap.set(A11Y_MODE_STORAGE_KEY, "false");
		lsMap.set(A11Y_FONT_STORAGE_KEY, "large");
		lsMap.set("dente_visit_draft_pat-1", '{"secret":"phi"}');

		clearClinicScopedLocalStorage();
		flushPendingStorageWrites();

		assert.equal(lsMap.get(THEME_STORAGE_KEY), "dark");
		assert.equal(lsMap.get(THEME_PREV_STORAGE_KEY), "calm_teal");
		assert.equal(lsMap.get(A11Y_MODE_STORAGE_KEY), "false");
		assert.equal(lsMap.get(A11Y_FONT_STORAGE_KEY), "large");
		assert.equal(lsMap.has("dente_visit_draft_pat-1"), false);

		const entries: ClientLogEntry[] = [];
		const unsub = clientLogger.subscribeLogs((entry) => {
			entries.push(entry);
		});
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: {
				setItem: () => {
					throw new Error("QuotaExceededError");
				},
			},
		});
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: { localStorage: globalThis.localStorage },
		});
		try {
			useThemeStore.getState().setThemeMode("dark");
			assert.ok(
				entries.some(
					(e) => e.level === "WARN" && e.message.includes("Failed to persist theme preference"),
				),
				"themeStore persistence failure must emit WARN log",
			);
		} finally {
			unsub();
		}
	});

	it("removes MК-2026 / МК-0001 / Vatech fallback / fake legal defaults / Стоматолог-терапевт / Hot Folder", () => {
		const modalEmptyHtml = renderToStaticMarkup(
			React.createElement(RadiationSafetyRegistryModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Пациент Тест",
			}),
		);
		assert.equal(modalEmptyHtml.includes("МК-2026"), false);
		assert.equal(modalEmptyHtml.includes("Карта:"), false);

		const modalWithCardHtml = renderToStaticMarkup(
			React.createElement(RadiationSafetyRegistryModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Пациент Тест",
				patientCardNumber: "К-777",
			}),
		);
		assert.ok(modalWithCardHtml.includes("Карта: К-777"));

		const doseEmptyHtml = generateDoseSheetHtml([], {});
		assert.equal(doseEmptyHtml.includes("МК-0001"), false);
		assert.equal(doseEmptyHtml.includes("Карта:"), false);
		const doseCardHtml = generateDoseSheetHtml([], { medicalCardNumber: "К-888" });
		assert.ok(doseCardHtml.includes("Карта: К-888"));

		const unknownRoute = routeIncomingHotFolder("C:\\UnknownVendor\\scan01.dcm");
		assert.equal(unknownRoute.brand, "generic");
		assert.equal(unknownRoute.defaultModelId, "");
		assert.equal(unknownRoute.confidence, 0);
		assert.equal(routeIncomingHotFolder("C:\\EzSensor\\Capture\\img.dcm").brand, "vatech");

		assert.equal(DEFAULT_CLINIC_CREDENTIALS.clinicName, "");
		assert.equal(DEFAULT_DOCTOR_SIGNATURE.doctorFullName, "");
		assert.equal(DEFAULT_DOCTOR_SIGNATURE.speciality, "");

		const emptyRec = createRecordingCanvasCtx();
		renderLegalWatermarkBanners(emptyRec.ctx, 1000, 800, {
			patient: { id: "p-1", fullName: "Тест Пациент" },
			study: { capturedAt: "2026-12-29T08:00:00.000Z" },
		});
		const emptyWatermarkText = emptyRec.drawnTexts.join("\n");
		assert.equal(emptyWatermarkText.includes("№ ЛО-01"), false);
		assert.equal(emptyWatermarkText.includes("Стоматологическая клиника"), false);
		assert.equal(emptyWatermarkText.includes("Врач-стоматолог-рентгенолог"), false);
		assert.equal(emptyWatermarkText.includes("(Стоматолог)"), false);
		assert.equal(emptyWatermarkText.includes("ВРАЧ: ВРАЧ"), false);

		const filledRec = createRecordingCanvasCtx();
		renderLegalWatermarkBanners(filledRec.ctx, 1000, 800, {
			patient: { id: "p-1", fullName: "Тест Пациент" },
			clinic: { clinicName: "Клиника Смайл", licenseNumber: "Л041-12345" },
			doctor: { doctorFullName: "Петрова Анна", speciality: "Ортопед" },
			study: { capturedAt: "2026-12-29T08:00:00.000Z" },
		});
		const filledWatermarkText = filledRec.drawnTexts.join("\n");
		assert.ok(filledWatermarkText.includes("Клиника Смайл · Лиц. Л041-12345"));
		assert.ok(filledWatermarkText.includes("Врач: Петрова Анна (Ортопед)"));
		assert.ok(filledWatermarkText.includes("ВРАЧ: Петрова"));

		const reportHtml = renderToStaticMarkup(
			React.createElement(ReportA4PrintableSheet, {
				sheetRef: { current: null },
				settings: DEFAULT_PRINT_SETTINGS,
				viewZoom: 100,
				patientName: "Тест Пациент",
				patientCardNumber: "К-1",
				doctorName: "Д-р Орлова",
				clinicName: "Клиника Смайл",
				clinicPhone: "",
				clinicAddress: "",
				clinicWebsite: "",
				frames: [],
				selectedFrameId: null,
				conclusionText: "",
				onChangeConclusionText: () => {},
				onStartMove: () => {},
				onStartResize: () => {},
			}),
		);
		assert.equal(reportHtml.includes("Стоматолог-терапевт"), false);

		const toolbarHtml = renderToStaticMarkup(
			React.createElement(RadiologyModuleToolbar, {
				patientName: "Тест",
				cardNum: "К-1",
				activeView: "archive",
				setActiveView: () => {},
				onOpenTactileSearch: () => {},
				onOpenReferral: () => {},
				onOpen3dStudio: () => {},
				onOpenCtSelector: () => {},
				onOpenDicomViewer: () => {},
				onOpenConsultation: () => {},
				onOpenReportStudio: () => {},
				onOpenRvgCapture: () => {},
				onOpenDoseSheet: () => {},
				onOpenHotFolder: () => {},
				onOpenImplant: () => {},
			}),
		);
		assert.equal(toolbarHtml.includes("Hot Folder"), false);
		assert.ok(toolbarHtml.includes("Папка снимков"));
	});

	it("removes hardcoded 'Стоматологическая клиника DENTE' from greetings, A4 preview and fast print builders", () => {
		assert.equal(
			buildPatientWhatsAppGreeting("Анна"),
			"Здравствуйте, Анна!",
		);
		assert.equal(
			buildPatientWhatsAppGreeting("Анна", "Клиника Бета"),
			"Здравствуйте, Анна! Клиника Бета приветствует вас.",
		);

		const menuTree = PatientHeaderActionsMenu({
			resolvedPatient: { id: "pat-1", fullName: "Анна", phone: "+79990001122" },
			fullName: "Анна",
			phone: "+79990001122",
			onOpenFamilyWallet: () => {},
			onClose: () => {},
		});
		const waButton = findElementByProp(
			menuTree,
			(props) => props["data-testid"] === "header-whatsapp-btn",
		);
		const waOnClick = waButton?.props.onClick;
		assert.equal(typeof waOnClick, "function");
		if (typeof waOnClick === "function") {
			Reflect.apply(waOnClick, undefined, []);
		}
		assert.equal(openedUrls.length, 1);
		assert.equal(decodeURIComponent(openedUrls[0] ?? "").includes("DENTE"), false);
		assert.ok(decodeURIComponent(openedUrls[0] ?? "").includes("Здравствуйте, Анна!"));

		const previewEmptyHtml = renderToStaticMarkup(
			React.createElement(DocumentsA4PrintPreview, {
				isEditingInFocus: true,
				patient: { id: "p-1", fullName: "Анна" },
			}),
		);
		assert.equal(previewEmptyHtml.includes("Стоматологическая клиника DENTE"), false);

		const previewNamedHtml = renderToStaticMarkup(
			React.createElement(DocumentsA4PrintPreview, {
				isEditingInFocus: true,
				clinicName: "Клиника Гамма",
				patient: { id: "p-1", fullName: "Анна" },
			}),
		);
		assert.ok(previewNamedHtml.includes("Клиника Гамма"));

		const memoEmptyHtml = buildFastPrintPatientMemoHtml({
			activePatient: { fullName: "Анна" },
			interventionType: "therapy",
		});
		assert.equal(memoEmptyHtml.includes("Стоматологическая клиника DENTE"), false);
		assert.equal(memoEmptyHtml.includes('<div class="title"></div>'), false);
		const memoNamedHtml = buildFastPrintPatientMemoHtml({
			activePatient: { fullName: "Анна" },
			interventionType: "therapy",
			clinicName: "Клиника Альфа",
		});
		assert.ok(memoNamedHtml.includes("Клиника Альфа"));

		const diaryEmptyHtml = buildFastPrintDiarySheetHtml({
			activePatient: { fullName: "Анна" },
		});
		assert.equal(diaryEmptyHtml.includes("Стоматологическая клиника DENTE"), false);
		assert.equal(diaryEmptyHtml.includes('<div class="clinic-title"></div>'), false);
		const diaryNamedHtml = buildFastPrintDiarySheetHtml({
			activePatient: { fullName: "Анна" },
			clinicName: "Клиника Альфа",
		});
		assert.ok(diaryNamedHtml.includes("Клиника Альфа"));
	});
});
