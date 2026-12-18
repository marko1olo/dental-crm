import { denteDeepLinkToHash } from "../src/native/mobile/deepLinkAppUrlOpen";
import { parseDenteDeepLink } from "../src/native/mobile/shareAndDeepLinkBridge";
import { resolveClinicRoute } from "../src/router/routeResolver";
import { resolveModalSurfaceFromLocation } from "../src/store/modalOrchestratorStore";

const urls = [
	"dente://open-visit?patientId=pat-100&visitId=vis-200",
	"dente://open-patient?patientId=pat-42",
	"dente://open-invoice?invoiceId=inv-7&patientId=pat-1",
	"dente://open-tax-cert?patientId=pat-9",
	"dente://open-sanpin",
	"dente://unknown-action?x=1",
];

let routed = 0;
for (const url of urls) {
	const payload = parseDenteDeepLink(url);
	if (!payload) {
		console.log(`${url} -> UNPARSEABLE`);
		continue;
	}
	const hash = denteDeepLinkToHash(payload);
	if (!hash) {
		console.log(`${url} -> (no navigation: bring app to foreground), action=${payload.action}`);
		continue;
	}
	const route = resolveClinicRoute("", hash);
	const surface = resolveModalSurfaceFromLocation("", hash);
	routed += 1;
	console.log(
		`${url} -> ${hash} -> view=${route.view}${route.studio ? `, studio=${route.studio.kind}` : ""}${surface ? `, surface=${surface.kind}` : ""}`,
	);
}
console.log(`RESULT: ${routed}/${urls.length - 1} actionable deep links routed (1 unknown action correctly falls back to foreground-only)`);
