import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { persistShiftSanpinAutoClose } from "../shiftCloser/shiftSanpinPersistence.js";
import { executeShiftSanpinAutoClose } from "../shiftCloser/shiftAutoCloseEngine.js";
import { mapRawBactericidalData, mapRawCleaningAndTemp } from "../sanpinConsolidatedSecondaryMappers.js";
import { loadSavedClinicAutoclaves } from "../sanpinCatalogData.js";

describe("SanPiN persistence honesty, secondary mappers strict parsing & autoclaves zero fake serials", () => {
	it("persistShiftSanpinAutoClose returns success:false on 401/403/500/network error instead of lying", async () => {
		const shift = executeShiftSanpinAutoClose({ date: "2026-12-31", visitsCount: 2 });
		const toasts: Array<{ msg: string; type: string }> = [];

		for (const status of [401, 403, 500]) {
			const res = await persistShiftSanpinAutoClose(shift, {
				fetchFn: async () => new Response("fail", { status }),
				onToast: (msg, type) => toasts.push({ msg, type }),
			});
			assert.equal(res.success, false, `HTTP ${status} must return success:false`);
			assert.equal(res.persistedOnline, false);
			assert.ok(res.messageRu.includes("Черновик остался в браузере"));
		}

		const netRes = await persistShiftSanpinAutoClose(shift, {
			fetchFn: async () => {
				throw new Error("ECONNREFUSED");
			},
			onToast: (msg, type) => toasts.push({ msg, type }),
		});
		assert.equal(netRes.success, false);
		assert.equal(netRes.persistedOnline, false);

		const okRes = await persistShiftSanpinAutoClose(shift, {
			fetchFn: async () => new Response(JSON.stringify({ messageRu: "Сохранено" }), { status: 200 }),
		});
		assert.equal(okRes.success, true);
		assert.equal(okRes.persistedOnline, true);
		assert.ok(toasts.length >= 4);
	});

	it("secondary mappers drop phantom Pozis/Дезар-Кронт/TUV 30W/32.5/true defaults and parse strictly", () => {
		const bac = mapRawBactericidalData(
			[
				{
					id: "eq-1",
					roomName: "Каб. 1",
					deviceBrand: "Brand X",
					serialNumber: "REAL-1",
					roomVolumeM3: "bad",
					lampCount: "",
					maxLampHours: "NaN",
					remainingLampPercent: null,
				},
			],
			[{ id: "log-1", equipmentId: "eq-1", date: "2026-12-31", durationMinutes: "abc" }],
			{},
		);
		assert.equal(bac.bactericidalEquipments[0]?.roomVolumeM3, 0);
		assert.equal(bac.bactericidalEquipments[0]?.lampType, "");
		assert.equal(bac.bactericidalEquipments[0]?.lampCount, 0);
		assert.equal(bac.bactericidalEquipments[0]?.maxLampHours, 0);
		assert.equal(bac.bactericidalEquipments[0]?.remainingLampPercent, 0);
		assert.equal(bac.bactericidalSessions[0]?.deviceBrand, "");
		assert.equal(bac.bactericidalSessions[0]?.roomName, "");
		assert.equal(bac.bactericidalSessions[0]?.durationMinutes, 0);

		const secondary = mapRawCleaningAndTemp(
			[
				{
					roomName: "Каб. 1",
					scheduledDate: "2026-12-31",
					actualDateTime: "2026-12-31T10:00:00Z",
					disinfectantName: "Аламинол",
					treatedAreaM2: "invalid",
					solutionConcentrationPercent: "",
					exposureTimeMinutes: null,
					uvIrradiationMinutes: undefined,
					ventilationMinutes: "bad",
				},
			],
			[
				{
					measurementDate: "2026-12-31",
					temperatureCelsius: "invalid",
					targetTempMin: "",
					targetTempMax: null,
					isWithinNorm: null,
				},
			],
		);
		assert.equal(secondary.generalCleanings[0]?.treatedAreaM2, 0);
		assert.equal(secondary.generalCleanings[0]?.solutionConcentrationPercent, 0);
		assert.equal(secondary.generalCleanings[0]?.exposureTimeMinutes, 0);
		assert.equal(secondary.generalCleanings[0]?.uvIrradiationMinutes, 0);
		assert.equal(secondary.generalCleanings[0]?.ventilationMinutes, 0);
		assert.equal(secondary.generalCleanings[0]?.activeIngredient, "");
		assert.equal(secondary.temperatureLogs[0]?.equipmentName, "");
		assert.equal(secondary.temperatureLogs[0]?.meterDeviceName, "");
		assert.equal(secondary.temperatureLogs[0]?.temperatureCelsius, 0);
		assert.equal(secondary.temperatureLogs[0]?.targetTempMinCelsius, 0);
		assert.equal(secondary.temperatureLogs[0]?.targetTempMaxCelsius, 0);
		assert.equal(secondary.temperatureLogs[0]?.isWithinNorm, false);
	});

	it("loadSavedClinicAutoclaves omits fake serial numbers SN-MEL-88412 and SN-EUR-99824", () => {
		const autoclaves = loadSavedClinicAutoclaves();
		assert.ok(autoclaves.length > 0);
		for (const device of autoclaves) {
			assert.equal(device.serialNumber, "");
		}
		assert.equal(JSON.stringify(autoclaves).includes("SN-MEL-88412"), false);
		assert.equal(JSON.stringify(autoclaves).includes("SN-EUR-99824"), false);
	});
});
