/**
 * Batch424 — Frontend 6G Regression Suite (zero source-grep, zero mocks of SUT):
 * 1. useCockpitActions: zero phantom "АТОЛ 27Ф", white-label Test Print message, no hardcoded "127.0.0.1", explicit SsrfBlocked message.
 * 2. HardwareDevicesList forwards clinicTimezone to HardwareDeviceEditor (UTC+10 vs UTC+3 visible difference).
 * 3. useDocumentsStudioModel propagates taxOfficeCode from clinicProfileDraft, directClinicTaxOfficeCode, and store profile.
 * 4. useEgiszRemdState uses explicit clinic.taxOfficeCode and never fabricates taxInspectionCode from inn.slice(0, 4).
 * 5. useSanpinRegistersLogic reports draft saves honestly (never "зафиксированы в базе данных").
 */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useDocumentsStudioModel } from "../components/documents/hooks/useDocumentsStudioModel.js";
import { useEgiszRemdState } from "../components/egisz/useEgiszRemdState.js";
import { useSanpinRegistersLogic } from "../components/sanpin/registers/useSanpinRegistersLogic.js";
import { HardwareDevicesList } from "../components/settings/hardware/HardwareDevicesList.js";
import { useCockpitActions } from "../components/settings/hardware/cockpit/useCockpitActions.js";
import { onClinicEvent, type ToastPayload } from "../lib/clinicEventBus.js";
import type { HardwareDeviceConfig } from "../services/hardware/hardwarePresets.js";
import { useAppStore } from "../store/appStore.js";

const originalFetch = globalThis.fetch;

describe("Batch424: Cockpit + Hardware TZ + DocumentsStudio/EGISZ taxOfficeCode + SanPiN drafts", () => {
	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("1. useCockpitActions removes АТОЛ 27Ф, DENTE CRM Test Print, hardcoded 127.0.0.1, and explains SsrfBlocked", async () => {
		const prevDraft = useAppStore.getState().clinicProfileDraft;
		const toasts: ToastPayload[] = [];
		const offToast = onClinicEvent("toast:show", (payload) => toasts.push(payload));
		const sentBodies: Array<Record<string, unknown>> = [];

		let captured: ReturnType<typeof useCockpitActions> | null = null;
		const Harness: React.FC<{ printerIp?: string }> = ({ printerIp }) => {
			captured = useCockpitActions({ printerIp });
			return null;
		};
		renderToStaticMarkup(React.createElement(Harness));
		assert.ok(captured);
		const actions: ReturnType<typeof useCockpitActions> = captured;

		try {
			useAppStore.setState({
				clinicProfileDraft: {
					...prevDraft,
					clinicName: "Клиника Белая Лилия",
				},
			});

			// Check KKT health without modelName -> zero "АТОЛ 27Ф"
			globalThis.fetch = async (url) => {
				if (String(url).includes("/api/fiscal/devices/status")) {
					return new Response(
						JSON.stringify({
							status: {
								online: true,
								paperOk: true,
								coverClosed: true,
								fnPresent: true,
								fnFiscalized: true,
								latencyMs: 12,
							},
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response(JSON.stringify({ error: "unexpected" }), { status: 404 });
			};
			await actions.handleTestKkt();
			const kktToast = toasts.at(-1)?.text ?? "";
			assert.ok(kktToast.includes("ККТ в сети (12 мс"), `Unexpected KKT toast: ${kktToast}`);
			assert.equal(kktToast.includes("АТОЛ 27Ф"), false);

			// Check test print -> white-label message and NO hardcoded 127.0.0.1
			globalThis.fetch = async (_url, init) => {
				const parsed: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : {};
				if (typeof parsed === "object" && parsed !== null) {
					sentBodies.push(Object.fromEntries(Object.entries(parsed)));
				}
				return new Response(
					JSON.stringify({ error: "SsrfBlocked", message: "Запрещена печать на loopback" }),
					{ status: 400, headers: { "Content-Type": "application/json" } },
				);
			};
			await actions.handleTestPrint();
			assert.equal(sentBodies[0]?.ipAddress, undefined, "Must NOT hardcode 127.0.0.1");
			assert.equal(sentBodies[0]?.customMessage, "Клиника Белая Лилия — Test Print");
			assert.equal(String(sentBodies[0]?.customMessage).includes("DENTE"), false);
			assert.equal(toasts.at(-1)?.type, "error");
			assert.ok(
				toasts.at(-1)?.text.includes("укажите сетевой IP-адрес принтера"),
				`Unexpected SsrfBlocked toast: ${toasts.at(-1)?.text}`,
			);
		} finally {
			useAppStore.setState({ clinicProfileDraft: prevDraft });
			offToast();
		}
	});

	it("2. HardwareDevicesList forwards clinicTimezone to HardwareDeviceEditor", () => {
		const device: HardwareDeviceConfig = {
			id: "dev-tz-1",
			presetId: "vatech_ezdent",
			name: "Визиограф",
			vendor: "Vatech",
			category: "radiography_2d",
			executablePath: "",
			hotFolderPath: "C:\\Images",
			protocol: "hot_folder",
			protocolTemplate: "",
			supportedExtensions: [".dcm"],
			isActive: true,
			autoAttachToVisit: true,
			status: "ready",
			statusMessage: "Готов",
			lastCheckedAt: "2026-08-01T12:00:00.000Z",
			latencyMs: 5,
		};
		const renderList = (tz: string) =>
			renderToStaticMarkup(
				React.createElement(HardwareDevicesList, {
					devices: [device],
					activeDeviceId: device.id,
					testingDeviceIds: new Set<string>(),
					clinicTimezone: tz,
					onSetActiveDeviceId: () => {},
					onOpenPresetsPicker: () => {},
					onTestConnection: () => {},
					onSimulateScan: () => {},
					onUpdateDevice: () => {},
					onResetDefaults: () => {},
					onRemoveDevice: () => {},
				}),
			);
		const mskHtml = renderList("Europe/Moscow");
		const vvoHtml = renderList("Asia/Vladivostok");
		assert.ok(mskHtml.includes("15:00"), `Expected 15:00 MSK in ${mskHtml}`);
		assert.ok(vvoHtml.includes("22:00"), `Expected 22:00 VVO in ${vvoHtml}`);
	});

	it("3. useDocumentsStudioModel propagates taxOfficeCode from draft, direct prop, and store", () => {
		const prevDraft = useAppStore.getState().clinicProfileDraft;
		const initialDraft = useAppStore.getInitialState().clinicProfileDraft;
		const hadInitialKey = Object.prototype.hasOwnProperty.call(initialDraft, "taxOfficeCode");
		const prevInitialTaxOfficeCode = initialDraft.taxOfficeCode;
		try {
			// Zustand v5 renderToStaticMarkup reads getInitialState() via getServerSnapshot.
			initialDraft.taxOfficeCode = "7709";
			useAppStore.setState({
				clinicProfileDraft: {
					...prevDraft,
					taxOfficeCode: "7709",
				},
			});

			const capture = (override: Partial<Parameters<typeof useDocumentsStudioModel>[0]>) => {
				let code = "";
				const Probe: React.FC = () => {
					const m = useDocumentsStudioModel({
						activePackage: "tax_certificate",
						activeConsentSubKind: "therapy",
						taxYear: 2026,
						isDemo: false,
						...override,
					});
					code = m.clinicRequisites.taxOfficeCode;
					return null;
				};
				renderToStaticMarkup(React.createElement(Probe));
				return code;
			};

			assert.equal(capture({}), "7709");
			assert.equal(capture({ directClinicTaxOfficeCode: "7812" }), "7812");
			assert.equal(
				capture({
					directClinicTaxOfficeCode: "7812",
					clinicProfileDraft: { taxOfficeCode: "6311" },
				}),
				"6311",
			);
		} finally {
			if (hadInitialKey) {
				initialDraft.taxOfficeCode = prevInitialTaxOfficeCode;
			} else {
				delete initialDraft.taxOfficeCode;
			}
			useAppStore.setState({ clinicProfileDraft: prevDraft });
		}
	});

	it("4. useEgiszRemdState never fabricates taxInspectionCode from clinic INN prefix", () => {
		const renderXml = (taxOfficeCode?: string) => {
			let xml = "";
			const Probe: React.FC = () => {
				const st = useEgiszRemdState({
					activeDocType: "fns_tax",
					initialPayload: {
						clinic: {
							clinicName: "ООО Тест",
							clinicInn: "7799123456",
							clinicKpp: "779901001",
							clinicOgrn: "1027700132195",
							clinicOid: "1.2.643",
							clinicAddress: "Москва",
							clinicPhone: "+74950000000",
							clinicEmail: "a@b.invalid",
							chiefDoctorSnils: "123-456-789 00",
							...(taxOfficeCode ? { clinicTaxOfficeCode: taxOfficeCode } : {}),
						},
					},
					initialFnsPayload: {
						documentNumber: "1",
						taxYear: 2026,
						taxpayer: { fullName: "Иванов Иван", inn: "770123456789", birthDate: "1990-01-01", docTypeCode: "21", docSeriesNumber: "4500 123456" },
						patient: { fullName: "Иванов Иван", relationshipCode: "1" },
						payments: [{ date: "2026-08-01", serviceCode: "1", amountKopecks: 100000 }],
						signer: { fullName: "Директор Тест", position: "Директор" },
					},
				});
				xml = st.generatedXml;
				return null;
			};
			renderToStaticMarkup(React.createElement(Probe));
			return xml;
		};

		const xmlWithoutTaxCode = renderXml();
		assert.equal(xmlWithoutTaxCode.includes("779901001_7799_"), false, "Must NOT fabricate IFNS code 7799 from INN 7799123456");

		const xmlWithTaxCode = renderXml("6314");
		assert.ok(xmlWithTaxCode.includes("779901001_6314_"), `Expected explicit taxOfficeCode 6314 in XML header, got: ${xmlWithTaxCode.slice(0, 200)}`);
	});

	it("5. useSanpinRegistersLogic reports draft saves honestly on autofill-shift and autofill-month", async () => {
		const toasts: ToastPayload[] = [];
		const offToast = onClinicEvent("toast:show", (payload) => toasts.push(payload));
		let captured: ReturnType<typeof useSanpinRegistersLogic> | null = null;
		const Harness: React.FC = () => {
			captured = useSanpinRegistersLogic(null, null);
			return null;
		};
		renderToStaticMarkup(React.createElement(Harness));
		assert.ok(captured);
		const logic: ReturnType<typeof useSanpinRegistersLogic> = captured;

		try {
			globalThis.fetch = async () =>
				new Response(JSON.stringify({ success: true }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});

			await logic.handleAutofillShift();
			assert.ok(toasts.at(-1)?.text.includes("Черновик смены"), `Unexpected shift toast: ${toasts.at(-1)?.text}`);
			assert.equal(toasts.at(-1)?.text.includes("зафиксирована в журнале"), false);

			await logic.handleAutofillByPeriod("month");
			assert.ok(toasts.at(-1)?.text.includes("Черновики журналов"), `Unexpected month toast: ${toasts.at(-1)?.text}`);
			assert.equal(toasts.at(-1)?.text.includes("зафиксированы в базе данных"), false);
		} finally {
			offToast();
		}
	});
});
