/**
 * DENTE Dental CRM — CT Planning panels UI Kit render proof.
 *
 * Реальный рендер боевых панелей КТ-планирования (renderToString):
 * контролы обязаны быть каноническими DenteButton (класс dente-ui-btn),
 * тексты/aria/testid исходных панелей сохранены 1:1.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { hasDisabledButtonAttr } from "./helpers/htmlButtonAssertions.js";

import {
	ctPlanningArtifactCommands,
	type CtPlanningArtifactCommandState,
} from "../ctPlanningArtifactCommands";
import { CtPlanningArtifactPanel } from "../ctPlanningArtifactPanel";
import { ctImplantLibrary } from "../ctPlanningCatalog";
import { CtPlanningImplantLibraryPanel } from "../ctPlanningImplantLibraryPanel";
import { CtPlanningPlanBoardPanel } from "../ctPlanningPlanBoardPanel";
import { CtPlanningQuickActionsPanel } from "../ctPlanningQuickActionsPanel";
import { buildCtPlanningTaskSnapshot } from "../ctPlanningState";
import { CtPlanningTaskBoardPanel } from "../ctPlanningTaskBoardPanel";

describe("CtPlanning panels render on DenteButton (UI Kit migration)", () => {
	it("ImplantLibrary renders one DenteButton card per catalog item", () => {
		const html = renderToString(
			<CtPlanningImplantLibraryPanel
				effectiveSelectedImplantId="__none__"
				setLocalSelectedImplantId={() => {}}
			/>,
		);
		assert.ok(html.includes("Библиотека имплантов"));
		assert.ok(html.includes("dente-ui-btn"));
		const buttonCount = html.match(/<button/g)?.length ?? 0;
		assert.equal(buttonCount, ctImplantLibrary.length);
		assert.ok(html.includes("aria-pressed"));
	});

	it("QuickActions renders locked actions disabled without a volume", () => {
		const html = renderToString(
			<CtPlanningQuickActionsPanel
				canPlan={false}
				activeQuickActionId={null}
				onActivateTool={() => {}}
			/>,
		);
		assert.ok(html.includes("dente-ui-btn"));
		assert.ok(html.includes("нужна КТ-серия"));
		assert.equal(hasDisabledButtonAttr(html), true);
	});

	it("ArtifactPanel renders a DenteButton create action per command state", () => {
		const states: CtPlanningArtifactCommandState[] =
			ctPlanningArtifactCommands.map((command) => ({
				command,
				status: "draft",
				count: 0,
				draftCount: 1,
				statusLabel: "Черновик",
				actionLabel: "Создать",
				blocker: null,
			}));
		const html = renderToString(
			<CtPlanningArtifactPanel commands={states} onCreateArtifact={() => {}} />,
		);
		assert.ok(html.includes("Разметки плана"));
		assert.ok(html.includes("dente-ui-btn"));
		assert.ok(html.includes("Создать"));
	});

	it("PlanBoard renders empty-plan board without crashing on nulls", () => {
		const html = renderToString(
			<CtPlanningPlanBoardPanel
				canPlan={false}
				selectedImplant={null}
				activeQuickAction={null}
				activeActionArtifactStates={[]}
				activeActionNextArtifact={null}
				toolStateBundle={null}
				bundleSummary="Пакет не собран"
			/>,
		);
		assert.ok(html.includes('data-testid="ct-planning-plan-board"'));
		assert.ok(html.includes("не выбран"));
	});

	it("TaskBoard renders filter pills and create-task action on DenteButton", () => {
		const snapshot = buildCtPlanningTaskSnapshot({
			canPlan: false,
			activeTool: null,
			selectedImplantId: null,
			toolStateBundle: null,
		});
		const html = renderToString(
			<CtPlanningTaskBoardPanel planningSnapshot={snapshot} />,
		);
		assert.ok(html.includes('data-testid="ct-planning-filter-all"'));
		assert.ok(html.includes('data-testid="ct-planning-filter-active"'));
		assert.ok(html.includes('data-testid="ct-planning-filter-completed"'));
		assert.ok(html.includes('data-testid="ct-planning-create-crm-task-btn"'));
		assert.ok(html.includes("В задачи"));
		assert.ok(html.includes("dente-ui-btn"));
	});
});
