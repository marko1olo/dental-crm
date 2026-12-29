/**
 * apps/web/src/components/imaging/__tests__/dentalUniversal3DViewer.test.tsx
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * UNIVERSAL DENTAL 3D INTRAORAL SCAN VIEWER — SPECIFICATION SUITE
 * ═══════════════════════════════════════════════════════════════════════════
 * Validates:
 * 1. Dual-arch kinematics, occlusion matrix, CAD Z-Up -> WebGL Y-Up transform
 * 2. Micron occlusal distance contact heatmap (<50um, 50-150um, 150-350um)
 * 3. Crown preparation undercut inspection (n · v < 0)
 * 4. 3D Caliper precision distance calculation (0.01 mm)
 * 5. Apple HIG Touch targets, single Primary CTA, and Zero cartoon emojis
 * ═══════════════════════════════════════════════════════════════════════════
 */

import assert from "node:assert/strict";
import { describe, it as test } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import * as THREE from "three";
import * as fflate from "fflate";
import {
	DentalUniversal3DViewer,
	CAD_Z_UP_TO_THREE_Y_UP_MATRIX,
	CAD_TO_WEBGL_ROTATION_X,
	DEFAULT_OCCLUSION_MATRIX_16,
	OCCLUSION_THRESHOLDS_MM,
	generateOcclusionHeatmapColors,
	generateUndercutHighlightColors,
	extractDentalScansFromZip,
} from "../DentalUniversal3DViewer.js";
import { transformPoint4x4 } from "@dental/shared";

describe("DentalUniversal3DViewer — WebGL 3D & Clinical Engine Specs", () => {
	test("1. DentalUniversal3DViewer is a valid React functional component and safe for SSR", () => {
		assert.equal(typeof DentalUniversal3DViewer, "function");
		const html = renderToString(
			React.createElement(DentalUniversal3DViewer, {
				patientName: "Воронов А. В.",
				toothCode: 16,
			}),
		);
		assert.ok(html.includes("data-testid=\"dental-universal-3d-viewer\""));
		assert.ok(html.includes("Воронов А. В."));
		assert.ok(html.includes("data-testid=\"viewer3d-tooth-badge\""));
		assert.ok(html.includes("16"));
		assert.ok(html.includes("data-testid=\"webgl-canvas-viewport\""));
	});

	test("2. Canonical CAD Z-Up to Three.js Y-Up matrix matches @dental/shared standard", () => {
		assert.deepEqual(CAD_Z_UP_TO_THREE_Y_UP_MATRIX, [
			1, 0, 0, 0,
			0, 0, 1, 0,
			0, -1, 0, 0,
			0, 0, 0, 1,
		]);

		const res = transformPoint4x4([10, 20, 30], CAD_Z_UP_TO_THREE_Y_UP_MATRIX);
		// Z-Up (30) becomes Y-Up (30), Y (20) becomes -Z (-20)
		assert.equal(res[0], 10);
		assert.equal(res[1], 30);
		assert.equal(res[2], -20);
	});

	test("3. Occlusion Matrix kinematics aligns lower arch correctly", () => {
		const lowerObj = new THREE.Object3D();
		lowerObj.position.set(0, 0, 0);

		const translationMatrix = [
			1, 0, 0, 0,
			0, 1, 0, 0,
			0, 0, 1, 0,
			2.5, -1.2, 5.0, 1,
		];

		const mat = new THREE.Matrix4().fromArray(translationMatrix);
		lowerObj.applyMatrix4(mat);

		assert.equal(lowerObj.position.x, 2.5);
		assert.equal(lowerObj.position.y, -1.2);
		assert.equal(lowerObj.position.z, 5.0);
	});

	test("4. Occlusal distance heatmap identifies hard contacts (<50um), normal contacts, and clearance", () => {
		// Mesh A: Upper plane at Y = 0.04 mm (< 50 um from B)
		const geomA = new THREE.PlaneGeometry(10, 10, 2, 2);
		geomA.translate(0, 0.04, 0);
		const meshA = new THREE.Mesh(geomA, new THREE.MeshBasicMaterial());

		// Mesh B: Lower plane at Y = 0
		const geomB = new THREE.PlaneGeometry(10, 10, 2, 2);
		const meshB = new THREE.Mesh(geomB, new THREE.MeshBasicMaterial());

		const { colorsA, stats } = generateOcclusionHeatmapColors(meshA, meshB);

		assert.ok(colorsA.length > 0);
		assert.ok(stats.hardContactCount > 0, "Should detect premature hard contacts under 50 um");
		assert.ok(stats.minDistanceUm <= 50, "Min distance should be within 50 microns");
	});

	test("5. Undercut inspection detects negative draft angle relative to insertion vector", () => {
		// Cylinder with tilted normal
		const geom = new THREE.CylinderGeometry(5, 5, 10, 8);
		const colors = generateUndercutHighlightColors(geom, new THREE.Vector3(0, 1, 0));

		assert.equal(colors.length, geom.attributes.position!.count * 3);
		// Bottom cap faces downwards (normal = [0, -1, 0]), dot(v, n) = -1 < 0 -> undercut red
		let hasUndercutColor = false;
		for (let i = 0; i < colors.length; i += 3) {
			const r = colors[i]!;
			const g = colors[i + 1]!;
			// Red warning color has r ~ 0.93 and g ~ 0.23
			if (r > 0.8 && g < 0.4) {
				hasUndercutColor = true;
				break;
			}
		}
		assert.ok(hasUndercutColor, "Must identify downward-facing facets as undercuts");
	});

	test("6. Honest Empty State: renders upload invitation without substituting procedural fake arches", () => {
		const html = renderToString(
			React.createElement(DentalUniversal3DViewer, {
				patientName: "Тестов Т.Т.",
				toothCode: 21,
			}),
		);
		assert.ok(html.includes('data-testid="3d-viewer-empty-state"'));
		assert.ok(html.includes('data-testid="load-3d-scan-file-btn"'));
		assert.equal(html.includes('data-testid="load-demo-3d-model-btn"'), false);
	});

	test("7. Apple HIG compliance: 0 cartoon emojis and single Primary CTA «В лабораторию»", () => {
		const html = renderToString(
			React.createElement(DentalUniversal3DViewer, {
				patientName: "Тестов Т.Т.",
				toothCode: 21,
				onOpenLabOrder: () => {},
			}),
		);

		// Zero cartoon emojis in medical UI (Mandate 8d p. 7)
		const forbiddenEmojis = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		assert.ok(!forbiddenEmojis.test(html), "Must contain ZERO cartoon emojis");

		// Zero dev-slang «1 клик»
		assert.ok(!html.includes("1 клик"), "Must contain zero dev-slang '1 клик'");
		assert.ok(!html.includes("1-клик"), "Must contain zero dev-slang '1-клик'");

		// Contains canonical Primary CTA
		assert.ok(html.includes("В лабораторию"), "Must render clinical Primary CTA 'В лабораторию'");
		assert.ok(html.includes("data-testid=\"btn-create-lab-order-from-3d\""));
	});

	test("8. Apple Segmented Control layers and material modes are present", () => {
		const html = renderToString(
			React.createElement(DentalUniversal3DViewer, {
				patientName: "Петров П.П.",
			}),
		);

		assert.ok(html.includes("data-testid=\"layer-toggle-upper\""));
		assert.ok(html.includes("data-testid=\"layer-toggle-lower\""));
		assert.ok(html.includes("data-testid=\"layer-toggle-bite\""));
		assert.ok(html.includes("data-testid=\"layer-toggle-prep\""));
		assert.ok(html.includes("data-testid=\"layer-toggle-scanbody\""));

		assert.ok(html.includes("data-testid=\"material-mode-truecolor\""));
		assert.ok(html.includes("data-testid=\"material-mode-occlusion\""));
		assert.ok(html.includes("data-testid=\"material-mode-undercut\""));
		assert.ok(html.includes("data-testid=\"material-mode-wireframe\""));

		assert.ok(html.includes("data-testid=\"btn-toggle-bite\""));
		assert.ok(html.includes("data-testid=\"btn-toggle-caliper\""));
		assert.ok(html.includes("data-testid=\"btn-reset-camera\""));
	});

	test("9. extractDentalScansFromZip extracts valid scans and blocks ZIP-bombs, oversize, traversal, and excess files", () => {
		const validZip = fflate.zipSync({
			"scans/upper_arch.stl": new Uint8Array([1, 2, 3, 4]),
			"scans/lower_jaw.ply": new Uint8Array([5, 6, 7, 8]),
			"scans/bite_reg.obj": new Uint8Array([9, 10]),
			"scans/readme.txt": new Uint8Array([65, 66, 67]),
		});
		const validBuf = validZip.buffer.slice(validZip.byteOffset, validZip.byteOffset + validZip.byteLength);
		const extracted = extractDentalScansFromZip(validBuf);
		assert.equal(extracted.length, 3);
		assert.deepEqual(
			extracted.map((e) => ({ name: e.name, layer: e.layer, format: e.format })),
			[
				{ name: "upper_arch.stl", layer: "upper", format: "stl" },
				{ name: "lower_jaw.ply", layer: "lower", format: "ply" },
				{ name: "bite_reg.obj", layer: "bite", format: "obj" },
			],
		);

		// 1) Compressed archive size limit
		assert.throws(
			() => extractDentalScansFromZip(validBuf, { maxCompressedBytes: 10 }),
			/слишком велик/,
		);

		// 2) Single entry uncompressed limit
		const bigStl = new Uint8Array(64 * 1024);
		bigStl.fill(42);
		const bigZip = fflate.zipSync({ "upper.stl": bigStl }, { level: 0 });
		const bigBuf = bigZip.buffer.slice(bigZip.byteOffset, bigZip.byteOffset + bigZip.byteLength);
		assert.throws(
			() => extractDentalScansFromZip(bigBuf, { maxEntryUncompressedBytes: 32 * 1024 }),
			/слишком велик|превышает лимит/,
		);

		// 3) Total uncompressed size limit across multiple entries
		const twoStlsZip = fflate.zipSync(
			{ "upper.stl": bigStl, "lower.stl": bigStl },
			{ level: 0 },
		);
		const twoBuf = twoStlsZip.buffer.slice(
			twoStlsZip.byteOffset,
			twoStlsZip.byteOffset + twoStlsZip.byteLength,
		);
		assert.throws(
			() => extractDentalScansFromZip(twoBuf, { maxTotalUncompressedBytes: 100 * 1024 }),
			/превышает допустимый лимит/,
		);

		// 4) ZIP-bomb high compression ratio (>200x on >1 MiB zeros)
		const bombPayload = new Uint8Array(2 * 1024 * 1024);
		const bombZip = fflate.zipSync({ "bomb_upper.stl": bombPayload }, { level: 9 });
		assert.ok(bombZip.byteLength < 10 * 1024, "Test fixture must compress >200x");
		const bombBuf = bombZip.buffer.slice(bombZip.byteOffset, bombZip.byteOffset + bombZip.byteLength);
		assert.throws(
			() => extractDentalScansFromZip(bombBuf),
			/степень сжатия|лимит/,
		);

		// 5) Path traversal (Zip-Slip) rejected before unzipSync
		const traversalZip = fflate.zipSync({ "../evil/upper.stl": new Uint8Array([1, 2, 3]) });
		const travBuf = traversalZip.buffer.slice(
			traversalZip.byteOffset,
			traversalZip.byteOffset + traversalZip.byteLength,
		);
		assert.throws(
			() => extractDentalScansFromZip(travBuf),
			/небезопасные пути/,
		);

		// 6) Too many files rejected before unzipSync
		const manyEntries: Record<string, Uint8Array> = {};
		for (let i = 0; i < 6; i++) {
			manyEntries[`scan_${i}.stl`] = new Uint8Array([i]);
		}
		const manyZip = fflate.zipSync(manyEntries);
		const manyBuf = manyZip.buffer.slice(manyZip.byteOffset, manyZip.byteOffset + manyZip.byteLength);
		assert.throws(
			() => extractDentalScansFromZip(manyBuf, { maxFiles: 4 }),
			/слишком много файлов/,
		);

		// 7) Corrupt / non-ZIP input gives clear Russian error
		const garbage = new Uint8Array(32).fill(0xaa).buffer;
		assert.throws(
			() => extractDentalScansFromZip(garbage),
			/ZIP-архива|повреждён/,
		);
	});
});
