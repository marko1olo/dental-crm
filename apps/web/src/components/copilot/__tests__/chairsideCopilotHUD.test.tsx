/**
 * chairsideCopilotHUD.test.tsx - Unit tests for Chairside AI Copilot HUD & Omnibar (Mandates 8c, 8d, 8e, 8k, 8n).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { ChairsideCopilotHUD } from "../ChairsideCopilotHUD";
import { findButtonTags } from "../../../tests/helpers/htmlButtonAssertions.js";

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
  toBeNull: () => {
    assert.strictEqual(actual, null);
  },
  not: {
    toMatch: (regex: RegExp) => {
      assert.ok(!regex.test(String(actual)), `Expected string not to match ${regex}`);
    },
  },
});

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

    expect(html).toContain("chairside-copilot-hud");
    expect(html).toContain("Ассистент у кресла");
    expect(html).toContain("В кресле");
    expect(html).toContain("btn-chairside-hud-dock-toggle");
    expect(html).toContain("btn-chairside-hud-minimize");
    expect(html).toContain("btn-chairside-hud-close");
    expect(html).toContain("Иванов И.И.");
  });

  it("1b. renders 'Пациент не выбран' empty state when patientName is not provided (Zero Fake Ivanov)", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        initialDocked={false}
        activeTooth={16}
      />
    );

    expect(html).toContain("Пациент не выбран");
    assert.ok(!html.includes("Иванов И.И."), "Фейковый Иванов не должен рендериться при отсутствии пациента");
  });

  it("1c. renders clean neutral empty state when no active tooth is selected (Zero Hallucinated Tooth 16)", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        initialDocked={false}
      />
    );

    expect(html).toContain("Пациент не выбран");
    expect(html).toContain("Диктовка готова");
    expect(html).toContain("chairside-empty-proposals");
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

    expect(floatingHtml).toContain("chairside-copilot-hud-minimized");
    expect(floatingHtml).toContain("chairside-copilot-hud--floating");
    expect(floatingHtml).toContain("btn-chairside-hud-expand");
    expect(floatingHtml).toContain("chairside-hud-pill");
    expect(floatingHtml).toContain("Ассистент у кресла");
    expect(floatingHtml).toContain("Готов");
    assert.equal(floatingHtml.includes("chairside-hud-panel"), false, "Expanded panel must not render while minimized");
    assert.equal(floatingHtml.includes("chairside-hud-capsule"), false, "Capsule bar must not render while minimized");

    const dockedHtml = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        initialDocked={true}
        initialMinimized={true}
      />
    );
    expect(dockedHtml).toContain("chairside-copilot-hud--docked");
    expect(dockedHtml).toContain("btn-chairside-hud-expand");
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

    expect(html).toContain("chairside-thought-stream");
    expect(html).toContain("Ассистент");
    assert.equal(html.includes("Размышления ИИ"), false);
    expect(html).toContain("готово");

    // All 4 thought stream steps must be rendered
    expect(html).toContain("Проверка аллергического статуса и лекарственной безопасности DDI");
    expect(html).toContain("Сверка диагноза МКБ-10");
    expect(html).toContain("K02.1 Кариес дентина");
    expect(html).toContain("Расчет стоимости услуг по прейскуранту");
    expect(html).toContain("Формирование клинического протокола приёма");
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

    expect(html).toContain("chairside-thought-stream");
    expect(html).toContain("Ассистент");
    expect(html).toContain("Назовите жалобы или выберите подсказку");
    assert.equal(html.includes("готовый сценарий"), false);
    const thoughtMatch = html.match(/data-testid="chairside-thought-stream"[^>]*>([\s\S]*?)<\/div>/);
    assert.ok(thoughtMatch?.[1], "thought stream markup must exist");
    assert.equal(thoughtMatch[1].includes("truncate"), false);
    assert.equal(html.includes("Размышления ИИ"), false);
    assert.equal(html.includes("готов к работе"), false);
    assert.equal(html.includes("Готов к работе"), false);
    assert.equal(html.includes("..."), false);
    expect(html).toContain(">Смирнова А. С.<");
    assert.equal(html.includes(">Смирнова Анна Сергеевна<"), false);
    expect(html).toContain("Аллергия: пенициллины (Амоксиклав)");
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

    expect(html).toContain("chairside-card-odontogram");
    expect(html).toContain("Зуб 16");
    expect(html).toContain("Кариес дентина (C2)");
    expect(html).toContain("btn-apply-tooth");
    expect(html).toContain("Применить к зубу");
  });

  it("4b. does NOT hallucinate tooth proposals or caries C2 on simple tooth selection (Mandate 8z Honest Empty State)", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    expect(html).not.toMatch(/chairside-card-odontogram/);
    expect(html).not.toMatch(/chairside-card-services/);
    expect(html).not.toMatch(/Кариес дентина \(C2\)/);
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

    expect(html).toContain("chairside-card-services");
    expect(html).toContain("Смета услуг");
    expect(html).toContain("A16.07.002.010");
    expect(html).toContain("A16.07.002.011");
    expect(html).toContain("B01.003.004.005");
    assert.equal(html.includes("A25.07.001"), false);
    expect(html).toContain("Препарирование и медикаментозная обработка кариозной полости");
    expect(html).toContain("Восстановление зуба пломбой светового отверждения");
    expect(html).toContain("Местная анестезия");
    expect(html).toContain("btn-apply-services");
    expect(html).toContain("Добавить в смету");
  });

  it("6. renders Medical Card SOAP Diary card with structured clinical sections when preset is selected", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        initialPresetIndex={0}
      />
    );

    expect(html).toContain("chairside-card-soap");
    expect(html).toContain("Дневник приёма");
    expect(html).toContain("Жалобы:");
    expect(html).toContain("Объективно:");
    expect(html).toContain("Диагноз:");
    expect(html).toContain("План лечения:");
    expect(html).toContain("K02.1 Кариес дентина (зуб 16)");
    expect(html).toContain("btn-apply-soap");
    expect(html).toContain("Применить в визит");
  });

  it("6b. does NOT hallucinate SOAP diary or diagnosis on simple tooth selection (Zero Unprompted Caries)", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    expect(html).not.toMatch(/chairside-card-soap/);
    expect(html).not.toMatch(/K02\.1/);
    expect(html).toContain("Пока нет записей в карте");
    expect(html).toContain("Диктовка готова");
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
    expect(cariesPresetHtml).toContain("Количество: 1 карпула");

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
    expect(explicitAlertHtml).toContain("chairside-card-safety-alert");
    expect(explicitAlertHtml).toContain("Рентген-контроль каналов");
    expect(explicitAlertHtml).toContain("btn-acknowledge-safety-alert");
    expect(explicitAlertHtml).toContain("Принять к сведению");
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
      expect(html).toContain(expectedLabel);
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

    expect(html).not.toMatch(/chairside-card-safety-alert/);
    expect(html).not.toMatch(/chairside-card-anesthetic/);
    expect(html).not.toMatch(/Ультракаин/);
  });

  it("8. renders single Apply All control in footer with undoable autonomy note (Mandates 8e & 8k)", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    expect(html).toContain("btn-chairside-apply-all");
    expect(html).toContain("Применить все предложения");
    expect(html).toContain("btn-chairside-dismiss-all");
    expect(html).toContain("Сброс");
    expect(html).toContain("chairside-autonomy-note");
    expect(html).toContain("Изменения в карте можно отменить");
  });

  it("8b. renders compact batch summary banner without duplicating the Apply All CTA", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        initialPresetIndex={0}
      />
    );

    expect(html).toContain("chairside-proposals-macro-banner");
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

    expect(html).toContain("btn-preset-caries-16");
    expect(html).toContain("Кариес 16");
    expect(html).toContain("btn-preset-pulpitis-26");
    expect(html).toContain("Пульпит 26");
    expect(html).toContain("btn-preset-hygiene");
    expect(html).toContain("Профгигиена");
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
    expect(html).not.toMatch(emojiRegex);
  });

  it("11. Mandate 8e check: send button is NEVER disabled, input is accessible", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    expect(html).toContain("btn-chairside-send");
    // Ensure send button does NOT have disabled attribute (strip class="..." so Tailwind disabled: variants do not collide)
    expect(html.replace(/class="[^"]*"/g, "")).not.toMatch(/btn-chairside-send[^>]*disabled|disabled[^>]*btn-chairside-send/);
    expect(html).toContain("btn-chairside-mic");
    expect(html).toContain("input-chairside-prompt");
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
      expect(styleVal.match(/#[0-9a-fA-F]{3,8}\b/) ?? null).toBeNull();
    }
    expect(html).toContain("chairside-hud-panel");
    expect(html).toContain("chairside-copilot-hud");
  });

  it("13. Mandate 8l check: renders 44px compact capsule bar with chairside-hud-capsule", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        initialCompact={true}
        activeTooth={16}
      />
    );

    expect(html).toContain("chairside-hud-capsule");
    expect(html).toContain("chairside-hud-panel--compact");
    expect(html).toContain("btn-toggle-capsule-drawer");
    expect(html).toContain("btn-capsule-mic");
  });

  it("14. Mandate 8l check: renders live VU-meter sound wave with 5 equalizer bars", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    expect(html).toContain("chairside-vu-meter");
    expect(html).toContain("chairside-vu-bar--1");
    expect(html).toContain("chairside-vu-bar--2");
    expect(html).toContain("chairside-vu-bar--3");
    expect(html).toContain("chairside-vu-bar--4");
    expect(html).toContain("chairside-vu-bar--5");
    expect(html).toContain("aria-label=\"Индикатор звука микрофона\"");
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

    expect(compactHtml).toContain("chairside-hud-live-pills");
    expect(compactHtml).toContain("live-pill-tooth");
    expect(compactHtml).toContain("btn-remove-pill-tooth");
    expect(compactHtml).toContain("Зуб 16 · Кариес дентина");
    assert.equal(compactHtml.includes("Зуб 16: Кариес дентина (C2)"), false);
    expect(compactHtml).toContain("live-pill-diagnosis");
    expect(compactHtml).toContain("btn-remove-pill-diagnosis");
    expect(compactHtml).toContain("live-pill-anesthetic");
    expect(compactHtml).toContain("btn-remove-pill-anesthetic");
    expect(compactHtml).toContain("live-pill-services");
    expect(compactHtml).toContain("btn-remove-pill-services");

    const expandedHtml = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        initialPresetIndex={0}
      />
    );
    expect(expandedHtml).toContain("Зуб 16 · Кариес дентина");
    assert.equal(expandedHtml.includes("live-pill-diagnosis"), false);
    assert.equal(expandedHtml.includes("IDS-02-THERAPY"), false);
    expect(expandedHtml).toContain("На лечение кариеса");
    assert.equal(expandedHtml.includes("Команда ассистенту..."), false);
    expect(expandedHtml).toContain('placeholder="Запись или вопрос"');
  });

  it("16. Mandate 8l check: renders quick apply button in capsule with Enter shortcut", () => {
    const html = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
      />
    );

    expect(html).toContain("btn-capsule-apply-scheme");
    expect(html).toContain("Применить к схеме");
    expect(html).toContain("chairside-capsule-kbd");
    expect(html).toContain("↵");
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
    const emptyPrimaryBgMatches = html.match(/bg-\[var\(--primary\)\][^"]*text-white/g) ?? [];
    assert.strictEqual(emptyPrimaryBgMatches.length, 0, `Empty HUD should use Secondary CTA, found ${emptyPrimaryBgMatches.length} Primary`);

    // When a proposal IS active, strictly 1 Primary CTA renders (footer apply-all is Primary; TTS toggle is Secondary)
    const populatedHtml = renderToString(
      <ChairsideCopilotHUD
        initialOpen={true}
        activeTooth={16}
        patientName="Пациент Тест"
        initialPresetIndex={0}
      />
    );
    assert.ok(populatedHtml.includes('data-testid="chairside-btn-apply-all"'));
    const primaryBgMatches = populatedHtml.match(/bg-\[var\(--primary\)\][^"]*text-white/g) ?? [];
    assert.strictEqual(primaryBgMatches.length, 1, `Expected strictly 1 Primary CTA in populated HUD, found ${primaryBgMatches.length}`);

    // Zero banned dev jargon / regulatory codes in visible text
    const visibleText = html.replace(/<[^>]+>/g, " ");
    assert.strictEqual(
      /(043\/у|804н|54-ФЗ|1 клик|Speech-to-Text|Gemini|Whisper|ReAct|WebSocket|BiDi|\bSTT\b|\bTTS\b|\bLLM\b|\bAPI\b|\bUUID\b)/i.test(visibleText),
      false,
      "HUD visible text must contain zero banned dev jargon",
    );
  });
});

