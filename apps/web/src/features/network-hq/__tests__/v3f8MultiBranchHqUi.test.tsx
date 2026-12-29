/**
 * v3f8MultiBranchHqUi.test.tsx — Поведенческие тесты мультифилиальной сети клиник и режима соло-врача.
 */

import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, it } from "node:test";
import { useSettingsStore } from "../../../store/settingsStore.js";
import { BranchContextSwitcher, type BranchItem } from "../../../workspaceShellModules/topBarModules/BranchSelector.js";
import {
	InterBranchClearingPanel,
	evaluateInterBranchInnShield,
} from "../InterBranchClearingPanel.js";
import {
	defaultPeriodBounds,
	formatRuDateLabel,
	NetworkHqDashboardTab,
} from "../NetworkHqDashboardTab.js";
import { NetworkAvailableSlotsPanel } from "../NetworkAvailableSlotsPanel.js";
import { CrossOrgEmrConsentsCard } from "../CrossOrgEmrConsentsCard.js";

const SAMPLE_BRANCHES: readonly BranchItem[] = [
	{
		id: "11111111-1111-4111-8111-111111111111",
		name: "ДЕНТЕ Центр",
		address: "ул. Тверская, 12",
		chairCount: 5,
		legalInn: "7701234567",
	},
	{
		id: "22222222-2222-4222-8222-222222222222",
		name: "ДЕНТЕ Юг",
		address: "пр. Вернадского, 8",
		chairCount: 3,
		legalInn: "7709998877",
	},
];

describe("Мультифилиальный контур HQ и скрытие для соло-врача", () => {
	const initialMode = useSettingsStore.getState().clinicMode;

	afterEach(() => {
		useSettingsStore.getState().setClinicMode(initialMode);
	});

	it("Полный сетевой слой (переключатель, HQ-таб, клиринг, сетевые окна, согласия) не рендерится в режиме solo_doctor", () => {
		useSettingsStore.getState().setClinicMode("solo_doctor");

		const switcherHtml = renderToStaticMarkup(
			<BranchContextSwitcher
				clinicModeOverride="solo_doctor"
				branchesOverride={SAMPLE_BRANCHES}
			/>,
		);
		const hqHtml = renderToStaticMarkup(<NetworkHqDashboardTab />);
		const clearingHtml = renderToStaticMarkup(<InterBranchClearingPanel />);
		const slotsHtml = renderToStaticMarkup(
			<NetworkAvailableSlotsPanel
				durationMinutes={30}
				onSelectNetworkSlot={() => {}}
			/>,
		);
		const consentsHtml = renderToStaticMarkup(
			<CrossOrgEmrConsentsCard patientId="p-1" showFranchiseLinks />,
		);

		assert.equal(switcherHtml, "");
		assert.equal(hqHtml, "");
		assert.equal(clearingHtml, "");
		assert.equal(slotsHtml, "");
		assert.equal(consentsHtml, "");
	});

	it("ИНН-щит разрешает перенос при совпадении ИНН и блокирует при разных ИНН без технического жаргона", () => {
		const sameInn = evaluateInterBranchInnShield("7701234567", "7701234567");
		assert.equal(sameInn.hasInnConflict, false);
		assert.equal(sameInn.message, null);

		const diffInn = evaluateInterBranchInnShield("7701234567", "7709998877");
		assert.equal(diffInn.hasInnConflict, true);
		assert.ok(diffInn.message && diffInn.message.includes("разным юрлицам"));
		assert.ok(!diffInn.message.includes("54-ФЗ"), "В тексте щита запрещён шифр 54-ФЗ");
	});

	it("Переключатель филиалов корректно разделяет режим Все филиалы (HQ) для руководителя и филиал для врача", () => {
		const ownerHtml = renderToStaticMarkup(
			<BranchContextSwitcher
				clinicModeOverride="network_clinic"
				roleOverride="owner"
				activeClinicIdOverride={null}
				branchesOverride={SAMPLE_BRANCHES}
			/>,
		);
		assert.ok(ownerHtml.includes("Все филиалы (HQ)"));
		assert.ok(ownerHtml.includes("branch-selector-button"));

		const doctorHtml = renderToStaticMarkup(
			<BranchContextSwitcher
				clinicModeOverride="network_clinic"
				roleOverride="doctor"
				activeClinicIdOverride={SAMPLE_BRANCHES[1]?.id}
				branchesOverride={SAMPLE_BRANCHES}
			/>,
		);
		assert.ok(doctorHtml.includes("ДЕНТЕ Юг"));
		assert.ok(!doctorHtml.includes("Все филиалы (HQ)"));
	});

	it("Панель межклинических согласий рендерит чистый клинический интерфейс без запрещённого жаргона", () => {
		const html = renderToStaticMarkup(
			<CrossOrgEmrConsentsCard
				patientId="11111111-1111-4111-8111-111111111111"
				patientName="Иванов И.И."
				forceVisible={true}
				showFranchiseLinks={true}
			/>,
		);

		assert.ok(html.includes("cross-org-emr-consents-card"));
		assert.ok(html.includes("Иванов И.И."));
		assert.ok(!html.includes("152-ФЗ"));
		assert.ok(!html.includes("UUID"));
	});

	it("Период по умолчанию в NetworkHqDashboardTab использует локальную дату (без UTC-сдвига) и RU-формат ДД.ММ.ГГГГ", () => {
		const lateNightLocal = new Date(2026, 11, 7, 1, 15, 0);
		const bounds = defaultPeriodBounds(lateNightLocal);
		assert.equal(bounds.from, "2026-12-01");
		assert.equal(bounds.to, "2026-12-07");
		assert.equal(formatRuDateLabel("2026-12-01"), "01.12.2026");
		assert.equal(formatRuDateLabel("2026-12-07"), "07.12.2026");
	});
});
