import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";

import { LanQrConnectionModal } from "../LanQrConnectionModal";
import { LanConnectionActions } from "../lanQrModal/LanConnectionActions";
import { LanClientJoinWizard } from "../lanQrModal/LanClientJoinWizard";
import { LanDeviceRoleTabs } from "../lanQrModal/LanDeviceRoleTabs";
import { LanQrCodeSvg } from "../lanQrModal/LanQrCodeSvg";
import { LanTelemetryStatus } from "../lanQrModal/LanTelemetryStatus";
import { LanTroubleshootingGuide } from "../lanQrModal/LanTroubleshootingGuide";
import { LanWizardModeTabs } from "../lanQrModal/LanWizardModeTabs";
import { formatSecondsToTimer } from "../lanQrModal/lanConnectionHelpers";
import type { LanServerInterfaceItem } from "../lanQrEngine";

describe("LanQrConnectionModal Decomposed Submodules & Ergonomics (6G Live SUT)", () => {
	it("1. LanQrConnectionModal returns empty markup when closed and formatSecondsToTimer handles long durations", () => {
		const closedHtml = renderToStaticMarkup(
			<LanQrConnectionModal isOpen={false} onClose={() => {}} />,
		);
		assert.equal(closedHtml, "");
		assert.equal(formatSecondsToTimer(3661), "61:01");

		const emptyActionsHtml = renderToStaticMarkup(
			<LanConnectionActions
				connectionUrl=""
				selectedIp={null}
				requiresAuth={true}
				copied={false}
				onCopyUrl={() => {}}
				physicalInterfaces={[]}
				primaryIp={undefined}
				onSelectAdapter={() => {}}
				onOpenDiagnostics={() => {}}
			/>,
		);
		assert.ok(emptyActionsHtml.includes("Решение проблемы"));
		assert.equal(hasDisabledButtonAttr(emptyActionsHtml), false);
	});

	it("2. LanDeviceRoleTabs renders Apple Segmented Control with >=44px touch targets and 0 disabled buttons", () => {
		const htmlDoctor = renderToStaticMarkup(
			<LanDeviceRoleTabs role="doctor" onRoleChange={() => {}} />,
		);
		assert.ok(htmlDoctor.includes("Врач у кресла"));
		assert.ok(htmlDoctor.includes("Ассистент"));
		assert.ok(htmlDoctor.includes("min-h-[44px]"));
		assert.equal(hasDisabledButtonAttr(htmlDoctor), false);

		const htmlAssistant = renderToStaticMarkup(
			<LanDeviceRoleTabs role="assistant" onRoleChange={() => {}} />,
		);
		assert.ok(htmlAssistant.includes("Ассистент (Телефон)"));
		assert.ok(htmlAssistant.includes("bg-[var(--paper)]"));
	});

	it("3. LanQrCodeSvg renders high-contrast SVG and displays confirmation PIN", () => {
		const mockSvg = '<svg viewBox="0 0 100 100"><rect width="100" height="100"/></svg>';
		const htmlReady = renderToStaticMarkup(
			<LanQrCodeSvg
				qrSvg={mockSvg}
				role="doctor"
				pairingPin="481920"
				requiresAuth={false}
				loading={false}
			/>,
		);
		assert.ok(htmlReady.includes('data-testid="lan-qr-svg-container"'));
		assert.ok(htmlReady.includes("481920"));
		assert.ok(htmlReady.includes("ПИН:"));

		const htmlAuth = renderToStaticMarkup(
			<LanQrCodeSvg
				qrSvg=""
				role="doctor"
				requiresAuth={true}
				loading={false}
			/>,
		);
		assert.ok(htmlAuth.includes("Требуется авторизация"));

		const htmlLoading = renderToStaticMarkup(
			<LanQrCodeSvg
				qrSvg=""
				role="doctor"
				requiresAuth={false}
				loading={true}
			/>,
		);
		assert.ok(htmlLoading.includes("Определение LAN IP..."));
	});

	it("4. LanTelemetryStatus shows real LAN ping, connected peers, and never-disabled refresh button", () => {
		const html = renderToStaticMarkup(
			<LanTelemetryStatus
				pingMs={12}
				connectedPeersCount={2}
				formattedTime="14:55"
				isRefreshing={false}
				onRefresh={() => {}}
			/>,
		);
		assert.ok(html.includes("LAN готов"));
		assert.ok(html.includes("12 мс"));
		assert.ok(html.includes("Подключено:"));
		assert.ok(html.includes("2"));
		assert.ok(html.includes("14:55"));
		assert.ok(html.includes('data-testid="lan-qr-refresh-btn"'));
		assert.ok(html.includes("min-h-[44px]"));
		assert.equal(hasDisabledButtonAttr(html), false);
	});

	it("5. LanConnectionActions renders direct link, copy button >=44px, and adapter switcher", () => {
		const interfaces: LanServerInterfaceItem[] = [
			{ name: "Wi-Fi", address: "192.168.1.100", netmask: "255.255.255.0", mac: "00:11:22", isWifi: true, isEthernet: false, isVirtual: false, score: 90, reason: "Wi-Fi" },
			{ name: "Ethernet", address: "10.0.0.5", netmask: "255.255.255.0", mac: "00:11:33", isWifi: false, isEthernet: true, isVirtual: false, score: 80, reason: "Ethernet" },
		];

		const html = renderToStaticMarkup(
			<LanConnectionActions
				connectionUrl="http://192.168.1.100:5173/mobile?pair=xyz"
				selectedIp="192.168.1.100"
				requiresAuth={false}
				copied={false}
				onCopyUrl={() => {}}
				physicalInterfaces={interfaces}
				primaryIp="192.168.1.100"
				onSelectAdapter={() => {}}
				onOpenDiagnostics={() => {}}
			/>,
		);

		assert.ok(html.includes("http://192.168.1.100:5173/mobile?pair=xyz"));
		assert.ok(html.includes("Скопировать"));
		assert.ok(html.includes('data-testid="lan-qr-copy-url-btn"'));
		assert.ok(html.includes('data-testid="lan-qr-open-browser-btn"'));
		assert.ok(html.includes("192.168.1.100"));
		assert.ok(html.includes("10.0.0.5"));
		assert.ok(html.includes("Решение проблемы"));
		assert.equal(hasDisabledButtonAttr(html), false);
	});

	it("6. LanTroubleshootingGuide renders natural Russian diagnostics and Windows 11 Hotspot guide", () => {
		const html = renderToStaticMarkup(
			<LanTroubleshootingGuide
				showDetails={false}
				onToggleDetails={() => {}}
			/>,
		);

		assert.ok(html.includes("Диагностика: планшет не открывает адрес сервера"));
		assert.ok(html.includes("изоляция беспроводных клиентов (AP Isolation"));
		assert.ok(html.includes("ms-settings:network-mobilehotspot"));
		assert.ok(html.includes("Открыть параметры хот-спота Windows"));
		assert.ok(html.includes("Включить раздачу Wi-Fi"));
		assert.ok(html.includes("Подключить планшет к Wi-Fi сервера"));
		assert.ok(!html.includes("Мандат"));
	});

	it("7. lanConnectionHelpers formats countdown timer correctly", () => {
		assert.equal(formatSecondsToTimer(900), "15:00");
		assert.equal(formatSecondsToTimer(65), "01:05");
		assert.equal(formatSecondsToTimer(0), "00:00");
		assert.equal(formatSecondsToTimer(-10), "00:00");
	});

	it("8. 2-Mode Pairing Wizard renders Host/Client mode switch and unlocked Client Join CTA", () => {
		const modeHtml = renderToStaticMarkup(
			<LanWizardModeTabs mode="client" onChange={() => {}} />,
		);
		assert.ok(modeHtml.includes("Главный ПК клиники"));
		assert.ok(modeHtml.includes("Подключиться к клинике"));
		assert.ok(modeHtml.includes("min-h-[44px]"));

		const clientHtml = renderToStaticMarkup(
			<LanClientJoinWizard initialOrigin="https://dente.local:4443" />,
		);
		assert.ok(clientHtml.includes("6-значный PIN с главного ПК"));
		assert.ok(clientHtml.includes("https://dente.local:4443"));
		assert.ok(clientHtml.includes("Подключить устройство"));
		assert.equal(hasDisabledButtonAttr(clientHtml), false);
	});
});
