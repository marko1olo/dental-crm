const PATIENT_CACHE_VERSION = "dente-patient-shell-v1";
const FORBIDDEN_PHI_PREFIXES = [
	"/api/",
	"/patients",
	"/documents",
	"/dicom",
	"/imaging",
	"/clinical",
	"/billing",
];

function isPhiOrApiPath(pathname) {
	return FORBIDDEN_PHI_PREFIXES.some(
		(prefix) => pathname === prefix || pathname.startsWith(prefix),
	);
}

self.addEventListener("install", (event) => {
	event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(
					keys
						.filter(
							(key) =>
								key.startsWith("dente-patient-") &&
								key !== PATIENT_CACHE_VERSION,
						)
						.map((oldKey) => caches.delete(oldKey)),
				),
			)
			.then(() => self.clients.claim()),
	);
});

self.addEventListener("fetch", (event) => {
	const req = event.request;
	if (req.method !== "GET") {
		return;
	}
	const url = new URL(req.url);
	if (url.origin !== self.location.origin) {
		return;
	}
	// Never intercept or cache /api/* or any clinical/PHI route
	if (isPhiOrApiPath(url.pathname)) {
		return;
	}
	if (!url.pathname.startsWith("/p/")) {
		return;
	}

	event.respondWith(
		fetch(req).catch(() => caches.match(req)),
	);
});

function isSafeRelativePath(rawUrl) {
	return (
		typeof rawUrl === "string" &&
		rawUrl.startsWith("/") &&
		!rawUrl.startsWith("//") &&
		!rawUrl.includes("\\")
	);
}

self.addEventListener("push", (event) => {
	let data = {
		title: "Новое уведомление клиники",
		body: "У клиники есть обновление по вашему визиту.",
		url: "/",
		tag: "dente-patient-update",
	};

	if (event.data) {
		try {
			const parsed = event.data.json();
			if (parsed && typeof parsed === "object") {
				data = {
					title:
						typeof parsed.title === "string" && parsed.title.trim().length > 0
							? parsed.title
							: data.title,
					body:
						typeof parsed.body === "string" && parsed.body.trim().length > 0
							? parsed.body
							: data.body,
					url: isSafeRelativePath(parsed.url) ? parsed.url : "/",
					tag:
						typeof parsed.tag === "string" && parsed.tag.trim().length > 0
							? parsed.tag
							: data.tag,
				};
			}
		} catch (err) {
			console.warn("[sw-patient] push payload parse failed", err);
		}
	}

	event.waitUntil(
		self.registration.showNotification(data.title, {
			body: data.body,
			tag: data.tag,
			data: { url: data.url },
			requireInteraction: false,
		}),
	);
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const rawUrl =
		event.notification.data && isSafeRelativePath(event.notification.data.url)
			? event.notification.data.url
			: "/";
	const targetUrl = new URL(rawUrl, self.location.origin).href;

	event.waitUntil(
		self.clients
			.matchAll({ type: "window", includeUncontrolled: true })
			.then((clientList) => {
				for (const client of clientList) {
					if ("focus" in client && client.url.startsWith(self.location.origin)) {
						return client.focus().then(() => {
							if ("navigate" in client) {
								return client.navigate(targetUrl);
							}
							return client;
						});
					}
				}
				return self.clients.openWindow(targetUrl);
			}),
	);
});

self.addEventListener("message", (event) => {
	if (event.data && event.data.type === "DENTE_PORTAL_LOGOUT") {
		event.waitUntil(
			caches.keys().then((keys) =>
				Promise.all(
					keys
						.filter((key) => key.startsWith("dente-patient-"))
						.map((key) => caches.delete(key)),
				),
			),
		);
	}
});
