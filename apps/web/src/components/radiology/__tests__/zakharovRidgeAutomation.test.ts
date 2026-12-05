import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	getZakharovRidgeMeasurement,
	buildZakharov043SoapProtocol,
	exportZakharovRidgeTo043Emr,
} from "../zakharovRidgeAutomation.js";
import type { CbctVoxelVolume } from "../cbctMprMath.js";

function createDensityVolume(hu: number): CbctVoxelVolume {
	const dimX = 64;
	const dimY = 64;
	const dimZ = 40;
	const data = new Int16Array(dimX * dimY * dimZ);
	data.fill(hu);

	return {
		id: `zakharov-test-${hu}`,
		dimensions: { width: dimX, height: dimY, depth: dimZ },
		spacingMm: { x: 0.5, y: 0.5, z: 0.5 },
		originMm: { x: -16, y: -16, z: -10 },
		physicalSizeMm: { x: 32, y: 32, z: 20 },
		data,
		minHU: -1000,
		maxHU: 3000,
		isDisposed: false,
	};
}

describe("Zakharov Alveolar Ridge Automation (MINE-10 Honest Geometry)", () => {
	it("1. Returns null measurements when CBCT volume is absent", () => {
		const m26 = getZakharovRidgeMeasurement(26);
		const m27 = getZakharovRidgeMeasurement(27);

		assert.equal(m26.isMeasured, false);
		assert.equal(m26.crestHeightH_Mm, null);
		assert.equal(m26.crestWidthW2_Mm, null);
		assert.equal(m26.basalWidthW6_Mm, null);
		assert.equal(m27.isMeasured, false);
		assert.equal(m27.mischBoneClass, null);
	});

	it("2. Computes real volumetric geometry and preserves D1 bone class for 1300 HU", () => {
		const m26 = getZakharovRidgeMeasurement(26, createDensityVolume(1300));
		assert.equal(m26.toothFdi, 26);
		assert.equal(m26.isMeasured, true);
		assert.ok(m26.crestHeightH_Mm !== null && m26.crestHeightH_Mm > 0);
		assert.ok(m26.crestWidthW2_Mm !== null && m26.crestWidthW2_Mm > 0);
		assert.ok(m26.basalWidthW6_Mm !== null && m26.basalWidthW6_Mm > 0);
		assert.equal(m26.mischBoneClass, "D1");
		assert.equal(m26.meanHU, 1300);
	});

	it("3. Builds objective K08.1 protocol with real measurements and zero SaMD surgical/drug prescriptions", () => {
		const m26 = getZakharovRidgeMeasurement(26, createDensityVolume(450));
		const soap = buildZakharov043SoapProtocol(m26, "Захаров Иван Дмитриевич");

		assert.equal(soap.diagnosisIcd10, "K08.1");
		assert.equal(soap.diagnosisTooth, "26");
		assert.match(soap.statusLocalis, /H \(высота до кортикальной пластинки дна верхнечелюстного синуса\):/);
		assert.match(soap.statusLocalis, /W2 \(ширина гребня на 2 мм апикальнее вершины\):/);
		assert.match(soap.statusLocalis, /W6 \(базальная ширина гребня на 6 мм апикальнее вершины\):/);
		assert.match(soap.statusLocalis, /D3 \(средняя плотность: 450 HU\)/);
		assert.equal(/Саммерса|Tatum|Амоксиклав|ксеноматериал/.test(soap.treatmentDescription), false);
	});

	it("4. exportZakharovRidgeTo043Emr triggers callback cleanly", () => {
		let capturedText = "";
		const m27 = getZakharovRidgeMeasurement(27, createDensityVolume(380));
		exportZakharovRidgeTo043Emr(m27, "Захаров Иван Дмитриевич", (text) => {
			capturedText = text;
		});

		assert.ok(capturedText.length > 80);
		assert.match(capturedText, /КЛКТ-морфометрия/);
		assert.match(capturedText, /Протокол замеров для планирования врачом/);
	});
});
