import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SETTINGS_BY_KEY } from "@dental/shared/settings";
import {
	DICOM_PG18_SETTING_KEYS,
	buildDicomServerSettingsEntries,
	resolveDicomEndpointFromConfig,
} from "../SettingsSourcesTab";
import {
	DicomServerConfigPanel,
	buildDicomServerSavePayload,
	evaluatePacsPingOutcome,
	formatInitialDicomPort,
	parseDicomPortInput,
	resolveInitialPacsStatus,
} from "../sources/dicomCapability/DicomServerConfigPanel";
import { resolveDicomBridgeEndpointUrl } from "../sources/dicomCapability/DicomOhifBridgePanel";

describe("MINE-18: SettingsSourcesTab PG18 clinic_settings_v2 DICOMweb persistence", () => {
	it("1. Registers all 4 DICOMweb/PACS keys in canonical @dental/shared SETTINGS_REGISTRY with instant_optimistic PG18 saveMode", () => {
		for (const key of Object.values(DICOM_PG18_SETTING_KEYS)) {
			const def = SETTINGS_BY_KEY.get(key);
			assert.ok(def, `Missing setting definition in SETTINGS_BY_KEY for ${key}`);
			assert.equal(def.saveMode, "instant_optimistic");
			assert.ok(def.allowedScopes.includes("workstation"));
			assert.ok(def.allowedScopes.includes("org"));
		}
	});

	it("2. Builds Zod-valid PG18 batch entries from DicomServerConfigPanel save payload without localStorage", () => {
		const entries = buildDicomServerSettingsEntries({
			host: "192.168.10.42",
			port: 4242,
			aeTitle: "CLINIC_ORTHANC",
			endpointUrl: "http://192.168.10.42:8042/dicom-web",
		});
		const map = new Map(entries);
		assert.equal(
			map.get(DICOM_PG18_SETTING_KEYS.endpoint),
			"http://192.168.10.42:8042/dicom-web",
		);
		assert.equal(map.get(DICOM_PG18_SETTING_KEYS.host), "192.168.10.42");
		assert.equal(map.get(DICOM_PG18_SETTING_KEYS.port), 4242);
		assert.equal(map.get(DICOM_PG18_SETTING_KEYS.aeTitle), "CLINIC_ORTHANC");

		for (const [key, value] of entries) {
			const def = SETTINGS_BY_KEY.get(key);
			assert.ok(def);
			const parsed = def.schema.safeParse(value);
			assert.equal(parsed.success, true, `Value for ${key} must satisfy Zod schema`);
		}

		// Fallback endpoint construction when endpointUrl is omitted
		const derived = resolveDicomEndpointFromConfig({
			host: "10.0.0.5",
			port: 8042,
			aeTitle: "PACS_A",
		});
		assert.equal(derived, "http://10.0.0.5:8042/dicom-web");

		// Must NOT silently invent 127.0.0.1 when host and endpointUrl are blank
		const emptyDerived = resolveDicomEndpointFromConfig({
			host: "   ",
			port: 8042,
			aeTitle: "PACS_A",
		});
		assert.equal(emptyDerived, "");

		// Must NOT invent port 8042 when port is invalid
		assert.equal(
			resolveDicomEndpointFromConfig({
				host: "10.0.0.5",
				port: 0,
				aeTitle: "PACS_A",
			}),
			"",
		);
		assert.equal(
			resolveDicomEndpointFromConfig({
				host: "10.0.0.5",
				port: 70000,
				aeTitle: "PACS_A",
			}),
			"",
		);
		assert.equal(
			resolveDicomBridgeEndpointUrl({
				host: "10.0.0.5",
				port: 0,
			}),
			"",
			"DicomOhifBridgePanel must never resurrect port 8042 when port is empty/zero",
		);
		assert.equal(
			resolveDicomBridgeEndpointUrl({
				host: "10.0.0.5",
				port: undefined,
			}),
			"",
			"DicomOhifBridgePanel must never resurrect port 8042 when port is omitted",
		);
		assert.equal(
			resolveDicomBridgeEndpointUrl({
				host: "10.0.0.5",
				port: 4242,
			}),
			"http://10.0.0.5:4242/dicom-web",
		);

		// Clearing AE title and port must persist "" / null and must NEVER resurrect "DENTE_PACS" or 4242
		const clearedMap = new Map(
			buildDicomServerSettingsEntries({
				host: "",
				port: null,
				aeTitle: "   ",
				endpointUrl: "",
			}),
		);
		assert.equal(clearedMap.get(DICOM_PG18_SETTING_KEYS.endpoint), "");
		assert.equal(clearedMap.get(DICOM_PG18_SETTING_KEYS.host), "");
		assert.equal(clearedMap.get(DICOM_PG18_SETTING_KEYS.port), null);
		assert.equal(clearedMap.get(DICOM_PG18_SETTING_KEYS.aeTitle), "");

		const omittedPortMap = new Map(
			buildDicomServerSettingsEntries({
				host: "10.0.0.5",
				aeTitle: "",
				endpointUrl: "",
			}),
		);
		assert.equal(omittedPortMap.get(DICOM_PG18_SETTING_KEYS.port), null);
		assert.equal(omittedPortMap.get(DICOM_PG18_SETTING_KEYS.endpoint), "");

		const portDef = SETTINGS_BY_KEY.get(DICOM_PG18_SETTING_KEYS.port);
		assert.ok(portDef);
		assert.equal(portDef.defaultValue, null);
		assert.equal(portDef.schema.safeParse(null).success, true);
		assert.equal(portDef.schema.safeParse(4242).success, true);
		assert.equal(portDef.schema.safeParse(0).success, false);
		assert.equal(portDef.schema.safeParse(65536).success, false);

		assert.equal(parseDicomPortInput(""), undefined);
		assert.equal(parseDicomPortInput("   "), undefined);
		assert.equal(parseDicomPortInput("4242abc"), undefined);
		assert.equal(parseDicomPortInput("0"), undefined);
		assert.equal(parseDicomPortInput("70000"), undefined);
		assert.equal(parseDicomPortInput("11112"), 11112);
		assert.equal(formatInitialDicomPort(undefined), "");
		assert.equal(formatInitialDicomPort(null), "");
		assert.equal(formatInitialDicomPort(0), "");
		assert.equal(formatInitialDicomPort(8042), "8042");

		const emptyPortSave = buildDicomServerSavePayload({
			host: "10.0.0.5",
			portText: "   ",
			aeTitle: "PACS_A",
			endpointUrl: "",
		});
		assert.equal(emptyPortSave.ok, true);
		if (emptyPortSave.ok) {
			assert.equal("port" in emptyPortSave.payload, false);
		}
		const invalidPortSave = buildDicomServerSavePayload({
			host: "10.0.0.5",
			portText: "70000",
			aeTitle: "PACS_A",
			endpointUrl: "",
		});
		assert.equal(invalidPortSave.ok, false);
	});

	it("3. DicomServerConfigPanel mounts unverified/unconfigured without false green connected status or 127.0.0.1 / 4242 default value", () => {
		const emptyHtml = renderToStaticMarkup(createElement(DicomServerConfigPanel));
		assert.ok(emptyHtml.includes("Не настроен"), "Empty panel must report Не настроен");
		assert.equal(emptyHtml.includes("подключён"), false, "Must never claim connected on mount");
		assert.equal(emptyHtml.includes("127.0.0.1:8042"), false, "Must not bake localhost PACS as default value");
		assert.equal(emptyHtml.includes('value="4242"'), false, "Empty panel must not silently fill port value=4242");
		assert.ok(emptyHtml.includes('placeholder="4242"'), "Port hint belongs strictly in placeholder");
		assert.ok(emptyHtml.includes('data-pacs-status="idle"'));

		const configuredHtml = renderToStaticMarkup(
			createElement(DicomServerConfigPanel, {
				initialHost: "192.168.10.42",
				initialEndpointUrl: "http://192.168.10.42:8042/dicom-web",
				initialAeTitle: "CLINIC_PACS",
			}),
		);
		assert.ok(configuredHtml.includes("Не проверен"), "Configured but unpinged panel must show Не проверен");
		assert.equal(configuredHtml.includes("подключён"), false, "Must not claim connected before real ping");
		assert.equal(configuredHtml.includes("Подключён:"), false);

		assert.equal(resolveInitialPacsStatus("", "").message.includes("Не настроен"), true);
		assert.equal(resolveInitialPacsStatus("http://pacs.local:8042/dicom-web", "").message.includes("Не проверен"), true);
	});

	it("4. evaluatePacsPingOutcome rejects HTTP 200 { ok: false } and never invents 12 ms latency", () => {
		const unreachable = evaluatePacsPingOutcome(
			{
				ok: true,
				data: {
					ok: false,
					status: "unreachable",
					message: "Узел PACS не ответил",
					latencyMs: 2500,
				},
			},
			"CLINIC_PACS",
			"http://192.168.10.42:8042/dicom-web",
		);
		assert.equal(unreachable.status, "error");
		assert.equal(unreachable.message, "Узел PACS не ответил");

		const readyNoLatency = evaluatePacsPingOutcome(
			{ ok: true, data: { ok: true, status: "ready" } },
			"CLINIC_PACS",
			"http://192.168.10.42:8042/dicom-web",
		);
		assert.equal(readyNoLatency.status, "connected");
		assert.equal(readyNoLatency.latencyMs, undefined);
		assert.equal(readyNoLatency.message.includes("12 мс"), false, "Must never fabricate 12 ms latency");

		const readyWithLatency = evaluatePacsPingOutcome(
			{ ok: true, data: { ok: true, status: "ready", latencyMs: 18.4 } },
			"CLINIC_PACS",
			"http://192.168.10.42:8042/dicom-web",
		);
		assert.equal(readyWithLatency.status, "connected");
		assert.equal(readyWithLatency.latencyMs, 18);
		assert.ok(readyWithLatency.message.includes("(18 мс)"));

		const httpFail = evaluatePacsPingOutcome(
			{ ok: false, data: null },
			"CLINIC_PACS",
			"http://192.168.10.42:8042/dicom-web",
		);
		assert.equal(httpFail.status, "error");
	});
});
