import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderGraphicalDentalFormulaHtml } from "../documents/formulaModules/formulaHtmlRenderer.js";
import { renderQuadrantHtml } from "../documents/formulaModules/quadrantRenderer.js";

describe("Batch 411: Dental Formula HTML XSS escaping", () => {
	it("escapes HTML/script/onerror payloads in options.title", () => {
		const payload = `<img src=x onerror="alert('xss')"><script>evil()</script> & test`;
		const html = renderGraphicalDentalFormulaHtml({
			title: payload,
			clinicalToothRows: [{ toothOrArea: "16", status: "caries" }],
		});

		assert.equal(html.includes("<img src=x"), false);
		assert.equal(/<[^>]*\bonerror\s*=/i.test(html), false);
		assert.equal(html.includes("<script>"), false);
		assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;"));
		assert.ok(html.includes("&lt;script&gt;evil()&lt;/script&gt; &amp; test"));
		// Valid SVG structure stays intact
		assert.ok(html.includes('<svg width="26" height="32"'));
		assert.ok(html.includes("BEGIN_GRAPHICAL_DENTAL_FORMULA"));
	});

	it("escapes malicious quote/angle characters in title when deciduous arches are shown", () => {
		const html = renderGraphicalDentalFormulaHtml({
			title: `Карта "ребёнка" <svg/onload=alert(1)>`,
			showDeciduous: true,
			clinicalToothRows: [{ toothOrArea: "54", status: "filled" }],
		});

		assert.equal(html.includes("<svg/onload="), false);
		assert.ok(html.includes("&quot;ребёнка&quot;"));
		assert.ok(html.includes("&lt;svg/onload=alert(1)&gt;"));
		assert.ok(html.includes("Молочный прикус"));
	});

	it("renders quadrant HTML with canonical tooth codes and no raw script injection", () => {
		const map = new Map([
			[16, { toothNumber: 16, status: "caries", statusCode: "<script>x</script>" }],
		]);
		const html = renderQuadrantHtml([16], map, true);
		assert.equal(html.includes("<script>"), false);
		assert.ok(html.includes("16"));
		assert.ok(html.includes(">\n          C\n"));
	});
});
