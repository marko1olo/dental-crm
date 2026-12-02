import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ModalOrchestrator } from "../../../app/ModalOrchestrator";
import {
	resolveModalSurfaceFromLocation,
	useModalOrchestratorStore,
} from "../../../store/modalOrchestratorStore";

/**
 * Единый ModalOrchestrator + URL-резолвер студий (Wave F1-B).
 * Дефолтный роут без студийных параметров обязан рендериться в пустоту
 * без запуска сиротских Standalone-лаунчеров.
 */
describe("ModalOrchestrator & Route Studio Resolution Unit Tests", () => {
	afterEach(() => {
		useModalOrchestratorStore.getState().closeAll();
	});

	it("ModalOrchestrator renders empty markup when no surface is active", () => {
		useModalOrchestratorStore.getState().closeAll();
		const html = renderToStaticMarkup(React.createElement(ModalOrchestrator));
		assert.equal(html, "");
	});

	it("resolveModalSurfaceFromLocation resolves default empty route to null and studio URL to typed surface", () => {
		assert.equal(resolveModalSurfaceFromLocation("", ""), null);
		assert.equal(resolveModalSurfaceFromLocation("?stand=cashbox", "")?.kind, "cashbox");
		assert.equal(resolveModalSurfaceFromLocation("", "#consents")?.kind, "consents");
	});
});
