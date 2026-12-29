/**
 * batch24WhatsappIcsEgiszOneCAnon.test.tsx
 *
 * Regression & mutation-proof tests for Batch 24:
 * 1. WhatsApp send/templates omit foreign brand "клиника DENTE" and keep clean Russian grammar.
 * 2. Booking/portal ICS calendar exports emit brand-neutral, deterministic RFC 5545 UIDs (no @dente.clinic).
 * 3. EGISZ CDA R2 XML preview marks unsaved drafts honestly without fabricating DOC-<timestamp> official IDs.
 * 4. OneCRequisitesStrip hides empty doctor block honestly (8bi) and renders populated doctor 1:1.
 * 5. ImagingExportModal warns doctors BEFORE saving when anonymize=true that burned-in pixel annotations remain.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { generateIcsCalendarContent as generateBookingIcs } from "../components/booking/engine/bookingCalendarExportUtils";
import { generateIcsCalendarContent as generatePublicBookingIcs } from "../components/booking/engine/publicBookingCalendarUtils";
import {
	DEFAULT_EGISZ_CLINIC_PRESET,
	DEFAULT_EGISZ_DOCTOR_PRESET,
	SAMPLE_043U_PATIENT_PRESET,
} from "../components/egisz/__tests__/egiszTestFixtures";
import { generateEgiszDentalCdaXml, type EgiszDentalCdaPayload } from "../components/egisz/egiszRemdEngine";
import { submitCdaPackageToRemd } from "../components/egisz/packageSender/remdApiSubmissions";
import { EgiszXmlPreviewTab } from "../components/egisz/tabs/EgiszXmlPreviewTab";
import { OneCRequisitesStrip } from "../components/finance/one-c/OneCRequisitesStrip";
import { ExportActionButtons } from "../components/imaging/exportModal/ExportActionButtons";
import { ExportComplianceBanner } from "../components/imaging/exportModal/ExportComplianceBanner";
import { processCanvasDownload } from "../components/imaging/exportModal/exportCanvasDownloadHelper";
import { useImagingExport } from "../components/imaging/exportModal/useImagingExport";
import { usePatientWhatsappSend } from "../components/patients/whatsapp/usePatientWhatsappSend";
import { getWhatsappTemplateText } from "../components/patients/whatsapp/whatsappTemplates";
import { generateIcsCalendarEvent } from "../components/portal/patientPortalEngine";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import { buildIcsEventUid } from "../utils/formatters";

function extractIcsLine(ics: string, key: string): string {
	const line = ics.split("\r\n").find((l) => l.startsWith(`${key}:`));
	return line ? line.slice(key.length + 1) : "";
}

describe("Batch 24: Brand-neutral WhatsApp, RFC 5545 ICS UID, honest EGISZ draft, OneC strip & burned-in warning", () => {
	it("1. WhatsApp templates & fallback omit foreign brand 'DENTE' and keep grammatical Russian when clinicName is empty", () => {
		const types = ["reminder", "confirmation", "hygiene", "checkup", "xray", "treatment_plan", "route"] as const;
		for (const type of types) {
			const emptyText = getWhatsappTemplateText(type, {
				nameHint: "Анна",
				clinicName: "   ",
				clinicAddress: "",
				upcomingAppointment: {
					doctorName: "Орлова",
					isToday: true,
					formattedDate: "29 декабря",
					formattedTime: "15:00",
					startsAt: "2026-12-29T12:00:00.000Z",
				},
			});
			assert.equal(/DENTE/i.test(emptyText), false, `Template ${type} must not emit DENTE`);
			assert.equal(/\s{2,}/.test(emptyText), false, `Template ${type} must not have double spaces`);
			assert.equal(/клиника\s+\./i.test(emptyText), false, `Template ${type} must not leave dangling punctuation`);
			assert.equal(/в\s+\./i.test(emptyText), false, `Template ${type} must not leave dangling preposition`);

			const noUpcomingText = getWhatsappTemplateText(type, {
				nameHint: "",
				clinicName: "",
			});
			assert.equal(/DENTE/i.test(noUpcomingText), false, `No-upcoming ${type} must not emit DENTE`);
			assert.equal(/в\s+\./i.test(noUpcomingText), false, `No-upcoming ${type} must not break grammar`);

			const namedText = getWhatsappTemplateText(type, {
				nameHint: "Анна",
				clinicName: "Северный Берег",
				clinicAddress: "ул. Мира, 10",
			});
			assert.ok(namedText.includes("Северный Берег"), `Template ${type} must preserve explicit clinicName`);
		}

		const savedWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		const openedUrls: string[] = [];
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				open: (url: string) => {
					openedUrls.push(url);
				},
			},
		});

		try {
			const holder: { api: ReturnType<typeof usePatientWhatsappSend> | null } = { api: null };
			function Harness() {
				holder.api = usePatientWhatsappSend({
					patientId: "p-1",
					patientPhone: "+79991112233",
					patientName: "Анна",
				});
				return null;
			}
			const emptyDashboard: Partial<AppLogicContextType> = {
				dashboard: {
					clinicSettings: { profile: { clinicName: "" } },
				} as AppLogicContextType["dashboard"],
			};
			renderToStaticMarkup(React.createElement(AppLogicProvider, { value: emptyDashboard }, React.createElement(Harness)));
			assert.ok(holder.api);
			holder.api.handleOpenWebWhatsApp();
			assert.equal(openedUrls.length, 1);
			const decodedEmpty = decodeURIComponent(openedUrls[0] ?? "");
			assert.equal(/DENTE/i.test(decodedEmpty), false, "Direct WhatsApp greeting must not contain DENTE");
			assert.ok(decodedEmpty.includes("Вас приветствует стоматологическая клиника."));

			const namedDashboard: Partial<AppLogicContextType> = {
				dashboard: {
					clinicSettings: { profile: { clinicName: "Северный Берег" } },
				} as AppLogicContextType["dashboard"],
			};
			renderToStaticMarkup(React.createElement(AppLogicProvider, { value: namedDashboard }, React.createElement(Harness)));
			assert.ok(holder.api);
			holder.api.handleOpenWebWhatsApp();
			assert.equal(openedUrls.length, 2);
			const decodedNamed = decodeURIComponent(openedUrls[1] ?? "");
			assert.ok(decodedNamed.includes("Северный Берег"));
		} finally {
			if (savedWindow) Object.defineProperty(globalThis, "window", savedWindow);
			else Reflect.deleteProperty(globalThis, "window");
		}
	});

	it("2. ICS calendar exports generate deterministic, brand-neutral RFC 5545 UIDs without @dente.clinic", () => {
		const uidLoopback = buildIcsEventUid({ seed: "s1", domainOrOrigin: "http://127.0.0.1:5173" });
		assert.ok(uidLoopback.endsWith("@clinic-calendar.invalid"));
		const uidLocalhost = buildIcsEventUid({ seed: "s1", domainOrOrigin: "localhost" });
		assert.ok(uidLocalhost.endsWith("@clinic-calendar.invalid"));
		const uidRealHost = buildIcsEventUid({ seed: "s1", domainOrOrigin: "https://med.nord-dental.ru:8443/book" });
		assert.ok(uidRealHost.endsWith("@med.nord-dental.ru"));
		const uidUuid = buildIcsEventUid({
			seed: "ignored",
			stableId: "11111111-2222-4333-8444-555555555555",
			domainOrOrigin: "med.nord-dental.ru",
		});
		assert.equal(uidUuid, "booking-11111111-2222-4333-8444-555555555555@med.nord-dental.ru");

		const b1 = generateBookingIcs({
			title: "Приём у стоматолога, кабинет; 2",
			description: "Терапия\nВторая строка; с запятой, и слэшем \\",
			location: "ул. Мира, 10; вход со двора",
			startsAt: "2026-10-15T10:00:00.000Z",
			endsAt: "2026-10-15T10:30:00.000Z",
			uid: "DNT-2026-1001",
			domain: "clinic.example.org",
		});
		const b2 = generateBookingIcs({
			title: "Приём у стоматолога, кабинет; 2",
			description: "Терапия\nВторая строка; с запятой, и слэшем \\",
			location: "ул. Мира, 10; вход со двора",
			startsAt: "2026-10-15T10:00:00.000Z",
			endsAt: "2026-10-15T10:30:00.000Z",
			uid: "DNT-2026-1001",
			domain: "clinic.example.org",
		});
		const b3 = generateBookingIcs({
			title: "Приём у стоматолога, кабинет; 2",
			description: "Терапия\nВторая строка; с запятой, и слэшем \\",
			location: "ул. Мира, 10; вход со двора",
			startsAt: "2026-10-15T10:00:00.000Z",
			endsAt: "2026-10-15T10:30:00.000Z",
			uid: "DNT-2026-1002",
			domain: "clinic.example.org",
		});
		const uidB1 = extractIcsLine(b1, "UID");
		const uidB2 = extractIcsLine(b2, "UID");
		const uidB3 = extractIcsLine(b3, "UID");
		assert.equal(uidB1, uidB2, "Same event must keep stable idempotent UID");
		assert.notEqual(uidB1, uidB3, "Different bookings must produce distinct UIDs");
		assert.equal(b1.includes("@dente.clinic"), false);
		assert.ok(uidB1.endsWith("@clinic.example.org"));
		const unfoldedB1 = b1.replace(/\r\n /g, "");
		assert.ok(unfoldedB1.includes("SUMMARY:Приём у стоматолога\\, кабинет\\; 2"));
		assert.ok(unfoldedB1.includes("DESCRIPTION:Терапия\\nВторая строка\\; с запятой\\, и слэшем \\\\"));
		assert.ok(unfoldedB1.includes("LOCATION:ул. Мира\\, 10\\; вход со двора"));

		const p1 = generatePublicBookingIcs({
			title: "Осмотр, первичный",
			description: "Строка 1\nСтрока; 2, \\",
			location: "ул. Мира, 10; оф. 1",
			startsAt: "2026-10-15T11:00:00.000Z",
			endsAt: "2026-10-15T11:30:00.000Z",
		});
		const p2 = generatePublicBookingIcs({
			title: "Осмотр, первичный",
			description: "Строка 1\nСтрока; 2, \\",
			location: "ул. Мира, 10; оф. 1",
			startsAt: "2026-10-15T11:00:00.000Z",
			endsAt: "2026-10-15T11:30:00.000Z",
		});
		assert.equal(extractIcsLine(p1, "UID"), extractIcsLine(p2, "UID"));
		assert.equal(p1.includes("@dente.clinic"), false);
		const unfoldedP1 = p1.replace(/\r\n /g, "");
		assert.ok(unfoldedP1.includes("DESCRIPTION:Строка 1\\nСтрока\\; 2\\, \\\\"));
		assert.ok(unfoldedP1.includes("LOCATION:ул. Мира\\, 10\\; оф. 1"));

		const portalIcs = generateIcsCalendarEvent(
			"Приём у стоматолога; первичный",
			"Кабинет 2\nВзять снимок, паспорт; \\",
			"ул. Мира, 10; корп. А",
			"2026-10-15T12:00:00.000Z",
			45,
			"portal.myclinic.ru",
		);
		assert.equal(portalIcs.includes("@dente.clinic"), false);
		assert.equal(portalIcs.includes("ДЕНТЕ"), false);
		assert.ok(extractIcsLine(portalIcs, "UID").endsWith("@portal.myclinic.ru"));
		const unfoldedPortal = portalIcs.replace(/\r\n /g, "");
		assert.ok(unfoldedPortal.includes("SUMMARY:Приём у стоматолога\\; первичный"));
		assert.ok(unfoldedPortal.includes("DESCRIPTION:Кабинет 2\\nВзять снимок\\, паспорт\\; \\\\"));
		assert.ok(unfoldedPortal.includes("LOCATION:ул. Мира\\, 10\\; корп. А"));

		// Explicit timezone offsets (Asia/Vladivostok +10:00 and Europe/Samara +04:00) convert accurately to UTC Z without drift
		const vladivostokIcs = generateBookingIcs({
			title: "Приём",
			description: "Первичный\r\nОсмотр",
			location: "Владивосток",
			startsAt: "2027-01-01T00:30:00+10:00",
			endsAt: "2027-01-01T01:15:00+10:00",
			uid: "VVO-1",
			domain: "clinic.example.org",
		});
		assert.ok(vladivostokIcs.includes("DTSTART:20261231T143000Z"));
		assert.ok(vladivostokIcs.includes("DTEND:20261231T151500Z"));
		assert.ok(vladivostokIcs.includes("DESCRIPTION:Первичный\\nОсмотр"));

		const samaraIcs = generatePublicBookingIcs({
			title: "Приём",
			description: "Повторный",
			location: "Самара",
			startsAt: "2027-01-01T00:30:00+04:00",
			endsAt: "2027-01-01T01:00:00+04:00",
		});
		assert.ok(samaraIcs.includes("DTSTART:20261231T203000Z"));
		assert.ok(samaraIcs.includes("DTEND:20261231T210000Z"));
	});

	it("3. EGISZ CDA R2 preview marks unsaved drafts honestly instead of fabricating DOC-<timestamp>", () => {
		const basePayload: EgiszDentalCdaPayload = {
			docTypeCode: "105",
			documentUuid: "",
			clinic: DEFAULT_EGISZ_CLINIC_PRESET,
			doctor: DEFAULT_EGISZ_DOCTOR_PRESET,
			patient: SAMPLE_043U_PATIENT_PRESET,
			complaints: "Боль",
			toothStates: { 46: "Caries" },
			diagnoses: [{ icd10Code: "K02.1", icd10Name: "Кариес дентина", isPrimary: true, tooth: 46 }],
			procedures: [{ code: "A16.07.002.001", name: "Пломбирование", tooth: 46 }],
			recommendations: "Осмотр через 6 месяцев",
		};

		const draft105 = generateEgiszDentalCdaXml({ ...basePayload, documentUuid: "   " });
		assert.equal(/DOC-\d{10,}/.test(draft105), false, "Must never fabricate DOC-<timestamp>");
		assert.ok(draft105.includes('extension="DRAFT-PREVIEW"'));
		assert.ok(draft105.includes("ЧЕРНОВИК: документ не сохранён"));

		const draft108 = generateEgiszDentalCdaXml({ ...basePayload, docTypeCode: "108", documentUuid: "" });
		assert.equal(/DOC-\d{10,}/.test(draft108), false);
		assert.ok(draft108.includes('extension="DRAFT-PREVIEW"'));
		assert.ok(draft108.includes("ЧЕРНОВИК: документ не сохранён"));

		const realUuid = "11111111-2222-4333-8444-555555555555";
		const saved105 = generateEgiszDentalCdaXml({ ...basePayload, documentUuid: realUuid });
		assert.ok(saved105.includes(`extension="${realUuid}"`));
		assert.equal(saved105.includes("DRAFT-PREVIEW"), false);
		assert.equal(saved105.includes("ЧЕРНОВИК: документ не сохранён"), false);

		const draftPreviewHtml = renderToStaticMarkup(
			React.createElement(EgiszXmlPreviewTab, {
				generatedXml: draft105,
				xmlValidation: { tagCount: 25 },
				onValidateCdaXml: () => {},
				onDownloadXml: () => {},
				onExportCurrentPackageZip: () => {},
				onSendToRegistry: () => {},
				onCopyXml: () => {},
				isSending: false,
				semdDocCode: "105",
				clinic: basePayload.clinic,
				doctor: basePayload.doctor,
				patient: basePayload.patient,
				semdPayload: { ...basePayload, documentUuid: "" },
				diagnoses: basePayload.diagnoses,
				procedures: basePayload.procedures,
			}),
		);
		assert.ok(draftPreviewHtml.includes("Черновик (не сохранён)"));
		assert.equal(draftPreviewHtml.includes("Готов к выгрузке"), false);

		const savedPreviewHtml = renderToStaticMarkup(
			React.createElement(EgiszXmlPreviewTab, {
				generatedXml: saved105,
				xmlValidation: { tagCount: 25 },
				onValidateCdaXml: () => {},
				onDownloadXml: () => {},
				onExportCurrentPackageZip: () => {},
				onSendToRegistry: () => {},
				onCopyXml: () => {},
				isSending: false,
				semdDocCode: "105",
				clinic: basePayload.clinic,
				doctor: basePayload.doctor,
				patient: basePayload.patient,
				semdPayload: { ...basePayload, documentUuid: realUuid },
				diagnoses: basePayload.diagnoses,
				procedures: basePayload.procedures,
			}),
		);
		assert.ok(savedPreviewHtml.includes("Готов к выгрузке"));
	});

	it("3b. submitCdaPackageToRemd fails closed on HTTP 503 without returning a fake ID", async () => {
		const origFetch = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "Шлюз временно недоступен" }), {
				status: 503,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;
		try {
			await assert.rejects(() =>
				submitCdaPackageToRemd({
					semdPayload: {
						docTypeCode: "105",
						documentUuid: "11111111-2222-4333-8444-555555555555",
						clinic: DEFAULT_EGISZ_CLINIC_PRESET,
						doctor: DEFAULT_EGISZ_DOCTOR_PRESET,
						patient: SAMPLE_043U_PATIENT_PRESET,
						complaints: "Осмотр",
						toothStates: {},
						diagnoses: [],
						procedures: [],
						recommendations: "",
					},
					generatedXml: "<ClinicalDocument/>",
					doctorSig: {
						signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQEx",
						certificateSerialNumber: "01D8A9F3000200004567",
						certificateSubject: "Орлов Денис Игоревич",
						signedAt: "2026-10-15T09:15:00.000Z",
						algorithmOid: "1.2.643.7.1.1.1.1",
						digestAlgorithmOid: "1.2.643.7.1.1.2.2",
					},
					moSig: undefined,
				}),
			);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("4. OneCRequisitesStrip hides empty doctor segment cleanly and shows real doctor name", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(OneCRequisitesStrip, {
				isEditingRequisites: false,
				setIsEditingRequisites: () => {},
				docType: "act",
				setDocType: () => {},
				actNumber: "АКТ-7",
				setActNumber: () => {},
				docDate: "2026-12-29",
				setDocDate: () => {},
				customDoctorName: "   ",
				setCustomDoctorName: () => {},
				todayIso: "2026-12-29",
			}),
		);
		assert.equal(emptyHtml.includes("Врач:"), false);
		assert.equal(emptyHtml.includes("•"), false);
		assert.ok(emptyHtml.includes("АКТ-7"));

		const namedHtml = renderToStaticMarkup(
			React.createElement(OneCRequisitesStrip, {
				isEditingRequisites: false,
				setIsEditingRequisites: () => {},
				docType: "invoice",
				setDocType: () => {},
				actNumber: "ЗАК-8",
				setActNumber: () => {},
				docDate: "2026-12-29",
				setDocDate: () => {},
				customDoctorName: "Соколов Игорь",
				setCustomDoctorName: () => {},
				todayIso: "2026-12-29",
			}),
		);
		assert.ok(namedHtml.includes("Врач:"));
		assert.ok(namedHtml.includes("Соколов Игорь"));
	});

	it("5. ExportComplianceBanner warns about burned-in pixel data before save when anonymized, and anonymized canvas/hook omit patient/doctor/clinic PII", async () => {
		const exportHookHolder: { api: ReturnType<typeof useImagingExport> | null } = { api: null };
		function ExportHookHarness() {
			exportHookHolder.api = useImagingExport({
				isOpen: true,
				onClose: () => {},
				patient: { id: "p-1", fullName: "Иванова Мария", medicalCardNumber: "МК-9942" },
			});
			return null;
		}
		renderToStaticMarkup(React.createElement(ExportHookHarness));
		assert.equal(exportHookHolder.api?.patientName, "Обезличено");
		assert.equal(exportHookHolder.api?.cardNum, "Скрыто");
		assert.equal(exportHookHolder.api?.patientName.includes("9942"), false);
		assert.equal(exportHookHolder.api?.cardNum.includes("ЗАЩИЩЕНО"), false);

		const dicomAnonHtml = renderToStaticMarkup(
			React.createElement(ExportComplianceBanner, {
				isAnonymized: true,
				format: "dicom",
				onToggleAnonymized: () => {},
			}),
		);
		assert.ok(dicomAnonHtml.includes('data-testid="burned-in-annotation-warning"'));
		assert.ok(dicomAnonHtml.includes("в файле DICOM отметим это"));
		assert.ok(dicomAnonHtml.includes("убрать их автоматически нельзя"));
		assert.equal(dicomAnonHtml.includes("BurnedInAnnotation"), false);

		const jpgAnonHtml = renderToStaticMarkup(
			React.createElement(ExportComplianceBanner, {
				isAnonymized: true,
				format: "jpg",
				onToggleAnonymized: () => {},
			}),
		);
		assert.ok(jpgAnonHtml.includes('data-testid="burned-in-annotation-warning"'));
		assert.equal(jpgAnonHtml.includes("в файле DICOM отметим это"), false);

		const nonAnonHtml = renderToStaticMarkup(
			React.createElement(ExportComplianceBanner, {
				isAnonymized: false,
				format: "dicom",
				onToggleAnonymized: () => {},
			}),
		);
		assert.equal(nonAnonHtml.includes('data-testid="burned-in-annotation-warning"'), false);

		const burnedInYesHtml = renderToStaticMarkup(
			React.createElement(ExportComplianceBanner, {
				isAnonymized: true,
				format: "dicom",
				hasBurnedInAnnotation: "YES",
				onToggleAnonymized: () => {},
			}),
		);
		assert.ok(burnedInYesHtml.includes('data-testid="burned-in-annotation-warning"'));

		const burnedInNoHtml = renderToStaticMarkup(
			React.createElement(ExportComplianceBanner, {
				isAnonymized: true,
				format: "dicom",
				hasBurnedInAnnotation: "NO",
				onToggleAnonymized: () => {},
			}),
		);
		assert.equal(burnedInNoHtml.includes('data-testid="burned-in-annotation-warning"'), false);

		const actionsHtml = renderToStaticMarkup(
			React.createElement(ExportActionButtons, {
				isSaving: false,
				onPrint: () => {},
				onSendTelegram: () => {},
				onDownload: () => {},
			}),
		);
		assert.equal(/\sdisabled(?:\s*=|[\s>])/i.test(actionsHtml), false, "Save/export button must never be disabled (8e)");

		const savedDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
		const savedWin = Object.getOwnPropertyDescriptor(globalThis, "window");
		const savedCreate = URL.createObjectURL;
		const savedRevoke = URL.revokeObjectURL;
		const drawnTexts: string[] = [];
		const capturedBlobs: Blob[] = [];
		Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: globalThis });
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: {
				createElement: () => ({
					width: 0,
					height: 0,
					href: "",
					download: "",
					click: () => undefined,
					getContext: () => ({
						drawImage: () => undefined,
						save: () => undefined,
						restore: () => undefined,
						fillRect: () => undefined,
						beginPath: () => undefined,
						arc: () => undefined,
						fill: () => undefined,
						stroke: () => undefined,
						setLineDash: () => undefined,
						fillText: (t: string) => drawnTexts.push(t),
						getImageData: () => ({ data: new Uint8ClampedArray(4 * 4 * 4) }),
					}),
				}),
				body: { appendChild: () => undefined, removeChild: () => undefined },
			},
		});
		URL.createObjectURL = (blob: Blob | MediaSource) => {
			if (blob instanceof Blob) capturedBlobs.push(blob);
			return "blob:b24-anon";
		};
		URL.revokeObjectURL = () => undefined;

		try {
			await processCanvasDownload({
				canvas: { width: 4, height: 4 } as HTMLCanvasElement,
				options: {
					format: "dicom",
					withPatientData: false,
					withMeasurements: false,
					withAnnotations: true,
					quality: 0.92,
				},
				isAnonymized: true,
				patientId: "real-pat-9876",
				rawPatientName: "Иванова Мария",
				clinicName: "Секретная Клиника",
				doctorName: "Петров Олег",
				effectiveStudy: { id: "st-anon" },
			});
			assert.equal(drawnTexts.some((t) => t.includes("9876")), false, "Anonymized watermark must not leak patientId suffix");
			assert.equal(drawnTexts.some((t) => t.includes("Иванова")), false);
			assert.equal(drawnTexts.some((t) => t.includes("Секретная Клиника")), false);
			assert.equal(drawnTexts.some((t) => t.includes("Петров")), false);
			assert.equal(capturedBlobs.length, 1);
			const rawBytes = new Uint8Array(await capturedBlobs[0]!.arrayBuffer());
			const latin1 = new TextDecoder("latin1").decode(rawBytes);
			assert.equal(latin1.includes("real-pat-9876"), false);
			assert.ok(latin1.includes("YES"));
		} finally {
			URL.createObjectURL = savedCreate;
			URL.revokeObjectURL = savedRevoke;
			if (savedDoc) Object.defineProperty(globalThis, "document", savedDoc);
			else Reflect.deleteProperty(globalThis, "document");
			if (savedWin) Object.defineProperty(globalThis, "window", savedWin);
			else Reflect.deleteProperty(globalThis, "window");
		}
	});
});
