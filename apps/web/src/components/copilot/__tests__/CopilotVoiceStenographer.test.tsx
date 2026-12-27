import React from "react";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToString } from "react-dom/server";
import { findButtonTags, hasDisabledAttrOnTag } from "../../../tests/helpers/htmlButtonAssertions.js";
import { CopilotVoiceStenographer } from "../CopilotVoiceStenographer";

describe("CopilotVoiceStenographer Unit Tests & Mandate 8e Autonomy", () => {
  it("1. renders CopilotVoiceStenographer with title, patient name, and drag handle", () => {
    const html = renderToString(
      <CopilotVoiceStenographer
        isOpen={true}
        patientName="Петров П.П."
        activeTooth={16}
      />
    );

    assert.ok(html.includes("copilot-voice-stenographer"));
    assert.ok(html.includes("Голосовой стенограф приёма"));
    assert.ok(html.includes("Петров П.П."));
    assert.ok(html.includes("Зуб 16"));
    assert.ok(html.includes("copilot-stenographer-drag-handle"));
  });

  it("2. renders audio VU-meter equalizer wave and mic toggle", () => {
    const html = renderToString(
      <CopilotVoiceStenographer
        isOpen={true}
      />
    );

    assert.ok(html.includes("copilot-stenographer-vu-meter"));
    assert.ok(html.includes("copilot-vu-bar"));
    assert.ok(html.includes("stenographer-mic-toggle"));
  });

  it("3. Mandate 8e check: action button 'Применить в карту' is never disabled", () => {
    const html = renderToString(
      <CopilotVoiceStenographer
        isOpen={true}
      />
    );

    assert.ok(html.includes("stenographer-apply-btn"));
    assert.ok(html.includes("Применить в карту"));
    // Ensure button is not disabled
    const applyTag = findButtonTags(html).find((tag) => tag.includes('data-testid="stenographer-apply-btn"')) ?? "";
    assert.ok(applyTag.length > 0, "Apply button tag must exist");
    assert.equal(hasDisabledAttrOnTag(applyTag), false, "Apply button must never be disabled");
  });

  it("4. renders in embedded mode without modal wrappers", () => {
    const html = renderToString(
      <CopilotVoiceStenographer
        isOpen={true}
        embedded={true}
      />
    );

    assert.ok(html.includes("copilot-voice-stenographer--embedded"));
    assert.ok(!html.includes("copilot-voice-stenographer--modal"));
  });

  it("5. closed CopilotVoiceStenographer renders empty markup and omits active backdrop", () => {
    const html = renderToString(
      <CopilotVoiceStenographer
        isOpen={false}
        patientName="Петров П.П."
      />
    );
    assert.equal(html, "");
  });

  it("6. 7 Deadly Sins check: zero cartoon emojis in markup", () => {
    const html = renderToString(
      <CopilotVoiceStenographer
        isOpen={true}
        patientName="Сидорова С.С."
        activeTooth={24}
      />
    );

    const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    assert.ok(!emojiRegex.test(html), "Markup must contain zero cartoon emojis");
  });
});
