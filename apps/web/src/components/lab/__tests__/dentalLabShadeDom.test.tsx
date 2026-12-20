import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DentalLabShadeSelector } from "../DentalLabShadePicker";

describe("Dental Lab 3D Shade — DOM Rendering", () => {
	it("8. DentalLabShadeSelector renders VITA Classical groups, 3-zone stratification, stump shades, and hides removed sample photo button", () => {
		const html = renderToStaticMarkup(
			<DentalLabShadeSelector
				shadeSystem="classical"
				setShadeSystem={() => {}}
				shadeClassical="A2"
				setShadeClassical={() => {}}
				shade3dMaster="2M2"
				setShade3dMaster={() => {}}
				shadeBleach="0M1"
				setShadeBleach={() => {}}
				shadeCervical="A3"
				setShadeCervical={() => {}}
				shadeBody="A2"
				setShadeBody={() => {}}
				shadeIncisal="A1"
				setShadeIncisal={() => {}}
				shadeStump="ND2"
				setShadeStump={() => {}}
				translucency="HT"
				setTranslucency={() => {}}
				mamelons={true}
				setMamelons={() => {}}
				calcifications={false}
				setCalcifications={() => {}}
				setAttachedImageUrl={() => {}}
			/>,
		);

		for (const testId of [
			"shade-system-classical-btn",
			"shade-system-3dmaster-btn",
			"shade-system-bleach-btn",
			"vita-classical-group-A",
			"vita-classical-group-B",
			"vita-classical-group-C",
			"vita-classical-group-D",
			"3zone-stratification-container",
			"stump-shade-container",
			"stump-shade-ND1",
			"stump-shade-ND2",
			"stump-shade-ND9",
			"translucency-HT",
			"mamelons-checkbox",
			"calcifications-checkbox",
			"shade-selector-file-input",
		]) {
			assert.ok(html.includes(`data-testid="${testId}"`), `Expected data-testid="${testId}" in rendered markup`);
		}

		assert.equal(html.includes('data-testid="shade-selector-sample-photo-btn"'), false);
		assert.equal(html.includes('data-testid="vita-3dmaster-group'), false);

		// State switch boundary: 3D-Master omits classical A..D groups
		const html3dMaster = renderToStaticMarkup(
			<DentalLabShadeSelector
				shadeSystem="3d_master"
				setShadeSystem={() => {}}
				shadeClassical="A2"
				setShadeClassical={() => {}}
				shade3dMaster="2M2"
				setShade3dMaster={() => {}}
				shadeBleach="0M1"
				setShadeBleach={() => {}}
				shadeCervical="A3"
				setShadeCervical={() => {}}
				shadeBody="A2"
				setShadeBody={() => {}}
				shadeIncisal="A1"
				setShadeIncisal={() => {}}
				shadeStump="ND2"
				setShadeStump={() => {}}
				translucency="MT"
				setTranslucency={() => {}}
				mamelons={false}
				setMamelons={() => {}}
				calcifications={true}
				setCalcifications={() => {}}
				setAttachedImageUrl={() => {}}
			/>,
		);

		assert.equal(html3dMaster.includes('data-testid="vita-classical-group-A"'), false);
		assert.ok(html3dMaster.includes('data-testid="3zone-stratification-container"'));
	});
});
