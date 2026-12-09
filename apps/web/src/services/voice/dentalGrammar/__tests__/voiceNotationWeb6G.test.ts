import assert from "node:assert/strict";
import test from "node:test";
import { parseDentalVoiceSpeech } from "../index.js";

test("I18N-02 web parseDentalVoiceSpeech converts Universal #14 to canonical FDI 26 and extracts caries/MOD surfaces", () => {
	const universalIntent = parseDentalVoiceSpeech("tooth 14 MOD caries", { notation: "universal" });
	assert.equal(universalIntent.inputNotation, "universal");
	assert.deepEqual(universalIntent.detectedTeeth, [26]);
	assert.equal(universalIntent.teethUpdates.length, 1);
	assert.equal(universalIntent.teethUpdates[0]?.toothNumber, 26);
	assert.equal(universalIntent.teethUpdates[0]?.clinicalStatus, "CARIES");
	assert.deepEqual([...(universalIntent.teethUpdates[0]?.surfaces ?? [])].sort(), ["D", "M", "O"]);

	const fdiIntent = parseDentalVoiceSpeech("tooth 14 MOD caries", { notation: "fdi" });
	assert.equal(fdiIntent.inputNotation, "fdi");
	assert.deepEqual(fdiIntent.detectedTeeth, [14]);
	assert.equal(fdiIntent.teethUpdates[0]?.toothNumber, 14);

	const palmerIntent = parseDentalVoiceSpeech("UL6 caries", "palmer");
	assert.equal(palmerIntent.inputNotation, "palmer");
	assert.deepEqual(palmerIntent.detectedTeeth, [26]);
	assert.equal(palmerIntent.teethUpdates[0]?.toothNumber, 26);

	const ruUniversalIntent = parseDentalVoiceSpeech("зуб 14 кариес", "universal");
	assert.deepEqual(ruUniversalIntent.detectedTeeth, [26]);
	assert.equal(ruUniversalIntent.teethUpdates[0]?.toothNumber, 26);
});
