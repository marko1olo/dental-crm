/**
 * DENTE Dental CRM — Clinical Dark / Light Theme Toggle
 * Strict 2-Theme Mode (dark / light) • Zero CLS • prefers-color-scheme + localStorage
 */

(function () {
  'use strict';

  var STORAGE_KEY = 'dente-theme-pref';

  function normalizeTheme(val) {
    return val === 'light' ? 'light' : 'dark';
  }

  function safeReadStorage(key) {
    try {
      return window.localStorage ? window.localStorage.getItem(key) : null;
    } catch (err) {
      console.warn('Theme storage read skipped:', err);
      return null;
    }
  }

  function safeWriteStorage(key, val) {
    try {
      if (window.localStorage) window.localStorage.setItem(key, val);
    } catch (err) {
      console.warn('Theme storage write skipped:', err);
    }
  }

  function syncThemeUi(themeKey) {
    var normalized = normalizeTheme(themeKey);
    var toggleBtn = document.getElementById('themeToggleBtn');
    var labelEl = document.getElementById('currentThemeLabel');
    var isLight = normalized === 'light';

    if (labelEl) {
      labelEl.textContent = isLight ? 'Тёмная' : 'Светлая';
    }

    if (toggleBtn) {
      toggleBtn.setAttribute('aria-pressed', isLight ? 'true' : 'false');
      toggleBtn.setAttribute(
        'aria-label',
        isLight ? 'Переключить на тёмную тему' : 'Переключить на светлую тему'
      );
      toggleBtn.setAttribute(
        'title',
        isLight ? 'Включить тёмную тему' : 'Включить светлую тему'
      );
    }
  }

  function applyTheme(themeKey, persist) {
    var normalized = normalizeTheme(themeKey);
    document.documentElement.setAttribute('data-theme', normalized);
    if (persist !== false) {
      safeWriteStorage(STORAGE_KEY, normalized);
    }
    syncThemeUi(normalized);
  }

  window.applyDenteTheme = function (themeKey) {
    applyTheme(themeKey, true);
  };

  if (typeof MutationObserver !== 'undefined') {
    var observer = new MutationObserver(function (mutations) {
      mutations.forEach(function (m) {
        if (m.type === 'attributes' && m.attributeName === 'data-theme') {
          syncThemeUi(document.documentElement.getAttribute('data-theme'));
        }
      });
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  function initTheme() {
    var saved = safeReadStorage(STORAGE_KEY);
    var initial;
    if (saved === 'light' || saved === 'dark') {
      initial = saved;
    } else if (saved) {
      // Migrate legacy theme keys cleanly to clinical dark mode
      initial = 'dark';
      safeWriteStorage(STORAGE_KEY, initial);
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
      initial = 'light';
    } else {
      initial = 'dark';
    }

    applyTheme(initial, false);

    var toggleBtn = document.getElementById('themeToggleBtn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', function () {
        var current = normalizeTheme(document.documentElement.getAttribute('data-theme'));
        applyTheme(current === 'dark' ? 'light' : 'dark', true);
      });
    }

    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: light)');
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', function (e) {
          var stored = safeReadStorage(STORAGE_KEY);
          if (stored !== 'light' && stored !== 'dark') {
            applyTheme(e.matches ? 'light' : 'dark', false);
          }
        });
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTheme);
  } else {
    initTheme();
  }
})();
