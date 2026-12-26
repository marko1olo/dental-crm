/**
 * DENTE Dental CRM — Accessible Zero-Dependency Screenshot & Architecture Lightbox
 * Strict CSP ('self', 0 inline script/style, 0 innerHTML)
 * Supports: Escape, ArrowLeft/ArrowRight, Tab Focus Trap, Backdrop Click, Touch Swipe
 */

(function () {
  'use strict';

  var triggers = [];
  var currentIndex = -1;
  var lastActiveEl = null;
  var touchStartX = null;

  var backdrop = null;
  var dialog = null;
  var imgEl = null;
  var titleEl = null;
  var badgeEl = null;
  var descEl = null;
  var counterEl = null;
  var rawLinkEl = null;
  var closeBtn = null;
  var prevBtn = null;
  var nextBtn = null;

  function getFocusableElements() {
    if (!dialog) return [];
    var selector = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.prototype.slice.call(dialog.querySelectorAll(selector)).filter(function (el) {
      return el.offsetParent !== null;
    });
  }

  function renderFrame(index) {
    if (!triggers.length || !imgEl) return;
    var safeIndex = ((index % triggers.length) + triggers.length) % triggers.length;
    currentIndex = safeIndex;

    var btn = triggers[safeIndex];
    var src = btn.getAttribute('data-lightbox-src') || '';
    var alt = btn.getAttribute('data-lightbox-alt') || '';
    var title = btn.getAttribute('data-lightbox-title') || alt || 'Снимок интерфейса';
    var badge = btn.getAttribute('data-lightbox-badge') || '';
    var desc = btn.getAttribute('data-lightbox-desc') || '';

    imgEl.src = src;
    imgEl.alt = alt || title;

    if (titleEl) titleEl.textContent = title;
    if (badgeEl) {
      badgeEl.textContent = badge;
      badgeEl.hidden = !badge;
    }
    if (descEl) descEl.textContent = desc;
    if (counterEl) counterEl.textContent = (safeIndex + 1) + ' / ' + triggers.length;
    if (rawLinkEl) rawLinkEl.href = src;
  }

  function openLightbox(index, opener) {
    if (!backdrop || !triggers.length) return;
    lastActiveEl = opener || document.activeElement;
    renderFrame(index);
    backdrop.hidden = false;
    document.body.classList.add('lightbox-open');
    if (closeBtn) closeBtn.focus();
  }

  function closeLightbox() {
    if (!backdrop || backdrop.hidden) return;
    backdrop.hidden = true;
    document.body.classList.remove('lightbox-open');
    if (lastActiveEl && typeof lastActiveEl.focus === 'function') {
      lastActiveEl.focus();
    }
    lastActiveEl = null;
  }

  function showStep(delta) {
    if (backdrop && !backdrop.hidden) {
      renderFrame(currentIndex + delta);
    }
  }

  function handleKeydown(e) {
    if (!backdrop || backdrop.hidden) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      closeLightbox();
      return;
    }

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      showStep(-1);
      return;
    }

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      showStep(1);
      return;
    }

    if (e.key === 'Tab') {
      var focusables = getFocusableElements();
      if (!focusables.length) return;
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  function initLightbox() {
    backdrop = document.getElementById('galleryLightbox');
    if (!backdrop) return;

    dialog = backdrop.querySelector('.lightbox-dialog');
    imgEl = document.getElementById('lightboxImage');
    titleEl = document.getElementById('lightboxTitle');
    badgeEl = document.getElementById('lightboxBadge');
    descEl = document.getElementById('lightboxDesc');
    counterEl = document.getElementById('lightboxCounter');
    rawLinkEl = document.getElementById('lightboxRawLink');
    closeBtn = document.getElementById('lightboxCloseBtn');
    prevBtn = document.getElementById('lightboxPrevBtn');
    nextBtn = document.getElementById('lightboxNextBtn');

    triggers = Array.prototype.slice.call(document.querySelectorAll('.js-lightbox-trigger'));
    triggers.forEach(function (btn, idx) {
      btn.addEventListener('click', function () {
        openLightbox(idx, btn);
      });
    });

    if (closeBtn) closeBtn.addEventListener('click', closeLightbox);
    if (prevBtn) prevBtn.addEventListener('click', function () { showStep(-1); });
    if (nextBtn) nextBtn.addEventListener('click', function () { showStep(1); });

    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) {
        closeLightbox();
      }
    });

    if (dialog) {
      dialog.addEventListener('touchstart', function (e) {
        if (e.touches && e.touches.length === 1) {
          touchStartX = e.touches[0].clientX;
        }
      }, { passive: true });

      dialog.addEventListener('touchend', function (e) {
        if (touchStartX === null || !e.changedTouches || !e.changedTouches.length) return;
        var dx = e.changedTouches[0].clientX - touchStartX;
        touchStartX = null;
        if (Math.abs(dx) >= 48) {
          showStep(dx > 0 ? -1 : 1);
        }
      }, { passive: true });
    }

    document.addEventListener('keydown', handleKeydown);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLightbox);
  } else {
    initLightbox();
  }
})();
