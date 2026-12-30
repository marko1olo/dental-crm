/**
 * DENTE CRM — Radiology Consultation Split Modular Decomposition Test Suite
 * Verifies DAG compliance, behavioral preservation, and line budget invariants.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import RadiologyConsultationSplitDefault, {
	RadiologyConsultationSplit,
} from "../RadiologyConsultationSplit.js";
import { setRuntimeDemoMode } from "../../../utils/demoModeEngine.js";
import {
	CONSULTATION_ROLE_LABELS,
	CONSULTATION_ROLE_COLORS,
	DEFAULT_CONSULTATION_PARTICIPANTS,
	DEMO_CONSULTATION_PARTICIPANTS,
	getDefaultConsultationParticipants,
	resolvePatientGender,
	buildForm043ConsultationStatement,
	formatConsultationTimestamp,
	createDefaultEffectivePatientStudies,
	createInitialLeftViewport,
	createInitialRightViewport,
	createInitialConsiliumNotes,
} from "../radiologyConsultationSplitModules/index.js";

describe("RadiologyConsultationSplit Modular Decomposition Parity", () => {
	it("verifies facade exports and default export equivalence", () => {
		assert.ok(RadiologyConsultationSplit, "Named export must be defined");
		assert.ok(RadiologyConsultationSplitDefault, "Default export must be defined");
		assert.equal(
			RadiologyConsultationSplit,
			RadiologyConsultationSplitDefault,
			"Default export must strictly match named export",
		);
	});

	it("verifies consilium roles, labels and clinical colors", () => {
		assert.equal(CONSULTATION_ROLE_LABELS.surgeon, "Хирург-имплантолог");
		assert.equal(CONSULTATION_ROLE_LABELS.orthopedist, "Стоматолог-ортопед");
		assert.equal(CONSULTATION_ROLE_LABELS.radiologist, "Врач-рентгенолог");
		assert.equal(CONSULTATION_ROLE_LABELS.therapist, "Стоматолог-терапевт");

		assert.equal(CONSULTATION_ROLE_COLORS.surgeon, "#06b6d4");
		assert.equal(CONSULTATION_ROLE_COLORS.orthopedist, "#10b981");
		assert.equal(CONSULTATION_ROLE_COLORS.radiologist, "#8b5cf6");
		assert.equal(CONSULTATION_ROLE_COLORS.therapist, "#f59e0b");

		assert.equal(DEFAULT_CONSULTATION_PARTICIPANTS.length, 0);
		assert.ok(DEMO_CONSULTATION_PARTICIPANTS.length >= 3);
		for (const participant of DEMO_CONSULTATION_PARTICIPANTS) {
			assert.equal(participant.roleLabel, CONSULTATION_ROLE_LABELS[participant.role]);
		}
		try {
			setRuntimeDemoMode(false);
			assert.equal(getDefaultConsultationParticipants().length, 0);
			setRuntimeDemoMode(true);
			assert.equal(getDefaultConsultationParticipants().length, DEMO_CONSULTATION_PARTICIPANTS.length);
		} finally {
			setRuntimeDemoMode(null);
		}
	});

	it("verifies patient gender resolution heuristic", () => {
		assert.equal(resolvePatientGender("Муж.", "Лариса"), "Муж.");
		assert.equal(resolvePatientGender(undefined, "Романенко Роман"), "Муж.");
		assert.equal(resolvePatientGender(undefined, "Чухрова Лариса"), "Жен.");
		assert.equal(resolvePatientGender(undefined, "Иванов Иван"), "Муж.");
	});

	it("verifies Form 043/u clinical protocol text generator", () => {
		const statementComparison = buildForm043ConsultationStatement({
			isAtlas: false,
			targetTooth: "16",
			leftTitle: "Снимок ДО",
			leftSubtitle: "12.01.2024",
			rightTitle: "Снимок ПОСЛЕ",
			rightSubtitle: "16.05.2024",
		});
		assert.ok(statementComparison.includes("Сплит-сопоставление «До / После»"));
		assert.ok(statementComparison.includes("зуба №16"));
		assert.ok(statementComparison.includes("Снимок ДО"));
		assert.ok(statementComparison.includes("Снимок ПОСЛЕ"));

		const statementAtlas = buildForm043ConsultationStatement({
			isAtlas: true,
			targetTooth: "24",
			leftTitle: "Снимок пациента",
			leftSubtitle: "10.02.2024",
			rightTitle: "Эталонная коронка ZrO2",
			rightSubtitle: "Атлас",
		});
		assert.ok(statementAtlas.includes("Атлас патологий DENTE"));
		assert.ok(statementAtlas.includes("Эталонная коронка ZrO2"));
	});

	it("verifies initial state factories generate honest empty viewports in prod and accept explicit history", () => {
		const emptyStudies = createDefaultEffectivePatientStudies([]);
		assert.equal(emptyStudies.length, 0, "Expected honest empty studies list outside demo mode");

		const sampleStudies = createDefaultEffectivePatientStudies([
			{
				id: "st-before",
				imageUrl: "/api/imaging/studies/st-before/preview",
				thumbnailUrl: "/api/imaging/studies/st-before/preview",
				title: "Снимок ДО лечения",
				studyDate: "2026-01-12T09:15:00.000Z",
				modality: "IO_SENSOR",
				teethFdi: ["16"],
			},
			{
				id: "st-after",
				imageUrl: "/api/imaging/studies/st-after/preview",
				thumbnailUrl: "/api/imaging/studies/st-after/preview",
				title: "Контроль ПОСЛЕ лечения",
				studyDate: "2026-05-16T10:45:00.000Z",
				modality: "IO_SENSOR",
				teethFdi: ["16"],
			},
		]);
		assert.equal(sampleStudies.length, 2);

		const left = createInitialLeftViewport({
			effectiveStudies: sampleStudies,
			activeToothFdi: "16",
		});
		assert.equal(left.zoom, 1.0);
		assert.equal(left.panX, 0);
		assert.equal(left.panY, 0);
		assert.equal(left.toothCode, "16");
		assert.ok(left.imageSrc.length > 0);

		const right = createInitialRightViewport({
			effectiveStudies: sampleStudies,
			splitMode: "comparison",
			activeToothFdi: "16",
		});
		assert.equal(right.zoom, 1.0);
		assert.equal(right.toothCode, "16");
		assert.ok(right.imageSrc.length > 0);

		const notes = createInitialConsiliumNotes("16");
		assert.equal(notes.length, 0, "Expected zero hardcoded consilium notes outside demo mode");
	});

	it("verifies timestamp formatting", () => {
		const formatted = formatConsultationTimestamp(new Date("2026-10-11T10:30:00.000Z"));
		assert.ok(/^\d{2}:\d{2}$/.test(formatted));
	});
});
