import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	getAlveolarRidgeMeasurement,
	buildAlveolarRidgeSoapProtocol,
	exportAlveolarRidgeToEmr,
	measureAlveolarRidgeFromVolume,
} from "../alveolarRidgeMorphometry.js";
import type { CbctVoxelVolume } from "../cbctMprMath.js";

function createTestVolume(fillHu: number): CbctVoxelVolume {
	const dimX = 64;
	const dimY = 64;
	const dimZ = 40;
	const data = new Int16Array(dimX * dimY * dimZ);
	data.fill(fillHu);

	return {
		id: `test-morphometry-volume-${fillHu}`,
		dimensions: { width: dimX, height: dimY, depth: dimZ },
		spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
		originMm: {
			x: -(dimX * 0.5) / 2,
			y: -(dimY * 0.5) / 2,
			z: -(dimZ * 0.5) / 2,
		},
		physicalSizeMm: { x: dimX * 0.5, y: dimY * 0.5, z: dimZ * 0.5 },
		data,
		minHU: -1000,
		maxHU: 3000,
		isDisposed: false,
	};
}

describe("Domain 20/6: Alveolar Ridge Morphometry (MINE-10 Honest Geometry)", () => {
	it("returns null dimensions and isMeasured=false when no CBCT volume is provided", () => {
		for (const tooth of [26, 27] as const) {
			const measurement = getAlveolarRidgeMeasurement(tooth);
			assert.equal(measurement.toothFdi, tooth);
			assert.equal(measurement.isMeasured, false);
			assert.equal(measurement.crestHeightH_Mm, null);
			assert.equal(measurement.crestWidthW2_Mm, null);
			assert.equal(measurement.basalWidthW6_Mm, null);
			assert.equal(measurement.mischBoneClass, null);
			assert.equal(measurement.meanHU, null);
			assert.equal(measurement.caliperData, null);
			assert.equal("sinusLiftRecommendation" in measurement, false);
		}
	});

	it("returns isMeasured=false and null dimensions for an empty air volume (-1000 HU)", () => {
		const airVolume = createTestVolume(-1000);
		const result = measureAlveolarRidgeFromVolume(airVolume, 26);

		assert.equal(result.toothFdi, 26);
		assert.equal(result.isMeasured, false);
		assert.equal(result.crestHeightH_Mm, null);
		assert.equal(result.crestWidthW2_Mm, null);
		assert.equal(result.basalWidthW6_Mm, null);
	});

	it("computes positive geometry and preserves true D2 bone class from real 950 HU voxel data", () => {
		const boneVolume = createTestVolume(950);
		const result = measureAlveolarRidgeFromVolume(boneVolume, 26);

		assert.equal(result.toothFdi, 26);
		assert.equal(result.isMeasured, true);
		assert.ok(result.crestHeightH_Mm !== null && result.crestHeightH_Mm > 0);
		assert.ok(result.crestWidthW2_Mm !== null && result.crestWidthW2_Mm > 0);
		assert.ok(result.basalWidthW6_Mm !== null && result.basalWidthW6_Mm > 0);
		assert.equal(result.mischBoneClass, "D2");
		assert.equal(result.meanHU, 950);
		assert.ok(result.caliperData !== null && result.caliperData.id.includes("caliper-tooth-26"));
	});

	it("builds objective SOAP protocol without hardcoded reference numbers or surgical/drug prescriptions", () => {
		const unmeasured = getAlveolarRidgeMeasurement(26);
		const soap = buildAlveolarRidgeSoapProtocol(unmeasured, "Тестовый Пациент");

		assert.equal(soap.diagnosisIcd10, "K08.1");
		assert.equal(soap.diagnosisTooth, "26");
		assert.ok(soap.statusLocalis.includes("КЛКТ-морфометрия"));
		assert.ok(soap.statusLocalis.includes("Тестовый Пациент"));
		assert.ok(soap.statusLocalis.includes("не измерялась (—)"));

		for (const forbidden of ["Саммерса", "Tatum", "Амоксиклав", "синус-лифтинг", "ксеноматериал", "5.8 мм"]) {
			assert.equal(soap.statusLocalis.includes(forbidden), false);
			assert.equal(soap.treatmentDescription.includes(forbidden), false);
		}
	});

	it("exports measured morphometry to EMR callback cleanly", () => {
		const measurement = measureAlveolarRidgeFromVolume(createTestVolume(500), 26);
		let exportedDiary = "";

		exportAlveolarRidgeToEmr(measurement, "Тестовый Пациент", (text) => {
			exportedDiary = text;
		});

		assert.ok(exportedDiary.includes("КЛКТ-морфометрия"));
		assert.ok(exportedDiary.includes("Тестовый Пациент"));
		assert.equal(exportedDiary.includes("Амоксиклав"), false);
	});
});
