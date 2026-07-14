// ==UserScript==
// @name         Fab Monkey Army Knife - FaBrary Import
// @namespace    https://github.com/japan4415/fab-monkey-army-knife
// @version      0.2.0
// @description  Add a one-click FaBrary import flow for official FAB decklists.
// @match        https://fabtcg.com/decklists/*
// @match        https://fabtcg.com/ja/decklists/*
// @match        https://fabtcg.com/fr/decklists/*
// @match        https://fabrary.net/decks*
// @icon         https://fabtcg.com/favicon.ico
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @run-at       document-idle
// @updateURL    https://github.com/japan4415/fab-monkey-army-knife/raw/main/fab-monkey-army-knife-fabrary-import.user.js
// @downloadURL  https://github.com/japan4415/fab-monkey-army-knife/raw/main/fab-monkey-army-knife-fabrary-import.user.js
// ==/UserScript==

(() => {
  'use strict';

  const FABTCG_DECK_PATH = /^\/(?:ja\/|fr\/)?decklists\/[^/?#]+\/?$/;
  const FABRARY_DECKS_PATH = /^\/decks\/?$/;
  const FABRARY_IMPORT_URL = 'https://fabrary.net/decks?tab=import';
  const FABRARY_NAME_PREFIX = 'Name: ';
  const FABRARY_HERO_PREFIX = 'Hero: ';
  const FABRARY_FORMAT_PREFIX = 'Format: ';
  const FABTCG_BUTTON_WRAPPER_ID = 'fab-monkey-fabrary-import-wrapper';
  const FABTCG_BUTTON_ID = 'fab-monkey-fabrary-import-button';
  const FABRARY_STATUS_ID = 'fab-monkey-fabrary-import-status';
  const FABRARY_STATUS_TEXT_ID = 'fab-monkey-fabrary-import-status-text';
  const FABRARY_STATUS_CLOSE_ID = 'fab-monkey-fabrary-import-status-close';
  const IMPORT_STORAGE_KEY = 'fab-monkey-fabrary-import-pending';
  const ROUTE_POLL_MS = 300;
  const FABRARY_POLL_MS = 500;
  const IMPORT_TTL_MS = 10 * 60 * 1000;
  const IMPORT_TEXTAREA_ATTR = 'data-fab-monkey-fabrary-import-id';
  const SOURCE_BUTTON_IDLE_TEXT = 'IMPORT TO FABRARY';
  const SOURCE_BUTTON_WORKING_TEXT = 'OPENING FABRARY...';
  let routePollId = null;
  let fabraryPollId = null;
  let lastUrl = location.href;

  setupRouteWatcher();
  init();

  function init() {
    if (isFabtcgDeckPage()) {
      mountFabtcgImportButton();
    } else {
      removeFabtcgImportButton();
    }

    if (isFabraryImportPage()) {
      ensureFabraryStatusUi();
      startFabraryImportWatcher();
    } else {
      stopFabraryImportWatcher();
      removeFabraryStatusUi();
    }
  }

  function setupRouteWatcher() {
    if (routePollId) {
      return;
    }
    routePollId = setInterval(() => {
      if (location.href === lastUrl) {
        return;
      }
      lastUrl = location.href;
      init();
    }, ROUTE_POLL_MS);
    window.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        init();
      }
    });
  }

  function isFabtcgDeckPage() {
    return location.hostname === 'fabtcg.com' && FABTCG_DECK_PATH.test(location.pathname);
  }

  function isFabraryImportPage() {
    if (location.hostname !== 'fabrary.net') {
      return false;
    }
    if (!FABRARY_DECKS_PATH.test(location.pathname)) {
      return false;
    }
    const params = new URLSearchParams(location.search);
    return params.get('tab') === 'import';
  }

  function mountFabtcgImportButton() {
    const gemLink = findGemImportLink();
    if (!gemLink) {
      removeFabtcgImportButton();
      return;
    }

    const gemWrapper = gemLink.parentElement;
    if (!gemWrapper || !gemWrapper.parentElement) {
      return;
    }

    let wrapper = document.getElementById(FABTCG_BUTTON_WRAPPER_ID);
    if (!wrapper) {
      wrapper = document.createElement('div');
      wrapper.id = FABTCG_BUTTON_WRAPPER_ID;
      wrapper.className = gemWrapper.className || '';

      const button = document.createElement('a');
      button.id = FABTCG_BUTTON_ID;
      button.href = FABRARY_IMPORT_URL;
      button.className = gemLink.className || 'wp-block-button__link';
      button.target = '_blank';
      button.rel = 'noopener noreferrer';
      button.textContent = SOURCE_BUTTON_IDLE_TEXT;
      button.addEventListener('click', handleFabtcgImportClick);

      wrapper.append(button);
      gemWrapper.insertAdjacentElement('afterend', wrapper);
    }
  }

  function removeFabtcgImportButton() {
    document.getElementById(FABTCG_BUTTON_WRAPPER_ID)?.remove();
  }

  async function handleFabtcgImportClick(event) {
    event.preventDefault();
    const button = document.getElementById(FABTCG_BUTTON_ID);
    if (!button) {
      return;
    }

    button.textContent = SOURCE_BUTTON_WORKING_TEXT;
    button.setAttribute('aria-busy', 'true');

    try {
      const deck = extractFabtcgDeck();
      const payload = {
        autoSubmit: true,
        createdAt: Date.now(),
        deckName: deck.deckName,
        deckText: buildFabraryDeckText(deck),
        id: buildImportId(),
        sourceTitle: deck.deckName,
        sourceUrl: location.href,
      };

      await setStoredImport(payload);
      await copyToClipboard(payload.deckText).catch(() => {});
      openFabraryImportTab();
      button.textContent = 'FABRARY OPENED';
    } catch (error) {
      button.textContent = `FAILED: ${error.message}`;
    } finally {
      button.removeAttribute('aria-busy');
      setTimeout(() => {
        const currentButton = document.getElementById(FABTCG_BUTTON_ID);
        if (currentButton) {
          currentButton.textContent = SOURCE_BUTTON_IDLE_TEXT;
        }
      }, 2200);
    }
  }

  function findGemImportLink() {
    return Array.from(document.querySelectorAll('a')).find((link) => {
      const href = link.href || '';
      if (href.includes('gem.fabtcg.com/profile/decklists/import/fabtcg/')) {
        return true;
      }
      const text = normalizeText(link.textContent).toLowerCase();
      return text === 'import to gem';
    }) || null;
  }

  function extractFabtcgDeck() {
    const main = document.querySelector('main');
    if (!main) {
      throw new Error('Deck content not found');
    }

    const lines = extractMainLines(main);
    const deckName = limitText(
      normalizeText(document.querySelector('.player-name h2')?.textContent) || lines[1] || document.title,
      50
    );
    const hero = findSummaryValue(lines, ['HERO', 'ヒーロー', 'HÉROS']);
    const format = findSummaryValue(lines, ['FORMAT', 'フォーマット']);
    const cardLines = lines.filter((line) => /^\d+x\s+/.test(line));

    if (!hero) {
      throw new Error('Hero not found');
    }
    if (!format) {
      throw new Error('Format not found');
    }
    if (cardLines.length === 0) {
      throw new Error('Deck cards not found');
    }

    return {
      cardLines,
      deckName: deckName || 'FabTCG Import',
      format,
      hero,
    };
  }

  function extractMainLines(main) {
    return (main.innerText || '')
      .split('\n')
      .map((line) => normalizeText(line))
      .filter(Boolean);
  }

  function findSummaryValue(lines, labels) {
    if (!Array.isArray(labels)) {
      labels = [labels];
    }
    const index = lines.findIndex((line) => labels.includes(line));
    if (index === -1) {
      return '';
    }
    for (let offset = index + 1; offset < lines.length; offset += 1) {
      const value = lines[offset];
      if (!value) {
        continue;
      }
      if (/^[A-Z /-]+$/.test(value) && value === value.toUpperCase()) {
        break;
      }
      return value;
    }
    return '';
  }

  function buildFabraryDeckText(deck) {
    return [
      `${FABRARY_NAME_PREFIX}${deck.deckName}`,
      `${FABRARY_HERO_PREFIX}${deck.hero}`,
      `${FABRARY_FORMAT_PREFIX}${deck.format}`,
      '',
      ...deck.cardLines,
    ].join('\n');
  }

  function buildImportId() {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function openFabraryImportTab() {
    const opened = window.open(FABRARY_IMPORT_URL, '_blank', 'noopener,noreferrer');
    if (!opened) {
      location.href = FABRARY_IMPORT_URL;
    }
  }

  function startFabraryImportWatcher() {
    if (fabraryPollId) {
      return;
    }
    fabraryPollId = setInterval(() => {
      handlePendingFabraryImport().catch((error) => {
        setFabraryStatus(`Import failed: ${error.message}`);
      });
    }, FABRARY_POLL_MS);
    handlePendingFabraryImport().catch((error) => {
      setFabraryStatus(`Import failed: ${error.message}`);
    });
  }

  function stopFabraryImportWatcher() {
    if (fabraryPollId) {
      clearInterval(fabraryPollId);
      fabraryPollId = null;
    }
  }

  async function handlePendingFabraryImport() {
    const payload = await getStoredImport();
    if (!payload) {
      removeFabraryStatusUi();
      return;
    }

    ensureFabraryStatusUi();

    if (Date.now() - payload.createdAt > IMPORT_TTL_MS) {
      await clearStoredImport();
      setFabraryStatus('Pending import expired. Open the FabTCG button again.');
      return;
    }

    const textarea = findImportTextarea();
    if (!textarea) {
      if (isSignInRequired()) {
        setFabraryStatus('Sign in to FaBrary. Import will continue automatically.');
      } else {
        setFabraryStatus('Waiting for the FaBrary import form...');
      }
      return;
    }

    const alreadyApplied = textarea.getAttribute(IMPORT_TEXTAREA_ATTR) === payload.id;
    if (!alreadyApplied) {
      applyTextareaValue(textarea, payload.deckText);
      textarea.setAttribute(IMPORT_TEXTAREA_ATTR, payload.id);
      setFabraryStatus('Deck text loaded. Preparing import...');
      return;
    }

    const importButton = findImportSubmitButton();
    if (!importButton) {
      setFabraryStatus('Deck text loaded. Waiting for the import button...');
      return;
    }
    if (importButton.disabled) {
      setFabraryStatus('Deck text loaded. Waiting for FaBrary validation...');
      return;
    }

    setFabraryStatus('Submitting import...');
    await clearStoredImport();
    importButton.click();
  }

  function findImportTextarea() {
    return document.querySelector('textarea');
  }

  function findImportSubmitButton() {
    return Array.from(document.querySelectorAll('button')).find((button) => {
      if (!isVisible(button)) {
        return false;
      }
      if (button.closest('[role="tablist"]')) {
        return false;
      }
      const text = normalizeText(button.innerText).toLowerCase();
      return text === 'import' || text === 'インポート';
    }) || null;
  }

  function isSignInRequired() {
    return document.body.innerText.includes('Sign in to import existing decks');
  }

  function ensureFabraryStatusUi() {
    if (document.getElementById(FABRARY_STATUS_ID)) {
      return;
    }

    const wrapper = document.createElement('div');
    wrapper.id = FABRARY_STATUS_ID;
    wrapper.style.position = 'fixed';
    wrapper.style.right = '16px';
    wrapper.style.bottom = '16px';
    wrapper.style.zIndex = '99999';
    wrapper.style.display = 'flex';
    wrapper.style.alignItems = 'center';
    wrapper.style.gap = '8px';
    wrapper.style.maxWidth = '360px';
    wrapper.style.padding = '10px 12px';
    wrapper.style.borderRadius = '8px';
    wrapper.style.background = 'rgba(20, 20, 20, 0.88)';
    wrapper.style.color = '#fff';
    wrapper.style.fontFamily = 'system-ui, -apple-system, sans-serif';
    wrapper.style.fontSize = '13px';
    wrapper.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.25)';

    const text = document.createElement('div');
    text.id = FABRARY_STATUS_TEXT_ID;
    text.textContent = 'Waiting for import...';
    text.style.flex = '1';

    const closeButton = document.createElement('button');
    closeButton.id = FABRARY_STATUS_CLOSE_ID;
    closeButton.type = 'button';
    closeButton.textContent = 'Hide';
    closeButton.style.cursor = 'pointer';
    closeButton.style.border = 'none';
    closeButton.style.borderRadius = '6px';
    closeButton.style.padding = '6px 8px';
    closeButton.style.fontSize = '12px';
    closeButton.style.fontWeight = '600';
    closeButton.style.background = '#f1c40f';
    closeButton.style.color = '#111';
    closeButton.addEventListener('click', () => {
      wrapper.remove();
    });

    wrapper.append(text, closeButton);
    document.body.append(wrapper);
  }

  function removeFabraryStatusUi() {
    document.getElementById(FABRARY_STATUS_ID)?.remove();
  }

  function setFabraryStatus(message) {
    const text = document.getElementById(FABRARY_STATUS_TEXT_ID);
    if (text) {
      text.textContent = message;
    }
  }

  function applyTextareaValue(textarea, value) {
    const descriptor = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      'value'
    );
    if (descriptor?.set) {
      descriptor.set.call(textarea, value);
    } else {
      textarea.value = value;
    }
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (error) {
        // Fall back to execCommand below.
      }
    }

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    document.body.append(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    textarea.remove();
    if (!copied) {
      throw new Error('Clipboard unavailable');
    }
  }

  function limitText(text, maxLength) {
    if (text.length <= maxLength) {
      return text;
    }
    return text.slice(0, maxLength).trim();
  }

  function isVisible(element) {
    const style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function normalizeText(text) {
    return (text || '').replace(/\s+/g, ' ').trim();
  }

  async function setStoredImport(payload) {
    await Promise.resolve(GM_setValue(IMPORT_STORAGE_KEY, payload));
  }

  async function getStoredImport() {
    const value = await Promise.resolve(GM_getValue(IMPORT_STORAGE_KEY, null));
    return value || null;
  }

  async function clearStoredImport() {
    await Promise.resolve(GM_deleteValue(IMPORT_STORAGE_KEY));
  }
})();
