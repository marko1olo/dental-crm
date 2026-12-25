/**
 * DENTE Dental CRM — Theme Switcher Engine
 * Supports: Dark (Default), Light, Cyber X-Ray, Ocean, Calm Teal
 * Zero CLS • localStorage Persistence • System Fallback
 */

(function () {
  'use strict';

  var THEMES = {
    'dark': { name: 'Dark Slate', dot: '#2ccab5' },
    'light': { name: 'Light Clinical', dot: '#0d9488' },
    'cyber-xray': { name: 'Cyber X-Ray', dot: '#00f0ff' },
    'ocean': { name: 'Ocean Deep', dot: '#468189' },
    'calm-teal': { name: 'Calm Teal', dot: '#70a9a1' }
  };

  var STORAGE_KEY = 'dente-theme-pref';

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

  function applyTheme(themeKey) {
    if (!THEMES[themeKey]) themeKey = 'dark';
    document.documentElement.setAttribute('data-theme', themeKey);
    safeWriteStorage(STORAGE_KEY, themeKey);
    syncThemeUi(themeKey);
  }

  function syncThemeUi(themeKey) {
    var labelEl = document.getElementById('currentThemeLabel');
    if (labelEl && THEMES[themeKey]) {
      labelEl.textContent = THEMES[themeKey].name;
    }

    var options = document.querySelectorAll('.theme-opt-btn');
    options.forEach(function (btn) {
      if (btn.getAttribute('data-theme-val') === themeKey) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });
  }

  window.applyDenteTheme = applyTheme;

  // Sync automatically if data-theme is set on <html>
  if (typeof MutationObserver !== 'undefined') {
    var observer = new MutationObserver(function (mutations) {
      mutations.forEach(function (m) {
        if (m.type === 'attributes' && m.attributeName === 'data-theme') {
          var current = document.documentElement.getAttribute('data-theme');
          syncThemeUi(current);
        }
      });
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  function initTheme() {
    var saved = safeReadStorage(STORAGE_KEY);
    if (!saved) {
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
        saved = 'light';
      } else {
        saved = 'dark';
      }
    }
    applyTheme(saved);

    var triggerBtn = document.getElementById('themeToggleBtn');
    var dropdown = document.getElementById('themeDropdown');

    function setDropdownOpen(isOpen) {
      if (!dropdown || !triggerBtn) return;
      dropdown.classList.toggle('open', isOpen);
      triggerBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }

    if (triggerBtn && dropdown) {
      setDropdownOpen(false);
      triggerBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        setDropdownOpen(!dropdown.classList.contains('open'));
      });

      document.addEventListener('click', function () {
        setDropdownOpen(false);
      });

      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && dropdown.classList.contains('open')) {
          setDropdownOpen(false);
          triggerBtn.focus();
        }
      });

      dropdown.addEventListener('click', function (e) {
        var opt = e.target.closest('.theme-opt-btn');
        if (opt) {
          var targetTheme = opt.getAttribute('data-theme-val');
          applyTheme(targetTheme);
          setDropdownOpen(false);
          triggerBtn.focus();
        }
      });
    }

    // React to system color scheme changes if user hasn't explicitly set preference
    if (window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function (e) {
        if (!safeReadStorage(STORAGE_KEY)) {
          applyTheme(e.matches ? 'dark' : 'light');
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTheme);
  } else {
    initTheme();
  }
})();
