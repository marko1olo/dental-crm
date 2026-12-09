import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SETTINGS_BY_KEY } from "@dental/shared/settings";
import {
	DICOM_PG18_SETTING_KEYS,
	buildDicomServerSettingsEntries,
	resolveDicomEndpointFromConfig,
} from "../SettingsSourcesTab";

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
	});
});
