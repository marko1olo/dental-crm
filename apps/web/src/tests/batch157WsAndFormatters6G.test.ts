import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { shiftCalendarDay } from "@dental/shared";
import { getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import {
	useOmnichannelOperatorDesk,
	type UseOmnichannelOperatorDeskReturn,
} from "../components/chat/operatorDesk/useOmnichannelOperatorDesk";
import { resolveClinicWsUrl } from "../lib/wsUrlResolver";
import { useAppStore } from "../store/appStore";
import { buildIcsEventUid } from "../utils/formatters";

describe("Batch157: formatters.buildIcsEventUid (no silent-catch) & useOmnichannelOperatorDesk WS/TZ SSOT (6G)", () => {
	it("1. buildIcsEventUid handles valid domains, loopback, IPv4, IPv6, and malformed URLs without throwing", () => {
		const uidValid = buildIcsEventUid({
			seed: "visit-1",
			domainOrOrigin: "https://med.nord-dental.ru:8443/book?ref=1",
		});
		assert.ok(uidValid.endsWith("@med.nord-dental.ru"), uidValid);

		for (const badOrLocal of [
			"http://[::invalid",
			"http://:bad",
			"https://[2001:db8::1]/",
			"https://med.clinic.ru:99999/book",
			"http://bad host.ru/book",
			"javascript:alert(1)",
			"javascript://med.nord-dental.ru/payload",
			"ftp://med.nord-dental.ru/calendar",
			"http://127.0.0.1:5173",
			"http://192.168.1.44:4100",
			"192.168.1.50",
			"10.0.0.5",
			"localhost",
			"app.localhost",
			"https://[::1]:5173",
			"intranet",
			"",
			"   ",
		]) {
			const uid = buildIcsEventUid({ seed: "visit-1", domainOrOrigin: badOrLocal });
			assert.ok(
				uid.endsWith("@clinic-calendar.invalid"),
				`Expected @clinic-calendar.invalid for "${badOrLocal}", got "${uid}"`,
			);
		}

		// Userinfo with valid host strips credentials cleanly
		const uidWithUserinfo = buildIcsEventUid({
			seed: "visit-1",
			domainOrOrigin: "https://user:pass@clinic.example.org:8443/x",
		});
		assert.ok(uidWithUserinfo.endsWith("@clinic.example.org"), uidWithUserinfo);

		// Deterministic digest fallback for non-UUID stableId
		const a = buildIcsEventUid({ seed: "s1", stableId: "ORD-42", domainOrOrigin: "clinic.example.ru" });
		const b = buildIcsEventUid({ seed: "s1", stableId: "ORD-42", domainOrOrigin: "clinic.example.ru" });
		const c = buildIcsEventUid({ seed: "s2", stableId: "ORD-42", domainOrOrigin: "clinic.example.ru" });
		assert.equal(a, b);
		assert.notEqual(a, c);
	});

	it("2. buildIcsEventUid fallback parser works identically when URL.canParse is absent", () => {
		const origCanParse = URL.canParse;
		Object.defineProperty(URL, "canParse", {
			value: undefined,
			configurable: true,
			writable: true,
		});
		try {
			assert.ok(
				buildIcsEventUid({ seed: "s1", domainOrOrigin: "https://user:pass@med.nord-dental.ru:8443/book" }).endsWith(
					"@med.nord-dental.ru",
				),
			);
			assert.ok(
				buildIcsEventUid({ seed: "s1", domainOrOrigin: "https://[2001:db8::1]/" }).endsWith(
					"@clinic-calendar.invalid",
				),
			);
			assert.ok(
				buildIcsEventUid({ seed: "s1", domainOrOrigin: "http://:bad" }).endsWith(
					"@clinic-calendar.invalid",
				),
			);
			assert.ok(
				buildIcsEventUid({ seed: "s1", domainOrOrigin: "javascript:alert(1)" }).endsWith(
					"@clinic-calendar.invalid",
				),
			);
			assert.ok(
				buildIcsEventUid({ seed: "s1", domainOrOrigin: "192.168.1.50" }).endsWith(
					"@clinic-calendar.invalid",
				),
			);
			assert.ok(
				buildIcsEventUid({ seed: "s1", domainOrOrigin: "https://med.nord-dental.ru:badport/book" }).endsWith(
					"@clinic-calendar.invalid",
				),
			);
			assert.ok(
				buildIcsEventUid({ seed: "s1", domainOrOrigin: "ftp://med.nord-dental.ru/book" }).endsWith(
					"@clinic-calendar.invalid",
				),
			);
			assert.ok(
				buildIcsEventUid({ seed: "s1", domainOrOrigin: "https://[::1]:8443/book" }).endsWith(
					"@clinic-calendar.invalid",
				),
			);
			assert.ok(
				buildIcsEventUid({ seed: "s1", domainOrOrigin: "http://127.0.0.1:5173" }).endsWith(
					"@clinic-calendar.invalid",
				),
			);
		} finally {
			Object.defineProperty(URL, "canParse", {
				value: origCanParse,
				configurable: true,
				writable: true,
			});
		}
	});

	it("3. useOmnichannelOperatorDesk uses useEffectiveClinicTimezone() from store (incl. draft fallback) instead of AppLogic-only read", () => {
		const prevState = useAppStore.getState();
		const captured: { value: UseOmnichannelOperatorDeskReturn | null } = { value: null };

		function Harness() {
			captured.value = useOmnichannelOperatorDesk();
			return React.createElement("div", { "data-date": captured.value.bookingDate });
		}

		try {
			// Day-1 draft timezone (Pacific/Kiritimati is UTC+14, almost always a different calendar day from Etc/GMT+12 or Europe/Moscow near midnight)
			useAppStore.setState({
				dashboard: null,
				clinicProfileDraft: {
					clinicName: "Draft Clinic B157",
					timezone: "Pacific/Kiritimati",
				},
			});
			renderToStaticMarkup(React.createElement(Harness));
			assert.ok(captured.value);
			assert.equal(
				captured.value.bookingDate,
				shiftCalendarDay(getClinicTodayYmd("Pacific/Kiritimati"), 1),
				"Must resolve bookingDate from clinicProfileDraft via useEffectiveClinicTimezone()",
			);

			// Invalid timezone gracefully falls back without throwing
			useAppStore.setState({
				dashboard: null,
				clinicProfileDraft: {
					clinicName: "Invalid Tz Clinic B157",
					timezone: "Mars/Olympus_Mons",
				},
			});
			renderToStaticMarkup(React.createElement(Harness));
			assert.ok(captured.value);
			assert.equal(
				captured.value.bookingDate,
				shiftCalendarDay(getClinicTodayYmd("Europe/Moscow"), 1),
			);
		} finally {
			useAppStore.setState({
				dashboard: prevState.dashboard,
				clinicProfileDraft: prevState.clinicProfileDraft,
			});
		}
	});

	it("4. resolveClinicWsUrl('/api/ws/schedule') resolves LAN/HTTPS/SSR safely without localhost:4100 hardcode", () => {
		assert.equal(
			resolveClinicWsUrl("/api/ws/schedule", {
				envWsUrl: undefined,
				activeBaseUrl: null,
				lanServerUrl: null,
				location: {
					protocol: "http:",
					host: "192.168.10.22:5173",
					hostname: "192.168.10.22",
					port: "5173",
				},
			}),
			"ws://192.168.10.22:5173/api/ws/schedule",
		);
		assert.equal(
			resolveClinicWsUrl("/api/ws/schedule", {
				envWsUrl: undefined,
				activeBaseUrl: null,
				lanServerUrl: "https://clinic-lan.local:4443/",
				location: null,
			}),
			"wss://clinic-lan.local:4443/api/ws/schedule",
		);
		assert.equal(
			resolveClinicWsUrl("/api/ws/schedule", {
				envWsUrl: undefined,
				activeBaseUrl: null,
				lanServerUrl: null,
				location: null,
			}),
			"",
		);
	});
});
