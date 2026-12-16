/**
 * workspaceUiKitToggleTheme.test.tsx
 *
 * Pack C migration guard (F1-Revived-2):
 * 1. ToggleSwitch delegates to DenteSwitch with checked/onCheckedChange wired 1:1
 *    (direct SUT call + real handler invocation — мутация проводки роняет тест).
 * 2. ThemeQuickAccessWidget: all 4 placement variants render their canonical
 *    testid + aria-haspopup="dialog" trigger (регрессия миграции вторична).
 */

import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DenteSwitch, type DenteSwitchProps } from "../../ui/DenteSwitch";
import { ToggleSwitch } from "../featuresSelector/ToggleSwitch";
import { ThemeQuickAccessWidget } from "../ThemeQuickAccessWidget";

test("ToggleSwitch handler wiring (direct SUT invocation)", () => {
	const received: boolean[] = [];
	const spy = (next: boolean): void => {
		received.push(next);
	};

	const onElement = ToggleSwitch({ checked: true, onChange: spy, ariaLabel: "Тест модуля" });
	assert.equal(onElement.type, DenteSwitch, "ToggleSwitch must render DenteSwitch");
	const onProps: DenteSwitchProps = onElement.props;
	assert.equal(onProps.checked, true, "checked=true must reach DenteSwitch");
	assert.equal(typeof onProps.onCheckedChange, "function", "onCheckedChange must be wired");
	onProps.onCheckedChange(false);
	assert.deepEqual(received, [false], "handler must forward the next value to onChange");

	const offElement = ToggleSwitch({ checked: false, onChange: spy, ariaLabel: "Тест модуля" });
	assert.equal(offElement.type, DenteSwitch, "ToggleSwitch must render DenteSwitch");
	const offProps: DenteSwitchProps = offElement.props;
	assert.equal(offProps.checked, false, "checked=false must reach DenteSwitch");
	offProps.onCheckedChange(true);
	assert.deepEqual(received, [false, true], "handler must forward toggled values 1:1");
});

test("ToggleSwitch renders accessible switch state", () => {
	const onHtml = renderToStaticMarkup(
		<ToggleSwitch checked={true} onChange={() => undefined} ariaLabel="Модуль" />,
	);
	assert.ok(onHtml.includes('role="switch"'), "must expose role=switch");
	assert.ok(onHtml.includes('aria-checked="true"'), "checked state must be aria-checked=true");

	const offHtml = renderToStaticMarkup(
		<ToggleSwitch checked={false} onChange={() => undefined} ariaLabel="Модуль" />,
	);
	assert.ok(offHtml.includes('aria-checked="false"'), "unchecked state must be aria-checked=false");
});

test("ThemeQuickAccessWidget variants keep canonical triggers", () => {
	const topbarHtml = renderToStaticMarkup(<ThemeQuickAccessWidget variant="topbar" />);
	assert.ok(topbarHtml.includes('data-testid="topbar-theme-switcher-btn"'), "topbar testid");
	assert.ok(topbarHtml.includes('aria-haspopup="dialog"'), "topbar aria-haspopup");

	const footerHtml = renderToStaticMarkup(<ThemeQuickAccessWidget variant="footer" />);
	assert.ok(footerHtml.includes('data-testid="sidebar-footer-theme-switcher-btn"'), "footer testid");
	assert.ok(footerHtml.includes('aria-haspopup="dialog"'), "footer aria-haspopup");

	const sidebarHtml = renderToStaticMarkup(<ThemeQuickAccessWidget variant="sidebar" />);
	assert.ok(sidebarHtml.includes('data-testid="sidebar-theme-switcher-btn"'), "sidebar testid");
	assert.ok(sidebarHtml.includes('aria-haspopup="dialog"'), "sidebar aria-haspopup");

	const collapsedHtml = renderToStaticMarkup(
		<ThemeQuickAccessWidget variant="sidebar" collapsed />,
	);
	assert.ok(collapsedHtml.includes('data-testid="quick-theme-trigger-collapsed"'), "collapsed testid");
	assert.ok(collapsedHtml.includes('aria-haspopup="dialog"'), "collapsed aria-haspopup");
});
