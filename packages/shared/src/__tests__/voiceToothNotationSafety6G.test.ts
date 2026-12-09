import assert from "node:assert/strict";
import test from "node:test";
import {
	extractFdiTeethNumbers,
	extractToothSurfaces,
	parseRussianSpokenToothNumber,
	parseSpokenToothNumber,
} from "../clinical/speech/toothSpeechGrammar.js";
import {
	formatToothForDisplay,
	toCanonicalFdi,
} from "../intl/index.js";

test("I18N-02 clinical bomb prevention: 'tooth 14 caries' and 'зуб 14 кариес' map to FDI 26 in Universal vs FDI 14 in FDI", () => {
	assert.deepEqual(extractFdiTeethNumbers("tooth 14 caries", "universal"), [26]);
	assert.deepEqual(extractFdiTeethNumbers("зуб 14 кариес", "universal"), [26]);
	assert.deepEqual(extractFdiTeethNumbers("#14 MOD composite", "universal"), [26]);

	assert.deepEqual(extractFdiTeethNumbers("tooth 14 caries", "fdi"), [14]);
	assert.deepEqual(extractFdiTeethNumbers("зуб 14 кариес", "fdi"), [14]);
	assert.deepEqual(extractFdiTeethNumbers("#14 MOD composite", "fdi"), [14]);

	assert.equal(parseSpokenToothNumber("tooth 14 caries", "universal"), 26);
	assert.equal(parseRussianSpokenToothNumber("зуб 14 кариес", "universal"), 26);
	assert.equal(parseSpokenToothNumber("tooth 14 caries", "fdi"), 14);
});

test("I18N-02 Universal notation supports full 1..32 permanent and A..T deciduous teeth and rejects out-of-range numbers", () => {
	// Boundary permanent teeth: #1=18, #8=11, #9=21, #16=28, #17=38, #24=31, #25=41, #32=48
	assert.deepEqual(extractFdiTeethNumbers("tooth 1 and tooth 32", "universal"), [18, 48]);
	assert.deepEqual(extractFdiTeethNumbers("tooth 8, #9, tooth 16", "universal"), [11, 21, 28]);
	assert.deepEqual(extractFdiTeethNumbers("tooth 17, tooth 24, tooth 25", "universal"), [38, 31, 41]);

	// Spoken number words in Universal (English & Russian)
	assert.deepEqual(extractFdiTeethNumbers("tooth fourteen caries", "universal"), [26]);
	assert.deepEqual(extractFdiTeethNumbers("четырнадцатый зуб кариес", "universal"), [26]);
	assert.deepEqual(extractFdiTeethNumbers("tooth five filling", "universal"), [14]);
	assert.deepEqual(extractFdiTeethNumbers("twenty six crown", "universal"), [42]);

	// Deciduous A..T
	assert.deepEqual(extractFdiTeethNumbers("tooth A caries", "universal"), [55]);
	assert.deepEqual(extractFdiTeethNumbers("tooth J pulpitis", "universal"), [65]);
	assert.deepEqual(extractFdiTeethNumbers("#T caries", "universal"), [85]);

	// Out-of-range numbers (>32) MUST NOT silently pass as FDI or split into digits!
	assert.deepEqual(extractFdiTeethNumbers("tooth 33 caries", "universal"), []);
	assert.deepEqual(extractFdiTeethNumbers("зуб 36 кариес", "universal"), []);
	assert.deepEqual(extractFdiTeethNumbers("зуб 48 удаление", "universal"), []);
});

test("I18N-02 Palmer notation supports ASCII, Unicode quadrant symbols, deciduous A..E, and spoken quadrants", () => {
	assert.deepEqual(extractFdiTeethNumbers("UL6 caries", "palmer"), [26]);
	assert.deepEqual(extractFdiTeethNumbers("UR4 composite", "palmer"), [14]);
	assert.deepEqual(extractFdiTeethNumbers("LL-4 and LR 8", "palmer"), [34, 48]);
	assert.deepEqual(extractFdiTeethNumbers("URA and LRE", "palmer"), [51, 85]);
	assert.deepEqual(extractFdiTeethNumbers("└6 caries, 1┘ intact", "palmer"), [26, 11]);
	assert.deepEqual(extractFdiTeethNumbers("upper left 6 caries", "palmer"), [26]);
	assert.deepEqual(extractFdiTeethNumbers("верхний правый 4 кариес", "palmer"), [14]);
});

test("I18N-02 Anatomical quadrant descriptions remain notation-invariant and non-dental units are ignored", () => {
	assert.deepEqual(extractFdiTeethNumbers("upper left first molar caries", "fdi"), [26]);
	assert.deepEqual(extractFdiTeethNumbers("upper left first molar caries", "universal"), [26]);
	assert.deepEqual(extractFdiTeethNumbers("upper left first molar caries", "palmer"), [26]);
	assert.deepEqual(extractFdiTeethNumbers("верхний левый первый моляр кариес", "universal"), [26]);

	// Non-dental dosages / durations must never become phantom teeth
	assert.deepEqual(extractFdiTeethNumbers("контроль через 14 дней по 20 мг", "fdi"), []);
	assert.deepEqual(extractFdiTeethNumbers("follow up after 14 days 20 mg", "universal"), []);
});

test("I18N-02 toCanonicalFdi round-trips cleanly with formatToothForDisplay and extractToothSurfaces handles English/Russian", () => {
	assert.equal(toCanonicalFdi(14, "universal"), 26);
	assert.equal(toCanonicalFdi("#14", "universal"), 26);
	assert.equal(toCanonicalFdi(14, "fdi"), 14);
	assert.equal(toCanonicalFdi("UL6", "palmer"), 26);
	assert.equal(formatToothForDisplay(26, "universal"), "#14");
	assert.equal(formatToothForDisplay(26, "palmer"), "UL6");

	assert.deepEqual(extractToothSurfaces("tooth 14 MOD composite").sort(), ["D", "M", "O"]);
	assert.deepEqual(extractToothSurfaces("mesial occlusal caries").sort(), ["M", "O"]);
});
