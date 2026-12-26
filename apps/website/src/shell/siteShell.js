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
		var links = document.querySelectorAll('a[href^="/tariffs"], a[href^="/demo"], a[href^="https://demo.dentecrm.ru/"]');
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
			})(roots[r]);
		}
	}

	function bindShell() {
		var attr = captureAttribution();
		decorateAttributionLinks(attr);
		bindProductProofSwitchers();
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
