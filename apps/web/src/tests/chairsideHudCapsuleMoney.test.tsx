import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ChairsideHUDCapsule } from "../components/copilot/chairside/ChairsideHUDCapsule.js";

describe("ChairsideHUDCapsule money SSOT", () => {
	it("formats servicesTotalPrice via rublesToKopecks without float drift when servicesTotalKopecks is absent", () => {
		const html = renderToStaticMarkup(
			React.createElement(ChairsideHUDCapsule, {
				displayPatientName: "Иванов И.",
				isListening: false,
				onToggleVoice: () => {},
				toothProposal: null,
				onRemoveTooth: () => {},
				diagnosis: "",
				onRemoveDiagnosis: () => {},
				anestheticProposal: null,
				onRemoveAnesthetic: () => {},
				servicesProposal: [{ code: "A16.07.002", name: "Пломба", price: 19.99 }],
				servicesTotalPrice: 19.99,
				onRemoveServices: () => {},
				onApplyAllActions: () => {},
				isDrawerOpen: false,
				onToggleDrawer: () => {},
				isDocked: false,
				onToggleDock: () => {},
				onMinimize: () => {},
				onClose: () => {},
			}),
		);
		assert.match(html, /19[.,]99/);
	});

	it("prefers exact servicesTotalKopecks when provided", () => {
		const html = renderToStaticMarkup(
			React.createElement(ChairsideHUDCapsule, {
				displayPatientName: "Иванов И.",
				isListening: false,
				onToggleVoice: () => {},
				toothProposal: null,
				onRemoveTooth: () => {},
				diagnosis: "",
				onRemoveDiagnosis: () => {},
				anestheticProposal: null,
				onRemoveAnesthetic: () => {},
				servicesProposal: [{ code: "A16.07.002", name: "Пломба", price: 100 }],
				servicesTotalPrice: 100,
				servicesTotalKopecks: 123456,
				onRemoveServices: () => {},
				onApplyAllActions: () => {},
				isDrawerOpen: false,
				onToggleDrawer: () => {},
				isDocked: false,
				onToggleDock: () => {},
				onMinimize: () => {},
				onClose: () => {},
			}),
		);
		assert.match(html, /1\s?234[.,]56/);
	});
});
