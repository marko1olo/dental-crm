import assert from "node:assert/strict";
import test from "node:test";
import { handleUpdateToothStatus } from "../../dentalTools/databaseModules/updateToothStatusTool.js";
import type { DentalToolContext } from "../../dentalTools/types.js";
import { buildSplitAgentSystemPrompt } from "../systemPromptBuilder.js";

test("I18N-02 systemPromptBuilder injects active toothNotation & responseLocale into dynamicContext while preserving KV Prefix Byte-Lock", () => {
	const fdiPrompt = buildSplitAgentSystemPrompt("web_browser", {
		organizationId: "org-1",
		patientId: "pat-1",
		toothNotation: "fdi",
		responseLocale: "ru-RU",
	});
	const universalPrompt = buildSplitAgentSystemPrompt("web_browser", {
		organizationId: "org-1",
		patientId: "pat-1",
		toothNotation: "universal",
		responseLocale: "en-US",
		patientOutputLocale: "ar-AE",
	});
	const palmerPrompt = buildSplitAgentSystemPrompt("web_browser", {
		organizationId: "org-1",
		patientId: "pat-1",
		toothNotation: "palmer",
		responseLocale: "de-DE",
	});

	// KV Prefix Byte-Lock MUST remain 100% byte-identical across notations & locales!
	assert.equal(universalPrompt.staticPrefix, fdiPrompt.staticPrefix);
	assert.equal(palmerPrompt.staticPrefix, fdiPrompt.staticPrefix);

	// Dynamic tail carries notation safety rules & locale directives
	assert.ok(universalPrompt.dynamicContext.includes("UNIVERSAL"));
	assert.ok(universalPrompt.dynamicContext.includes("FDI 26"));
	assert.ok(universalPrompt.dynamicContext.includes("en-US"));
	assert.ok(universalPrompt.dynamicContext.includes("ar-AE"));

	assert.ok(palmerPrompt.dynamicContext.includes("PALMER"));
	assert.ok(palmerPrompt.dynamicContext.includes("UL6"));
	assert.ok(palmerPrompt.dynamicContext.includes("de-DE"));

	assert.ok(fdiPrompt.dynamicContext.includes("FDI / ISO 3950"));
});

test("I18N-02 handleUpdateToothStatus normalizes Universal #14 and Palmer UL6 to canonical FDI 26 before DB write", async () => {
	const baseCtx: DentalToolContext = {
		organizationId: "org-notation-test",
		patientId: "pat-notation-test",
		requireConfirmation: true,
	};

	// Universal #14 via explicit arg -> canonical FDI 26
	const universalRes = await handleUpdateToothStatus(
		{
			toothNumber: 14,
			notation: "universal",
			state: "caries",
			confirmed: false,
		},
		baseCtx,
	);
	assert.equal(universalRes.status, "confirmation_required");
	assert.equal(universalRes.toothNumber, 26);

	// Universal #14 inherited from clinic context -> canonical FDI 26
	const ctxUniversalRes = await handleUpdateToothStatus(
		{
			toothNumber: 14,
			state: "caries",
			confirmed: false,
		},
		{ ...baseCtx, toothNotation: "universal" },
	);
	assert.equal(ctxUniversalRes.toothNumber, 26);

	// Palmer UL6 -> canonical FDI 26
	const palmerRes = await handleUpdateToothStatus(
		{
			toothLabel: "UL6",
			notation: "palmer",
			state: "caries",
			confirmed: false,
		},
		baseCtx,
	);
	assert.equal(palmerRes.toothNumber, 26);

	// FDI 14 remains canonical FDI 14
	const fdiRes = await handleUpdateToothStatus(
		{
			toothNumber: 14,
			notation: "fdi",
			state: "caries",
			confirmed: false,
		},
		baseCtx,
	);
	assert.equal(fdiRes.toothNumber, 14);

	// Invalid Universal #33 MUST throw instead of silently passing as FDI 33
	await assert.rejects(
		() =>
			handleUpdateToothStatus(
				{
					toothNumber: 33,
					notation: "universal",
					state: "caries",
					confirmed: false,
				},
				baseCtx,
			),
		/Недопустимый номер зуба/,
	);
});
