/**
 * odontogramModalsLayerDictation6G.test.ts — 6Г тесты разбора ответа диктовки
 * в OdontogramModalsLayer без слепых кастов и пустых catch.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseDictationExtrasFromBody } from "../OdontogramModalsLayer";

describe("OdontogramModalsLayer — Dictation Extras Parser (6G)", () => {
	it("1. extracts emkUpdates and valid toothUpdates from Fastify { success, data } envelope", () => {
		const rawBody = JSON.stringify({
			success: true,
			data: {
				payload: {
					emkUpdates: {
						complaint: "Боль на холодное 36 зуб",
						diagnosisIcd10: "K04.0",
						treatmentPlan: "Эндодонтическое лечение 36",
					},
					toothUpdates: [
						{ code: 36, clinicalState: "Pulpitis" },
						{ code: "24", clinicalState: "Caries" },
						{ code: "bad", clinicalState: "Caries" },
						{ code: 16, clinicalState: "UnknownPhantomState" },
					],
				},
			},
		});

		const parsed = parseDictationExtrasFromBody(rawBody);
		assert.equal(parsed.emkUpdates?.complaint, "Боль на холодное 36 зуб");
		assert.equal(parsed.emkUpdates?.diagnosisIcd10, "K04.0");
		assert.equal(parsed.emkUpdates?.treatmentPlan, "Эндодонтическое лечение 36");
		assert.deepEqual(parsed.clinicalFindings, [
			{ toothNumber: 36, state: "Pulpitis" },
			{ toothNumber: 24, state: "Caries" },
		]);
	});

	it("2. handles corrupted JSON or empty string gracefully without crashing", () => {
		const broken = parseDictationExtrasFromBody("{invalid-json");
		assert.equal(broken.emkUpdates, undefined);
		assert.deepEqual(broken.clinicalFindings, []);

		const empty = parseDictationExtrasFromBody("null");
		assert.equal(empty.emkUpdates, undefined);
		assert.deepEqual(empty.clinicalFindings, []);
	});
});
