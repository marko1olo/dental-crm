import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WaitingLoungeSignage } from "../components/lounge/WaitingLoungeSignage";
import { DEFAULT_LOUNGE_QUEUE } from "../components/lounge/loungeTypes";
import { ClinicBrandingAndSaveBar } from "../components/settings/clinic/legalModules/ClinicBrandingAndSaveBar";
import { parseTopLevelSurface } from "../router/routeResolver";

test("компонент WaitingLoungeSignage рендерит табло и пустую очередь в production", () => {
	const html = renderToStaticMarkup(
		React.createElement(WaitingLoungeSignage, {
			clinicName: "Клиника Денте",
			initialItems: [],
		}),
	);
	assert.equal(html.includes('data-testid="waiting-lounge-signage"'), true);
	assert.equal(html.includes("Клиника Денте"), true);
	assert.equal(html.includes("Электронная очередь вызова"), true);
	assert.equal(html.includes('data-testid="lounge-empty-queue"'), true);
});

test("маршруты /reception-board и #reception-board резолвятся в aux_display, а #schedule в рабочий контур", () => {
	assert.deepEqual(parseTopLevelSurface({ pathname: "/reception-board" }), {
		surface: "aux_display",
		kind: "reception_board",
	});
	assert.deepEqual(parseTopLevelSurface({ hash: "#reception-board" }), {
		surface: "aux_display",
		kind: "reception_board",
	});
	assert.deepEqual(parseTopLevelSurface({ search: "?reception_board=1" }), {
		surface: "aux_display",
		kind: "reception_board",
	});

	const scheduleSurface = parseTopLevelSurface({ hash: "#schedule" });
	assert.equal(scheduleSurface.surface, "clinic_workspace");
	if (scheduleSurface.surface === "clinic_workspace") {
		assert.equal(scheduleSurface.route.view, "schedule");
	}
});

test("активный вызов пациента к кабинету рендерит карточку lounge-cabinet-item--calling и стеклянные блоки", () => {
	const callingItem = DEFAULT_LOUNGE_QUEUE[0];
	assert.ok(callingItem, "DEFAULT_LOUNGE_QUEUE must define at least one showcase item");

	const html = renderToStaticMarkup(
		React.createElement(WaitingLoungeSignage, {
			clinicName: "Клиника",
			initialItems: [callingItem],
		}),
	);
	assert.equal(html.includes("lounge-signage-root"), true);
	assert.equal(html.includes("lounge-glass-card"), true);
	assert.equal(html.includes("lounge-cabinet-item--calling"), true);
	assert.equal(html.includes(callingItem.patientName), true);
	assert.equal(html.includes('data-testid="lounge-empty-queue"'), false);
});

test("в настройках реквизитов клиники рендерится ссылка на табло зоны ожидания", () => {
	const html = renderToStaticMarkup(
		React.createElement(ClinicBrandingAndSaveBar, {
			clinicProfileDraft: {},
			updateClinicProfileDraft: () => {},
			saveClinicProfileFromDraft: () => {},
		}),
	);
	assert.equal(html.includes('href="/#lounge-display"'), true);
	assert.equal(html.includes("Открыть ТВ-табло зоны ожидания"), true);
});
