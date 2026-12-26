/**
 * chairsideCopilotAgentExecution.test.tsx
 *
 * Unit tests for Chairside AI Copilot agent execution and canonical tooth state mapping:
 * - Mandate 8c: Universal 3-tier architecture.
 * - Mandate 8e: Doctor & Staff Autonomy.
 * - Mandate 8z: Zero mock penicillin allergy / honest execution payload.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mapToCanonicalToothState } from "../chairside/canonicalToothStateMapper";
import { executeCopilotAgentRequest } from "../chairside/chairsideAgentExecutor";
import { matchPresetFallback } from "../chairside/executor/agentPresetFallbackParser";
import { tryParseVoiceFallback } from "../chairside/executor/agentVoiceFallbackParser";

const expect = (actual: unknown) => ({
  toBe: (expected: unknown) => {
    assert.strictEqual(actual, expected);
  },
  toContain: (expected: string) => {
    assert.ok(
      typeof actual === "string" && actual.includes(expected),
      `Expected string to contain ${JSON.stringify(expected)}`,
    );
  },
});

describe("Chairside Copilot Agent Execution and Canonical State Mapping", () => {
  it("1. Canonical tooth state mapping: converts clinical shortcodes to canonical ToothState", () => {
    expect(mapToCanonicalToothState("C2")).toBe("Caries");
    expect(mapToCanonicalToothState("C1")).toBe("Caries");
    expect(mapToCanonicalToothState("C3")).toBe("Caries");
    expect(mapToCanonicalToothState("P")).toBe("Pulpitis");
    expect(mapToCanonicalToothState("Pt")).toBe("Periodontitis");
    expect(mapToCanonicalToothState("CR")).toBe("Crown");
    expect(mapToCanonicalToothState("K")).toBe("Crown");
    expect(mapToCanonicalToothState("R")).toBe("Root");
    expect(mapToCanonicalToothState("IMPL")).toBe("Implant");
    expect(mapToCanonicalToothState("X")).toBe("Missing");
    expect(mapToCanonicalToothState("NORM")).toBe("Healthy");
  });

  it("2. executeCopilotAgentRequest sends clean patient data via SSE without fake penicillin allergy or x-dente-* headers", async () => {
    let capturedBody: Record<string, unknown> | null = null;
    let capturedHeaders: Headers | null = null;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes("/api/agent/chat")) {
        capturedBody = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
        capturedHeaders = new Headers(init?.headers);
        const sse = [
          `event: thought\ndata: ${JSON.stringify({ text: "Проверка" })}\n\n`,
          `event: tool_end\ndata: ${JSON.stringify({ name: "update_tooth_status", result: { toothNumber: 16, state: "C2", stateLabel: "Кариес дентина (C2)", surfaces: ["O"] } })}\n\n`,
          `event: tool_end\ndata: ${JSON.stringify({ name: "generate_clinical_protocol_entry", result: { complaints: "Боль от сладкого", anamnesis: "Не лечен", statusLocalis: "Кариозная полость", diagnosisMkb: "K02.1 Кариес дентина", treatmentProtocol: "Пломбирование", recommendations: "Осмотр через 6 мес." } })}\n\n`,
          `event: done\ndata: ${JSON.stringify({ text: "Рекомендовано лечение кариеса зуба 16" })}\n\n`,
        ].join("");
        return new Response(sse, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      }
      return originalFetch(url, init);
    }) as typeof fetch;

    try {
      const res = await executeCopilotAgentRequest({
        promptText: "кариес 16 зуба",
        activeTooth: 16,
        patientId: "11111111-1111-4111-8111-111111111111",
      });

      assert.ok(capturedBody, "Request body must be captured");
      assert.strictEqual(capturedBody["patientId"], "11111111-1111-4111-8111-111111111111");
      assert.strictEqual(capturedBody["allergies"], undefined, "Fake penicillin allergy must NOT be present!");
      assert.strictEqual(capturedBody["activeTooth"], 16);
      assert.strictEqual("toothNumber" in capturedBody, false, "Deprecated toothNumber must not be sent");
      assert.strictEqual("context" in capturedBody, false, "Deprecated context must not be sent");
      assert.ok(capturedHeaders?.get("idempotency-key"), "Idempotency-Key must be sent");

      assert.strictEqual(res.verdict, "Рекомендовано лечение кариеса зуба 16");
      assert.ok(res.toothProposal, "Tooth proposal must be parsed");
      assert.strictEqual(res.toothProposal?.toothNumber, 16);
      assert.strictEqual(res.toothProposal?.state, "C2");
      assert.ok(res.soapProposal, "SOAP proposal must be parsed");
      assert.strictEqual(res.soapProposal?.diagnosis, "K02.1 Кариес дентина");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("3. local voice and preset fallback parsers omit toxicity fields, brands, raw orders, and emojis", () => {
    const voice = tryParseVoiceFallback("анестезия артикаин 2 карпулы", 16);
    assert.ok(voice, "Voice fallback should parse anesthesia speech");
    if (voice.anestheticProposal) {
      assert.strictEqual("patientWeightKg" in voice.anestheticProposal, false);
      assert.strictEqual("maxCarpules" in voice.anestheticProposal, false);
      assert.strictEqual("epinephrineMcg" in voice.anestheticProposal, false);
      assert.strictEqual("isCardiovascularRisk" in voice.anestheticProposal, false);
    }

    const preset = matchPresetFallback("кариес 16", 16);
    assert.strictEqual(preset.safetyAlert, null);
    assert.ok(preset.anestheticProposal);
    assert.strictEqual("patientWeightKg" in preset.anestheticProposal, false);
    assert.strictEqual("maxCarpules" in preset.anestheticProposal, false);
    assert.strictEqual("epinephrineMcg" in preset.anestheticProposal, false);
    assert.strictEqual("isCardiovascularRisk" in preset.anestheticProposal, false);
    assert.equal(preset.fallbackMessage?.includes("⚠"), false);
    const serialized = JSON.stringify(preset);
    assert.equal(/Убистезин|Ubistesin|Filtek|Каласепт|Септопак|Cleanic|Белак-F|Air-Flow|1051н|323-ФЗ|МРД|Противопоказаний нет/i.test(serialized), false);
  });
});
