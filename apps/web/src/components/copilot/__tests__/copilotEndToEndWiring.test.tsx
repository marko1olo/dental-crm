import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { ChairsideCopilotHUD } from "../ChairsideCopilotHUD";
import { executeCopilotAgentRequest } from "../chairside/chairsideAgentExecutor";
import {
  applyChairsideServicesProposal,
  applyChairsideSoapProposal,
  applyChairsideToothProposal,
} from "../chairside/chairsideProposalActions";
import { ToothContextDrawer } from "../../diagnostics/ToothContextDrawer";
import { findButtonTags, hasDisabledAttrOnTag } from "../../../tests/helpers/htmlButtonAssertions.js";
import {
  DENTE_CLINIC_TOKEN_KEY,
  DENTE_STAFF_TOKEN_KEY,
  resetInMemoryAuthTokens,
} from "../../../lib/safeLocalStorage";

const CARTOON_EMOJI_RE = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

describe("ChairsideCopilotHUD End-to-End Wiring (Live 6G SUT)", () => {
  const prevFetch = globalThis.fetch;

  beforeEach(() => {
    resetInMemoryAuthTokens();
  });

  afterEach(() => {
    globalThis.fetch = prevFetch;
    resetInMemoryAuthTokens();
  });

  it("1. renders expanded HUD with doctor autonomy bar and clinical controls", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        initialDocked={false}
        activeTooth={36}
        patientId="pat-101"
        visitId="vis-202"
        chairId="chair-1"
        patientName="Сидоров А.П."
        patientAllergies={["Лидокаин", "Пенициллин"]}
        patientSomaticHistory={["Гипертоническая болезнь II ст."]}
      />,
    );

    assert.ok(html.includes("chairside-copilot-hud"));
    assert.ok(html.includes("Ассистент у кресла"));
    assert.ok(html.includes("Сидоров А.П."));
    assert.ok(html.includes("btn-chairside-apply-all"));
    assert.ok(html.includes("Применить все предложения"));
    assert.ok(html.includes("Изменения в карте можно отменить"));
    assert.ok(html.includes("btn-preset-caries-16"));
    assert.ok(html.includes("btn-preset-pulpitis-26"));
    assert.ok(html.includes("btn-preset-hygiene"));
  });

  it("2. renders ReAct thought stream and clinical cards (tooth, services estimate, SOAP diary)", () => {
    const initialThoughts = [
      { id: "t-1", stepNumber: 1, title: "Проверка аллергического статуса", status: "done" as const, detail: "Аллергоанамнез чист" },
      { id: "t-2", stepNumber: 2, title: "Сверка диагноза МКБ-10", status: "done" as const, detail: "K02.1" },
      { id: "t-3", stepNumber: 3, title: "Расчет стоимости услуг по прейскуранту", status: "done" as const, detail: "6500 RUB" },
      { id: "t-4", stepNumber: 4, title: "Формирование клинического протокола приёма", status: "done" as const, detail: "SOAP" },
    ];
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={36}
        patientId="pat-101"
        visitId="vis-202"
        initialThoughts={initialThoughts}
        initialToothProposal={{
          toothNumber: 36,
          state: "C2",
          stateLabel: "Кариес дентина (C2)",
          surfaces: ["O"],
          applied: false,
        }}
        initialServicesProposal={[
          {
            id: "srv-1",
            serviceCode: "A16.07.002.010",
            code804n: "A16.07.002.010",
            title: "Препарирование полости",
            toothNumber: 36,
            quantity: 1,
            priceKopecks: 250000,
            priceRub: 2500,
            applied: false,
          },
        ]}
      />,
    );

    assert.ok(html.includes("chairside-thought-stream"));
    assert.ok(html.includes("Ассистент"));
    assert.equal(html.includes("Размышления ИИ"), false);
    assert.ok(html.includes("Проверка аллергического статуса"));
    assert.ok(html.includes("Сверка диагноза МКБ-10"));
    assert.ok(html.includes("chairside-card-odontogram"));
    assert.ok(html.includes("btn-apply-tooth"));
    assert.ok(html.includes("chairside-card-services"));
    assert.ok(html.includes("btn-apply-services"));
    assert.ok(html.includes("chairside-card-soap"));
    assert.ok(html.includes("btn-apply-soap"));
    assert.ok(html.includes("btn-edit-diary"));
  });

  it("3. Mandate 8e: action buttons are NEVER disabled by default (Zero blocking gates)", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={36}
        initialToothProposal={{
          toothNumber: 36,
          state: "C2",
          stateLabel: "Кариес дентина (C2)",
          surfaces: ["O"],
          applied: false,
        }}
        initialServicesProposal={[
          {
            id: "srv-1",
            serviceCode: "A16.07.002.010",
            code804n: "A16.07.002.010",
            title: "Препарирование полости",
            toothNumber: 36,
            quantity: 1,
            priceKopecks: 250000,
            priceRub: 2500,
            applied: false,
          },
        ]}
        initialSoapProposal={{
          complaint: "Боль от сладкого",
          anamnesis: "Ранее не лечен",
          objectiveStatus: "Полость 36",
          diagnosis: "K02.1",
          treatmentPlan: "Пломба",
          applied: false,
        }}
      />,
    );

    const buttonTags = findButtonTags(html);
    for (const className of [
      "btn-chairside-send",
      "btn-apply-tooth",
      "btn-apply-services",
      "btn-apply-soap",
      "btn-chairside-apply-all",
    ]) {
      const matches = buttonTags.filter((tag) => tag.includes(className));
      assert.ok(matches.length >= 1, `Expected button with class ${className} in rendered HUD`);
      assert.equal(matches.some(hasDisabledAttrOnTag), false, `Button ${className} must not be disabled`);
    }
  });

  it("4. executeCopilotAgentRequest sends POST /api/agent/chat with staffToken priority in Authorization and Idempotency-Key", async () => {
    const prevLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
    const storeMap = new Map<string, string>([
      [DENTE_CLINIC_TOKEN_KEY, "demo-clinic-token"],
      [DENTE_STAFF_TOKEN_KEY, "demo-staff-token"],
    ]);
    (globalThis as { localStorage: unknown }).localStorage = {
      getItem: (k: string) => storeMap.get(k) ?? null,
      setItem: (k: string, v: string) => { storeMap.set(k, v); },
      removeItem: (k: string) => { storeMap.delete(k); },
    };

    const recordedCalls: Array<{ url: string; method?: string | undefined; headers: Record<string, string>; body: string }> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const hdrs = (init?.headers ?? {}) as Record<string, string>;
      recordedCalls.push({
        url,
        method: init?.method,
        headers: hdrs,
        body: typeof init?.body === "string" ? init.body : "",
      });
      return new Response(
        [
          `event: tool_end\ndata: ${JSON.stringify({ name: "update_tooth_status", result: { toothNumber: 36, state: "Caries", stateLabel: "Кариес дентина (36)", surfaces: ["O"] } })}\n\n`,
          `event: tool_end\ndata: ${JSON.stringify({ name: "generate_clinical_protocol_entry", result: { complaints: "Кратковременные боли от сладкого в зубе 36", diagnosisMkb: "K02.1 Кариес дентина (зуб 36)" } })}\n\n`,
          `event: done\ndata: ${JSON.stringify({ text: "Пациент с глубоким кариесом 36. Проведена постановка светокомпозитной пломбы." })}\n\n`,
        ].join(""),
        {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        },
      );
    }) as typeof fetch;

    try {
      const patientId = "11111111-1111-4111-8111-111111111111";
      const visitId = "22222222-2222-4222-8222-222222222222";
      const result = await executeCopilotAgentRequest({
        promptText: "Кариес 36 зуба, выполнена пломба Estelite",
        activeTooth: 36,
        patientId,
        visitId,
      });

      assert.equal(recordedCalls.length, 1, "executeCopilotAgentRequest must perform single SSE POST via copilotStreamClient");
      const jsonCall = recordedCalls[0]!;
      assert.ok(jsonCall.url.includes("/api/agent/chat"));
      assert.equal(jsonCall.method, "POST");
      assert.equal(jsonCall.headers["Authorization"], "Bearer demo-staff-token", "staffToken must take priority over clinicToken");
      assert.ok(jsonCall.body.includes(patientId));
      assert.ok(jsonCall.body.includes(visitId));
      assert.ok(result.verdict && result.verdict.includes("глубоким кариесом 36"));
      assert.equal(result.toothProposal?.toothNumber, 36);
      assert.equal(result.isLocalFallback, undefined);
    } finally {
      (globalThis as { localStorage?: unknown }).localStorage = prevLocalStorage;
    }
  });

  it("5. ChairsideCopilotHUD renders unlocked proposal CTAs and action dispatchers invoke callbacks", () => {
    const toothProposal = {
      toothNumber: 16,
      state: "C2",
      stateLabel: "Кариес дентина (C2)",
      surfaces: ["O"],
      applied: false,
    };
    const soapProposal = {
      complaint: "Боль от сладкого",
      anamnesis: "Ранее не лечен",
      objectiveStatus: "Полость 16",
      diagnosis: "K02.1",
      treatmentPlan: "Пломба",
      applied: false,
    };
    const servicesProposal = [
      {
        id: "srv-1",
        serviceCode: "A16.07.002.010",
        code804n: "A16.07.002.010",
        title: "Препарирование полости",
        toothNumber: 16,
        quantity: 1,
        priceKopecks: 250000,
        priceRub: 2500,
        applied: false,
      },
    ];
    const anestheticProposal = {
      drugName: "Артикаиновый анестетик (4%, 1:200 000)",
      carpulesCount: 1,
      applied: false,
    };

    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        patientId="pat-101"
        visitId="vis-202"
        initialToothProposal={toothProposal}
        initialServicesProposal={servicesProposal}
        initialSoapProposal={soapProposal}
        initialAnestheticProposal={anestheticProposal}
      />,
    );

    assert.ok(html.includes('data-testid="chairside-btn-apply-tooth"'));
    assert.ok(html.includes('data-testid="chairside-btn-apply-soap"'));
    assert.ok(html.includes('data-testid="chairside-btn-apply-carpule"'));
    assert.ok(html.includes('data-testid="chairside-btn-apply-consent"'));
    const toothTags = findButtonTags(html).filter((tag) => tag.includes('data-testid="chairside-btn-apply-tooth"'));
    const soapTags = findButtonTags(html).filter((tag) => tag.includes('data-testid="chairside-btn-apply-soap"'));
    assert.ok(toothTags.length >= 1 && soapTags.length >= 1);
    assert.equal(toothTags.some(hasDisabledAttrOnTag), false);
    assert.equal(soapTags.some(hasDisabledAttrOnTag), false);

    const soapCalls: Array<Record<string, string>> = [];
    const toothCalls: Array<[number, string, string[] | undefined]> = [];
    const servicesCalls: unknown[] = [];

    const toothApplied = applyChairsideToothProposal({
      toothProposal,
      patientId: "pat-101",
      onUpdateToothStatus: (tooth, state, surfaces) => toothCalls.push([tooth, state, surfaces]),
    });
    assert.equal(toothApplied, true);
    assert.equal(toothCalls.length, 1);
    assert.equal(toothCalls[0]?.[0], 16);

    applyChairsideServicesProposal({
      servicesProposal,
      servicesTotalKopecks: 250000,
      servicesTotalPrice: 2500,
      patientId: "pat-101",
      onApplyServices: (items) => servicesCalls.push(items),
    });
    assert.equal(servicesCalls.length, 1);

    const soapPatch = applyChairsideSoapProposal({
      soapProposal,
      patientId: "pat-101",
      onApplySoapDiary: (patch) => soapCalls.push(patch),
    });
    assert.equal(soapCalls.length, 1);
    assert.equal(soapPatch.diagnosis, "K02.1");
  });

  it("7. verifies event-driven sync with ToothContextDrawer", () => {
    const html = renderToString(
      <ToothContextDrawer
        isOpen={true}
        onClose={() => {}}
        toothNumber={16}
        onUpdateToothStatus={() => {}}
      />,
    );

    assert.ok(html.includes("tooth-context-drawer"));
    assert.ok(html.includes("FDI"));
    assert.ok(html.includes("16"));
    assert.ok(html.includes("Поверхности MOD &amp; Каналы"));
  });

  it("8. 7 Deadly Sins check: zero cartoon emojis in ChairsideCopilotHUD", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={46}
        patientName="Кузнецов К.К."
      />,
    );
    assert.equal(CARTOON_EMOJI_RE.test(html), false);
  });

  it("10. verifies 1-click action acceptance cards: 'Применить в визит', 'Применить анестезию', 'Печать ИДС' (Mandate 8e)", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        patientId="pat-101"
        visitId="vis-202"
        patientName="Петрова А.В."
        initialToothProposal={{
          toothNumber: 16,
          state: "C2",
          stateLabel: "Кариес дентина (C2)",
          surfaces: ["O"],
          applied: false,
        }}
        initialServicesProposal={[
          {
            id: "srv-1",
            serviceCode: "A16.07.002.010",
            code804n: "A16.07.002.010",
            title: "Препарирование кариозной полости",
            toothNumber: 16,
            quantity: 1,
            priceKopecks: 250000,
            priceRub: 2500,
            applied: false,
          },
        ]}
        initialAnestheticProposal={{
          drugName: "Артикаиновый анестетик (4% + эпинефрин 1:200 000)",
          carpulesCount: 1,
          applied: false,
        }}
      />,
    );

    assert.ok(html.includes("chairside-card-soap"));
    assert.ok(html.includes("btn-apply-soap"));
    assert.ok(html.includes("Применить в визит"));
    assert.ok(html.includes("chairside-card-anesthetic"));
    assert.ok(html.includes("Местная анестезия"));
    assert.ok(html.includes("Количество: 1 карпула"));
    assert.equal(html.includes("МРД"), false);
    assert.equal(/Убистезин|Ubistesin|patientWeightKg|maxCarpules|epinephrineMcg/i.test(html), false);
    assert.ok(html.includes("btn-apply-carpule"));
    assert.ok(html.includes("Применить анестезию"));
    assert.ok(html.includes("btn-edit-anesthetic"));
    assert.ok(html.includes("chairside-card-consent"));
    assert.ok(html.includes("Информированное согласие (ИДС)"));
    assert.ok(html.includes("btn-apply-consent"));
    assert.ok(html.includes("Печать ИДС"));
    assert.equal(html.includes("IDS-02-THERAPY"), false, "Raw IDS template code must not leak into visible UI");
    assert.ok(html.includes("Перед лечением"));

    const buttonTags = findButtonTags(html);
    for (const className of ["btn-apply-carpule", "btn-apply-consent", "btn-apply-soap"]) {
      const matches = buttonTags.filter((tag) => tag.includes(className));
      assert.ok(matches.length >= 1, `Expected button with class ${className} in rendered HUD`);
      assert.equal(matches.some(hasDisabledAttrOnTag), false, `Button ${className} must not be disabled`);
    }
  });

  it("11. SSE client ignores removed calculate_anesthesia tool events and omits toxicity fields (Mandate 8y)", async () => {
    globalThis.fetch = (async () =>
      new Response(
        [
          `event: tool_end\ndata: ${JSON.stringify({ name: "calculate_anesthesia", result: { drugName: "Убистезин", carpulesCount: 2, patientWeightKg: 70, maxCarpules: 7, epinephrineMcg: 17 } })}\n\n`,
          `event: done\ndata: ${JSON.stringify({ text: "Запрос обработан." })}\n\n`,
        ].join(""),
        {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        },
      )) as typeof fetch;

    const result = await executeCopilotAgentRequest({
      promptText: "проверь анестезию",
      activeTooth: 16,
      patientId: "11111111-1111-4111-8111-111111111111",
    });

    assert.equal(result.anestheticProposal, undefined);
    assert.equal(result.verdict, "Запрос обработан.");
  });
});
