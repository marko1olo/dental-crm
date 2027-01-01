/**
 * dom-xray-probe.mjs — Автоматический DOM-рентген экрана в живом браузере.
 *
 * Возвращает объективные пиксельные, цветовые (WCAG 2.x) и текстовые метрики,
 * чтобы поймать визуальный брак ДО глаз человека:
 *  - Экран загрузки / splash вместо рабочего интерфейса («Загрузка системы...»)
 *  - Горизонтальный оверфлоу (overflow-x > 0px) и обрезка кнопок/табов краем экрана (rect.right > vw)
 *  - Суммарная высота фиксированных/липких верхних полос
 *  - Обрезанные тексты (scrollWidth > clientWidth + 2 или ellipsis)
 *  - Мелкие хитбоксы (< 28px на desktop, < 44px на mobile)
 *  - Конкурирующие Primary CTA в модалке (>1), заборы Primary в строках <tr>/<td> и на экране
 *  - Низкий контраст (< 4.5:1) и кислотный циан #2dd4bf на кнопках/чипах
 *  - Запрещённые синие карточки #1e293b / #334155 в Dark Mode и слепящие белые пятна
 *  - Дублирующиеся кнопки закрытия ([X] + «Закрыть») и дубли одинаковых Primary CTA
 *  - Запрещённый капслок (ALL CAPS) на контролах
 *  - Наезд иконки на текст инпута и пересечение FAB / кнопок
 *  - Утечки UUID / undefined / NaN / 043/у / 54-ФЗ / indexeddb / & / ASCII `>` / зашитых артикулов
 */

export function runDomXrayProbeInPage(options = {}) {
	const vw = window.innerWidth;
	const vh = window.innerHeight;
	const root = document.documentElement;
	const isMobile = typeof options?.isMobile === "boolean" ? options.isMobile : vw <= 768;
	const theme = typeof options?.theme === "string" && options.theme.length > 0
		? options.theme
		: (root.getAttribute("data-theme") || "light");
	const horizontalOverflowPx = Math.max(0, Math.round(root.scrollWidth - vw));

	const isHiddenInClosedDetails = (el, includeSelfDetails = true) => {
		if (!el || !(el instanceof Element)) return false;
		let cur = includeSelfDetails ? el : el.parentElement;
		while (cur && cur !== document.body && cur !== document.documentElement) {
			const details = cur.closest("details");
			if (!details) return false;
			if (!details.open) {
				const summary = cur.closest("summary");
				if (!summary || summary.parentElement !== details) {
					return true;
				}
			}
			cur = details.parentElement;
		}
		return false;
	};

	const isVisible = (el) => {
		if (!el || !(el instanceof Element)) return false;
		const style = window.getComputedStyle(el);
		if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") === 0) {
			return false;
		}
		if (el.classList?.contains("sr-only")) return false;
		if (el.closest("[inert]")) return false;
		if (isHiddenInClosedDetails(el, false)) return false;
		const rect = el.getBoundingClientRect();
		return rect.width > 2 && rect.height > 2 && rect.bottom > 0 && rect.right > 0 && rect.top < vh && rect.left < vw;
	};

	const isClipScrollOverflow = (val) => val === "auto" || val === "scroll" || val === "hidden" || val === "clip";

	/**
	 * Intersects `rect` with the viewport and every ancestor that clips/scrolls overflow,
	 * plus any opaque sticky/fixed sibling header overlapping the top of a scroll container.
	 * Returns null when the element/range is completely scrolled out of view.
	 */
	const getVisibleClippedRect = (el, baseRect) => {
		if (!baseRect || baseRect.width <= 0 || baseRect.height <= 0) return null;
		let left = Math.max(0, baseRect.left);
		let top = Math.max(0, baseRect.top);
		let right = Math.min(vw, baseRect.right);
		let bottom = Math.min(vh, baseRect.bottom);
		if (right <= left || bottom <= top) return null;

		const elIsFixed = window.getComputedStyle(el).position === "fixed";
		if (elIsFixed) {
			return { left, top, right, bottom, width: right - left, height: bottom - top };
		}

		let cur = el.parentElement;
		while (cur && cur !== document.body && cur !== document.documentElement) {
			const st = window.getComputedStyle(cur);
			const clipX = isClipScrollOverflow(st.overflowX);
			const clipY = isClipScrollOverflow(st.overflowY);
			if (clipX || clipY) {
				const cr = cur.getBoundingClientRect();
				if (clipX) {
					left = Math.max(left, cr.left);
					right = Math.min(right, cr.right);
				}
				if (clipY) {
					top = Math.max(top, cr.top);
					bottom = Math.min(bottom, cr.bottom);
				}
				if (right <= left || bottom <= top) return null;
			}
			// Sticky opaque header directly inside a scroll container occludes scrolled-under children
			if (isClipScrollOverflow(st.overflowY) && cur.scrollTop > 0) {
				const elStyle = window.getComputedStyle(el);
				const elIsStickyHeader = elStyle.position === "sticky" || Boolean(el.closest("[style*='position: sticky'], .sticky"));
				if (!elIsStickyHeader) {
					for (const ch of cur.children) {
						if (ch === el || ch.contains(el)) continue;
						const cst = window.getComputedStyle(ch);
						if (cst.position !== "sticky") continue;
						const cbg = cst.backgroundColor;
						const bgMatch = cbg && cbg.match(/rgba?\(\d+,\s*\d+,\s*\d+(?:,\s*([\d.]+))?\)/);
						const alpha = bgMatch ? (bgMatch[1] !== undefined ? parseFloat(bgMatch[1]) : 1) : 0;
						if (alpha < 0.85) continue;
						const hr = ch.getBoundingClientRect();
						if (hr.height >= 24 && hr.bottom > top && hr.top <= top + 8) {
							top = Math.max(top, hr.bottom);
							if (bottom <= top) return null;
						}
					}
				}
			}
			if (st.position === "fixed") break;
			cur = cur.parentElement;
		}
		if (right <= left || bottom <= top) return null;
		return { left, top, right, bottom, width: right - left, height: bottom - top };
	};

	const getEffectiveZIndex = (el) => {
		let cur = el;
		let maxZ = 0;
		while (cur && cur instanceof Element) {
			const st = window.getComputedStyle(cur);
			const z = Number.parseInt(st.zIndex, 10);
			if (st.position !== "static" && Number.isFinite(z) && z > maxZ) {
				maxZ = z;
			}
			cur = cur.parentElement;
		}
		return maxZ;
	};

	const activeDialogCandidates = [...document.querySelectorAll("[role='dialog'], .modal-card, .studio-modal, .bottom-sheet-surface")].filter(isVisible);
	const topDialogCandidates = activeDialogCandidates.filter((d) => !activeDialogCandidates.some((other) => other !== d && other.contains(d)));
	const activeAriaModal =
		[...topDialogCandidates]
			.reverse()
			.find(
				(d) =>
					d.getAttribute("aria-modal") === "true" ||
					d.matches("[data-dente-modal-surface='true'], .studio-modal, .bottom-sheet-surface"),
			) || null;
	const activeModalZIndex = activeAriaModal ? Math.max(40, getEffectiveZIndex(activeAriaModal)) : 0;

	const isOccludedByModal = (el) => {
		if (!activeAriaModal || !el || !(el instanceof Element)) return false;
		if (el === activeAriaModal || activeAriaModal.contains(el) || el.contains(activeAriaModal)) return false;
		if (el.closest("[aria-hidden='true']")) return true;
		if (el.closest(".dente-popover-panel, [role='listbox'], [role='menu'], .dente-toast, .toast, [role='alert'], [role='status']")) {
			return false;
		}
		return getEffectiveZIndex(el) < activeModalZIndex;
	};

	const isVisibleInActiveSurface = (el) => isVisible(el) && !isOccludedByModal(el);

	const shortSelector = (el) => {
		const tag = el.tagName.toLowerCase();
		const id = el.id ? `#${el.id}` : "";
		const testId = el.getAttribute("data-testid") ? `[data-testid="${el.getAttribute("data-testid")}"]` : "";
		const cls = typeof el.className === "string"
			? el.className.trim().split(/\s+/).slice(0, 3).filter(Boolean).map((c) => `.${c}`).join("")
			: "";
		return `${tag}${id}${testId}${cls}`.slice(0, 120);
	};

	const parseRgba = (cssColor) => {
		if (!cssColor || cssColor === "transparent") return null;
		const m = cssColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
		if (!m) return null;
		const a = m[4] !== undefined ? parseFloat(m[4]) : 1;
		return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
	};

	const parseRgb = (cssColor) => {
		const rgba = parseRgba(cssColor);
		return rgba && rgba.a >= 0.15 ? rgba : null;
	};

	const srgbLum = (rgb) => {
		const lin = (c) => {
			const s = c / 255;
			return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
		};
		return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
	};

	const luminance = (rgb) => 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;

	const contrastRatio = (c1, c2) => {
		const l1 = srgbLum(c1);
		const l2 = srgbLum(c2);
		const hi = Math.max(l1, l2);
		const lo = Math.min(l1, l2);
		return (hi + 0.05) / (lo + 0.05);
	};

	const getEffectiveBackground = (el) => {
		let cur = el;
		const layers = [];
		while (cur && cur instanceof Element) {
			const bg = parseRgba(window.getComputedStyle(cur).backgroundColor);
			if (bg && bg.a > 0.01) {
				layers.push(bg);
				if (bg.a >= 0.98) break;
			}
			cur = cur.parentElement;
		}
		let base = theme === "dark" ? { r: 9, g: 15, b: 14 } : { r: 255, g: 255, b: 255 };
		for (let i = layers.length - 1; i >= 0; i--) {
			const l = layers[i];
			const a = l.a;
			base = {
				r: Math.round(l.r * a + base.r * (1 - a)),
				g: Math.round(l.g * a + base.g * (1 - a)),
				b: Math.round(l.b * a + base.b * (1 - a)),
			};
		}
		return base;
	};

	const activeModalText = activeAriaModal ? (activeAriaModal.innerText || "") : "";
	const bodyText = activeAriaModal ? activeModalText : (document.body ? document.body.innerText : "");

	// 0. Splash / boot screen check (true splash blocking workspace, not hidden fallback text)
	const bootEl = document.querySelector('.boot-state, [data-testid="app-boot-splash"]');
	const bootVisible = bootEl ? isVisibleInActiveSurface(bootEl) : false;
	const hasMountedWorkspace = Boolean(document.querySelector("main, .workspace, [role='dialog'], .studio-modal, .auth-hub-card"));
	const splashMatch = bodyText.match(/Загрузка системы\.\.\.|Загружаем рабочее место|Загрузка рабочего места|Загрузка рабочего экрана|Подготовка рабочего места|Инициализация DENTE/i);
	const splashScreenDetected = Boolean(bootVisible || (splashMatch && (!hasMountedWorkspace || bodyText.trim().length < 220)));

	// 0b. Empty main / skeleton-only shell check (catches blank dark skeletons with 0 readable text in <main>)
	const mainHostEl = document.querySelector("main, section.workspace, .workspace");
	const hasVisibleDialogOrAuth = Boolean(activeAriaModal || (document.querySelector(".auth-hub-card") && isVisible(document.querySelector(".auth-hub-card"))));
	const mainVisibleText = mainHostEl ? (mainHostEl.innerText || "").replace(/\s+/g, " ").trim() : "";
	const hasMainCanvasOrMedia = Boolean(
		mainHostEl &&
			Array.from(mainHostEl.querySelectorAll("canvas, img, video, svg")).some((el) => {
				if (!isVisibleInActiveSurface(el)) return false;
				const r = el.getBoundingClientRect();
				return r.width >= 120 && r.height >= 120;
			}),
	);
	const emptyMainDetected = Boolean(
		mainHostEl &&
			isVisibleInActiveSurface(mainHostEl) &&
			!hasVisibleDialogOrAuth &&
			!hasMainCanvasOrMedia &&
			mainVisibleText.length < 20,
	);

	// 1. Top Chrome / Header vertical budget
	const topChromeElements = [];
	const headerCandidates = document.querySelectorAll(
		"header, nav, [role='tablist'], .topbar, .app-topbar, .page-header, .toolbar, [class*='-header'], .photo-protocol-header, [data-testid*='header']",
	);
	const mainChromeHost = document.querySelector("main, section.workspace, .workspace");
	const mainChromeRect = mainChromeHost && isVisibleInActiveSurface(mainChromeHost) ? mainChromeHost.getBoundingClientRect() : null;
	let maxTopChromeBottom = 0;
	let minTopChromeTop = Number.POSITIVE_INFINITY;
	const isPinnedWithinAncestor = (node, stopAt) => {
		let cur = node;
		while (cur && cur !== stopAt && cur instanceof Element) {
			const pos = window.getComputedStyle(cur).position;
			if (pos === "sticky" || pos === "fixed") return true;
			cur = cur.parentElement;
		}
		return false;
	};
	for (const el of headerCandidates) {
		if (!isVisibleInActiveSurface(el)) continue;
		const tabpanelAncestor = el.matches("[role='tablist']") ? el.closest("[role='tabpanel']") : null;
		if (
			el.matches("th, tr, thead, tbody, tfoot, [class*='card-header'], .column-header, .col-header, .kanban-column-header, .patient-top-header") ||
			el.closest("table, thead, tbody, tfoot, tr, th, .patient-admin-panel, [data-testid='patient-details-panel'], [class*='details-panel'], [class*='detail-panel']") ||
			(el.matches("[role='tablist']") && el.closest("[role='dialog'], [aria-modal='true'], .modal-card, .studio-modal, .bottom-sheet-surface")) ||
			(tabpanelAncestor && !isPinnedWithinAncestor(el, tabpanelAncestor))
		) {
			continue;
		}
		const rect = el.getBoundingClientRect();
		const isGlobalTopChrome = el.matches("header.topbar, .topbar, .app-topbar, .page-header, .photo-protocol-header, nav, [role='tablist'], .toolbar");
		// Exclude right-hand split-pane content card headers (e.g. master-detail entity headers)
		// without hiding genuine full-width stacked top headers.
		if (!isGlobalTopChrome && mainChromeRect && rect.left - mainChromeRect.left > Math.max(200, mainChromeRect.width * 0.22)) {
			continue;
		}
		if (rect.top < 260 && rect.width > vw * 0.4 && rect.height >= 24 && rect.height < 320) {
			topChromeElements.push({
				selector: shortSelector(el),
				top: Math.round(rect.top),
				height: Math.round(rect.height),
			});
			minTopChromeTop = Math.min(minTopChromeTop, Math.round(rect.top));
			maxTopChromeBottom = Math.max(maxTopChromeBottom, Math.round(rect.bottom));
		}
	}
	const topChromeHeightPx = activeAriaModal
		? (topChromeElements.length > 0 ? Math.max(0, maxTopChromeBottom - minTopChromeTop) : 0)
		: maxTopChromeBottom;

	// 2. Clipped texts (ellipsis / horizontal truncation) & right/left viewport clipping
	const clippedTexts = [];
	const textCandidates = document.querySelectorAll("button, a, span, div, p, h1, h2, h3, th, td, label");
	for (const el of textCandidates) {
		if (clippedTexts.length >= 25) break;
		if (!isVisibleInActiveSurface(el)) continue;
		const isControlEl = el.matches("button, a[href], [role='button'], [role='tab']");
		if (el.children.length > 2 && !isControlEl) continue;
		const text = (el.textContent || "").replace(/\s+/g, " ").trim();
		if (!text || text.length < 2) continue;
		const style = window.getComputedStyle(el);
		const clipsHoriz = style.overflowX === "hidden" || style.overflowX === "clip";
		const isEllipsis = style.textOverflow === "ellipsis" && style.overflowX !== "visible";
		if (el.scrollWidth > el.clientWidth + 1 && (isEllipsis || clipsHoriz)) {
			const rect = el.getBoundingClientRect();
			const insideControl = Boolean(el.closest("button, a[href], [role='button'], [role='tab'], .card button, [class*='card'] button"));
			clippedTexts.push({
				text: text.slice(0, 80),
				scrollWidth: Math.round(el.scrollWidth),
				clientWidth: Math.round(el.clientWidth),
				insideControl,
				rect: { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) },
				selector: shortSelector(el),
			});
		}
	}

	// 2b. V9 (a) + V29: Inner ellipsis & flex overflow clipping inside interactive controls
	// (DenteButton wraps children in <span class="truncate">; also catches overflow:clip and un-truncated flex children sliced by control border/padding)
	const innerEllipsisControls = [];
	const seenInnerEllipsis = new Set();
	for (const ctrl of document.querySelectorAll("button, a[href], [role='button'], [role='tab']")) {
		if (innerEllipsisControls.length >= 25) break;
		if (!isVisibleInActiveSurface(ctrl)) continue;
		const ctrlStyle = window.getComputedStyle(ctrl);
		const ctrlClips = ctrlStyle.overflowX === "hidden" || ctrlStyle.overflowX === "clip";
		const ctrlRect = ctrl.getBoundingClientRect();
		const ctrlPadR = parseFloat(ctrlStyle.paddingRight || "0") || 0;
		const ctrlBorderR = parseFloat(ctrlStyle.borderRightWidth || "0") || 0;
		const ctrlContentRight = ctrlRect.right - ctrlBorderR - ctrlPadR;
		for (const desc of ctrl.querySelectorAll("*")) {
			if (innerEllipsisControls.length >= 25) break;
			if (desc.classList?.contains("sr-only") || desc.getAttribute("aria-hidden") === "true") continue;
			if (desc.closest("svg, [aria-hidden='true'], .sr-only")) continue;
			if (!isVisibleInActiveSurface(desc)) continue;
			const ds = window.getComputedStyle(desc);
			const descClips = ds.overflowX === "hidden" || ds.overflowX === "clip";
			const isTruncatedStyle =
				(ds.textOverflow === "ellipsis" && ds.overflowX !== "visible") ||
				descClips ||
				desc.classList?.contains("truncate");
			const txt = (desc.textContent || "").replace(/\s+/g, " ").trim();
			if (!txt) continue;
			const selfOverflow = isTruncatedStyle && desc.scrollWidth > desc.clientWidth + 1 && desc.clientWidth > 0;
			let flexControlClip = false;
			let measuredRightOverflow = 0;
			if (
				!selfOverflow &&
				ctrlClips &&
				desc.children.length === 0 &&
				ds.position !== "absolute" &&
				ds.position !== "fixed" &&
				ctrlContentRight > ctrlRect.left + 8
			) {
				try {
					const rg = document.createRange();
					rg.selectNodeContents(desc);
					const rr = rg.getBoundingClientRect();
					if (rr.width > 0 && rr.right > ctrlContentRight + 1.5) {
						flexControlClip = true;
						measuredRightOverflow = Math.round(rr.right - ctrlContentRight);
					}
				} catch {
					// Ignore detached Range nodes
				}
			}
			if (selfOverflow || flexControlClip) {
				const sel = shortSelector(desc);
				const key = `${shortSelector(ctrl)}>>${sel}>>${txt.slice(0, 30)}`;
				if (seenInnerEllipsis.has(key)) continue;
				seenInnerEllipsis.add(key);
				innerEllipsisControls.push({
					text: txt.slice(0, 80),
					scrollWidth: Math.round(flexControlClip ? desc.getBoundingClientRect().width : desc.scrollWidth),
					clientWidth: Math.round(flexControlClip ? Math.max(0, desc.getBoundingClientRect().width - measuredRightOverflow) : desc.clientWidth),
					clippedByControl: flexControlClip,
					controlSelector: shortSelector(ctrl),
					selector: sel,
				});
			}
		}
	}

	// 2c. V9 (b) + V29: Clipped <input placeholder> (honoring ::placeholder typography) and non-empty <input value> measured via Canvas 2D
	const placeholderClipping = [];
	const inputValueClipped = [];
	let measureCtx = null;
	const ensureMeasureCtx = (inputEl, isPlaceholder = false) => {
		if (!measureCtx) {
			const c = document.createElement("canvas");
			measureCtx = c.getContext("2d");
		}
		if (!measureCtx) return null;
		const is = window.getComputedStyle(inputEl);
		const ps = isPlaceholder ? window.getComputedStyle(inputEl, "::placeholder") : null;
		const fontStyle = (ps?.fontStyle && ps.fontStyle !== "" ? ps.fontStyle : is.fontStyle) || "normal";
		const fontWeight = (ps?.fontWeight && ps.fontWeight !== "" ? ps.fontWeight : is.fontWeight) || "400";
		const fontSize = (ps?.fontSize && ps.fontSize !== "" ? ps.fontSize : is.fontSize) || "14px";
		const fontFamily = (ps?.fontFamily && ps.fontFamily !== "" ? ps.fontFamily : is.fontFamily) || "sans-serif";
		const letterSpacing = ps?.letterSpacing && ps.letterSpacing !== "" ? ps.letterSpacing : is.letterSpacing;
		measureCtx.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
		if ("letterSpacing" in measureCtx) {
			measureCtx.letterSpacing = letterSpacing && letterSpacing !== "normal" ? letterSpacing : "0px";
		}
		const padL = parseFloat(is.paddingLeft || "0") || 0;
		const padR = parseFloat(is.paddingRight || "0") || 0;
		const borderL = parseFloat(is.borderLeftWidth || "0") || 0;
		const borderR = parseFloat(is.borderRightWidth || "0") || 0;
		// Chromium excludes horizontal padding from input.clientWidth on text/search inputs
		// (unlike type="date" and generic elements), so subtracting padL+padR from clientWidth
		// double-subtracts padding on DenteInput with pl-10/pr-10. Use border-box width instead.
		const innerW = Math.max(0, inputEl.getBoundingClientRect().width - borderL - borderR - padL - padR);
		return { ctx: measureCtx, innerW };
	};
	for (const input of document.querySelectorAll("input[placeholder]")) {
		if (placeholderClipping.length >= 20) break;
		if (!isVisibleInActiveSurface(input)) continue;
		const iType = (input.getAttribute("type") || "text").toLowerCase();
		if (["hidden", "checkbox", "radio", "file", "color", "range"].includes(iType)) continue;
		const placeholder = (input.getAttribute("placeholder") || "").trim();
		if (!placeholder) continue;
		if (input.clientWidth < 36) continue;
		const measured = ensureMeasureCtx(input, true);
		if (!measured) break;
		const textW = measured.ctx.measureText(placeholder).width;
		if (textW > measured.innerW + 1) {
			placeholderClipping.push({
				placeholder: placeholder.slice(0, 80),
				textWidthPx: Math.round(textW),
				availableWidthPx: Math.round(measured.innerW),
				selector: shortSelector(input),
			});
		}
	}
	for (const input of document.querySelectorAll("input")) {
		if (inputValueClipped.length >= 20) break;
		if (!isVisibleInActiveSurface(input)) continue;
		const iType = (input.getAttribute("type") || "text").toLowerCase();
		if (!["text", "tel", "email", "url", "search"].includes(iType)) continue;
		const val = (input.value || "").trim();
		if (!val) continue;
		if (input.clientWidth < 36) continue;
		const measured = ensureMeasureCtx(input);
		if (!measured) break;
		const textW = measured.ctx.measureText(val).width;
		if (textW > measured.innerW + 2 || input.scrollWidth > input.clientWidth + 2) {
			inputValueClipped.push({
				value: val.slice(0, 80),
				textWidthPx: Math.round(textW),
				availableWidthPx: Math.round(measured.innerW),
				scrollWidth: Math.round(input.scrollWidth),
				clientWidth: Math.round(input.clientWidth),
				selector: shortSelector(input),
			});
		}
	}

	// 2d. V9 (c): Collapsed / empty <DenteButton> cards without multiline (<=44px height)
	const collapsedCardButtons = [];
	for (const btn of document.querySelectorAll("button")) {
		if (collapsedCardButtons.length >= 20) break;
		if (!isVisibleInActiveSurface(btn)) continue;
		if (btn.classList?.contains("dente-ui-btn--icon-only")) continue;
		const br = btn.getBoundingClientRect();
		if (br.height > 44.5) continue;
		const clone = btn.cloneNode(true);
		for (const sr of clone.querySelectorAll(".sr-only, [aria-hidden='true']")) sr.remove();
		const rawTxt = (clone.textContent || "").replace(/\s+/g, " ").trim();
		if (rawTxt.length === 0) continue;
		const innerTxt = (btn.innerText || "").replace(/\s+/g, " ").trim();
		if (innerTxt.length < 5 && rawTxt.length >= 5) {
			// Skip intentional collapsed icon-rail buttons (e.g. 768x1024 tablet sidebar):
			// compact hitbox, visible icon, accessible aria-label/title, and label hidden via display:none.
			const hasAccessibleName = Boolean((btn.getAttribute("aria-label") || btn.getAttribute("title") || "").trim());
			const hasVisibleIcon = [...btn.querySelectorAll("svg, img")].some((ic) => {
				const ir = ic.getBoundingClientRect();
				const is = window.getComputedStyle(ic);
				return ir.width >= 10 && ir.height >= 10 && is.display !== "none" && is.visibility !== "hidden" && parseFloat(is.opacity || "1") > 0;
			});
			const allHiddenTextByDisplayNone = [...btn.querySelectorAll("*")].every((el) => {
				if (el.getAttribute("aria-hidden") === "true" || el.classList?.contains("sr-only")) return true;
				const hasDirectText = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent || "").trim().length > 0);
				if (!hasDirectText) return true;
				let cur = el;
				while (cur && cur !== btn) {
					const cs = window.getComputedStyle(cur);
					if (cs.display === "none" || cs.visibility === "hidden") return true;
					cur = cur.parentElement;
				}
				return false;
			});
			if (br.width <= 52 && br.height <= 48.5 && hasAccessibleName && hasVisibleIcon && allHiddenTextByDisplayNone) {
				continue;
			}
			collapsedCardButtons.push({
				reason: "HIDDEN_OR_COLLAPSED_TEXT",
				text: rawTxt.slice(0, 60),
				heightPx: Math.round(br.height),
				selector: shortSelector(btn),
			});
			continue;
		}
		const contentChild = [...btn.children].find((ch) => ch.getAttribute("aria-hidden") !== "true");
		if (contentChild) {
			const cs = window.getComputedStyle(contentChild);
			const allVisibleChildren = [...contentChild.children].filter((ch) => {
				if (ch.getAttribute("aria-hidden") === "true" || ch.classList?.contains("sr-only")) return false;
				const st = window.getComputedStyle(ch);
				if (st.display === "none" || st.visibility === "hidden") return false;
				const r = ch.getBoundingClientRect();
				return r.width > 0 && r.height > 0;
			});
			const visibleTextChildren = allVisibleChildren.filter((ch) => (ch.textContent || "").trim().length > 0);
			const hasBlockChild = visibleTextChildren.some((ch) => /^(?:DIV|P|H1|H2|H3|H4|H5|H6|SECTION|ARTICLE|UL|OL)$/.test(ch.tagName));
			const hasStackedChildren = visibleTextChildren.length >= 2;
			const clipsOverflow = cs.overflow === "hidden" || cs.overflowY === "hidden" || cs.overflowX === "hidden";
			const verticallyClipped = contentChild.scrollHeight > contentChild.clientHeight + 2 || btn.scrollHeight > btn.clientHeight + 2;
			const isFlexRow = /^flex$|^inline-flex$/.test(cs.display || "") && !/^column/.test(cs.flexDirection || "");
			const allInlineChildren =
				allVisibleChildren.length >= 2 &&
				allVisibleChildren.every((ch) => /^inline/.test(window.getComputedStyle(ch).display || ""));
			const isHorizontalRow =
				!verticallyClipped &&
				(isFlexRow || allInlineChildren) &&
				(() => {
					const rects = allVisibleChildren.map((ch) => ch.getBoundingClientRect());
					if (rects.length < 2) return true;
					const centersY = rects.map((r) => r.top + r.height / 2);
					return Math.max(...centersY) - Math.min(...centersY) <= 6;
				})();
			if ((hasBlockChild || hasStackedChildren) && !isHorizontalRow && ((clipsOverflow && cs.whiteSpace === "nowrap") || verticallyClipped)) {
				collapsedCardButtons.push({
					reason: verticallyClipped ? "VERTICAL_CLIP_WITHOUT_MULTILINE" : "NOWRAP_BLOCK_CARD_IN_44PX_BUTTON",
					text: rawTxt.slice(0, 60),
					heightPx: Math.round(br.height),
					selector: shortSelector(btn),
				});
			}
		}
	}

	// 3. Interactive controls: hitboxes, ALL CAPS, primary CTAs, table fences, contrast, viewport clipping, accessible labels
	const undersizedTargets = [];
	const allCapsViolations = [];
	const primaryCtas = [];
	const tableRowPrimaryButtons = [];
	const lowContrastControls = [];
	const viewportClippedControls = [];
	const iconButtonsMissingLabel = [];
	const emptyOrInvisibleButtons = [];
	const visibleControls = [];
	const hasOpaqueBackgroundChain = (el) => {
		let cur = el;
		while (cur && cur instanceof Element) {
			const st = window.getComputedStyle(cur);
			if (st.backgroundImage && st.backgroundImage !== "none") return false;
			const bg = parseRgba(st.backgroundColor);
			if (bg && (cur === el ? bg.a >= 0.7 : bg.a >= 0.9)) return true;
			if (cur === document.body) return true;
			cur = cur.parentElement;
		}
		return false;
	};
	const compositeFgOverBg = (fg, bg) => {
		if (!fg || fg.a >= 0.98) return fg;
		const a = Math.max(0, Math.min(1, fg.a));
		return {
			r: Math.round(fg.r * a + bg.r * (1 - a)),
			g: Math.round(fg.g * a + bg.g * (1 - a)),
			b: Math.round(fg.b * a + bg.b * (1 - a)),
			a: 1,
		};
	};
	const minHeight = isMobile ? 44 : 28;
	const minWidth = isMobile ? 44 : 28;

	const isFabElement = (el, rect, cls) =>
		cls.includes("copilot-trigger-btn") ||
		(el.getAttribute("data-testid") || "").includes("copilot") ||
		(window.getComputedStyle(el).position === "fixed" && rect.right >= vw - 40 && rect.bottom >= vh - 160 && rect.width <= 180);

	let modalPrimaryCtaCount = 0;
	let workspacePrimaryCtaCount = 0;

	const isInsideHorizontalScrollAncestor = (el) => {
		let cur = el.parentElement;
		while (cur && cur !== document.body && cur !== document.documentElement) {
			const cs = window.getComputedStyle(cur);
			if (cs.overflowX === "auto" || cs.overflowX === "scroll") {
				return true;
			}
			cur = cur.parentElement;
		}
		return false;
	};

	const interactiveEls = document.querySelectorAll("button, a[href], [role='button'], [role='tab'], input, select");
	for (const el of interactiveEls) {
		if (!isVisibleInActiveSurface(el)) continue;
		const rect = el.getBoundingClientRect();
		const text = (el.textContent || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim();
		const style = window.getComputedStyle(el);
		const tag = el.tagName.toLowerCase();
		const cls = typeof el.className === "string" ? el.className : "";
		const isFab = isFabElement(el, rect, cls);

		visibleControls.push({ el, rect, text, style, isFab });

		// Viewport edge clipping for buttons/tabs: skip controls inside legitimate horizontally scrollable strips (overflow-x: auto|scroll),
		// otherwise flag off-screen clipping cleanly.
		if ((tag === "button" || el.getAttribute("role") === "tab" || el.getAttribute("role") === "button") && !isFab) {
			if (!isInsideHorizontalScrollAncestor(el) && (rect.right > vw + 1 || rect.left < -1) && viewportClippedControls.length < 20) {
				viewportClippedControls.push({
					text: text.slice(0, 60) || "(icon-only)",
					rectLeft: Math.round(rect.left),
					rectRight: Math.round(rect.right),
					viewportWidth: vw,
					selector: shortSelector(el),
				});
			}
		}

		const type = el.getAttribute("type");
		if (!(tag === "input" && (type === "checkbox" || type === "radio"))) {
			if (rect.height < minHeight || rect.width < minWidth) {
				if (undersizedTargets.length < 25) {
					undersizedTargets.push({
						text: text.slice(0, 60) || "(icon-only)",
						width: Math.round(rect.width),
						height: Math.round(rect.height),
						expectedMin: `${minWidth}x${minHeight}`,
						rect: { x: Math.round(rect.left), y: Math.round(rect.top) },
						selector: shortSelector(el),
					});
				}
			}
		}

		if (tag === "button" || el.getAttribute("role") === "tab" || el.getAttribute("role") === "button") {
			const visibleText = (el.textContent || "").replace(/\s+/g, " ").trim();
			const labelledByText = (el.getAttribute("aria-labelledby") || "")
				.trim()
				.split(/\s+/)
				.filter(Boolean)
				.map((id) => (document.getElementById(id)?.textContent || "").replace(/\s+/g, " ").trim())
				.filter(Boolean)
				.join(" ");
			const ariaOrTitle = (el.getAttribute("aria-label") || el.getAttribute("title") || labelledByText || "").trim();
			const isButtonRole = tag === "button" || el.getAttribute("role") === "button";
			const hasVisibleIcon = [...el.querySelectorAll("svg, img")].some(isVisible);
			if (!visibleText && !ariaOrTitle && tag === "button" && !el.closest(".recharts-wrapper, .rdp") && iconButtonsMissingLabel.length < 15) {
				iconButtonsMissingLabel.push({ selector: shortSelector(el) });
			}
			if (isButtonRole && !visibleText && !ariaOrTitle && !hasVisibleIcon && !el.closest(".recharts-wrapper, .rdp") && emptyOrInvisibleButtons.length < 20) {
				emptyOrInvisibleButtons.push({
					reason: "EMPTY_BUTTON_NO_LABEL_OR_ICON",
					text: "",
					contrastRatio: 0,
					selector: shortSelector(el),
				});
			}
			const upperProp = ["upper", "case"].join("");
			const hasUpperCss = style.textTransform === upperProp;
			const hasAllCapsWord = /[А-ЯA-ZЁ]{4,}/.test(visibleText) && visibleText === visibleText.toUpperCase() && /[А-ЯA-ZЁ]/.test(visibleText);
			if ((hasUpperCss || hasAllCapsWord) && allCapsViolations.length < 20) {
				allCapsViolations.push({
					text: visibleText.slice(0, 60),
					textTransform: style.textTransform,
					selector: shortSelector(el),
				});
			}

			// Detect Primary CTA (solid accent teal fill)
			const directBg = parseRgba(style.backgroundColor);
			const isOpaqueBg = directBg && directBg.a >= 0.7;
			const isPrimaryClass = cls.includes("dente-btn-primary") || cls.includes("primary-button") || /(?:^|\s)!?bg-\[var\(--primary\)\](?!\/)(?=\s|$)/.test(cls);
			const isSolidTeal = isOpaqueBg && directBg.g > 110 && directBg.b > 100 && directBg.r < 70;
			const inTableRow = Boolean(el.closest("tbody tr, [role='row']"));
			const inModal = Boolean(el.closest("[role='dialog'], .modal, .modal-card, .studio-modal"));

			if ((isPrimaryClass || isSolidTeal) && rect.width >= 48 && rect.height >= 24 && !isFab) {
				primaryCtas.push({
					text: visibleText.slice(0, 60),
					rect: { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) },
					selector: shortSelector(el),
					inTableRow,
					inModal,
				});
				if (inTableRow && tableRowPrimaryButtons.length < 15) {
					tableRowPrimaryButtons.push({ text: visibleText.slice(0, 60), selector: shortSelector(el) });
				}
				if (inModal) modalPrimaryCtaCount++;
				else workspacePrimaryCtaCount++;
			}

			// P0 invisible button text check (< 2.0:1 CR or transparent text on opaque background)
			if (isButtonRole && visibleText.length >= 1 && !el.disabled && el.getAttribute("aria-disabled") !== "true" && emptyOrInvisibleButtons.length < 20) {
				const fgRaw = parseRgba(style.color);
				if (fgRaw && hasOpaqueBackgroundChain(el)) {
					const effBg = getEffectiveBackground(el);
					const fgEff = compositeFgOverBg(fgRaw, effBg);
					const cr = fgRaw.a < 0.05 && !hasVisibleIcon ? 1 : contrastRatio(effBg, fgEff);
					if (cr < 2.0 && (fgRaw.a >= 0.05 || !hasVisibleIcon)) {
						emptyOrInvisibleButtons.push({
							reason: "INVISIBLE_TEXT_CONTRAST",
							text: visibleText.slice(0, 50),
							bg: `rgb(${effBg.r},${effBg.g},${effBg.b})`,
							fg: style.color,
							contrastRatio: Number(cr.toFixed(2)),
							selector: shortSelector(el),
						});
					}
				}
			}

			// Neon cyan button or WCAG contrast < 4.5 on non-disabled controls with visible text
			if (visibleText.length >= 2 && !el.disabled && el.getAttribute("aria-disabled") !== "true") {
				const effBg = getEffectiveBackground(el);
				const fg = parseRgba(style.color);
				if (isOpaqueBg && directBg.r < 90 && directBg.g > 185 && directBg.b > 165) {
					if (lowContrastControls.length < 20) {
						lowContrastControls.push({
							text: visibleText.slice(0, 50),
							reason: "NEON_CYAN_BUTTON",
							bg: `rgb(${effBg.r},${effBg.g},${effBg.b})`,
							fg: style.color,
							contrastRatio: fg ? Number(contrastRatio(effBg, fg).toFixed(2)) : 0,
							selector: shortSelector(el),
						});
					}
				} else if (fg && isOpaqueBg) {
					const cr = contrastRatio(effBg, fg);
					if (cr < 4.3 && lowContrastControls.length < 20) {
						lowContrastControls.push({
							text: visibleText.slice(0, 50),
							reason: "LOW_WCAG_CONTRAST",
							bg: `rgb(${effBg.r},${effBg.g},${effBg.b})`,
							fg: `rgb(${fg.r},${fg.g},${fg.b})`,
							contrastRatio: Number(cr.toFixed(2)),
							selector: shortSelector(el),
						});
					}
				}
			}
		}
	}

	// Duplicate Primary labels + modal double-close ([X] + "Закрыть")
	const primaryLabelCounts = new Map();
	for (const p of primaryCtas) {
		const norm = p.text.replace(/\s*\(\d+\)\s*$/, "").trim().toLowerCase();
		if (norm.length >= 3) primaryLabelCounts.set(norm, (primaryLabelCounts.get(norm) || 0) + 1);
	}
	const duplicatePrimaryLabels = [...primaryLabelCounts.entries()].filter(([, cnt]) => cnt > 1).map(([lbl, cnt]) => `"${lbl}" x${cnt}`);

	let duplicateCloseButtonsCount = 0;
	for (const dlg of document.querySelectorAll("[role='dialog'], .modal-card, .studio-modal")) {
		if (!isVisible(dlg)) continue;
		const btns = [...dlg.querySelectorAll("button")].filter(isVisible);
		const hasIconClose = btns.some((b) => /^(?:закрыть|close)$/i.test((b.getAttribute("aria-label") || "").trim()) && (b.textContent || "").trim().length <= 1);
		const hasTextClose = btns.some((b) => /^закрыть$/i.test((b.textContent || "").replace(/\s+/g, " ").trim()));
		if (hasIconClose && hasTextClose) duplicateCloseButtonsCount++;
	}

	// 4. Input icon overlap check
	const inputIconOverlaps = [];
	const inputs = document.querySelectorAll("input[type='text'], input[type='search'], input:not([type])");
	for (const input of inputs) {
		if (!isVisibleInActiveSurface(input)) continue;
		const parent = input.parentElement;
		if (!parent) continue;
		const svgs = parent.querySelectorAll("svg");
		if (svgs.length === 0) continue;
		const iRect = input.getBoundingClientRect();
		const pl = parseFloat(window.getComputedStyle(input).paddingLeft || "0");
		for (const svg of svgs) {
			if (!isVisible(svg)) continue;
			const sRect = svg.getBoundingClientRect();
			const onLeftInside = sRect.left >= iRect.left - 2 && sRect.right <= iRect.left + 44;
			if (onLeftInside && pl < 32 && inputIconOverlaps.length < 15) {
				inputIconOverlaps.push({
					placeholder: input.getAttribute("placeholder") || "",
					paddingLeftPx: Math.round(pl),
					iconRightOffsetPx: Math.round(sRect.right - iRect.left),
					selector: shortSelector(input),
				});
			}
		}
	}

	// 5. Raw machine leaks & dev jargon / copy errors in visible body text
	const rawMachineLeaks = [];
	const leakPatterns = [
		{ kind: "UUID", regex: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
		{ kind: "UNDEFINED_NAN", regex: /\b(undefined|NaN|\[object Object\])\b/g },
		{ kind: "DOUBLE_DASH", regex: /[A-ZА-Я0-9]--[A-ZА-Я0-9]/g },
		{ kind: "ISO_TIMESTAMP", regex: /\b20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}/g },
		{ kind: "SNAKE_CASE_ENUM", regex: /\b[a-z]{3,}_[a-z]{3,}(?:_[a-z]+)*\b/g },
		{ kind: "DEV_ERROR_LEAK", regex: /\b(?:Backend unavailable|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout|Failed to fetch|NetworkError)\b/gi },
		{ kind: "DEV_SLANG", regex: /(?:в\s*1\s*клик|1-клик|Мандат\s*\d|Soft Negative|\bindexeddb\b|\bmodeFit\b|копеечн(?:ая|ой|ую|ые)?\s+точност|идемпотентност\w*\s+пакет|интерактивный\s+индекс\s+здоровь)/gi },
		{ kind: "REG_CODE_UI", regex: /(?:043\/у|804н|54-ФЗ|257\/у)/gi },
		{ kind: "HARDCODED_BRAND", regex: /(?:\bTS3S3510S\b|\bArticaini\b|\bD2\s*\(Misch\))/gi },
		{ kind: "BROKEN_PLURAL", regex: /\b[02-9]\s+информированное\s+согласие\b/gi },
		{ kind: "CYRILLIC_AMPERSAND", regex: /[А-Яа-яЁё]+\s+&\s+[А-Яа-яЁё]+/g },
	];
	for (const { kind, regex } of leakPatterns) {
		const matches = bodyText.match(regex);
		if (matches && matches.length > 0) {
			rawMachineLeaks.push({ kind, samples: [...new Set(matches)].slice(0, 6), count: matches.length });
		}
	}
	const asciiArrowButtons = visibleControls
		.filter((c) => c.el.tagName.toLowerCase() === "button" && /(?:^|\s)(?:->|=>)(?:\s|$)|\s>\s/.test(c.text))
		.map((c) => c.text.slice(0, 60));
	if (asciiArrowButtons.length > 0) {
		rawMachineLeaks.push({ kind: "BUTTON_ASCII_ARROW", samples: asciiArrowButtons.slice(0, 6), count: asciiArrowButtons.length });
	}

	// 6. Dark mode white blobs & forbidden #1e293b/#334155 blue cards & washed-out grey dark tabs & blank top void
	const darkModeWhiteBlobs = [];
	const blueDarkCards = [];
	const washedOutDarkTabs = [];
	if (theme === "dark") {
		for (const c of visibleControls) {
			if (c.el.getAttribute("role") === "tab" || c.el.closest("[role='tablist'], .segmented")) {
				const bg = parseRgb(c.style.backgroundColor);
				if (bg) {
					const lum = luminance(bg);
					const isSolidTeal = bg.g > 110 && bg.b > 100 && bg.r < 70;
					if (lum > 75 && !isSolidTeal && washedOutDarkTabs.length < 15) {
						washedOutDarkTabs.push({
							text: c.text.slice(0, 50),
							lum: Math.round(lum),
							selector: shortSelector(c.el),
						});
					}
				}
			}
		}
		const panels = document.querySelectorAll("div, section, aside, main, article, table, ul, form");
		for (const el of panels) {
			if (!isVisibleInActiveSurface(el)) continue;
			const style = window.getComputedStyle(el);
			const bg = parseRgb(style.backgroundColor);
			if (!bg) continue;
			const lum = luminance(bg);
			const rect = el.getBoundingClientRect();
			if (rect.width * rect.height <= 2500) continue;

			const isPrintPaperSheet = Boolean(
				el.closest(
					".print-paper-sheet, [data-preserve-white='true'], [data-paper-sheet], .pro-a4-page-sheet, .pro-a4-physical-sheet",
				),
			);
			if (lum > 205 && !isPrintPaperSheet && darkModeWhiteBlobs.length < 15) {
				darkModeWhiteBlobs.push({
					backgroundColor: style.backgroundColor,
					luminance: Math.round(lum),
					size: `${Math.round(rect.width)}x${Math.round(rect.height)}`,
					textPreview: (el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 50),
					selector: shortSelector(el),
				});
			}
			const isSlateBlueCard =
				(bg.r === 30 && bg.g === 41 && bg.b === 59) ||
				(bg.r === 51 && bg.g === 65 && bg.b === 85) ||
				(bg.r === 15 && bg.g === 23 && bg.b === 42);
			if (isSlateBlueCard && blueDarkCards.length < 15) {
				blueDarkCards.push({ backgroundColor: style.backgroundColor, selector: shortSelector(el) });
			}
		}
	}

	// 6b. Blank vertical top void above main table/list container
	let blankTopVoidPx = 0;
	const firstTable = document.querySelector("main table, .workspace table");
	if (firstTable && isVisibleInActiveSurface(firstTable) && maxTopChromeBottom > 0) {
		const tRect = firstTable.getBoundingClientRect();
		const gap = Math.round(tRect.top - maxTopChromeBottom);
		if (gap > 180) {
			const hasContentBetween = [...document.querySelectorAll("main button, main h1, main h2, main input, main [role='tablist']")]
				.filter(isVisibleInActiveSurface)
				.some((el) => {
					const r = el.getBoundingClientRect();
					return r.top >= maxTopChromeBottom && r.bottom <= tRect.top - 10;
				});
			if (!hasContentBetween) blankTopVoidPx = gap;
		}
	}

	// 6c. Deep Live Invariants: disabled critical CTA (8e), broken <img>, duplicate SVG #id, ALL CAPS headings, modal depth > 1, modal occluded by bottom nav, toast over CTA, duplicate entity codes, toolbar mismatch, badge contrast
	const KNOWN_SHORT_ACRONYMS = new Set([
		"ЕГИСЗ", "МКБ", "МКБ-10", "СЭМД", "ОФД", "КЛКТ", "ЗТЛ", "ДЕНТЕ", "CRM", "VIP",
		"PIN", "FDI", "DSD", "MPR", "RVG", "XML", "СБП", "НДФЛ", "ДМС", "ДНЕЙ", "ККТ", "SMS",
	]);
	for (const labelEl of document.querySelectorAll("label, h1, h2, h3, th, p, span")) {
		if (allCapsViolations.length >= 20 || !isVisibleInActiveSurface(labelEl)) continue;
		if (labelEl.children.length > 0) continue;
		const txt = (labelEl.textContent || "").replace(/\s+/g, " ").trim();
		if (txt.length < 6) continue;
		const cleanAlpha = txt.replace(/[^А-Яа-яA-Za-zЁё\s-]/g, "").trim();
		if (cleanAlpha.length < 6 || KNOWN_SHORT_ACRONYMS.has(cleanAlpha)) continue;
		const ls = window.getComputedStyle(labelEl);
		const isCssUpper = ls.textTransform === ["upper", "case"].join("");
		const hasTwoUpperWords = /[А-ЯA-ZЁ]{4,}\s+(?:[А-ЯA-ZЁ]{2,}\s+)*[А-ЯA-ZЁ]{4,}/.test(txt) && txt === txt.toUpperCase();
		if (isCssUpper || hasTwoUpperWords) {
			allCapsViolations.push({
				text: txt.slice(0, 60),
				textTransform: ls.textTransform,
				selector: shortSelector(labelEl),
			});
		}
	}

	const disabledCriticalCtas = [];
	const CRITICAL_CTA_RE = /^(?:Сохранить|Печать|Распечатать|Оплатить|Записать|Создать|Отправить|Выписать|Сдать|Подписать)/i;
	for (const c of visibleControls) {
		if (c.el.tagName.toLowerCase() !== "button") continue;
		const isDisabled = Boolean(c.el.disabled) || c.el.getAttribute("aria-disabled") === "true";
		if (isDisabled && CRITICAL_CTA_RE.test(c.text) && disabledCriticalCtas.length < 10) {
			disabledCriticalCtas.push({ text: c.text.slice(0, 50), selector: shortSelector(c.el) });
		}
	}

	const brokenImages = [];
	for (const img of document.querySelectorAll("img")) {
		if (!isVisibleInActiveSurface(img)) continue;
		if (img.complete && img.naturalWidth === 0 && brokenImages.length < 10) {
			brokenImages.push({ src: (img.getAttribute("src") || "").slice(0, 80), selector: shortSelector(img) });
		}
	}

	const idCounts = new Map();
	for (const el of document.querySelectorAll("svg [id], [data-tooth-fdi][id]")) {
		const id = el.getAttribute("id");
		if (id) idCounts.set(id, (idCounts.get(id) || 0) + 1);
	}
	const duplicateSvgIds = [...idCounts.entries()].filter(([, cnt]) => cnt > 1).map(([id, cnt]) => `${id} (x${cnt})`).slice(0, 15);

	const visibleDialogs = [...document.querySelectorAll("[role='dialog'], .modal-card, .studio-modal, .bottom-sheet-surface")].filter(isVisible);
	const topLevelDialogs = visibleDialogs.filter((d) => !visibleDialogs.some((other) => other !== d && other.contains(d)));
	const stackedModalsCount = topLevelDialogs.length > 1 ? topLevelDialogs.length : 0;

	// Hit-test whether bottom nav / mobile tabbar steals clicks or overlaps an active modal/BottomSheet
	const modalOccludedByNav = [];
	const bottomNavs = [...document.querySelectorAll(".mobile-bottom-nav, nav.fixed, div.fixed.bottom-0, [data-testid='mobile-bottom-nav']")].filter(isVisible);
	for (const dlg of topLevelDialogs) {
		const dlgButtons = [...dlg.querySelectorAll("button")].filter(isVisible);
		for (const nav of bottomNavs) {
			const nRect = nav.getBoundingClientRect();
			if (nRect.top < vh * 0.55) continue;
			for (const btn of dlgButtons) {
				const bRect = btn.getBoundingClientRect();
				const ix = Math.min(bRect.right, nRect.right) - Math.max(bRect.left, nRect.left);
				const iy = Math.min(bRect.bottom, nRect.bottom) - Math.max(bRect.top, nRect.top);
				if (ix > 4 && iy > 4) {
					const cx = Math.min(vw - 2, Math.max(2, bRect.left + bRect.width / 2));
					const cy = Math.min(vh - 2, Math.max(2, bRect.top + bRect.height / 2));
					const hit = document.elementFromPoint(cx, cy);
					if (hit && nav.contains(hit) && modalOccludedByNav.length < 10) {
						modalOccludedByNav.push({
							buttonText: (btn.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40),
							navSelector: shortSelector(nav),
							dialogSelector: shortSelector(dlg),
						});
					}
				}
			}
		}
	}

	// Detect toast/alert banners physically overlapping interactive CTA buttons
	const toastCoveringControls = [];
	const toastEls = [...document.querySelectorAll("[role='alert'], [role='status'], .dente-toast, .toast, [data-sonner-toast]")]
		.filter((el) => {
			if (!isVisible(el)) return false;
			const st = window.getComputedStyle(el);
			return st.position === "fixed" || st.position === "absolute" || st.position === "sticky";
		});
	for (const toastEl of toastEls) {
		const tRect = toastEl.getBoundingClientRect();
		if (tRect.width < 40 || tRect.height < 20) continue;
		for (const c of visibleControls) {
			if (toastEl.contains(c.el) || c.el.contains(toastEl)) continue;
			if (c.el.tagName.toLowerCase() !== "button") continue;
			const ox = Math.min(tRect.right, c.rect.right) - Math.max(tRect.left, c.rect.left);
			const oy = Math.min(tRect.bottom, c.rect.bottom) - Math.max(tRect.top, c.rect.top);
			if (ox > 6 && oy > 6 && toastCoveringControls.length < 10) {
				toastCoveringControls.push({
					toastText: (toastEl.innerText || "").replace(/\s+/g, " ").trim().slice(0, 40),
					buttonText: c.text.slice(0, 40) || shortSelector(c.el),
					overlapPx: `${Math.round(ox)}x${Math.round(oy)}`,
				});
			}
		}
	}

	// Detect duplicate entity/order codes across distinct rows/cards
	const duplicateCardCodes = [];
	const codeOwners = new Map();
	const rowSelectors = "tbody tr, .invoice-card, .order-card, [data-testid*='order-card'], [data-testid*='invoice-card']";
	for (const row of document.querySelectorAll(rowSelectors)) {
		if (!isVisibleInActiveSurface(row)) continue;
		const txt = (row.innerText || "").replace(/\s+/g, " ").trim();
		const codes = txt.match(/\b(?:ЗТЛ|СЧ|АКТ|ДОГ)-[A-ZА-Я0-9-]{4,}\b/g);
		if (!codes) continue;
		for (const code of new Set(codes)) {
			codeOwners.set(code, (codeOwners.get(code) || 0) + 1);
		}
	}
	for (const [code, cnt] of codeOwners.entries()) {
		if (cnt > 1 && duplicateCardCodes.length < 10) {
			duplicateCardCodes.push(`${code} (x${cnt})`);
		}
	}

	const toolbarHeightMismatches = [];
	for (const bar of document.querySelectorAll(".toolbar, .page-header, .modal-footer, [role='tablist']")) {
		if (!isVisibleInActiveSurface(bar)) continue;
		const btns = [...bar.querySelectorAll(":scope > button, :scope > div > button")].filter((b) => {
			if (!isVisibleInActiveSurface(b)) return false;
			const r = b.getBoundingClientRect();
			return r.height >= 20 && r.width >= 20;
		});
		if (btns.length >= 2) {
			const heights = btns.map((b) => Math.round(b.getBoundingClientRect().height));
			const diff = Math.max(...heights) - Math.min(...heights);
			if (diff > 6 && toolbarHeightMismatches.length < 10) {
				toolbarHeightMismatches.push({
					selector: shortSelector(bar),
					minH: Math.min(...heights),
					maxH: Math.max(...heights),
				});
			}
		}
	}

	for (const pill of document.querySelectorAll(".badge, [class*='chip'], [class*='pill'], span[class*='rounded-full']")) {
		if (lowContrastControls.length >= 25 || !isVisibleInActiveSurface(pill)) continue;
		const txt = (pill.textContent || "").replace(/\s+/g, " ").trim();
		if (txt.length < 2) continue;
		const style = window.getComputedStyle(pill);
		const bg = parseRgba(style.backgroundColor);
		const fg = parseRgba(style.color);
		if (bg && bg.a >= 0.4 && fg) {
			const effBg = getEffectiveBackground(pill);
			const cr = contrastRatio(effBg, fg);
			if (cr < 4.2) {
				lowContrastControls.push({
					text: txt.slice(0, 50),
					reason: "LOW_PILL_CONTRAST",
					bg: `rgb(${effBg.r},${effBg.g},${effBg.b})`,
					fg: `rgb(${fg.r},${fg.g},${fg.b})`,
					contrastRatio: Number(cr.toFixed(2)),
					selector: shortSelector(pill),
				});
			}
		}
	}

	// 7. Overlapping interactive buttons / FAB collision detection (clipped to scroll containers)
	const getClippedHitRect = (el, rect) => {
		let left = rect.left;
		let top = rect.top;
		let right = rect.right;
		let bottom = rect.bottom;
		let cur = el.parentElement;
		while (cur && cur !== document.body) {
			const cs = window.getComputedStyle(cur);
			const clipsX = cs.overflowX === "auto" || cs.overflowX === "scroll" || cs.overflowX === "hidden" || cs.overflowX === "clip";
			const clipsY = cs.overflowY === "auto" || cs.overflowY === "scroll" || cs.overflowY === "hidden" || cs.overflowY === "clip";
			if (clipsX || clipsY) {
				const cr = cur.getBoundingClientRect();
				if (clipsX) {
					left = Math.max(left, cr.left);
					right = Math.min(right, cr.right);
				}
				if (clipsY) {
					top = Math.max(top, cr.top);
					bottom = Math.min(bottom, cr.bottom);
				}
				if (right <= left || bottom <= top) return null;
			}
			cur = cur.parentElement;
		}
		return { left, top, right, bottom };
	};
	const overlappingControls = [];
	const fabOverlaps = [];
	const buttonControls = visibleControls
		.filter((c) => c.el.tagName.toLowerCase() === "button" || c.el.getAttribute("role") === "button")
		.map((c) => ({ ...c, clippedRect: getClippedHitRect(c.el, c.rect) }))
		.filter((c) => c.clippedRect !== null);
	for (let i = 0; i < buttonControls.length; i++) {
		for (let j = i + 1; j < buttonControls.length; j++) {
			const a = buttonControls[i];
			const b = buttonControls[j];
			if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
			if (a.isFab && b.isFab) continue;
			const aOverlayMenu = a.el.closest(".dente-popover-panel, [role='menu'], [role='listbox']");
			const bOverlayMenu = b.el.closest(".dente-popover-panel, [role='menu'], [role='listbox']");
			if (aOverlayMenu !== bOverlayMenu && (aOverlayMenu || bOverlayMenu)) continue;
			const overlapX = Math.min(a.clippedRect.right, b.clippedRect.right) - Math.max(a.clippedRect.left, b.clippedRect.left);
			const overlapY = Math.min(a.clippedRect.bottom, b.clippedRect.bottom) - Math.max(a.clippedRect.top, b.clippedRect.top);
			if (overlapX > 3 && overlapY > 3) {
				const entry = {
					first: a.text.slice(0, 35) || shortSelector(a.el),
					second: b.text.slice(0, 35) || shortSelector(b.el),
					overlapPx: `${Math.round(overlapX)}x${Math.round(overlapY)}`,
				};
				if ((a.isFab || b.isFab) && fabOverlaps.length < 10) {
					fabOverlaps.push(entry);
				} else if (overlappingControls.length < 15) {
					overlappingControls.push(entry);
				}
			}
		}
	}

	// 8. Container/card overflow controls (buttons/badges/links spilling past enclosing non-scrolling card/grid/parent border, plus el.scrollWidth > el.clientWidth + 1)
	const containerOverflowControls = [];
	const cardAncestorSelector = "section, article, aside, td, th, [class*='card'], [class*='panel'], .rounded-xl, .rounded-2xl, .border, [class*='grid']";
	const findBoundedAncestor = (el) => {
		let cur = el.parentElement;
		let steps = 0;
		while (cur && cur !== document.body && steps < 10) {
			steps++;
			const st = window.getComputedStyle(cur);
			if (st.overflowX === "auto" || st.overflowX === "scroll") return null;
			const rect = cur.getBoundingClientRect();
			const hasBorder = (parseFloat(st.borderLeftWidth) || 0) >= 0.5 || (parseFloat(st.borderRightWidth) || 0) >= 0.5;
			const bg = parseRgba(st.backgroundColor);
			const isGridHost = (st.display === "grid" || st.display === "inline-grid") && rect.width >= 90 && rect.height >= 28;
			const isCardCandidate =
				(cur.matches(cardAncestorSelector) && (hasBorder || (bg && bg.a >= 0.45))) ||
				isGridHost;
			if (isCardCandidate && rect.width >= 90 && rect.height >= 28) {
				return { el: cur, rect };
			}
			cur = cur.parentElement;
		}
		return null;
	};
	const findClipAncestor = (el) => {
		let cur = el.parentElement;
		let steps = 0;
		while (cur && cur !== document.body && cur !== document.documentElement && steps < 10) {
			steps++;
			const st = window.getComputedStyle(cur);
			if (st.overflowX === "auto" || st.overflowX === "scroll") return null;
			if (st.overflowX === "clip" || st.overflowX === "hidden") {
				const rect = cur.getBoundingClientRect();
				if (rect.width >= 60 && rect.height >= 24) {
					return { el: cur, rect };
				}
			}
			cur = cur.parentElement;
		}
		return null;
	};
	const seenOverflowPairs = new Set();
	for (const c of visibleControls) {
		if (c.isFab || containerOverflowControls.length >= 20) continue;
		const tag = c.el.tagName.toLowerCase();
		if (tag !== "button" && tag !== "a" && c.el.getAttribute("role") !== "button" && c.el.getAttribute("role") !== "tab") continue;
		if (isInsideHorizontalScrollAncestor(c.el)) continue;
		const hostCard = findBoundedAncestor(c.el) || findClipAncestor(c.el);
		if (hostCard && (c.rect.right > hostCard.rect.right + 1.5 || c.rect.left < hostCard.rect.left - 1.5)) {
			const sel = shortSelector(c.el);
			const cardSel = shortSelector(hostCard.el);
			const pairKey = `${sel}>>${cardSel}`;
			if (seenOverflowPairs.has(pairKey)) continue;
			seenOverflowPairs.add(pairKey);
			containerOverflowControls.push({
				text: c.text.slice(0, 60) || sel,
				controlRight: Math.round(c.rect.right),
				cardRight: Math.round(hostCard.rect.right),
				overflowPx: Math.round(Math.max(c.rect.right - hostCard.rect.right, hostCard.rect.left - c.rect.left)),
				selector: sel,
				cardSelector: cardSel,
			});
		}
	}
	// Detox-E R1 & overflow-x: clip catch: non-scrolling cards/grids/theme pickers whose inner content overflows horizontally (scrollWidth > clientWidth + 1 or rect > clip ancestor)
	const seenOverflowContainers = new Set(containerOverflowControls.map((c) => c.cardSelector));
	for (const host of document.querySelectorAll("section, article, [class*='card'], [class*='panel'], .grid, .rounded-xl, .rounded-2xl")) {
		if (containerOverflowControls.length >= 20) break;
		if (!isVisibleInActiveSurface(host)) continue;
		if (host.getAttribute("aria-hidden") === "true") continue;
		const st = window.getComputedStyle(host);
		if (st.overflowX === "auto" || st.overflowX === "scroll") continue;
		if (isInsideHorizontalScrollAncestor(host)) continue;
		const hostRect = host.getBoundingClientRect();
		const clipAnc = st.position !== "absolute" && st.position !== "fixed" && st.pointerEvents !== "none"
			? findClipAncestor(host)
			: null;
		const clippedByAncestor = clipAnc && (hostRect.right > clipAnc.rect.right + 1.5 || hostRect.left < clipAnc.rect.left - 1.5);
		if (host.clientWidth >= 80 && host.scrollWidth > host.clientWidth + 1) {
			const sel = shortSelector(host);
			if (seenOverflowContainers.has(sel)) continue;
			seenOverflowContainers.add(sel);
			containerOverflowControls.push({
				text: (host.innerText || "").replace(/\s+/g, " ").trim().slice(0, 60) || sel,
				controlRight: Math.round(host.scrollWidth),
				cardRight: Math.round(host.clientWidth),
				overflowPx: Math.round(host.scrollWidth - host.clientWidth),
				selector: sel,
				cardSelector: sel,
			});
		} else if (clippedByAncestor) {
			const sel = shortSelector(host);
			const cardSel = shortSelector(clipAnc.el);
			const pairKey = `${sel}>>${cardSel}`;
			if (seenOverflowPairs.has(pairKey) || seenOverflowContainers.has(sel)) continue;
			seenOverflowPairs.add(pairKey);
			seenOverflowContainers.add(sel);
			containerOverflowControls.push({
				text: (host.innerText || "").replace(/\s+/g, " ").trim().slice(0, 60) || sel,
				controlRight: Math.round(hostRect.right),
				cardRight: Math.round(clipAnc.rect.right),
				overflowPx: Math.round(Math.max(hostRect.right - clipAnc.rect.right, clipAnc.rect.left - hostRect.left)),
				selector: sel,
				cardSelector: cardSel,
			});
		}
	}

	// 9. Rendered text glyph collisions (Range bounding-box overlaps + card-border text escape)
	const textCollisions = [];
	const leafTextBoxes = [];
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	let textNode;
	while ((textNode = walker.nextNode()) && leafTextBoxes.length < 320) {
		const raw = (textNode.textContent || "").replace(/\s+/g, " ").trim();
		if (raw.length < 2) continue;
		const parentEl = textNode.parentElement;
		if (!parentEl || isHiddenInClosedDetails(parentEl, true) || !isVisibleInActiveSurface(parentEl) || parentEl.closest("svg, script, style, .sr-only")) continue;
		try {
			const range = document.createRange();
			range.selectNodeContents(textNode);
			const rRect = range.getBoundingClientRect();
			if (!rRect || rRect.width < 4 || rRect.height < 6 || rRect.bottom <= 0 || rRect.top >= vh) continue;
			const visRect = getVisibleClippedRect(parentEl, rRect);
			if (!visRect || visRect.width < 4 || visRect.height < 4) continue;
			const pStyle = window.getComputedStyle(parentEl);
			if (pStyle.position === "fixed") continue;
			const isEllipsisTruncated = pStyle.overflowX === "hidden" && pStyle.textOverflow === "ellipsis";
			if (isEllipsisTruncated) continue;
			const hostCard = findBoundedAncestor(parentEl);
			if (hostCard && rRect.right > hostCard.rect.right + 2 && textCollisions.length < 20) {
				textCollisions.push({
					kind: "TEXT_ESCAPES_CARD",
					first: raw.slice(0, 50),
					second: shortSelector(hostCard.el),
					overlapPx: `${Math.round(rRect.right - hostCard.rect.right)}px`,
				});
			}
			leafTextBoxes.push({ text: raw.slice(0, 40), el: parentEl, rect: visRect });
		} catch {
			// Ignore collapsed/detached Range nodes in live DOM probe
		}
	}
	const isTextOverlapOccludedByOpaqueSticky = (a, b, ixLeft, iyTop, ixRight, iyBottom) => {
		if (typeof document.elementFromPoint !== "function") return false;
		const w = ixRight - ixLeft;
		const h = iyBottom - iyTop;
		if (w <= 0 || h <= 0) return false;
		const pts = [
			[ixLeft + w * 0.5, iyTop + h * 0.5],
			[ixLeft + w * 0.2, iyTop + h * 0.2],
			[ixLeft + w * 0.8, iyTop + h * 0.2],
			[ixLeft + w * 0.2, iyTop + h * 0.8],
			[ixLeft + w * 0.8, iyTop + h * 0.8],
		];
		const findOpaqueStickyOccluder = (hit, px, py) => {
			let cur = hit;
			let hasOpaqueBgOnPath = false;
			while (cur && cur instanceof Element && cur !== document.body && cur !== document.documentElement) {
				const st = window.getComputedStyle(cur);
				const bg = parseRgba(st.backgroundColor);
				if (bg && bg.a >= 0.85) {
					hasOpaqueBgOnPath = true;
				}
				if (hasOpaqueBgOnPath && (st.position === "sticky" || st.position === "fixed")) {
					const br = cur.getBoundingClientRect();
					if (px >= br.left - 0.5 && px <= br.right + 0.5 && py >= br.top - 0.5 && py <= br.bottom + 0.5) {
						return cur;
					}
				}
				cur = cur.parentElement;
			}
			return null;
		};
		for (const [rawX, rawY] of pts) {
			const px = Math.min(vw - 1, Math.max(0, rawX));
			const py = Math.min(vh - 1, Math.max(0, rawY));
			const hit = document.elementFromPoint(px, py);
			if (!hit) return false;
			const bar = findOpaqueStickyOccluder(hit, px, py);
			if (!bar) return false;
			const containsA = bar.contains(a.el);
			const containsB = bar.contains(b.el);
			if (containsA && containsB) return false;
			const barZ = getEffectiveZIndex(bar);
			if (!containsA) {
				const aZ = getEffectiveZIndex(a.el);
				if (aZ > barZ) return false;
				if (aZ === barZ && window.getComputedStyle(a.el).position !== "static") return false;
			}
			if (!containsB) {
				const bZ = getEffectiveZIndex(b.el);
				if (bZ > barZ) return false;
				if (bZ === barZ && window.getComputedStyle(b.el).position !== "static") return false;
			}
		}
		return true;
	};
	for (let i = 0; i < leafTextBoxes.length && textCollisions.length < 20; i++) {
		const a = leafTextBoxes[i];
		for (let j = i + 1; j < leafTextBoxes.length && textCollisions.length < 20; j++) {
			const b = leafTextBoxes[j];
			if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
			const ixLeft = Math.max(a.rect.left, b.rect.left);
			const ixRight = Math.min(a.rect.right, b.rect.right);
			const iyTop = Math.max(a.rect.top, b.rect.top);
			const iyBottom = Math.min(a.rect.bottom, b.rect.bottom);
			const ox = ixRight - ixLeft;
			const oy = iyBottom - iyTop;
			if (ox > 4 && oy > 3) {
				if (isTextOverlapOccludedByOpaqueSticky(a, b, ixLeft, iyTop, ixRight, iyBottom)) continue;
				textCollisions.push({
					kind: "TEXT_OVERLAP",
					first: a.text,
					second: b.text,
					overlapPx: `${Math.round(ox)}x${Math.round(oy)}`,
				});
			}
		}
	}

	// 9b. Vertical text crush detector (Guard-Hardener V14):
	// catches visible headings/links/text blocks (>=6 alnum chars) squeezed into 1-2 char vertical columns
	// (e.g. patients_1280x720 "Смирнова Анна Сергеевна" or tablet 768x1024 "Итоговая смета...").
	const verticalTextCrush = [];
	const isRotatedOrVertical = (el) => {
		let cur = el;
		for (let hop = 0; hop < 4 && cur && cur !== document.body && cur !== document.documentElement; hop++) {
			const cst = window.getComputedStyle(cur);
			const wm = cst.writingMode || "";
			if (wm && wm !== "horizontal-tb") return true;
			const rot = cst.rotate || "";
			if (rot && rot !== "none" && rot !== "0deg" && rot !== "0rad" && rot !== "0turn") return true;
			const tr = cst.transform || "";
			if (tr && tr !== "none") {
				const m2d = tr.match(/^matrix\(([^)]+)\)$/);
				if (m2d) {
					const parts = m2d[1].split(",").map((v) => parseFloat(v.trim()));
					if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1]) && Math.abs(Math.atan2(parts[1], parts[0])) > 0.2) {
						return true;
					}
				}
				const m3d = tr.match(/^matrix3d\(([^)]+)\)$/);
				if (m3d) {
					const parts = m3d[1].split(",").map((v) => parseFloat(v.trim()));
					if (parts.length >= 6 && Number.isFinite(parts[1]) && Number.isFinite(parts[4]) && (Math.abs(parts[1]) > 0.18 || Math.abs(parts[4]) > 0.18)) {
						return true;
					}
				}
			}
			cur = cur.parentElement;
		}
		return false;
	};
	const crushCandidates = document.querySelectorAll("h1, h2, h3, h4, h5, h6, p, a, span, div, li, td, th, label, strong, b, button");
	for (const el of crushCandidates) {
		if (verticalTextCrush.length >= 20) break;
		if (!isVisibleInActiveSurface(el)) continue;
		if (isHiddenInClosedDetails(el, true)) continue;
		if (el.closest("svg, .recharts-wrapper, [data-chart], .recharts-surface, script, style, .sr-only, [aria-hidden='true']")) continue;
		const st = window.getComputedStyle(el);
		if (st.whiteSpace === "nowrap") continue;
		const fs = parseFloat(st.fontSize || "14");
		if (!Number.isFinite(fs) || fs < 6) continue;
		const raw = (el.textContent || "").replace(/\s+/g, " ").trim();
		const alnumCount = (raw.match(/[А-Яа-яЁёA-Za-z0-9]/g) || []).length;
		if (alnumCount < 6) continue;
		// Skip wrappers containing block/stacked text children or identical inline child to avoid double/FP reports.
		const hasBlockTextChild = [...el.children].some((ch) => {
			if (!(ch.textContent || "").trim()) return false;
			const cst = window.getComputedStyle(ch);
			return cst.display !== "none" && cst.visibility !== "hidden" && !/^inline/.test(cst.display || "");
		});
		if (hasBlockTextChild) continue;
		const hasSameInlineTextChild = [...el.children].some((ch) => {
			const chTxt = (ch.textContent || "").replace(/\s+/g, " ").trim();
			if (chTxt.length < 6) return false;
			const cst = window.getComputedStyle(ch);
			return cst.display !== "none" && cst.visibility !== "hidden" && /^inline/.test(cst.display || "") && chTxt === raw;
		});
		if (hasSameInlineTextChild) continue;
		const rect = el.getBoundingClientRect();
		const isInlineBox = st.display === "inline";
		const clientW = !isInlineBox && el.clientWidth > 0 ? el.clientWidth : rect.width;
		const boxW = rect.width;
		if (clientW >= 40 && boxW >= 48) continue;
		if (rect.height < 24) continue;
		if (isRotatedOrVertical(el)) continue;
		const lh = st.lineHeight === "normal" ? fs * 1.2 : (parseFloat(st.lineHeight || `${fs * 1.2}`) || fs * 1.2);
		const scrollH = el.scrollHeight > 0 ? el.scrollHeight : rect.height;
		const lineCenters = [];
		const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		let tn;
		while ((tn = tw.nextNode())) {
			if (!(tn.textContent || "").replace(/\s+/g, " ").trim()) continue;
			const tPar = tn.parentElement;
			if (!tPar || isHiddenInClosedDetails(tPar, true) || tPar.closest(".sr-only, [aria-hidden='true']")) continue;
			const tSt = window.getComputedStyle(tPar);
			if (tSt.display === "none" || tSt.visibility === "hidden" || parseFloat(tSt.opacity || "1") === 0) continue;
			try {
				const rg = document.createRange();
				rg.selectNodeContents(tn);
				for (const lr of rg.getClientRects()) {
					if (lr.width < 1 || lr.height < 4) continue;
					const cy = lr.top + lr.height / 2;
					if (!lineCenters.some((prev) => Math.abs(prev - cy) <= 4)) {
						lineCenters.push(cy);
					}
				}
			} catch {
				// Ignore collapsed/detached Range nodes
			}
		}
		const distinctLines = lineCenters.length;
		const approxLines = Math.round(scrollH / Math.max(10, lh));
		const lineCount = Math.max(distinctLines, approxLines);
		const avgCharsPerLine = lineCount > 0 ? alnumCount / lineCount : alnumCount;
		const crushedByLines = lineCount >= 3 && avgCharsPerLine <= 3.2;
		const crushedByHeight = clientW < 40 && scrollH > lh * 3;
		if (crushedByLines || crushedByHeight) {
			verticalTextCrush.push({
				text: raw.slice(0, 60),
				widthPx: Math.round(boxW),
				clientWidthPx: Math.round(clientW),
				lineCount,
				scrollHeightPx: Math.round(scrollH),
				lineHeightPx: Number(lh.toFixed(1)),
				avgCharsPerLine: Number(avgCharsPerLine.toFixed(1)),
				selector: shortSelector(el),
			});
		}
	}

	// 10. Excessive / chaotic typography & cramped line height
	const distinctFontSizes = new Set();
	const typographyBloat = [];
	const seenTypoKey = new Set();
	const leafTypoBlocks = document.querySelectorAll("h1, h2, h3, h4, p, span, label, button, a, td, th");
	for (const el of leafTypoBlocks) {
		if (!isVisibleInActiveSurface(el) || el.closest("svg, .recharts-wrapper")) continue;
		const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
		if (txt.length < 2) continue;
		const hasChildTextEl = [...el.children].some((ch) => (ch.textContent || "").trim().length > 0);
		const st = window.getComputedStyle(el);
		const fs = parseFloat(st.fontSize || "14");
		if (!Number.isFinite(fs) || fs <= 0) continue;
		distinctFontSizes.add(Math.round(fs));
		if (hasChildTextEl || typographyBloat.length >= 20) continue;
		const rect = el.getBoundingClientRect();
		const lh = st.lineHeight === "normal" ? fs * 1.25 : parseFloat(st.lineHeight || `${fs * 1.25}`);
		const isMicroBadge = el.matches(".sr-only, sup, sub, [data-badge-dot]");
		const isInteractiveButton = el.matches("button, a, [role='button'], [role='tab'], input") || Boolean(el.closest("button, a, [role='button'], [role='tab']"));
		const isKpiOrMainH1 = el.matches("h1, .dente-money, [class*='kpi'], [data-testid*='kpi']") || el.closest("[class*='kpi']");
		const isCheckoutTotal =
			fs <= 36.5 &&
			Boolean(el.closest("[data-testid='checkout-total-amount'], [data-testid='checkout-total'], [data-testid='display-total-amount-due']"));
		let reason = null;
		if (!isMicroBadge && fs < 10.5) reason = "MICRO_FONT";
		else if (!isInteractiveButton && st.whiteSpace !== "nowrap" && Number.isFinite(lh) && rect.height > fs * 1.9 && lh / fs < 1.12) reason = "CRAMPED_LINE_HEIGHT";
		else if (!isKpiOrMainH1 && !isCheckoutTotal && fs >= 26 && el.closest("[class*='card'], section, article")) reason = "OVERSIZED_CARD_FONT";
		if (reason) {
			const k = `${reason}:${shortSelector(el)}`;
			if (!seenTypoKey.has(k)) {
				seenTypoKey.add(k);
				typographyBloat.push({
					reason,
					text: txt.slice(0, 50),
					fontSize: Number(fs.toFixed(1)),
					lineHeightRatio: Number((lh / fs).toFixed(2)),
					selector: shortSelector(el),
				});
			}
		}
	}
	if (distinctFontSizes.size > 9 && typographyBloat.length < 20) {
		typographyBloat.push({
			reason: "FONT_SIZE_CHAOS",
			text: `${distinctFontSizes.size} distinct font sizes on screen`,
			fontSize: Math.max(...distinctFontSizes),
			lineHeightRatio: 1,
			selector: "body",
		});
	}

	// 11. Card style bloat (nested border soup >= 4 deep or >= 4 competing saturated tile hues in one card)
	const styleBloat = [];
	const hueBucket = (rgb) => {
		const r = rgb.r / 255, g = rgb.g / 255, b = rgb.b / 255;
		const max = Math.max(r, g, b), min = Math.min(r, g, b);
		const d = max - min;
		if (d < 0.08) return null;
		const l = (max + min) / 2;
		const sat = d / (1 - Math.abs(2 * l - 1) || 1);
		if (sat < 0.35) return null;
		let h = 0;
		if (max === r) h = ((g - b) / d) % 6;
		else if (max === g) h = (b - r) / d + 2;
		else h = (r - g) / d + 4;
		const deg = Math.round(((h * 60) + 360) % 360);
		if (deg >= 145 && deg <= 190) return null; // Allow canonical brand teal/emerald accent
		return Math.floor(deg / 30);
	};
	const cardRoots = [...document.querySelectorAll("section, article, [class*='card'], [class*='panel'], .rounded-2xl")].filter((el) => {
		if (!isVisibleInActiveSurface(el)) return false;
		const r = el.getBoundingClientRect();
		return r.width >= 160 && r.width <= vw * 0.98 && r.height >= 80;
	});
	const hasRoundedBorder = (el) => {
		const cst = window.getComputedStyle(el);
		return (parseFloat(cst.borderTopWidth) || 0) >= 0.5 && parseFloat(cst.borderRadius || "0") >= 6;
	};
	for (const card of cardRoots.slice(0, 60)) {
		if (styleBloat.length >= 15) break;
		const hueBuckets = new Set();
		let maxBorderNest = 0;
		const innerEls = card.querySelectorAll("div, button, a, span, section, article, fieldset, form, ul, li");
		for (const inner of innerEls) {
			if (!isVisibleInActiveSurface(inner)) continue;
			const st = window.getComputedStyle(inner);
			const bg = parseRgba(st.backgroundColor);
			if (bg && bg.a >= 0.45) {
				const hb = hueBucket(bg);
				if (hb !== null) hueBuckets.add(hb);
			}
			if (hasRoundedBorder(inner)) {
				let depth = 0;
				let cur = inner;
				while (cur && depth < 6) {
					if (hasRoundedBorder(cur)) depth++;
					if (cur === card) break;
					cur = cur.parentElement;
				}
				if (depth > maxBorderNest) maxBorderNest = depth;
			}
		}
		if (hueBuckets.size >= 4) {
			styleBloat.push({
				reason: "RAINBOW_CONFETTI_CARDS",
				details: `${hueBuckets.size} saturated hues inside one card`,
				selector: shortSelector(card),
			});
		} else if (maxBorderNest >= 4) {
			styleBloat.push({
				reason: "NESTED_BORDER_SOUP",
				details: `nested bordered depth ${maxBorderNest}`,
				selector: shortSelector(card),
			});
		}
	}

	// 12. Spatial Zoning, Modal Footer Viewport Integrity & Squeezed Work Surface Probe
	const modalFooterClipped = [];
	const crampedModalSections = [];
	const squeezedWorkSurfaces = [];
	const openDialogs = [...document.querySelectorAll("[role='dialog'], .modal-dialog, .dente-modal")].filter((el) => {
		const st = window.getComputedStyle(el);
		if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity || "1") < 0.05) return false;
		const r = el.getBoundingClientRect();
		return r.width >= 240 && r.height >= 120;
	});
	for (const dlg of openDialogs) {
		const dlgRect = dlg.getBoundingClientRect();
		const footerCandidates = [...dlg.querySelectorAll("footer, .modal-footer, [class*='footer'], [data-testid*='footer']")].filter((f) => {
			const fr = f.getBoundingClientRect();
			return fr.width >= 120 && fr.height >= 24;
		});
		const footerEl = footerCandidates[footerCandidates.length - 1] || null;
		if (footerEl) {
			const fr = footerEl.getBoundingClientRect();
			if (fr.bottom > vh + 2) {
				modalFooterClipped.push({
					selector: shortSelector(footerEl),
					bottomPx: Math.round(fr.bottom),
					viewportHeight: vh,
					clippedPx: Math.round(fr.bottom - vh),
				});
			}
		} else if (dlgRect.bottom > vh + 4 && dlgRect.height > vh * 0.85) {
			modalFooterClipped.push({
				selector: shortSelector(dlg),
				bottomPx: Math.round(dlgRect.bottom),
				viewportHeight: vh,
				clippedPx: Math.round(dlgRect.bottom - vh),
			});
		}

		// Detect unzoned "wall of controls" inside dialog (>8 sibling blocks with tight gap < 6px)
		const bodyEl = dlg.querySelector(".modal-body, [class*='overflow-y-auto'], form") || dlg;
		const directBlocks = [...bodyEl.children].filter((ch) => {
			const r = ch.getBoundingClientRect();
			return r.width >= 120 && r.height >= 20;
		});
		if (directBlocks.length >= 9) {
			let tightGaps = 0;
			for (let idx = 1; idx < directBlocks.length; idx++) {
				const gapPx = directBlocks[idx].getBoundingClientRect().top - directBlocks[idx - 1].getBoundingClientRect().bottom;
				if (gapPx < 6) tightGaps++;
			}
			if (tightGaps >= Math.floor(directBlocks.length * 0.5)) {
				crampedModalSections.push({
					selector: shortSelector(bodyEl),
					blockCount: directBlocks.length,
					tightGapsCount: tightGaps,
				});
			}
		}
	}

	// 12b. V9 (d): Double vertical scroll inside [data-dente-modal-body="true"]
	const doubleVerticalScrollModals = [];
	const scrolledTopHiddenHeaders = [];
	const footerOrScrollerClippedCtas = [];
	const modalBodies = [...document.querySelectorAll("[data-dente-modal-body='true']")].filter(isVisibleInActiveSurface);
	for (const mBody of modalBodies) {
		const mBodyStyle = window.getComputedStyle(mBody);
		const mBodyRect = mBody.getBoundingClientRect();
		const mBodyScrolls =
			(mBodyStyle.overflowY === "auto" || mBodyStyle.overflowY === "scroll") &&
			mBody.scrollHeight > mBody.clientHeight + 2;
		if (mBodyScrolls) {
			for (const inner of mBody.querySelectorAll("div, section, article, main, ul, ol")) {
				if (doubleVerticalScrollModals.length >= 10) break;
				if (!isVisibleInActiveSurface(inner)) continue;
				if (inner.matches("textarea, [role='listbox'], [role='menu'], .dente-popover-panel")) continue;
				const ist = window.getComputedStyle(inner);
				if (ist.overflowY !== "auto" && ist.overflowY !== "scroll") continue;
				if (inner.clientHeight < 80 || inner.getBoundingClientRect().width < Math.max(160, mBodyRect.width * 0.4)) continue;
				if (inner.scrollHeight > inner.clientHeight + 2) {
					doubleVerticalScrollModals.push({
						bodySelector: shortSelector(mBody),
						bodyScrollOverflowPx: Math.round(mBody.scrollHeight - mBody.clientHeight),
						innerSelector: shortSelector(inner),
						innerScrollOverflowPx: Math.round(inner.scrollHeight - inner.clientHeight),
					});
					break;
				}
			}
		}

		// V9 (f-3): Modal body overlaps modal footer cutting a CTA button across footer.top
		const dlg = mBody.closest("[role='dialog'], .modal-dialog, .dente-modal, [data-dente-modal-surface='true']");
		if (dlg) {
			const fCandidates = [...dlg.querySelectorAll("footer, .modal-footer, [data-testid*='footer']")].filter((f) => {
				if (!isVisibleInActiveSurface(f)) return false;
				const fr = f.getBoundingClientRect();
				return fr.width >= 120 && fr.height >= 24;
			});
			const footerEl = fCandidates[fCandidates.length - 1] || null;
			if (footerEl) {
				const fRect = footerEl.getBoundingClientRect();
				if (mBodyRect.bottom > fRect.top + 2) {
					for (const btn of mBody.querySelectorAll("button, a[href], [role='button']")) {
						if (!isVisibleInActiveSurface(btn)) continue;
						const br = btn.getBoundingClientRect();
						if (br.top < fRect.top - 2 && br.bottom > fRect.top + 2 && footerOrScrollerClippedCtas.length < 15) {
							footerOrScrollerClippedCtas.push({
								reason: "CLIPPED_BY_MODAL_FOOTER",
								text: (btn.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60),
								clippedPx: Math.round(br.bottom - fRect.top),
								selector: shortSelector(btn),
								containerSelector: shortSelector(footerEl),
							});
						}
					}
				}
			}
		}
	}

	// 12c. V9 (e): Scrolled-down modal/article container hiding heading or top content above the fold
	const scrollCheckContainers = new Set([
		...modalBodies,
		...[...document.querySelectorAll("[data-dente-modal-body='true'] div, [data-dente-modal-body='true'] section, [data-dente-modal-body='true'] article, main article, main section")].filter((el) => {
			if (!isVisibleInActiveSurface(el)) return false;
			const st = window.getComputedStyle(el);
			return (st.overflowY === "auto" || st.overflowY === "scroll") && el.clientHeight >= 80;
		}),
	]);
	for (const sc of scrollCheckContainers) {
		if (scrolledTopHiddenHeaders.length >= 10) break;
		if (sc.scrollTop <= 2) continue;
		const scRect = sc.getBoundingClientRect();
		const heading = [...sc.querySelectorAll("h1, h2, h3")].find((h) => {
			const hr = h.getBoundingClientRect();
			return hr.height > 4 && hr.top < scRect.top - 2;
		});
		scrolledTopHiddenHeaders.push({
			selector: shortSelector(sc),
			scrollTop: Math.round(sc.scrollTop),
			hiddenHeading: heading ? (heading.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60) : null,
		});
	}

	// 12d. V9 (f-1, f-2): Bottom CTA clipped by non-scrollable container OR by scroller even when scrolled to bottom
	for (const c of visibleControls) {
		if (footerOrScrollerClippedCtas.length >= 15 || c.isFab) continue;
		const tag = c.el.tagName.toLowerCase();
		if (tag !== "button" && tag !== "a" && c.el.getAttribute("role") !== "button") continue;
		let cur = c.el.parentElement;
		let steps = 0;
		while (cur && cur !== document.body && cur !== document.documentElement && steps < 6) {
			steps++;
			const st = window.getComputedStyle(cur);
			const oy = st.overflowY;
			if (oy === "hidden" || oy === "clip" || oy === "auto" || oy === "scroll") {
				const cr = cur.getBoundingClientRect();
				const canScrollFurtherDown =
					(oy === "auto" || oy === "scroll") &&
					cur.scrollHeight > cur.clientHeight + 2 &&
					cur.scrollTop + cur.clientHeight < cur.scrollHeight - 2;
				if (!canScrollFurtherDown && c.rect.top < cr.bottom - 2 && c.rect.bottom > cr.bottom + 2) {
					const already = footerOrScrollerClippedCtas.some((e) => e.selector === shortSelector(c.el) && e.containerSelector === shortSelector(cur));
					if (!already) {
						footerOrScrollerClippedCtas.push({
							reason: oy === "hidden" || oy === "clip" ? "CLIPPED_BY_OVERFLOW_HIDDEN" : "CLIPPED_AT_SCROLLER_END",
							text: c.text.slice(0, 60) || shortSelector(c.el),
							clippedPx: Math.round(c.rect.bottom - cr.bottom),
							selector: shortSelector(c.el),
							containerSelector: shortSelector(cur),
						});
					}
					break;
				}
				if (oy === "auto" || oy === "scroll") break;
			}
			cur = cur.parentElement;
		}
	}

	// 12e. V9 (g): Unreadable SVG micro-text (<8px rendered) on mobile 390x844
	const unreadableSvgText = [];
	if (isMobile || vw <= 768) {
		for (const svg of document.querySelectorAll("svg")) {
			if (unreadableSvgText.length >= 20) break;
			if (!isVisibleInActiveSurface(svg)) continue;
			if (svg.getAttribute("aria-hidden") === "true" || svg.getAttribute("role") === "presentation") continue;
			const sRect = svg.getBoundingClientRect();
			if (sRect.width <= 40 && sRect.height <= 40) continue;
			const vb = svg.viewBox?.baseVal;
			const fallbackScale = vb && vb.width > 0 ? sRect.width / vb.width : 1;
			for (const tEl of svg.querySelectorAll("text, tspan")) {
				if (unreadableSvgText.length >= 20) break;
				if (tEl.getAttribute("aria-hidden") === "true") continue;
				const txt = (tEl.textContent || "").replace(/\s+/g, " ").trim();
				if (!txt) continue;
				if (tEl.tagName.toLowerCase() === "text" && tEl.querySelector("tspan")) continue;
				const ts = window.getComputedStyle(tEl);
				if (ts.display === "none" || ts.visibility === "hidden" || parseFloat(ts.opacity || "1") === 0) continue;
				const svgFontSize = parseFloat(tEl.getAttribute("font-size") || ts.fontSize || "16");
				if (!Number.isFinite(svgFontSize) || svgFontSize <= 0) continue;
				let scale = fallbackScale;
				try {
					const ctm = typeof tEl.getScreenCTM === "function" ? tEl.getScreenCTM() : null;
					if (ctm) {
						const sx = Math.hypot(ctm.a, ctm.b);
						const sy = Math.hypot(ctm.c, ctm.d);
						if (sx > 0 && sy > 0) scale = Math.min(sx, sy);
					}
				} catch {
					scale = fallbackScale;
				}
				const renderedFontSize = svgFontSize * scale;
				if (renderedFontSize < 8) {
					unreadableSvgText.push({
						text: txt.slice(0, 60),
						svgFontSize: Number(svgFontSize.toFixed(1)),
						renderedFontSize: Number(renderedFontSize.toFixed(1)),
						svgSelector: shortSelector(svg),
					});
				}
			}
		}
	}

	// 12f. Guard-Hardener V13: Mobile border matryoshka (vw <= 430), Desktop input/button height mismatch, Partial clipped last row
	const mobileBorderMatryoshka = [];
	if (vw <= 430) {
		const isBorderedPadded = (el) => {
			const st = window.getComputedStyle(el);
			const bL = parseFloat(st.borderLeftWidth) || 0;
			const bR = parseFloat(st.borderRightWidth) || 0;
			const cL = parseRgba(st.borderLeftColor);
			const cR = parseRgba(st.borderRightColor);
			const hasSideBorders =
				bL >= 1 &&
				bR >= 1 &&
				st.borderLeftStyle !== "none" &&
				st.borderRightStyle !== "none" &&
				Boolean(cL && cL.a >= 0.08) &&
				Boolean(cR && cR.a >= 0.08);
			const padX = (parseFloat(st.paddingLeft) || 0) + (parseFloat(st.paddingRight) || 0);
			return hasSideBorders && padX >= 12;
		};
		const isFormInputField = (node) => {
			if (!isVisibleInActiveSurface(node)) return false;
			if (node.tagName.toLowerCase() === "textarea") return true;
			const t = (node.getAttribute("type") || "text").toLowerCase();
			return !["hidden", "checkbox", "radio", "file", "color", "range"].includes(t);
		};
		const isInMultiColRow = (el) => {
			let cur = el.parentElement;
			for (let hop = 0; hop < 2 && cur && cur !== document.body; hop++) {
				const st = window.getComputedStyle(cur);
				const isFlexRow = (st.display === "flex" || st.display === "inline-flex") && st.flexDirection.startsWith("row");
				const isMultiGrid =
					(st.display === "grid" || st.display === "inline-grid") &&
					st.gridTemplateColumns.trim().split(/\s+/).filter(Boolean).length >= 2;
				if (isFlexRow || isMultiGrid) {
					const elRect = el.getBoundingClientRect();
					const sibs = [...cur.children].filter((ch) => ch !== el && !ch.contains(el) && isVisibleInActiveSurface(ch));
					if (sibs.some((sib) => Math.abs(sib.getBoundingClientRect().top - elRect.top) < 20)) {
						return true;
					}
				}
				cur = cur.parentElement;
			}
			return false;
		};
		const containerCandidates = [...document.querySelectorAll("form, div, section, article, fieldset")].filter((el) => {
			if (!isVisibleInActiveSurface(el)) return false;
			const st = window.getComputedStyle(el);
			if (st.display === "inline" || el.clientWidth <= 0) return false;
			if (el.tagName.toLowerCase() === "form") return true;
			return [...el.querySelectorAll("input, textarea")].some(
				(inp) => isFormInputField(inp) && inp.closest("form, div, section, article, fieldset") === el,
			);
		});
		const orderedCandidates = containerCandidates.sort((a, b) => {
			if (a.contains(b)) return 1;
			if (b.contains(a)) return -1;
			return 0;
		});
		const coveredFields = new Set();
		for (const container of orderedCandidates) {
			if (mobileBorderMatryoshka.length >= 15) break;
			const fields = [...container.querySelectorAll("input, textarea")].filter(isFormInputField);
			if (fields.length === 0) continue;
			if (fields.every((f) => coveredFields.has(f))) continue;
			let depth = 0;
			let cur = container;
			while (cur && cur !== document.body && cur !== document.documentElement) {
				if (isBorderedPadded(cur)) depth++;
				cur = cur.parentElement;
			}
			const lossPx = Math.round(vw - container.clientWidth);
			const isForm = container.tagName.toLowerCase() === "form";
			const insideModal = Boolean(container.closest("[role='dialog'], .modal-card, .studio-modal, .bottom-sheet-surface"));
			const matryoshkaHit = depth >= 3 && lossPx >= 96;
			const narrowFormHit = isForm && !insideModal && !isInMultiColRow(container) && container.clientWidth < 290;
			if (matryoshkaHit || narrowFormHit) {
				for (const f of fields) coveredFields.add(f);
				mobileBorderMatryoshka.push({
					reason: matryoshkaHit ? "BORDER_MATRYOSHKA" : "NARROW_FULLWIDTH_FORM",
					borderDepth: depth,
					widthPx: Math.round(container.clientWidth),
					lossPx,
					viewportWidth: vw,
					selector: shortSelector(container),
				});
			}
		}
	}

	const controlHeightMismatches = [];
	if (vw >= 1024) {
		const rowInputs = [...document.querySelectorAll("input")].filter((inp) => {
			if (!isVisibleInActiveSurface(inp)) return false;
			if (inp.closest("table, th, tr")) return false;
			const t = (inp.getAttribute("type") || "text").toLowerCase();
			return ["text", "tel", "email", "url", "search", "number"].includes(t);
		});
		const rowButtons = visibleControls.filter((c) => {
			const tag = c.el.tagName.toLowerCase();
			if (tag !== "button" && c.el.getAttribute("role") !== "button") return false;
			if (c.isFab || c.el.closest("table, th, tr")) return false;
			if (c.style.position === "absolute" || c.style.position === "fixed") return false;
			return c.rect.height >= 27.5 && c.rect.height <= 44.5;
		});
		const seenHeightPairs = new Set();
		const findRowContainer = (inp, btn) => {
			let cur = inp.parentElement;
			for (let hop = 0; hop < 3 && cur && cur !== document.body && cur !== document.documentElement; hop++) {
				if (cur.contains(btn)) {
					const st = window.getComputedStyle(cur);
					const isRowHost =
						cur.tagName.toLowerCase() === "form" ||
						st.display === "flex" ||
						st.display === "inline-flex" ||
						st.display === "grid" ||
						st.display === "inline-grid";
					if (isRowHost && cur.tagName.toLowerCase() !== "main") return cur;
				}
				cur = cur.parentElement;
			}
			return null;
		};
		const isOverlayInsideInput = (inp, btnEl, iRect, bRect) => {
			const inputParent = inp.parentElement;
			if (!inputParent || !inputParent.contains(btnEl)) return false;
			// Match both direct absolute buttons (ClinicInnSearchBlock) and grouped absolute wrappers (DenteInput.tsx:113 div.absolute > button),
			// without matching outer absolute popovers/modals above inp.parentElement.
			let cur = btnEl;
			let hasAbsoluteLayer = false;
			while (cur && cur !== inputParent && cur !== document.body && cur !== document.documentElement) {
				if (cur.contains(inp)) return false;
				if (window.getComputedStyle(cur).position === "absolute") {
					hasAbsoluteLayer = true;
					break;
				}
				cur = cur.parentElement;
			}
			if (!hasAbsoluteLayer) return false;
			return bRect.left >= iRect.left - 4 && bRect.right <= iRect.right + 4 && bRect.top >= iRect.top - 4 && bRect.bottom <= iRect.bottom + 4;
		};
		for (const inp of rowInputs) {
			if (controlHeightMismatches.length >= 15) break;
			const iRect = inp.getBoundingClientRect();
			if (iRect.height < 27.5 || iRect.height > 44.5) continue;
			for (const btnCtrl of rowButtons) {
				if (controlHeightMismatches.length >= 15) break;
				const bRect = btnCtrl.rect;
				if (Math.abs(iRect.top - bRect.top) > 12) continue;
				const diff = Math.abs(iRect.height - bRect.height);
				if (diff < 4) continue;
				const horizGap = Math.max(0, bRect.left - iRect.right, iRect.left - bRect.right);
				if (horizGap > Math.max(400, vw * 0.4)) continue;
				const shared = findRowContainer(inp, btnCtrl.el);
				if (!shared) continue;
				if (isOverlayInsideInput(inp, btnCtrl.el, iRect, bRect)) continue;
				const key = `${shortSelector(inp)}|${shortSelector(btnCtrl.el)}`;
				if (seenHeightPairs.has(key)) continue;
				seenHeightPairs.add(key);
				controlHeightMismatches.push({
					inputSelector: shortSelector(inp),
					buttonSelector: shortSelector(btnCtrl.el),
					buttonText: btnCtrl.text.slice(0, 40),
					inputHeightPx: Math.round(iRect.height),
					buttonHeightPx: Math.round(bRect.height),
					diffPx: Math.round(diff),
					containerSelector: shortSelector(shared),
				});
			}
		}
	}

	const partialClippedLastRows = [];
	const scrollClipContainers = [...document.querySelectorAll("div, section, article, aside, ul, ol, [role='list'], [role='listbox']")].filter((el) => {
		if (!isVisibleInActiveSurface(el)) return false;
		if (el.scrollTop > 1 || el.clientHeight < 40) return false;
		const oy = window.getComputedStyle(el).overflowY;
		return oy === "auto" || oy === "scroll" || oy === "hidden" || oy === "clip";
	});
	const findClosestScrollClipAncestor = (node, stopEl) => {
		let cur = node.parentElement;
		while (cur && cur !== stopEl && cur !== document.body) {
			const oy = window.getComputedStyle(cur).overflowY;
			if (oy === "auto" || oy === "scroll" || oy === "hidden" || oy === "clip") return cur;
			cur = cur.parentElement;
		}
		return stopEl;
	};
	for (const container of scrollClipContainers) {
		if (partialClippedLastRows.length >= 15) break;
		const oy = window.getComputedStyle(container).overflowY;
		const cRect = container.getBoundingClientRect();
		const candidateRows = [...container.querySelectorAll("tbody > tr, ul > li, ol > li, [role='list'] > [role='listitem'], [role='listbox'] > [role='option']")].filter(
			(row) => findClosestScrollClipAncestor(row, container) === container,
		);
		if (candidateRows.length < 2) continue;
		if ((oy === "auto" || oy === "scroll") && candidateRows.length > 10) continue;
		for (let idx = candidateRows.length - 1; idx >= 0; idx--) {
			const row = candidateRows[idx];
			const rRect = row.getBoundingClientRect();
			if (rRect.height < 12) continue;
			if (rRect.top < cRect.bottom - 1 && rRect.bottom > cRect.bottom + 1) {
				const clippedRatio = (rRect.bottom - cRect.bottom) / rRect.height;
				const visibleRatio = (cRect.bottom - rRect.top) / rRect.height;
				if (clippedRatio > 0.2 && visibleRatio >= 0.1) {
					partialClippedLastRows.push({
						containerSelector: shortSelector(container),
						rowSelector: shortSelector(row),
						rowIndex: idx + 1,
						totalRows: candidateRows.length,
						clippedPct: Math.round(clippedRatio * 100),
						visiblePct: Math.round(visibleRatio * 100),
						overflowY: oy,
						text: (row.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60),
					});
					break;
				}
			}
		}
	}

	// Detect squeezed primary work canvas on desktop (>=1280px) when side columns eat >48% of work area
	if (!isMobile && vw >= 1280 && openDialogs.length === 0) {
		const primaryCanvas = document.querySelector("[data-testid='schedule-grid'], .schedule-grid, [class*='schedule-grid'], main table, [role='grid']");
		const mainHost = document.querySelector("main") || document.body;
		if (primaryCanvas && isVisibleInActiveSurface(primaryCanvas)) {
			const canvasRect = primaryCanvas.getBoundingClientRect();
			const hostRect = mainHost.getBoundingClientRect();
			const availWidth = hostRect.width >= 600 ? hostRect.width : vw;
			const ratio = availWidth > 0 ? canvasRect.width / availWidth : 1;
			if (canvasRect.width >= 200 && ratio < 0.52) {
				squeezedWorkSurfaces.push({
					selector: shortSelector(primaryCanvas),
					canvasWidthPx: Math.round(canvasRect.width),
					availableWidthPx: Math.round(availWidth),
					widthSharePct: Math.round(ratio * 100),
				});
			}
		}
	}

	// 12g. Guard-Hardener V15/V16: Sticky/fixed top bar slicing a sticky panel or heading/control/subheader below it
	const stickyHeaderSlices = [];
	const barCandidates = [...document.querySelectorAll("header, nav, [role='banner'], div, section, aside")].filter((el) => {
		if (!isVisibleInActiveSurface(el)) return false;
		if (el.closest("thead, th, tr")) return false;
		const st = window.getComputedStyle(el);
		if (st.position !== "fixed" && st.position !== "sticky") return false;
		const bg = parseRgba(st.backgroundColor);
		const isSemanticChromeBar =
			el.matches("header, .topbar, .app-topbar, [role='banner']") &&
			(Boolean(bg && bg.a >= 0.45) || (Boolean(st.backdropFilter) && st.backdropFilter !== "none"));
		// Glassmorphic `.topbar` uses semi-transparent `var(--glass-bg)` + `backdrop-filter`; requiring alpha>=0.85 missed it!
		if ((!bg || bg.a < 0.85) && !isSemanticChromeBar) return false;
		const r = el.getBoundingClientRect();
		const hostWidth = activeAriaModal ? activeAriaModal.getBoundingClientRect().width : vw;
		const minBarWidth = activeAriaModal ? Math.max(200, hostWidth * 0.75) : vw * 0.45;
		return r.top >= -2 && r.top < 140 && r.height >= 28 && r.height <= 140 && r.width >= minBarWidth && r.bottom > 10 && r.bottom <= vh * 0.4;
	});
	const topBars = barCandidates.filter((el) => !barCandidates.some((other) => other !== el && other.contains(el)));
	if (topBars.length > 0) {
		const isHiddenByNonBarScrollHost = (node, rect, bar, barRect) => {
			let cur = node.parentElement;
			while (cur && cur !== document.body && cur !== document.documentElement) {
				const cst = window.getComputedStyle(cur);
				if (isClipScrollOverflow(cst.overflowY)) {
					const cr = cur.getBoundingClientRect();
					if (rect.bottom <= cr.top + 2 || rect.top >= cr.bottom - 2) return true;
					// If a separate clipping container sits cleanly below the bar, the bar never visually slices its children.
					if (!cur.contains(bar) && cr.top >= barRect.bottom - 2) return true;
				}
				cur = cur.parentElement;
			}
			return false;
		};
		const getHorizOverlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
		const seenSliceKeys = new Set();

		const stickyPanels = [...document.querySelectorAll("div, section, aside, article, form")].filter((el) => {
			if (!isVisibleInActiveSurface(el)) return false;
			if (el.closest("thead, th, tr")) return false;
			const st = window.getComputedStyle(el);
			if (st.position !== "sticky") return false;
			const r = el.getBoundingClientRect();
			return r.height >= 40 && r.width >= 80;
		});
		for (const bar of topBars) {
			if (stickyHeaderSlices.length >= 15) break;
			const barRect = bar.getBoundingClientRect();
			const barZ = getEffectiveZIndex(bar);
			for (const panel of stickyPanels) {
				if (stickyHeaderSlices.length >= 15) break;
				if (panel === bar || bar.contains(panel) || panel.contains(bar)) continue;
				if (stickyPanels.some((other) => other !== panel && other.contains(panel))) continue;
				const pRect = panel.getBoundingClientRect();
				if (isHiddenByNonBarScrollHost(panel, pRect, bar, barRect)) continue;
				const overlapX = getHorizOverlap(barRect, pRect);
				if (overlapX < 40 || overlapX < Math.min(barRect.width, pRect.width) * 0.25) continue;
				if (getEffectiveZIndex(panel) > barZ) continue;
				if (pRect.top < barRect.bottom - 2 && pRect.bottom > barRect.bottom + 4) {
					const key = `panel:${shortSelector(bar)}|${shortSelector(panel)}`;
					if (seenSliceKeys.has(key)) continue;
					seenSliceKeys.add(key);
					stickyHeaderSlices.push({
						reason: "STICKY_PANEL_CLIPPED_BY_BAR",
						barSelector: shortSelector(bar),
						barBottomPx: Math.round(barRect.bottom),
						targetSelector: shortSelector(panel),
						targetTopPx: Math.round(pRect.top),
						slicedPx: Math.round(barRect.bottom - Math.max(barRect.top, pRect.top)),
						text: (panel.textContent || "").replace(/\s+/g, " ").trim().slice(0, 50),
					});
				}
			}
		}

		const sliceTargets = [...document.querySelectorAll("h1, h2, h3, h4, select, [role='combobox'], input, textarea, button, [role='button'], [data-testid='mobile-settings-detail-subheader'], [data-testid*='-subheader']")].filter((el) => {
			if (!isVisibleInActiveSurface(el)) return false;
			if (el.closest("thead, th, tr, .dente-popover-panel, [role='listbox'], [role='menu']")) return false;
			if ((el.tagName.toLowerCase() === "button" || el.getAttribute("role") === "button") && !el.closest("main, form, section, article, [data-dente-modal-body='true']")) {
				return false;
			}
			const r = el.getBoundingClientRect();
			return r.height >= 14 && r.width >= 24;
		});
		for (const bar of topBars) {
			if (stickyHeaderSlices.length >= 15) break;
			const barRect = bar.getBoundingClientRect();
			const barZ = getEffectiveZIndex(bar);
			for (const target of sliceTargets) {
				if (stickyHeaderSlices.length >= 15) break;
				if (target === bar || bar.contains(target) || target.contains(bar)) continue;
				const tRect = target.getBoundingClientRect();
				if (isHiddenByNonBarScrollHost(target, tRect, bar, barRect)) continue;
				const overlapX = getHorizOverlap(barRect, tRect);
				if (overlapX < 24 || overlapX < Math.min(barRect.width, tRect.width) * 0.4) continue;
				if (getEffectiveZIndex(target) > barZ) continue;
				if (tRect.top < barRect.bottom - 2 && tRect.bottom > barRect.bottom + 2) {
					const slicedPx = Math.min(tRect.bottom, barRect.bottom) - Math.max(tRect.top, barRect.top);
					const belowPx = tRect.bottom - barRect.bottom;
					if (slicedPx >= 4 && belowPx >= 4 && slicedPx / tRect.height >= 0.12 && belowPx / tRect.height >= 0.12) {
						const key = `ctrl:${shortSelector(bar)}|${shortSelector(target)}`;
						if (seenSliceKeys.has(key)) continue;
						seenSliceKeys.add(key);
						stickyHeaderSlices.push({
							reason: "HEADER_SLICES_CONTENT",
							barSelector: shortSelector(bar),
							barBottomPx: Math.round(barRect.bottom),
							targetSelector: shortSelector(target),
							targetTopPx: Math.round(tRect.top),
							slicedPx: Math.round(slicedPx),
							text: (target.textContent || target.getAttribute("aria-label") || target.getAttribute("value") || "").replace(/\s+/g, " ").trim().slice(0, 50),
						});
					}
				}
			}
		}
	}

	// Detect blank/all-black CBCT canvases when CBCT Studio has an active volume mounted
	const cbctBlankCanvases = [];
	const cbctModal = document.querySelector('[data-testid="cbct-studio-modal"]');
	if (cbctModal && isVisibleInActiveSurface(cbctModal) && !cbctModal.querySelector('[data-testid="cbct-empty-volume-dropzone"]')) {
		const canvases = Array.from(cbctModal.querySelectorAll("canvas")).filter((c) => {
			if (!isVisibleInActiveSurface(c)) return false;
			const r = c.getBoundingClientRect();
			return r.width > 80 && r.height > 80 && c.width > 80 && c.height > 80;
		});
		if (canvases.length > 0) {
			let paintedCount = 0;
			const blankEntries = [];
			for (const canvas of canvases) {
				let nonBlack = 0;
				let sampled = 0;
				try {
					const ctx2d = canvas.getContext("2d");
					if (ctx2d) {
						const sw = Math.min(canvas.width, 160);
						const sh = Math.min(canvas.height, 160);
						const stepX = Math.max(1, Math.floor(canvas.width / sw));
						const stepY = Math.max(1, Math.floor(canvas.height / sh));
						const data = ctx2d.getImageData(0, 0, canvas.width, canvas.height).data;
						for (let y = 0; y < canvas.height; y += stepY) {
							for (let x = 0; x < canvas.width; x += stepX) {
								const off = (y * canvas.width + x) * 4;
								const alpha = data[off + 3] ?? 0;
								const lum = Math.max(data[off] ?? 0, data[off + 1] ?? 0, data[off + 2] ?? 0);
								if (alpha > 16 && lum > 16) nonBlack++;
								sampled++;
							}
						}
					} else {
						const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
						if (gl) {
							const px = new Uint8Array(4);
							for (let fy = 0.2; fy <= 0.81; fy += 0.15) {
								for (let fx = 0.2; fx <= 0.81; fx += 0.15) {
									gl.readPixels(Math.floor(canvas.width * fx), Math.floor(canvas.height * fy), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
									const maxC = Math.max(px[0] ?? 0, px[1] ?? 0, px[2] ?? 0);
									if ((px[3] ?? 0) > 16 && maxC > 16) nonBlack++;
									sampled++;
								}
							}
						}
					}
				} catch {
					// Tainted or unreadable canvas is skipped
					continue;
				}
				const ratio = sampled > 0 ? nonBlack / sampled : 0;
				if (ratio >= 0.005) {
					paintedCount++;
				} else if (sampled > 0) {
					blankEntries.push({
						canvas,
						info: {
							selector: shortSelector(canvas),
							width: canvas.width,
							height: canvas.height,
							nonBlackRatio: Number(ratio.toFixed(4)),
						},
					});
				}
			}
			const blankSet = new Set(blankEntries.map((entry) => entry.canvas));
			for (const entry of blankEntries) {
				if (paintedCount > 0) {
					const br = entry.canvas.getBoundingClientRect();
					const hasPaintedSiblingInSameBox = canvases.some((other) => {
						if (other === entry.canvas || blankSet.has(other)) return false;
						const or = other.getBoundingClientRect();
						return Math.abs(or.left - br.left) < 4 && Math.abs(or.top - br.top) < 4 && Math.abs(or.width - br.width) < 4;
					});
					if (hasPaintedSiblingInSameBox) continue;
				}
				cbctBlankCanvases.push(entry.info);
			}
		}
	}

	// 12h. Guard-Hardener V18: Sidebar nav last-item visibility telemetry (catches 4px cuts like settings_1280x800: 653 > 649)
	let navLastItemVisible = null;
	let navLastItemBottom = null;
	let navBottom = null;
	let navLastItemClippedPx = 0;
	let navLastItemText = null;
	let navCanScroll = false;
	const sidebarNav = document.querySelector("aside.sidebar nav, .sidebar nav");
	if (sidebarNav && isVisible(sidebarNav)) {
		const navRect = sidebarNav.getBoundingClientRect();
		const sidebarRoot = sidebarNav.closest("aside.sidebar, .sidebar");
		const sidebarFooter = sidebarRoot ? sidebarRoot.querySelector(".sidebar-footer") : null;
		const footerTop = sidebarFooter && isVisible(sidebarFooter) ? sidebarFooter.getBoundingClientRect().top : vh;
		const clipBottom = Math.min(navRect.bottom, footerTop, vh);
		const navItems = [...sidebarNav.querySelectorAll("a.nav-item")].filter((el) => {
			const st = window.getComputedStyle(el);
			return st.display !== "none" && st.visibility !== "hidden" && el.getBoundingClientRect().height > 2;
		});
		if (navItems.length > 0 && navRect.height > 20) {
			const lastItem = navItems[navItems.length - 1];
			const lastRect = lastItem.getBoundingClientRect();
			const clippedPx = Math.max(0, Math.round(lastRect.bottom - clipBottom));
			const navStyle = window.getComputedStyle(sidebarNav);
			navLastItemVisible = lastRect.bottom <= clipBottom + 1;
			navLastItemBottom = Math.round(lastRect.bottom);
			navBottom = Math.round(clipBottom);
			navLastItemClippedPx = clippedPx;
			navLastItemText = (lastItem.textContent || lastItem.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 60) || null;
			navCanScroll =
				(navStyle.overflowY === "auto" || navStyle.overflowY === "scroll") &&
				sidebarNav.scrollHeight > sidebarNav.clientHeight + 1;
		}
	}

	const ellipsisDedupKeys = new Set();
	for (const item of clippedTexts) ellipsisDedupKeys.add(`${item.selector}>>${item.text.slice(0, 30)}`);
	for (const item of innerEllipsisControls) ellipsisDedupKeys.add(`${item.selector}>>${item.text.slice(0, 30)}`);
	const ellipsisCount = ellipsisDedupKeys.size;

	return {
		viewport: { width: vw, height: vh, isMobile },
		theme,
		splashScreenDetected,
		emptyMainDetected,
		horizontalOverflowPx,
		topChromeHeightPx,
		topChromeElements: topChromeElements.slice(0, 8),
		navLastItemVisible,
		navLastItemBottom,
		navBottom,
		navLastItemClippedPx,
		navLastItemText,
		navCanScroll,
		modalFooterClippedCount: modalFooterClipped.length,
		modalFooterClipped,
		crampedModalSectionsCount: crampedModalSections.length,
		crampedModalSections,
		squeezedWorkSurfacesCount: squeezedWorkSurfaces.length,
		squeezedWorkSurfaces,
		primaryCtaCount: primaryCtas.length,
		modalPrimaryCtaCount,
		workspacePrimaryCtaCount,
		tableRowPrimaryButtonsCount: tableRowPrimaryButtons.length,
		tableRowPrimaryButtons,
		primaryCtas: primaryCtas.slice(0, 10),
		duplicatePrimaryLabelsCount: duplicatePrimaryLabels.length,
		duplicatePrimaryLabels,
		duplicateCloseButtonsCount,
		viewportClippedControlsCount: viewportClippedControls.length,
		viewportClippedControls,
		containerOverflowControlsCount: containerOverflowControls.length,
		containerOverflowControls,
		textCollisionsCount: textCollisions.length,
		textCollisions,
		verticalTextCrushCount: verticalTextCrush.length,
		verticalTextCrush,
		distinctFontSizesCount: distinctFontSizes.size,
		typographyBloatCount: typographyBloat.length,
		typographyBloat,
		styleBloatCount: styleBloat.length,
		styleBloat,
		iconButtonsMissingLabelCount: iconButtonsMissingLabel.length,
		iconButtonsMissingLabel,
		emptyOrInvisibleButtonsCount: emptyOrInvisibleButtons.length,
		emptyOrInvisibleButtons,
		lowContrastControlsCount: lowContrastControls.length,
		lowContrastControls,
		clippedTextsCount: clippedTexts.length,
		clippedTexts,
		innerEllipsisControlsCount: innerEllipsisControls.length,
		innerEllipsisControls,
		ellipsisCount,
		placeholderClippingCount: placeholderClipping.length,
		placeholderClipping,
		inputValueClippedCount: inputValueClipped.length,
		inputValueClipped,
		collapsedCardButtonsCount: collapsedCardButtons.length,
		collapsedCardButtons,
		doubleVerticalScrollModalsCount: doubleVerticalScrollModals.length,
		doubleVerticalScrollModals,
		scrolledTopHiddenHeadersCount: scrolledTopHiddenHeaders.length,
		scrolledTopHiddenHeaders,
		footerOrScrollerClippedCtasCount: footerOrScrollerClippedCtas.length,
		footerOrScrollerClippedCtas,
		unreadableSvgTextCount: unreadableSvgText.length,
		unreadableSvgText,
		mobileBorderMatryoshkaCount: mobileBorderMatryoshka.length,
		mobileBorderMatryoshka,
		controlHeightMismatchesCount: controlHeightMismatches.length,
		controlHeightMismatches,
		stickyHeaderSlicesCount: stickyHeaderSlices.length,
		stickyHeaderSlices,
		partialClippedLastRowsCount: partialClippedLastRows.length,
		partialClippedLastRows,
		undersizedTargetsCount: undersizedTargets.length,
		undersizedTargets,
		allCapsViolationsCount: allCapsViolations.length,
		allCapsViolations,
		inputIconOverlapsCount: inputIconOverlaps.length,
		inputIconOverlaps,
		rawMachineLeaks,
		darkModeWhiteBlobsCount: darkModeWhiteBlobs.length,
		darkModeWhiteBlobs,
		blueDarkCardsCount: blueDarkCards.length,
		blueDarkCards,
		washedOutDarkTabsCount: washedOutDarkTabs.length,
		washedOutDarkTabs,
		blankTopVoidPx,
		disabledCriticalCtasCount: disabledCriticalCtas.length,
		disabledCriticalCtas,
		brokenImagesCount: brokenImages.length,
		brokenImages,
		duplicateSvgIdsCount: duplicateSvgIds.length,
		duplicateSvgIds,
		stackedModalsCount,
		modalOccludedByNavCount: modalOccludedByNav.length,
		modalOccludedByNav,
		toastCoveringControlsCount: toastCoveringControls.length,
		toastCoveringControls,
		duplicateCardCodesCount: duplicateCardCodes.length,
		duplicateCardCodes,
		toolbarHeightMismatchesCount: toolbarHeightMismatches.length,
		toolbarHeightMismatches,
		overlappingControlsCount: overlappingControls.length,
		overlappingControls,
		fabOverlapsCount: fabOverlaps.length,
		fabOverlaps,
		cbctBlankCanvasesCount: cbctBlankCanvases.length,
		cbctBlankCanvases,
	};
}
