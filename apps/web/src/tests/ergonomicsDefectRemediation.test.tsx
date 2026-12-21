import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OneCExportButton } from "../components/finance/OneCExportButton";
import { PediatricMixedDentitionModal } from "../components/odontogram/PediatricMixedDentitionModal";
import { CbctHotkeysStatusBar } from "../components/radiology/CbctHotkeysStatusBar";
import { TelephonyDrawer } from "../components/telephony/TelephonyDrawer";
import { TelephonyDrawerTabs } from "../components/telephony/drawerModules/TelephonyDrawerTabs";
import { ScheduleView } from "../ScheduleView";
import { AppLogicProvider } from "../contexts/AppLogicContext";

describe("Frontend Ergonomics & Layout Defects Remediation", () => {
  it("2. CbctHotkeysStatusBar: unglued 'Shift+ЛКМ Вращение' with strict inline gap", () => {
    const html = renderToStaticMarkup(
      createElement(CbctHotkeysStatusBar, {
        activeViewport: "axial",
        isHelpOpen: true,
        onToggleHelp: () => {},
      }),
    );

    assert.ok(
      !html.includes("Shift+ЛКМВращение"),
      "Status bar must NOT contain glued text 'Shift+ЛКМВращение'",
    );
    assert.ok(
      html.includes("Shift+ЛКМ") && html.includes("Вращение"),
      "Status bar must contain both 'Shift+ЛКМ' and 'Вращение'",
    );
    assert.ok(
      html.includes("justify-between"),
      "Hotkey rows must separate key badges from action labels cleanly",
    );
  });

  it("3. TelephonyDrawer & TelephonyDrawerTabs render closed boundary and non-blocking tablist cleanly", () => {
    const closedDrawerHtml = renderToStaticMarkup(
      createElement(TelephonyDrawer, {
        isOpen: false,
        onClose: () => {},
      }),
    );
    assert.equal(closedDrawerHtml, "", "Closed TelephonyDrawer must render empty markup");

    const tabsHtml = renderToStaticMarkup(
      createElement(TelephonyDrawerTabs, {
        activeTab: "call",
        onSelectTab: () => {},
      }),
    );
    assert.ok(tabsHtml.includes('role="tablist"'), "TelephonyDrawerTabs must expose accessible tablist");
    assert.ok(tabsHtml.includes('data-testid="telephony-tab-call"'));
    assert.ok(tabsHtml.includes('data-testid="telephony-tab-journal"'));
    assert.ok(tabsHtml.includes('aria-selected="true"'));
  });

  it("4. ScheduleView: displays informative EmptyState with retry button when disconnected", () => {
    const html = renderToStaticMarkup(
      createElement(AppLogicProvider, {
        value: {},
        children: createElement(ScheduleView, {
          dashboard: undefined,
          loadDashboard: async () => {},
          sortedAppointments: [],
        }),
      }),
    );

    assert.ok(
      html.includes("schedule-view-disconnected-state"),
      "Must render schedule-view-disconnected-state when dashboard is missing",
    );
    assert.ok(
      html.includes("Нет связи с сервером"),
      "Must display 'Нет связи с сервером' title in empty state",
    );
    assert.ok(
      html.includes("Повторить подключение"),
      "Must display 'Повторить подключение' button in empty state",
    );
    assert.ok(
      html.includes("btn-retry-schedule-connection"),
      "Must have data-testid='btn-retry-schedule-connection'",
    );
  });

  it("6. Pediatrics tabs overflow-x & age slider compact brackets; 1C button inline-flex center", () => {
    // 1. PediatricMixedDentitionModal
    const pediaHtml = renderToStaticMarkup(
      createElement(PediatricMixedDentitionModal, {
        isOpen: true,
        onClose: () => {},
      }),
    );

    assert.ok(
      pediaHtml.includes("overflow-x: auto") || pediaHtml.includes("overflow-x:auto") || pediaHtml.includes("overflow-x-auto"),
      "Pediatric modal tabs container must support horizontal scrolling without wrapping",
    );
    assert.ok(
      pediaHtml.includes("flex-shrink: 0") || pediaHtml.includes("flex-shrink:0") || pediaHtml.includes("shrink-0"),
      "Pediatric modal tabs must have flex-shrink: 0",
    );
    assert.ok(
      pediaHtml.includes("hidden sm:inline"),
      "Age slider scale must hide verbose text in brackets on mobile (<640px)",
    );
    assert.ok(
      pediaHtml.includes("Сроки смены</span>") && pediaHtml.includes("Cariogram</span>"),
      "Pediatric modal tabs must include compact mobile labels 'Сроки смены' and 'Cariogram'",
    );
    // Verify non-overlapping flex layout contract of ResponsiveModalSurface:
    // footer is a shrink-0 flex sibling below flex-1 min-h-0 overflow-y-auto body,
    // so sticky/fixed pb-28 clearance hack is unnecessary and must not reappear.
    assert.ok(
      pediaHtml.includes("flex flex-col overflow-hidden"),
      "Pediatric modal root dialog must constrain height via flex-col overflow-hidden",
    );
    assert.ok(
      pediaHtml.includes('data-dente-modal-body="true"') &&
        pediaHtml.includes("flex-1 min-h-0") &&
        pediaHtml.includes("overflow-y-auto"),
      "Pediatric modal scroll body must be a flexible scrolling region (flex-1 min-h-0 overflow-y-auto)",
    );
    assert.ok(
      pediaHtml.includes("modal-footer") && pediaHtml.includes("shrink-0"),
      "Pediatric modal footer must be a non-shrinking flex sibling (shrink-0) rather than an overlapping overlay",
    );

    // 2. OneCExportButton
    const btnHtml = renderToStaticMarkup(
      createElement(OneCExportButton, {
        actNumber: "АКТ-2026-101",
        items: [],
        totalRub: 1000,
      }),
    );

    assert.ok(
      btnHtml.includes("display: inline-flex") || btnHtml.includes("display:inline-flex") || btnHtml.includes("inline-flex"),
      "OneCExportButton must use inline-flex alignment",
    );
    assert.ok(
      btnHtml.includes("gap: 6px") || btnHtml.includes("gap:6px") || btnHtml.includes("gap-1.5"),
      "OneCExportButton must have 6px physical gap between icon and text",
    );
  });
});