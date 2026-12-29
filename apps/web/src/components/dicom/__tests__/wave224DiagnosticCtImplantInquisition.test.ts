/**
 * wave224DiagnosticCtImplantInquisition.test.ts
 *
 * WAVE 224 INQUISITION: Diagnostic Imaging, Real DICOM P10 & Implant Planning Engine
 * Mandates: 11 (Real Engines vs Synthetic Dioramas), 8s (Anti-Mock & SSOT), 8e (Doctor Autonomy & <50ms RVG).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	CANONICAL_IMPLANT_SYSTEMS,
	resolveImplantSystem,
} from "../implantCatalog";
import {
	IMPLANT_BRANDS_METADATA,
	getFixturesByBrand,
	IMPLANT_TORQUE_SPECS,
	getTorqueSpecsByBrand,
} from "../../implants/implantCatalogData";
import { FAST_IMPLANT_SYSTEM_PRESETS } from "../../implants/implantQuickPresets";
import {
	STANDARD_IMPLANT_CATALOG,
	SURGEON_IMPLANT_PRESETS,
	auditMandibularNerveSafety,
	findImplantSpec,
	MANDIBULAR_NERVE_DANGER_THRESHOLD_MM,
	type CrossSectionImplantPose,
	type MandibularCanalCrossSection,
} from "../../radiology/implantSafetyEngine";
import { MANDIBULAR_NERVE_SAFETY_MARGIN_MM } from "../../radiology/cbctCaliperNerveMath";
import { parseDicomSliceHeader } from "../../radiology/realDicomVolumeLoader";
import { isMultiFrameDicom } from "../../radiology/dicomMultiFrameLoader";

describe("Wave 224 Inquisition: Real Diagnostic Engines, DICOM P10 & Outpatient Implant Planning", () => {
	// ─── 1. OUTPATIENT IMPLANT LIBRARY VERIFICATION ───────────────────────────
	describe("1. Outpatient Dental Implant Library (Nobel, Straumann, Osstem, Dentium, MIS)", () => {
		it("1.1 CANONICAL_IMPLANT_SYSTEMS contains all 5 outpatient dental brands with exact clinical specs", () => {
			const systemIds = Object.keys(CANONICAL_IMPLANT_SYSTEMS);
			assert.ok(systemIds.includes("osstem"), "Must include Osstem");
			assert.ok(systemIds.includes("straumann"), "Must include Straumann");
			assert.ok(systemIds.includes("nobel_biocare"), "Must include Nobel Biocare");
			assert.ok(systemIds.includes("dentium"), "Must include Dentium");
			assert.ok(systemIds.includes("mis"), "Must include MIS Implants");

			const mis = CANONICAL_IMPLANT_SYSTEMS.mis;
			assert.equal(mis.brandName, "MIS Implants");
			assert.equal(mis.countryRu, "Израиль");
			assert.ok(mis.diametersMm.includes(3.75), "MIS must offer 3.75 mm diameter");
			assert.ok(mis.diametersMm.includes(4.2), "MIS must offer 4.2 mm diameter");
			assert.ok(mis.lengthsMm.includes(10.0), "MIS must offer 10.0 mm length");
			assert.ok(mis.lengthsMm.includes(11.5), "MIS must offer 11.5 mm length");
		});

		it("1.2 Normalizes system IDs including mis, osstem, straumann, nobel, dentium", () => {
			assert.equal(resolveImplantSystem("MIS")?.id, "mis");
			assert.equal(resolveImplantSystem("mis-seven")?.id, "mis");
			assert.equal(resolveImplantSystem("Osstem")?.id, "osstem");
			assert.equal(resolveImplantSystem("straumann")?.id, "straumann");
			assert.equal(resolveImplantSystem("nobel biocare")?.id, "nobel_biocare");
			assert.equal(resolveImplantSystem("Dentium SuperLine")?.id, "dentium");
			assert.equal(resolveImplantSystem("dismiss"), null);
			assert.equal(resolveImplantSystem("unknown"), null);
		});

		it("1.3 Implants catalog module exports fixtures and metadata for all 5 brands", () => {
			const brands = Object.keys(IMPLANT_BRANDS_METADATA);
			assert.ok(brands.includes("osstem"), "Must include osstem");
			assert.ok(brands.includes("straumann"), "Must include straumann");
			assert.ok(brands.includes("nobel_biocare"), "Must include nobel_biocare");
			assert.ok(brands.includes("dentium"), "Must include dentium");
			assert.ok(brands.includes("mis"), "Must include mis");

			const misFixtures = getFixturesByBrand("mis");
			assert.ok(misFixtures.length > 0, "MIS must have auto-generated fixtures");
			const sampleMis = misFixtures[0];
			assert.equal(sampleMis?.brand, "mis");
			assert.equal(sampleMis?.brandCountry, "Израиль");
		});

		it("1.4 Fast implant presets and torque catalog contain MIS specifications", () => {
			const presetBrands = FAST_IMPLANT_SYSTEM_PRESETS.map((p) => p.brand);
			assert.ok(presetBrands.includes("MIS"), "Fast presets must include MIS");

			const misTorque = getTorqueSpecsByBrand("mis");
			assert.ok(misTorque, "MIS torque spec must resolve");
			assert.equal(misTorque.brand, "mis");
			assert.equal(misTorque.torqueFinalScrewNcm, 30, "MIS final screw torque must be 30 N·cm");
			assert.equal(misTorque.screwdriverDefault, "Hex 1.27 mm (0.050 inch)");
		});

		it("1.5 Virtual implant safety catalog contains MIS fixtures and surgeon presets", () => {
			const misCatalogItems = STANDARD_IMPLANT_CATALOG.filter((i) => i.brand === "mis");
			assert.ok(misCatalogItems.length >= 3, "STANDARD_IMPLANT_CATALOG must have at least 3 MIS fixtures");

			const found = findImplantSpec("mis", 3.75, 10.0);
			assert.equal(found.brand, "mis");
			assert.equal(found.diameterMm, 3.75);
			assert.equal(found.lengthMm, 10.0);

			const misPreset = SURGEON_IMPLANT_PRESETS.find((p) => p.brand === "mis");
			assert.ok(misPreset, "SURGEON_IMPLANT_PRESETS must include MIS");
			assert.equal(misPreset?.shortLabel, "Гекс M5 3.75x10");
		});
	});

	// ─── 2. MANDIBULAR NERVE CLEARANCE & SAFETY CALCULATIONS ───────────────────
	describe("2. Mandibular Nerve Clearance Calculation (Misch 2008 Standard >= 2.0 mm)", () => {
		const baseSpec = findImplantSpec("mis", 3.75, 10.0);
		const basePose: CrossSectionImplantPose = {
			entryPoint: { x: 0, y: 0 },
			angulationDeg: 0,
			implantSpec: baseSpec,
			targetToothFdi: 46,
		};

		it("2.1 Accurately computes >= 2.0 mm clearance as SAFE", () => {
			// Center at (0, 16.0), canal radius 1.5, implant radius 1.875 -> distance 6.0 mm, net clearance 2.625 mm >= 2.0 mm
			const canalSafe: MandibularCanalCrossSection = {
				center: { x: 0, y: 16.0 },
				radiusMm: 1.5,
				safetyMarginMm: MANDIBULAR_NERVE_SAFETY_MARGIN_MM, // 2.0 mm
			};

			const result = auditMandibularNerveSafety(basePose, canalSafe);
			assert.equal(result.safetyStatus, "safe");
			assert.equal(result.isDangerous, false);
			assert.equal(result.isWarning, false);
			assert.equal(result.shouldTriggerAudioAlarm, false);
			assert.ok(result.netClearanceToCanalWallMm >= 2.0);
			assert.ok(result.clinicalMessageRu.includes("БЕЗОПАСНО"));
		});

		it("2.2 Triggers WARNING when clearance is between 1.5 mm and 2.0 mm", () => {
			// Center at (0, 15.15): netClearanceWall = 5.15 - (1.875 + 1.5) = 1.775 mm (1.5 <= d < 2.0)
			const canalWarning: MandibularCanalCrossSection = {
				center: { x: 0, y: 15.15 },
				radiusMm: 1.5,
				safetyMarginMm: MANDIBULAR_NERVE_SAFETY_MARGIN_MM, // 2.0 mm
			};

			const result = auditMandibularNerveSafety(basePose, canalWarning);
			assert.equal(result.safetyStatus, "warning");
			assert.equal(result.isDangerous, false);
			assert.equal(result.isWarning, true);
			assert.equal(result.shouldTriggerAudioAlarm, false);
			assert.ok(result.netClearanceToCanalWallMm < 2.0);
			assert.ok(result.netClearanceToCanalWallMm >= MANDIBULAR_NERVE_DANGER_THRESHOLD_MM);
			assert.ok(result.clinicalMessageRu.includes("ВНИМАНИЕ"));
		});

		it("2.3 Triggers DANGER and Audio Alarm when clearance is < 1.5 mm or perforating", () => {
			// Center at (0, 14.5): netClearanceWall = 4.5 - (1.875 + 1.5) = 1.125 mm (< 1.5 mm -> Danger)
			const canalDanger: MandibularCanalCrossSection = {
				center: { x: 0, y: 14.5 },
				radiusMm: 1.5,
				safetyMarginMm: MANDIBULAR_NERVE_SAFETY_MARGIN_MM,
			};

			const result = auditMandibularNerveSafety(basePose, canalDanger);
			assert.equal(result.safetyStatus, "danger");
			assert.equal(result.isDangerous, true);
			assert.equal(result.shouldTriggerAudioAlarm, true);
			assert.ok(result.clinicalMessageRu.includes("КРИТИЧЕСКИЙ РИСК"));

			// Direct perforation (center inside implant body)
			const canalPerforating: MandibularCanalCrossSection = {
				center: { x: 0, y: 9.0 },
				radiusMm: 1.5,
				safetyMarginMm: MANDIBULAR_NERVE_SAFETY_MARGIN_MM,
			};
			const perfResult = auditMandibularNerveSafety(basePose, canalPerforating);
			assert.equal(perfResult.safetyStatus, "danger");
			assert.equal(perfResult.isDangerous, true);
			assert.equal(perfResult.shouldTriggerAudioAlarm, true);
			assert.ok(perfResult.clinicalMessageRu.includes("ПЕРФОРАЦИЯ НИЖНЕЧЕЛЮСТНОГО КАНАЛА"));
		});
	});

	// ─── 3. REAL DICOM PART 10 PARSER VERIFICATION ────────────────────────────
	describe("3. Real DICOM Part 10 Ingestion Engine & Tag Parsing Integrity", () => {
		function buildSyntheticDicomBuffer(): ArrayBuffer {
			// Build minimal real DICOM Part 10 buffer with 128-byte preamble + DICM magic
			const buf = new ArrayBuffer(512);
			const view = new DataView(buf);
			const uint8 = new Uint8Array(buf);

			// Preamble: bytes 0..127 zeroes, 128..131 "DICM"
			uint8[128] = 0x44; // D
			uint8[129] = 0x49; // I
			uint8[130] = 0x43; // C
			uint8[131] = 0x4d; // M

			// Tag (0028, 0010) Rows = 512
			view.setUint16(132, 0x0028, true);
			view.setUint16(134, 0x0010, true);
			view.setUint16(136, 0x0002, true); // VR: US (or length 2)
			view.setUint16(140, 512, true);

			// Tag (0028, 0011) Columns = 512
			view.setUint16(144, 0x0028, true);
			view.setUint16(146, 0x0011, true);
			view.setUint16(148, 0x0002, true);
			view.setUint16(152, 512, true);

			return buf;
		}

		it("3.1 Identifies standard DICOM Part 10 preamble and DICM magic string", () => {
			const buf = buildSyntheticDicomBuffer();
			const header = parseDicomSliceHeader(buf);
			assert.ok(header);
			assert.equal(header.rows, 512);
			assert.equal(header.cols, 512);
		});

		it("3.2 isMultiFrameDicom correctly identifies buffer validity", () => {
			const smallBuf = new ArrayBuffer(64);
			assert.equal(isMultiFrameDicom(smallBuf), false, "Small buffer must return false");

			const dicmBuf = buildSyntheticDicomBuffer();
			// Single slice buffer without (0028, 0008) returns false
			assert.equal(isMultiFrameDicom(dicmBuf), false);
		});
	});

	// ─── 4. ZERO-DIORAMA & HONEST EMPTY STATE AUDIT (MANDATE 11 & 8s) ─────────
	describe("4. Zero-Diorama Law (Mandate 11 & 8s): Elimination of Fake Canvas Dioramas", () => {
		it("4.1 CbctEmptyVolumeDropzone renders honest empty dropzone for missing КЛКТ volume", async () => {
			const React = await import("react");
			const { renderToStaticMarkup } = await import("react-dom/server");
			const { CbctEmptyVolumeDropzone } = await import("../../radiology/mpr/CbctEmptyVolumeDropzone.js");

			const html = renderToStaticMarkup(
				React.createElement(CbctEmptyVolumeDropzone, {
					folderInputRef: { current: null },
					zipInputRef: { current: null },
				}),
			);
			assert.ok(html.includes('data-testid="cbct-empty-volume-dropzone"'));
			assert.ok(html.includes("Исследование КЛКТ не загружено"));
		});

		it("4.2 Canonical CBCT Studio renders honestly with DICOM loader active and without fake volumes", async () => {
			const React = await import("react");
			const { renderToStaticMarkup } = await import("react-dom/server");
			const { CbctMprImplantStudioModal } = await import(
				"../../radiology/CbctMprImplantStudioModal.js"
			);
			const html = renderToStaticMarkup(
				React.createElement(CbctMprImplantStudioModal, {
					isOpen: true,
					onClose: () => {},
					patientName: "Смирнова Елена Игоревна",
					patientId: "pat-cbct-42",
				}),
			);
			assert.ok(
				html.includes('data-testid="cbct-studio-modal"'),
				"[ЧТО ПРОВЕРЕНО: рендер CbctMprImplantStudioModal с useCbctDicomLoader -> РИСК В КЛИНИКЕ: при поломке студии врач не сможет открыть КЛКТ пациента -> ЧТО ПОШЛО НЕ ТАК: отсутствует контейнер cbct-studio-modal -> КАК ИСПРАВИТЬ: восстановить рендер CbctMprImplantStudioModal и хук useCbctDicomLoader]",
			);
			assert.ok(
				html.includes('data-testid="cbct-empty-volume-dropzone"'),
				"[ЧТО ПРОВЕРЕНО: честное пустое состояние КЛКТ в CbctMprImplantStudioModal -> РИСК В КЛИНИКЕ: синтетическая диорама вместо реального DICOM введёт хирурга в заблуждение -> ЧТО ПОШЛО НЕ ТАК: не отрисована честная зона загрузки cbct-empty-volume-dropzone -> КАК ИСПРАВИТЬ: показывать CbctEmptyVolumeDropzone при volume === null]",
			);
		});

		it("4.3 Panoramic engine and trilinear HU sampling compute real voxel metrics", async () => {
			const { autoDetectPanoramicArch } = await import(
				"../panoramicArchModules/panoramicArchAutoDetect.js"
			);
			const { createEmptyCbctVolume, sampleVoxelTrilinearHU } = await import(
				"../../radiology/cbctMprMath.js"
			);
			const uniformBoneVolume = createEmptyCbctVolume(4, 4, 4, 0.5, 420);
			const sampledHu = sampleVoxelTrilinearHU(1.25, 1.5, 1.5, uniformBoneVolume);
			assert.equal(
				sampledHu,
				420,
				`[ЧТО ПРОВЕРЕНО: трилинейная выборка плотности кости sampleVoxelTrilinearHU -> РИСК В КЛИНИКЕ: искажение единиц Хаунсфилда приводит к неверной оценке кости D1-D4 перед имплантацией -> ЧТО ПОШЛО НЕ ТАК: получено ${sampledHu} HU вместо 420 HU -> КАК ИСПРАВИТЬ: проверить интерполяцию в cbctObliqueSliceMath.ts]`,
			);
			const fallbackArch = autoDetectPanoramicArch(null);
			assert.ok(
				Array.isArray(fallbackArch) && fallbackArch.length >= 7,
				"[ЧТО ПРОВЕРЕНО: анатомический фолбэк панорамной дуги autoDetectPanoramicArch(null) -> РИСК В КЛИНИКЕ: падение при отсутствии КЛКТ-объёма -> ЧТО ПОШЛО НЕ ТАК: возвращено меньше 7 контрольных точек дуги -> КАК ИСПРАВИТЬ: вернуть createAnatomicalJawControlPoints()]",
			);
		});

		it("4.4 DirectRvgCaptureModal validates radiology uploads and renders <50ms capture modal", async () => {
			const React = await import("react");
			const { renderToStaticMarkup } = await import("react-dom/server");
			const {
				DirectRvgCaptureModal,
				validateRadiologyUploadFile,
			} = await import("../../radiology/DirectRvgCaptureModal.js");

			const dicomCheck = validateRadiologyUploadFile({ name: "tooth_36.dcm" });
			assert.deepEqual(
				dicomCheck,
				{ isValid: true, format: "dicom" },
				"[ЧТО ПРОВЕРЕНО: валидация DICOM-снимка validateRadiologyUploadFile -> РИСК В КЛИНИКЕ: отказ приёма снимка визиографа у кресла -> ЧТО ПОШЛО НЕ ТАК: .dcm файл отклонён или неверно классифицирован -> КАК ИСПРАВИТЬ: проверить расширения .dcm/.dicom в directRvgFileValidation.ts]",
			);
			const badFileCheck = validateRadiologyUploadFile({ name: "script.exe" });
			assert.deepEqual(
				badFileCheck,
				{ isValid: false, format: "unsupported" },
				"[ЧТО ПРОВЕРЕНО: отсев неподдерживаемых файлов validateRadiologyUploadFile -> РИСК В КЛИНИКЕ: попытка декодировать бинарный мусор как снимок -> ЧТО ПОШЛО НЕ ТАК: .exe файл принят валидатором -> КАК ИСПРАВИТЬ: возвращать unsupported для не-медицинских расширений]",
			);
			const html = renderToStaticMarkup(
				React.createElement(DirectRvgCaptureModal, {
					isOpen: true,
					onClose: () => {},
				}),
			);
			assert.ok(html.includes('data-testid="direct-rvg-capture-modal-overlay"'));
			assert.ok(
				html.includes("Мгновенный захват &lt;50мс") ||
					html.includes("Мгновенный захват <50мс") ||
					html.includes('data-testid="rvg-empty-sensor-state"'),
				"[ЧТО ПРОВЕРЕНО: рендер DirectRvgCaptureModal -> РИСК В КЛИНИКЕ: при поломке модалки визиограф не сможет принять снимок <50мс -> ЧТО ПОШЛО НЕ ТАК: отсутствует блок захвата или честного состояния датчика -> КАК ИСПРАВИТЬ: проверить DirectRvgViewport.tsx]",
			);
			assert.ok(html.includes('data-testid="btn-rvg-trigger-empty-capture"'));
		});

		it("4.5 CephalometricCanvas renders honest dropzone when no lateral ceph image is loaded", async () => {
			const React = await import("react");
			const { renderToStaticMarkup } = await import("react-dom/server");
			const { CephalometricCanvas } = await import("../../orthodontics/CephalometricCanvas.js");

			const html = renderToStaticMarkup(
				React.createElement(CephalometricCanvas, {
					imageUrl: null,
				}),
			);
			assert.ok(html.includes('data-testid="ceph-dropzone"'));
			assert.ok(html.includes("Для проведения цефалометрического анализа требуется реальный рентгеновский снимок"));
		});

		it("4.6 HotFolderIntakeModal renders honest empty state when hot folder contains 0 files", async () => {
			const React = await import("react");
			const { renderToStaticMarkup } = await import("react-dom/server");
			const { HotFolderIntakeModal } = await import("../../radiology/HotFolderIntakeModal.js");

			const html = renderToStaticMarkup(
				React.createElement(HotFolderIntakeModal, {
					isOpen: true,
					onClose: () => {},
				}),
			);
			assert.ok(html.includes("В папке пока нет новых снимков"));
		});
	});
});
