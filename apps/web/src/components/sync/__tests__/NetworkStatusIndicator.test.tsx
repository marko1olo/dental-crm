/**
 * NetworkStatusIndicator.test.tsx — Unit & SSR Tests for Offline Network Indicator & Queue
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NetworkStatusIndicator } from "../NetworkStatusIndicator";
import { OfflineMutationQueueViewer } from "../OfflineMutationQueueViewer";
import { OfflineSyncGuardModal } from "../OfflineSyncGuardModal";

describe("NetworkStatusIndicator & Offline Mutation Outbox", () => {
	it("1. NetworkStatusIndicator renders cleanly in SSR without errors", () => {
		const markup = renderToStaticMarkup(
			createElement(NetworkStatusIndicator, { compact: false }),
		);

		assert.ok(
			markup.includes('data-testid="network-status-indicator"'),
			"NetworkStatusIndicator should render root element with testid",
		);
		assert.ok(
			markup.includes("Онлайн") || markup.includes("Офлайн") || markup.includes("Сеть"),
			"Indicator should render a localized status label",
		);
	});

	it("2. NetworkStatusIndicator supports compact presentation mode", () => {
		const markup = renderToStaticMarkup(
			createElement(NetworkStatusIndicator, { compact: true }),
		);

		assert.ok(markup.includes('data-testid="network-status-indicator"'));
	});

	it("3. OfflineMutationQueueViewer renders clean empty state", () => {
		const markup = renderToStaticMarkup(
			createElement(OfflineMutationQueueViewer),
		);

		assert.ok(
			markup.includes('data-testid="offline-mutation-queue-viewer"'),
			"Queue viewer should render root element with testid",
		);
		assert.ok(
			markup.includes("Очередь отправки записей"),
			"Queue viewer should render header title in Russian",
		);
		assert.ok(
			markup.includes("data-testid=\"drain-outbox-button\""),
			"Queue viewer should include drain button",
		);
	});

	it("4. NetworkStatusIndicator provides accessible role and aria-label", () => {
		const markup = renderToStaticMarkup(
			createElement(NetworkStatusIndicator, { compact: false }),
		);

		assert.ok(
			markup.includes('role="button"'),
			"Indicator capsule must have role=button for accessibility",
		);
		assert.ok(
			markup.includes('aria-label="Статус сети:'),
			"Indicator must provide comprehensive aria-label describing connection status",
		);
		assert.ok(
			markup.includes('tabindex="0"'),
			"Indicator must be keyboard accessible via tabIndex 0",
		);
	});

	it("5. Quiet Telemetry invariant: compact mode omits wordy text labels to prevent clinical UI clutter", () => {
		const markup = renderToStaticMarkup(
			createElement(NetworkStatusIndicator, { compact: true }),
		);

		// Compact mode must retain root capsule, accessibility, and indicator dot
		assert.ok(markup.includes('data-testid="network-status-indicator"'));
		assert.ok(markup.includes('role="button"'));
		assert.ok(markup.includes('rounded-full'));

		// But must NOT render bulky text tags ("Локальная сеть (LAN)") in the button body
		assert.ok(
			!markup.includes("Локальная сеть (LAN)"),
			"Compact mode must enforce Quiet Telemetry and eliminate screaming LAN text ovals",
		);
	});

	it("6. NetworkStatusIndicator integrates detectClinicNetworkMode labels (LAN / Cloud / Offline)", () => {
		const lanHtml = renderToStaticMarkup(
			createElement(NetworkStatusIndicator, {
				compact: false,
				initialClinicNetwork: {
					mode: "lan_wifi",
					activeOrigin: "https://dente.local:4443",
					lanReachable: true,
					cloudReachable: false,
					latencyMs: 5,
					checkedAtIso: "2026-12-14T20:00:00Z",
				},
			}),
		);
		assert.ok(lanHtml.includes("В сети клиники · 5 мс"));
		assert.ok(lanHtml.includes("Сеть клиники"));

		const cloudHtml = renderToStaticMarkup(
			createElement(NetworkStatusIndicator, {
				compact: false,
				initialClinicNetwork: {
					mode: "cloud_wan",
					activeOrigin: "https://app.dentecrm.ru",
					lanReachable: false,
					cloudReachable: true,
					latencyMs: 42,
					checkedAtIso: "2026-12-14T20:00:00Z",
				},
			}),
		);
		assert.ok(cloudHtml.includes("Облако · 42 мс"));

		const offlineHtml = renderToStaticMarkup(
			createElement(NetworkStatusIndicator, {
				compact: false,
				initialClinicNetwork: {
					mode: "offline",
					activeOrigin: null,
					lanReachable: false,
					cloudReachable: false,
					latencyMs: null,
					checkedAtIso: "2026-12-14T20:00:00Z",
				},
			}),
		);
		assert.ok(offlineHtml.includes("Автономный режим"));
		assert.ok(offlineHtml.includes("Офлайн"));
	});

	it("7. NetworkStatusIndicator and OfflineSyncGuardModal surface iOS Safari ITP export guard", () => {
		const itpGuard = {
			supported: true,
			persisted: false,
			usageBytes: 1024,
			quotaBytes: 1024 * 1024,
			isIosSafari: true,
			isStandalonePwa: false,
			isIosSafariItpRisk: true,
			warningRu:
				"В Safari на iPhone/iPad локальные черновики могут очиститься через 7 дней бездействия.",
		};

		const indicatorHtml = renderToStaticMarkup(
			createElement(NetworkStatusIndicator, {
				compact: false,
				initialStorageGuard: itpGuard,
			}),
		);
		assert.ok(indicatorHtml.includes('data-testid="ios-itp-export-drafts-button"'));
		assert.ok(indicatorHtml.includes("Сохранить черновики"));

		const modalHtml = renderToStaticMarkup(
			createElement(OfflineSyncGuardModal, {
				isOpen: true,
				onClose: () => {},
				storageGuard: itpGuard,
			}),
		);
		assert.ok(modalHtml.includes("В Safari черновики могут очиститься через 7 дней"));
		assert.ok(modalHtml.includes("Сохранить черновики"));
	});
});

