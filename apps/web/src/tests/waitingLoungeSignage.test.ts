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
	assert.equal(html.includes(callingItem.ticketCode ?? "А-01"), true);
	assert.equal(html.includes('data-testid="lounge-empty-queue"'), false);
});

test("152-ФЗ: BillboardCabinetRow и WaitingLoungeSignage никогда не выводят полное ФИО пациента на публичное табло", () => {
	const htmlWithRawFio = renderToStaticMarkup(
		React.createElement(WaitingLoungeSignage, {
			clinicName: "Клиника",
			initialItems: [
				{
					id: "raw-1",
					cabinetNumber: "Кабинет №1",
					doctorName: "Зубов А. В.",
					patientName: "Константинопольский Александр Сергеевич",
					status: "calling",
				},
				{
					id: "ticket-2",
					cabinetNumber: "Кабинет №2",
					doctorName: "Смирнова О. В.",
					ticketCode: "В-07",
					patientName: "Сидорова Мария Ивановна",
					status: "waiting",
				},
				{
					id: "visit-3",
					cabinetNumber: "Кабинет №3",
					doctorName: "Соколов М. Д.",
					visitNumber: "482",
					patientName: "Николаев Пётр Ильич",
					status: "in_treatment",
				},
			],
		}),
	);

	assert.equal(htmlWithRawFio.includes("Константинопольский"), false);
	assert.equal(htmlWithRawFio.includes("Александр"), false);
	assert.equal(htmlWithRawFio.includes("Сергеевич"), false);
	assert.equal(htmlWithRawFio.includes("Сидорова"), false);
	assert.equal(htmlWithRawFio.includes("Николаев"), false);

	assert.equal(htmlWithRawFio.includes("К*** А. С."), true);
	assert.equal(htmlWithRawFio.includes("В-07"), true);
	assert.equal(htmlWithRawFio.includes("№482"), true);
});

test("в настройках реквизитов клиники ссылка ведёт на канонический /#reception-board и проходит round-trip в aux_display/reception_board", () => {
	const html = renderToStaticMarkup(
		React.createElement(ClinicBrandingAndSaveBar, {
			clinicProfileDraft: {},
			updateClinicProfileDraft: () => {},
			saveClinicProfileFromDraft: () => {},
		}),
	);
	assert.equal(html.includes('href="/#lounge-display"'), false);
	const hrefMatch = /href="([^"]+)"/.exec(html);
	assert.ok(hrefMatch?.[1], "В ClinicBrandingAndSaveBar должна рендериться ссылка href на ТВ-табло");
	const parsedUrl = new URL(hrefMatch[1], "https://crm.local");
	assert.equal(hrefMatch[1], "/#reception-board");
	assert.deepEqual(
		parseTopLevelSurface({
			pathname: parsedUrl.pathname,
			search: parsedUrl.search,
			hash: parsedUrl.hash,
		}),
		{
			surface: "aux_display",
			kind: "reception_board",
		},
	);
	assert.deepEqual(parseTopLevelSurface({ hash: "#lounge-display" }), {
		surface: "aux_display",
		kind: "reception_board",
	});
	assert.deepEqual(parseTopLevelSurface({ hash: "#waiting-lounge" }), {
		surface: "aux_display",
		kind: "reception_board",
	});
	assert.equal(
		parseTopLevelSurface({ pathname: "/", search: "?next=reception-board", hash: "" }).surface,
		"clinic_workspace",
	);
	assert.equal(html.includes("Открыть ТВ-табло зоны ожидания"), true);
});
