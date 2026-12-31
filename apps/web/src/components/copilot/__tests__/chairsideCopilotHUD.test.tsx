/**
 * chairsideCopilotHUD.test.tsx - Unit tests for Chairside AI Copilot HUD & Omnibar (Mandates 8c, 8d, 8e, 8k, 8n).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { ChairsideCopilotHUD } from "../ChairsideCopilotHUD";
import { findButtonTags, hasDisabledAttrOnTag } from "../../../tests/helpers/htmlButtonAssertions.js";

describe("ChairsideCopilotHUD Component Tests", () => {
  it("1. renders expanded HUD panel with 1-line header and brand badge", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        initialDocked={false}
        activeTooth={16}
        patientName="Иванов И.И."
      />
    );

    assert.ok(html.includes("chairside-copilot-hud"));
    assert.ok(html.includes("Ассистент у кресла"));
    assert.ok(html.includes("В кресле"));
    assert.ok(html.includes("btn-chairside-hud-dock-toggle"));
    assert.ok(html.includes("btn-chairside-hud-minimize"));
    assert.ok(html.includes("btn-chairside-hud-close"));
    assert.ok(html.includes("Иванов И.И."));
  });

  it("1b. renders 'Пациент не выбран' empty state when patientName is not provided (Zero Fake Ivanov)", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        initialDocked={false}
        activeTooth={16}
      />
    );

    assert.ok(html.includes("Пациент не выбран"));
    assert.ok(!html.includes("Иванов И.И."), "Фейковый Иванов не должен рендериться при отсутствии пациента");
  });

  it("1c. renders clean neutral empty state when no active tooth is selected (Zero Hallucinated Tooth 16)", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        initialDocked={false}
      />
    );

    assert.ok(html.includes("Пациент не выбран"));
    assert.ok(html.includes("Диктовка готова"));
    assert.ok(html.includes("chairside-empty-proposals"));
    assert.ok(!html.includes("Зуб 16:"), "Tooth 16 must NOT be hallucinated on empty initialization");
  });

  it("2. renders minimized pill from real ChairsideCopilotHUD when initialMinimized is true", () => {
    const floatingHtml = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        initialDocked={false}
        initialMinimized={true}
      />
    );

    assert.ok(floatingHtml.includes("chairside-copilot-hud-minimized"));
    assert.ok(floatingHtml.includes("chairside-copilot-hud--floating"));
    assert.ok(floatingHtml.includes("btn-chairside-hud-expand"));
    assert.ok(floatingHtml.includes("chairside-hud-pill"));
    assert.ok(floatingHtml.includes("Ассистент у кресла"));
    assert.ok(floatingHtml.includes("Готов"));
    assert.equal(floatingHtml.includes("chairside-hud-panel"), false, "Expanded panel must not render while minimized");
    assert.equal(floatingHtml.includes("chairside-hud-capsule"), false, "Capsule bar must not render while minimized");

    const dockedHtml = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        initialDocked={true}
        initialMinimized={true}
      />
    );
    assert.ok(dockedHtml.includes("chairside-copilot-hud--docked"));
    assert.ok(dockedHtml.includes("btn-chairside-hud-expand"));
  });

  it("3. renders Collapsible Thought Stream with 4 clinical ReAct reasoning steps", () => {
    const initialThoughts = [
      { id: "step-1", stepNumber: 1, title: "Проверка аллергического статуса и лекарственной безопасности DDI", status: "done" as const },
      { id: "step-2", stepNumber: 2, title: "Сверка диагноза МКБ-10: K02.1 Кариес дентина", status: "done" as const },
      { id: "step-3", stepNumber: 3, title: "Расчет стоимости услуг по прейскуранту", status: "done" as const },
      { id: "step-4", stepNumber: 4, title: "Формирование клинического протокола приёма", status: "done" as const },
    ];
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        initialThoughts={initialThoughts}
      />
    );

    assert.ok(html.includes("chairside-thought-stream"));
    assert.ok(html.includes("Ассистент"));
    assert.equal(html.includes("Размышления ИИ"), false);
    assert.ok(html.includes("Готово"));

    // All 4 thought stream steps must be rendered
    assert.ok(html.includes("Проверка аллергического статуса и лекарственной безопасности DDI"));
    assert.ok(html.includes("Сверка диагноза МКБ-10"));
    assert.ok(html.includes("K02.1 Кариес дентина"));
    assert.ok(html.includes("Расчет стоимости услуг по прейскуранту"));
    assert.ok(html.includes("Формирование клинического протокола приёма"));
  });

  it("3b. renders compact resting state without thoughts, dev jargon, duplicate badge, or ellipsis", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        patientName="Смирнова Анна Сергеевна"
        patientAllergies={["Аллергия на пенициллины (Амоксиклав)"]}
      />
    );

    assert.ok(html.includes("chairside-thought-stream"));
    assert.ok(html.includes("Ассистент"));
    assert.ok(html.includes("Назовите жалобы или выберите подсказку"));
    assert.equal(html.includes("готовый сценарий"), false);
    const thoughtMatch = html.match(/data-testid="chairside-thought-stream"[^>]*>([\s\S]*?)<\/div>/);
    assert.ok(thoughtMatch?.[1], "thought stream markup must exist");
    assert.equal(thoughtMatch[1].includes("truncate"), false);
    assert.equal(html.includes("Размышления ИИ"), false);
    assert.equal(html.includes("готов к работе"), false);
    assert.equal(html.includes("Готов к работе"), false);
    assert.equal(html.includes("..."), false);
    assert.ok(html.includes(">Смирнова А. С.<"));
    assert.equal(html.includes(">Смирнова Анна Сергеевна<"), false);
    assert.ok(html.includes("Аллергия: пенициллины (Амоксиклав)"));
    assert.equal(html.includes("Аллергоанамнез: Аллергия"), false);
    assert.ok(!html.includes("step-1"), "Fake static step-1 must NOT be present on mount");
    assert.ok(!html.includes("Проверка аллергического статуса"), "Unprompted allergy check must NOT be present on mount");
  });

  it("4. renders Odontogram action proposal card with tooth, state, and apply button", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        initialToothProposal={{
          toothNumber: 16,
          state: "C2",
          stateLabel: "Кариес дентина (C2)",
          surfaces: ["O"],
          applied: false,
        }}
      />
    );

    assert.ok(html.includes("chairside-card-odontogram"));
    assert.ok(html.includes("Зуб 16"));
    assert.ok(html.includes("Кариес дентина (C2)"));
    assert.ok(html.includes("btn-apply-tooth"));
    assert.ok(html.includes("Применить к зубу"));
  });

  it("4b. does NOT hallucinate tooth proposals or caries C2 on simple tooth selection (Mandate 8z Honest Empty State)", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    assert.doesNotMatch(html, /chairside-card-odontogram/);
    assert.doesNotMatch(html, /chairside-card-services/);
    assert.doesNotMatch(html, /Кариес дентина \(C2\)/);
  });

  it("5. renders Services & Billing proposal card with codes, prices in rubles, and add button", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        initialServicesProposal={[
          {
            id: "srv-1",
            serviceCode: "A16.07.002.010",
            code804n: "A16.07.002.010",
            title: "Препарирование и медикаментозная обработка кариозной полости",
            toothNumber: 16,
            quantity: 1,
            priceKopecks: 250000,
            priceRub: 2500,
            applied: false,
          },
          {
            id: "srv-2",
            serviceCode: "A16.07.002.011",
            code804n: "A16.07.002.011",
            title: "Восстановление зуба пломбой светового отверждения",
            toothNumber: 16,
            quantity: 1,
            priceKopecks: 450000,
            priceRub: 4500,
            applied: false,
          },
          {
            id: "srv-3",
            serviceCode: "B01.003.004.005",
            code804n: "B01.003.004.005",
            title: "Местная анестезия",
            toothNumber: 16,
            quantity: 1,
            priceKopecks: 50000,
            priceRub: 500,
            applied: false,
          },
        ]}
      />
    );

    assert.ok(html.includes("chairside-card-services"));
    assert.ok(html.includes("Смета услуг"));
    assert.ok(html.includes("A16.07.002.010"));
    assert.ok(html.includes("A16.07.002.011"));
    assert.ok(html.includes("B01.003.004.005"));
    assert.equal(html.includes("A25.07.001"), false);
    assert.ok(html.includes("Препарирование и медикаментозная обработка кариозной полости"));
    assert.ok(html.includes("Восстановление зуба пломбой светового отверждения"));
    assert.ok(html.includes("Местная анестезия"));
    assert.ok(html.includes("btn-apply-services"));
    assert.ok(html.includes("Добавить в смету"));
  });

  it("6. renders Medical Card SOAP Diary card with structured clinical sections when preset is selected", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        initialPresetIndex={0}
      />
    );

    assert.ok(html.includes("chairside-card-soap"));
    assert.ok(html.includes("Дневник приёма"));
    assert.ok(html.includes("Жалобы:"));
    assert.ok(html.includes("Объективно:"));
    assert.ok(html.includes("Диагноз:"));
    assert.ok(html.includes("План лечения:"));
    assert.ok(html.includes("K02.1 Кариес дентина (зуб 16)"));
    assert.ok(html.includes("btn-apply-soap"));
    assert.ok(html.includes("Применить в визит"));
  });

  it("6b. does NOT hallucinate SOAP diary or diagnosis on simple tooth selection (Zero Unprompted Caries)", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    assert.doesNotMatch(html, /chairside-card-soap/);
    assert.doesNotMatch(html, /K02\.1/);
    assert.ok(html.includes("Предложений пока нет"));
    assert.ok(html.includes("Диктовка готова"));
  });

  it("7. suppresses fake allergy clearance in presets and renders explicit caller safetyAlert (Mandate 8y/8x)", () => {
    const cariesPresetHtml = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        initialPresetIndex={0}
      />
    );

    assert.equal(cariesPresetHtml.includes("chairside-card-safety-alert"), false);
    assert.equal(cariesPresetHtml.includes("Аллергологический профиль проверен"), false);
    assert.equal(cariesPresetHtml.includes("не зафиксированы"), false);
    assert.equal(cariesPresetHtml.includes("Противопоказаний нет"), false);
    assert.equal(/Убистезин|Ubistesin|Filtek|Каласепт|Септопак|1051н|323-ФЗ|МРД|Air-Flow|Cleanic|Белак-F/i.test(cariesPresetHtml), false);
    assert.ok(cariesPresetHtml.includes("Количество: 1 карпула"));

    const hygienePresetHtml = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={11}
        initialPresetIndex={2}
      />
    );
    assert.equal(hygienePresetHtml.includes("chairside-card-safety-alert"), false);
    assert.equal(/Противопоказаний нет|Cleanic|Белак-F|Air-Flow|1051н|323-ФЗ/i.test(hygienePresetHtml), false);

    const explicitAlertHtml = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={26}
        initialSafetyAlert={{
          id: "real-alert-1",
          severity: "warning",
          title: "Рентген-контроль каналов",
          description: "Перед постоянной обтурацией выполните рентген-контроль рабочей длины каналов.",
          acknowledged: false,
        }}
      />
    );
    assert.ok(explicitAlertHtml.includes("chairside-card-safety-alert"));
    assert.ok(explicitAlertHtml.includes("Рентген-контроль каналов"));
    assert.ok(explicitAlertHtml.includes("btn-acknowledge-safety-alert"));
    assert.ok(explicitAlertHtml.includes("Понятно"));
  });

  it("7c. formats carpule counts with Russian pluralization and float-safe service totals without toxicity fields", () => {
    const cases: Array<[number, string]> = [
      [1, "Количество: 1 карпула"],
      [2, "Количество: 2 карпулы"],
      [5, "Количество: 5 карпул"],
      [1.5, "Количество: 1.5 карпулы"],
    ];
    for (const [count, expectedLabel] of cases) {
      const html = renderToString(
        <ChairsideCopilotHUD
          initialOpen={true}
          activeTooth={16}
          initialAnestheticProposal={{
            drugName: "Артикаин 4%",
            carpulesCount: count,
            applied: false,
          }}
        />
      );
      assert.ok(html.includes(expectedLabel));
      assert.equal(html.includes("МРД"), false);
    }

    const servicesHtml = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        initialServicesProposal={[
          {
            id: "srv-float",
            serviceCode: "A16.07.002",
            title: "Пломба светового отверждения",
            toothNumber: 16,
            quantity: 1,
            priceKopecks: 1999,
            priceRub: 19.99,
            applied: false,
          },
        ]}
      />
    );
    assert.match(servicesHtml, /19[.,]99/);
  });

  it("7b. does NOT hallucinate safety alerts or anesthetic proposal on simple tooth selection (Honest Waiting State)", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    assert.doesNotMatch(html, /chairside-card-safety-alert/);
    assert.doesNotMatch(html, /chairside-card-anesthetic/);
    assert.doesNotMatch(html, /Ультракаин/);
  });

  it("8. renders single Apply All control in footer with undoable autonomy note (Mandates 8e & 8k)", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    assert.ok(html.includes("btn-chairside-apply-all"));
    assert.ok(html.includes("Применить все предложения"));
    assert.ok(html.includes("btn-chairside-dismiss-all"));
    assert.ok(html.includes("Очистить предложения"));
    assert.ok(html.includes("chairside-autonomy-note"));
    assert.ok(html.includes("Изменения в карте можно отменить"));
  });

  it("8b. renders compact batch summary banner without duplicating the Apply All CTA", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        initialPresetIndex={0}
      />
    );

    assert.ok(html.includes("chairside-proposals-macro-banner"));
    assert.equal(html.includes("chairside-btn-macro-apply-all"), false);
    const applyAllMatches = html.match(/Применить все предложения/g) ?? [];
    assert.strictEqual(applyAllMatches.length, 1, "Apply All CTA must appear strictly once");
  });

  it("9. renders quick clinical presets chips (Caries, Pulpitis, Hygiene)", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    assert.ok(html.includes("btn-preset-caries-16"));
    assert.ok(html.includes("Кариес 16"));
    assert.ok(html.includes("btn-preset-pulpitis-26"));
    assert.ok(html.includes("Пульпит 16"));
    assert.ok(html.includes("btn-preset-hygiene"));
    assert.ok(html.includes("Профгигиена"));
    assert.equal(html.includes("Air-Flow"), false);
  });

  it("10. 7 Deadly Sins check: zero emojis, strictly Lucide vector icons in markup", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    // Ensure no cartoon emojis (e.g. 🦷, 💉, 💊, ⚠️, 🤖)
    const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    assert.doesNotMatch(html, emojiRegex);
  });

  it("11. Mandate 8e check: send button is NEVER disabled, input is accessible", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    const sendTags = findButtonTags(html).filter((tag) =>
      tag.includes("btn-chairside-send"),
    );
    assert.equal(sendTags.length, 1, "Expected exactly 1 btn-chairside-send button");
    assert.equal(hasDisabledAttrOnTag(sendTags[0] ?? ""), false, "Send button must never be disabled");
    assert.ok(html.includes("btn-chairside-mic"));
    assert.ok(html.includes("input-chairside-prompt"));
  });

  it("12. CSS & token audit: ChairsideCopilotHUD rendered HUD markup uses canonical classes and zero hardcoded hex inline styles", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    const styleAttrs = [...html.matchAll(/style="([^"]*)"/g)].map((m) => m[1] ?? "");
    for (const styleVal of styleAttrs) {
      assert.strictEqual(styleVal.match(/#[0-9a-fA-F]{3,8}\b/) ?? null, null);
    }
    assert.ok(html.includes("chairside-hud-panel"));
    assert.ok(html.includes("chairside-copilot-hud"));
  });

  it("13. Mandate 8l check: renders 44px compact capsule bar with chairside-hud-capsule", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        initialCompact={true}
        activeTooth={16}
      />
    );

    assert.ok(html.includes("chairside-hud-capsule"));
    assert.ok(html.includes("chairside-hud-panel--compact"));
    assert.ok(html.includes("btn-toggle-capsule-drawer"));
    assert.ok(html.includes("btn-capsule-mic"));
  });

  it("14. Mandate 8l check: renders live VU-meter sound wave with 5 equalizer bars", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    assert.ok(html.includes("chairside-vu-meter"));
    assert.ok(html.includes("chairside-vu-bar--1"));
    assert.ok(html.includes("chairside-vu-bar--2"));
    assert.ok(html.includes("chairside-vu-bar--3"));
    assert.ok(html.includes("chairside-vu-bar--4"));
    assert.ok(html.includes("chairside-vu-bar--5"));
    assert.ok(html.includes('aria-label="Индикатор звука микрофона"'));
  });

  it("15. Mandate 8l check: renders interactive live entity pills in compact capsule and avoids duplicate diagnosis pill in expanded mode", () => {
    const compactHtml = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        initialCompact={true}
        activeTooth={16}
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
          drugName: "Артикаин 4%",
          carpulesCount: 1,
          applied: false,
        }}
        initialSoapProposal={{
          complaint: "Боль",
          anamnesis: "Анамнез",
          objectiveStatus: "Статус",
          diagnosis: "K02.1 Кариес",
          treatmentPlan: "План",
          recommendations: "Рекомендации",
          applied: false,
        }}
      />
    );

    assert.ok(compactHtml.includes("chairside-hud-live-pills"));
    assert.ok(compactHtml.includes("live-pill-tooth"));
    assert.ok(compactHtml.includes("btn-remove-pill-tooth"));
    assert.ok(compactHtml.includes("Зуб 16 · Кариес дентина"));
    assert.equal(compactHtml.includes("Зуб 16: Кариес дентина (C2)"), false);
    assert.ok(compactHtml.includes("live-pill-diagnosis"));
    assert.ok(compactHtml.includes("btn-remove-pill-diagnosis"));
    assert.ok(compactHtml.includes("live-pill-anesthetic"));
    assert.ok(compactHtml.includes("btn-remove-pill-anesthetic"));
    assert.ok(compactHtml.includes("live-pill-services"));
    assert.ok(compactHtml.includes("btn-remove-pill-services"));

    const expandedHtml = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        initialPresetIndex={0}
      />
    );
    assert.ok(expandedHtml.includes("Зуб 16 · Кариес дентина"));
    assert.equal(expandedHtml.includes("live-pill-diagnosis"), false);
    assert.equal(expandedHtml.includes("IDS-02-THERAPY"), false);
    assert.ok(expandedHtml.includes("На лечение кариеса"));
    assert.equal(expandedHtml.includes("Команда ассистенту..."), false);
    assert.ok(expandedHtml.includes('placeholder="Запись или вопрос"'));
  });

  it("16. Mandate 8l check: renders quick apply button in capsule with Enter shortcut", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    assert.ok(html.includes("btn-capsule-apply-scheme"));
    assert.ok(html.includes("Применить к схеме"));
    assert.ok(html.includes("chairside-capsule-kbd"));
    assert.ok(html.includes("↵"));
  });

  it("17. Wave 4.1 TTS parity: renders calm Secondary 'Озвучивать ответы' toggle (default off), >=44px mobile touch target, and zero dev jargon", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        patientName="Пациент Тест"
      />
    );

    const ttsTag = findButtonTags(html).find((tag) =>
      tag.includes('data-testid="chairside-tts-auto-toggle"'),
    );
    assert.ok(ttsTag, "TTS toggle button tag must exist");
    assert.ok(ttsTag.includes('aria-label="Озвучивать ответы"'), "TTS toggle label must match default off state");
    assert.ok(ttsTag.includes('aria-pressed="false"'), "TTS toggle MUST default to aria-pressed=false");
    assert.ok(ttsTag.includes("max-md:min-h-[44px]"), "TTS toggle must have >=44px mobile height");
    assert.ok(ttsTag.includes("max-md:min-w-[44px]"), "TTS toggle must have >=44px mobile width");

    // Empty HUD must NOT show glowing Primary CTA (calm Secondary while unlocked per Mandate 8e)
    const emptyButtonTags = findButtonTags(html);
    const emptyPrimaryTags = emptyButtonTags.filter(
      (tag) => tag.includes("bg-[var(--primary)]") && tag.includes("text-[var(--primary-fg)]"),
    );
    const emptyLegacyWhitePrimary = emptyButtonTags.filter(
      (tag) => tag.includes("bg-[var(--primary)]") && tag.includes("text-white"),
    );
    assert.strictEqual(emptyPrimaryTags.length, 0, `Empty HUD should use Secondary CTA, found ${emptyPrimaryTags.length} Primary`);
    assert.strictEqual(emptyLegacyWhitePrimary.length, 0, "Empty HUD must not regress to unreadable bg-[var(--primary)] + text-white");

    // When a proposal IS active, strictly 1 Primary CTA renders using --primary-fg (footer apply-all is Primary; TTS toggle is Secondary)
    const populatedHtml = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        patientName="Пациент Тест"
        initialPresetIndex={0}
      />
    );
    assert.ok(populatedHtml.includes('data-testid="chairside-btn-apply-all"'));
    const populatedButtonTags = findButtonTags(populatedHtml);
    const populatedPrimaryTags = populatedButtonTags.filter(
      (tag) => tag.includes("bg-[var(--primary)]") && tag.includes("text-[var(--primary-fg)]"),
    );
    const populatedLegacyWhitePrimary = populatedButtonTags.filter(
      (tag) => tag.includes("bg-[var(--primary)]") && tag.includes("text-white"),
    );
    assert.strictEqual(populatedPrimaryTags.length, 1, `Expected strictly 1 Primary CTA in populated HUD, found ${populatedPrimaryTags.length}`);
    assert.ok(populatedPrimaryTags[0]?.includes('data-testid="chairside-btn-apply-all"'), "Single Primary CTA must be chairside-btn-apply-all");
    assert.strictEqual(populatedLegacyWhitePrimary.length, 0, "Populated HUD must not regress to legacy bg-[var(--primary)] + text-white");

    // Zero banned dev jargon / regulatory codes in visible text
    const visibleText = html.replace(/<[^>]+>/g, " ");
    assert.strictEqual(
      /(043\/у|804н|54-ФЗ|1 клик|Speech-to-Text|Gemini|Whisper|ReAct|WebSocket|BiDi|\bSTT\b|\bTTS\b|\bLLM\b|\bAPI\b|\bUUID\b)/i.test(visibleText),
      false,
      "HUD visible text must contain zero banned dev jargon",
    );
  });
});

