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

	function bindShell() {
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
	}

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", bindShell);
	} else {
		bindShell();
	}
})();
