(function () {
	var root = document.documentElement;
	function warn(message, err) {
		if (typeof console !== "undefined" && typeof console.warn === "function") {
			console.warn(message, err);
		}
	}
	try {
		var saved = localStorage.getItem("dente-site-theme");
		var theme =
			saved === "dark" || saved === "light"
				? saved
				: window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
					? "dark"
					: "light";
		root.setAttribute("data-theme", theme);
	} catch (readErr) {
		root.setAttribute("data-theme", "light");
		warn("[dente-website] theme preference read fallback", readErr);
	}

	function readAttribution() {
		if (typeof sessionStorage === "undefined") return {};
		try {
			var raw = sessionStorage.getItem("dente_attribution");
			if (!raw) return {};
			var parsed = JSON.parse(raw);
			return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
		} catch (attrErr) {
			warn("[dente-website] attribution read fallback", attrErr);
			return {};
		}
	}

	function captureAttribution() {
		var allowedKeys = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "ab", "variant"];
		var next = readAttribution();
		var changed = false;

		if (typeof window !== "undefined" && window.location) {
			try {
				var params = new URLSearchParams(window.location.search || "");
				for (var i = 0; i < allowedKeys.length; i++) {
					var key = allowedKeys[i];
					var val = params.get(key);
					if (val && val.trim().length > 0) {
						var clean = val.trim().slice(0, 80);
						if (key === "variant" || key === "ab") {
							var normAb = clean.toLowerCase();
							if (normAb === "a" || normAb === "b" || normAb === "c" || normAb === "d") {
								next.ab_variant = normAb;
								changed = true;
							}
						} else {
							next[key] = clean;
							changed = true;
						}
					}
				}
			} catch (paramErr) {
				warn("[dente-website] query attribution parse skipped", paramErr);
			}

			var pathMatch = /^\/ab\/([abcd])(?:\/|\.html)?$/i.exec(window.location.pathname || "");
			if (pathMatch && pathMatch[1]) {
				next.ab_variant = pathMatch[1].toLowerCase();
				changed = true;
			}
		}

		if (!next.ab_variant && typeof document !== "undefined" && document.cookie) {
			var cookieMatch = /(?:^|;\s*)dente_ab=([abcd])(?:;|$)/i.exec(document.cookie);
			if (cookieMatch && cookieMatch[1]) {
				next.ab_variant = cookieMatch[1].toLowerCase();
				changed = true;
			}
		}

		if (changed && typeof sessionStorage !== "undefined") {
			try {
				sessionStorage.setItem("dente_attribution", JSON.stringify(next));
			} catch (saveErr) {
				warn("[dente-website] attribution persist skipped", saveErr);
			}
		}
		return next;
	}

	function decorateAttributionLinks(attr) {
		var keys = Object.keys(attr);
		if (keys.length === 0 || typeof document.querySelectorAll !== "function") return;
		var links = document.querySelectorAll('a[href^="/tariffs"], a[href^="/demo"], a[href^="/download"], a[href^="https://demo.dentecrm.ru/"]');
		for (var i = 0; i < links.length; i++) {
			var link = links[i];
			var rawHref = link.getAttribute("href");
			if (!rawHref) continue;
			try {
				var baseOrigin = window.location && window.location.origin ? window.location.origin : "https://dentecrm.ru";
				var url = new URL(rawHref, baseOrigin);
				var modified = false;
				for (var j = 0; j < keys.length; j++) {
					var k = keys[j];
					var v = attr[k];
					if (typeof v === "string" && v.length > 0 && !url.searchParams.has(k)) {
						url.searchParams.set(k, v);
						modified = true;
					}
				}
				if (modified) {
					var nextHref = /^https?:/i.test(rawHref)
						? url.toString()
						: url.pathname + url.search + url.hash;
					link.setAttribute("href", nextHref);
				}
			} catch (linkErr) {
				warn("[dente-website] attribution link skipped", linkErr);
			}
		}
	}

	function bindProductProofSwitchers() {
		if (typeof document.querySelectorAll !== "function") return;
		var roots = document.querySelectorAll("[data-proof-switcher]");
		for (var r = 0; r < roots.length; r++) {
			(function (rootEl) {
				var tabs = rootEl.querySelectorAll("[data-proof-tab]");
				var panels = rootEl.querySelectorAll("[data-proof-panel]");
				if (!tabs || tabs.length === 0 || !panels || panels.length === 0) return;

				function warmPanelImages(panel) {
					if (!panel || typeof panel.querySelectorAll !== "function") return;
					var imgs = panel.querySelectorAll("img");
					for (var m = 0; m < imgs.length; m++) {
						var img = imgs[m];
						if (img.loading === "lazy") img.loading = "eager";
						if (img.decoding === "async") img.decoding = "sync";
						if (typeof img.setAttribute === "function") {
							img.setAttribute("loading", "eager");
							img.setAttribute("decoding", "sync");
						}
					}
				}

				function warmPanelById(targetId) {
					for (var p = 0; p < panels.length; p++) {
						if (panels[p].getAttribute("data-proof-panel") === targetId) {
							warmPanelImages(panels[p]);
						}
					}
				}

				function activate(targetId, moveFocus) {
					for (var t = 0; t < tabs.length; t++) {
						var tab = tabs[t];
						var isActive = tab.getAttribute("data-proof-tab") === targetId;
						tab.setAttribute("aria-selected", isActive ? "true" : "false");
						tab.setAttribute("data-active", isActive ? "true" : "false");
						tab.setAttribute("tabindex", isActive ? "0" : "-1");
						if (isActive && moveFocus && typeof tab.focus === "function") {
							tab.focus();
						}
					}
					for (var p = 0; p < panels.length; p++) {
						var panel = panels[p];
						var match = panel.getAttribute("data-proof-panel") === targetId;
						if (match) {
							warmPanelImages(panel);
							panel.removeAttribute("hidden");
							if (panel.classList) panel.classList.remove("hidden");
						} else {
							panel.setAttribute("hidden", "");
							if (panel.classList) panel.classList.add("hidden");
						}
					}
				}

				for (var i = 0; i < tabs.length; i++) {
					(function (idx, tabEl) {
						var warmHandler = function () {
							var id = tabEl.getAttribute("data-proof-tab");
							if (id) warmPanelById(id);
						};
						tabEl.addEventListener("pointerenter", warmHandler);
						tabEl.addEventListener("focus", warmHandler);
						tabEl.addEventListener("click", function () {
							var id = tabEl.getAttribute("data-proof-tab");
							if (id) activate(id, false);
						});
						tabEl.addEventListener("keydown", function (ev) {
							var key = ev && ev.key ? ev.key : "";
							var nextIdx = -1;
							if (key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
							else if (key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
							else if (key === "Home") nextIdx = 0;
							else if (key === "End") nextIdx = tabs.length - 1;
							if (nextIdx >= 0) {
								if (typeof ev.preventDefault === "function") ev.preventDefault();
								var nextId = tabs[nextIdx].getAttribute("data-proof-tab");
								if (nextId) activate(nextId, true);
							}
						});
					})(i, tabs[i]);
				}

				if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
					window.requestIdleCallback(function () {
						for (var p = 0; p < panels.length; p++) {
							warmPanelImages(panels[p]);
						}
					});
				}
			})(roots[r]);
		}
	}

	function getOrCreateMarketingSessionKey() {
		try {
			if (typeof sessionStorage !== "undefined") {
				var saved = sessionStorage.getItem("dente_mkt_session");
				if (saved && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(saved)) {
					return saved;
				}
			}
		} catch (readSessErr) {
			warn("[dente-website] marketing session read fallback", readSessErr);
		}
		var generated = "";
		try {
			if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
				generated = crypto.randomUUID();
			}
		} catch (uuidErr) {
			warn("[dente-website] crypto.randomUUID unavailable", uuidErr);
		}
		if (!generated) {
			if (
				typeof crypto !== "undefined" &&
				typeof crypto.getRandomValues === "function" &&
				typeof Uint8Array !== "undefined"
			) {
				var hex = "0123456789abcdef";
				var arr = new Uint8Array(16);
				crypto.getRandomValues(arr);
				arr[6] = (arr[6] & 15) | 64;
				arr[8] = (arr[8] & 63) | 128;
				var parts = [];
				for (var idx = 0; idx < 16; idx++) {
					parts.push(hex[(arr[idx] >>> 4) & 15] + hex[arr[idx] & 15]);
					if (idx === 3 || idx === 5 || idx === 7 || idx === 9) parts.push("-");
				}
				generated = parts.join("");
			} else {
				return "";
			}
		}
		try {
			if (typeof sessionStorage !== "undefined") {
				sessionStorage.setItem("dente_mkt_session", generated);
			}
		} catch (writeSessErr) {
			warn("[dente-website] marketing session persist skipped", writeSessErr);
		}
		return generated;
	}

	function resolveSafeLandingPath() {
		var raw = window.location && typeof window.location.pathname === "string" ? window.location.pathname : "/";
		if (!raw || raw.charAt(0) !== "/" || raw.indexOf("//") === 0 || raw.indexOf("..") >= 0) {
			return "/";
		}
		return raw.slice(0, 200);
	}

	function resolveDeviceClass() {
		var w = typeof window !== "undefined" && typeof window.innerWidth === "number" ? window.innerWidth : 1280;
		if (w <= 768) return "mob";
		if (w <= 1024) return "tablet";
		return "pc";
	}

	var sentMarketingEvents = {};

	function sendZeroPhiMarketingEvent(eventName, attr, extra) {
		if (!eventName || sentMarketingEvents[eventName]) return;
		var hasBeaconTransport =
			(typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") ||
			typeof fetch === "function";
		if (!hasBeaconTransport) {
			sentMarketingEvents[eventName] = true;
			return;
		}
		var sessionKey = getOrCreateMarketingSessionKey();
		if (!sessionKey) {
			sentMarketingEvents[eventName] = true;
			warn("[dente-website] marketing beacon skipped: crypto unavailable");
			return;
		}
		sentMarketingEvents[eventName] = true;

		var variantRaw = attr && typeof attr.ab_variant === "string" ? attr.ab_variant.toLowerCase() : "direct";
		var variant =
			variantRaw === "a" || variantRaw === "b" || variantRaw === "c" || variantRaw === "d"
				? variantRaw
				: "direct";
		var payload = {
			eventName: eventName,
			sessionKey: sessionKey,
			variant: variant,
			landingPath: resolveSafeLandingPath(),
			deviceClass: resolveDeviceClass(),
		};
		if (attr && typeof attr.utm_source === "string" && attr.utm_source.length > 0) {
			payload.utmSource = attr.utm_source.slice(0, 80);
		}
		if (attr && typeof attr.utm_medium === "string" && attr.utm_medium.length > 0) {
			payload.utmMedium = attr.utm_medium.slice(0, 80);
		}
		if (attr && typeof attr.utm_campaign === "string" && attr.utm_campaign.length > 0) {
			payload.utmCampaign = attr.utm_campaign.slice(0, 120);
		}
		if (attr && typeof attr.utm_content === "string" && attr.utm_content.length > 0) {
			payload.utmContent = attr.utm_content.slice(0, 120);
		}
		if (extra && typeof extra === "object") {
			if (extra.ctaId === "primary" || extra.ctaId === "secondary") payload.ctaId = extra.ctaId;
			if (
				typeof extra.targetPath === "string" &&
				extra.targetPath.charAt(0) === "/" &&
				extra.targetPath.indexOf("//") !== 0 &&
				extra.targetPath.indexOf("..") < 0
			) {
				payload.targetPath = extra.targetPath.slice(0, 200);
			}
			if (extra.calcType === "loss" || extra.calcType === "migration") payload.calcType = extra.calcType;
			if (
				extra.demoRole === "solo_doctor" ||
				extra.demoRole === "owner" ||
				extra.demoRole === "admin" ||
				extra.demoRole === "doctor"
			) {
				payload.demoRole = extra.demoRole;
			}
		}

		var body = JSON.stringify(payload);
		var endpoint = "/api/marketing/event";
		try {
			if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
				var blob =
					typeof Blob !== "undefined"
						? new Blob([body], { type: "application/json" })
						: body;
				if (navigator.sendBeacon(endpoint, blob)) {
					return;
				}
			}
		} catch (beaconErr) {
			warn("[dente-website] marketing sendBeacon fallback", beaconErr);
		}
		try {
			if (typeof fetch === "function") {
				fetch(endpoint, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: body,
					keepalive: true,
				}).catch(function (fetchErr) {
					warn("[dente-website] marketing beacon fetch skipped", fetchErr);
				});
			}
		} catch (err) {
			warn("[dente-website] marketing beacon skipped", err);
		}
	}

	function bindDemoRoleSelectionFromQuery() {
		if (typeof document.querySelectorAll !== "function" || typeof window === "undefined" || !window.location) return;
		var cards = document.querySelectorAll("[data-demo-role-card]");
		if (!cards || cards.length === 0) return;
		try {
			var params = new URLSearchParams(window.location.search || "");
			var requestedRole = (params.get("role") || "").trim().toLowerCase();
			if (!requestedRole) return;
			var normalizedRole =
				requestedRole === "solo_doctor" || requestedRole === "owner" || requestedRole === "admin"
					? requestedRole
					: requestedRole === "doctor"
						? "solo_doctor"
						: "";
			if (!normalizedRole) return;
			for (var i = 0; i < cards.length; i++) {
				var card = cards[i];
				var cardRole = card.getAttribute("data-demo-role-card");
				var isMatch = cardRole === normalizedRole;
				card.setAttribute("data-role-selected", isMatch ? "true" : "false");
				if (card.classList) {
					card.classList.toggle("border-[var(--primary)]", isMatch);
					card.classList.toggle("ring-1", isMatch);
					card.classList.toggle("ring-[var(--primary)]", isMatch);
				}
				var launchLink = card.querySelector ? card.querySelector("[data-demo-launch-role]") : null;
				if (launchLink && launchLink.classList) {
					launchLink.classList.toggle("dente-btn-primary", isMatch);
					launchLink.classList.toggle("dente-btn-secondary", !isMatch);
				}
			}
		} catch (roleErr) {
			warn("[dente-website] demo role highlight skipped", roleErr);
		}
	}

	function bindMarketingTelemetry(attr) {
		sendZeroPhiMarketingEvent("lp_view", attr);
		if (typeof document.addEventListener !== "function") return;
		document.addEventListener("click", function (ev) {
			var target = ev && ev.target && typeof ev.target.closest === "function" ? ev.target.closest("a[href]") : null;
			if (!target) return;
			var rawHref = target.getAttribute("href") || "";
			if (rawHref.indexOf("https://demo.dentecrm.ru/") === 0) {
				var demoRole = "solo_doctor";
				try {
					var parsedDemo = new URL(rawHref);
					var r = parsedDemo.searchParams.get("role");
					if (r === "solo_doctor" || r === "owner" || r === "admin" || r === "doctor") {
						demoRole = r;
					}
				} catch (parseDemoErr) {
					warn("[dente-website] demo link parse skipped", parseDemoErr);
				}
				sendZeroPhiMarketingEvent("sandbox_started", attr, {
					ctaId: "primary",
					targetPath: "/demo",
					demoRole: demoRole,
				});
				return;
			}
			if (rawHref.indexOf("/demo") === 0 || rawHref.indexOf("/tariffs") === 0) {
				var targetPath = rawHref.split("?")[0].split("#")[0] || "/";
				var isPrimary =
					target.classList && typeof target.classList.contains === "function"
						? target.classList.contains("dente-btn-primary")
						: false;
				sendZeroPhiMarketingEvent("hero_cta_click", attr, {
					ctaId: isPrimary ? "primary" : "secondary",
					targetPath: targetPath,
				});
			}
		});

		document.addEventListener("input", function (ev) {
			var target = ev && ev.target;
			if (!target || typeof target.closest !== "function") return;
			if (target.closest('[data-testid="loss-calculator-island"]')) {
				sendZeroPhiMarketingEvent("migration_calc_used", attr, { calcType: "loss" });
			} else if (target.closest('[data-testid="competitor-tco-island"]')) {
				sendZeroPhiMarketingEvent("migration_calc_used", attr, { calcType: "migration" });
			}
		});
	}

	function bindShell() {
		var attr = captureAttribution();
		decorateAttributionLinks(attr);
		bindDemoRoleSelectionFromQuery();
		bindProductProofSwitchers();
		bindMarketingTelemetry(attr);
		var themeBtn = document.querySelector("[data-theme-toggle]");
		if (themeBtn) {
			themeBtn.addEventListener("click", function () {
				var cur = root.getAttribute("data-theme") === "dark" ? "dark" : "light";
				var next = cur === "dark" ? "light" : "dark";
				root.setAttribute("data-theme", next);
				try {
					localStorage.setItem("dente-site-theme", next);
				} catch (writeErr) {
					warn("[dente-website] theme preference persist skipped", writeErr);
				}
			});
		}

		var navBtn = document.querySelector("[data-mobile-nav-toggle]");
		var navPanel = document.querySelector("[data-mobile-nav-panel]");
		var closeBtn = document.querySelector("[data-mobile-nav-close]");

		function setOpen(open) {
			if (!navPanel || !navBtn) return;
			navPanel.classList.toggle("hidden", !open);
			navBtn.setAttribute("aria-expanded", open ? "true" : "false");
		}

		if (navBtn && navPanel) {
			navBtn.addEventListener("click", function () {
				setOpen(navPanel.classList.contains("hidden"));
			});
		}

		if (closeBtn) {
			closeBtn.addEventListener("click", function () {
				setOpen(false);
			});
		}

		if (navPanel && typeof navPanel.querySelectorAll === "function") {
			var panelLinks = navPanel.querySelectorAll("a");
			for (var i = 0; i < panelLinks.length; i++) {
				panelLinks[i].addEventListener("click", function () {
					setOpen(false);
				});
			}
		}

		if (typeof document.addEventListener === "function") {
			document.addEventListener("keydown", function (ev) {
				if (ev && ev.key === "Escape" && navPanel && !navPanel.classList.contains("hidden")) {
					setOpen(false);
					if (navBtn && typeof navBtn.focus === "function") navBtn.focus();
				}
			});
		}
	}

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", bindShell);
	} else {
		bindShell();
	}
})();
