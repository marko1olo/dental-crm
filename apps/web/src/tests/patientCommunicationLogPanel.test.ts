import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { Patient } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PatientCommunicationTimelineWidget } from "../components/patients/PatientCommunicationTimelineWidget";
import { PatientOverviewTab } from "../components/patients/PatientOverviewTab";
import { CommunicationTimelineItem } from "../components/patients/timeline/CommunicationTimelineItem";
import {
	COMMUNICATIONS_SECTION_TITLE,
	STATUS_VIEW,
	asLog,
	countFromServer,
	entryTitle,
	formatMoment,
} from "../components/patients/timeline/timelineConstants";
import { AppLogicProvider, type AppLogicContextType } from "../contexts/AppLogicContext";
import {
	buildCacheKey,
	clearInMemoryClinicalCache,
	inMemoryEntityCacheMap,
} from "../services/storage/clinicalCacheStorage";
import { usePatientStore } from "../store/patientStore";
import { viewLabels } from "../workspaceShell.js";

const mockPatient: Patient = {
	id: "pat-comm-1",
	organizationId: "org-1",
	status: "active",
	fullName: "Волков Дмитрий Олегович",
	phone: "+7 (999) 444-55-66",
	email: null,
	notes: null,
	gender: "male",
	birthDate: "1988-09-01",
	balanceRub: 0,
	administrativeProfile: null,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

const appContext = {
	dashboard: { patients: [mockPatient], staff: [], appointments: [] },
	selectedPatient: mockPatient,
	auth: {
		currentUser: { name: "Администратор" },
		denteClinicalReadHeaders: () => ({}),
		denteClinicalMutationHeaders: () => ({}),
	},
} as unknown as AppLogicContextType;

function seedTimelineCache(patientId: string, payload: unknown) {
	const resourceId = `${patientId}:/api/patients/${patientId}/communication-timelines`;
	const cacheKey = buildCacheKey("patient_resource", resourceId);
	inMemoryEntityCacheMap.set(cacheKey, {
		cacheKey,
		entityKind: "patient_resource",
		entityId: resourceId,
		data: payload,
		cachedAtMs: Date.now(),
		updatedAt: new Date().toISOString(),
	} as never);
}

describe("PatientCommunicationTimelineWidget & overview integration (Live 6G SUT)", () => {
	afterEach(() => {
		clearInMemoryClinicalCache();
		usePatientStore.setState({ selectedPatientId: null });
	});

	it("панель отправляет в канонический раздел реестра viewLabels.communications, а не «Общение» или «Обращения»", () => {
		assert.equal(COMMUNICATIONS_SECTION_TITLE, viewLabels.communications);
		assert.notEqual(COMMUNICATIONS_SECTION_TITLE, "Общение");
		assert.notEqual(COMMUNICATIONS_SECTION_TITLE, viewLabels.leads);

		seedTimelineCache(mockPatient.id, {
			entries: [],
			totalEvents: 0,
			needsCallCount: 2,
			lastNeedsCallAt: "2026-10-01T09:15:00.000Z",
			firstEventAt: null,
			lastEventAt: null,
			truncated: false,
		});

		const html = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: appContext },
				React.createElement(PatientCommunicationTimelineWidget, {
					patientId: mockPatient.id,
				}),
			),
		);
		assert.ok(html.includes(`в разделе «${viewLabels.communications}»`));
		assert.equal(html.includes("в разделе «Общение»"), false);
		assert.equal(html.includes(`в разделе «${viewLabels.leads}»`), false);
	});

	it("пустой журнал честно ограничивает область данных и не выдает отказ за пустоту", () => {
		seedTimelineCache(mockPatient.id, {
			entries: [],
			totalEvents: 0,
			needsCallCount: 0,
			lastNeedsCallAt: null,
			firstEventAt: null,
			lastEventAt: null,
			truncated: false,
		});

		const emptyHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: appContext },
				React.createElement(PatientCommunicationTimelineWidget, {
					patientId: mockPatient.id,
				}),
			),
		);
		assert.ok(emptyHtml.includes("Обращений через систему не записано"));
		assert.ok(emptyHtml.includes("личного телефона врача"));
		assert.equal(emptyHtml.includes("Записи звонков и сообщений с пациентом отсутствуют"), false);

		assert.equal(asLog([]), null, "Array payload must be rejected instead of silently treated as empty log");
		seedTimelineCache(mockPatient.id, []);
		const malformedHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: appContext },
				React.createElement(PatientCommunicationTimelineWidget, {
					patientId: mockPatient.id,
				}),
			),
		);
		assert.ok(malformedHtml.includes("Журнал не прочитан"));
	});

	it("CommunicationTimelineItem и timelineConstants не содержат мертвых полей и ссылки «Прослушать запись»", () => {
		const html = renderToStaticMarkup(
			React.createElement(CommunicationTimelineItem, {
				entry: {
					id: "ev-1",
					direction: "outbound",
					channel: "whatsapp",
					status: "delivered",
					message: "Напоминание о приёме завтра в 10:00",
					createdAt: "2026-10-01T08:00:00.000Z",
					actorName: "Иванова А.",
					recordingUrl: null,
					durationSeconds: null,
				},
			}),
		);
		assert.ok(html.includes("Отправлено в WhatsApp"));
		assert.ok(html.includes(STATUS_VIEW.delivered.label));
		assert.equal(html.includes("Прослушать запись"), false);
		assert.equal(entryTitle({ direction: "inbound", channel: "phone" } as never), "Входящий звонок");
		assert.equal(countFromServer(undefined), 0);
		assert.ok(formatMoment("2026-10-01T08:00:00.000Z"));
	});

	it("PatientOverviewTab монтирует единственный PatientCommunicationTimelineWidget", () => {
		usePatientStore.setState({ selectedPatientId: mockPatient.id });
		const origUseSyncExternalStore = React.useSyncExternalStore;
		React.useSyncExternalStore = (subscribe, getSnapshot) =>
			origUseSyncExternalStore(subscribe, getSnapshot, getSnapshot);
		let html = "";
		try {
			html = renderToStaticMarkup(
				React.createElement(
					AppLogicProvider,
					{ value: appContext },
					React.createElement(PatientOverviewTab, { patientBalance: 0 }),
				),
			);
		} finally {
			React.useSyncExternalStore = origUseSyncExternalStore;
		}
		const matches = html.match(/data-testid="patient-communication-timeline-widget"/g) ?? [];
		assert.equal(matches.length, 1, "PatientOverviewTab must mount PatientCommunicationTimelineWidget directly once");
	});
});
