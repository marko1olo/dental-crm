import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import "../../../../testCssStub.mjs";
import { MobileTabBar } from "../MobileTabBar";

describe("MobileTabBar Behavioral & Apple HIG Suite", () => {
	it("renders 4 primary tabs + Ещё with active state and aria-current", () => {
		const html = renderToStaticMarkup(
			<MobileTabBar
				currentView="patients"
				onSelectView={() => {}}
			/>,
		);

		assert.equal(html.includes('data-testid="mobile-tab-bar"'), true);
		assert.equal(html.includes("Расписание"), true);
		assert.equal(html.includes("Пациенты"), true);
		assert.equal(html.includes("Приём"), true);
		assert.equal(html.includes("Касса"), true);
		assert.equal(html.includes("Ещё"), true);
		assert.equal(html.includes('href="#patients" class="mobile-tab-item active" aria-current="page"'), true);
	});

	it("filters primary tabs strictly according to allowedViews for RBAC/solo_doctor", () => {
		const html = renderToStaticMarkup(
			<MobileTabBar
				currentView="schedule"
				onSelectView={() => {}}
				allowedViews={["schedule", "visit", "settings"]}
			/>,
		);

		assert.equal(html.includes("Расписание"), true);
		assert.equal(html.includes("Приём"), true);
		assert.equal(html.includes("Пациенты"), false);
		assert.equal(html.includes("Касса"), false);
		assert.equal(html.includes("Ещё"), true);
	});

	it("marks Ещё tab active when currentView is inside the secondary drawer", () => {
		const html = renderToStaticMarkup(
			<MobileTabBar
				currentView="settings"
				onSelectView={() => {}}
			/>,
		);

		assert.equal(html.includes('aria-current="page"'), false);
		// DenteButton renders its own attribute order/classes — assert the
		// three semantic signs independently instead of one exact string.
		assert.equal(html.includes("mobile-tab-item active"), true);
		assert.equal(html.includes('aria-expanded="false"'), true);
		assert.equal(html.includes('aria-label="Все разделы"'), true);
	});
});
