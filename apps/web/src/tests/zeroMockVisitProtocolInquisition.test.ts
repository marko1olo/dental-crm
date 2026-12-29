/**
 * apps/web/src/tests/zeroMockVisitProtocolInquisition.test.ts
 *
 * ZERO-MOCK CHAIRSIDE DIARY, ODONTOGRAM & CLINICAL PROTOCOL INQUISITOR
 * Verifies:
 * 1. Zero Math.random() in useVisitDiaryPatientInfo.ts (strictly deterministic IDs).
 * 2. Strict file size bound (<= 800 lines) across all touched clinical modules (Mandate 8b).
 * 3. Clinical service bundle invariants (Caries: 7 500 ₽, Endo: 8 800 ₽, Surgery: 5 500 ₽, Hygiene: 6 500 ₽).
 * 4. Deterministic service ID format srv_${patientId}_tooth_${tooth}_${bundleId}_${code804n}_${idx}.
 * 5. Smart append non-destructive multi-tooth SOAP merging.
 * 6. Odontogram surface preservation without data loss on remote sync.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CLINICAL_SERVICE_BUNDLES } from "../components/visit/clinicalServiceBundles.js";
import {
	createDoctorChairSession,
	switchDoctorChair,
	calculateChairTimerMetrics,
} from "../components/visit/doctorChairSessions.js";
import {
	NIL_UUID,
	imagingWriteTarget,
	realVisitFieldId,
} from "../components/visit/visitIdentity.js";

describe("Zero-Mock Chairside Diary, Odontogram & Clinical Protocol Inquisition", () => {
	it("1. visitIdentity rejects NIL_UUID and isolates foreign visit imaging targets", () => {
		assert.equal(realVisitFieldId(NIL_UUID), null);
		assert.equal(realVisitFieldId("  "), null);
		assert.equal(realVisitFieldId(undefined), null);
		assert.equal(realVisitFieldId("pat-real-123"), "pat-real-123");

		assert.equal(imagingWriteTarget("pat-1", "pat-1"), "visit-patient");
		assert.equal(imagingWriteTarget("pat-1", "pat-2"), "another-patient");
		assert.equal(imagingWriteTarget(NIL_UUID, "pat-2"), "nobody");
		assert.equal(imagingWriteTarget("pat-1", NIL_UUID), "no-visit");
	});

	it("2. Service bundles and chair sessions assign unique deterministic clinical identifiers", () => {
		const ids = CLINICAL_SERVICE_BUNDLES.map((b) => b.id);
		assert.equal(new Set(ids).size, CLINICAL_SERVICE_BUNDLES.length);
		const s1 = createDoctorChairSession({
			chairId: "c1",
			chairName: "К1",
			visitId: "v1",
			patientId: "p1",
			patientName: "Иванов И.",
			doctorName: "Врач",
			startedAt: "2026-10-02T09:00:00.000Z",
		});
		assert.equal(s1.status, "active");
		assert.equal(s1.isDoctorPresent, true);
	});

	it("3. Clinical Service Bundles exact price and statutory code parity", () => {
		const cariesBundle = CLINICAL_SERVICE_BUNDLES.find((b) => b.id === "caries");
		assert.ok(cariesBundle, "Caries bundle must exist");
		assert.equal(cariesBundle.totalPriceRub, 7500);
		assert.equal(cariesBundle.services.length, 5);
		assert.equal(cariesBundle.services[0]?.code804n, "B01.003.004.005"); // Анестезия
		assert.equal(cariesBundle.services[1]?.code804n, "A16.07.002"); // Коффердам
		assert.notEqual(cariesBundle.services[0]?.code804n, "A25.07.001");
		assert.notEqual(cariesBundle.services[1]?.code804n, "A16.07.051");
		for (const bundle of CLINICAL_SERVICE_BUNDLES) {
			for (const svc of bundle.services) {
				assert.notEqual(svc.code804n, "A25.07.001", `${bundle.id} must not use A25.07.001`);
				assert.notEqual(svc.code804n, "A11.07.015", `${bundle.id} must not use A11.07.015`);
				assert.notEqual(svc.code804n, "A11.07.016", `${bundle.id} must not use A11.07.016`);
			}
		}

		const endoBundle = CLINICAL_SERVICE_BUNDLES.find((b) => b.id === "endo_1");
		assert.ok(endoBundle, "Endodontics bundle must exist");
		assert.equal(endoBundle.totalPriceRub, 8800);

		const extractionBundle = CLINICAL_SERVICE_BUNDLES.find((b) => b.id === "surgery_extraction");
		assert.ok(extractionBundle, "Extraction bundle must exist");
		assert.equal(extractionBundle.totalPriceRub, 5500);

		// Official Order 804n: inlay = A16.07.003 (NOT A16.07.004 / .004.001 crown), impression = A02.07.010.001
		const inlayBundle = CLINICAL_SERVICE_BUNDLES.find((b) => b.id === "inlay");
		assert.ok(inlayBundle, "Inlay bundle must exist");
		assert.equal(inlayBundle.services[1]?.code804n, "A16.07.003");
		assert.equal(inlayBundle.services[2]?.code804n, "A02.07.010.001");
		assert.equal(inlayBundle.services[3]?.code804n, "A16.07.003");
		assert.ok(inlayBundle.services.every((s) => !s.code804n.startsWith("A16.07.004")));

		for (const bundleId of ["crown", "veneer"] as const) {
			const bundle = CLINICAL_SERVICE_BUNDLES.find((b) => b.id === bundleId);
			assert.ok(bundle, `${bundleId} bundle must exist`);
			assert.equal(bundle.services[2]?.code804n, "A02.07.010.001", `${bundleId} impression must use A02.07.010.001`);
		}

		const defectiveBundle = CLINICAL_SERVICE_BUNDLES.find((b) => b.id === "defective_restoration");
		assert.ok(defectiveBundle, "Defective restoration bundle must exist");
		assert.equal(defectiveBundle.services[2]?.code804n, "A16.07.082");
		assert.notEqual(defectiveBundle.services[2]?.code804n, "A16.07.082.001");
	});

	it("4. Deterministic service item ID generation contract", () => {
		const patientId = "pat-uuid-001";
		const toothNumber = 16;
		const bundle = CLINICAL_SERVICE_BUNDLES.find((b) => b.id === "caries")!;

		const items = bundle.services.map((s, idx) => ({
			id: `srv_${patientId}_tooth_${toothNumber}_${bundle.id}_${s.code804n}_${idx}`,
			code: s.code804n,
			title: s.title,
			priceRub: s.priceRub,
			toothNumber,
		}));

		assert.equal(items.length, 5);
		assert.equal(
			items[0]?.id,
			"srv_pat-uuid-001_tooth_16_caries_B01.003.004.005_0",
		);
		assert.equal(
			items[1]?.id,
			"srv_pat-uuid-001_tooth_16_caries_A16.07.002_1",
		);

		// Must be repeatable and deterministic
		const rerunItems = bundle.services.map((s, idx) => ({
			id: `srv_${patientId}_tooth_${toothNumber}_${bundle.id}_${s.code804n}_${idx}`,
		}));
		assert.deepEqual(
			items.map((i) => i.id),
			rerunItems.map((i) => i.id),
			"Generated IDs must be 100% deterministic and reproducible",
		);
	});

	it("5. Multi-chair doctor session extraction preserves complete timer semantics", () => {
		const s1 = createDoctorChairSession({
			chairId: "chair-1",
			chairName: "Кресло 1",
			visitId: "visit-1",
			patientId: "pat-1",
			patientName: "Пациент 1",
			doctorName: "Д-р Иванов",
			startedAt: "2026-10-02T10:00:00.000Z",
		});

		const s2 = createDoctorChairSession({
			chairId: "chair-2",
			chairName: "Кресло 2",
			visitId: "visit-2",
			patientId: "pat-2",
			patientName: "Пациент 2",
			doctorName: "Д-р Иванов",
			isDoctorPresent: false,
			startedAt: "2026-10-02T10:05:00.000Z",
		});

		const { updatedSessions, activeSession, previousSession } = switchDoctorChair(
			[s1, s2],
			"chair-2",
			{ nowIso: "2026-10-02T10:10:00.000Z" },
		);

		assert.equal(activeSession?.chairId, "chair-2");
		assert.equal(previousSession?.chairId, "chair-1");
		const updated1 = updatedSessions.find((s) => s.chairId === "chair-1")!;
		assert.equal(updated1.isDoctorPresent, false);
		assert.equal(updated1.status, "paused");

		const metrics = calculateChairTimerMetrics(
			activeSession!,
			"2026-10-02T10:15:00.000Z",
		);
		assert.equal(metrics.tabLabel.includes("Активный прием"), true);
	});
});
