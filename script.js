/**
 * Castaro Web Studio
 *
 * Copyright (C) 2026 Udo Winkenjohann
 *
 * This file is part of Castaro Web Studio.
 *
 * Castaro Web Studio is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * Castaro Web Studio is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with Castaro Web Studio.  If not, see <https://www.gnu.org/licenses/>.
 */
// Audio file list (loaded dynamically)
const CASTARO_APP_VERSION = '0.1';
let audioFiles = [];
// Current folder (default: Music)
let currentFolder = 'Music';
let liveSettingsMode = 'audio';
let availableBroadcastClocks = [];
let draggedBroadcastClock = null;
let mixerDragDropInitialized = false;
let touchDraggedAudioItem = null;
let activeAudioSettingsItem = null;
const audioBulkMetaByFile = new Map();
let bulkFadeTestFilter = '';
let serverClockOffsetMs = 0;
let serverClockSyncIntervalId = null;
let serverClockSyncInFlight = null;
let chatGptModelOptionsRequest = null;
let liveFilesContextMenu = null;
let liveFilesContextTarget = null;

const LIVE_SETTINGS_MANAGED_FOLDERS = new Set(['Files', 'Mods', 'News', 'AdHoc', 'Beds']);
const LIVE_SETTINGS_LIST_POLL_MS = 1000;
let liveSettingsListPollTimer = null;
let liveSettingsListPollInFlight = false;

function isLiveSettingsManagedFolder(folder = currentFolder) {
    return LIVE_SETTINGS_MANAGED_FOLDERS.has(folder);
}

/** Draft of "Music locked from Playing" lock minutes per music category */
let bcMusicPlayingLockDraft = {};
let bcMusicPlayingLockBindingsReady = false;
let bcMusicLockSelectPreviousCat = '';

function clampMusicPlayingLockMinutes(value) {
    return Math.max(0, Math.min(1440, Math.floor(Number(value) || 0)));
}

function parseMusicPlayingLockByCategory(raw) {
    if (!raw || raw === '{}' || raw === 'null') {
        return {};
    }
    if (typeof raw === 'object' && !Array.isArray(raw)) {
        const out = {};
        for (const [k, v] of Object.entries(raw)) {
            const nk = String(k).trim();
            if (!nk) {
                continue;
            }
            out[nk] = clampMusicPlayingLockMinutes(v);
        }
        return out;
    }
    try {
        return parseMusicPlayingLockByCategory(JSON.parse(String(raw)));
    } catch (_) {
        return {};
    }
}

function collectMusicCategoryOptionValues() {
    return getGroupOptions('music_category').map((o) => String(o.value).trim()).filter(Boolean);
}

function getMergedMusicPlayingLockMap(settingsOverride = null) {
    const s = settingsOverride || (bcState && bcState.settings) || {};
    const fromJson = parseMusicPlayingLockByCategory(s.music_locked_from_playing_by_category);
    const legacy = Number(s.music_locked_from_playing_minutes);
    const legacyNorm = clampMusicPlayingLockMinutes(legacy);
    const merged = { ...fromJson };
    const categories = collectMusicCategoryOptionValues();

    categories.forEach((cat) => {
        if (!(cat in merged) || merged[cat] === undefined || merged[cat] === null) {
            merged[cat] = legacyNorm > 0 ? legacyNorm : 0;
        } else {
            merged[cat] = clampMusicPlayingLockMinutes(merged[cat]);
        }
    });

    Object.keys(merged).forEach((k) => {
        if (!categories.includes(k)) {
            merged[k] = clampMusicPlayingLockMinutes(merged[k]);
        }
    });

    return merged;
}

function rebuildMusicPlayingLockDraftFromSettings() {
    bcMusicPlayingLockDraft = getMergedMusicPlayingLockMap();
}

function populateMusicPlayingLockCategorySelect(selectEl, categories) {
    if (!selectEl) {
        return;
    }
    populateSelect(selectEl, optionValuesToSelect(categories.map((v) => ({ value: v }))));
}

function persistMinutesForCategory(cat, minutesRaw) {
    const key = String(cat || '').trim();
    if (!key) {
        return;
    }
    bcMusicPlayingLockDraft[key] = clampMusicPlayingLockMinutes(minutesRaw);
}

function syncMusicPlayingLockMinutesInputFromDraft() {
    const selectEl = document.getElementById('bc-music-lock-category-select');
    const minutesEl = document.getElementById('bc-music-lock-category-minutes');
    if (!selectEl || !minutesEl) {
        return;
    }
    const cat = String(selectEl.value || '').trim();
    minutesEl.value = String(clampMusicPlayingLockMinutes(cat ? bcMusicPlayingLockDraft[cat] : 0));
}

function initMusicPlayingLockCategoryControlsOnce() {
    if (bcMusicPlayingLockBindingsReady) {
        return;
    }
    const selectEl = document.getElementById('bc-music-lock-category-select');
    const minutesEl = document.getElementById('bc-music-lock-category-minutes');
    if (!selectEl || !minutesEl) {
        return;
    }
    bcMusicPlayingLockBindingsReady = true;

    selectEl.addEventListener('focus', () => {
        bcMusicLockSelectPreviousCat = selectEl.value;
    });

    selectEl.addEventListener('change', () => {
        persistMinutesForCategory(bcMusicLockSelectPreviousCat || selectEl.value, minutesEl.value);
        bcMusicLockSelectPreviousCat = selectEl.value;
        syncMusicPlayingLockMinutesInputFromDraft();
    });

    minutesEl.addEventListener('input', () => persistMinutesForCategory(selectEl.value, minutesEl.value));
    minutesEl.addEventListener('change', () => persistMinutesForCategory(selectEl.value, minutesEl.value));
}

function getMusicLockedPlayingMinutesForCategory(categoryHint) {
    const map = getMergedMusicPlayingLockMap();
    const cat = String(categoryHint ?? getDefaultOptionValue('music_category') ?? '').trim();
    if (cat && Object.prototype.hasOwnProperty.call(map, cat)) {
        return clampMusicPlayingLockMinutes(map[cat]);
    }
    if (cat) {
        return 0;
    }
    const legacyFallback = clampMusicPlayingLockMinutes(getBroadcastSettingNumber('music_locked_from_playing_minutes', 0));
    return legacyFallback > 0 ? legacyFallback : 0;
}

/** Music category for library pick from clock/queue item (combination inherits as in buildCombinationQueueEntries). */
function resolveClockItemMusicCategory(item) {
    const raw = item?.music_category;
    if (raw != null && String(raw).trim() !== '') {
        return String(raw).trim();
    }
    return getDefaultOptionValue('music_category');
}

/** Music type for library pick from clock/queue item (combination inherits as in buildCombinationQueueEntries). */
function resolveClockItemMusicType(item) {
    const raw = item?.music_type;
    if (raw != null && String(raw).trim() !== '') {
        return String(raw).trim();
    }
    return getDefaultOptionValue('music_type');
}

function ensureAudioSettingsOverlayMarkup() {
    const existingOverlay = document.getElementById('audio-settings-overlay');
    if (!existingOverlay) {
        return;
    }

    existingOverlay.outerHTML = `
    <div id="audio-settings-overlay" class="overlay" aria-hidden="true" hidden style="display: none;">
        <div class="overlay-content audio-settings-content">
            <div class="overlay-header bc-shell-header">
                <h2 id="audio-settings-title">Audio Settings</h2>
                <button class="overlay-close" id="audio-settings-close" type="button" aria-label="Close" onclick="window.closeAudioSettingsOverlay && window.closeAudioSettingsOverlay(); return false;">X</button>
            </div>
            <div class="overlay-body audio-settings-body">
                <p class="audio-settings-file" id="audio-settings-file"></p>
                <div class="bc-form-grid audio-settings-grid">
                    <label class="bc-field" id="audio-settings-music-type-field">
                        <span>Music Type</span>
                        <div class="audio-settings-type-stack">
                            <select id="audio-settings-music-type-extra"></select>
                            <label class="audio-settings-type-toggle">
                                <input type="checkbox" id="audio-settings-music-type-standard" checked>
                                <span>Standard</span>
                            </label>
                        </div>
                    </label>
                    <label class="bc-field" id="audio-settings-music-category-field">
                        <span>Music Category</span>
                        <select id="audio-settings-music-category"></select>
                    </label>
                    <label class="bc-field" id="audio-settings-music-speed-field">
                        <span>Music Speed</span>
                        <select id="audio-settings-music-speed"></select>
                    </label>
                    <label class="bc-field" id="audio-settings-jingles-type-field">
                        <span>Jingles Type</span>
                        <div class="audio-settings-type-stack">
                            <select id="audio-settings-jingles-type-extra"></select>
                            <label class="audio-settings-type-toggle">
                                <input type="checkbox" id="audio-settings-jingles-type-standard" checked>
                                <span>Standard</span>
                            </label>
                        </div>
                    </label>
                    <label class="bc-field" id="audio-settings-jingles-speed-field">
                        <span>Jingles Speed</span>
                        <select id="audio-settings-jingles-speed"></select>
                    </label>
                    <label class="bc-field">
                        <span>Fade</span>
                        <select id="audio-settings-fade">
                            <option value="fast">fast</option>
                            <option value="slow">slow</option>
                            <option value="slowfadeout">SlowFadeOut</option>
                            <option value="abrupt">abrupt</option>
                        </select>
                    </label>
                    <div class="bc-field audio-settings-fade-preview-field" id="audio-settings-fade-preview-field">
                        <span>Test fade</span>
                        <div class="audio-settings-fade-preview-actions">
                            <button class="scan-btn audio-settings-fade-preview-btn" type="button" data-fade-preview-tail="13">Last 13 seconds</button>
                            <button class="scan-btn audio-settings-fade-preview-btn" type="button" data-fade-preview-tail="10">Last 10 seconds</button>
                            <button class="scan-btn audio-settings-fade-preview-btn" type="button" data-fade-preview-tail="5">Last 5 seconds</button>
                        </div>
                        <p class="audio-settings-preview-status" id="audio-settings-fade-preview-status" aria-live="polite"></p>
                    </div>
                </div>
                <div class="bc-inline-actions">
                    <button class="scan-btn" id="audio-settings-save" type="button" onclick="window.saveAudioSettingsOverlay && window.saveAudioSettingsOverlay(); return false;">Save</button>
                    <button class="scan-btn scan-btn-stop" id="audio-settings-cancel" type="button" onclick="window.closeAudioSettingsOverlay && window.closeAudioSettingsOverlay(); return false;">Close</button>
                </div>
                <div class="audio-settings-bulk-actions">
                    <button class="scan-btn audio-settings-bulk-save" id="audio-settings-bulk-save" type="button">Save &amp; Continue Bulk Testing</button>
                    <p class="audio-settings-bulk-status" id="audio-settings-bulk-status" aria-live="polite"></p>
                    <div class="audio-settings-bulk-fade-filters" role="radiogroup" aria-label="Bulk Fade Filter">
                        <label class="audio-settings-bulk-radio"><input type="radio" name="audio-settings-bulk-fade-filter" value="fast"><span>Fast</span></label>
                        <label class="audio-settings-bulk-radio"><input type="radio" name="audio-settings-bulk-fade-filter" value="slow"><span>Slow</span></label>
                        <label class="audio-settings-bulk-radio"><input type="radio" name="audio-settings-bulk-fade-filter" value="slowfadeout"><span>SlowFadeOut</span></label>
                        <label class="audio-settings-bulk-radio"><input type="radio" name="audio-settings-bulk-fade-filter" value="abrupt"><span>Abrupt</span></label>
                    </div>
                </div>
            </div>
        </div>
    </div>`;
}

// State for each channel
const channels = Array(8).fill(null).map(() => ({
    audio: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    volume: 0.501, // 80% Fader-Position = -6 dB = 0.501
    faderPercentage: 80, // Current fader position in percent (0-100)
    cueVolume: 80, // Cue control (input level) 0-100, initial 80%
    fileName: null,
    hasPlayedSinceLoad: false,
    loadSerial: 0,
    pendingUnloadTimeout: null,
    // Web Audio API nodes for level metering
    sourceNode: null,
    gainNode: null,
    analyserLeft: null,
    analyserRight: null,
    analyserMono: null,
    webAudioMediaElement: null,
    mediaSelection: null,
    mediaKind: null,
    mediaPath: null,
    fadeSetting: null,
    previewDirectAudio: false,
    mediaStream: null
}));

const broadcastPlayer = {
    running: false,
    paused: false,
    intervalId: null,
    clockId: null,
    pendingTotpRestart: null,
    pendingTotpCleanupTimeoutId: null,
    totpHandoff: null,
    lastObservedTimeMs: null,
    lastObservedHourToken: null,
    prestartedHourState: null,
    queue: [],
    preloadedEntry: null,
    bufferedEntry: null,
    activeEntry: null,
    overlappingEntry: null,
    runningBedFollowerHandoffKey: null,
    backgroundBedEntry: null,
    lastHourKey: null,
    processedScheduleKeys: new Set(),
    autoAiContentChain: Promise.resolve(),
    transitionInProgress: false,
    lastChannels: {
        music: null,
        content: null,
        jingle: null
    },
    combinationTest: null,
    /** Pinned part queue for live combo (like combinationTest.plannedQueue, without shared queue.shift). */
    combinationLiveSequence: null
};

// Microphone input (channel 7): capture is routed only through the mixer master bus.
const MIC_CHANNEL_INDEX = 7;
const CD_NOW_PLAYING_CHANNEL_INDICES = [0, 1];
let micOpen = false;
let micSelectedDeviceId = '';
const cdNowPlayingLastStartedAt = { 0: 0, 1: 0 };
let nowPlayingSyncTimer = null;

// Web Audio API context for level metering
let audioContext = null;
let mixerMasterGain = null;
let mixerLocalMonitorGain = null;
let mixerMasterStreamDestination = null;

// Initialization
document.addEventListener('DOMContentLoaded', async () => {
    if (await shouldShowSetupWizard()) {
        showSetupWizard();
        return;
    }
    hideSetupWizard();
    await initializeCastaroApplication();
});

function getCastaroApplicationHomeUrl() {
    const url = new URL(window.location.href);
    url.hash = '';
    url.searchParams.set('_', String(Date.now()));
    const path = url.pathname.replace(/\\/g, '/');
    if (/\/[^/]+\.[^/]+$/i.test(path)) {
        return url.origin + path.replace(/[^/]+$/, 'index.html') + url.search;
    }
    if (path.endsWith('/')) {
        return url.origin + path + 'index.html' + url.search;
    }
    return url.origin + path + '/index.html' + url.search;
}

async function shouldShowSetupWizard() {
    try {
        const response = await fetchJsonNoStore('setup-status.php');
        if (!response.ok) {
            return false;
        }
        const data = await response.json();
        if (data?.configured === true || data?.needsSetup === false) {
            return false;
        }
        return Boolean(data?.needsSetup);
    } catch (error) {
        console.error('Setup status check failed:', error);
        return false;
    }
}

function hideSetupWizard() {
    document.body.classList.remove('setup-mode');
    const wizard = document.getElementById('setup-wizard');
    const appRoot = document.getElementById('app-root');
    if (wizard) {
        wizard.hidden = true;
        wizard.setAttribute('aria-hidden', 'true');
    }
    if (appRoot) {
        appRoot.hidden = false;
        appRoot.removeAttribute('aria-hidden');
    }
}

function redirectToCastaroApplicationHome() {
    window.location.replace(getCastaroApplicationHomeUrl());
}

function showSetupWizard() {
    document.body.classList.add('setup-mode');
    const wizard = document.getElementById('setup-wizard');
    const appRoot = document.getElementById('app-root');
    if (wizard) {
        wizard.hidden = false;
        wizard.removeAttribute('aria-hidden');
    }
    if (appRoot) {
        appRoot.hidden = true;
        appRoot.setAttribute('aria-hidden', 'true');
    }
    initializeSetupWizardForm();
}

function setSetupWizardError(message) {
    const errorEl = document.getElementById('setup-wizard-error');
    if (!errorEl) {
        return;
    }
    const text = String(message || '').trim();
    if (!text) {
        errorEl.hidden = true;
        errorEl.textContent = '';
        return;
    }
    errorEl.textContent = text;
    errorEl.hidden = false;
}

function initializeSetupWizardForm() {
    const form = document.getElementById('setup-wizard-form');
    if (!form || form.dataset.bound === '1') {
        return;
    }
    form.dataset.bound = '1';
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        void submitSetupWizardForm();
    });
}

async function submitSetupWizardForm() {
    const submitBtn = document.getElementById('setup-wizard-submit');
    const host = document.getElementById('setup-db-host')?.value?.trim() || 'localhost';
    const database = document.getElementById('setup-db-name')?.value?.trim() || 'webstudio';
    const user = document.getElementById('setup-db-user')?.value?.trim() || 'root';
    const password = document.getElementById('setup-db-password')?.value ?? '';

    setSetupWizardError('');

    if (!/^[A-Za-z0-9_]{1,64}$/.test(database)) {
        setSetupWizardError('Database name may only contain letters, numbers, and underscores (max. 64 characters).');
        return;
    }

    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Setting up…';
    }

    try {
        const response = await fetch('setup-database.php', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            cache: 'no-store',
            body: JSON.stringify({
                host,
                database,
                user,
                password,
                charset: 'utf8mb4'
            })
        });

        let data = null;
        try {
            data = await response.json();
        } catch (parseError) {
            data = null;
        }

        if (!response.ok || !data?.success) {
            const message = data?.error || `Setup failed (HTTP ${response.status}).`;
            throw new Error(message);
        }

        window.location.replace(getCastaroApplicationHomeUrl());
    } catch (error) {
        setSetupWizardError(error?.message || 'Setup failed.');
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Test connection and set up';
        }
    }
}

async function initializeCastaroApplication() {
    ensureAudioSettingsOverlayMarkup();
    initializeAudioSettingsOverlay();
    // Initialize audio context (for level metering)
    try {
        audioContext = new (window.AudioContext || window.webkitAudioContext)({
            latencyHint: 'interactive'
        });
        ensureMixerMasterBus();
    } catch (e) {
        console.error('Error initializing audio context:', e);
    }
    
    // Load audio list (dynamic from server)
    await loadAudioFiles('Music'); // Default: Music
    
    initializeFolderButtons();
    initializeLiveSettingsButtons();
    initializeAudioList();
    initializeAudioSearch();
    initializeChannels();
    initializeMicInput();
    initializeFaders();
    // Call drag & drop AFTER initializeAudioList so audio items exist
    initializeDragAndDrop();
    initializeLiveSettingsExternalFileDrop();
    initializeKeyboard();
    await syncSystemClockFromServer();
    initializeClock();
    initializeLevelMeters();
    initializeControlButtons();
    initializeOverlayTriggers();
    await initializeCurrentBroadcastClockDisplay();
    syncCreateAiContentCheckboxesFromBcState();
    updateScanStats();
    queueSyncNowPlayingToServer();
    startLiveSettingsListPolling();
}

function fetchJsonNoStore(url) {
    const separator = url.includes('?') ? '&' : '?';
    return fetch(`${url}${separator}_=${Date.now()}`, { cache: 'no-store' });
}

function appendNoCacheQueryToUrl(url, cacheToken) {
    const raw = String(url || '').trim();
    if (!raw || raw.startsWith('blob:') || raw.startsWith('data:')) {
        return raw;
    }
    const token = String(cacheToken ?? Date.now());
    try {
        const base = /^https?:\/\//i.test(raw) || raw.startsWith('file://')
            ? raw
            : new URL(raw, window.location.href).href;
        const parsed = new URL(base);
        parsed.searchParams.set('_', token);
        if (/^https?:\/\//i.test(raw) || raw.startsWith('file://')) {
            return parsed.href;
        }
        return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch (error) {
        const withoutQuery = raw.split('?')[0];
        return `${withoutQuery}?_=${encodeURIComponent(token)}`;
    }
}

function normalizeBroadcastMediaRelativePath(relativePath) {
    return String(relativePath || '').replace(/\\/g, '/').replace(/^\/+/, '').split('?')[0].toLowerCase();
}

function broadcastMediaPathsMatch(pathA, pathB) {
    const left = normalizeBroadcastMediaRelativePath(pathA);
    const right = normalizeBroadcastMediaRelativePath(pathB);
    if (!left || !right) {
        return false;
    }
    if (left === right) {
        return true;
    }
    const leftResolved = resolveBroadcastClockFileAudioPath(left).split('?')[0].toLowerCase();
    const rightResolved = resolveBroadcastClockFileAudioPath(right).split('?')[0].toLowerCase();
    return leftResolved === rightResolved;
}

function clearBroadcastFileIndexCache() {
    bcAvailableFiles = [];
}

function invalidateBroadcastAudioCacheAfterFileWrite(relativePath) {
    if (!relativePath) {
        return;
    }
    clearBroadcastFileIndexCache();
    const slots = [
        { slot: 'preloadedEntry', entry: broadcastPlayer.preloadedEntry },
        { slot: 'bufferedEntry', entry: broadcastPlayer.bufferedEntry },
        { slot: 'backgroundBedEntry', entry: broadcastPlayer.backgroundBedEntry },
        { slot: 'overlappingEntry', entry: broadcastPlayer.overlappingEntry }
    ];
    slots.forEach(({ slot, entry }) => {
        if (!entry) {
            return;
        }
        const specPath = entry.spec?.relativePath || '';
        const channelPath = channels[entry.channelIndex]?.mediaPath || '';
        if (!broadcastMediaPathsMatch(relativePath, specPath) && !broadcastMediaPathsMatch(relativePath, channelPath)) {
            return;
        }
        try {
            unloadChannel(entry.channelIndex);
        } catch (error) {
            console.error('Broadcast audio cache invalidation unload failed:', error);
        }
        broadcastPlayer[slot] = null;
    });
    void refreshBroadcastClockFileIndexIfChanged();
}

function serializeAudioFileListSnapshot(files) {
    return JSON.stringify(files ?? []);
}

async function fetchAudioFilesFromServer(folder) {
    try {
        const response = await fetchJsonNoStore(`list-audio.php?folder=${encodeURIComponent(folder)}`);
        if (!response.ok) {
            return null;
        }
        const data = await response.json();
        if (Array.isArray(data)) {
            return data;
        }
        if (data && data.error) {
            console.error('Server error:', data.error);
            return [];
        }
        console.error('Invalid response from server:', data);
        return [];
    } catch (error) {
        console.error(`Error loading audio list for folder "${folder}":`, error);
        return null;
    }
}

async function applyLoadedAudioFiles(folder, files, options = {}) {
    const { logResult = false } = options;
    audioFiles = files;
    if (logResult) {
        console.log(`${audioFiles.length} audio files loaded from folder "${folder}".`);
    }
    if (folder === 'Music' || folder === 'Jingles') {
        await loadAudioBulkFadeMeta(folder);
    } else {
        audioBulkMetaByFile.clear();
        bulkFadeTestFilter = '';
    }
}

// Load audio files from server
async function loadAudioFiles(folder = 'Music', options = {}) {
    closeLiveFilesContextMenu();
    currentFolder = folder;
    const files = await fetchAudioFilesFromServer(folder);
    if (files === null) {
        audioFiles = [];
        console.warn(`Could not load audio list for folder "${folder}" from server.`);
        return;
    }
    await applyLoadedAudioFiles(folder, files, { logResult: true });
}

async function refreshLiveSettingsAudioListIfChanged() {
    if (liveSettingsMode !== 'audio') {
        return false;
    }

    const folder = currentFolder;
    const previousSnapshot = serializeAudioFileListSnapshot(audioFiles);
    const files = await fetchAudioFilesFromServer(folder);
    if (files === null) {
        return false;
    }

    const newSnapshot = serializeAudioFileListSnapshot(files);
    if (newSnapshot === previousSnapshot) {
        return false;
    }

    await applyLoadedAudioFiles(folder, files);
    const searchInput = document.getElementById('audio-search');
    const searchTerm = searchInput ? searchInput.value.trim().toLowerCase() : '';
    initializeAudioList();
    initializeDragAndDrop();
    if (searchTerm) {
        filterAudioList(searchTerm);
    }
    return true;
}

function isBroadcastClockOverlayOpen() {
    const overlay = document.getElementById('broadcast-clock-overlay');
    return Boolean(overlay && !overlay.hidden && overlay.getAttribute('aria-hidden') !== 'true');
}

function isBroadcastClockFileOverlayOpen() {
    const overlay = document.getElementById('bc-file-overlay');
    return Boolean(overlay && !overlay.hidden);
}

async function refreshBroadcastClockFileIndexIfChanged(options = {}) {
    const { forceRender = false } = options;
    try {
        const response = await fetchJsonNoStore('broadcast-clock-files.php');
        if (!response.ok) {
            return false;
        }
        const data = await response.json();
        const newFiles = Array.isArray(data.files) ? data.files : [];
        const previousSnapshot = JSON.stringify(bcAvailableFiles);
        const newSnapshot = JSON.stringify(newFiles);
        const changed = previousSnapshot !== newSnapshot;
        if (!changed && !forceRender) {
            return false;
        }
        bcAvailableFiles = newFiles;
        if (isBroadcastClockFileOverlayOpen()) {
            const search = document.getElementById('bc-file-search');
            renderBroadcastClockFileList(search?.value || '');
        }
        return changed;
    } catch (error) {
        console.error('Broadcast clock file index refresh failed:', error);
        return false;
    }
}

async function refreshBedsListIfChanged() {
    try {
        const response = await fetchJsonNoStore('list-audio.php?folder=Beds');
        if (!response.ok) {
            return false;
        }
        const data = await response.json();
        const newBeds = Array.isArray(data) ? data : [];
        const previousSnapshot = JSON.stringify(bcState.beds || []);
        const newSnapshot = JSON.stringify(newBeds);
        if (previousSnapshot === newSnapshot) {
            return false;
        }
        bcState.beds = newBeds;
        return true;
    } catch (error) {
        console.error('Beds list refresh failed:', error);
        return false;
    }
}

async function pollLiveSettingsAndBroadcastFileLists() {
    if (liveSettingsListPollInFlight) {
        return;
    }
    liveSettingsListPollInFlight = true;
    try {
        if (liveSettingsMode === 'audio') {
            await refreshLiveSettingsAudioListIfChanged();
        }
        if (isBroadcastClockOverlayOpen() || isBroadcastClockFileOverlayOpen()) {
            await refreshBroadcastClockFileIndexIfChanged();
            await refreshBedsListIfChanged();
        }
    } finally {
        liveSettingsListPollInFlight = false;
    }
}

function startLiveSettingsListPolling() {
    if (liveSettingsListPollTimer) {
        return;
    }
    liveSettingsListPollTimer = window.setInterval(() => {
        void pollLiveSettingsAndBroadcastFileLists();
    }, LIVE_SETTINGS_LIST_POLL_MS);
}

async function loadAvailableBroadcastClocks() {
    try {
        const response = await fetch('broadcast-clock-data.php');
        if (!response.ok) {
            return [];
        }
        const data = await response.json();
        availableBroadcastClocks = Array.isArray(data.clocks) ? data.clocks : [];
        return availableBroadcastClocks;
    } catch (error) {
        console.error('Could not load broadcast clocks:', error);
        return [];
    }
}

function ensureLiveFilesContextMenu() {
    if (liveFilesContextMenu) {
        return liveFilesContextMenu;
    }

    const menu = document.createElement('div');
    menu.id = 'live-files-context-menu';
    menu.className = 'context-menu';
    menu.innerHTML = '<div class="context-menu-item" id="live-files-context-delete">Delete file</div>';
    document.body.appendChild(menu);

    const deleteButton = menu.querySelector('#live-files-context-delete');
    if (deleteButton) {
        deleteButton.addEventListener('click', async (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!liveFilesContextTarget) {
                closeLiveFilesContextMenu();
                return;
            }
            await deleteLiveFilesItem(liveFilesContextTarget);
        });
    }

    document.addEventListener('click', (event) => {
        if (menu.style.display === 'block' && !menu.contains(event.target)) {
            closeLiveFilesContextMenu();
        }
    }, true);

    liveFilesContextMenu = menu;
    return menu;
}

function closeLiveFilesContextMenu() {
    if (liveFilesContextMenu) {
        liveFilesContextMenu.style.display = 'none';
    }
    liveFilesContextTarget = null;
}

function openLiveFilesContextMenu(item, x, y) {
    const menu = ensureLiveFilesContextMenu();
    liveFilesContextTarget = item;
    menu.style.display = 'block';
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
}

async function deleteLiveFilesItem(item) {
    const folder = item?.dataset?.folder || currentFolder;
    const fileName = item?.dataset?.fileName || '';
    const relativePath = item?.dataset?.relativePath || '';
    const displayName = item?.textContent?.trim() || fileName || 'file';

    if (!relativePath && !(isLiveSettingsManagedFolder(folder) && fileName)) {
        closeLiveFilesContextMenu();
        return;
    }

    if (!window.confirm(`Delete file "${displayName}"?`)) {
        closeLiveFilesContextMenu();
        return;
    }

    const payload = relativePath
        ? { relative_path: relativePath }
        : { folder, file_name: fileName };

    try {
        const response = await fetch('delete-live-file.php', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        let data = null;
        try {
            data = await response.json();
        } catch (error) {
            data = null;
        }

        if (!response.ok || !data || data.success !== true) {
            throw new Error((data && data.error) ? data.error : 'Could not delete file.');
        }

        closeLiveFilesContextMenu();
        await refreshLiveSettingsManagedFolderList();
    } catch (error) {
        closeLiveFilesContextMenu();
        alert(error.message || 'Could not delete file.');
    }
}

// Initialize audio list
function initializeAudioList() {
    closeLiveFilesContextMenu();
    const audioList = document.getElementById('audio-list');
    // Clear list first
    audioList.innerHTML = '';
    
    if (!audioFiles || audioFiles.length === 0) {
        console.warn(`No audio files in folder "${currentFolder}" found.`);
        const li = document.createElement('li');
        li.className = 'audio-item-empty';
        li.textContent = isLiveSettingsManagedFolder(currentFolder)
            ? 'No files yet. Drop audio files here to upload.'
            : `No files in folder "${currentFolder}"`;
        li.style.fontStyle = 'italic';
        li.style.color = '#666';
        li.style.cursor = 'default';
        li.style.opacity = '0.7';
        audioList.appendChild(li);
        return;
    }
    
    audioFiles.forEach((entry) => {
        const isManagedFolder = isLiveSettingsManagedFolder(currentFolder);
        const fileName = typeof entry === 'string'
            ? entry
            : String(entry.file_name || entry.display_name || '').trim();
        const displayName = typeof entry === 'string'
            ? entry
            : String(entry.display_name || entry.file_name || '').trim();
        const relativePath = typeof entry === 'object' && entry
            ? String(entry.relative_path || '').trim()
            : '';
        const li = document.createElement('li');
        li.className = 'audio-item';
        li.textContent = displayName || fileName;
        li.draggable = true;
        li.dataset.fileName = fileName;
        li.dataset.folder = currentFolder;
        if (relativePath) {
            li.dataset.relativePath = relativePath;
        }
        if (currentFolder === 'Music' || currentFolder === 'Jingles') {
            li.addEventListener('dblclick', async () => {
                await openAudioSettingsOverlay(fileName, currentFolder);
            });
        }
        if (isManagedFolder) {
            li.addEventListener('contextmenu', (event) => {
                event.preventDefault();
                event.stopPropagation();
                openLiveFilesContextMenu(li, event.pageX, event.pageY);
            });
        }
        audioList.appendChild(li);
    });
}

async function loadAudioBulkFadeMeta(folder) {
    audioBulkMetaByFile.clear();
    if (folder !== 'Music' && folder !== 'Jingles') {
        return;
    }
    try {
        const response = await fetch(`audio-fade-bulk-status.php?selection=${encodeURIComponent(folder)}`);
        if (!response.ok) {
            return;
        }
        const data = await response.json();
        (data.items || []).forEach((row) => {
            if (!row?.file_name) {
                return;
            }
            audioBulkMetaByFile.set(row.file_name, {
                fade: row.fade || 'fast',
                spectral_flux_result: row.spectral_flux_result ?? null
            });
        });
    } catch (error) {
        console.error('Could not load bulk fade metadata:', error);
    }
}

function getFileBulkFadeMeta(fileName) {
    return audioBulkMetaByFile.get(fileName) || {
        fade: 'fast',
        spectral_flux_result: null
    };
}

function isManuallyFadeVerified(meta) {
    return String(meta?.spectral_flux_result ?? '').trim() === '-';
}

function matchesBulkFadeFilter(fileName, filterFade) {
    if (!filterFade) {
        return true;
    }
    const meta = getFileBulkFadeMeta(fileName);
    if (isManuallyFadeVerified(meta)) {
        return false;
    }
    const itemFade = normalizeFadeSetting(meta.fade || 'fast');
    return itemFade === normalizeFadeSetting(filterFade);
}

function getAudioFileBaseName(entry) {
    if (typeof entry === 'string') {
        return entry;
    }
    return entry?.file_name || entry?.display_name || '';
}

function getBulkFadeTestQueue(folder = currentFolder) {
    if (!bulkFadeTestFilter || (folder !== 'Music' && folder !== 'Jingles')) {
        return [];
    }
    if (folder !== currentFolder) {
        return [];
    }
    return audioFiles
        .map((entry) => getAudioFileBaseName(entry))
        .filter((fileName) => fileName && matchesBulkFadeFilter(fileName, bulkFadeTestFilter));
}

function normalizeBulkFadeFileKey(fileName) {
    return String(fileName || '').trim().toLowerCase();
}

function resolveAudioFileCanonicalName(fileName, folder = currentFolder) {
    const lookupKey = normalizeBulkFadeFileKey(fileName);
    if (!lookupKey) {
        return '';
    }
    if (folder !== currentFolder) {
        return String(fileName || '').trim();
    }
    for (const entry of audioFiles) {
        const candidate = getAudioFileBaseName(entry);
        if (normalizeBulkFadeFileKey(candidate) === lookupKey) {
            return candidate;
        }
    }
    return String(fileName || '').trim();
}

function getNextBulkFadeTestFileName(currentFileName, folder = currentFolder) {
    if (!bulkFadeTestFilter || (folder !== 'Music' && folder !== 'Jingles') || folder !== currentFolder) {
        return null;
    }
    const currentKey = normalizeBulkFadeFileKey(resolveAudioFileCanonicalName(currentFileName, folder));
    if (!currentKey) {
        return null;
    }
    const fileNames = audioFiles
        .map((entry) => getAudioFileBaseName(entry))
        .filter(Boolean);
    let foundCurrent = false;

    for (const fileName of fileNames) {
        if (!foundCurrent) {
            if (normalizeBulkFadeFileKey(fileName) === currentKey) {
                foundCurrent = true;
            }
            continue;
        }
        if (matchesBulkFadeFilter(fileName, bulkFadeTestFilter)) {
            return fileName;
        }
    }
    return null;
}

function updateBulkFadeTestStatusLabel() {
    const status = document.getElementById('audio-settings-bulk-status');
    if (!status) {
        return;
    }
    if (!bulkFadeTestFilter || (currentFolder !== 'Music' && currentFolder !== 'Jingles')) {
        status.textContent = '';
        return;
    }
    const remaining = getBulkFadeTestQueue().length;
    const filterLabel = bulkFadeTestFilter === 'slowfadeout' ? 'SlowFadeOut' : bulkFadeTestFilter.charAt(0).toUpperCase() + bulkFadeTestFilter.slice(1);
    status.textContent = remaining > 0
        ? `${remaining} open ${filterLabel} tracks`
        : `No open ${filterLabel} tracks remaining`;
}

function syncBulkFadeFilterRadios() {
    document.querySelectorAll('input[name="audio-settings-bulk-fade-filter"]').forEach((input) => {
        input.checked = input.value === bulkFadeTestFilter;
    });
}

function setBulkFadeTestFilter(filterValue) {
    const normalized = String(filterValue || '').trim().toLowerCase();
    if (normalized === 'fast' || normalized === 'slow' || normalized === 'slowfadeout' || normalized === 'abrupt') {
        bulkFadeTestFilter = normalized;
    } else {
        bulkFadeTestFilter = '';
    }
    syncBulkFadeFilterRadios();
    updateBulkFadeTestStatusLabel();
    const searchInput = document.getElementById('audio-search');
    filterAudioList((searchInput?.value || '').trim().toLowerCase());
}

async function ensureBroadcastOptionsLoaded() {
    if (Object.keys(bcState.optionsByGroup || {}).length > 0) {
        return;
    }
    try {
        const response = await fetch('broadcast-clock-data.php');
        if (!response.ok) {
            return;
        }
        const data = await response.json();
        bcState.optionsByGroup = groupOptionsByName(data.options || []);
    } catch (error) {
        console.error('Could not load broadcast options:', error);
    }
}

function closeAudioSettingsOverlay() {
    stopAudioSettingsFadePreview();
    if (!audioSettingsFadePreview.active) {
        cleanupAudioSettingsFadePreviewPrepChannels();
    }
    const overlay = document.getElementById('audio-settings-overlay');
    const activeElement = document.activeElement;
    if (overlay && activeElement instanceof HTMLElement && overlay.contains(activeElement)) {
        activeElement.blur();
    }
    if (overlay) {
        overlay.style.display = 'none';
        overlay.hidden = true;
        overlay.setAttribute('aria-hidden', 'true');
        overlay.classList.remove('is-visible');
    }
    setOverlayVisible(overlay, false);
    activeAudioSettingsItem = null;
}

function updateAudioSettingsFadePreviewUi(running, message = '', activeTailSec = null) {
    const status = document.getElementById('audio-settings-fade-preview-status');
    document.querySelectorAll('[data-fade-preview-tail]').forEach((button) => {
        const tailSec = normalizeFadePreviewTailSec(button.getAttribute('data-fade-preview-tail'));
        const isActiveRun = Boolean(running && activeTailSec === tailSec);
        button.textContent = getFadePreviewButtonLabel(tailSec, isActiveRun);
        button.classList.toggle('scan-btn-stop', isActiveRun);
        button.disabled = Boolean(audioSettingsFadePreviewPrep.preparing || (running && !isActiveRun));
    });
    if (status) {
        status.textContent = message;
    }
}

function getFadePreviewPlaybackKind(folder) {
    return folder === 'Music' ? 'Music' : 'Jingle';
}

function buildLiveSettingsPreviewAudioUrl(folder, fileName) {
    const fileStem = String(fileName ?? '').trim().replace(/\.mp3$/i, '');
    const folderToUse = folder === 'Jingles' ? 'Jingles' : (folder || 'Music');
    return `audio/${folderToUse}/${fileStem}.mp3`;
}

function getStudioPreviewVolumeLinear() {
    const pct = getMixerDefaultFaderPercent();
    let db;
    if (pct <= 80) {
        db = -60 + (pct / 80) * 54;
    } else {
        db = -6 + ((pct - 80) / 20) * 6;
    }
    let volume = Math.pow(10, db / 20) * 0.8;
    if (shouldApplyMixerHeadroomTrim()) {
        volume *= 0.9;
    }
    return Math.max(0, Math.min(1, volume));
}

function stopFadePreviewPlayer(player) {
    if (!player) {
        return;
    }
    try {
        player.pause();
    } catch (error) {
        // ignore
    }
    try {
        player.removeAttribute('src');
        player.load();
    } catch (error) {
        // ignore
    }
}

function getPreviewPlayerRemainingSeconds(player) {
    if (!player) {
        return Number.POSITIVE_INFINITY;
    }
    const duration = Number(player.duration) || 0;
    if (duration <= 0) {
        return Number.POSITIVE_INFINITY;
    }
    return Math.max(0, duration - (Number(player.currentTime) || 0));
}

async function waitForPreviewAudioElementReady(player, timeoutMs = 12000) {
    if (!player) {
        return false;
    }
    if (player.error) {
        return false;
    }
    if (player.readyState >= HTMLMediaElement.HAVE_METADATA) {
        return true;
    }
    return new Promise((resolve) => {
        let settled = false;
        const finish = (ok) => {
            if (settled) {
                return;
            }
            settled = true;
            window.clearTimeout(timer);
            player.removeEventListener('loadedmetadata', onReady);
            player.removeEventListener('canplay', onReady);
            player.removeEventListener('error', onError);
            resolve(ok);
        };
        const onReady = () => finish(!player.error);
        const onError = () => finish(false);
        const timer = window.setTimeout(
            () => finish(!player.error && player.readyState >= HTMLMediaElement.HAVE_METADATA),
            Math.max(1500, Number(timeoutMs) || 12000)
        );
        player.addEventListener('loadedmetadata', onReady, { once: true });
        player.addEventListener('canplay', onReady, { once: true });
        player.addEventListener('error', onError, { once: true });
    });
}

async function createFadePreviewAudioPlayer(url) {
    const player = new Audio();
    player.preload = 'auto';
    player.src = url;
    player.load();
    const ready = await waitForPreviewAudioElementReady(player, 12000);
    if (!ready || player.error) {
        stopFadePreviewPlayer(player);
        return null;
    }
    return player;
}

async function playFadePreviewPlayer(player, startAtSec = 0) {
    if (!player) {
        return { ok: false, message: 'Audio player missing.' };
    }
    const duration = Number(player.duration) || 0;
    const safeStart = duration > 0
        ? Math.max(0, Math.min(startAtSec, Math.max(0, duration - 0.05)))
        : Math.max(0, startAtSec);

    player.volume = getStudioPreviewVolumeLinear();
    try {
        player.currentTime = safeStart;
    } catch (error) {
        console.error('Fade preview seek failed:', error);
    }

    try {
        await player.play();
    } catch (error) {
        console.error('Fade preview play failed:', error);
        return {
            ok: false,
            message: error?.message || 'Could not start playback.'
        };
    }
    if (player.paused) {
        return { ok: false, message: 'Playback blocked. Please click the button again.' };
    }
    return { ok: true, message: '' };
}

function rampFadePreviewPlayerVolume(player, targetVolume, rampMs = 80) {
    if (!player) {
        return;
    }
    const startVolume = Number(player.volume) || 0;
    const target = Math.max(0, Math.min(1, Number(targetVolume) || 0));
    const duration = Math.max(16, Number(rampMs) || 80);
    const startTime = Date.now();
    const timer = window.setInterval(() => {
        const progress = Math.min(1, (Date.now() - startTime) / duration);
        player.volume = startVolume + (target - startVolume) * easeInOutCubic(progress);
        if (progress >= 1) {
            window.clearInterval(timer);
            player.volume = target;
        }
    }, 16);
}

function pickFadePreviewChannelIndices(sourceGroup) {
    const reserved = new Set();
    if (broadcastPlayer?.running) {
        [
            broadcastPlayer.activeEntry,
            broadcastPlayer.preloadedEntry,
            broadcastPlayer.bufferedEntry,
            broadcastPlayer.backgroundBedEntry,
            broadcastPlayer.overlappingEntry
        ]
            .filter(Boolean)
            .forEach((entry) => reserved.add(entry.channelIndex));
    }
    if (audioSettingsFadePreview.active) {
        if (audioSettingsFadePreview.sourceChannelIndex != null) {
            reserved.add(audioSettingsFadePreview.sourceChannelIndex);
        }
        if (audioSettingsFadePreview.jingleChannelIndex != null) {
            reserved.add(audioSettingsFadePreview.jingleChannelIndex);
        }
    }

    const isPreviewChannelUsable = (channelIndex) =>
        Number.isInteger(channelIndex)
        && channelIndex >= 0
        && channelIndex <= 6
        && !reserved.has(channelIndex);

    const sourcePool = getBroadcastClockPool(sourceGroup);
    const jinglePool = getBroadcastClockPool('jingle');
    const sourceChannel = sourcePool.find((channelIndex) => isPreviewChannelUsable(channelIndex));
    if (sourceChannel !== undefined) {
        reserved.add(sourceChannel);
    }
    const jingleChannel = jinglePool.find((channelIndex) =>
        isPreviewChannelUsable(channelIndex) && channelIndex !== sourceChannel
    );
    return { sourceChannel, jingleChannel };
}

async function waitForChannelMediaDuration(channelIndex, timeoutMs = 10000) {
    const channel = channels[channelIndex];
    const audio = channel?.audio;
    if (!audio) {
        return 0;
    }
    const deadline = Date.now() + Math.max(1000, Number(timeoutMs) || 10000);
    while (Date.now() < deadline) {
        const duration = Number(channel.duration) || Number(audio.duration) || 0;
        if (duration > 0) {
            channel.duration = duration;
            return duration;
        }
        if (audio.error) {
            return 0;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 40));
    }
    return Number(channel.duration) || Number(audio.duration) || 0;
}

function teardownChannelWebAudio(channelIndex) {
    const channel = channels[channelIndex];
    if (!channel) {
        return;
    }
    const nodes = [
        channel.sourceNode,
        channel.gainNode,
        channel.analyserLeft,
        channel.analyserRight,
        channel.analyserMono
    ];
    nodes.forEach((node) => {
        if (!node) {
            return;
        }
        try {
            node.disconnect();
        } catch (error) {
            // ignore
        }
    });
    channel.sourceNode = null;
    channel.gainNode = null;
    channel.analyserLeft = null;
    channel.analyserRight = null;
    channel.analyserMono = null;
    channel.webAudioMediaElement = null;
}

function attachChannelAudioElementListeners(channelIndex, audio) {
    audio.addEventListener('loadedmetadata', () => {
        channels[channelIndex].duration = audio.duration;
        updateTimeDisplay(channelIndex);
    });
    audio.addEventListener('timeupdate', () => {
        channels[channelIndex].currentTime = audio.currentTime;
        updateTimeDisplay(channelIndex);
    });
    audio.addEventListener('ended', () => {
        stopChannel(channelIndex);
        handleCdNowPlayingPlaybackChanged(channelIndex);
    });
    audio.addEventListener('pause', () => {
        const channel = channels[channelIndex];
        if (channel.isPlaying) {
            channel.isPlaying = false;
            const statusBox = document.getElementById(`status-${channelIndex}`);
            if (statusBox && channel.fileName) {
                statusBox.className = 'status-box loaded';
                statusBox.textContent = channel.fileName.length > 20 ? channel.fileName.substring(0, 17) + '...' : channel.fileName;
            }
            updateLevelMeters();
            handleCdNowPlayingPlaybackChanged(channelIndex);
        }
    });
    audio.addEventListener('play', () => {
        const channel = channels[channelIndex];
        channel.isPlaying = true;
        channel.hasPlayedSinceLoad = true;
        const statusBox = document.getElementById(`status-${channelIndex}`);
        if (statusBox) {
            statusBox.className = 'status-box playing';
        }
        updateLevelMeters();
        handleCdNowPlayingPlay(channelIndex);
    });
}

function recreateChannelAudioElementFromCurrentSrc(channelIndex) {
    const channel = channels[channelIndex];
    const audio = channel?.audio;
    if (!audio?.src) {
        return false;
    }

    const src = audio.src;
    const currentTime = Number(audio.currentTime) || 0;
    teardownChannelWebAudio(channelIndex);
    try {
        audio.pause();
    } catch (error) {
        // ignore
    }

    const newAudio = new Audio();
    attachChannelAudioElementListeners(channelIndex, newAudio);
    channel.audio = newAudio;
    channel.previewDirectAudio = false;
    newAudio.src = src;
    newAudio.load();

    if (currentTime > 0) {
        newAudio.addEventListener('loadedmetadata', () => {
            try {
                newAudio.currentTime = Math.min(currentTime, Math.max(0, newAudio.duration - 0.05));
                channel.currentTime = newAudio.currentTime;
                updateTimeDisplay(channelIndex);
            } catch (error) {
                // ignore seek errors on fresh element
            }
        }, { once: true });
    }

    return true;
}

function scheduleChannelWebAudioSetup(channelIndex, expectedLoadSerial) {
    const channel = channels[channelIndex];
    const audio = channel?.audio;
    if (!audio || channel.previewDirectAudio || !audioContext || audioContext.state === 'closed') {
        return;
    }

    const runSetup = () => {
        const liveChannel = channels[channelIndex];
        if (!liveChannel || liveChannel.loadSerial !== expectedLoadSerial || liveChannel.audio !== audio) {
            return;
        }
        if (liveChannel.previewDirectAudio) {
            return;
        }
        setupWebAudioForChannel(channelIndex);
    };

    audio.addEventListener('loadedmetadata', runSetup, { once: true });
    audio.addEventListener('canplay', runSetup, { once: true });
    if (audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        runSetup();
    }
}

function applyStudioPreviewVolumeToAudioElement(channelIndex) {
    const channel = channels[channelIndex];
    if (!channel?.audio) {
        return;
    }
    const cueMultiplier = channelIndex < 7 ? (channel.cueVolume || 80) / 100 : 1.0;
    let volume = Math.min(1.0, channel.volume * cueMultiplier);
    if (shouldApplyMixerHeadroomTrim()) {
        volume *= 0.9;
    }
    channel.audio.volume = Math.max(0, Math.min(1, volume));
}

function getMixerChannelMediaErrorMessage(channelIndex, folder, fileName) {
    const channel = channels[channelIndex];
    const audio = channel?.audio;
    const expectedUrl = buildLiveSettingsPreviewAudioUrl(folder, fileName);
    if (!audio) {
        return `No audio element on channel ${channelIndex + 1}. Expected: ${expectedUrl}`;
    }
    if (!channel?.fileName) {
        return `Track not on channel ${channelIndex + 1} loaded. Expected: ${expectedUrl}`;
    }
    if (audio.error) {
        return `File not loadable (${expectedUrl}, MediaError ${audio.error.code}).`;
    }
    return '';
}

async function waitForChannelCanPlayThrough(channelIndex, timeoutMs = 12000) {
    const audio = channels[channelIndex]?.audio;
    if (!audio) {
        return false;
    }
    if (audio.error) {
        return false;
    }
    if (audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        return true;
    }
    return new Promise((resolve) => {
        let settled = false;
        const finish = (ok) => {
            if (settled) {
                return;
            }
            settled = true;
            window.clearTimeout(timer);
            audio.removeEventListener('canplay', onReady);
            audio.removeEventListener('canplaythrough', onReady);
            audio.removeEventListener('error', onError);
            resolve(ok);
        };
        const onReady = () => finish(!audio.error);
        const onError = () => finish(false);
        const timer = window.setTimeout(
            () => finish(!audio.error && audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA),
            Math.max(1500, Number(timeoutMs) || 12000)
        );
        audio.addEventListener('canplay', onReady, { once: true });
        audio.addEventListener('canplaythrough', onReady, { once: true });
        audio.addEventListener('error', onError, { once: true });
    });
}

async function playStudioPreviewOnChannel(channelIndex, startAtSec = 0, options = {}) {
    const channel = channels[channelIndex];
    const audio = channel?.audio;
    if (!audio || audio.error || !channel.fileName) {
        return { ok: false, message: 'No track loaded on the channel.' };
    }

    channel.previewDirectAudio = false;

    stopFade(channelIndex);
    resetFaderToDefault(channelIndex);

    const canPlay = await waitForChannelCanPlayThrough(channelIndex);
    if (!canPlay) {
        return { ok: false, message: 'Audio not ready to play yet — please wait briefly and try again.' };
    }

    const duration = Number(channel.duration) || Number(audio.duration) || 0;
    const safeStart = duration > 0
        ? Math.max(0, Math.min(startAtSec, Math.max(0, duration - 0.05)))
        : Math.max(0, startAtSec);

    if (audioContext && audioContext.state === 'suspended') {
        try {
            await audioContext.resume();
        } catch (error) {
            // ignore
        }
    }

    setupWebAudioForChannel(channelIndex);

    if (options.startVolume === 0 && channel.gainNode) {
        channel.gainNode.gain.value = 0;
        channel.audio.volume = 1.0;
    } else {
        updateChannelVolume(channelIndex);
    }

    try {
        audio.currentTime = safeStart;
        channel.currentTime = safeStart;
        updateTimeDisplay(channelIndex);
    } catch (error) {
        console.error('Fade preview seek failed:', error);
    }

    try {
        await audio.play();
    } catch (error) {
        console.error('Fade preview play failed:', error);
        return {
            ok: false,
            message: error?.message || 'Could not start playback.'
        };
    }

    if (audio.paused) {
        return { ok: false, message: 'Playback blocked. Please click the button again.' };
    }

    channel.isPlaying = true;
    channel.hasPlayedSinceLoad = true;

    const statusBox = document.getElementById(`status-${channelIndex}`);
    if (statusBox) {
        statusBox.className = 'status-box playing';
        statusBox.textContent = channel.fileName.length > 20 ? channel.fileName.substring(0, 17) + '...' : channel.fileName;
    }
    updateLevelMeters();

    if (options.rampToTargetMs) {
        if (channel.gainNode && audioContext) {
            rampBroadcastPlaybackGain(channelIndex);
        } else {
            rampFadePreviewPlayerVolume(audio, getStudioPreviewVolumeLinear(), options.rampToTargetMs);
        }
    }

    return { ok: true, message: '' };
}

function primeFadePreviewChannelForPlayback(channelIndex, startAtSec, options = {}) {
    const channel = channels[channelIndex];
    const audio = channel?.audio;
    if (!channel?.fileName || !audio || audio.error) {
        return { ok: false, message: `Channel ${channelIndex + 1}: no track loaded.` };
    }

    channel.previewDirectAudio = false;
    stopFade(channelIndex);

    if (options.faderPercent != null) {
        updateFader(channelIndex, options.faderPercent);
    } else {
        resetFaderToDefault(channelIndex);
    }

    if (audioContext && audioContext.state === 'suspended') {
        audioContext.resume().catch(() => {});
    }

    setupWebAudioForChannel(channelIndex);

    if (options.gainOverride != null && channel.gainNode) {
        channel.gainNode.gain.value = Math.max(0, Number(options.gainOverride) || 0);
        audio.volume = 1.0;
    } else {
        updateChannelVolume(channelIndex);
    }

    try {
        audio.currentTime = startAtSec;
        channel.currentTime = startAtSec;
        updateTimeDisplay(channelIndex);
    } catch (error) {
        console.error('[FadePreview] Seek failed:', error);
    }

    return { ok: true, audio, channel };
}

function markFadePreviewChannelPlaying(channelIndex, playing) {
    const channel = channels[channelIndex];
    if (!channel) {
        return;
    }
    channel.isPlaying = Boolean(playing);
    const statusBox = document.getElementById(`status-${channelIndex}`);
    if (statusBox && channel.fileName) {
        statusBox.className = playing ? 'status-box playing' : 'status-box loaded';
        statusBox.textContent = channel.fileName.length > 20 ? channel.fileName.substring(0, 17) + '...' : channel.fileName;
    }
    updateLevelMeters();
}

function startAudioSettingsFadePreviewPlaybackSync(tailSec) {
    const prep = audioSettingsFadePreviewPrep;
    const previewTailSec = normalizeFadePreviewTailSec(tailSec);
    if (
        !prep.ready
        || !Number.isInteger(prep.sourceChannelIndex)
        || !Number.isInteger(prep.jingleChannelIndex)
    ) {
        return { ok: false, message: 'Tracks are not prepared yet.' };
    }

    primeMixerAudioUserGesture();

    const sourceStartAt = getFadePreviewSourceStartAt(prep.sourceDuration, previewTailSec);
    const sourcePrime = primeFadePreviewChannelForPlayback(prep.sourceChannelIndex, sourceStartAt);
    if (!sourcePrime.ok) {
        return sourcePrime;
    }

    primeFadePreviewChannelForPlayback(prep.jingleChannelIndex, 0, {
        faderPercent: 0,
        gainOverride: 0
    });
    const jingleAudio = channels[prep.jingleChannelIndex]?.audio;
    if (jingleAudio) {
        try {
            jingleAudio.pause();
            jingleAudio.currentTime = 0;
            channels[prep.jingleChannelIndex].currentTime = 0;
        } catch (error) {
            // ignore
        }
    }

    const sourceAudio = sourcePrime.audio;
    const playPromise = sourceAudio.play();
    if (playPromise && typeof playPromise.then === 'function') {
        playPromise.catch((error) => {
            console.error('[FadePreview] Source playback failed:', error);
            if (audioSettingsFadePreview.active) {
                stopAudioSettingsFadePreview('', false);
            }
            alert(error?.message || 'Playback blocked. Please click again.');
        });
    }

    const sourceGain = channels[prep.sourceChannelIndex]?.gainNode?.gain?.value;
    console.log('[FadePreview] Playback started', {
        sourceChannel: prep.sourceChannelIndex + 1,
        jingleChannel: prep.jingleChannelIndex + 1,
        sourcePaused: sourceAudio.paused,
        sourceTime: sourceAudio.currentTime,
        sourceGain,
        sourceVolume: sourceAudio.volume,
        hasGainNode: Boolean(channels[prep.sourceChannelIndex]?.gainNode)
    });

    markFadePreviewChannelPlaying(prep.sourceChannelIndex, true);
    markFadePreviewChannelPlaying(prep.jingleChannelIndex, false);

    audioSettingsFadePreview.active = true;
    audioSettingsFadePreview.transitionDone = false;
    audioSettingsFadePreview.sourcePlaybackStarted = true;
    audioSettingsFadePreview.tailSec = previewTailSec;
    audioSettingsFadePreview.sourceChannelIndex = prep.sourceChannelIndex;
    audioSettingsFadePreview.jingleChannelIndex = prep.jingleChannelIndex;
    const playbackSessionId = audioSettingsFadePreview.sessionId;

    prep.fadeSetting = getCurrentFadePreviewFadeSetting();

    updateAudioSettingsFadePreviewUi(
        true,
        `Last ${previewTailSec} s → Jingle «${prep.jingleFileName}» (Fade: ${prep.fadeSetting})`,
        previewTailSec
    );

    startFadePreviewTransitionMonitor(prep, playbackSessionId);

    return { ok: true, message: '' };
}

async function executeAudioSettingsFadePreviewTransition(prep, sessionId) {
    if (!isAudioSettingsFadePreviewSessionCurrent(sessionId)) {
        return;
    }
    prep.fadeSetting = getCurrentFadePreviewFadeSetting();
    const sourceSpec = {
        fadeSetting: normalizeFadeSetting(prep.fadeSetting),
        kind: prep.playbackKind
    };
    const sourceChannelIndex = prep.sourceChannelIndex;
    const jingleChannelIndex = prep.jingleChannelIndex;
    const sourceChannel = Number.isInteger(sourceChannelIndex) ? channels[sourceChannelIndex] : null;
    const jingleChannel = Number.isInteger(jingleChannelIndex) ? channels[jingleChannelIndex] : null;

    if (!sourceChannel?.audio || !jingleChannel?.audio) {
        throw new Error('Preview channels missing.');
    }

    if (!isAudioSettingsFadePreviewSessionCurrent(sessionId)) {
        return;
    }

    if (
        sourceSpec.fadeSetting !== 'none'
        && sourceSpec.fadeSetting !== 'abrupt'
        && !shouldUseNaturalFastOverlap(sourceSpec)
    ) {
        if (window.MixerAPI && typeof window.MixerAPI.fadeOut === 'function') {
            window.MixerAPI.fadeOut(sourceChannelIndex, getMixerFadeSpeed(sourceSpec.fadeSetting));
        } else {
            try {
                sourceChannel.audio.pause();
            } catch (error) {
                // ignore
            }
            sourceChannel.isPlaying = false;
        }
    } else if (sourceSpec.fadeSetting === 'abrupt') {
        try {
            sourceChannel.audio.pause();
        } catch (error) {
            // ignore
        }
        sourceChannel.isPlaying = false;
    }

    jingleChannel.previewDirectAudio = false;
    resetFaderToDefault(jingleChannelIndex);

    try {
        jingleChannel.audio.pause();
        jingleChannel.audio.currentTime = 0;
        jingleChannel.currentTime = 0;
        updateTimeDisplay(jingleChannelIndex);
    } catch (error) {
        // ignore
    }

    if (shouldUseNaturalFastOverlap({ fadeSetting: prep.fadeSetting, kind: 'Jingle' })) {
        if (jingleChannel.gainNode) {
            jingleChannel.gainNode.gain.value = 0;
            jingleChannel.audio.volume = 1.0;
        }
    } else {
        updateChannelVolume(jingleChannelIndex);
    }

    try {
        await jingleChannel.audio.play();
    } catch (error) {
        throw new Error(error?.message || 'Could not start jingle.');
    }

    if (!isAudioSettingsFadePreviewSessionCurrent(sessionId)) {
        try {
            jingleChannel.audio.pause();
        } catch (error) {
            // ignore
        }
        return;
    }

    if (shouldUseNaturalFastOverlap({ fadeSetting: prep.fadeSetting, kind: 'Jingle' })) {
        rampBroadcastPlaybackGain(jingleChannelIndex);
    }

    markFadePreviewChannelPlaying(jingleChannelIndex, true);

    const jingleUnloadDelayMs = getFadeOutUnloadDelayMs('fast', { extraBufferMs: 800 });
    if (audioSettingsFadePreview.completionTimeoutId) {
        window.clearTimeout(audioSettingsFadePreview.completionTimeoutId);
        audioSettingsFadePreview.completionTimeoutId = null;
    }
    audioSettingsFadePreview.completionTimeoutId = window.setTimeout(() => {
        if (!isAudioSettingsFadePreviewSessionCurrent(sessionId)) {
            return;
        }
        stopAudioSettingsFadePreview('Fade test finished.');
    }, jingleUnloadDelayMs + 1200);
}

function invalidateAudioSettingsFadePreviewPrep() {
    audioSettingsFadePreviewPrepToken += 1;
    audioSettingsFadePreviewPrep.ready = false;
    cleanupAudioSettingsFadePreviewPrepChannels();
}

function isAudioSettingsFadePreviewPrepStillLoaded(prep) {
    if (!prep?.ready) {
        return false;
    }
    const { sourceChannelIndex, jingleChannelIndex, fileName, jingleFileName } = prep;
    if (!Number.isInteger(sourceChannelIndex) || !Number.isInteger(jingleChannelIndex)) {
        return false;
    }
    const sourceChannel = channels[sourceChannelIndex];
    const jingleChannel = channels[jingleChannelIndex];
    if (!sourceChannel?.fileName || sourceChannel.fileName !== fileName) {
        return false;
    }
    if (!sourceChannel.audio || sourceChannel.audio.error) {
        return false;
    }
    if (!jingleChannel?.fileName || jingleChannel.fileName !== jingleFileName) {
        return false;
    }
    return Boolean(jingleChannel.audio && !jingleChannel.audio.error);
}

function scheduleAudioSettingsFadePreviewReprepare(statusMessage = 'Ready — choose desired duration.') {
    const overlay = document.getElementById('audio-settings-overlay');
    const overlayOpen = overlay && !overlay.hidden && overlay.classList.contains('is-visible');
    const effectiveItem = getEffectiveAudioSettingsItem();
    if (
        !overlayOpen
        || audioSettingsFadePreview.active
        || audioSettingsFadePreviewPrep.preparing
        || !effectiveItem?.fileName
        || !(effectiveItem.folder === 'Music' || effectiveItem.folder === 'Jingles')
    ) {
        return;
    }
    void ensureAudioSettingsFadePreviewPrepared(effectiveItem)
        .then(() => {
            if (!audioSettingsFadePreview.active) {
                updateAudioSettingsFadePreviewUi(false, statusMessage);
            }
        })
        .catch((error) => {
            if (!audioSettingsFadePreview.active) {
                updateAudioSettingsFadePreviewUi(false, error?.message || 'Preparation failed.');
            }
        });
}

function stopAudioSettingsFadePreview(message = '', unloadChannels = true) {
    clearAudioSettingsFadePreviewTimers();
    invalidateAudioSettingsFadePreviewSession();
    audioSettingsFadePreview.transitionDone = false;
    audioSettingsFadePreview.sourcePlaybackStarted = false;

    const sourceChannelIndex = audioSettingsFadePreview.sourceChannelIndex ?? audioSettingsFadePreviewPrep.sourceChannelIndex;
    const jingleChannelIndex = audioSettingsFadePreview.jingleChannelIndex ?? audioSettingsFadePreviewPrep.jingleChannelIndex;
    audioSettingsFadePreview.active = false;
    audioSettingsFadePreview.tailSec = null;
    audioSettingsFadePreview.sourceChannelIndex = null;
    audioSettingsFadePreview.jingleChannelIndex = null;

    if (!unloadChannels) {
        pauseFadePreviewChannel(sourceChannelIndex);
        pauseFadePreviewChannel(jingleChannelIndex);
        updateAudioSettingsFadePreviewUi(false, message);
        return;
    }

    [sourceChannelIndex, jingleChannelIndex].forEach((channelIndex) => {
        if (channelIndex === null || channelIndex === undefined) {
            return;
        }
        stopFade(channelIndex);
        clearPendingChannelUnload(channelIndex);
        const channel = channels[channelIndex];
        if (channel?.audio) {
            try {
                channel.audio.pause();
            } catch (error) {
                // ignore
            }
        }
        unloadChannel(channelIndex);
    });

    invalidateAudioSettingsFadePreviewPrep();
    updateAudioSettingsFadePreviewUi(false, message);
    if (message) {
        scheduleAudioSettingsFadePreviewReprepare(message);
    }
}

function getEffectiveAudioSettingsItem() {
    const overlay = document.getElementById('audio-settings-overlay');
    return activeAudioSettingsItem || (overlay ? {
        fileName: overlay.dataset.fileName || '',
        folder: overlay.dataset.folder || ''
    } : null);
}

async function ensureAudioSettingsFadePreviewPrepared(effectiveItem) {
    if (!effectiveItem?.fileName || !(effectiveItem.folder === 'Music' || effectiveItem.folder === 'Jingles')) {
        throw new Error('Please open Music or Jingles settings first.');
    }

    const fadeSelect = document.getElementById('audio-settings-fade');
    const fadeSetting = normalizeFadeSetting(fadeSelect?.value || 'fast');
    const playbackKind = getFadePreviewPlaybackKind(effectiveItem.folder);
    const sourceGroup = effectiveItem.folder === 'Music' ? 'music' : 'jingle';

    if (
        isAudioSettingsFadePreviewPrepStillLoaded(audioSettingsFadePreviewPrep)
        && audioSettingsFadePreviewPrep.fileName === effectiveItem.fileName
        && audioSettingsFadePreviewPrep.folder === effectiveItem.folder
        && audioSettingsFadePreviewPrep.fadeSetting === fadeSetting
        && audioSettingsFadePreviewPrep.sourceDuration > 0
    ) {
        return audioSettingsFadePreviewPrep;
    }

    if (audioSettingsFadePreviewPrep.preparing) {
        const waitToken = audioSettingsFadePreviewPrepToken;
        while (audioSettingsFadePreviewPrep.preparing) {
            await new Promise((resolve) => window.setTimeout(resolve, 60));
        }
        if (
            waitToken === audioSettingsFadePreviewPrepToken
            && isAudioSettingsFadePreviewPrepStillLoaded(audioSettingsFadePreviewPrep)
            && audioSettingsFadePreviewPrep.fileName === effectiveItem.fileName
            && audioSettingsFadePreviewPrep.folder === effectiveItem.folder
            && audioSettingsFadePreviewPrep.fadeSetting === fadeSetting
            && audioSettingsFadePreviewPrep.sourceDuration > 0
        ) {
            return audioSettingsFadePreviewPrep;
        }
    }

    const prepToken = audioSettingsFadePreviewPrepToken;
    audioSettingsFadePreviewPrep.preparing = true;
    audioSettingsFadePreviewPrep.ready = false;
    updateAudioSettingsFadePreviewUi(false, 'Preparing fade test…');
    cleanupAudioSettingsFadePreviewPrepChannels();

    try {
        const jingleTrack = await fetchLibraryTrack('Jingles', 'random');
        const jingleFileName = String(jingleTrack?.file_name || jingleTrack?.fileName || '').trim();
        if (!jingleFileName) {
            throw new Error('Could not load a jingle.');
        }

        const { sourceChannel, jingleChannel } = pickFadePreviewChannelIndices(sourceGroup);
        if (sourceChannel === undefined || jingleChannel === undefined) {
            throw new Error('No free mixer channels for the fade test.');
        }

        loadAudioToChannel(sourceChannel, effectiveItem.fileName, effectiveItem.folder, { studioPreview: true });
        loadAudioToChannel(jingleChannel, jingleFileName, 'Jingles', { studioPreview: true });

        const sourceReady = await verifyBroadcastChannelMediaLoaded(sourceChannel, 12000);
        if (!sourceReady) {
            throw new Error(
                getMixerChannelMediaErrorMessage(sourceChannel, effectiveItem.folder, effectiveItem.fileName)
                || `Could not load source track (${buildLiveSettingsPreviewAudioUrl(effectiveItem.folder, effectiveItem.fileName)}).`
            );
        }
        const jingleReady = await verifyBroadcastChannelMediaLoaded(jingleChannel, 12000);
        if (!jingleReady) {
            throw new Error(
                getMixerChannelMediaErrorMessage(jingleChannel, 'Jingles', jingleFileName)
                || `Could not load jingle (${buildLiveSettingsPreviewAudioUrl('Jingles', jingleFileName)}).`
            );
        }

        const sourceDuration = await waitForChannelMediaDuration(sourceChannel, 12000);
        if (sourceDuration <= 0) {
            throw new Error(
                getMixerChannelMediaErrorMessage(sourceChannel, effectiveItem.folder, effectiveItem.fileName)
                || 'Source track length is unknown.'
            );
        }

        console.log('[FadePreview] Source channel', sourceChannel + 1, channels[sourceChannel]?.audio?.src);
        console.log('[FadePreview] Jingle channel', jingleChannel + 1, channels[jingleChannel]?.audio?.src);

        if (prepToken !== audioSettingsFadePreviewPrepToken) {
            [sourceChannel, jingleChannel].forEach((channelIndex) => {
                stopFade(channelIndex);
                clearPendingChannelUnload(channelIndex);
                unloadChannel(channelIndex);
            });
            throw new Error('Fade test preparation cancelled.');
        }

        audioSettingsFadePreviewPrep.ready = true;
        audioSettingsFadePreviewPrep.fileName = effectiveItem.fileName;
        audioSettingsFadePreviewPrep.folder = effectiveItem.folder;
        audioSettingsFadePreviewPrep.sourceChannelIndex = sourceChannel;
        audioSettingsFadePreviewPrep.jingleChannelIndex = jingleChannel;
        audioSettingsFadePreviewPrep.sourceDuration = sourceDuration;
        audioSettingsFadePreviewPrep.jingleFileName = jingleFileName;
        audioSettingsFadePreviewPrep.fadeSetting = fadeSetting;
        audioSettingsFadePreviewPrep.playbackKind = playbackKind;
        return audioSettingsFadePreviewPrep;
    } finally {
        audioSettingsFadePreviewPrep.preparing = false;
    }
}

function getFadePreviewTransitionLeadTimeSeconds(prep, tailSec) {
    const sourceChannelIndex = prep.sourceChannelIndex;
    const leadTime = getBroadcastTransitionLeadTimeSeconds(
        { fadeSetting: prep.fadeSetting, kind: prep.playbackKind },
        sourceChannelIndex
    );
    const previewTailSec = normalizeFadePreviewTailSec(tailSec ?? audioSettingsFadePreview.tailSec);
    const maxLeadForTail = Math.max(0.2, previewTailSec - 1);
    return Math.min(leadTime, maxLeadForTail);
}

function startFadePreviewTransitionMonitor(prep, sessionId) {
    const previewLeadTime = getFadePreviewTransitionLeadTimeSeconds(prep, audioSettingsFadePreview.tailSec);

    const runTransition = () => {
        if (!isAudioSettingsFadePreviewSessionCurrent(sessionId) || audioSettingsFadePreview.transitionDone) {
            return;
        }
        audioSettingsFadePreview.transitionDone = true;
        void executeAudioSettingsFadePreviewTransition(prep, sessionId)
            .then(() => {
                if (!isAudioSettingsFadePreviewSessionCurrent(sessionId)) {
                    return;
                }
                updateAudioSettingsFadePreviewUi(
                    true,
                    `Crossfade to jingle «${prep.jingleFileName}»…`,
                    audioSettingsFadePreview.tailSec
                );
            })
            .catch((error) => {
                if (!isAudioSettingsFadePreviewSessionCurrent(sessionId)) {
                    return;
                }
                console.error('Fade preview transition failed:', error);
                stopAudioSettingsFadePreview(error?.message || 'Fade test failed.');
            });
    };

    const sourceChannelIndex = prep.sourceChannelIndex;
    const sourceAudio = Number.isInteger(sourceChannelIndex)
        ? channels[sourceChannelIndex]?.audio
        : null;
    if (sourceAudio) {
        sourceAudio.addEventListener('ended', () => {
            if (!isAudioSettingsFadePreviewSessionCurrent(sessionId) || audioSettingsFadePreview.transitionDone) {
                return;
            }
            runTransition();
        }, { once: true });
    }

    audioSettingsFadePreview.monitorId = window.setInterval(() => {
        if (!isAudioSettingsFadePreviewSessionCurrent(sessionId) || !audioSettingsFadePreview.sourcePlaybackStarted) {
            return;
        }
        if (!Number.isInteger(sourceChannelIndex)) {
            return;
        }
        const remaining = getChannelRemainingSeconds(sourceChannelIndex);
        const ended = channels[sourceChannelIndex]?.audio?.ended;
        if (remaining <= previewLeadTime || ended) {
            window.clearInterval(audioSettingsFadePreview.monitorId);
            audioSettingsFadePreview.monitorId = null;
            runTransition();
        }
    }, 80);
}

function toggleAudioSettingsFadePreview(tailSec) {
    void runAudioSettingsFadePreviewToggle(tailSec);
}

async function runAudioSettingsFadePreviewToggle(tailSec) {
    const previewTailSec = normalizeFadePreviewTailSec(tailSec);
    console.log('[FadePreview] Button clicked', {
        tailSec: previewTailSec,
        ready: audioSettingsFadePreviewPrep.ready,
        preparing: audioSettingsFadePreviewPrep.preparing,
        active: audioSettingsFadePreview.active
    });
    primeMixerAudioUserGesture();

    if (audioSettingsFadePreview.active) {
        if (audioSettingsFadePreview.tailSec === previewTailSec) {
            stopAudioSettingsFadePreview('Fade test stopped.');
            return;
        }
        stopAudioSettingsFadePreview('', false);
    }

    const effectiveItem = getEffectiveAudioSettingsItem();
    if (!effectiveItem?.fileName || !(effectiveItem.folder === 'Music' || effectiveItem.folder === 'Jingles')) {
        alert('Please open Music or Jingles settings first.');
        return;
    }
    if (broadcastPlayer?.running) {
        alert('Please stop broadcast automation before starting a fade test.');
        return;
    }

    updateAudioSettingsFadePreviewUi(false, 'Loading tracks…');
    try {
        await startPreparedAudioSettingsFadePreview(previewTailSec, effectiveItem);
    } catch (error) {
        updateAudioSettingsFadePreviewUi(false, error?.message || 'Could not prepare fade test.');
    }
}

async function startPreparedAudioSettingsFadePreview(previewTailSec, effectiveItem, allowRetry = true) {
    try {
        await ensureAudioSettingsFadePreviewPrepared(effectiveItem);
        syncAudioSettingsFadePreviewFadeSetting();
        const playbackResult = startAudioSettingsFadePreviewPlaybackSync(previewTailSec);
        if (!playbackResult.ok) {
            invalidateAudioSettingsFadePreviewPrep();
            stopAudioSettingsFadePreview('', false);
            alert(playbackResult.message || 'Could not start playback.');
            scheduleAudioSettingsFadePreviewReprepare();
        }
    } catch (error) {
        if (allowRetry && String(error?.message || '') === 'Fade test preparation cancelled.') {
            await startPreparedAudioSettingsFadePreview(previewTailSec, effectiveItem, false);
            return;
        }
        throw error;
    }
}

window.toggleAudioSettingsFadePreview = toggleAudioSettingsFadePreview;

window.closeAudioSettingsOverlay = closeAudioSettingsOverlay;

function parseAudioTypeValue(value) {
    const parts = String(value || '')
        .split('|')
        .map((part) => part.trim())
        .filter(Boolean);
    const hasStandard = parts.includes('Standard');
    const extra = parts.find((part) => part !== 'Standard') || '';
    return { hasStandard, extra };
}

function buildAudioTypeValue(includeStandard, extraValue) {
    const extra = String(extraValue || '').trim();
    const parts = [];
    if (includeStandard) {
        parts.push('Standard');
    }
    if (extra) {
        parts.push(extra);
    }
    return parts.join('|');
}

function renderAudioSettingsForm(selection, values) {
    const isMusic = selection === 'Music';
    const musicTypeField = document.getElementById('audio-settings-music-type-field');
    const musicCategoryField = document.getElementById('audio-settings-music-category-field');
    const musicSpeedField = document.getElementById('audio-settings-music-speed-field');
    const jinglesTypeField = document.getElementById('audio-settings-jingles-type-field');
    const jinglesSpeedField = document.getElementById('audio-settings-jingles-speed-field');
    const musicTypeStandardInput = document.getElementById('audio-settings-music-type-standard');
    const musicTypeSelect = document.getElementById('audio-settings-music-type-extra');
    const musicCategorySelect = document.getElementById('audio-settings-music-category');
    const musicSpeedSelect = document.getElementById('audio-settings-music-speed');
    const jinglesTypeStandardInput = document.getElementById('audio-settings-jingles-type-standard');
    const jinglesTypeSelect = document.getElementById('audio-settings-jingles-type-extra');
    const jinglesSpeedSelect = document.getElementById('audio-settings-jingles-speed');
    const fadeSelect = document.getElementById('audio-settings-fade');

    if (!musicTypeField || !musicCategoryField || !musicSpeedField || !jinglesTypeField || !jinglesSpeedField || !musicTypeStandardInput || !musicTypeSelect || !musicCategorySelect || !musicSpeedSelect || !jinglesTypeStandardInput || !jinglesTypeSelect || !jinglesSpeedSelect || !fadeSelect) {
        return;
    }

    musicTypeField.classList.toggle('bc-hidden', !isMusic);
    musicCategoryField.classList.toggle('bc-hidden', !isMusic);
    musicSpeedField.classList.toggle('bc-hidden', !isMusic);
    jinglesTypeField.classList.toggle('bc-hidden', isMusic);
    jinglesSpeedField.classList.toggle('bc-hidden', isMusic);

    populateSelect(
        musicTypeSelect,
        [{ value: '', label: 'No additional type' }].concat(
            optionValuesToSelect(getOptionsWithStandard('music_type')).filter((option) => option.value !== 'Standard')
        )
    );
    populateSelect(musicCategorySelect, optionValuesToSelect(getGroupOptions('music_category')));
    populateSelect(musicSpeedSelect, optionValuesToSelect(getGroupOptions('music_speed')));
    populateSelect(
        jinglesTypeSelect,
        [{ value: '', label: 'No additional type' }].concat(
            optionValuesToSelect(getOptionsWithStandard('jingles_type')).filter((option) => option.value !== 'Standard')
        )
    );
    populateSelect(jinglesSpeedSelect, optionValuesToSelect(getGroupOptions('jingles_speed')));

    const musicTypeValue = parseAudioTypeValue(values.music_type || getDefaultOptionValue('music_type'));
    const jinglesTypeValue = parseAudioTypeValue(values.jingles_type || getDefaultOptionValue('jingles_type'));
    musicTypeStandardInput.checked = musicTypeValue.hasStandard;
    musicTypeSelect.value = musicTypeValue.extra;
    musicCategorySelect.value = values.music_category || getDefaultOptionValue('music_category');
    musicSpeedSelect.value = values.music_speed || getDefaultOptionValue('music_speed');
    jinglesTypeStandardInput.checked = jinglesTypeValue.hasStandard;
    jinglesTypeSelect.value = jinglesTypeValue.extra;
    jinglesSpeedSelect.value = values.jingles_speed || getDefaultOptionValue('jingles_speed');
    fadeSelect.value = ['fast', 'slow', 'slowfadeout', 'abrupt'].includes(values.fade) ? values.fade : 'fast';
}

async function populateAudioSettingsOverlay(fileName, folder) {
    if (!(folder === 'Music' || folder === 'Jingles')) {
        return false;
    }

    await ensureBroadcastOptionsLoaded();

    const overlay = document.getElementById('audio-settings-overlay');
    const title = document.getElementById('audio-settings-title');
    const fileLabel = document.getElementById('audio-settings-file');
    if (!overlay || !title || !fileLabel) {
        return false;
    }

    const canonicalFileName = resolveAudioFileCanonicalName(fileName, folder) || fileName;
    activeAudioSettingsItem = { fileName: canonicalFileName, folder };
    overlay.dataset.fileName = canonicalFileName;
    overlay.dataset.folder = folder;
    title.textContent = `${folder} Settings`;
    fileLabel.textContent = canonicalFileName;

    let values = { fade: 'fast' };
    try {
        const response = await fetch(
            `audio-item-settings.php?selection=${encodeURIComponent(folder)}&file_name=${encodeURIComponent(canonicalFileName)}`
        );
        if (response.ok) {
            values = await response.json();
        }
    } catch (error) {
        console.error('Could not load audio settings:', error);
    }

    renderAudioSettingsForm(folder, values || {});
    syncBulkFadeFilterRadios();
    updateBulkFadeTestStatusLabel();

    resetAudioSettingsFadePreviewPrep();
    updateAudioSettingsFadePreviewUi(false, 'Preparing fade test…');
    void ensureAudioSettingsFadePreviewPrepared({ fileName: canonicalFileName, folder })
        .then(() => {
            updateAudioSettingsFadePreviewUi(false, 'Ready — choose desired duration.');
        })
        .catch((error) => {
            console.error('Fade preview preparation failed:', error);
            updateAudioSettingsFadePreviewUi(false, error?.message || 'Could not prepare fade test.');
        });
    return true;
}

async function openAudioSettingsOverlay(fileName, folder) {
    stopAudioSettingsFadePreview('', true);
    const overlay = document.getElementById('audio-settings-overlay');
    const ok = await populateAudioSettingsOverlay(fileName, folder);
    if (ok && overlay) {
        setOverlayVisible(overlay, true);
    }
}

async function switchAudioSettingsOverlayToItem(fileName, folder) {
    stopAudioSettingsFadePreview('', true);
    const overlay = document.getElementById('audio-settings-overlay');
    const ok = await populateAudioSettingsOverlay(fileName, folder);
    if (ok && overlay) {
        setOverlayVisible(overlay, true);
    }
}

async function saveAudioSettingsOverlay(options = {}) {
    const continueBulk = options.continueBulk === true;
    const overlay = document.getElementById('audio-settings-overlay');
    const effectiveItem = activeAudioSettingsItem || (overlay ? {
        fileName: overlay.dataset.fileName || '',
        folder: overlay.dataset.folder || ''
    } : null);
    if (!effectiveItem || !effectiveItem.fileName || !effectiveItem.folder) {
        return false;
    }

    const savedFileName = resolveAudioFileCanonicalName(effectiveItem.fileName, effectiveItem.folder)
        || effectiveItem.fileName;

    const fadeSelect = document.getElementById('audio-settings-fade');
    const musicTypeStandardInput = document.getElementById('audio-settings-music-type-standard');
    const musicTypeSelect = document.getElementById('audio-settings-music-type-extra');
    const musicCategorySelect = document.getElementById('audio-settings-music-category');
    const musicSpeedSelect = document.getElementById('audio-settings-music-speed');
    const jinglesTypeStandardInput = document.getElementById('audio-settings-jingles-type-standard');
    const jinglesTypeSelect = document.getElementById('audio-settings-jingles-type-extra');
    const jinglesSpeedSelect = document.getElementById('audio-settings-jingles-speed');
    if (!fadeSelect || !musicTypeStandardInput || !musicTypeSelect || !musicCategorySelect || !musicSpeedSelect || !jinglesTypeStandardInput || !jinglesTypeSelect || !jinglesSpeedSelect) {
        return false;
    }

    const payload = {
        selection: effectiveItem.folder,
        file_name: savedFileName,
        fade: normalizeFadeSetting(fadeSelect.value)
    };

    if (effectiveItem.folder === 'Music') {
        payload.music_type = buildAudioTypeValue(musicTypeStandardInput.checked, musicTypeSelect.value);
        payload.music_category = musicCategorySelect.value || getDefaultOptionValue('music_category');
        payload.music_speed = musicSpeedSelect.value || getDefaultOptionValue('music_speed');
    } else {
        payload.jingles_type = buildAudioTypeValue(jinglesTypeStandardInput.checked, jinglesTypeSelect.value);
        payload.jingles_speed = jinglesSpeedSelect.value || getDefaultOptionValue('jingles_speed');
    }

    const response = await fetch('audio-item-settings.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });
    if (!response.ok) {
        return false;
    }

    audioBulkMetaByFile.set(savedFileName, {
        fade: payload.fade,
        spectral_flux_result: '-'
    });

    if (continueBulk && bulkFadeTestFilter) {
        updateBulkFadeTestStatusLabel();

        const nextBulkFileName = getNextBulkFadeTestFileName(savedFileName, effectiveItem.folder);
        if (nextBulkFileName) {
            await switchAudioSettingsOverlayToItem(nextBulkFileName, effectiveItem.folder);
            updateBulkFadeTestStatusLabel();
            return true;
        }

        updateBulkFadeTestStatusLabel();
        closeAudioSettingsOverlay();
        return true;
    }

    updateBulkFadeTestStatusLabel();
    closeAudioSettingsOverlay();
    return true;
}

async function saveAndContinueBulkFadeTesting() {
    if (!bulkFadeTestFilter) {
        const status = document.getElementById('audio-settings-bulk-status');
        if (status) {
            status.textContent = 'Please choose a fade type first.';
        }
        return;
    }
    await saveAudioSettingsOverlay({ continueBulk: true });
}

window.saveAudioSettingsOverlay = saveAudioSettingsOverlay;
window.saveAndContinueBulkFadeTesting = saveAndContinueBulkFadeTesting;

// Initialize folder buttons
function initializeFolderButtons() {
    const folderButtons = document.querySelectorAll('.folder-btn[data-folder]');
    
    if (folderButtons.length === 0) {
        console.error('No folder buttons found!');
        return;
    }
    
    folderButtons.forEach(button => {
        button.addEventListener('click', async (e) => {
            e.preventDefault();
            const folder = button.dataset.folder;
            
            if (!folder) {
                console.error('Button has no folder-data attribute:', button);
                return;
            }
            
            console.log(`Folder button clicked: ${folder}`);
            
            // Set active button
            folderButtons.forEach(btn => btn.classList.remove('active'));
            const clockButton = document.getElementById('btn-live-settings-clock');
            if (clockButton) {
                clockButton.classList.remove('active');
            }
            button.classList.add('active');
            liveSettingsMode = 'audio';
            
            // Load audio files for selected folder
            await loadAudioFiles(folder);
            
            // Re-initialize list
            initializeAudioList();
            
            // Reset search field
            const searchInput = document.getElementById('audio-search');
            if (searchInput) {
                searchInput.value = '';
                filterAudioList('');
            }
            
            // Re-initialize drag & drop (important after list update)
            initializeDragAndDrop();
        });
    });
    
    console.log(`${folderButtons.length} folder buttons initialized.`);
}

function initializeLiveSettingsButtons() {
    const clockButton = document.getElementById('btn-live-settings-clock');
    if (!clockButton) {
        return;
    }

    clockButton.addEventListener('click', async () => {
        await setLiveSettingsMode('clock');
    });
}

async function openLiveSettingsClockList() {
    await setLiveSettingsMode('clock');
}

window.openLiveSettingsClockList = openLiveSettingsClockList;

// Initialize audio search
function initializeAudioSearch() {
    const searchInput = document.getElementById('audio-search');
    const resetButton = document.getElementById('search-reset');
    
    if (!searchInput || !resetButton) {
        return;
    }
    
    // Live search on input
    searchInput.addEventListener('input', (e) => {
        const searchTerm = e.target.value.trim().toLowerCase();
        if (liveSettingsMode === 'clock') {
            filterBroadcastClockLiveList(searchTerm);
            return;
        }
        filterAudioList(searchTerm);
    });
    
    // Reset button
    resetButton.addEventListener('click', () => {
        searchInput.value = '';
        if (liveSettingsMode === 'clock') {
            filterBroadcastClockLiveList('');
            return;
        }
        filterAudioList('');
    });
    
    // Enter key for reset (optional)
    searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            searchInput.value = '';
            if (liveSettingsMode === 'clock') {
                filterBroadcastClockLiveList('');
                return;
            }
            filterAudioList('');
        }
    });
}

// Filter audio list
function filterAudioList(searchTerm) {
    const audioItems = document.querySelectorAll('.audio-item');
    
    if (!searchTerm) {
        audioItems.forEach(item => {
            item.classList.remove('hidden');
        });
        return;
    }
    
    audioItems.forEach(item => {
        const fileName = item.dataset.relativePath || item.dataset.fileName || item.textContent;
        const fileNameLower = fileName.toLowerCase();
        
        if (fileNameLower.includes(searchTerm)) {
            item.classList.remove('hidden');
        } else {
            item.classList.add('hidden');
        }
    });
}

function loadLiveAudioPayloadToChannel(channelIndex, payload) {
    if (!payload || isBroadcastClockDragPayload(payload)) {
        return;
    }
    if (payload.folder === 'Files' && payload.relativePath) {
        const displayName = payload.fileName || payload.relativePath.split('/').pop().replace(/\.mp3$/i, '');
        loadAudioPathToChannel(channelIndex, payload.relativePath, displayName);
        return;
    }
    loadAudioToChannel(channelIndex, payload.fileName, payload.folder);
}

async function uploadExplorerFileToFolder(file, folder = currentFolder) {
    const targetFolder = isLiveSettingsManagedFolder(folder) ? folder : 'Files';
    const formData = new FormData();
    formData.append('file', file);
    formData.append('folder', targetFolder);

    const response = await fetch('upload-live-file.php', {
        method: 'POST',
        body: formData
    });

    let data = null;
    try {
        data = await response.json();
    } catch (error) {
        data = null;
    }

    if (!response.ok || !data || data.success !== true) {
        throw new Error((data && data.error) ? data.error : 'Could not upload file.');
    }

    return data;
}

async function uploadExplorerFileToFiles(file) {
    return uploadExplorerFileToFolder(file, 'Files');
}

const LIVE_SETTINGS_UPLOAD_EXTENSIONS = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac']);

function hasExternalFileDragTypes(event) {
    const transfer = event?.dataTransfer;
    if (!transfer) {
        return false;
    }
    const types = Array.from(transfer.types || []).map((type) => String(type).toLowerCase());
    if (types.includes('application/json') && !types.includes('files')) {
        return false;
    }
    return types.includes('files') || types.includes('application/x-moz-file');
}

function hasExternalFileDropData(event) {
    const transfer = event?.dataTransfer;
    if (!transfer) {
        return false;
    }
    if ((transfer.files?.length || 0) > 0) {
        return true;
    }
    return hasExternalFileDragTypes(event);
}

function isExternalFileDragEvent(event) {
    if (event?.type === 'drop') {
        return hasExternalFileDropData(event);
    }
    return hasExternalFileDragTypes(event);
}

function canUploadExternalFilesToLiveSettingsList() {
    return liveSettingsMode === 'audio'
        && isLiveSettingsManagedFolder(currentFolder)
        && !isBroadcastClockUiLocked();
}

async function refreshLiveSettingsManagedFolderList() {
    if (liveSettingsMode !== 'audio' || !isLiveSettingsManagedFolder(currentFolder)) {
        return;
    }
    await loadAudioFiles(currentFolder);
    initializeAudioList();
    initializeDragAndDrop();
    const searchInput = document.getElementById('audio-search');
    if (searchInput) {
        filterAudioList(searchInput.value.trim().toLowerCase());
    }
}

async function refreshLiveSettingsFilesList() {
    return refreshLiveSettingsManagedFolderList();
}

async function uploadExternalFilesToCurrentFolder(files) {
    const uploadQueue = Array.from(files || []).filter((file) => {
        const extension = String(file?.name || '').split('.').pop().toLowerCase();
        return LIVE_SETTINGS_UPLOAD_EXTENSIONS.has(extension);
    });
    if (!uploadQueue.length) {
        throw new Error('Only audio files are supported (MP3, WAV, M4A, AAC, OGG, FLAC).');
    }

    for (const file of uploadQueue) {
        await uploadExplorerFileToFolder(file, currentFolder);
    }
    await refreshLiveSettingsManagedFolderList();
    return uploadQueue.length;
}

async function uploadExternalFilesToFilesFolder(files) {
    return uploadExternalFilesToCurrentFolder(files);
}

async function handleExternalFileDropToChannel(channelIndex, event) {
    const droppedFiles = Array.from(event.dataTransfer?.files || []);
    if (!droppedFiles.length) {
        return false;
    }

    const file = droppedFiles[0];
    const uploadFolder = isLiveSettingsManagedFolder(currentFolder) ? currentFolder : 'Files';
    const uploadResult = await uploadExplorerFileToFolder(file, uploadFolder);
    if (uploadResult.relative_path && uploadFolder === 'Files') {
        loadAudioPathToChannel(
            channelIndex,
            uploadResult.relative_path,
            uploadResult.display_name || uploadResult.file_name || file.name.replace(/\.[^.]+$/, '')
        );
    } else {
        loadAudioToChannel(
            channelIndex,
            uploadResult.file_name,
            uploadFolder
        );
    }
    await refreshLiveSettingsManagedFolderList();
    return true;
}

async function setLiveSettingsMode(mode) {
    closeLiveFilesContextMenu();
    liveSettingsMode = mode === 'clock' ? 'clock' : 'audio';
    const searchInput = document.getElementById('audio-search');
    const folderButtons = document.querySelectorAll('.folder-btn[data-folder]');
    const clockButton = document.getElementById('btn-live-settings-clock');

    if (searchInput) {
        searchInput.value = '';
    }

    if (liveSettingsMode === 'clock') {
        folderButtons.forEach((button) => button.classList.remove('active'));
        if (clockButton) {
            clockButton.classList.add('active');
        }
        await loadAvailableBroadcastClocks();
        renderBroadcastClockLiveList();
        initializeDragAndDrop();
        return;
    }

    folderButtons.forEach((button) => {
        button.classList.toggle('active', button.dataset.folder === currentFolder);
    });
    if (clockButton) {
        clockButton.classList.remove('active');
    }
    initializeAudioList();
    initializeDragAndDrop();
}

function renderBroadcastClockLiveList() {
    const audioList = document.getElementById('audio-list');
    if (!audioList) {
        return;
    }

    audioList.innerHTML = '';

    if (!availableBroadcastClocks.length) {
        const li = document.createElement('li');
        li.className = 'audio-item-empty';
        li.textContent = 'No broadcast clocks available.';
        audioList.appendChild(li);
        return;
    }

    availableBroadcastClocks.forEach((clock) => {
        const li = document.createElement('li');
        li.className = 'audio-item broadcast-clock-item';
        li.textContent = clock.name;
        li.draggable = true;
        li.dataset.clockId = clock.id;
        li.dataset.clockName = clock.name;
        li.addEventListener('dblclick', async (event) => {
            event.preventDefault();
            event.stopPropagation();
            await openSingleBroadcastClockConfiguration(clock.id);
        });
        audioList.appendChild(li);
    });
}

function filterBroadcastClockLiveList(searchTerm) {
    const clockItems = document.querySelectorAll('.broadcast-clock-item');
    if (!searchTerm) {
        clockItems.forEach((item) => item.classList.remove('hidden'));
        return;
    }

    clockItems.forEach((item) => {
        const clockName = (item.dataset.clockName || item.textContent || '').toLowerCase();
        item.classList.toggle('hidden', !clockName.includes(searchTerm));
    });
}

// Initialize channels
function initializeChannels() {
    for (let i = 0; i < 8; i++) {
        const playButton = document.getElementById(`play-${i}`);
        playButton.addEventListener('click', () => togglePlay(i));
        
        // Touch support for play button
        playButton.addEventListener('touchstart', (e) => {
            // Prevent fader events from blocking play button
            e.stopPropagation();
        }, { passive: true });
        
        playButton.addEventListener('touchend', (e) => {
            // Trigger play button on touch end
            e.preventDefault();
            e.stopPropagation();
            togglePlay(i);
        }, { passive: false });
        
        // Set status box to "empty" initially (except microphone)
        if (i !== 7) {
            const statusBox = document.getElementById(`status-${i}`);
            statusBox.className = 'status-box empty';
            statusBox.textContent = '';
        }
        
        // Initial volume — set correctly in updateFader() (incl. 10% reduction)
        channels[i].volume = 0.501; // Temporary value, overwritten by updateFader()
        channels[i].faderPercentage = 70; // Initial fader position (70% instead of 80%)
        channels[i].cueVolume = 70; // Initial cue at 70%
        
        // Create audio element
        const audio = new Audio();
        if (i === MIC_CHANNEL_INDEX) {
            audio.muted = true;
            audio.volume = 0;
        }
        
        audio.addEventListener('loadedmetadata', () => {
            channels[i].duration = audio.duration;
            updateTimeDisplay(i);
        });
        audio.addEventListener('timeupdate', () => {
            channels[i].currentTime = audio.currentTime;
            updateTimeDisplay(i);
        });
        audio.addEventListener('ended', () => {
            stopChannel(i);
            handleCdNowPlayingPlaybackChanged(i);
        });
        audio.addEventListener('pause', () => {
            if (channels[i].isPlaying) {
                channels[i].isPlaying = false;
                const statusBox = document.getElementById(`status-${i}`);
                if (statusBox && channels[i].fileName) {
                    statusBox.className = 'status-box loaded';
                    statusBox.textContent = channels[i].fileName.length > 20 ? channels[i].fileName.substring(0, 17) + '...' : channels[i].fileName;
                }
                updateLevelMeters();
                handleCdNowPlayingPlaybackChanged(i);
            }
        });
        audio.addEventListener('play', () => {
            channels[i].isPlaying = true;
            channels[i].hasPlayedSinceLoad = true;
            const statusBox = document.getElementById(`status-${i}`);
            if (statusBox) {
                statusBox.className = 'status-box playing';
            }
            
            updateLevelMeters();
            handleCdNowPlayingPlay(i);
        });
        channels[i].audio = audio;
        
        // IMPORTANT: Sync visual fader position with internal volume
        // Use initial position from channels[i].faderPercentage
        // Ensures no sudden volume change when clicking or moving fader
        updateFader(i, channels[i].faderPercentage);
        
        // Initialize cue controls (audio channels only, not microphone)
        if (i < 7) {
            const cueKnob = document.getElementById(`cue-${i}`);
            if (cueKnob) {
                // Set initial to 70%
                cueKnob.value = 70;
                channels[i].cueVolume = 70;
                
                cueKnob.addEventListener('input', (e) => {
                    const cueValue = parseInt(e.target.value);
                    channels[i].cueVolume = cueValue;
                    // Update audio volume based on cue control
                    // Cue affects input level before fader
                    updateChannelVolume(i);
                    // Update level display immediately
                    updateLevelMeters();
                });
                
                // Touch support for cue control
                cueKnob.addEventListener('touchstart', (e) => {
                    e.stopPropagation();
                }, { passive: true });
            }
        }
    }
}

// Initialize faders
let activeFader = null;
let contextMenu = null;

function initializeFaders() {
    // Create context menu
    contextMenu = document.createElement('div');
    contextMenu.id = 'fader-context-menu';
    contextMenu.className = 'context-menu';
    contextMenu.innerHTML = '<div class="context-menu-item" id="context-reset">Reset</div>';
    document.body.appendChild(contextMenu);
    
    // Reset button in context menu
    const resetButton = document.getElementById('context-reset');
    resetButton.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        
        // Use activeFader or index stored in dataset
        const channelIndex = activeFader !== null ? activeFader : 
                             (contextMenu.dataset.channelIndex !== undefined ? 
                              parseInt(contextMenu.dataset.channelIndex) : null);
        
        if (channelIndex !== null && channelIndex >= 0 && channelIndex < 8) {
            if (channelIndex === 7) {
                stopMicCapture();
                resetFaderToDefault(channelIndex);
                contextMenu.style.display = 'none';
                activeFader = null;
                delete contextMenu.dataset.channelIndex;
                return;
            }

            // Stop channel
            stopChannel(channelIndex);
            
            // Reset fader to default (70%)
            resetFaderToDefault(channelIndex);
            
            // Reset track to start
            resetChannelToStart(channelIndex);
            
            // Reset status box to "empty" (purple)
            const statusBox = document.getElementById(`status-${channelIndex}`);
            if (statusBox) {
                statusBox.className = 'status-box empty';
                statusBox.textContent = '';
            }
            
            contextMenu.style.display = 'none';
            activeFader = null; // Fader should not stay active after reset
            delete contextMenu.dataset.channelIndex;
        }
    });
    
    // Hide context menu on outside click
    document.addEventListener('click', (e) => {
        if (contextMenu && !contextMenu.contains(e.target)) {
            contextMenu.style.display = 'none';
        }
    }, true); // Use capture phase to handle before other handlers
    
    for (let i = 0; i < 8; i++) {
        const fader = document.getElementById(`fader-${i}`);
        const track = fader.parentElement;
        
        // Mouse events
        fader.addEventListener('mousedown', (e) => {
            if (isBroadcastClockUiLocked()) {
                return;
            }
            activeFader = i;
            e.preventDefault();
            e.stopPropagation();
        });
        
        track.addEventListener('mousedown', (e) => {
            if (isBroadcastClockUiLocked()) {
                return;
            }
            // Right-click prevents fader movement
            if (e.button === 2) {
                return;
            }
            if (e.target === track) {
                activeFader = i;
                const trackRect = track.getBoundingClientRect();
                const y = e.clientY - trackRect.top;
                const percentage = Math.max(0, Math.min(100, 100 - (y / trackRect.height * 100)));
                updateFader(i, percentage);
                e.preventDefault();
            }
        });
        
        // Touch events
        fader.addEventListener('touchstart', (e) => {
            if (isBroadcastClockUiLocked()) {
                return;
            }
            // Check touch is on fader (not other channel elements)
            if (e.target === fader || e.target.closest('.fader-slider') === fader) {
                activeFader = i;
                e.preventDefault();
                e.stopPropagation();
            }
        }, { passive: false });
        
        track.addEventListener('touchstart', (e) => {
            if (isBroadcastClockUiLocked()) {
                return;
            }
            // Check touch is on track, not play button or other elements
            const target = e.target;
            // Ignore touch on play button, cue, or other interactive elements
            if (target.closest('.play-button') || target.closest('.cue-container') || 
                target.closest('.status-box') || target.closest('.time-display')) {
                return; // Let other events through
            }
            
            if (e.target === track || e.target.closest('.fader-track') === track) {
                activeFader = i;
                const trackRect = track.getBoundingClientRect();
                const touch = e.touches[0];
                const y = touch.clientY - trackRect.top;
                const percentage = Math.max(0, Math.min(100, 100 - (y / trackRect.height * 100)));
                updateFader(i, percentage);
                e.preventDefault();
                e.stopPropagation();
            }
        }, { passive: false });
        
        // Right-click context menu
        track.addEventListener('contextmenu', (e) => {
            if (isBroadcastClockUiLocked()) {
                return;
            }
            e.preventDefault();
            activeFader = i;
            // Store channel index in context menu dataset
            contextMenu.dataset.channelIndex = i;
            contextMenu.style.display = 'block';
            contextMenu.style.left = e.pageX + 'px';
            contextMenu.style.top = e.pageY + 'px';
        });
    }
    
    // Mouse movement
    document.addEventListener('mousemove', (e) => {
        if (activeFader !== null) {
            // Check if pointer is over context menu
            if (contextMenu && contextMenu.contains(e.target)) {
                return; // No fader movement over context menu
            }
            
            const fader = document.getElementById(`fader-${activeFader}`);
            const track = fader.parentElement;
            const trackRect = track.getBoundingClientRect();
            
            let y = e.clientY - trackRect.top;
            if (y < 0) y = 0;
            if (y > trackRect.height) y = trackRect.height;
            
            const percentage = Math.max(0, Math.min(100, 100 - (y / trackRect.height * 100)));
            updateFader(activeFader, percentage);
        }
    });
    
    // Touch movement
    document.addEventListener('touchmove', (e) => {
        if (activeFader !== null) {
            // Check touch still belongs to active fader
            const touch = e.touches[0];
            const fader = document.getElementById(`fader-${activeFader}`);
            const track = fader ? fader.parentElement : null;
            
            if (track) {
                const trackRect = track.getBoundingClientRect();
                
                let y = touch.clientY - trackRect.top;
                if (y < 0) y = 0;
                if (y > trackRect.height) y = trackRect.height;
                
                const percentage = Math.max(0, Math.min(100, 100 - (y / trackRect.height * 100)));
                updateFader(activeFader, percentage);
                e.preventDefault();
            }
        }
    }, { passive: false });
    
    document.addEventListener('mouseup', () => {
        activeFader = null;
    });
    
    document.addEventListener('touchend', (e) => {
        // Check all touches ended (multitouch support)
        if (e.touches.length === 0 && activeFader !== null) {
            activeFader = null;
        }
    });
}

// Update fader
function updateFader(channelIndex, percentage) {
    const fader = document.getElementById(`fader-${channelIndex}`);
    
    // Round to 2 decimals to avoid rounding errors
    percentage = Math.round(percentage * 100) / 100;
    
    // Store position internally to stay in sync
    channels[channelIndex].faderPercentage = percentage;
    
    fader.style.bottom = `${percentage}%`;
    
    // Volume: 80% = -6 dB (default in yellow range)
    // Linear: 0% = -60 dB, 80% = -6 dB, 100% = 0 dB
    // dB = -60 + (percentage / 100) * 60
    // volume = 10^(dB/20)
    let db;
    if (percentage <= 80) {
        // 0% to 80%: linear from -60 dB to -6 dB
        db = -60 + (percentage / 80) * 54; // -60 to -6
    } else {
        // 80% to 100%: linear from -6 dB to 0 dB
        db = -6 + ((percentage - 80) / 20) * 6; // -6 to 0
    }
    
    // Convert dB to linear volume (0.0 to 1.0)
    let volume = Math.pow(10, db / 20);

    // Manual level or without auto full power: slight reduction (headroom as before).
    // Full automation + full-power option: no extra digital trim.
    if (shouldApplyMixerHeadroomTrim()) {
        volume *= 0.9;
    }

    channels[channelIndex].volume = Math.max(0.0, Math.min(1.0, volume));
    
    // Update audio volume (includes cue control)
    updateChannelVolume(channelIndex);
    
    // Update level display immediately on fader move
    updateLevelMeters();
}

// Reset fader to default (70%)
function resetFaderToDefault(channelIndex) {
    // Stop running fade animations so fader can reset correctly
    stopFade(channelIndex);
    updateFader(channelIndex, getMixerDefaultFaderPercent());
}

// Track running fade animations (can be cancelled)
const activeFades = {};

// Ease-in-out curve (cubic): slow start, stronger middle, slow end
function easeInOutCubic(t) {
    return t < 0.5 
        ? 4 * t * t * t 
        : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

// TOTP ("Start at TOTP"): fade out old ↔ fade in new (overlap, duration/offset in General Settings)
const TOTP_ARM_BUFFER_MS = 800;

function getTotpFadeLengthMs() {
    const sec = getBroadcastSettingNumber('totp_fade_length_seconds', 10);
    return Math.round(Math.max(1, Math.min(120, sec)) * 1000);
}

function getTotpNewClockStartOffsetMs() {
    const fadeMs = getTotpFadeLengthMs();
    const sec = getBroadcastSettingNumber('totp_new_clock_start_after_fade_start_seconds', 4);
    const offsetMs = Math.round(Math.max(0, Math.min(120, sec)) * 1000);
    return Math.min(offsetMs, Math.max(0, fadeMs - 250));
}

function getTotpScheduleArmLeadMs() {
    return getTotpFadeLengthMs() + TOTP_ARM_BUFFER_MS;
}

// Fader-out (fade from current position to 0%)
// channelIndex: channel index (0-7)
// speed: "fast" (3 seconds) or "slow" (5 seconds), default: "fast"
// durationOverrideMs: optional, overrides default duration (e.g. shortened slow fade until top of hour)
// onComplete: optional, once at 0% (e.g. TOTP: unload channel immediately)
function fadeOutFader(channelIndex, speed = "fast", durationOverrideMs = null, onComplete = null) {
    // Check channel index is valid
    if (channelIndex < 0 || channelIndex >= 8) {
        console.error(`Invalid channel index: ${channelIndex}. Must be between 0 and 7.`);
        return;
    }
    
    // Check speed is valid
    if (speed !== "fast" && speed !== "slow") {
        console.warn(`Invalid speed: ${speed}. Using "fast" as default.`);
        speed = "fast";
    }
    
    // Duration (at least 2s longer than before: fast = 3s, slow = 5s)
    let duration = speed === "fast" ? 3000 : 5000;
    if (durationOverrideMs != null && Number.isFinite(durationOverrideMs) && durationOverrideMs > 0) {
        duration = Math.max(250, Math.min(durationOverrideMs, 60000));
    }
    
    // Get current fader position
    const fader = document.getElementById(`fader-${channelIndex}`);
    if (!fader) {
        console.error(`Fader for channel ${channelIndex} not found.`);
        return;
    }
    
    // Use internally stored fader position (always in sync with volume)
    // Avoids rounding errors when reading style.bottom
    const startPercentage = channels[channelIndex].faderPercentage || 80;
    const endPercentage = 0;

    const invokeOnComplete = () => {
        if (typeof onComplete !== 'function') {
            return;
        }
        try {
            onComplete();
        } catch (e) {
            console.error('Fader fade-out onComplete error:', e);
        }
    };

    // Cancel running fade animation if any
    if (activeFades[channelIndex]) {
        clearInterval(activeFades[channelIndex]);
        delete activeFades[channelIndex];
    }

    if (startPercentage <= 0) {
        updateFader(channelIndex, 0);
        Promise.resolve().then(invokeOnComplete);
        return;
    }

    if (duration <= 16) {
        updateFader(channelIndex, endPercentage);
        Promise.resolve().then(invokeOnComplete);
        return;
    }

    // Store start time
    const startTime = Date.now();

    // Start fade animation
    const fadeInterval = setInterval(() => {
        const elapsed = Date.now() - startTime;
        const progress = Math.min(1, elapsed / duration);

        // Apply ease-in-out
        const easedProgress = easeInOutCubic(progress);

        // Calculate new position
        const currentPercentage = startPercentage + (endPercentage - startPercentage) * easedProgress;

        // Update fader
        updateFader(channelIndex, currentPercentage);

        // End animation when complete
        if (progress >= 1) {
            clearInterval(fadeInterval);
            delete activeFades[channelIndex];
            invokeOnComplete();
        }
    }, 16); // ~60 FPS (16ms pro Frame)

    // Store interval ID for cancellation
    activeFades[channelIndex] = fadeInterval;
}

// Fader-in (fade from current position to target)
// channelIndex: channel index (0-7)
// targetPercentage: target position (0-100), default: 70%
// speed: "fast" (3 seconds) or "slow" (5 seconds), default: "fast"
function fadeInFader(channelIndex, targetPercentage = getMixerDefaultFaderPercent(), speed = "fast") {
    // Check channel index is valid
    if (channelIndex < 0 || channelIndex >= 8) {
        console.error(`Invalid channel index: ${channelIndex}. Must be between 0 and 7.`);
        return;
    }
    
    // Check target position is valid
    if (targetPercentage < 0 || targetPercentage > 100) {
        console.warn(`Invalid target position: ${targetPercentage}. Using default fader.`);
        targetPercentage = getMixerDefaultFaderPercent();
    }
    
    // Check speed is valid
    if (speed !== "fast" && speed !== "slow") {
        console.warn(`Invalid speed: ${speed}. Using "fast" as default.`);
        speed = "fast";
    }
    
    // Duration (at least 2s longer than before: fast = 3s, slow = 5s)
    const duration = speed === "fast" ? 3000 : 5000; // 3 seconds or 5 seconds
    
    // Get current fader position
    const fader = document.getElementById(`fader-${channelIndex}`);
    if (!fader) {
        console.error(`Fader for channel ${channelIndex} not found.`);
        return;
    }
    
    // Use internally stored fader position (always in sync with volume)
    // Avoids rounding errors when reading style.bottom
    const startPercentage = channels[channelIndex].faderPercentage || 80;
    const endPercentage = Math.max(0, Math.min(100, targetPercentage));
    
    // Cancel running fade animation if any
    if (activeFades[channelIndex]) {
        clearInterval(activeFades[channelIndex]);
        delete activeFades[channelIndex];
    }
    
    // Store start time
    const startTime = Date.now();
    
    // Start fade animation
    const fadeInterval = setInterval(() => {
        const elapsed = Date.now() - startTime;
        const progress = Math.min(1, elapsed / duration);
        
        // Apply ease-in-out
        const easedProgress = easeInOutCubic(progress);
        
        // Calculate new position
        const currentPercentage = startPercentage + (endPercentage - startPercentage) * easedProgress;
        
        // Update fader
        updateFader(channelIndex, currentPercentage);
        
        // End animation when complete
        if (progress >= 1) {
            clearInterval(fadeInterval);
            delete activeFades[channelIndex];
        }
    }, 16); // ~60 FPS (16ms pro Frame)
    
    // Store interval ID for cancellation
    activeFades[channelIndex] = fadeInterval;
}

function animateFaderToPercentage(channelIndex, targetPercentage, durationMs = 400) {
    if (channelIndex < 0 || channelIndex >= 8) {
        return;
    }

    const clampedTarget = Math.max(0, Math.min(100, Number(targetPercentage) || 0));
    const duration = Math.max(0, Number(durationMs) || 0);
    const startPercentage = channels[channelIndex].faderPercentage || 80;

    if (activeFades[channelIndex]) {
        clearInterval(activeFades[channelIndex]);
        delete activeFades[channelIndex];
    }

    if (duration <= 16) {
        updateFader(channelIndex, clampedTarget);
        return;
    }

    const startTime = Date.now();
    const fadeInterval = setInterval(() => {
        const elapsed = Date.now() - startTime;
        const progress = Math.min(1, elapsed / duration);
        const easedProgress = easeInOutCubic(progress);
        const currentPercentage = startPercentage + (clampedTarget - startPercentage) * easedProgress;
        updateFader(channelIndex, currentPercentage);

        if (progress >= 1) {
            clearInterval(fadeInterval);
            delete activeFades[channelIndex];
        }
    }, 16);

    activeFades[channelIndex] = fadeInterval;
}

function applyTotpIncomingCrossfadeAfterTick(channelIndex, durationMs) {
    if (!Number.isInteger(channelIndex) || channelIndex < 0 || channelIndex > 6) {
        return;
    }
    const d = Math.max(250, Math.min(60000, Number(durationMs) || 0));
    if (!Number.isFinite(d)) {
        return;
    }
    stopFade(channelIndex);
    if (channels[channelIndex]?.gainNode) {
        broadcastPrimeSilentGain(channelIndex);
    }
    updateFader(channelIndex, 0);
    animateFaderToPercentage(channelIndex, getMixerDefaultFaderPercent(), d);
}

// Stop a running fade animation
function stopFade(channelIndex) {
    if (activeFades[channelIndex]) {
        clearInterval(activeFades[channelIndex]);
        delete activeFades[channelIndex];
    }
}

// Update channel volume (fader and cue)
function updateChannelVolume(channelIndex) {
    const channel = channels[channelIndex];
    let finalVolume;

    if (channelIndex === MIC_CHANNEL_INDEX) {
        finalVolume = getMicMixOutputGain();
    } else {
        const cueMultiplier = (channel.cueVolume || 80) / 100;
        finalVolume = Math.min(1.0, channel.volume) * cueMultiplier;
    }

    if (channel.gainNode) {
        channel.gainNode.gain.value = finalVolume;
        if (channel.audio) {
            channel.audio.volume = 1.0;
        }
        updateLevelMeters();
        return;
    }

    if (channel.audio) {
        channel.audio.volume = finalVolume;
        updateLevelMeters();
    }
}

function isMicInputActive() {
    return micOpen && Boolean(channels[MIC_CHANNEL_INDEX]?.mediaStream);
}

function getMicMixOutputGain() {
    if (!isMicInputActive()) {
        return 0;
    }
    return Math.max(0, Math.min(1, channels[MIC_CHANNEL_INDEX].volume || 0));
}

// Initialize drag & drop
let liveSettingsExternalFileDropInitialized = false;

function installGlobalExternalFileDropGuards() {
    window.addEventListener('dragover', (event) => {
        if (!canUploadExternalFilesToLiveSettingsList() || !hasExternalFileDragTypes(event)) {
            return;
        }
        event.preventDefault();
    }, true);

    window.addEventListener('drop', (event) => {
        if (!canUploadExternalFilesToLiveSettingsList() || !hasExternalFileDropData(event)) {
            return;
        }
        event.preventDefault();
    }, true);
}

function initializeLiveSettingsExternalFileDrop() {
    if (liveSettingsExternalFileDropInitialized) {
        return;
    }
    const container = document.querySelector('.audio-list-container');
    if (!container) {
        return;
    }
    liveSettingsExternalFileDropInitialized = true;
    installGlobalExternalFileDropGuards();

    const setExternalFileDropHighlight = (active) => {
        container.classList.toggle('is-external-file-drop-target', Boolean(active));
    };

    container.addEventListener('dragenter', (event) => {
        if (!canUploadExternalFilesToLiveSettingsList() || !hasExternalFileDragTypes(event)) {
            return;
        }
        event.preventDefault();
        setExternalFileDropHighlight(true);
    });

    container.addEventListener('dragover', (event) => {
        if (!canUploadExternalFilesToLiveSettingsList() || !hasExternalFileDragTypes(event)) {
            return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setExternalFileDropHighlight(true);
    });

    container.addEventListener('dragleave', (event) => {
        if (!container.contains(event.relatedTarget)) {
            setExternalFileDropHighlight(false);
        }
    });

    container.addEventListener('drop', async (event) => {
        setExternalFileDropHighlight(false);
        if (!canUploadExternalFilesToLiveSettingsList() || !hasExternalFileDropData(event)) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        try {
            await uploadExternalFilesToCurrentFolder(event.dataTransfer.files);
        } catch (error) {
            alert(error.message || 'Could not upload file(s).');
        }
    });
}

function clearChannelDragOverHighlights() {
    document.querySelectorAll('.channel[data-channel].drag-over').forEach((channel) => {
        channel.classList.remove('drag-over');
    });
}

function resolveMixerDropTargetChannel(elementBelow) {
    if (!elementBelow) {
        return null;
    }
    let targetChannel = elementBelow.closest('.channel[data-channel]');
    if (!targetChannel) {
        const faderContainer = elementBelow.closest('.fader-container');
        const faderTrack = elementBelow.closest('.fader-track');
        if (faderContainer || faderTrack) {
            targetChannel = (faderContainer || faderTrack).closest('.channel[data-channel]');
        }
    }
    return targetChannel;
}

async function handleMixerChannelDrop(channelIndex, event) {
    if (isBroadcastClockUiLocked()) {
        return;
    }
    if (channelIndex === 7) {
        return;
    }
    if (draggedBroadcastClock || getBroadcastClockDragPayload(event)) {
        return;
    }

    try {
        if (await handleExternalFileDropToChannel(channelIndex, event)) {
            return;
        }
        const payload = getDragPayload(event);
        loadLiveAudioPayloadToChannel(channelIndex, payload);
    } catch (error) {
        alert(error.message || 'Could not load file.');
    }
}

function resetTouchDraggedAudioItem() {
    if (!touchDraggedAudioItem) {
        clearChannelDragOverHighlights();
        return;
    }
    touchDraggedAudioItem.style.position = '';
    touchDraggedAudioItem.style.left = '';
    touchDraggedAudioItem.style.top = '';
    touchDraggedAudioItem.style.zIndex = '';
    touchDraggedAudioItem.style.opacity = '';
    touchDraggedAudioItem.style.display = '';
    touchDraggedAudioItem.classList.remove('dragging');
    touchDraggedAudioItem = null;
    clearChannelDragOverHighlights();
}

async function ensureChannelWebAudioGraph(channelIndex) {
    const channel = channels[channelIndex];
    const audio = channel?.audio;
    if (!audio || !channel.fileName || channel.previewDirectAudio) {
        return Boolean(audio);
    }
    if (audioContext && audioContext.state === 'suspended') {
        try {
            await audioContext.resume();
        } catch (error) {
            // ignore
        }
    }
    await waitForBroadcastChannelAudioReady(audio, 8000);

    for (let attempt = 0; attempt < 2; attempt += 1) {
        if (setupWebAudioForChannel(channelIndex)) {
            updateChannelVolume(channelIndex);
            return true;
        }
        if (!recreateChannelAudioElementFromCurrentSrc(channelIndex)) {
            break;
        }
    }

    updateChannelVolume(channelIndex);
    return Boolean(channel.gainNode);
}

function initializeDragAndDrop() {
    if (mixerDragDropInitialized) {
        return;
    }
    mixerDragDropInitialized = true;

    const audioList = document.getElementById('audio-list');
    const channelsRoot = document.querySelector('.channels');
    const currentClockBar = document.querySelector('.mixer-main .current-bc-bar');

    if (audioList) {
        audioList.addEventListener('dragstart', (event) => {
            const clockItem = event.target.closest('.broadcast-clock-item');
            if (clockItem) {
                const payload = {
                    type: 'broadcast_clock',
                    clockId: Number(clockItem.dataset.clockId),
                    clockName: clockItem.dataset.clockName || clockItem.textContent.trim()
                };
                draggedBroadcastClock = payload;
                event.dataTransfer.setData('application/json', JSON.stringify(payload));
                event.dataTransfer.setData('text/plain', payload.clockName);
                clockItem.classList.add('dragging');
                return;
            }

            const item = event.target.closest('.audio-item:not(.broadcast-clock-item)');
            if (!item) {
                return;
            }
            if (isBroadcastClockUiLocked()) {
                event.preventDefault();
                return;
            }
            const payload = {
                fileName: item.dataset.fileName,
                folder: item.dataset.folder || currentFolder,
                relativePath: item.dataset.relativePath || ''
            };
            event.dataTransfer.setData('application/json', JSON.stringify(payload));
            event.dataTransfer.setData('text/plain', item.dataset.relativePath || item.dataset.fileName);
            item.classList.add('dragging');
        });

        audioList.addEventListener('dragend', (event) => {
            const item = event.target.closest('.audio-item, .broadcast-clock-item');
            if (item) {
                item.classList.remove('dragging');
            }
            draggedBroadcastClock = null;
        });

        audioList.addEventListener('touchstart', (event) => {
            const item = event.target.closest('.audio-item:not(.broadcast-clock-item)');
            if (!item || isBroadcastClockUiLocked()) {
                return;
            }
            const touch = event.touches[0];
            touchDraggedAudioItem = item;
            item.classList.add('dragging');
            item.dataset.touchStartX = String(touch.clientX);
            item.dataset.touchStartY = String(touch.clientY);
            event.preventDefault();
            event.stopPropagation();
        }, { passive: false });

        audioList.addEventListener('touchmove', (event) => {
            if (!touchDraggedAudioItem) {
                return;
            }
            const item = touchDraggedAudioItem;
            const touch = event.touches[0];
            const startX = parseFloat(item.dataset.touchStartX || '0');
            const startY = parseFloat(item.dataset.touchStartY || '0');
            const deltaX = Math.abs(touch.clientX - startX);
            const deltaY = Math.abs(touch.clientY - startY);
            if (deltaX < 5 && deltaY < 5) {
                return;
            }

            item.style.position = 'fixed';
            item.style.left = `${touch.clientX - 50}px`;
            item.style.top = `${touch.clientY - 10}px`;
            item.style.zIndex = '1000';
            item.style.opacity = '0.7';

            const originalDisplay = item.style.display;
            item.style.display = 'none';
            const elementBelow = document.elementFromPoint(touch.clientX, touch.clientY);
            item.style.display = originalDisplay;

            clearChannelDragOverHighlights();
            const targetChannel = resolveMixerDropTargetChannel(elementBelow);
            if (targetChannel && parseInt(targetChannel.dataset.channel, 10) !== 7) {
                targetChannel.classList.add('drag-over');
            }

            event.preventDefault();
            event.stopPropagation();
        }, { passive: false });

        audioList.addEventListener('touchend', (event) => {
            if (!touchDraggedAudioItem) {
                return;
            }
            const item = touchDraggedAudioItem;
            const touch = event.changedTouches[0];
            const originalDisplay = item.style.display;
            item.style.display = 'none';
            const elementBelow = document.elementFromPoint(touch.clientX, touch.clientY);
            item.style.display = originalDisplay;

            const targetChannel = resolveMixerDropTargetChannel(elementBelow);
            if (targetChannel) {
                const channelIndex = parseInt(targetChannel.dataset.channel, 10);
                if (channelIndex !== 7) {
                    loadLiveAudioPayloadToChannel(channelIndex, {
                        fileName: item.dataset.fileName,
                        folder: item.dataset.folder || currentFolder,
                        relativePath: item.dataset.relativePath || ''
                    });
                }
            }

            resetTouchDraggedAudioItem();
            event.preventDefault();
            event.stopPropagation();
        }, { passive: false });

        audioList.addEventListener('touchcancel', () => {
            resetTouchDraggedAudioItem();
        }, { passive: false });
    }

    if (channelsRoot) {
        channelsRoot.addEventListener('dragover', (event) => {
            if (isBroadcastClockUiLocked() || draggedBroadcastClock) {
                return;
            }
            const channel = event.target.closest('.channel[data-channel]');
            if (!channel) {
                return;
            }
            const channelIndex = parseInt(channel.dataset.channel, 10);
            event.preventDefault();
            if (channelIndex !== 7) {
                channel.classList.add('drag-over');
            }
        });

        channelsRoot.addEventListener('dragleave', (event) => {
            const channel = event.target.closest('.channel[data-channel]');
            if (!channel) {
                return;
            }
            if (!channel.contains(event.relatedTarget)) {
                channel.classList.remove('drag-over');
            }
        });

        channelsRoot.addEventListener('drop', async (event) => {
            const channel = event.target.closest('.channel[data-channel]');
            if (!channel) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            channel.classList.remove('drag-over');
            const channelIndex = parseInt(channel.dataset.channel, 10);
            await handleMixerChannelDrop(channelIndex, event);
        });
    }

    if (currentClockBar) {
        currentClockBar.addEventListener('dragover', (event) => {
            if (!draggedBroadcastClock) {
                return;
            }
            event.preventDefault();
            currentClockBar.classList.add('is-clock-drop-target');
        });

        currentClockBar.addEventListener('dragleave', (event) => {
            if (!currentClockBar.contains(event.relatedTarget)) {
                currentClockBar.classList.remove('is-clock-drop-target');
            }
        });

        currentClockBar.addEventListener('drop', async (event) => {
            const payload = draggedBroadcastClock || getBroadcastClockDragPayload(event);
            currentClockBar.classList.remove('is-clock-drop-target');
            if (!payload) {
                return;
            }
            event.preventDefault();
            selectedClockId = Number(payload.clockId) || null;
            draggedBroadcastClock = null;
            updateCurrentBroadcastClockDisplay({
                id: selectedClockId,
                name: payload.clockName
            });
            if (selectedClockId) {
                await loadBroadcastClockData(selectedClockId);
            }
        });
    }
}

function isBroadcastClockDragPayload(payload) {
    return !!(payload && payload.type === 'broadcast_clock');
}

function getDragPayload(event) {
    let payload = null;
    const jsonData = event.dataTransfer.getData('application/json');
    if (jsonData) {
        try {
            payload = JSON.parse(jsonData);
        } catch (e) {
            payload = null;
        }
    }
    if (isBroadcastClockDragPayload(payload)) {
        return null;
    }
    if (!payload || !payload.fileName) {
        const fileName = event.dataTransfer.getData('text/plain');
        payload = { fileName, folder: currentFolder, relativePath: currentFolder === 'Files' ? fileName : '' };
    }
    if (!payload.folder) {
        payload.folder = currentFolder;
    }
    if (!payload.relativePath) {
        payload.relativePath = payload.folder === 'Files' ? payload.fileName : '';
    }
    return payload;
}

function getBroadcastClockDragPayload(event) {
    if (draggedBroadcastClock) {
        return draggedBroadcastClock;
    }
    const jsonData = event.dataTransfer.getData('application/json');
    if (!jsonData) {
        return null;
    }

    try {
        const payload = JSON.parse(jsonData);
        if (payload && payload.type === 'broadcast_clock' && payload.clockId) {
            return payload;
        }
    } catch (error) {
        return null;
    }

    return null;
}

function shouldSkipWebAudioSetupForChannelLoad(options = {}) {
    return options.skipWebAudioSetup === true;
}

function ensureMixerMasterBus() {
    if (!audioContext || audioContext.state === 'closed') {
        return null;
    }
    if (!mixerMasterGain) {
        mixerMasterGain = audioContext.createGain();
        mixerMasterGain.gain.value = 1;
        mixerLocalMonitorGain = audioContext.createGain();
        mixerLocalMonitorGain.gain.value = 1;
        mixerMasterStreamDestination = audioContext.createMediaStreamDestination();
        mixerMasterGain.connect(mixerMasterStreamDestination);
        mixerLocalMonitorGain.connect(audioContext.destination);
    }
    applyMixerLocalMonitorMasterGain();
    return mixerMasterGain;
}

function isMicMixMinusLocalMonitorEnabled() {
    if (!bcState?.settings || bcState.settings.mic_mix_minus_local_monitor == null || bcState.settings.mic_mix_minus_local_monitor === '') {
        return true;
    }
    return isBroadcastSettingTruthy('mic_mix_minus_local_monitor');
}

function isMicEchoCancellationEnabled() {
    return isBroadcastSettingTruthy('mic_echo_cancellation');
}

function shouldRouteChannelToLocalMonitor(channelIndex) {
    if (channelIndex !== MIC_CHANNEL_INDEX) {
        return true;
    }
    return !isMicMixMinusLocalMonitorEnabled();
}

function applyMixerLocalMonitorMasterGain() {
    if (!mixerLocalMonitorGain) {
        return;
    }
    const muted = isBroadcastSettingTruthy('browser_local_monitor_muted');
    mixerLocalMonitorGain.gain.value = muted ? 0 : 1;
}

function connectGainNodeToMixerMasterBus(gainNode, channelIndex) {
    const programBus = ensureMixerMasterBus();
    if (!programBus || !gainNode) {
        return;
    }
    gainNode.connect(programBus);
    if (shouldRouteChannelToLocalMonitor(channelIndex) && mixerLocalMonitorGain) {
        gainNode.connect(mixerLocalMonitorGain);
    }
}

async function applyMicMixerOutputSettings() {
    applyMixerLocalMonitorMasterGain();
    if (!micOpen) {
        return;
    }
    await restartMicCapture();
}

function setupWebAudioForChannel(channelIndex, options = {}) {
    const channel = channels[channelIndex];
    const audio = channel.audio;
    if (!audioContext || audioContext.state === 'closed' || !audio) {
        return false;
    }
    if (channel.previewDirectAudio) {
        return false;
    }
    if (channel.sourceNode && channel.webAudioMediaElement === audio) {
        return true;
    }
    if (channel.sourceNode && channel.webAudioMediaElement !== audio) {
        teardownChannelWebAudio(channelIndex);
    }
    if (!audio.src) {
        return false;
    }
    if (audioContext.state === 'suspended') {
        audioContext.resume().catch(() => {});
    }

    try {
        channel.sourceNode = audioContext.createMediaElementSource(audio);
        channel.gainNode = audioContext.createGain();
        channel.analyserLeft = audioContext.createAnalyser();
        channel.analyserRight = audioContext.createAnalyser();
        channel.analyserMono = audioContext.createAnalyser();
        channel.analyserLeft.fftSize = 2048;
        channel.analyserRight.fftSize = 2048;
        channel.analyserMono.fftSize = 2048;
        channel.analyserLeft.smoothingTimeConstant = 0.8;
        channel.analyserRight.smoothingTimeConstant = 0.8;
        channel.analyserMono.smoothingTimeConstant = 0.8;

        channel.sourceNode.connect(channel.gainNode);
        connectGainNodeToMixerMasterBus(channel.gainNode, channelIndex);

        const splitter = audioContext.createChannelSplitter(2);
        channel.gainNode.connect(splitter);
        splitter.connect(channel.analyserLeft, 0, 0);
        splitter.connect(channel.analyserRight, 1, 0);
        channel.gainNode.connect(channel.analyserMono);

        channel.webAudioMediaElement = audio;
        updateChannelVolume(channelIndex);
        console.log('Web Audio API setup successful for channel', channelIndex);
        return true;
    } catch (e) {
        if (e && e.name === 'InvalidStateError') {
            if (!options.invalidStateRetried && recreateChannelAudioElementFromCurrentSrc(channelIndex)) {
                return setupWebAudioForChannel(channelIndex, { invalidStateRetried: true });
            }
            console.warn('Web Audio setup failed for channel', channelIndex, e);
            return false;
        }
        console.error('Error setting up Web Audio API:', e);
        teardownChannelWebAudio(channelIndex);
        return false;
    }
}

// Load audio into channel
function loadAudioToChannel(channelIndex, fileName, folder, options = {}) {
    if (isBroadcastClockUiLocked() && !options.allowWhileLocked && !options.studioPreview) {
        return false;
    }
    const channel = channels[channelIndex];
    let audio = channel.audio;
    clearPendingChannelUnload(channelIndex);
    channel.loadSerial += 1;
    const expectedLoadSerial = channel.loadSerial;
    
    // Stop current playback if active
    if (channel.isPlaying && audio) {
        audio.pause();
        channel.isPlaying = false;
    }
    
    // Stop running fade animations for this channel
    // IMPORTANT: Must run before resetFaderToDefault
    stopFade(channelIndex);
    
    teardownChannelWebAudio(channelIndex);
    
    // IMPORTANT: Reload requires a new audio element,
    // because createMediaElementSource can only be called once per element
    if (audio) {
        const newAudio = new Audio();
        attachChannelAudioElementListeners(channelIndex, newAudio);
        audio = newAudio;
        channel.audio = newAudio;
    }
    
    const folderToUse = folder || currentFolder;
    const fileStem = String(fileName ?? '').trim().replace(/\.mp3$/i, '');
    audio.src = appendNoCacheQueryToUrl(`audio/${folderToUse}/${fileStem}.mp3`, expectedLoadSerial);
    audio.load();
    
    channel.fileName = fileStem;
    channel.hasPlayedSinceLoad = false;
    channel.currentTime = 0;
    channel.duration = 0;
    channel.previewDirectAudio = shouldSkipWebAudioSetupForChannelLoad(options);

    // Web Audio API setup for metering (after setting source)
    // Studio preview: no createMediaElementSource — otherwise silent playback after disconnect.
    const isLocalFile = audio.src && audio.src.startsWith('file://');
    const skipWebAudioSetup = channel.previewDirectAudio;

    if (!skipWebAudioSetup && !isLocalFile && audioContext && audioContext.state !== 'closed') {
        scheduleChannelWebAudioSetup(channelIndex, expectedLoadSerial);
    } else if (skipWebAudioSetup) {
        channel.sourceNode = null;
        channel.gainNode = null;
        channel.analyserLeft = null;
        channel.analyserRight = null;
        channel.analyserMono = null;
        channel.webAudioMediaElement = null;
    }

    // Automation path: fader down until real play; studio/preview: default.
    if (options.studioPreview) {
        resetFaderToDefault(channelIndex);
    } else if (options.allowWhileLocked) {
        updateFader(channelIndex, 0);
    } else {
        resetFaderToDefault(channelIndex);
    }

    updateChannelVolume(channelIndex);
    
    // Update status box
    const statusBox = document.getElementById(`status-${channelIndex}`);
    statusBox.className = 'status-box loaded';
    statusBox.textContent = fileStem.length > 20 ? fileStem.substring(0, 17) + '...' : fileStem;
    
    // Reset time display
    updateTimeDisplay(channelIndex);
    return true;
}

function loadAudioPathToChannel(channelIndex, relativePath, displayName, options = {}) {
    if (isBroadcastClockUiLocked() && !options.allowWhileLocked && !options.studioPreview) {
        return false;
    }
    const normalizedPath = String(relativePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalizedPath) {
        return false;
    }

    const channel = channels[channelIndex];
    let audio = channel.audio;
    clearPendingChannelUnload(channelIndex);
    channel.loadSerial += 1;
    const expectedLoadSerial = channel.loadSerial;

    if (channel.isPlaying && audio) {
        audio.pause();
        channel.isPlaying = false;
    }

    stopFade(channelIndex);
    teardownChannelWebAudio(channelIndex);

    if (audio) {
        const newAudio = new Audio();
        attachChannelAudioElementListeners(channelIndex, newAudio);
        audio = newAudio;
        channel.audio = newAudio;
    }

    const audioPath = resolveBroadcastClockFileAudioPath(normalizedPath);
    if (!audioPath) {
        return false;
    }
    audio.src = appendNoCacheQueryToUrl(audioPath, expectedLoadSerial);
    audio.load();
    channel.fileName = displayName || normalizedPath.split('/').pop().replace(/\.mp3$/i, '');
    channel.hasPlayedSinceLoad = false;
    channel.currentTime = 0;
    channel.duration = 0;
    channel.previewDirectAudio = shouldSkipWebAudioSetupForChannelLoad(options);

    if (!channel.previewDirectAudio && audioContext && audioContext.state !== 'closed') {
        scheduleChannelWebAudioSetup(channelIndex, expectedLoadSerial);
    } else if (channel.previewDirectAudio) {
        channel.sourceNode = null;
        channel.gainNode = null;
        channel.analyserLeft = null;
        channel.analyserRight = null;
        channel.analyserMono = null;
        channel.webAudioMediaElement = null;
    }

    if (options.studioPreview) {
        resetFaderToDefault(channelIndex);
    } else if (options.allowWhileLocked) {
        updateFader(channelIndex, 0);
    } else {
        resetFaderToDefault(channelIndex);
    }
    updateChannelVolume(channelIndex);

    const statusBox = document.getElementById(`status-${channelIndex}`);
    if (statusBox) {
        statusBox.className = 'status-box loaded';
        statusBox.textContent = channel.fileName.length > 20 ? channel.fileName.substring(0, 17) + '...' : channel.fileName;
    }
    updateTimeDisplay(channelIndex);
    return true;
}

// Reset channel to start (track to beginning)
function resetChannelToStart(channelIndex) {
    const channel = channels[channelIndex];
    if (channel.audio && channel.fileName) {
        channel.audio.currentTime = 0;
        channel.currentTime = 0;
        updateTimeDisplay(channelIndex);
    }
}

// Toggle play/pause
function togglePlay(channelIndex) {
    if (isBroadcastClockUiLocked()) {
        return;
    }
    if (channelIndex === 7) {
        // Microphone channel
        toggleMicrophone();
        return;
    }
    
    const channel = channels[channelIndex];
    const audio = channel.audio;
    const statusBox = document.getElementById(`status-${channelIndex}`);
    
    if (!channel.fileName) {
        return; // No file loaded
    }
    
    // Ensure audio context is active
    if (audioContext && audioContext.state === 'suspended') {
        audioContext.resume();
    }
    
    if (channel.isPlaying && !audio.paused) {
        // Pause
        audio.pause();
        channel.isPlaying = false;
        statusBox.className = 'status-box loaded';
        statusBox.textContent = channel.fileName.length > 20 ? channel.fileName.substring(0, 17) + '...' : channel.fileName;
        updateLevelMeters();
    } else {
        // Play
        // Ensure audio context is active
        const playAudio = async () => {
            try {
                primeMixerAudioUserGesture();
                if (audioContext && audioContext.state === 'suspended') {
                    await audioContext.resume();
                }
                await ensureChannelWebAudioGraph(channelIndex);
                const liveChannel = channels[channelIndex];
                const liveAudio = liveChannel.audio;
                await liveAudio.play();
                liveChannel.isPlaying = true;
                liveChannel.hasPlayedSinceLoad = true;
                statusBox.className = 'status-box playing';
                updateLevelMeters();
                handleCdNowPlayingPlay(channelIndex);
            } catch (err) {
                console.error('Error during playback:', err);
                channels[channelIndex].isPlaying = false;
            }
        };
        
        playAudio();
    }
}

// Stop channel
function stopChannel(channelIndex) {
    if (channelIndex === 7) {
        stopMicCapture();
        return;
    }

    const channel = channels[channelIndex];
    const audio = channel.audio;
    const statusBox = document.getElementById(`status-${channelIndex}`);
    
    audio.pause();
    audio.currentTime = 0;
    channel.isPlaying = false;
    channel.currentTime = 0;
    
    if (channel.fileName) {
        statusBox.className = 'status-box loaded';
        statusBox.textContent = channel.fileName.length > 20 ? channel.fileName.substring(0, 17) + '...' : channel.fileName;
    } else {
        statusBox.className = 'status-box empty';
        statusBox.textContent = '';
    }
    
    updateTimeDisplay(channelIndex);
    handleCdNowPlayingPlaybackChanged(channelIndex);
}

function unloadChannel(channelIndex, options = {}) {
    const channel = channels[channelIndex];
    const leaveFaderAtZero = Boolean(options.leaveFaderAtZero);
    clearPendingChannelUnload(channelIndex);
    const audio = channel.audio;

    stopFade(channelIndex);
    teardownChannelWebAudio(channelIndex);

    if (audio) {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
    }

    channel.isPlaying = false;
    channel.currentTime = 0;
    channel.duration = 0;
    channel.fileName = null;
    channel.hasPlayedSinceLoad = false;
    channel.mediaSelection = null;
    channel.mediaKind = null;
    channel.mediaPath = null;
    channel.fadeSetting = null;
    channel.previewDirectAudio = false;

    const statusBox = document.getElementById(`status-${channelIndex}`);
    if (statusBox) {
        statusBox.className = 'status-box empty';
        statusBox.textContent = '';
    }

    const currentTimeEl = document.getElementById(`time-current-${channelIndex}`);
    const remainingTimeEl = document.getElementById(`time-remaining-${channelIndex}`);
    if (currentTimeEl) {
        currentTimeEl.textContent = '00:00:00';
    }
    if (remainingTimeEl) {
        remainingTimeEl.textContent = '00:00:00';
    }

    if (leaveFaderAtZero) {
        updateFader(channelIndex, 0);
    } else {
        resetFaderToDefault(channelIndex);
    }
    updateLevelMeters();
}

async function startChannelPlayback(channelIndex) {
    if (channelIndex === 7) {
        return false;
    }

    const channel = channels[channelIndex];
    if (!channel.audio || !channel.fileName) {
        return false;
    }
    if (channel.audio.error) {
        return false;
    }
    if (!(await verifyBroadcastChannelMediaLoaded(channelIndex, 3000))) {
        return false;
    }

    const audio = channel.audio;
    const statusBox = document.getElementById(`status-${channelIndex}`);
    let playingRampHandler = null;
    const shouldLogAutomatedMusicPlayback = (
        isLiveBroadcastAutomatedMusicPlaybackContext()
        && !channelHasStartedPlayback(channelIndex)
        && isBroadcastMusicChannel(channelIndex)
    );

    try {
        let broadcastRampApplied = false;
        const useAutomatedChannelPlayback = isBroadcastAutomatedChannelPlaybackActive();
        const totpHandoff = broadcastPlayer.totpHandoff;
        const deferTotpIncomingRamp = Boolean(
            totpHandoff?.deferIncomingAutomatedRamp
            && channelIndex !== totpHandoff.outgoingChannelIndex
            && broadcastPlayer.activeEntry?.channelIndex === channelIndex
        );
        if (useAutomatedChannelPlayback && !deferTotpIncomingRamp) {
            await waitForBroadcastChannelAudioReady(audio);
            resetFaderToDefault(channelIndex);
        } else if (useAutomatedChannelPlayback && deferTotpIncomingRamp) {
            await waitForBroadcastChannelAudioReady(audio);
            updateChannelVolume(channelIndex);
        }
        if (audioContext && audioContext.state === 'suspended') {
            await audioContext.resume();
        }
        await ensureChannelWebAudioGraph(channelIndex);

        if (useAutomatedChannelPlayback && channel.gainNode && !deferTotpIncomingRamp) {
            broadcastPrimeSilentGain(channelIndex);
            playingRampHandler = () => {
                if (broadcastRampApplied) {
                    return;
                }
                broadcastRampApplied = true;
                rampBroadcastPlaybackGain(channelIndex);
            };
            audio.addEventListener('playing', playingRampHandler, { once: true });
        }

        await audio.play();
        channel.isPlaying = true;
        channel.hasPlayedSinceLoad = true;

        if (useAutomatedChannelPlayback && channel.gainNode && !deferTotpIncomingRamp) {
            Promise.resolve().then(() => {
                if (!broadcastRampApplied) {
                    broadcastRampApplied = true;
                    rampBroadcastPlaybackGain(channelIndex);
                }
            });
        }

        if (statusBox) {
            statusBox.className = 'status-box playing';
        }
        updateLevelMeters();
        if (shouldLogAutomatedMusicPlayback) {
            logAutomatedMusicPlayback(channel.fileName);
        }
        handleCdNowPlayingPlay(channelIndex);
        return true;
    } catch (error) {
        if (playingRampHandler) {
            audio.removeEventListener('playing', playingRampHandler);
        }
        console.error('Error starting channel:', error);
        channel.isPlaying = false;
        return false;
    }
}

// Update time display
function updateTimeDisplay(channelIndex) {
    const channel = channels[channelIndex];
    const currentTimeEl = document.getElementById(`time-current-${channelIndex}`);
    const remainingTimeEl = document.getElementById(`time-remaining-${channelIndex}`);
    
    const current = formatTime(channel.currentTime);
    const duration = channel.duration || 0;
    const remaining = formatTime(Math.max(0, duration - channel.currentTime));
    
    currentTimeEl.textContent = current;
    remainingTimeEl.textContent = remaining;
}

// Zeit formatieren
function formatTime(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function getCurrentSystemDate() {
    return new Date(Date.now() + serverClockOffsetMs);
}

async function syncSystemClockFromServer() {
    if (serverClockSyncInFlight) {
        return serverClockSyncInFlight;
    }

    serverClockSyncInFlight = (async () => {
        try {
            const requestStartedAt = Date.now();
            const response = await fetch(`current-time.php?_=${requestStartedAt}`, { cache: 'no-store' });
            if (!response.ok) {
                return;
            }
            const data = await response.json();
            const requestFinishedAt = Date.now();
            const midpointMs = requestStartedAt + ((requestFinishedAt - requestStartedAt) / 2);
            const serverNowMs = Number(data?.timestamp_ms);
            if (Number.isFinite(serverNowMs)) {
                serverClockOffsetMs = serverNowMs - midpointMs;
            }
        } catch (error) {
            console.warn('Could not sync system time from server.', error);
        } finally {
            serverClockSyncInFlight = null;
        }
    })();

    return serverClockSyncInFlight;
}

// Toggle microphone
async function toggleMicrophone() {
    if (micOpen) {
        stopMicCapture();
        return;
    }
    await startMicCapture();
}

function initializeMicInput() {
    const select = document.getElementById('mic-input-device');
    if (!select) {
        return;
    }

    select.addEventListener('change', () => {
        micSelectedDeviceId = select.value || '';
        if (micOpen) {
            void restartMicCapture();
        }
    });

    void refreshMicInputDeviceList();

    if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
        navigator.mediaDevices.addEventListener('devicechange', () => {
            void refreshMicInputDeviceList();
        });
    } else if (navigator.mediaDevices) {
        navigator.mediaDevices.ondevicechange = () => {
            void refreshMicInputDeviceList();
        };
    }
}

async function refreshMicInputDeviceList() {
    const select = document.getElementById('mic-input-device');
    if (!select || !navigator.mediaDevices?.enumerateDevices) {
        return;
    }

    let inputs = (await navigator.mediaDevices.enumerateDevices())
        .filter((device) => device.kind === 'audioinput')
        .filter((device) => !isLikelyLoopbackInputDevice(device));

    if (inputs.length > 0 && inputs.every((device) => !device.label)) {
        try {
            const tempStream = await navigator.mediaDevices.getUserMedia({
                audio: getMicAudioTrackConstraints()
            });
            tempStream.getTracks().forEach((track) => track.stop());
            inputs = (await navigator.mediaDevices.enumerateDevices())
                .filter((device) => device.kind === 'audioinput')
                .filter((device) => !isLikelyLoopbackInputDevice(device));
        } catch (error) {
            console.warn('Microphone permission for device list not granted:', error);
        }
    }

    const previousSelection = select.value || micSelectedDeviceId || '';
    select.innerHTML = '';

    const defaultOption = document.createElement('option');
    defaultOption.value = '';
    defaultOption.textContent = inputs.length ? 'Default input' : 'No input found';
    select.appendChild(defaultOption);

    inputs.forEach((device, index) => {
        const option = document.createElement('option');
        option.value = device.deviceId;
        option.textContent = device.label || `Audio input ${index + 1}`;
        select.appendChild(option);
    });

    if (previousSelection && inputs.some((device) => device.deviceId === previousSelection)) {
        select.value = previousSelection;
    } else {
        select.value = '';
    }
    micSelectedDeviceId = select.value || '';
}

function getMicAudioTrackConstraints() {
    const useEchoCancellation = isMicEchoCancellationEnabled();
    const constraints = {
        echoCancellation: useEchoCancellation,
        noiseSuppression: useEchoCancellation,
        autoGainControl: false,
        channelCount: 1
    };
    if (audioContext?.sampleRate) {
        constraints.sampleRate = audioContext.sampleRate;
    }
    if (micSelectedDeviceId) {
        constraints.deviceId = { exact: micSelectedDeviceId };
    }
    return constraints;
}

function getMicAudioConstraints() {
    return { audio: getMicAudioTrackConstraints() };
}

function isLikelyLoopbackInputDevice(device) {
    const label = (device.label || '').toLowerCase();
    if (!label) {
        return false;
    }
    const loopbackPatterns = [
        'stereo mix',
        'stereomix',
        'what u hear',
        'was sie horen',
        'what they hear',
        'wave out mix',
        'wave out',
        'loopback',
        'software input',
        'monitor of',
        'virtual cable',
        'cable output',
        'vb-audio',
        'device copy',
        'geratekopie',
        'output (',
        'lautsprecher (',
        'speakers ('
    ];
    return loopbackPatterns.some((pattern) => label.includes(pattern));
}

function silenceMicAudioElement() {
    const audio = channels[MIC_CHANNEL_INDEX]?.audio;
    if (!audio) {
        return;
    }
    audio.pause();
    audio.muted = true;
    audio.volume = 0;
    audio.srcObject = null;
    audio.removeAttribute('src');
    try {
        audio.load();
    } catch (error) {
        // ignore
    }
}

async function ensurePlaybackContinuesAfterMicStart() {
    if (audioContext && audioContext.state === 'suspended') {
        try {
            await audioContext.resume();
        } catch (error) {
            console.warn('AudioContext could not resume after microphone start:', error);
        }
    }

    for (let i = 0; i < 7; i++) {
        const channel = channels[i];
        updateChannelVolume(i);
        if (!channel.isPlaying || !channel.audio || !channel.fileName) {
            continue;
        }
        if (channel.audio.paused) {
            try {
                await channel.audio.play();
            } catch (error) {
                console.warn(`Playback on channel ${i} could not resume:`, error);
            }
        }
    }
}

function teardownMicWebAudioNodes(channelIndex, options = {}) {
    const channel = channels[channelIndex];
    const nodes = [
        channel.sourceNode,
        channel.gainNode,
        channel.analyserLeft,
        channel.analyserRight,
        channel.analyserMono
    ];

    nodes.forEach((node) => {
        if (!node) {
            return;
        }
        try {
            node.disconnect();
        } catch (error) {
            // ignore
        }
    });

    channel.sourceNode = null;
    channel.gainNode = null;
    channel.analyserLeft = null;
    channel.analyserRight = null;
    channel.analyserMono = null;

    if (!options.keepStream && channel.mediaStream) {
        channel.mediaStream.getTracks().forEach((track) => track.stop());
        channel.mediaStream = null;
    }
}

function setupWebAudioForMic(channelIndex = MIC_CHANNEL_INDEX) {
    const channel = channels[channelIndex];
    if (!audioContext || audioContext.state === 'closed' || !channel.mediaStream) {
        return false;
    }

    ensureMixerMasterBus();

    if (audioContext.state === 'suspended') {
        audioContext.resume().catch(() => {});
    }

    teardownMicWebAudioNodes(channelIndex, { keepStream: true });
    silenceMicAudioElement();

    try {
        // Input -> fader gain -> master mix bus only (local output + getMasterMixStream()).
        channel.sourceNode = audioContext.createMediaStreamSource(channel.mediaStream);
        channel.gainNode = audioContext.createGain();
        channel.analyserLeft = audioContext.createAnalyser();
        channel.analyserRight = audioContext.createAnalyser();
        channel.analyserMono = audioContext.createAnalyser();
        channel.analyserLeft.fftSize = 2048;
        channel.analyserRight.fftSize = 2048;
        channel.analyserMono.fftSize = 2048;
        channel.analyserLeft.smoothingTimeConstant = 0.8;
        channel.analyserRight.smoothingTimeConstant = 0.8;
        channel.analyserMono.smoothingTimeConstant = 0.8;

        channel.sourceNode.connect(channel.gainNode);

        const splitter = audioContext.createChannelSplitter(2);
        channel.gainNode.connect(splitter);
        splitter.connect(channel.analyserLeft, 0, 0);
        splitter.connect(channel.analyserRight, 1, 0);
        channel.gainNode.connect(channel.analyserMono);
        connectGainNodeToMixerMasterBus(channel.gainNode, channelIndex);

        channel.mediaKind = 'mic';
        updateChannelVolume(channelIndex);
        return true;
    } catch (error) {
        console.error('Error setting up microphone input:', error);
        teardownMicWebAudioNodes(channelIndex);
        return false;
    }
}

function updateMicStatusUI(isOpen, errorMessage = '') {
    const micChannel = document.querySelector('.mic-channel');
    const statusBox = document.getElementById('status-7');
    const statusText = document.getElementById('mic-status-text');
    if (!micChannel || !statusBox || !statusText) {
        return;
    }

    if (isOpen) {
        micChannel.classList.add('mic-open');
        statusBox.style.backgroundColor = '#8B0000';
        statusText.textContent = 'Microphone is on — level via fader';
        return;
    }

    micChannel.classList.remove('mic-open');
    statusBox.style.backgroundColor = '#0000FF';
    statusText.textContent = errorMessage || 'Microphone is off';
}

async function startMicCapture() {
    if (!navigator.mediaDevices?.getUserMedia) {
        updateMicStatusUI(false, 'Input not supported');
        return false;
    }

    ensureMixerMasterBus();

    const select = document.getElementById('mic-input-device');
    if (select) {
        micSelectedDeviceId = select.value || '';
    }

    try {
        if (audioContext && audioContext.state === 'suspended') {
            await audioContext.resume();
        }

        teardownMicWebAudioNodes(MIC_CHANNEL_INDEX);

        const stream = await navigator.mediaDevices.getUserMedia(getMicAudioConstraints());
        channels[MIC_CHANNEL_INDEX].mediaStream = stream;

        if (!setupWebAudioForMic(MIC_CHANNEL_INDEX)) {
            stream.getTracks().forEach((track) => track.stop());
            channels[MIC_CHANNEL_INDEX].mediaStream = null;
            updateMicStatusUI(false, 'Could not open input');
            return false;
        }

        channels[MIC_CHANNEL_INDEX].isPlaying = true;
        micOpen = true;
        updateMicStatusUI(true);
        updateChannelVolume(MIC_CHANNEL_INDEX);
        await ensurePlaybackContinuesAfterMicStart();
        await refreshMicInputDeviceList();
        updateLevelMeters();
        return true;
    } catch (error) {
        console.error('Could not start microphone input:', error);
        teardownMicWebAudioNodes(MIC_CHANNEL_INDEX);
        channels[MIC_CHANNEL_INDEX].isPlaying = false;
        micOpen = false;
        updateMicStatusUI(false, 'Input denied');
        return false;
    }
}

async function restartMicCapture() {
    if (!micOpen) {
        return false;
    }
    return startMicCapture();
}

function stopMicCapture() {
    micOpen = false;
    channels[MIC_CHANNEL_INDEX].isPlaying = false;
    channels[MIC_CHANNEL_INDEX].mediaKind = null;

    const micGainNode = channels[MIC_CHANNEL_INDEX].gainNode;
    if (micGainNode) {
        micGainNode.gain.value = 0;
    }

    teardownMicWebAudioNodes(MIC_CHANNEL_INDEX);
    silenceMicAudioElement();
    updateMicStatusUI(false);
    updateLevelMeters();
}

// Tastatur-Shortcuts
function initializeKeyboard() {
    document.addEventListener('keydown', (e) => {
        // Shift+function key: reset track to start
        if (e.shiftKey) {
            if (e.key === 'F1') {
                e.preventDefault();
                resetChannelToStart(0);
            } else if (e.key === 'F2') {
                e.preventDefault();
                resetChannelToStart(1);
            } else if (e.key === 'F3') {
                e.preventDefault();
                resetChannelToStart(2);
            } else if (e.key === 'F4') {
                e.preventDefault();
                resetChannelToStart(3);
            } else if (e.key === 'F5') {
                e.preventDefault();
                resetChannelToStart(4);
            } else if (e.key === 'F6') {
                e.preventDefault();
                resetChannelToStart(5);
            } else if (e.key === 'F7') {
                e.preventDefault();
                resetChannelToStart(6);
            }
            return;
        }
        
        // F1-F8 keys (without Shift)
        if (e.key === 'F1') {
            e.preventDefault();
            togglePlay(0);
        } else if (e.key === 'F2') {
            e.preventDefault();
            togglePlay(1);
        } else if (e.key === 'F3') {
            e.preventDefault();
            togglePlay(2);
        } else if (e.key === 'F4') {
            e.preventDefault();
            togglePlay(3);
        } else if (e.key === 'F5') {
            e.preventDefault();
            togglePlay(4);
        } else if (e.key === 'F6') {
            e.preventDefault();
            togglePlay(5);
        } else if (e.key === 'F7') {
            e.preventDefault();
            togglePlay(6);
        } else if (e.key === 'F8') {
            e.preventDefault();
            toggleMicrophone();
        }
    });
}

// Update clock display
function initializeClock() {
    const clock = document.getElementById('clock');
    if (!clock) {
        return;
    }

    let timerId = null;
    let intervalId = null;

    function updateClock() {
        const now = getCurrentSystemDate();
        const time = formatTime(now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds());
        clock.textContent = time;
    }

    function scheduleNextTick() {
        if (timerId) {
            window.clearTimeout(timerId);
        }
        const now = getCurrentSystemDate();
        const delay = 1000 - now.getMilliseconds();
        timerId = window.setTimeout(() => {
            updateClock();
            scheduleNextTick();
        }, Math.max(50, delay));
    }

    const syncClockImmediately = async () => {
        await syncSystemClockFromServer();
        await syncCurrentBroadcastClockSelection();
        updateClock();
        scheduleNextTick();
    };

    syncClockImmediately().catch(() => {});
    intervalId = window.setInterval(updateClock, 250);
    if (serverClockSyncIntervalId) {
        window.clearInterval(serverClockSyncIntervalId);
    }
    serverClockSyncIntervalId = window.setInterval(() => {
        syncSystemClockFromServer().catch(() => {});
    }, 1000);
    window.addEventListener('focus', () => {
        syncClockImmediately().catch(() => {});
    });
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
            syncClockImmediately().catch(() => {});
        }
    });
}

// Initialize level display
function initializeLevelMeters() {
    updateLevelMeters();
}

// Update level display
function updateLevelMeters() {
    let peakLevelLeft = -60;
    let peakLevelRight = -60;
    const mixerMeterPeakScale = getMixerMeterDisplayPeakScale();

    // Check Web Audio API and analyser nodes exist
    let hasAnalyserNodes = false;
    for (let i = 0; i < 8; i++) {
        if (channels[i].analyserLeft && channels[i].analyserRight) {
            hasAnalyserNodes = true;
            break;
        }
    }
    
    // When no analyser nodes (e.g. file://), use calculated values
    if (!audioContext || audioContext.state === 'closed' || !hasAnalyserNodes) {
        // Fallback: compute from theoretical volumes
        let maxLevelLeft = 0;
        let maxLevelRight = 0;
        
        for (let i = 0; i < 7; i++) {
            if (channels[i].audio && channels[i].fileName && channels[i].isPlaying && !channels[i].audio.paused) {
                const faderVolume = channels[i].volume || 0;
                const cueMultiplier = (channels[i].cueVolume || 80) / 100;
                const finalVolume = faderVolume * cueMultiplier * mixerMeterPeakScale;
                maxLevelLeft = Math.max(maxLevelLeft, finalVolume);
                maxLevelRight = Math.max(maxLevelRight, finalVolume);
            }
        }

        if (micOpen && channels[MIC_CHANNEL_INDEX].mediaStream && channels[MIC_CHANNEL_INDEX].gainNode) {
            const micVolume = getMicMixOutputGain() * mixerMeterPeakScale;
            maxLevelLeft = Math.max(maxLevelLeft, micVolume);
            maxLevelRight = Math.max(maxLevelRight, micVolume);
        }
        
        // Convert to dB
        if (maxLevelLeft > 0.001) {
            peakLevelLeft = Math.max(-60, 20 * Math.log10(Math.min(1.0, maxLevelLeft)));
        }
        if (maxLevelRight > 0.001) {
            peakLevelRight = Math.max(-60, 20 * Math.log10(Math.min(1.0, maxLevelRight)));
        }
        
        updateMeterLEDs('meter-left', peakLevelLeft);
        updateMeterLEDs('meter-right', peakLevelRight);
        return;
    }
    
    // Use Web Audio API analyser nodes for actual levels
    let maxPeakLeft = 0;
    let maxPeakRight = 0;
    
    // Iterate all 7 audio channels
    for (let i = 0; i < 7; i++) {
        if (channels[i].audio && channels[i].fileName && channels[i].isPlaying && !channels[i].audio.paused) {
            if (channels[i].analyserLeft && channels[i].analyserRight) {
                // Use getByteTimeDomainData for peak detection
                const timeDataLeft = new Uint8Array(channels[i].analyserLeft.fftSize);
                const timeDataRight = new Uint8Array(channels[i].analyserRight.fftSize);
                channels[i].analyserLeft.getByteTimeDomainData(timeDataLeft);
                channels[i].analyserRight.getByteTimeDomainData(timeDataRight);
                
                // Find peak amplitude
                let peakLeft = 0;
                let peakRight = 0;
                
                for (let j = 0; j < timeDataLeft.length; j++) {
                    const leftAmplitude = Math.abs(timeDataLeft[j] - 128);
                    const rightAmplitude = Math.abs(timeDataRight[j] - 128);
                    peakLeft = Math.max(peakLeft, leftAmplitude);
                    peakRight = Math.max(peakRight, rightAmplitude);
                }
                
                // Convert to linear value (0-1)
                const normalizedLeft = (peakLeft / 128) * mixerMeterPeakScale;
                const normalizedRight = (peakRight / 128) * mixerMeterPeakScale;

                maxPeakLeft = Math.max(maxPeakLeft, normalizedLeft);
                maxPeakRight = Math.max(maxPeakRight, normalizedRight);
            }

            if (channels[i].analyserMono) {
                const timeDataMono = new Uint8Array(channels[i].analyserMono.fftSize);
                channels[i].analyserMono.getByteTimeDomainData(timeDataMono);
                let peakMono = 0;
                for (let j = 0; j < timeDataMono.length; j++) {
                    const amplitude = Math.abs(timeDataMono[j] - 128);
                    peakMono = Math.max(peakMono, amplitude);
                }
                const normalizedMono = (peakMono / 128) * mixerMeterPeakScale;
                maxPeakLeft = Math.max(maxPeakLeft, normalizedMono);
                maxPeakRight = Math.max(maxPeakRight, normalizedMono);
            }
        }
    }
    
    // Add microphone level (if active)
    if (isMicInputActive() && channels[MIC_CHANNEL_INDEX].analyserLeft && channels[MIC_CHANNEL_INDEX].analyserRight) {
        const timeDataLeft = new Uint8Array(channels[MIC_CHANNEL_INDEX].analyserLeft.fftSize);
        const timeDataRight = new Uint8Array(channels[MIC_CHANNEL_INDEX].analyserRight.fftSize);
        channels[MIC_CHANNEL_INDEX].analyserLeft.getByteTimeDomainData(timeDataLeft);
        channels[MIC_CHANNEL_INDEX].analyserRight.getByteTimeDomainData(timeDataRight);
        
        let peakLeft = 0;
        let peakRight = 0;
        
        for (let j = 0; j < timeDataLeft.length; j++) {
            const leftAmplitude = Math.abs(timeDataLeft[j] - 128);
            const rightAmplitude = Math.abs(timeDataRight[j] - 128);
            peakLeft = Math.max(peakLeft, leftAmplitude);
            peakRight = Math.max(peakRight, rightAmplitude);
        }
        
        const normalizedLeft = (peakLeft / 128) * mixerMeterPeakScale;
        const normalizedRight = (peakRight / 128) * mixerMeterPeakScale;
        maxPeakLeft = Math.max(maxPeakLeft, normalizedLeft);
        maxPeakRight = Math.max(maxPeakRight, normalizedRight);
    }
    
    // Convert to dB (-60 dB to 0 dB)
    if (maxPeakLeft > 0.001) {
        peakLevelLeft = Math.max(-60, 20 * Math.log10(Math.min(1.0, maxPeakLeft)));
    }
    
    if (maxPeakRight > 0.001) {
        peakLevelRight = Math.max(-60, 20 * Math.log10(Math.min(1.0, maxPeakRight)));
    }
    
    // Update LED segments with actual dB level
    updateMeterLEDs('meter-left', peakLevelLeft);
    updateMeterLEDs('meter-right', peakLevelRight);
}

// Update LED segments for one meter
function updateMeterLEDs(meterId, db) {
    // db: dB level from -60 to 0
    // Scale: 1 segment = 3 dB (even)
    // - Red range (6 LEDs, level 14-19): -18 dB to 0 dB 
    // - Yellow range (2 LEDs, level 12-13): -24 dB to -18 dB
    // - Green range (12 LEDs, level 0-11): -60 dB to -24 dB
    // 20 LEDs total: 0-11 (12 green), 12-13 (2 yellow), 14-19 (6 red)
    
    // Clamp dB to -60 to 0
    db = Math.max(-60, Math.min(0, db));
    
    // Even scale: 1 segment = 3 dB exactly
    // Compute: db - (-60) = offset from -60 dB
    const dbFromMin = db - (-60); // 0 to 60 dB
    // Convert to LED count: 1 LED = 3 dB exactly
    // At -60 dB: 0 LEDs, at -57 dB: 1 LED, at -54 dB: 2 LEDs, etc.
    // Bei 0 dB: 60/3 = 20 LEDs
    let ledCount = Math.floor(dbFromMin / 3); // 0 to 20
    // Clamp to 20 LEDs (0-19 = 20 LEDs total)
    ledCount = Math.max(0, Math.min(19, ledCount)); // 0-19 (20 LEDs total)
    
    const meterColumn = document.getElementById(meterId);
    const leds = meterColumn.querySelectorAll('.led-led');
    
    leds.forEach((led) => {
        const levelIndex = parseInt(led.dataset.level);
        // Activate LEDs bottom to top (0 = bottom, 19 = top)
        if (levelIndex <= ledCount) {
            led.classList.add('active');
        } else {
            led.classList.remove('active');
        }
    });
}

// Update level display regularly
setInterval(updateLevelMeters, 50);

// ============================================
// CONTROL BUTTONS AND MUSIC SCAN
// ============================================

// Initialize control buttons
function initializeControlButtons() {
    const musicscanBtn = document.getElementById('btn-musicscan');
    const playlistBtn = document.getElementById('btn-playlist');
    const broadcastClockBtn = document.getElementById('btn-broadcast-clock');
    const currentBcPlayBtn = document.getElementById('btn-current-bc-play');
    const currentBcDeleteLastPlayedBtn = document.getElementById('btn-current-bc-delete-last-played');
    const currentBcStopBtn = document.getElementById('btn-current-bc-stop');
    const musicscanOverlay = document.getElementById('musicscan-overlay');
    const deleteMissingOverlay = document.getElementById('delete-missing-overlay');
    const aboutCastaroOverlay = document.getElementById('about-castaro-overlay');
    const broadcastClockOverlay = document.getElementById('broadcast-clock-overlay');
    const startScanBtn = document.getElementById('btn-start-scan');
    const closeScanBtn = document.getElementById('musicscan-close');
    const broadcastClockClose = document.getElementById('broadcast-clock-close');
    const selectionInputs = getSelectionInputs();
    setOverlayVisible(musicscanOverlay, false);
    setOverlayVisible(deleteMissingOverlay, false);
    setOverlayVisible(aboutCastaroOverlay, false);
    if (broadcastClockOverlay) {
        broadcastClockOverlay.setAttribute('aria-hidden', 'true');
        broadcastClockOverlay.style.display = 'none';
    }
    
    // Music scan button
    if (musicscanBtn) {
        musicscanBtn.addEventListener('click', () => {
            setOverlayVisible(musicscanOverlay, true);
            updateScanStats();
            const selection = getScanSelection();
            maybePromptDeleteMissing(selection);
        });
    }
    
    // Overlay is modal — close only when scan not running
    if (musicscanOverlay) {
        musicscanOverlay.addEventListener('click', (e) => {
            // Close only when scan not running and click outside content
            const overlayContent = musicscanOverlay.querySelector('.overlay-content');
            const stopBtn = document.getElementById('btn-stop-scan');
            const isScanning = stopBtn && stopBtn.style.display !== 'none';
            
            if (e.target === musicscanOverlay && !isScanning && overlayContent && !overlayContent.contains(e.target)) {
                setOverlayVisible(musicscanOverlay, false);
            }
        });
    }

    if (closeScanBtn) {
        closeScanBtn.addEventListener('click', () => {
            const stopBtn = document.getElementById('btn-stop-scan');
            const isScanning = stopBtn && stopBtn.style.display !== 'none';
            if (!isScanning) {
                setOverlayVisible(musicscanOverlay, false);
            }
        });
    }

    const deleteMissingClose = document.getElementById('delete-missing-close');
    const deleteMissingYes = document.getElementById('delete-missing-yes');
    const deleteMissingNo = document.getElementById('delete-missing-no');
    const aboutCastaroOpen = document.getElementById('bc-about-open');
    const aboutCastaroClose = document.getElementById('about-castaro-close');
    const aboutCastaroOk = document.getElementById('about-castaro-ok');
    if (deleteMissingClose) {
        deleteMissingClose.addEventListener('click', () => {
            setOverlayVisible(deleteMissingOverlay, false);
        });
    }
    if (deleteMissingNo) {
        deleteMissingNo.addEventListener('click', () => {
            setOverlayVisible(deleteMissingOverlay, false);
        });
    }
    if (deleteMissingYes) {
        deleteMissingYes.addEventListener('click', async () => {
            if (!pendingDeleteSelection) {
                setOverlayVisible(deleteMissingOverlay, false);
                return;
            }
            await deleteMissingAudio(pendingDeleteSelection);
            setOverlayVisible(deleteMissingOverlay, false);
            updateScanStats(pendingDeleteSelection.value);
        });
    }

    if (aboutCastaroOpen) {
        aboutCastaroOpen.addEventListener('click', openAboutCastaroOverlay);
    }
    if (aboutCastaroClose) {
        aboutCastaroClose.addEventListener('click', closeAboutCastaroOverlay);
    }
    if (aboutCastaroOk) {
        aboutCastaroOk.addEventListener('click', closeAboutCastaroOverlay);
    }
    
    // Start Scan Button
    if (startScanBtn) {
        startScanBtn.addEventListener('click', async () => {
            const selection = getScanSelection();
            await startMusicScan();
        });
    }

    if (selectionInputs.length > 0) {
        selectionInputs.forEach((input) => {
            input.addEventListener('change', () => {
                const value = getCheckedSelectionValue();
                if (value) {
                    lastScanSelection = value;
                }
                updateScanStats(value || undefined);
                if (value) {
                    const selection = getScanSelection(value);
                    maybePromptDeleteMissing(selection);
                }
            });
        });
    }
    
    // Stop Scan Button
    const stopScanBtn = document.getElementById('btn-stop-scan');
    if (stopScanBtn) {
        stopScanBtn.addEventListener('click', () => {
            stopMusicScan();
        });
    }
    
    // Playlist and broadcast clock buttons (not implemented yet)
    if (playlistBtn) {
        playlistBtn.addEventListener('click', () => {
            alert('Playlist feature not implemented yet');
        });
    }
    
    if (broadcastClockBtn) {
        broadcastClockBtn.addEventListener('click', () => {
            openBroadcastClockEditor();
        });
    }

    if (broadcastClockClose) {
        broadcastClockClose.addEventListener('click', () => {
            setOverlayVisible(broadcastClockOverlay, false);
            closeBcListOverlay();
            document.body.classList.remove('bc-open');
        });
    }

    if (currentBcPlayBtn) {
        currentBcPlayBtn.addEventListener('click', async () => {
            if (broadcastPlayer.running && broadcastPlayer.paused && broadcastPlayer.activeEntry) {
                broadcastPlayer.paused = false;
                await startChannelPlayback(broadcastPlayer.activeEntry.channelIndex);
                return;
            }
            await startBroadcastClockPlayback();
        });
    }

    const mixerCreateAiCheckbox = document.getElementById('mixer-create-ai-content-checkbox');
    const settingsCreateAiCheckbox = document.getElementById('bc-setting-create-ai-content');
    if (mixerCreateAiCheckbox) {
        mixerCreateAiCheckbox.addEventListener('change', onAnyCreateAiContentCheckboxChanged);
    }
    if (settingsCreateAiCheckbox) {
        settingsCreateAiCheckbox.addEventListener('change', onAnyCreateAiContentCheckboxChanged);
    }

    if (currentBcDeleteLastPlayedBtn) {
        currentBcDeleteLastPlayedBtn.addEventListener('click', async () => {
            try {
                await fetch('audio-last-played.php', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'clear_all' })
                });
            } catch (error) {
                console.error('Could not reset last_played:', error);
            }
        });
    }

    if (currentBcStopBtn) {
        currentBcStopBtn.addEventListener('click', () => {
            stopBroadcastClockPlayback();
        });
    }
}

function initializeOverlayTriggers() {
    document.addEventListener('click', (event) => {
        const trigger = event.target.closest('[data-open-overlay]');
        if (!trigger) {
            return;
        }
        const overlayId = trigger.dataset.openOverlay;
        if (overlayId === 'broadcast-clock-overlay') {
            openBroadcastClockEditor();
        }
    });
}

// Update scan statistics
async function updateScanStats(selectionValue) {
    const notScannedEl = document.getElementById('stat-not-scanned');
    const deletedEl = document.getElementById('stat-deleted');
    const setFallback = (value) => {
        if (notScannedEl) notScannedEl.textContent = value;
        if (deletedEl) deletedEl.textContent = value;
    };

    try {
        const selection = getScanSelection(selectionValue);
        const response = await fetch(`get-scan-stats.php?selection=${encodeURIComponent(selection.value)}`);
        if (response.ok) {
            const stats = await response.json();
            if (notScannedEl) notScannedEl.textContent = stats.notScanned ?? 0;
            if (deletedEl) deletedEl.textContent = stats.deleted ?? 0;
        } else {
            setFallback('-');
        }
    } catch (error) {
        console.error('Error loading scan statistics:', error);
        setFallback('-');
    }
}

// Scan status for stop function
let scanCancelled = false;
let currentScanAudio = null;
let lastScanSelection = 'Music';
let pendingDeleteSelection = null;

let bcState = {
    optionsByGroup: {},
    settings: {},
    clocks: [],
    items: [],
    beds: []
};

function isBroadcastSettingTruthy(settingKey) {
    const value = bcState.settings ? bcState.settings[settingKey] : null;
    if (value === true || value === 1) {
        return true;
    }
    const s = String(value ?? '').trim().toLowerCase();
    return s === '1' || s === 'true' || s === 'yes';
}

let createAiCheckboxQuietSync = false;

function syncCreateAiContentCheckboxElements(checked) {
    createAiCheckboxQuietSync = true;
    const mixer = document.getElementById('mixer-create-ai-content-checkbox');
    const sett = document.getElementById('bc-setting-create-ai-content');
    if (mixer) {
        mixer.checked = Boolean(checked);
    }
    if (sett) {
        sett.checked = Boolean(checked);
    }
    createAiCheckboxQuietSync = false;
}

function syncCreateAiContentCheckboxesFromBcState() {
    syncCreateAiContentCheckboxElements(isBroadcastSettingTruthy('create_ai_content_enabled'));
}

function buildBroadcastSettingsPayloadFromBcState(overrides = {}) {
    const rawMusic = bcState.settings?.music_locked_from_playing_by_category ?? '{}';
    let musicParse = {};
    try {
        const p = typeof rawMusic === 'string' ? JSON.parse(rawMusic || '{}') : rawMusic;
        if (p && typeof p === 'object') {
            musicParse = p;
        }
    } catch (e) {
        musicParse = {};
    }
    const musicCats = collectMusicCategoryOptionValues();
    const musicLockedFromPlayingByCategory = {};
    musicCats.forEach((cat) => {
        const rawVal = musicParse[cat] ?? musicParse[String(cat)];
        musicLockedFromPlayingByCategory[cat] = clampMusicPlayingLockMinutes(
            rawVal != null && rawVal !== '' ? Number(rawVal) : 0
        );
    });

    const createAiEnabled = overrides.create_ai_content_enabled !== undefined
        ? Boolean(overrides.create_ai_content_enabled)
        : isBroadcastSettingTruthy('create_ai_content_enabled');

    return {
        action: 'save',
        station_name: String(bcState.settings?.station_name || ''),
        crossfade_after_fast_ending_seconds: getBroadcastSettingNumber('crossfade_after_fast_ending_seconds', 1.5),
        broadcast_clock_start_before_totp_seconds: getBroadcastSettingNumber('broadcast_clock_start_before_totp_seconds', 3),
        totp_fade_length_seconds: getBroadcastSettingNumber('totp_fade_length_seconds', 10),
        totp_new_clock_start_after_fade_start_seconds: getBroadcastSettingNumber('totp_new_clock_start_after_fade_start_seconds', 4),
        music_locked_from_playing_by_category: musicLockedFromPlayingByCategory,
        jingles_locked_from_playing_minutes: Math.max(
            0,
            Math.min(1440, getBroadcastSettingNumber('jingles_locked_from_playing_minutes', 0))
        ),
        chatgpt_model: String(bcState.settings?.chatgpt_model || 'gpt-5-mini'),
        chatgpt_key: String(bcState.settings?.chatgpt_key || ''),
        deepseek_model: String(bcState.settings?.deepseek_model || 'deepseek-chat'),
        deepseek_key: String(bcState.settings?.deepseek_key || ''),
        elevenlabs_key: String(bcState.settings?.elevenlabs_key || ''),
        full_power_when_automatic_broadcast: isBroadcastSettingTruthy('full_power_when_automatic_broadcast'),
        music_logging_enabled: isBroadcastSettingTruthy('music_logging_enabled'),
        create_ai_content_enabled: createAiEnabled
    };
}

async function persistCreateAiContentPreferenceFromEitherCheckbox(checked) {
    if (!bcState.settings) {
        bcState.settings = {};
    }
    const prevVal = bcState.settings.create_ai_content_enabled;
    bcState.settings.create_ai_content_enabled = checked ? '1' : '0';
    syncCreateAiContentCheckboxElements(checked);

    try {
        const response = await fetch('broadcast-clock-settings.php', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(buildBroadcastSettingsPayloadFromBcState({
                create_ai_content_enabled: checked
            }))
        });
        let data = null;
        try {
            data = await response.json();
        } catch (e) {
            data = null;
        }
        if (!response.ok || !data || data.success !== true) {
            throw new Error((data && data.error) ? data.error : 'Could not save setting.');
        }
        bcState.settings = data.settings || bcState.settings;
        syncCreateAiContentCheckboxElements(isBroadcastSettingTruthy('create_ai_content_enabled'));
    } catch (err) {
        console.error(err);
        bcState.settings.create_ai_content_enabled = prevVal;
        syncCreateAiContentCheckboxElements(isBroadcastSettingTruthy('create_ai_content_enabled'));
        alert(err.message || 'Could not save setting.');
    }
}

function onAnyCreateAiContentCheckboxChanged(event) {
    if (createAiCheckboxQuietSync) {
        return;
    }
    void persistCreateAiContentPreferenceFromEitherCheckbox(!!event.target.checked);
}

function isMixerCreateAiContentEnabled() {
    return isBroadcastSettingTruthy('create_ai_content_enabled');
}

function isBroadcastAutomatedChannelPlaybackActive() {
    return Boolean(
        broadcastPlayer.running
        && !broadcastPlayer.paused
        && (isBroadcastClockUiLocked() || broadcastPlayer.combinationTest?.active)
    );
}

function isBroadcastAutomatedFullPowerPlaybackActive() {
    if (!isBroadcastSettingTruthy('full_power_when_automatic_broadcast')) {
        return false;
    }
    if (broadcastPlayer.combinationTest?.active) {
        return true;
    }
    return broadcastPlayer.running && !broadcastPlayer.paused;
}

function shouldApplyMixerHeadroomTrim() {
    return !isBroadcastAutomatedFullPowerPlaybackActive();
}

// Red LED range of sum meter starts around -18 dB.
// Scale only in full-power auto mode so digital full scale (~1.0) sits just at this boundary.
const MIXER_FULL_POWER_SUM_METER_SCALE = 0.13;

function getMixerMeterDisplayPeakScale() {
    return shouldApplyMixerHeadroomTrim() ? 1 : MIXER_FULL_POWER_SUM_METER_SCALE;
}

function getMixerDefaultFaderPercent() {
    return isBroadcastAutomatedFullPowerPlaybackActive() ? 100 : 70;
}

function maybeApplyAutomatedBroadcastFullMixerPower() {
    if (!isBroadcastAutomatedFullPowerPlaybackActive()) {
        return;
    }
    for (let i = 0; i < 7; i++) {
        const knob = document.getElementById(`cue-${i}`);
        if (knob) {
            knob.value = '100';
        }
        channels[i].cueVolume = 100;
        updateFader(i, getMixerDefaultFaderPercent());
    }
}

let selectedClockId = null;
let bcListOverlayState = { group: null, allowDefault: false, allowAdd: true, selectedValue: null };

// Start music scan
async function startMusicScan() {
    const startScanBtn = document.getElementById('btn-start-scan');
    const stopScanBtn = document.getElementById('btn-stop-scan');
    const progressDiv = document.getElementById('scan-progress');
    const progressFill = document.getElementById('progress-fill');
    const progressText = document.getElementById('progress-text');
    const progressCurrent = document.getElementById('progress-current');
    
    if (!startScanBtn || !progressDiv) return;
    
    scanCancelled = false;
    startScanBtn.disabled = true;
    startScanBtn.style.display = 'none';
    if (stopScanBtn) stopScanBtn.style.display = 'block';
    progressDiv.style.display = 'block';
    setSelectionDisabled(true);
    
    try {
        const selectionValue = getCheckedSelectionValue() || lastScanSelection;
        const selection = getScanSelection(selectionValue);
        lastScanSelection = selection.value;
        // Fetch list of not-yet-scanned files
        const response = await fetch(`get-not-scanned.php?selection=${encodeURIComponent(selection.value)}`);
        if (!response.ok) throw new Error('Could not load unscanned files');
        
        const notScannedFiles = await response.json();
        const total = notScannedFiles.length;
        
        if (total === 0) {
            progressCurrent.textContent = 'All tracks have already been scanned!';
            if (progressFill) progressFill.style.width = '100%';
            if (progressText) progressText.textContent = '100%';
            
            // Update statistics
            await updateScanStats();
            
            setTimeout(() => {
                startScanBtn.disabled = false;
                startScanBtn.style.display = 'block';
                if (stopScanBtn) stopScanBtn.style.display = 'none';
                progressDiv.style.display = 'none';
                if (progressFill) progressFill.style.width = '0%';
                if (progressText) progressText.textContent = '0%';
                if (progressCurrent) progressCurrent.textContent = '';
            }, 2000);
            return;
        }
        
        let processed = 0;
        
        for (let i = 0; i < notScannedFiles.length; i++) {
            const fileName = notScannedFiles[i];
            
            // Check if scan was cancelled
            if (scanCancelled) {
                progressCurrent.textContent = 'Scan cancelled';
                break;
            }
            
            processed = i; // Update processed before analysis
            progressCurrent.textContent = `Analyzing: ${fileName} (${i + 1}/${total})`;
            
            // Update progress before analysis
            const progressBefore = Math.round((processed / total) * 100);
            if (progressFill) progressFill.style.width = `${progressBefore}%`;
            if (progressText) progressText.textContent = `${progressBefore}%`;
            
            // Analyze audio file
            const scanResult = await analyzeAudioFile(fileName, selection.folder);
            if (scanResult && selection.folder === 'Jingles') {
                if (scanResult.fade === 'abrupt') {
                    scanResult.fade = 'fast';
                } else if (scanResult.fade === 'slowfadeout') {
                    scanResult.fade = 'slow';
                }
                if (scanResult.indicator_results?.slow_fade_out_result === 'slowfadeout') {
                    scanResult.indicator_results.slow_fade_out_result = 'fast';
                }
            }
            
            // Check again if scan was cancelled
            if (scanCancelled) {
                progressCurrent.textContent = 'Scan cancelled';
                break;
            }
            
            // Debug-Ausgabe
            console.log(`📊 ${fileName}: scan values`, scanResult);
            
            // Save scan result to database
            if (scanResult) {
                await saveScanResult(fileName, scanResult, selection);
            }
            
            processed = i + 1; // Increment after successful save
            const progress = Math.round((processed / total) * 100);
            if (progressFill) progressFill.style.width = `${progress}%`;
            if (progressText) progressText.textContent = `${progress}%`;
        }
        
        // Set final progress to 100% when all scanned
        if (!scanCancelled && processed === total) {
            if (progressFill) progressFill.style.width = '100%';
            if (progressText) progressText.textContent = '100%';
        }
        
        if (!scanCancelled) {
            // Delete excess DB entries (fetch all music files for that)
            const allMusicResponse = await fetch(`list-audio.php?folder=${encodeURIComponent(selection.folder)}`);
            if (allMusicResponse.ok) {
                const allMusicFiles = await allMusicResponse.json();
                await cleanupFadeFiles(allMusicFiles, selection);
            }
            
            // Update statistics
            await updateScanStats();
            
            if (processed === total) {
                progressCurrent.textContent = `Scan complete! ${processed} tracks scanned.`;
            } else {
                progressCurrent.textContent = `Scan complete! ${processed} of ${total} tracks scanned.`;
            }
        }
        
    } catch (error) {
        if (!scanCancelled) {
            console.error('Error during music scan:', error);
            alert('Error during music scan: ' + error.message);
        }
    } finally {
        startScanBtn.disabled = false;
        startScanBtn.style.display = 'block';
        setSelectionDisabled(false);
        if (stopScanBtn) stopScanBtn.style.display = 'none';
        currentScanAudio = null;
        
        if (!scanCancelled) {
            setTimeout(() => {
                progressDiv.style.display = 'none';
                if (progressFill) progressFill.style.width = '0%';
                if (progressText) progressText.textContent = '0%';
                if (progressCurrent) progressCurrent.textContent = '';
            }, 2000);
        }
    }
}

// Stop music scan
function stopMusicScan() {
    scanCancelled = true;
    if (currentScanAudio) {
        currentScanAudio.pause();
        currentScanAudio = null;
    }
    const progressCurrent = document.getElementById('progress-current');
    if (progressCurrent) {
        progressCurrent.textContent = 'Stopping scan...';
    }
}

function getScanSelection(forcedValue) {
    const value = forcedValue || getCheckedSelectionValue() || lastScanSelection;
    if (value === 'Jingles') {
        return { value: 'Jingles', folder: 'Jingles', table: 'jingles' };
    }
    return { value: 'Music', folder: 'Music', table: 'music' };
}

function getSelectionInputs() {
    return Array.from(document.querySelectorAll('input[name="scan-selection"]'));
}

function getCheckedSelectionValue() {
    const jinglesRadio = document.getElementById('scan-selection-jingles');
    const musicRadio = document.getElementById('scan-selection-music');
    if (jinglesRadio && jinglesRadio.checked) {
        return 'Jingles';
    }
    if (musicRadio && musicRadio.checked) {
        return 'Music';
    }
    const checked = document.querySelector('input[name="scan-selection"]:checked');
    return checked ? checked.value : null;
}

function setSelectionDisabled(disabled) {
    getSelectionInputs().forEach((input) => {
        input.disabled = disabled;
    });
}

function setOverlayVisible(overlay, isVisible) {
    if (!overlay) {
        return;
    }
    overlay.classList.toggle('is-visible', isVisible);
    overlay.style.display = isVisible ? 'flex' : 'none';
    overlay.setAttribute('aria-hidden', isVisible ? 'false' : 'true');
    overlay.hidden = !isVisible;
}

function setSubOverlayVisible(overlay, isVisible) {
    if (!overlay) {
        return;
    }
    overlay.classList.toggle('is-visible', isVisible);
    overlay.setAttribute('aria-hidden', isVisible ? 'false' : 'true');
    overlay.hidden = !isVisible;
}

function openAboutCastaroOverlay() {
    const overlay = document.getElementById('about-castaro-overlay');
    const versionEl = document.getElementById('about-castaro-version');
    if (versionEl) {
        versionEl.textContent = CASTARO_APP_VERSION;
    }
    setOverlayVisible(overlay, true);
}

function closeAboutCastaroOverlay() {
    setOverlayVisible(document.getElementById('about-castaro-overlay'), false);
}

window.openAboutCastaroOverlay = openAboutCastaroOverlay;
window.closeAboutCastaroOverlay = closeAboutCastaroOverlay;

async function deleteMissingAudio(selection) {
    try {
        const allAudioResponse = await fetch(`list-audio.php?folder=${encodeURIComponent(selection.folder)}`);
        if (!allAudioResponse.ok) {
            throw new Error('Could not load audio list');
        }
        const allAudioFiles = await allAudioResponse.json();
        await cleanupFadeFiles(allAudioFiles, selection);
    } catch (error) {
        console.error('Error deleting missing audio files:', error);
    }
}

async function maybePromptDeleteMissing(selection) {
    const deleteMissingOverlay = document.getElementById('delete-missing-overlay');
    if (!deleteMissingOverlay) {
        return;
    }

    try {
        const response = await fetch(`get-scan-stats.php?selection=${encodeURIComponent(selection.value)}`);
        if (!response.ok) {
            return;
        }
        const stats = await response.json();
        const deletedCount = stats.deleted ?? 0;
        if (deletedCount > 0) {
            pendingDeleteSelection = selection;
            setOverlayVisible(deleteMissingOverlay, true);
            return;
        }
    } catch (error) {
        console.error('Error checking deleted files:', error);
    }
}

let bcInitialized = false;
let bcEditingClockId = null;
/** Fixed target time for clock details (items); not overwritten by time/standard sync. */
let bcItemsEditingClockId = null;
let bcSelectedItemIndex = null;
let bcEditingItemIndex = null;
let bcCurrentView = 'overview';
let bcAvailableFiles = [];
let bcCombinationEditingIndex = null;
let bcFilePickerTargetInputId = 'bc-item-file-path';
let bcCurrentItemDraft = null;
let bcCombinationDragIndex = null;
let bcCopySourceClockId = null;
let bcImportPayload = null;

const BROADCAST_CLOCK_EXPORT_FORMAT = 'webstudio-broadcast-clock';
const BROADCAST_CLOCK_EXPORT_VERSION = 1;
let bcItemCopySourceItem = null;
/** Serializes item save operations so parallel requests do not overwrite state. */
let bcItemsSaveQueue = Promise.resolve();

const AUDIO_SETTINGS_FADE_PREVIEW_TAIL_OPTIONS = [13, 10, 5];

function normalizeFadePreviewTailSec(value) {
    const tailSec = Math.round(Number(value));
    return AUDIO_SETTINGS_FADE_PREVIEW_TAIL_OPTIONS.includes(tailSec)
        ? tailSec
        : AUDIO_SETTINGS_FADE_PREVIEW_TAIL_OPTIONS[0];
}

function getFadePreviewSourceStartAt(sourceDuration, tailSec) {
    const duration = Number(sourceDuration) || 0;
    const previewTailSec = normalizeFadePreviewTailSec(tailSec);
    return Math.max(0, duration - previewTailSec);
}

function getFadePreviewButtonLabel(tailSec, running) {
    return running ? 'Stop' : `Last ${tailSec} seconds`;
}

const audioSettingsFadePreview = {
    active: false,
    sessionId: 0,
    monitorId: null,
    completionTimeoutId: null,
    transitionDone: false,
    sourcePlaybackStarted: false,
    tailSec: null,
    sourceChannelIndex: null,
    jingleChannelIndex: null
};
const audioSettingsFadePreviewPrep = {
    ready: false,
    preparing: false,
    fileName: '',
    folder: '',
    sourceChannelIndex: null,
    jingleChannelIndex: null,
    sourceDuration: 0,
    jingleFileName: '',
    fadeSetting: 'fast',
    playbackKind: 'Music'
};
let audioSettingsFadePreviewPrepToken = 0;

function getCurrentFadePreviewFadeSetting() {
    const fadeSelect = document.getElementById('audio-settings-fade');
    return normalizeFadeSetting(fadeSelect?.value || 'fast');
}

function syncAudioSettingsFadePreviewFadeSetting() {
    if (isAudioSettingsFadePreviewPrepStillLoaded(audioSettingsFadePreviewPrep)) {
        audioSettingsFadePreviewPrep.fadeSetting = getCurrentFadePreviewFadeSetting();
    }
}

function isAudioSettingsFadePreviewSessionCurrent(sessionId) {
    return audioSettingsFadePreview.active && sessionId === audioSettingsFadePreview.sessionId;
}

function clearAudioSettingsFadePreviewTimers() {
    if (audioSettingsFadePreview.monitorId) {
        window.clearInterval(audioSettingsFadePreview.monitorId);
        audioSettingsFadePreview.monitorId = null;
    }
    if (audioSettingsFadePreview.completionTimeoutId) {
        window.clearTimeout(audioSettingsFadePreview.completionTimeoutId);
        audioSettingsFadePreview.completionTimeoutId = null;
    }
}

function invalidateAudioSettingsFadePreviewSession() {
    audioSettingsFadePreview.sessionId += 1;
}

function pauseFadePreviewChannel(channelIndex) {
    if (!Number.isInteger(channelIndex)) {
        return;
    }
    stopFade(channelIndex);
    clearPendingChannelUnload(channelIndex);
    const channel = channels[channelIndex];
    if (!channel?.audio) {
        return;
    }
    try {
        channel.audio.pause();
    } catch (error) {
        // ignore
    }
    channel.isPlaying = false;
}

function primeMixerAudioUserGesture() {
    try {
        if (audioContext) {
            if (audioContext.state === 'suspended') {
                void audioContext.resume();
            }
            const master = ensureMixerMasterBus();
            const osc = audioContext.createOscillator();
            const gain = audioContext.createGain();
            gain.gain.value = 0.00001;
            osc.connect(gain);
            if (master) {
                gain.connect(master);
            } else if (mixerLocalMonitorGain) {
                gain.connect(mixerLocalMonitorGain);
            } else {
                gain.connect(audioContext.destination);
            }
            osc.start();
            osc.stop(audioContext.currentTime + 0.02);
        }
    } catch (error) {
        // ignore unlock errors
    }
}

function resetAudioSettingsFadePreviewPrep() {
    audioSettingsFadePreviewPrepToken += 1;
    audioSettingsFadePreviewPrep.ready = false;
    audioSettingsFadePreviewPrep.preparing = false;
    audioSettingsFadePreviewPrep.fileName = '';
    audioSettingsFadePreviewPrep.folder = '';
    audioSettingsFadePreviewPrep.sourceChannelIndex = null;
    audioSettingsFadePreviewPrep.jingleChannelIndex = null;
    audioSettingsFadePreviewPrep.sourceDuration = 0;
    audioSettingsFadePreviewPrep.jingleFileName = '';
}

function cleanupAudioSettingsFadePreviewPrepChannels() {
    const sourceChannelIndex = audioSettingsFadePreviewPrep.sourceChannelIndex;
    const jingleChannelIndex = audioSettingsFadePreviewPrep.jingleChannelIndex;
    [sourceChannelIndex, jingleChannelIndex]
        .forEach((channelIndex) => {
            if (channelIndex === null || channelIndex === undefined) {
                return;
            }
            stopFade(channelIndex);
            clearPendingChannelUnload(channelIndex);
            unloadChannel(channelIndex);
        });
    audioSettingsFadePreviewPrep.ready = false;
    audioSettingsFadePreviewPrep.sourceChannelIndex = null;
    audioSettingsFadePreviewPrep.jingleChannelIndex = null;
    audioSettingsFadePreviewPrep.sourceDuration = 0;
}

function broadcastClockIdsEqual(a, b) {
    if (a == null || b == null) {
        return false;
    }
    return String(a) === String(b) || Number(a) === Number(b);
}

function isBroadcastClockEditorOpen() {
    return document.body.classList.contains('bc-open');
}

function pinBroadcastClockItemsEditingId(clockId) {
    if (clockId == null) {
        return;
    }
    bcItemsEditingClockId = clockId;
    selectedClockId = clockId;
}

function clearBroadcastClockItemsEditingPin() {
    bcItemsEditingClockId = null;
}

function getBroadcastClockItemsTargetId() {
    return bcItemsEditingClockId || selectedClockId || null;
}

function getBroadcastClockById(clockId) {
    if (clockId == null) {
        return null;
    }
    return bcState.clocks.find((clock) => broadcastClockIdsEqual(clock.id, clockId))
        || availableBroadcastClocks.find((clock) => broadcastClockIdsEqual(clock.id, clockId))
        || null;
}

function updateBroadcastClockItemsTargetLabel() {
    const label = document.getElementById('bc-items-target-clock');
    if (!label) {
        return;
    }
    const targetId = getBroadcastClockItemsTargetId();
    const clock = getBroadcastClockById(targetId);
    label.textContent = clock?.name
        ? `Save to: ${clock.name}`
        : 'No program clock selected';
}

async function openBroadcastClockDetailsView(clockId) {
    if (!clockId) {
        return;
    }
    pinBroadcastClockItemsEditingId(clockId);
    clearBroadcastClockItemForm(false);
    await loadBroadcastClockData(clockId, { preserveEditorSelection: true });
    setBroadcastClockView('items');
    updateBroadcastClockItemsTargetLabel();
}

async function openSingleBroadcastClockConfiguration(clockId) {
    if (!clockId) {
        return;
    }
    const overlay = document.getElementById('broadcast-clock-overlay');
    document.body.classList.add('bc-open');
    setOverlayVisible(overlay, true);
    if (!bcInitialized) {
        initializeBroadcastClockUI();
        bcInitialized = true;
    }
    await openBroadcastClockDetailsView(clockId);
}

async function activateBroadcastClockItemsView() {
    const targetId = bcEditingClockId || bcItemsEditingClockId || selectedClockId;
    if (targetId) {
        await openBroadcastClockDetailsView(targetId);
        return;
    }
    setBroadcastClockView('items');
    updateBroadcastClockItemsTargetLabel();
}

function setBroadcastClockUiLocked(locked) {
    document.body.classList.toggle('bc-playback-locked', Boolean(locked));
    activeFader = null;
    document.querySelectorAll('.bc-lock-shield').forEach((shield) => {
        shield.setAttribute('aria-hidden', locked ? 'false' : 'true');
    });
}

function isBroadcastClockUiLocked() {
    return document.body.classList.contains('bc-playback-locked');
}

/**
 * On automation load, raise fader only when media is actually ready to play
 * (avoids clicks when raising fader before buffer/unload is ready).
 */
function waitForBroadcastChannelAudioReady(audio, timeoutMs = 12000) {
    if (!audio) {
        return Promise.resolve();
    }
    if (audio.error) {
        return Promise.resolve();
    }
    if (audio.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        let settled = false;
        const finish = () => {
            if (settled) {
                return;
            }
            settled = true;
            window.clearTimeout(timer);
            audio.removeEventListener('canplay', onReady);
            audio.removeEventListener('loadeddata', onReady);
            audio.removeEventListener('error', onReady);
            resolve();
        };
        const timer = window.setTimeout(finish, Math.max(2000, Number(timeoutMs) || 12000));
        const onReady = () => finish();
        audio.addEventListener('canplay', onReady, { once: true });
        audio.addEventListener('loadeddata', onReady, { once: true });
        audio.addEventListener('error', onReady, { once: true });
    });
}

function resolveBroadcastClockFileAudioPath(filePath) {
    const relativePath = String(filePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!relativePath) {
        return '';
    }
    if (/^https?:\/\//i.test(relativePath)) {
        return relativePath;
    }
    if (relativePath.startsWith('audio/')) {
        return relativePath;
    }
    if (relativePath.startsWith('files/')) {
        return `audio/${relativePath}`;
    }
    return `audio/files/${relativePath}`;
}

async function verifyBroadcastChannelMediaLoaded(channelIndex, timeoutMs = 10000) {
    const channel = channels[channelIndex];
    const audio = channel?.audio;
    if (!audio) {
        return false;
    }
    if (audio.error) {
        return false;
    }
    if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) {
        return true;
    }
    return new Promise((resolve) => {
        let settled = false;
        const finish = (ok) => {
            if (settled) {
                return;
            }
            settled = true;
            window.clearTimeout(timer);
            audio.removeEventListener('loadedmetadata', onReady);
            audio.removeEventListener('canplay', onReady);
            audio.removeEventListener('error', onErr);
            resolve(ok);
        };
        const timer = window.setTimeout(
            () => finish(!audio.error && audio.readyState >= HTMLMediaElement.HAVE_METADATA),
            Math.max(1500, Number(timeoutMs) || 10000)
        );
        const onReady = () => finish(!audio.error);
        const onErr = () => finish(false);
        audio.addEventListener('loadedmetadata', onReady, { once: true });
        audio.addEventListener('canplay', onReady, { once: true });
        audio.addEventListener('error', onErr, { once: true });
    });
}

async function ensureBroadcastClockFileIndexLoaded() {
    if (bcAvailableFiles.length) {
        return;
    }
    await refreshBroadcastClockFileIndexIfChanged();
}

function findBroadcastClockFileIndexMatch(spec) {
    if (!spec?.relativePath || !bcAvailableFiles.length) {
        return '';
    }
    const requestedPath = String(spec.relativePath).replace(/\\/g, '/').replace(/^\/+/, '');
    const requestedLower = requestedPath.toLowerCase();
    const exact = bcAvailableFiles.find((file) => {
        const candidate = resolveBroadcastClockFileAudioPath(file).toLowerCase();
        return candidate === requestedLower || file.toLowerCase() === requestedLower;
    });
    if (exact) {
        return resolveBroadcastClockFileAudioPath(exact);
    }
    const basename = requestedPath.split('/').pop() || '';
    if (!basename) {
        return '';
    }
    const basenameLower = basename.toLowerCase();
    const byName = bcAvailableFiles.find((file) => (file.split('/').pop() || '').toLowerCase() === basenameLower);
    return byName ? resolveBroadcastClockFileAudioPath(byName) : '';
}

async function loadBroadcastSpecOntoChannel(channelIndex, spec, options = {}) {
    const allowWhileLocked = options.allowWhileLocked !== false;
    if (!spec || channelIndex === null || channelIndex === undefined) {
        return false;
    }

    const tryLoadSpec = async (loadSpec) => {
        let loaded = false;
        if (loadSpec.relativePath) {
            loaded = loadAudioPathToChannel(channelIndex, loadSpec.relativePath, loadSpec.label, { allowWhileLocked });
        } else if (loadSpec.fileName && loadSpec.folder) {
            loaded = loadAudioToChannel(channelIndex, loadSpec.fileName, loadSpec.folder, { allowWhileLocked });
        }
        if (!loaded) {
            return false;
        }
        const channel = channels[channelIndex];
        channel.mediaSelection = loadSpec.selection || null;
        channel.mediaKind = loadSpec.kind;
        channel.mediaPath = loadSpec.relativePath || null;
        channel.fadeSetting = loadSpec.fadeSetting || 'fast';
        return verifyBroadcastChannelMediaLoaded(channelIndex);
    };

    if (await tryLoadSpec(spec)) {
        return true;
    }

    if (spec.relativePath) {
        await ensureBroadcastClockFileIndexLoaded();
        const alternatePath = findBroadcastClockFileIndexMatch(spec);
        if (alternatePath && alternatePath !== spec.relativePath) {
            logBroadcastCombination('retryFilePathByBasename', {
                label: spec.label || '',
                fromPath: spec.relativePath,
                toPath: alternatePath
            });
            return tryLoadSpec({ ...spec, relativePath: alternatePath });
        }
    }

    return false;
}

function broadcastPrimeSilentGain(channelIndex) {
    const channel = channels[channelIndex];
    if (!channel?.gainNode || !audioContext || audioContext.state === 'closed') {
        return;
    }
    const g = channel.gainNode.gain;
    const now = audioContext.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(0, now);
}

function rampBroadcastPlaybackGain(channelIndex) {
    const channel = channels[channelIndex];
    if (!channel?.gainNode || !audioContext || audioContext.state === 'closed') {
        return;
    }
    const cueMultiplier = channelIndex < 7 ? (channel.cueVolume || 80) / 100 : 1.0;
    const target = Math.min(1.0, channel.volume * cueMultiplier);
    const now = audioContext.currentTime;
    const rampSec = 0.068;
    const g = channel.gainNode.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(0, now);
    g.linearRampToValueAtTime(target, now + rampSec);
}

function clearPendingChannelUnload(channelIndex) {
    const channel = channels[channelIndex];
    if (channel?.pendingUnloadTimeout) {
        window.clearTimeout(channel.pendingUnloadTimeout);
        channel.pendingUnloadTimeout = null;
    }
}

function scheduleConditionalChannelUnload(channelIndex, expectedLoadSerial, delayMs = 4000) {
    const channel = channels[channelIndex];
    if (!channel) {
        return;
    }
    clearPendingChannelUnload(channelIndex);
    channel.pendingUnloadTimeout = window.setTimeout(() => {
        channel.pendingUnloadTimeout = null;
        if (channels[channelIndex]?.loadSerial !== expectedLoadSerial) {
            return;
        }
        unloadChannel(channelIndex, { leaveFaderAtZero: true });
    }, delayMs);
}

function getFadeOutUnloadDelayMs(fadeSetting, options = {}) {
    const normalizedFade = normalizeFadeSetting(fadeSetting);
    const extraBufferMs = Number(options.extraBufferMs) || 250;

    if (normalizedFade === 'slow') {
        return 5000 + extraBufferMs;
    }
    if (normalizedFade === 'slowfadeout') {
        return 10000 + extraBufferMs;
    }
    if (normalizedFade === 'abrupt') {
        return 600 + extraBufferMs;
    }
    if (normalizedFade === 'none') {
        return 0;
    }
    return 3000 + extraBufferMs;
}

let audioSettingsOverlayInitialized = false;

function initializeAudioSettingsOverlay() {
    if (audioSettingsOverlayInitialized) {
        return;
    }
    audioSettingsOverlayInitialized = true;

    const audioSettingsClose = document.getElementById('audio-settings-close');
    const audioSettingsCancel = document.getElementById('audio-settings-cancel');
    const audioSettingsSave = document.getElementById('audio-settings-save');
    const audioSettingsOverlay = document.getElementById('audio-settings-overlay');
    if (audioSettingsClose) {
        audioSettingsClose.textContent = 'X';
        audioSettingsClose.setAttribute('aria-label', 'Close');
        audioSettingsClose.type = 'button';
        audioSettingsClose.setAttribute('onclick', 'if(window.closeAudioSettingsOverlay){window.closeAudioSettingsOverlay();}');
    }
    if (audioSettingsCancel) {
        audioSettingsCancel.type = 'button';
        audioSettingsCancel.setAttribute('onclick', 'if(window.closeAudioSettingsOverlay){window.closeAudioSettingsOverlay();}');
    }
    if (audioSettingsSave) {
        audioSettingsSave.type = 'button';
        audioSettingsSave.setAttribute('onclick', 'if(window.saveAudioSettingsOverlay){window.saveAudioSettingsOverlay();}');
    }
    if (audioSettingsClose) {
        audioSettingsClose.addEventListener('click', closeAudioSettingsOverlay);
    }
    if (audioSettingsCancel) {
        audioSettingsCancel.addEventListener('click', closeAudioSettingsOverlay);
    }
    if (audioSettingsSave) {
        audioSettingsSave.addEventListener('click', async () => {
            await saveAudioSettingsOverlay();
        });
    }
    const audioSettingsBulkSave = document.getElementById('audio-settings-bulk-save');
    if (audioSettingsBulkSave) {
        audioSettingsBulkSave.addEventListener('click', async () => {
            await saveAndContinueBulkFadeTesting();
        });
    }
    document.querySelectorAll('input[name="audio-settings-bulk-fade-filter"]').forEach((input) => {
        input.addEventListener('change', () => {
            if (!input.checked) {
                return;
            }
            setBulkFadeTestFilter(input.value);
        });
    });
    document.querySelectorAll('[data-fade-preview-tail]').forEach((button) => {
        button.addEventListener('pointerdown', () => {
            primeMixerAudioUserGesture();
        });
        button.addEventListener('click', () => {
            toggleAudioSettingsFadePreview(button.getAttribute('data-fade-preview-tail'));
        });
    });
    const audioSettingsFadeSelect = document.getElementById('audio-settings-fade');
    if (audioSettingsFadeSelect) {
        audioSettingsFadeSelect.addEventListener('change', () => {
            if (audioSettingsFadePreview.active) {
                stopAudioSettingsFadePreview('', false);
            }
            syncAudioSettingsFadePreviewFadeSetting();
            if (isAudioSettingsFadePreviewPrepStillLoaded(audioSettingsFadePreviewPrep)) {
                updateAudioSettingsFadePreviewUi(false, 'Ready — choose desired duration.');
                return;
            }
            invalidateAudioSettingsFadePreviewPrep();
            updateAudioSettingsFadePreviewUi(false, 'Preparing fade test…');
            const item = getEffectiveAudioSettingsItem();
            if (item?.fileName && (item.folder === 'Music' || item.folder === 'Jingles')) {
                void ensureAudioSettingsFadePreviewPrepared(item)
                    .then(() => {
                        updateAudioSettingsFadePreviewUi(false, 'Ready — choose desired duration.');
                    })
                    .catch((error) => {
                        if (String(error?.message || '') !== 'Fade test preparation cancelled.') {
                            updateAudioSettingsFadePreviewUi(false, error?.message || 'Preparation failed.');
                        }
                    });
            }
        });
    }
    if (audioSettingsOverlay) {
        audioSettingsOverlay.addEventListener('click', (event) => {
            if (event.target === audioSettingsOverlay) {
                closeAudioSettingsOverlay();
            }
        });
    }
}

async function openBroadcastClockEditor() {
    const overlay = document.getElementById('broadcast-clock-overlay');
    document.body.classList.add('bc-open');
    setOverlayVisible(overlay, true);
    if (!bcInitialized) {
        initializeBroadcastClockUI();
        bcInitialized = true;
    }
    const initialClockId = bcItemsEditingClockId || selectedClockId;
    await loadBroadcastClockData(initialClockId, { preserveEditorSelection: true });
    if (selectedClockId) {
        pinBroadcastClockItemsEditingId(selectedClockId);
    }
    setBroadcastClockView(bcCurrentView);
    updateBroadcastClockItemsTargetLabel();
}

window.openBroadcastClockEditor = openBroadcastClockEditor;

function closeBroadcastClockEditor() {
    const overlay = document.getElementById('broadcast-clock-overlay');
    const activeElement = document.activeElement;
    if (overlay && activeElement instanceof HTMLElement && overlay.contains(activeElement)) {
        activeElement.blur();
    }
    if (overlay) {
        overlay.style.display = 'none';
        overlay.hidden = true;
        overlay.setAttribute('aria-hidden', 'true');
        overlay.classList.remove('is-visible');
    }
    location.hash = '';
    document.body.classList.remove('bc-open');
    clearBroadcastClockItemsEditingPin();
}

window.closeBroadcastClockEditor = closeBroadcastClockEditor;

function initializeBroadcastClockUI() {
    const broadcastClockClose = document.getElementById('broadcast-clock-close');
    if (broadcastClockClose) {
        broadcastClockClose.textContent = 'X';
        broadcastClockClose.setAttribute('aria-label', 'Close');
        broadcastClockClose.type = 'button';
        broadcastClockClose.onclick = () => {
            closeBroadcastClockEditor();
            return false;
        };
    }
    document.querySelectorAll('[data-bc-view]').forEach((button) => {
        button.addEventListener('click', async () => {
            const viewName = button.dataset.bcView || 'overview';
            if (viewName === 'items') {
                await activateBroadcastClockItemsView();
                return;
            }
            setBroadcastClockView(viewName);
        });
    });

    document.querySelectorAll('.bc-open-view').forEach((button) => {
        button.addEventListener('click', async () => {
            const viewName = button.dataset.targetView || 'overview';
            if (viewName === 'items') {
                await activateBroadcastClockItemsView();
                return;
            }
            setBroadcastClockView(viewName);
        });
    });

    document.querySelectorAll('.bc-open-list').forEach((button) => {
        button.addEventListener('click', () => {
            openBcListOverlay(
                button.dataset.group,
                button.dataset.title || 'List',
                button.dataset.default === 'true'
            );
        });
    });

    const bcListInput = document.getElementById('bc-list-input');
    const bcListClose = document.getElementById('bc-list-close');
    const bcListAdd = document.getElementById('bc-list-add');
    const bcListSave = document.getElementById('bc-list-save');
    const bcListDelete = document.getElementById('bc-list-delete');

    if (bcListClose) {
        bcListClose.addEventListener('click', closeBcListOverlay);
    }

    if (bcListAdd && bcListInput) {
        bcListAdd.addEventListener('click', async () => {
            const value = bcListInput.value.trim();
            if (!bcListOverlayState.group || !value) {
                return;
            }
            await saveBroadcastOption('add', bcListOverlayState.group, value);
            bcListInput.value = '';
            bcListOverlayState.selectedValue = null;
            await loadBroadcastClockData(selectedClockId);
        });
    }

    if (bcListSave && bcListInput) {
        bcListSave.addEventListener('click', async () => {
            const value = bcListInput.value.trim();
            if (!bcListOverlayState.group || !bcListOverlayState.selectedValue || !value) {
                return;
            }
            await saveBroadcastOption('update', bcListOverlayState.group, value, bcListOverlayState.selectedValue);
            bcListInput.value = '';
            bcListOverlayState.selectedValue = null;
            await loadBroadcastClockData(selectedClockId);
        });
    }

    if (bcListDelete) {
        bcListDelete.addEventListener('click', async () => {
            if (!bcListOverlayState.group || !bcListOverlayState.selectedValue) {
                return;
            }
            await saveBroadcastOption('remove', bcListOverlayState.group, bcListOverlayState.selectedValue);
            bcListOverlayState.selectedValue = null;
            if (bcListInput) {
                bcListInput.value = '';
            }
            await loadBroadcastClockData(selectedClockId);
        });
    }

    const clockNewBtn = document.getElementById('bc-clock-new');
    if (clockNewBtn) {
        clockNewBtn.addEventListener('click', () => {
            clearBroadcastClockForm();
        });
    }

    const saveClockBtn = document.getElementById('bc-clock-save');
    if (saveClockBtn) {
        saveClockBtn.addEventListener('click', async () => {
            await saveBroadcastClock();
        });
    }

    const copyClockBtn = document.getElementById('bc-clock-copy');
    if (copyClockBtn) {
        copyClockBtn.addEventListener('click', () => {
            const targetId = bcEditingClockId || selectedClockId;
            if (!targetId) {
                alert('Please select a broadcast clock first.');
                return;
            }
            openBroadcastClockCopyOverlay(targetId);
        });
    }

    const exportClockBtn = document.getElementById('bc-clock-export-action');
    if (exportClockBtn) {
        exportClockBtn.addEventListener('click', async () => {
            const targetId = bcEditingClockId || selectedClockId;
            if (!targetId) {
                alert('Please select a broadcast clock first.');
                return;
            }
            await exportBroadcastClock(targetId);
        });
    }

    const importClockBtn = document.getElementById('bc-clock-import');
    const importClockFileInput = document.getElementById('bc-clock-import-file');
    if (importClockBtn && importClockFileInput) {
        importClockBtn.addEventListener('click', () => {
            importClockFileInput.value = '';
            importClockFileInput.click();
        });
        importClockFileInput.addEventListener('change', async () => {
            const file = importClockFileInput.files?.[0];
            if (!file) {
                return;
            }
            try {
                const text = await file.text();
                const parsed = JSON.parse(text);
                const validation = validateBroadcastClockImportPayload(parsed);
                if (!validation.ok) {
                    alert(validation.message);
                    return;
                }
                openBroadcastClockImportOverlay(validation.payload);
            } catch (error) {
                console.error('[BC] Import parse failed', error);
                alert('Invalid import file: could not parse JSON.');
            }
        });
    }

    const importCloseBtn = document.getElementById('bc-import-close');
    if (importCloseBtn) {
        importCloseBtn.addEventListener('click', closeBroadcastClockImportOverlay);
    }
    const importCancelBtn = document.getElementById('bc-import-cancel');
    if (importCancelBtn) {
        importCancelBtn.addEventListener('click', closeBroadcastClockImportOverlay);
    }
    const importOkBtn = document.getElementById('bc-import-ok');
    if (importOkBtn) {
        importOkBtn.addEventListener('click', async () => {
            await importBroadcastClockFromOverlay();
        });
    }

    const deleteClockBtn = document.getElementById('bc-clock-delete');
    if (deleteClockBtn) {
        deleteClockBtn.addEventListener('click', async () => {
            const targetId = bcEditingClockId || selectedClockId;
            if (!targetId) {
                return;
            }
            await deleteBroadcastClock(targetId);
            if (selectedClockId === targetId) {
                selectedClockId = null;
            }
            clearBroadcastClockForm();
            await loadBroadcastClockData(selectedClockId);
        });
    }

    const saveSettingsBtn = document.getElementById('bc-settings-save');
    if (saveSettingsBtn) {
        saveSettingsBtn.addEventListener('click', async () => {
            await saveBroadcastClockSettings();
        });
    }

    const itemNewBtn = document.getElementById('bc-item-new');
    if (itemNewBtn) {
        itemNewBtn.addEventListener('click', () => {
            clearBroadcastClockItemForm();
        });
    }

    const itemEditBtn = document.getElementById('bc-item-edit');
    if (itemEditBtn) {
        itemEditBtn.addEventListener('click', () => {
            if (bcSelectedItemIndex === null) {
                return;
            }
            startEditingBroadcastClockItem(bcSelectedItemIndex);
        });
    }

    const itemSaveBtn = document.getElementById('bc-item-save');
    if (itemSaveBtn) {
        itemSaveBtn.addEventListener('click', async () => {
            await saveBroadcastClockItemFromForm();
        });
    }

    const itemTestBtn = document.getElementById('bc-item-test');
    if (itemTestBtn) {
        itemTestBtn.addEventListener('click', async () => {
            await testBroadcastClockItemNow();
        });
    }

    const itemCopyBtn = document.getElementById('bc-item-copy');
    if (itemCopyBtn) {
        itemCopyBtn.addEventListener('click', () => {
            openBroadcastClockItemCopyOverlay();
        });
    }

    const itemDeleteBtn = document.getElementById('bc-item-delete');
    if (itemDeleteBtn) {
        itemDeleteBtn.addEventListener('click', async () => {
            if (bcSelectedItemIndex === null) {
                return;
            }
            bcState.items.splice(bcSelectedItemIndex, 1);
            await saveBroadcastClockItems();
            clearBroadcastClockItemForm();
        });
    }

    const itemElementSelect = document.getElementById('bc-item-element');
    if (itemElementSelect) {
        itemElementSelect.addEventListener('change', () => {
            renderBroadcastClockItemFormFields();
        });
    }
    ['bc-item-auto-create-ai-ai', 'bc-item-auto-create-ai-co'].forEach((chkId) => {
        const el = document.getElementById(chkId);
        if (el) {
            el.addEventListener('change', (event) => {
                syncBcItemAutoAiCheckboxes(Boolean(event.target.checked));
            });
        }
    });

    const fileSelectBtn = document.getElementById('bc-item-file-select');
    if (fileSelectBtn) {
        fileSelectBtn.addEventListener('click', async () => {
            await openBroadcastClockFileOverlay('bc-item-file-path');
        });
    }

    const fileClearBtn = document.getElementById('bc-item-file-clear');
    if (fileClearBtn) {
        fileClearBtn.addEventListener('click', () => {
            const filePathInput = document.getElementById('bc-item-file-path');
            if (filePathInput) {
                filePathInput.value = '';
            }
        });
    }

    const itemSendPromptBtn = document.getElementById('bc-item-send-prompt');
    if (itemSendPromptBtn) {
        itemSendPromptBtn.addEventListener('click', async () => {
            await sendAiPromptFromMainItem();
        });
    }

    const itemScrapeWebsitesBtn = document.getElementById('bc-item-ai-scrape-websites');
    if (itemScrapeWebsitesBtn) {
        itemScrapeWebsitesBtn.addEventListener('click', async () => {
            await scrapeWebsitesForMainAiItem();
        });
    }

    const itemCreateAudioBtn = document.getElementById('bc-item-create-audio');
    if (itemCreateAudioBtn) {
        itemCreateAudioBtn.addEventListener('click', async () => {
            await createAudioFromMainItem();
        });
    }

    const itemContentCreateAudioBtn = document.getElementById('bc-item-content-create-audio');
    if (itemContentCreateAudioBtn) {
        itemContentCreateAudioBtn.addEventListener('click', async () => {
            await createAudioFromMainItem();
        });
    }

    const combinationTypeSelect = document.getElementById('bc-combination-type');
    if (combinationTypeSelect) {
        combinationTypeSelect.addEventListener('change', () => {
            fillCombinationItemForm(readCombinationItemForm());
        });
    }

    const combinationFileSelectBtn = document.getElementById('bc-combination-file-select');
    if (combinationFileSelectBtn) {
        combinationFileSelectBtn.addEventListener('click', async () => {
            await openBroadcastClockFileOverlay('bc-combination-file-path');
        });
    }

    const combinationFileClearBtn = document.getElementById('bc-combination-file-clear');
    if (combinationFileClearBtn) {
        combinationFileClearBtn.addEventListener('click', () => {
            const filePathInput = document.getElementById('bc-combination-file-path');
            if (filePathInput) {
                filePathInput.value = '';
            }
        });
    }

    const combinationSendPromptBtn = document.getElementById('bc-combination-send-prompt');
    if (combinationSendPromptBtn) {
        combinationSendPromptBtn.addEventListener('click', async () => {
            await sendAiPromptFromCombinationItem();
        });
    }

    const combinationScrapeWebsitesBtn = document.getElementById('bc-combination-ai-scrape-websites');
    if (combinationScrapeWebsitesBtn) {
        combinationScrapeWebsitesBtn.addEventListener('click', async () => {
            await scrapeWebsitesForCombinationItem();
        });
    }

    const combinationAiCreateAudioBtn = document.getElementById('bc-combination-create-audio');
    if (combinationAiCreateAudioBtn) {
        combinationAiCreateAudioBtn.addEventListener('click', async () => {
            await createAudioFromCombinationItem('AI Content');
        });
    }
    const combinationContentCreateAudioBtn = document.getElementById('bc-combination-content-create-audio');
    if (combinationContentCreateAudioBtn) {
        combinationContentCreateAudioBtn.addEventListener('click', async () => {
            await createAudioFromCombinationItem('Content');
        });
    }

    const combinationIsBedCheckbox = document.getElementById('bc-combination-is-bed');
    if (combinationIsBedCheckbox) {
        combinationIsBedCheckbox.addEventListener('change', () => {
            fillCombinationItemForm(readCombinationItemForm());
        });
    }

    const combinationHasRunningBedCheckbox = document.getElementById('bc-combination-has-running-bed');
    if (combinationHasRunningBedCheckbox) {
        combinationHasRunningBedCheckbox.addEventListener('change', () => {
            fillCombinationItemForm(readCombinationItemForm());
        });
    }

    const combinationNewBtn = document.getElementById('bc-combination-new');
    if (combinationNewBtn) {
        combinationNewBtn.addEventListener('click', () => {
            bcCombinationEditingIndex = null;
            renderCombinationElementEditor(getCurrentBroadcastClockItemDraft());
        });
    }

    const combinationSaveBtn = document.getElementById('bc-combination-save');
    if (combinationSaveBtn) {
        combinationSaveBtn.addEventListener('click', saveCombinationItemFromForm);
    }

    const combinationEditBtn = document.getElementById('bc-combination-edit');
    if (combinationEditBtn) {
        combinationEditBtn.addEventListener('click', () => {
            const draftItem = getCurrentBroadcastClockItemDraft();
            const combinationItems = normalizeCombinationConfig(draftItem.combination_config).items;
            if (bcCombinationEditingIndex === null || !combinationItems[bcCombinationEditingIndex]) {
                return;
            }
            fillCombinationItemForm(combinationItems[bcCombinationEditingIndex]);
        });
    }

    const combinationDeleteBtn = document.getElementById('bc-combination-delete');
    if (combinationDeleteBtn) {
        combinationDeleteBtn.addEventListener('click', deleteCombinationItemFromForm);
    }

    const fileCloseBtn = document.getElementById('bc-file-close');
    if (fileCloseBtn) {
        fileCloseBtn.addEventListener('click', closeBroadcastClockFileOverlay);
    }

    const copyCloseBtn = document.getElementById('bc-copy-close');
    if (copyCloseBtn) {
        copyCloseBtn.addEventListener('click', closeBroadcastClockCopyOverlay);
    }

    const copyCancelBtn = document.getElementById('bc-copy-cancel');
    if (copyCancelBtn) {
        copyCancelBtn.addEventListener('click', closeBroadcastClockCopyOverlay);
    }

    const copyOkBtn = document.getElementById('bc-copy-ok');
    if (copyOkBtn) {
        copyOkBtn.addEventListener('click', async () => {
            await copyBroadcastClock();
        });
    }

    const itemCopyCloseBtn = document.getElementById('bc-item-copy-close');
    if (itemCopyCloseBtn) {
        itemCopyCloseBtn.addEventListener('click', closeBroadcastClockItemCopyOverlay);
    }

    const itemCopyCancelBtn = document.getElementById('bc-item-copy-cancel');
    if (itemCopyCancelBtn) {
        itemCopyCancelBtn.addEventListener('click', closeBroadcastClockItemCopyOverlay);
    }

    const itemCopyOkBtn = document.getElementById('bc-item-copy-ok');
    if (itemCopyOkBtn) {
        itemCopyOkBtn.addEventListener('click', async () => {
            await copyBroadcastClockItemToTarget();
        });
    }

    const fileSearch = document.getElementById('bc-file-search');
    const fileSearchReset = document.getElementById('bc-file-search-reset');
    if (fileSearch) {
        fileSearch.addEventListener('input', () => {
            filterBroadcastClockFileList(fileSearch.value);
        });
        fileSearch.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                fileSearch.value = '';
                filterBroadcastClockFileList('');
            }
        });
    }
    if (fileSearchReset && fileSearch) {
        fileSearchReset.addEventListener('click', () => {
            fileSearch.value = '';
            filterBroadcastClockFileList('');
        });
    }

    initializeAudioSettingsOverlay();
}

function setBroadcastClockView(viewName) {
    bcCurrentView = viewName || 'overview';
    document.querySelectorAll('[data-bc-view]').forEach((button) => {
        button.classList.toggle('is-active', button.dataset.bcView === bcCurrentView);
    });
    document.querySelectorAll('[data-bc-view-panel]').forEach((panel) => {
        panel.classList.toggle('is-active', panel.dataset.bcViewPanel === bcCurrentView);
    });
}

async function loadBroadcastClockData(clockId, opts = {}) {
    const preserveEditorSelection = opts.preserveEditorSelection === true || isBroadcastClockEditorOpen();
    const pinnedClockId = bcItemsEditingClockId || null;
    const requestedClockId = clockId ?? pinnedClockId ?? selectedClockId ?? null;
    const query = requestedClockId ? `?clock_id=${requestedClockId}` : '';
    const response = await fetch(`broadcast-clock-data.php${query}`);
    if (!response.ok) {
        console.error('Could not load broadcast clock data');
        return;
    }
    const data = await response.json();
    bcState.optionsByGroup = groupOptionsByName(data.options || []);
    bcState.settings = data.settings || {};
    applyMixerLocalMonitorMasterGain();
    bcState.clocks = data.clocks || [];
    availableBroadcastClocks = bcState.clocks;
    bcState.items = (data.items || []).map(normalizeBroadcastClockItem);

    await loadBedsList();

    const requestedClockExists = requestedClockId
        && bcState.clocks.some((clock) => broadcastClockIdsEqual(clock.id, requestedClockId));
    let resolvedClockId = requestedClockExists ? requestedClockId : null;
    if (!resolvedClockId && preserveEditorSelection) {
        resolvedClockId = pinnedClockId || selectedClockId || null;
    }
    if (!resolvedClockId) {
        const timeResolvedClock = resolveBroadcastClockForDate(getCurrentSystemDate());
        if (timeResolvedClock?.id) {
            resolvedClockId = timeResolvedClock.id;
        } else {
            const standardClock = bcState.clocks.find((clock) => isBcTruthy(clock.is_standard));
            resolvedClockId = standardClock ? standardClock.id : (bcState.clocks[0] ? bcState.clocks[0].id : null);
        }
    }

    selectedClockId = resolvedClockId || null;
    if (preserveEditorSelection && selectedClockId) {
        bcItemsEditingClockId = selectedClockId;
    }
    renderBcListOverlay();
    renderBroadcastClockOverview();
    renderBroadcastClockSettings();
    renderBroadcastClockList();
    renderBroadcastClockDetails();
    renderBroadcastClockItems();
    syncCreateAiContentCheckboxesFromBcState();
    updateBroadcastClockItemsTargetLabel();
}

async function initializeCurrentBroadcastClockDisplay() {
    try {
        const response = await fetch('broadcast-clock-data.php');
        if (!response.ok) {
            updateCurrentBroadcastClockDisplay(null);
            return;
        }

        const data = await response.json();
        const clocks = data.clocks || [];
        bcState.settings = data.settings || bcState.settings || {};
        applyMixerLocalMonitorMasterGain();
        bcState.optionsByGroup = groupOptionsByName(data.options || []);
        bcState.clocks = clocks;
        availableBroadcastClocks = clocks;
        const initialClock =
            resolveBroadcastClockForDate(getCurrentSystemDate()) ||
            clocks.find((clock) => clock.id === selectedClockId) ||
            clocks.find((clock) => isBcTruthy(clock.is_standard)) ||
            clocks[0] ||
            null;

        selectedClockId = initialClock?.id || null;
        updateCurrentBroadcastClockDisplay(initialClock);
    } catch (error) {
        console.error('Could not initially load current broadcast clock', error);
        updateCurrentBroadcastClockDisplay(null);
    }
}

function groupOptionsByName(options) {
    const grouped = {};
    options.forEach((opt) => {
        if (!grouped[opt.group_name]) {
            grouped[opt.group_name] = [];
        }
        grouped[opt.group_name].push(opt);
    });
    return grouped;
}

function isBcTruthy(value) {
    return value === true || value === 1 || value === '1';
}

async function loadBedsList() {
    try {
        const response = await fetchJsonNoStore('list-audio.php?folder=Beds');
        if (response.ok) {
            const data = await response.json();
            bcState.beds = Array.isArray(data) ? data : [];
        }
    } catch (e) {
        bcState.beds = [];
    }
}

function renderBcListOverlay() {
    if (!bcListOverlayState.group) {
        return;
    }
    renderOptionList('bc-list-items', bcListOverlayState.group, bcListOverlayState.allowDefault);
}

function openBcListOverlay(group, title, allowDefault) {
    const overlay = document.getElementById('bc-list-overlay');
    const titleEl = document.getElementById('bc-list-title');
    const input = document.getElementById('bc-list-input');
    if (!overlay || !titleEl || !input) {
        return;
    }

    bcListOverlayState.group = group;
    bcListOverlayState.allowDefault = allowDefault;
    bcListOverlayState.allowAdd = true;
    bcListOverlayState.selectedValue = null;
    titleEl.textContent = title;
    input.value = '';
    renderOptionList('bc-list-items', group, allowDefault);
    setSubOverlayVisible(overlay, true);
}

function closeBcListOverlay() {
    const overlay = document.getElementById('bc-list-overlay');
    if (!overlay) {
        return;
    }
    setSubOverlayVisible(overlay, false);
    bcListOverlayState.group = null;
    bcListOverlayState.selectedValue = null;
}

function renderOptionList(containerId, groupName, allowDefault) {
    const container = document.getElementById(containerId);
    const input = document.getElementById('bc-list-input');
    if (!container) {
        return;
    }
    container.innerHTML = '';
    const options = getGroupOptions(groupName);
    if (!options.length) {
        container.innerHTML = '<div class="bc-simple-row"><span class="bc-card-meta">No values available.</span></div>';
        return;
    }

    options.forEach((opt) => {
        const row = document.createElement('div');
        row.className = 'bc-simple-row';
        if (bcListOverlayState.selectedValue === opt.value) {
            row.classList.add('is-selected');
        }

        const main = document.createElement('div');
        main.className = 'bc-card-main';

        if (allowDefault) {
            const radio = document.createElement('input');
            radio.type = 'radio';
            radio.name = `${groupName}-default`;
            radio.checked = isBcTruthy(opt.is_default);
            radio.addEventListener('change', async (event) => {
                event.stopPropagation();
                await saveBroadcastOption('setDefault', groupName, opt.value);
                await loadBroadcastClockData(selectedClockId);
            });
            main.appendChild(radio);
        }

        const text = document.createElement('div');
        text.innerHTML = `
            <span class="bc-card-title">${escapeHtml(opt.value)}</span>
            <span class="bc-card-meta">${allowDefault && isBcTruthy(opt.is_default) ? 'Default value' : 'Configured value'}</span>
        `;
        main.prepend(text);
        row.appendChild(main);

        row.addEventListener('click', () => {
            bcListOverlayState.selectedValue = opt.value;
            if (input) {
                input.value = opt.value;
            }
            renderOptionList(containerId, groupName, allowDefault);
        });
        row.addEventListener('dblclick', () => {
            bcListOverlayState.selectedValue = opt.value;
            if (input) {
                input.value = opt.value;
            }
            renderOptionList(containerId, groupName, allowDefault);
        });

        if (groupName === 'clock_hour') {
            row.style.cursor = 'default';
        }

        container.appendChild(row);
    });
}

function renderBroadcastClockOverview() {
    const currentTitle = document.getElementById('bc-current-clock-title');
    const currentMeta = document.getElementById('bc-current-clock-meta');
    const currentDay = document.querySelector('.bc-current-day');
    const currentHour = document.querySelector('.bc-current-hour');
    const currentState = document.querySelector('.bc-current-state');
    const selectedClock = bcState.clocks.find((clock) => clock.id === selectedClockId) || null;
    const now = getCurrentSystemDate();
    updateCurrentBroadcastClockDisplay(selectedClock);

    if (currentDay) {
        currentDay.textContent = now.toLocaleDateString('en-US', { weekday: 'long' });
    }
    if (currentHour) {
        currentHour.textContent = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    }

    if (!selectedClock) {
        if (currentTitle) {
            currentTitle.textContent = 'No clock selected';
        }
        if (currentMeta) {
            currentMeta.textContent = 'The automatic assignment will be implemented later. This preview remains a placeholder.';
        }
        if (currentState) {
            currentState.textContent = 'Placeholder';
        }
        return;
    }

    if (currentTitle) {
        currentTitle.textContent = selectedClock.name;
    }
    if (currentMeta) {
        currentMeta.textContent = formatClockMeta(selectedClock);
    }
    if (currentState) {
        currentState.textContent = isBcTruthy(selectedClock.is_standard) ? 'Standard' : 'Selected';
    }
}

function renderBroadcastClockSettings() {
    const fastCrossfadeInput = document.getElementById('bc-setting-fast-crossfade');
    const totpStartBeforeInput = document.getElementById('bc-setting-totp-start-before');
    const totpFadeLengthInput = document.getElementById('bc-setting-totp-fade-length');
    const totpNewClockOffsetInput = document.getElementById('bc-setting-totp-new-clock-offset');
    const musicPlayingLockShell = document.getElementById('bc-music-playing-lock-shell');
    const musicLockCatSelect = document.getElementById('bc-music-lock-category-select');
    const jinglesLockedMinutesInput = document.getElementById('bc-setting-jingles-locked-minutes');
    const fullPowerAutoCheckbox = document.getElementById('bc-setting-full-power-auto');
    const musicLoggingCheckbox = document.getElementById('bc-setting-music-logging');
    const settingsCreateAiCheckbox = document.getElementById('bc-setting-create-ai-content');
    const chatGptModelSelect = document.getElementById('bc-setting-chatgpt-model');
    const chatGptKeyInput = document.getElementById('bc-setting-chatgpt-key');
    const elevenLabsKeyInput = document.getElementById('bc-setting-elevenlabs-key');
    const deepSeekModelSelect = document.getElementById('bc-setting-deepseek-model');
    const deepSeekKeyInput = document.getElementById('bc-setting-deepseek-key');
    if (!fastCrossfadeInput || !totpStartBeforeInput || !totpFadeLengthInput || !totpNewClockOffsetInput || !musicPlayingLockShell || !musicLockCatSelect || !jinglesLockedMinutesInput || !fullPowerAutoCheckbox || !musicLoggingCheckbox || !settingsCreateAiCheckbox || !chatGptModelSelect || !chatGptKeyInput || !elevenLabsKeyInput || !deepSeekModelSelect || !deepSeekKeyInput) {
        return;
    }

    fastCrossfadeInput.value = String(getBroadcastSettingNumber('crossfade_after_fast_ending_seconds', 1.5));
    const stationNameInput = document.getElementById('bc-setting-station-name');
    if (stationNameInput) {
        stationNameInput.value = String(bcState.settings?.station_name || '');
    }
    totpStartBeforeInput.value = String(getBroadcastSettingNumber('broadcast_clock_start_before_totp_seconds', 3));
    totpFadeLengthInput.value = String(getBroadcastSettingNumber('totp_fade_length_seconds', 10));
    totpNewClockOffsetInput.value = String(getBroadcastSettingNumber('totp_new_clock_start_after_fade_start_seconds', 4));
    const musicCats = collectMusicCategoryOptionValues();
    if (!musicCats.length) {
        musicPlayingLockShell.hidden = true;
    } else {
        musicPlayingLockShell.hidden = false;
        rebuildMusicPlayingLockDraftFromSettings();
        initMusicPlayingLockCategoryControlsOnce();
        populateMusicPlayingLockCategorySelect(musicLockCatSelect, musicCats);
        const allowed = new Set(musicCats);
        Object.keys(bcMusicPlayingLockDraft).forEach((k) => {
            if (!allowed.has(k)) {
                delete bcMusicPlayingLockDraft[k];
            }
        });
        musicCats.forEach((cat) => {
            if (!(cat in bcMusicPlayingLockDraft)) {
                bcMusicPlayingLockDraft[cat] = 0;
            }
        });
        if (!musicCats.includes(String(musicLockCatSelect.value || ''))) {
            musicLockCatSelect.value = musicCats[0];
        }
        bcMusicLockSelectPreviousCat = musicLockCatSelect.value;
        syncMusicPlayingLockMinutesInputFromDraft();
    }
    jinglesLockedMinutesInput.value = String(getBroadcastSettingNumber('jingles_locked_from_playing_minutes', 0));
    populateSelect(chatGptModelSelect, getChatGptModelOptions());
    ensureChatGptModelSelection(chatGptModelSelect, String((bcState.settings && bcState.settings.chatgpt_model) || 'gpt-5-mini'));
    chatGptKeyInput.value = String((bcState.settings && bcState.settings.chatgpt_key) || '');
    elevenLabsKeyInput.value = String((bcState.settings && bcState.settings.elevenlabs_key) || '');
    populateSelect(deepSeekModelSelect, getFallbackDeepSeekModelOptions());
    ensureDeepSeekModelSelection(deepSeekModelSelect, String((bcState.settings && bcState.settings.deepseek_model) || 'deepseek-chat'));
    deepSeekKeyInput.value = String((bcState.settings && bcState.settings.deepseek_key) || '');
    fullPowerAutoCheckbox.checked = isBroadcastSettingTruthy('full_power_when_automatic_broadcast');
    musicLoggingCheckbox.checked = isBroadcastSettingTruthy('music_logging_enabled');
    const micMixMinusCheckbox = document.getElementById('bc-setting-mic-mix-minus');
    const browserMonitorMutedCheckbox = document.getElementById('bc-setting-browser-monitor-muted');
    const micEchoCancellationCheckbox = document.getElementById('bc-setting-mic-echo-cancellation');
    if (micMixMinusCheckbox) {
        micMixMinusCheckbox.checked = isMicMixMinusLocalMonitorEnabled();
    }
    if (browserMonitorMutedCheckbox) {
        browserMonitorMutedCheckbox.checked = isBroadcastSettingTruthy('browser_local_monitor_muted');
    }
    if (micEchoCancellationCheckbox) {
        micEchoCancellationCheckbox.checked = isMicEchoCancellationEnabled();
    }
    syncCreateAiContentCheckboxElements(isBroadcastSettingTruthy('create_ai_content_enabled'));
    void ensureChatGptModelOptionsLoaded();
}

async function saveBroadcastClockSettings() {
    const fastCrossfadeInput = document.getElementById('bc-setting-fast-crossfade');
    const totpStartBeforeInput = document.getElementById('bc-setting-totp-start-before');
    const totpFadeLengthInput = document.getElementById('bc-setting-totp-fade-length');
    const totpNewClockOffsetInput = document.getElementById('bc-setting-totp-new-clock-offset');
    const musicPlayingLockShell = document.getElementById('bc-music-playing-lock-shell');
    const musicLockCatSelect = document.getElementById('bc-music-lock-category-select');
    const musicLockMinutesEl = document.getElementById('bc-music-lock-category-minutes');
    const jinglesLockedMinutesInput = document.getElementById('bc-setting-jingles-locked-minutes');
    const stationNameInput = document.getElementById('bc-setting-station-name');
    const fullPowerAutoCheckbox = document.getElementById('bc-setting-full-power-auto');
    const musicLoggingCheckbox = document.getElementById('bc-setting-music-logging');
    const micMixMinusCheckbox = document.getElementById('bc-setting-mic-mix-minus');
    const browserMonitorMutedCheckbox = document.getElementById('bc-setting-browser-monitor-muted');
    const micEchoCancellationCheckbox = document.getElementById('bc-setting-mic-echo-cancellation');
    const settingsCreateAiCheckbox = document.getElementById('bc-setting-create-ai-content');
    const chatGptModelSelect = document.getElementById('bc-setting-chatgpt-model');
    const chatGptKeyInput = document.getElementById('bc-setting-chatgpt-key');
    const elevenLabsKeyInput = document.getElementById('bc-setting-elevenlabs-key');
    const deepSeekModelSelect = document.getElementById('bc-setting-deepseek-model');
    const deepSeekKeyInput = document.getElementById('bc-setting-deepseek-key');
    if (!fastCrossfadeInput || !totpStartBeforeInput || !totpFadeLengthInput || !totpNewClockOffsetInput || !musicPlayingLockShell || !musicLockCatSelect || !musicLockMinutesEl || !jinglesLockedMinutesInput || !fullPowerAutoCheckbox || !musicLoggingCheckbox || !settingsCreateAiCheckbox || !chatGptModelSelect || !chatGptKeyInput || !elevenLabsKeyInput || !deepSeekModelSelect || !deepSeekKeyInput) {
        return;
    }

    if (!musicPlayingLockShell.hidden) {
        persistMinutesForCategory(musicLockCatSelect.value, musicLockMinutesEl.value);
    }

    const musicCats = collectMusicCategoryOptionValues();
    const musicLockedFromPlayingByCategory = {};
    musicCats.forEach((cat) => {
        musicLockedFromPlayingByCategory[cat] = clampMusicPlayingLockMinutes(bcMusicPlayingLockDraft[cat] ?? 0);
    });

    const crossfadeAfterFastEndingSeconds = Math.max(0, Math.min(60, Number(fastCrossfadeInput.value) || 0));
    const broadcastClockStartBeforeTotpSeconds = Math.max(0, Math.min(600, Number(totpStartBeforeInput.value) || 0));
    const totpFadeLengthSeconds = Math.max(1, Math.min(120, Number(totpFadeLengthInput.value) || 10));
    let totpNewClockOffsetSeconds = Math.max(0, Math.min(120, Number(totpNewClockOffsetInput.value) || 0));
    if (totpNewClockOffsetSeconds > totpFadeLengthSeconds) {
        totpNewClockOffsetSeconds = totpFadeLengthSeconds;
        totpNewClockOffsetInput.value = String(totpNewClockOffsetSeconds);
    }
    const jinglesLockedFromPlayingMinutes = Math.max(0, Math.min(1440, Number(jinglesLockedMinutesInput.value) || 0));
    const stationName = (stationNameInput?.value || '').trim();
    const chatGptModel = chatGptModelSelect.value || 'gpt-5-mini';
    const chatGptKey = (chatGptKeyInput.value || '').trim();
    const deepSeekModel = deepSeekModelSelect.value || 'deepseek-chat';
    const deepSeekKey = (deepSeekKeyInput.value || '').trim();
    const elevenLabsKey = (elevenLabsKeyInput.value || '').trim();
    const fullPowerWhenAutomatic = !!(fullPowerAutoCheckbox && fullPowerAutoCheckbox.checked);
    const musicLoggingEnabled = !!(musicLoggingCheckbox && musicLoggingCheckbox.checked);
    const micMixMinusLocalMonitor = micMixMinusCheckbox ? micMixMinusCheckbox.checked : true;
    const browserLocalMonitorMuted = !!(browserMonitorMutedCheckbox && browserMonitorMutedCheckbox.checked);
    const micEchoCancellation = !!(micEchoCancellationCheckbox && micEchoCancellationCheckbox.checked);
    const createAiContentEnabled = !!(settingsCreateAiCheckbox && settingsCreateAiCheckbox.checked);

    const response = await fetch('broadcast-clock-settings.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            action: 'save',
            station_name: stationName,
            crossfade_after_fast_ending_seconds: crossfadeAfterFastEndingSeconds,
            broadcast_clock_start_before_totp_seconds: broadcastClockStartBeforeTotpSeconds,
            totp_fade_length_seconds: totpFadeLengthSeconds,
            totp_new_clock_start_after_fade_start_seconds: totpNewClockOffsetSeconds,
            music_locked_from_playing_by_category: musicLockedFromPlayingByCategory,
            jingles_locked_from_playing_minutes: jinglesLockedFromPlayingMinutes,
            chatgpt_model: chatGptModel,
            chatgpt_key: chatGptKey,
            deepseek_model: deepSeekModel,
            deepseek_key: deepSeekKey,
            elevenlabs_key: elevenLabsKey,
            full_power_when_automatic_broadcast: fullPowerWhenAutomatic,
            music_logging_enabled: musicLoggingEnabled,
            mic_mix_minus_local_monitor: micMixMinusLocalMonitor,
            browser_local_monitor_muted: browserLocalMonitorMuted,
            mic_echo_cancellation: micEchoCancellation,
            create_ai_content_enabled: createAiContentEnabled
        })
    });
    if (!response.ok) {
        return;
    }

    const data = await response.json();
    bcState.settings = data.settings || bcState.settings;
    applyMixerLocalMonitorMasterGain();
    if (broadcastPlayer.running && !broadcastPlayer.paused) {
        maybeApplyAutomatedBroadcastFullMixerPower();
    }
    await applyMicMixerOutputSettings();
    renderBroadcastClockSettings();
    setBroadcastClockView('overview');
}

function updateCurrentBroadcastClockDisplay(clock) {
    const currentClockName = document.getElementById('current-broadcast-clock-name');
    if (!currentClockName) {
        return;
    }
    currentClockName.textContent = clock && clock.name ? clock.name : '-';
    currentClockName.title = clock && clock.name ? clock.name : '-';
}

async function syncCurrentBroadcastClockSelection() {
    if (isBroadcastClockEditorOpen()) {
        return;
    }

    const resolvedClock = resolveBroadcastClockForDate(getCurrentSystemDate());
    if (!resolvedClock?.id || resolvedClock.id === selectedClockId) {
        return;
    }

    selectedClockId = resolvedClock.id;
    updateCurrentBroadcastClockDisplay(resolvedClock);

    if (!broadcastPlayer.running) {
        await loadBroadcastClockData(resolvedClock.id);
    }
}

function getSelectedBroadcastClock() {
    return availableBroadcastClocks.find((clock) => clock.id === selectedClockId)
        || bcState.clocks.find((clock) => clock.id === selectedClockId)
        || null;
}

function getBroadcastClockCandidates() {
    return availableBroadcastClocks.length ? availableBroadcastClocks : (bcState.clocks || []);
}

function formatClockDateValue(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function getBroadcastHourToken(date) {
    return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}-${date.getHours()}`;
}

function resolveBroadcastClockForDate(date) {
    const clocks = getBroadcastClockCandidates();
    const targetHour = normalizeClockHour(date.getHours());
    const targetDate = formatClockDateValue(date);
    const hourMatches = clocks.filter((clock) => normalizeClockHour(clock.hour) === targetHour);
    const exactDateMatch = hourMatches.find((clock) => clock.date === targetDate);
    if (exactDateMatch) {
        return exactDateMatch;
    }
    const floatingMatch = hourMatches.find((clock) => !clock.date);
    if (floatingMatch) {
        return floatingMatch;
    }
    return clocks.find((clock) => isBcTruthy(clock.is_standard)) || null;
}

function getCurrentClockItemsSorted() {
    return (bcState.items || []).slice().sort((a, b) => {
        const minuteDiff = (Number(a.minute) || 0) - (Number(b.minute) || 0);
        if (minuteDiff !== 0) {
            return minuteDiff;
        }
        return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
    });
}

/** Same schema as enqueueScheduledClockItems: `${hourKey}-${minute}-${indexInMinute}`. */
function broadcastScheduleKeyForClockItem(hourKey, sortedItems, item) {
    const minute = Number(item.minute);
    const sameMinuteItems = sortedItems.filter((x) => Number(x.minute) === minute);
    const indexInMinute = sameMinuteItems.findIndex((x) => x === item);
    if (indexInMinute < 0) {
        return null;
    }
    return `${hourKey}-${minute}-${indexInMinute}`;
}

async function ensureBroadcastClockLoaded(clockId) {
    let targetId = clockId || selectedClockId || null;
    if (!targetId) {
        await loadBroadcastClockData(null);
        targetId = selectedClockId || null;
        if (!targetId) {
            return false;
        }
    }
    if (selectedClockId !== targetId || !bcState.items.length) {
        await loadBroadcastClockData(targetId);
    }
    return true;
}

function getBroadcastClockPool(group) {
    if (group === 'jingle') {
        return [4, 5];
    }
    if (group === 'content') {
        return [2, 3];
    }
    return [0, 1];
}

function getBroadcastClockOverflowPool(group) {
    if (group === 'content') {
        return [6];
    }
    return [];
}

function getNextBroadcastClockChannel(group, options = {}) {
    const { allowOccupiedFallback = true } = options;
    const pool = getBroadcastClockPool(group);
    const overflowPool = getBroadcastClockOverflowPool(group);
    const lastChannel = broadcastPlayer.lastChannels[group];
    const preferredChannel = lastChannel === pool[0] ? pool[1] : pool[0];
    const fallbackChannel = preferredChannel === pool[0] ? pool[1] : pool[0];
    const candidateChannels = [preferredChannel, fallbackChannel].concat(overflowPool);
    const reservedChannels = new Set(
        [broadcastPlayer.activeEntry, broadcastPlayer.overlappingEntry, broadcastPlayer.preloadedEntry, broadcastPlayer.bufferedEntry, broadcastPlayer.backgroundBedEntry]
            .filter(Boolean)
            .map((entry) => entry.channelIndex)
    );
    const totpOutgoing = broadcastPlayer.totpHandoff?.outgoingChannelIndex;
    if (Number.isInteger(totpOutgoing) && totpOutgoing >= 0 && totpOutgoing <= 6) {
        reservedChannels.add(totpOutgoing);
    }
    channels.forEach((channel, channelIndex) => {
        if (channel?.pendingUnloadTimeout) {
            reservedChannels.add(channelIndex);
        }
    });
    if (broadcastPlayer.totpHandoff?.outgoingChannelIndex != null) {
        channels.forEach((channel, channelIndex) => {
            if (channelIndex > 6) {
                return;
            }
            if (
                channelIndex !== broadcastPlayer.totpHandoff.outgoingChannelIndex
                && channelHasBroadcastMedia(channelIndex)
            ) {
                reservedChannels.add(channelIndex);
            }
        });
    }

    const chosenChannel = candidateChannels.find((channelIndex) =>
        channelIsAvailableForBroadcastAllocation(channelIndex, reservedChannels)
    ) || overflowPool.find((channelIndex) =>
        channelIsAvailableForBroadcastAllocation(channelIndex, reservedChannels)
    );

    if (chosenChannel !== undefined) {
        logBroadcastCombination('chooseChannel', {
            group,
            allowOccupiedFallback,
            chosenChannel,
            mode: 'free-or-idle'
        });
        broadcastPlayer.lastChannels[group] = chosenChannel;
        return chosenChannel;
    }

    if (!allowOccupiedFallback) {
        logBroadcastCombination('noFreeChannel', {
            group,
            allowOccupiedFallback,
            reservedChannels: Array.from(reservedChannels),
            candidateChannels
        });
        return null;
    }

    const occupiedFallbackChannel = candidateChannels.find((channelIndex) =>
        channelIsAvailableForBroadcastAllocation(channelIndex, reservedChannels)
    );
    if (occupiedFallbackChannel === undefined) {
        logBroadcastCombination('noFreeChannel', {
            group,
            allowOccupiedFallback,
            reservedChannels: Array.from(reservedChannels),
            candidateChannels
        });
        return null;
    }
    logBroadcastCombination('chooseChannel', {
        group,
        allowOccupiedFallback,
        chosenChannel: occupiedFallbackChannel,
        mode: 'occupied-fallback'
    });
    broadcastPlayer.lastChannels[group] = occupiedFallbackChannel;
    return occupiedFallbackChannel;
}

function channelHasBroadcastMedia(channelIndex) {
    const channel = channels[channelIndex];
    return Boolean(channel && (channel.fileName || channel.mediaPath));
}

function channelIsAvailableForBroadcastAllocation(channelIndex, reservedChannels) {
    if (!Number.isInteger(channelIndex) || channelIndex < 0 || channelIndex > 6) {
        return false;
    }
    if (reservedChannels.has(channelIndex)) {
        return false;
    }
    const channel = channels[channelIndex];
    if (!channel || channel.isPlaying) {
        return false;
    }
    return !channelHasBroadcastMedia(channelIndex);
}

function unloadInactiveBroadcastChannels(excludedChannelIndices = []) {
    const exclude = new Set(
        excludedChannelIndices.filter((n) => Number.isInteger(n) && n >= 0 && n < 8)
    );
    [0, 1, 2, 3, 4, 5, 6].forEach((channelIndex) => {
        if (exclude.has(channelIndex)) {
            return;
        }
        const channel = channels[channelIndex];
        if (!channel) {
            return;
        }
        if (channel.isPlaying || channelHasBroadcastMedia(channelIndex) || channel.pendingUnloadTimeout) {
            unloadChannel(channelIndex, { leaveFaderAtZero: true });
        } else {
            stopFade(channelIndex);
            updateFader(channelIndex, 0);
        }
    });
}

function channelHasStartedPlayback(channelIndex) {
    const channel = channels[channelIndex];
    return Boolean(channel && channel.hasPlayedSinceLoad);
}

function channelIsActivelyPlaying(channelIndex) {
    const channel = channels[channelIndex];
    return Boolean(channel?.audio && channel.isPlaying && !channel.audio.paused);
}

function channelPlaybackHasFinished(channelIndex) {
    const channel = channels[channelIndex];
    if (!channel?.audio) {
        return false;
    }
    return Boolean(
        channel.hasPlayedSinceLoad
        && !channel.isPlaying
        && (channel.currentTime === 0 || channel.audio.ended)
    );
}

/** Unloads prepared followers (preload/buffer), not active channel — e.g. after program clock or hour change. */
function resetBroadcastPlaybackPrefetchState() {
    if (broadcastPlayer.preloadedEntry) {
        try {
            unloadChannel(broadcastPlayer.preloadedEntry.channelIndex);
        } catch (e) {
            console.error('Prefetch preload unload:', e);
        }
        broadcastPlayer.preloadedEntry = null;
    }
    if (broadcastPlayer.bufferedEntry) {
        try {
            unloadChannel(broadcastPlayer.bufferedEntry.channelIndex);
        } catch (e) {
            console.error('Prefetch buffer unload:', e);
        }
        broadcastPlayer.bufferedEntry = null;
    }
}

function clearBroadcastRuntimeState(resetQueue = true) {
    if (resetQueue) {
        broadcastPlayer.queue = [];
        broadcastPlayer.processedScheduleKeys.clear();
        broadcastPlayer.prestartedHourState = null;
    }
    resetBroadcastPlaybackPrefetchState();
    broadcastPlayer.activeEntry = null;
    broadcastPlayer.overlappingEntry = null;
    broadcastPlayer.backgroundBedEntry = null;
    broadcastPlayer.transitionInProgress = false;
    broadcastPlayer.lastHourKey = null;
    clearRunningBedFollowerHandoffState();
    broadcastPlayer.lastChannels = { music: null, content: null, jingle: null };
    broadcastPlayer.combinationLiveSequence = null;
}

function clearTotpHandoff() {
    const handoff = broadcastPlayer.totpHandoff;
    if (handoff?.outgoingUnloadTimeoutId) {
        window.clearTimeout(handoff.outgoingUnloadTimeoutId);
    }
    broadcastPlayer.totpHandoff = null;
}

function clearPendingTotpRestart() {
    const pending = broadcastPlayer.pendingTotpRestart;
    if (pending?.fadeTimeoutId) {
        window.clearTimeout(pending.fadeTimeoutId);
    }
    if (pending?.newClockTimeoutId) {
        window.clearTimeout(pending.newClockTimeoutId);
    }
    if (pending?.restartTimeoutId) {
        window.clearTimeout(pending.restartTimeoutId);
    }
    if (pending?.outgoingUnloadTimeoutId) {
        window.clearTimeout(pending.outgoingUnloadTimeoutId);
    }
    broadcastPlayer.pendingTotpRestart = null;
    if (broadcastPlayer.pendingTotpCleanupTimeoutId) {
        window.clearTimeout(broadcastPlayer.pendingTotpCleanupTimeoutId);
        broadcastPlayer.pendingTotpCleanupTimeoutId = null;
    }
    clearTotpHandoff();
}

function scheduleTotpOutgoingChannelUnload(outgoingChannelIndex, delayMs) {
    const existing = broadcastPlayer.totpHandoff;
    if (existing?.outgoingUnloadTimeoutId) {
        window.clearTimeout(existing.outgoingUnloadTimeoutId);
    }
    if (!Number.isInteger(outgoingChannelIndex) || outgoingChannelIndex < 0 || outgoingChannelIndex > 6) {
        return;
    }
    const delay = Math.max(0, Number(delayMs) || 0);
    if (delay <= 0) {
        const ch = channels[outgoingChannelIndex];
        if (ch && (ch.fileName || ch.mediaPath)) {
            unloadChannel(outgoingChannelIndex);
        }
        return;
    }
    broadcastPlayer.totpHandoff = {
        outgoingChannelIndex,
        deferIncomingAutomatedRamp: false,
        outgoingUnloadTimeoutId: window.setTimeout(() => {
            try {
                const ch = channels[outgoingChannelIndex];
                if (ch && (ch.fileName || ch.mediaPath)) {
                    stopFade(outgoingChannelIndex);
                    updateFader(outgoingChannelIndex, 0);
                    unloadChannel(outgoingChannelIndex);
                }
            } catch (e) {
                console.error('TOTP fade-out channel (handoff unload):', e);
            } finally {
                clearTotpHandoff();
            }
        }, delay)
    };
}

function primeFollowHourEarlyQueue(targetHourKey, targetClockId) {
    if (!targetHourKey || !targetClockId) {
        return;
    }
    const sorted = getCurrentClockItemsSorted();
    const earlyItems = sorted.filter((item) => {
        const minute = Number(item.minute);
        if (minute !== 0 && minute !== 1) {
            return false;
        }
        return !shouldExcludeStandaloneAiContentFromMixerQueue(item);
    });
    const prestartProcessedKeys = new Set();
    earlyItems.forEach((item) => {
        const key = broadcastScheduleKeyForClockItem(targetHourKey, sorted, item);
        if (key) {
            prestartProcessedKeys.add(key);
        }
    });
    broadcastPlayer.queue = earlyItems.map((item) => ({
        ...item,
        __queueType: 'scheduled'
    }));
    broadcastPlayer.processedScheduleKeys.clear();
    prestartProcessedKeys.forEach((key) => broadcastPlayer.processedScheduleKeys.add(key));
    broadcastPlayer.lastHourKey = targetHourKey;
    broadcastPlayer.prestartedHourState = {
        targetHourKey,
        explicitClockId: targetClockId,
        processedScheduleKeys: new Set(prestartProcessedKeys)
    };
}

async function resetMixerForTopOfHour(excludedChannelIndices = []) {
    unloadInactiveBroadcastChannels(excludedChannelIndices);
    await new Promise((resolve) => window.setTimeout(resolve, 50));
    if (!excludedChannelIndices.some((n) => n === 7)) {
        stopFade(7);
        updateFader(7, getMixerDefaultFaderPercent());
    }
}

function resetBroadcastClockChannelsExcept(excludedChannelIndices = []) {
    const excluded = new Set(excludedChannelIndices.filter((value) => Number.isInteger(value)));
    [0, 1, 2, 3, 4, 5, 6].forEach((channelIndex) => {
        if (excluded.has(channelIndex)) {
            return;
        }
        unloadChannel(channelIndex);
        resetFaderToDefault(channelIndex);
    });
}

async function performImmediateTopOfHourRestart(targetClock) {
    if (!targetClock) {
        return false;
    }

    clearPendingTotpRestart();
    broadcastPlayer.running = false;
    broadcastPlayer.paused = false;
    broadcastPlayer.transitionInProgress = false;
    if (broadcastPlayer.intervalId) {
        clearInterval(broadcastPlayer.intervalId);
        broadcastPlayer.intervalId = null;
    }

    await resetMixerForTopOfHour();
    selectedClockId = targetClock.id;
    broadcastPlayer.clockId = null;
    await loadBroadcastClockData(selectedClockId);
    await startBroadcastClockPlayback();
    return true;
}

async function executeTotpNewClockStart(pending) {
    const outgoingCh = pending?.outgoingChannelIndex ?? null;
    const targetClockId = pending?.targetClockId;
    const targetHourKey = pending?.targetHourKey ?? null;
    const incomingFadeMs = pending?.incomingFadeMs ?? null;

    const useCrossfade = outgoingCh !== null && Number.isInteger(outgoingCh);
    broadcastPlayer.activeEntry = null;
    broadcastPlayer.preloadedEntry = null;
    broadcastPlayer.bufferedEntry = null;
    broadcastPlayer.overlappingEntry = null;
    broadcastPlayer.backgroundBedEntry = null;
    clearRunningBedFollowerHandoffState();
    if (useCrossfade) {
        await resetMixerForTopOfHour([outgoingCh]);
        broadcastPlayer.totpHandoff = {
            outgoingChannelIndex: outgoingCh,
            deferIncomingAutomatedRamp: true
        };
    } else {
        await resetMixerForTopOfHour();
        clearTotpHandoff();
    }

    selectedClockId = targetClockId;
    broadcastPlayer.clockId = null;
    await loadBroadcastClockData(selectedClockId);

    const playbackOptions = {};
    if (useCrossfade && incomingFadeMs != null) {
        playbackOptions.totpIncomingCrossfadeMs = incomingFadeMs;
        playbackOptions.totpOutgoingChannelIndex = outgoingCh;
        if (targetHourKey && targetClockId) {
            playbackOptions.totpPrimeTargetHourKey = targetHourKey;
            playbackOptions.totpPrimeTargetClockId = targetClockId;
        }
    }

    await startBroadcastClockPlayback(playbackOptions);

    if (useCrossfade && incomingFadeMs != null) {
        scheduleTotpOutgoingChannelUnload(outgoingCh, incomingFadeMs);
    }
}

async function scheduleTopOfHourRestart(now) {
    if (broadcastPlayer.pendingTotpRestart) {
        return true;
    }

    const nextHour = new Date(now.getTime());
    nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);
    const nextClock = resolveBroadcastClockForDate(nextHour);
    if (!nextClock || !isBcTruthy(nextClock.start_at_totp)) {
        return false;
    }

    const targetMs = nextHour.getTime();
    const fadeLengthMs = getTotpFadeLengthMs();
    const offsetMs = getTotpNewClockStartOffsetMs();
    const fadeStartMs = targetMs - fadeLengthMs;
    const newClockStartMs = fadeStartMs + offsetMs;
    const fadeEndMs = fadeStartMs + fadeLengthMs;
    const incomingFadeMs = Math.max(250, fadeLengthMs - offsetMs);

    const fadeStartDelay = Math.max(0, fadeStartMs - Date.now());
    const newClockStartDelay = Math.max(0, newClockStartMs - Date.now());
    const outgoingUnloadDelay = Math.max(0, fadeEndMs - Date.now());

    const targetClockId = nextClock.id;
    const targetHourKey = getBroadcastHourToken(nextHour);

    const pending = {
        targetClockId,
        targetHourKey,
        fadeLengthMs,
        incomingFadeMs,
        outgoingChannelIndex: null,
        fadeTimeoutId: null,
        newClockTimeoutId: null,
        outgoingUnloadTimeoutId: null
    };
    broadcastPlayer.pendingTotpRestart = pending;

    pending.fadeTimeoutId = window.setTimeout(() => {
        try {
            const snapshot = broadcastPlayer.pendingTotpRestart;
            const currentEntry = broadcastPlayer.activeEntry;
            const outgoingIdx = currentEntry?.channelIndex;
            if (snapshot && outgoingIdx !== undefined && outgoingIdx !== null) {
                snapshot.outgoingChannelIndex = outgoingIdx;
            }

            if (currentEntry) {
                const fadeOutCh = currentEntry.channelIndex;
                fadeOutFader(fadeOutCh, 'slow', fadeLengthMs);
            }

            broadcastPlayer.running = false;
            broadcastPlayer.paused = false;
            broadcastPlayer.transitionInProgress = false;
            if (broadcastPlayer.intervalId) {
                clearInterval(broadcastPlayer.intervalId);
                broadcastPlayer.intervalId = null;
            }
        } catch (e) {
            console.error('TOTP crossfade (fade out) error:', e);
        }
    }, fadeStartDelay);

    pending.newClockTimeoutId = window.setTimeout(async () => {
        try {
            const snapshot = broadcastPlayer.pendingTotpRestart;
            if (!snapshot) {
                return;
            }
            await executeTotpNewClockStart(snapshot);
        } catch (e) {
            console.error('TOTP restart (new program clock) error:', e);
            clearPendingTotpRestart();
        }
    }, newClockStartDelay);

    pending.outgoingUnloadTimeoutId = window.setTimeout(() => {
        try {
            const outgoingCh = broadcastPlayer.pendingTotpRestart?.outgoingChannelIndex;
            clearPendingTotpRestart();
            if (outgoingCh !== undefined && outgoingCh !== null && Number.isInteger(outgoingCh)) {
                const ch = channels[outgoingCh];
                if (ch && (ch.fileName || ch.mediaPath)) {
                    unloadChannel(outgoingCh);
                }
            }
        } catch (cleanErr) {
            console.error('TOTP fade-out channel (unload after fade):', cleanErr);
            clearPendingTotpRestart();
        }
    }, outgoingUnloadDelay);

    return true;
}

function reconcileBroadcastClockResumeState() {
    const entryOrder = [
        { key: 'activeEntry', entry: broadcastPlayer.activeEntry },
        { key: 'preloadedEntry', entry: broadcastPlayer.preloadedEntry },
        { key: 'bufferedEntry', entry: broadcastPlayer.bufferedEntry }
    ];

    entryOrder.forEach(({ key, entry }) => {
        if (!entry || !channelHasBroadcastMedia(entry.channelIndex)) {
            broadcastPlayer[key] = null;
            return;
        }
        if (key === 'activeEntry' && !channelIsActivelyPlaying(entry.channelIndex)) {
            broadcastPlayer[key] = null;
            return;
        }
        if (key !== 'activeEntry' && !channelIsActivelyPlaying(entry.channelIndex) && channelHasStartedPlayback(entry.channelIndex)) {
            broadcastPlayer[key] = null;
        }
    });

    if (!broadcastPlayer.activeEntry) {
        if (broadcastPlayer.preloadedEntry && channelIsActivelyPlaying(broadcastPlayer.preloadedEntry.channelIndex)) {
            broadcastPlayer.activeEntry = broadcastPlayer.preloadedEntry;
            broadcastPlayer.preloadedEntry = broadcastPlayer.bufferedEntry;
            broadcastPlayer.bufferedEntry = null;
        } else if (broadcastPlayer.bufferedEntry && channelIsActivelyPlaying(broadcastPlayer.bufferedEntry.channelIndex)) {
            broadcastPlayer.activeEntry = broadcastPlayer.bufferedEntry;
            broadcastPlayer.bufferedEntry = null;
        }
    }

    ['music', 'content', 'jingle'].forEach((group) => {
        const matchingEntries = [broadcastPlayer.activeEntry, broadcastPlayer.preloadedEntry, broadcastPlayer.bufferedEntry]
            .filter((entry) => entry?.spec?.group === group);
        if (matchingEntries.length > 0) {
            broadcastPlayer.lastChannels[group] = matchingEntries[matchingEntries.length - 1].channelIndex;
            return;
        }
        const pool = getBroadcastClockPool(group);
        const occupied = pool.find((channelIndex) => channelHasBroadcastMedia(channelIndex) || channelIsActivelyPlaying(channelIndex));
        broadcastPlayer.lastChannels[group] = occupied ?? null;
    });

    return Boolean(
        broadcastPlayer.activeEntry
        || broadcastPlayer.preloadedEntry
        || broadcastPlayer.bufferedEntry
        || broadcastPlayer.queue.length
    );
}

async function fetchLibraryTrack(selection, mode = 'random', name = '', musicCategoryHint = '', musicTypeHint = '') {
    const params = new URLSearchParams({
        selection,
        mode
    });
    if (name) {
        params.set('name', name);
    }
    if (selection === 'Jingles') {
        params.set('locked_from_playing_minutes', String(getBroadcastSettingNumber('jingles_locked_from_playing_minutes', 0)));
    } else {
        const cat = resolveClockItemMusicCategory({ music_category: musicCategoryHint });
        params.set('music_category', cat);
        const musicType = resolveClockItemMusicType({ music_type: musicTypeHint });
        if (musicType) {
            params.set('music_type', musicType);
        }
        params.set('locked_from_playing_minutes', String(getMusicLockedPlayingMinutesForCategory(cat)));
    }
    const response = await fetch(`broadcast-clock-media.php?${params.toString()}`);
    if (!response.ok) {
        return null;
    }
    return response.json();
}

async function markTrackLastPlayed(selection, fileName) {
    if (!fileName || (selection !== 'Music' && selection !== 'Jingles')) {
        return;
    }
    try {
        await fetch('audio-last-played.php', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ selection, fileName })
        });
    } catch (error) {
        console.error('Could not update last_played:', error);
    }
}

function normalizeClockElementType(value) {
    const normalized = String(value || '').trim().toLowerCase();
    if (normalized === 'music') {
        return 'Music';
    }
    if (normalized === 'jingle' || normalized === 'jingles') {
        return 'Jingle';
    }
    if (normalized === 'file') {
        return 'File';
    }
    if (normalized === 'pause') {
        return 'Pause';
    }
    if (normalized === 'ai content') {
        return 'AI Content';
    }
    if (normalized === 'content') {
        return 'Content';
    }
    if (normalized === 'combination element') {
        return 'Combination Element';
    }
    return 'Music';
}

function normalizeFadeSetting(value, fallbackValue = 'fast') {
    const normalized = String(value || '').trim().toLowerCase();
    if (normalized === 'fast' || normalized === 'slow' || normalized === 'slowfadeout' || normalized === 'abrupt' || normalized === 'none') {
        return normalized;
    }
    return fallbackValue;
}

function getMixerFadeSpeed(fadeSetting, fallbackValue = 'fast') {
    const normalized = normalizeFadeSetting(fadeSetting, fallbackValue);
    return normalized === 'slowfadeout' ? 'slow' : normalized;
}

function resolveClockItemFadeSetting(item, fallbackValue = 'fast') {
    return normalizeFadeSetting(item?.fade_to_next, fallbackValue);
}

function percentageToDbValue(percentage) {
    const safePercentage = Math.max(0, Math.min(100, Number(percentage) || 0));
    if (safePercentage <= 80) {
        return -60 + (safePercentage / 80) * 54;
    }
    return -6 + ((safePercentage - 80) / 20) * 6;
}

function dbValueToPercentage(db) {
    const safeDb = Math.max(-60, Math.min(0, Number(db) || 0));
    if (safeDb <= -6) {
        return ((safeDb + 60) / 54) * 80;
    }
    return 80 + ((safeDb + 6) / 6) * 20;
}

function getChannelRemainingSeconds(channelIndex) {
    const channel = channels[channelIndex];
    if (!channel || !channel.audio) {
        return Number.POSITIVE_INFINITY;
    }
    if (channel.audio.ended) {
        return 0;
    }
    const duration = Number(channel.duration) || Number(channel.audio.duration) || 0;
    if (duration <= 0) {
        return Number.POSITIVE_INFINITY;
    }
    const currentTime = Number(channel.currentTime) || Number(channel.audio.currentTime) || 0;
    return Math.max(0, duration - currentTime);
}

function parseFlexibleNumber(value) {
    if (value === null || value === undefined) {
        return null;
    }
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }
    const normalized = String(value).trim().replace(',', '.');
    if (normalized === '') {
        return null;
    }
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
}

function logBroadcastCombination(eventName, payload = {}) {
    console.log('[BC Combination]', eventName, payload);
}

function clearCombinationTimers(entry) {
    if (!entry) {
        return;
    }
    if (entry.bedDuckTimeoutId) {
        window.clearTimeout(entry.bedDuckTimeoutId);
        entry.bedDuckTimeoutId = null;
    }
    if (entry.bedNextTimeoutId) {
        window.clearTimeout(entry.bedNextTimeoutId);
        entry.bedNextTimeoutId = null;
    }
    if (entry.runningBedFollowerTimeoutId) {
        window.clearTimeout(entry.runningBedFollowerTimeoutId);
        entry.runningBedFollowerTimeoutId = null;
    }
    if (entry.runningBedFadeTimeoutId) {
        window.clearTimeout(entry.runningBedFadeTimeoutId);
        entry.runningBedFadeTimeoutId = null;
    }
}

function getRunningBedTriggerLeadSec(combination) {
    return Math.max(0, parseFlexibleNumber(combination?.runningBedStartNextBeforeEndSec) || 0);
}

function getActiveEntryRemainingSeconds(entry) {
    if (!entry) {
        return Number.POSITIVE_INFINITY;
    }
    if (entry.spec?.kind === 'Pause' && entry.pauseEndsAt != null) {
        return Math.max(0, (entry.pauseEndsAt - Date.now()) / 1000);
    }
    return getChannelRemainingSeconds(entry.channelIndex);
}

function isRunningBedFollowerHandoffDone(combinationKey) {
    return Boolean(
        combinationKey
        && broadcastPlayer.runningBedFollowerHandoffKey === combinationKey
    );
}

function markRunningBedFollowerHandoff(combinationKey) {
    broadcastPlayer.runningBedFollowerHandoffKey = combinationKey || null;
}

function clearRunningBedFollowerHandoffState() {
    broadcastPlayer.runningBedFollowerHandoffKey = null;
}

function applyRunningBedFadeOutNow(backgroundBedEntry, currentCombination, nextCombination) {
    if (!backgroundBedEntry) {
        return;
    }
    if (shouldContinueCombinationBackgroundBed(currentCombination, nextCombination)) {
        return;
    }

    if (backgroundBedEntry.runningBedFadeTimeoutId) {
        window.clearTimeout(backgroundBedEntry.runningBedFadeTimeoutId);
        backgroundBedEntry.runningBedFadeTimeoutId = null;
    }

    const bedChannelIndex = backgroundBedEntry.channelIndex;
    const bedFadeSetting = resolveRunningBedBedFadeSetting(backgroundBedEntry, currentCombination, nextCombination);

    logBroadcastCombination('applyRunningBedFadeNow', {
        bedLabel: backgroundBedEntry.spec?.label || '',
        bedChannelIndex,
        bedFadeSetting
    });

    if (
        bedFadeSetting !== 'none'
        && bedFadeSetting !== 'abrupt'
        && window.MixerAPI
        && typeof window.MixerAPI.fadeOut === 'function'
    ) {
        window.MixerAPI.fadeOut(bedChannelIndex, getMixerFadeSpeed(bedFadeSetting));
    }
    const bedUnloadDelayMs = bedFadeSetting === 'none'
        ? 0
        : bedFadeSetting === 'abrupt'
            ? 600
            : getFadeOutUnloadDelayMs(bedFadeSetting, { extraBufferMs: 400 });
    scheduleConditionalChannelUnload(
        bedChannelIndex,
        backgroundBedEntry.loadSerial,
        bedUnloadDelayMs
    );
    if (broadcastPlayer.backgroundBedEntry?.channelIndex === bedChannelIndex) {
        broadcastPlayer.backgroundBedEntry = null;
    }
}

function scheduleRunningBedFollowerStartTimer(entry) {
    if (!entry?.spec?.combination?.hasRunningBed || !broadcastPlayer.backgroundBedEntry) {
        return;
    }
    const combination = entry.spec.combination;
    const triggerLead = getRunningBedTriggerLeadSec(combination);
    if (triggerLead <= 0) {
        return;
    }

    if (entry.runningBedFollowerTimeoutId) {
        window.clearTimeout(entry.runningBedFollowerTimeoutId);
        entry.runningBedFollowerTimeoutId = null;
    }

    const remaining = getActiveEntryRemainingSeconds(entry);
    if (!Number.isFinite(remaining)) {
        return;
    }

    const delayMs = Math.max(0, (remaining - triggerLead) * 1000);
    logBroadcastCombination('scheduleRunningBedFollower', {
        label: entry.spec?.label || '',
        channelIndex: entry.channelIndex,
        remaining,
        triggerLead,
        delayMs
    });

    entry.runningBedFollowerTimeoutId = window.setTimeout(() => {
        entry.runningBedFollowerTimeoutId = null;
        void tryStartRunningBedFollowerEarly(entry);
    }, delayMs);
}

async function tryStartRunningBedFollowerEarly(entry) {
    if (!broadcastPlayer.running || !entry?.spec?.combination) {
        return false;
    }
    const combination = entry.spec.combination;
    if (!combination.hasRunningBed || !broadcastPlayer.backgroundBedEntry) {
        return false;
    }
    if (isRunningBedFollowerHandoffDone(combination.key)) {
        return false;
    }
    if (combination.runningBedNextTriggered) {
        return false;
    }
    if (broadcastPlayer.activeEntry !== entry) {
        return false;
    }

    const remaining = getActiveEntryRemainingSeconds(entry);
    const triggerLead = getRunningBedTriggerLeadSec(combination);
    if (Number.isFinite(remaining) && remaining > triggerLead + 0.2) {
        scheduleRunningBedFollowerStartTimer(entry);
        return false;
    }

    combination.runningBedNextTriggered = true;
    const started = await startRunningBedFollowerEarly(entry, broadcastPlayer.backgroundBedEntry);
    if (!started) {
        combination.runningBedNextTriggered = false;
    } else if (combination.key) {
        markRunningBedFollowerHandoff(combination.key);
    }
    return started;
}

function getConfiguredCombinationBedStartNextAtSec(combination) {
    const configured = parseFlexibleNumber(combination?.bedStartNextAtSec);
    return configured !== null && configured > 0 ? configured : null;
}

function getCombinationBedHandoffAtSec(combination, channelIndex) {
    const configured = getConfiguredCombinationBedStartNextAtSec(combination);
    if (configured !== null) {
        return configured;
    }
    const duration = Number(channels[channelIndex]?.duration) || 0;
    return duration > 0 ? duration : null;
}

function scheduleMusicBedCombinationTimers(entry) {
    const combination = entry?.spec?.combination;
    if (!entry || !combination?.isMusicBed) {
        return;
    }

    clearCombinationTimers(entry);

    const configuredStart = getConfiguredCombinationBedStartNextAtSec(combination);
    if (configuredStart === null) {
        return;
    }

    const nextStartAtSec = configuredStart;
    const fadeLeadSec = Math.max(0, parseFlexibleNumber(combination.bedFadeLeadSec) || 0);
    const duckDb = Math.abs(parseFlexibleNumber(combination.bedDuckToDb) || 0);
    const duckDelayMs = Math.max(0, (nextStartAtSec - fadeLeadSec) * 1000);
    const nextDelayMs = Math.max(0, nextStartAtSec * 1000);

    logBroadcastCombination('scheduleMusicBedTimers', {
        label: entry.spec?.label || entry.spec?.clockItem?.item_name || '',
        channelIndex: entry.channelIndex,
        bedStartNextAtSec: nextStartAtSec,
        bedFadeLeadSec: fadeLeadSec,
        bedDuckToDb: duckDb,
        duckDelayMs,
        nextDelayMs,
        currentFaderPercentage: channels[entry.channelIndex]?.faderPercentage
    });

    if (duckDb > 0) {
        entry.bedDuckTimeoutId = window.setTimeout(() => {
            const stillActiveBed = broadcastPlayer.activeEntry?.channelIndex === entry.channelIndex
                && broadcastPlayer.activeEntry?.spec?.combination?.isMusicBed;
            if (!broadcastPlayer.running || !stillActiveBed) {
                logBroadcastCombination('skipDuckTimeout', {
                    label: entry.spec?.label || '',
                    channelIndex: entry.channelIndex,
                    running: broadcastPlayer.running,
                    stillActiveBed
                });
                return;
            }
            logBroadcastCombination('fireDuckTimeout', {
                label: entry.spec?.label || '',
                channelIndex: entry.channelIndex,
                currentTime: channels[entry.channelIndex]?.currentTime,
                currentFaderPercentage: channels[entry.channelIndex]?.faderPercentage
            });
            applyCombinationBedDuck(entry, fadeLeadSec * 1000);
        }, duckDelayMs);
    }

    entry.bedNextTimeoutId = window.setTimeout(() => {
        const stillActiveBed = broadcastPlayer.activeEntry?.channelIndex === entry.channelIndex
            && broadcastPlayer.activeEntry?.spec?.combination?.isMusicBed;
        if (!broadcastPlayer.running || !stillActiveBed || broadcastPlayer.backgroundBedEntry) {
            logBroadcastCombination('skipNextTimeout', {
                label: entry.spec?.label || '',
                channelIndex: entry.channelIndex,
                running: broadcastPlayer.running,
                stillActiveBed,
                hasBackgroundBed: Boolean(broadcastPlayer.backgroundBedEntry)
            });
            return;
        }
        if (!combination.bedDuckTriggered && duckDb > 0) {
            applyCombinationBedDuck(entry, Math.max(120, fadeLeadSec * 1000));
        }
        logBroadcastCombination('fireNextTimeout', {
            label: entry.spec?.label || '',
            channelIndex: entry.channelIndex,
            currentTime: channels[entry.channelIndex]?.currentTime,
            currentFaderPercentage: channels[entry.channelIndex]?.faderPercentage
        });
        void triggerCombinationMusicBedNext(entry).catch((error) => {
            console.error('Music bed next-item start failed:', error);
        });
    }, nextDelayMs);
}

async function triggerCombinationMusicBedNext(bedEntry = broadcastPlayer.activeEntry) {
    if (!bedEntry?.spec?.combination?.isMusicBed) {
        return false;
    }
    if (broadcastPlayer.backgroundBedEntry) {
        return false;
    }
    const combination = bedEntry.spec.combination;
    if (combination.bedNextTriggered) {
        return tryStartCombinationMusicBedNextOverBed();
    }
    combination.bedNextTriggered = true;
    await ensureCombinationMusicBedFollowerPreloaded();
    const started = await tryStartCombinationMusicBedNextOverBed();
    if (!started) {
        logBroadcastCombination('missingPreloadedEntryForBedNext', {
            label: bedEntry.spec?.label || '',
            queueLength: broadcastPlayer.queue.length,
            hasPreloaded: Boolean(broadcastPlayer.preloadedEntry),
            hasBuffered: Boolean(broadcastPlayer.bufferedEntry)
        });
    }
    return started;
}

async function ensureCombinationMusicBedFollowerPreloaded() {
    if (!broadcastPlayer.running || broadcastPlayer.paused || broadcastPlayer.preloadedEntry) {
        return;
    }

    await ensurePreloadedEntry();
}

async function tryStartCombinationMusicBedNextOverBed() {
    const bedEntry = broadcastPlayer.activeEntry;
    if (!bedEntry?.spec?.combination?.isMusicBed) {
        return false;
    }
    if (broadcastPlayer.backgroundBedEntry) {
        return false;
    }
    if (!broadcastPlayer.preloadedEntry) {
        await ensureCombinationMusicBedFollowerPreloaded();
    }
    if (!broadcastPlayer.preloadedEntry) {
        return false;
    }
    const bedCombIndex = Number(bedEntry.spec.combination?.index);
    const nextCombIndex = Number(broadcastPlayer.preloadedEntry.spec?.combination?.index);
    if (Number.isInteger(bedCombIndex) && bedCombIndex === nextCombIndex) {
        logBroadcastCombination('skipBedNextDuplicate', {
            label: bedEntry.spec?.label || '',
            combinationIndex: bedCombIndex
        });
        broadcastPlayer.preloadedEntry = null;
        await ensureCombinationMusicBedFollowerPreloaded();
        if (
            !broadcastPlayer.preloadedEntry
            || Number(broadcastPlayer.preloadedEntry.spec?.combination?.index) === bedCombIndex
        ) {
            return false;
        }
    }
    logBroadcastCombination('startNextOverBed', {
        fromChannelIndex: bedEntry.channelIndex,
        toChannelIndex: broadcastPlayer.preloadedEntry.channelIndex,
        nextLabel: broadcastPlayer.preloadedEntry.spec?.label || ''
    });
    return startPreloadedBroadcastEntryOverBed();
}

async function handleCombinationMusicBedPlaybackFlow() {
    const activeEntry = broadcastPlayer.activeEntry;
    if (!activeEntry?.spec?.combination?.isMusicBed) {
        return false;
    }
    if (broadcastPlayer.backgroundBedEntry) {
        return false;
    }

    const combination = activeEntry.spec.combination;
    const activeChannel = channels[activeEntry.channelIndex];
    const activeTime = Number(activeChannel?.currentTime) || 0;
    const configuredStart = getConfiguredCombinationBedStartNextAtSec(combination);
    const handoffAtSec = getCombinationBedHandoffAtSec(combination, activeEntry.channelIndex);
    const fadeLeadSec = Math.max(0, parseFlexibleNumber(combination.bedFadeLeadSec) || 0);

    if (channelPlaybackHasFinished(activeEntry.channelIndex)) {
        return triggerCombinationMusicBedNext(activeEntry);
    }

    const playbackStarted = channelHasStartedPlayback(activeEntry.channelIndex)
        || channelIsActivelyPlaying(activeEntry.channelIndex);
    if (!playbackStarted) {
        return false;
    }

    if (configuredStart !== null) {
        if (!combination.bedDuckTriggered && activeTime >= Math.max(0, configuredStart - fadeLeadSec)) {
            applyCombinationBedDuck(activeEntry, Math.max(120, fadeLeadSec * 1000));
        }
        if (activeTime + 0.08 >= configuredStart) {
            return triggerCombinationMusicBedNext(activeEntry);
        }
        return false;
    }

    if (handoffAtSec !== null && activeTime + 0.08 >= handoffAtSec) {
        return triggerCombinationMusicBedNext(activeEntry);
    }

    return false;
}

function applyCombinationBedDuck(entry, durationMs) {
    const combination = entry?.spec?.combination;
    if (!entry || !combination) {
        return;
    }
    if (!Number.isInteger(entry.channelIndex) || !channels[entry.channelIndex]) {
        return;
    }
    const duckDb = Math.abs(parseFlexibleNumber(combination.bedDuckToDb) || 0);
    if (duckDb <= 0) {
        logBroadcastCombination('skipDuckNoDb', {
            label: entry?.spec?.label || '',
            channelIndex: entry?.channelIndex
        });
        return;
    }
    const currentDb = percentageToDbValue(channels[entry.channelIndex].faderPercentage || getMixerDefaultFaderPercent());
    const targetDb = currentDb - duckDb;
    const targetPercentage = dbValueToPercentage(targetDb);
    logBroadcastCombination('applyBedDuck', {
        label: entry.spec?.label || '',
        channelIndex: entry.channelIndex,
        duckDb,
        currentDb,
        targetDb,
        currentFaderPercentage: channels[entry.channelIndex]?.faderPercentage,
        targetPercentage,
        durationMs
    });
    combination.bedDuckTriggered = true;
    animateFaderToPercentage(entry.channelIndex, targetPercentage, durationMs);
}

function buildCombinationQueueEntries(parentItem, options = {}) {
    const combinationItems = normalizeCombinationConfig(parentItem?.combination_config).items || [];
    const combinationKey = options.combinationKey
        || `${parentItem?.minute ?? 'x'}-${String(parentItem?.item_name || 'combination').trim()}`;
    const parentMusicCategoryRaw = parentItem?.music_category;
    const parentMusicCategoryTrimmed = parentMusicCategoryRaw != null && String(parentMusicCategoryRaw).trim() !== ''
        ? String(parentMusicCategoryRaw).trim()
        : '';
    const parentMusicTypeRaw = parentItem?.music_type;
    const parentMusicTypeTrimmed = parentMusicTypeRaw != null && String(parentMusicTypeRaw).trim() !== ''
        ? String(parentMusicTypeRaw).trim()
        : '';

    return combinationItems
        .map((entry, configIndex) => ({ entry, configIndex }))
        .filter(({ entry }) => {
            const t = String(entry?.type || '').trim();
            if (t === 'AI Content' || t === 'Content') {
                return false;
            }
            return true;
        })
        .map(({ entry, configIndex }) => {
        const entryCatRaw = entry.music_category;
        const entryMusicCategory = entryCatRaw != null && String(entryCatRaw).trim() !== ''
            ? String(entryCatRaw).trim()
            : (parentMusicCategoryTrimmed !== '' ? parentMusicCategoryTrimmed : getDefaultOptionValue('music_category'));
        const entryTypeRaw = entry.music_type;
        const entryMusicType = entryTypeRaw != null && String(entryTypeRaw).trim() !== ''
            ? String(entryTypeRaw).trim()
            : (parentMusicTypeTrimmed !== '' ? parentMusicTypeTrimmed : getDefaultOptionValue('music_type'));

        return {
        minute: parentItem?.minute ?? null,
        item_name: entry.name || `${parentItem?.item_name || 'Combination'} ${configIndex + 1}`,
        element_type: entry.type || 'Music',
        file_path: entry.file_path || '',
        pause_sec: entry.pause_sec != null ? entry.pause_sec : null,
        music_speed: entry.music_speed || parentItem?.music_speed || null,
        music_type: entryMusicType,
        music_category: entryMusicCategory,
        fade_to_next: entry.fade_to_next || 'None',
        combination_parent_name: parentItem?.item_name || '',
        combination_index: configIndex,
        combination_key: combinationKey,
        combination_is_music_bed: Boolean(entry.is_music_bed),
        combination_bed_start_next_at_sec: entry.bed_start_next_at_sec ?? null,
        combination_bed_duck_to_db: entry.bed_duck_to_db ?? null,
        combination_bed_fade_lead_sec: entry.bed_fade_lead_sec ?? null,
        combination_has_running_bed: Boolean(entry.has_running_bed),
        combination_running_bed_start_next_before_end_sec: entry.running_bed_start_next_before_end_sec ?? null,
        combination_running_bed_fade_to_next: entry.running_bed_fade_to_next || 'None',
        output_filename: entry.output_filename || '',
        __queueType: parentItem?.__queueType || 'scheduled'
        };
    });
}

function isCombinationSubItemPlayableInMixer(entry) {
    const t = String(entry?.type || '').trim();
    return t !== 'AI Content' && t !== 'Content';
}

function getCombinationPlayableConfigIndices(configItems) {
    const indices = [];
    (configItems || []).forEach((entry, index) => {
        if (isCombinationSubItemPlayableInMixer(entry)) {
            indices.push(index);
        }
    });
    return indices;
}

/**
 * Start position in playable combo part (after AI/content filter).
 * No selection → first element; otherwise exactly from selected row (order preserved).
 */
function resolveCombinationTestStartPlayableIndex(configItems, selectedConfigIndex) {
    const playableIndices = getCombinationPlayableConfigIndices(configItems);
    if (!playableIndices.length) {
        return 0;
    }

    if (selectedConfigIndex === null || selectedConfigIndex === undefined) {
        return 0;
    }

    const selected = Number(selectedConfigIndex);
    if (!Number.isInteger(selected) || selected < 0) {
        return 0;
    }

    const directPos = playableIndices.indexOf(selected);
    if (directPos !== -1) {
        return directPos;
    }

    const fallbackPos = playableIndices.findIndex((configIdx) => configIdx >= selected);
    return fallbackPos !== -1 ? fallbackPos : playableIndices.length - 1;
}

function isEditingCombinationClockItem() {
    return (
        bcEditingItemIndex !== null
        && bcState.items[bcEditingItemIndex]
        && normalizeClockElementType(bcState.items[bcEditingItemIndex].element_type) === 'Combination Element'
    );
}

function resolveCombinationConfigForEditing() {
    if (isEditingCombinationClockItem() && bcCurrentItemDraft?.combination_config) {
        return normalizeCombinationConfig(bcCurrentItemDraft.combination_config);
    }
    if (isEditingCombinationClockItem()) {
        return normalizeCombinationConfig(bcState.items[bcEditingItemIndex].combination_config);
    }
    return normalizeCombinationConfig(bcCurrentItemDraft?.combination_config);
}

function syncCombinationConfigToBcState(draftItem) {
    if (!isEditingCombinationClockItem() || !draftItem) {
        return;
    }
    bcState.items[bcEditingItemIndex] = normalizeBroadcastClockItem({
        ...bcState.items[bcEditingItemIndex],
        combination_config: normalizeCombinationConfig(draftItem.combination_config)
    });
}

function getStoredCombinationConfigItems() {
    return resolveCombinationConfigForEditing().items;
}

function mergeCombinationConfigWithOpenSubItemEditor(config) {
    const normalized = normalizeCombinationConfig(config);
    const items = normalized.items.map((entry) => ({ ...entry }));
    if (bcCombinationEditingIndex !== null && items[bcCombinationEditingIndex]) {
        items[bcCombinationEditingIndex] = readCombinationItemForm();
    }
    return { items };
}

async function createPlaybackSpecFromClockItem(item) {
    if (shouldExcludeStandaloneAiContentFromMixerQueue(item)) {
        return null;
    }
    const elementType = normalizeClockElementType(item?.element_type);
    if (elementType === 'Combination Element') {
        return null;
    }
    if (elementType === 'Music') {
        const musicCategoryHint = resolveClockItemMusicCategory(item);
        const musicTypeHint = resolveClockItemMusicType(item);
        const track = await fetchLibraryTrack('Music', 'random', '', musicCategoryHint, musicTypeHint);
        if (!track) {
            return null;
        }
        return {
            kind: 'Music',
            group: 'music',
            fileName: track.fileName,
            folder: 'Music',
            fadeSetting: resolveClockItemFadeSetting(item, track.fade || 'fast'),
            selection: 'Music',
            label: track.fileName,
            scheduledMinute: item?.minute ?? null,
            queueType: item?.__queueType || 'default',
            combination: item?.combination_key ? {
                key: item.combination_key,
                index: Number(item.combination_index) || 0,
                planQueueIndex: Number.isInteger(Number(item.combination_plan_index))
                    ? Number(item.combination_plan_index)
                    : null,
                isMusicBed: Boolean(item.combination_is_music_bed),
                bedStartNextAtSec: item.combination_bed_start_next_at_sec,
                bedDuckToDb: item.combination_bed_duck_to_db,
                bedFadeLeadSec: item.combination_bed_fade_lead_sec,
                hasRunningBed: Boolean(item.combination_has_running_bed),
                runningBedStartNextBeforeEndSec: item.combination_running_bed_start_next_before_end_sec,
                runningBedFadeToNext: item.combination_running_bed_fade_to_next,
                bedDuckTriggered: false,
                bedNextTriggered: false,
                runningBedNextTriggered: false
            } : null,
            clockItem: item || null
        };
    }
    if (elementType === 'Jingle') {
        const track = await fetchLibraryTrack('Jingles', 'random');
        if (!track) {
            return null;
        }
        return {
            kind: 'Jingle',
            group: 'jingle',
            fileName: track.fileName,
            folder: 'Jingles',
            fadeSetting: resolveClockItemFadeSetting(item, track.fade || 'fast'),
            selection: 'Jingles',
            label: track.fileName,
            scheduledMinute: item?.minute ?? null,
            queueType: item?.__queueType || 'default',
            combination: item?.combination_key ? {
                key: item.combination_key,
                index: Number(item.combination_index) || 0,
                planQueueIndex: Number.isInteger(Number(item.combination_plan_index))
                    ? Number(item.combination_plan_index)
                    : null,
                isMusicBed: Boolean(item.combination_is_music_bed),
                bedStartNextAtSec: item.combination_bed_start_next_at_sec,
                bedDuckToDb: item.combination_bed_duck_to_db,
                bedFadeLeadSec: item.combination_bed_fade_lead_sec,
                hasRunningBed: Boolean(item.combination_has_running_bed),
                runningBedStartNextBeforeEndSec: item.combination_running_bed_start_next_before_end_sec,
                runningBedFadeToNext: item.combination_running_bed_fade_to_next,
                bedDuckTriggered: false,
                bedNextTriggered: false,
                runningBedNextTriggered: false
            } : null,
            clockItem: item || null
        };
    }
    if (elementType === 'Pause') {
        const pauseSec = parseFlexibleNumber(item?.pause_sec);
        if (pauseSec === null || pauseSec <= 0) {
            return null;
        }
        return {
            kind: 'Pause',
            group: 'content',
            pauseSeconds: pauseSec,
            fadeSetting: resolveClockItemFadeSetting(item, 'fast'),
            label: item?.item_name || 'Pause',
            scheduledMinute: item?.minute ?? null,
            queueType: item?.__queueType || 'default',
            combination: item?.combination_key ? {
                key: item.combination_key,
                index: Number(item.combination_index) || 0,
                planQueueIndex: Number.isInteger(Number(item.combination_plan_index))
                    ? Number(item.combination_plan_index)
                    : null,
                isMusicBed: Boolean(item.combination_is_music_bed),
                bedStartNextAtSec: item.combination_bed_start_next_at_sec,
                bedDuckToDb: item.combination_bed_duck_to_db,
                bedFadeLeadSec: item.combination_bed_fade_lead_sec,
                hasRunningBed: Boolean(item.combination_has_running_bed),
                runningBedStartNextBeforeEndSec: item.combination_running_bed_start_next_before_end_sec,
                runningBedFadeToNext: item.combination_running_bed_fade_to_next,
                bedDuckTriggered: false,
                bedNextTriggered: false,
                runningBedNextTriggered: false
            } : null,
            clockItem: item || null
        };
    }
    if (elementType === 'File') {
        const relativePath = String(item?.file_path || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (!relativePath) {
            return null;
        }
        const parts = relativePath.split('/');
        const displayName = parts[parts.length - 1].replace(/\.mp3$/i, '');
        let normalizedAudioPath = resolveBroadcastClockFileAudioPath(relativePath);
        if (!normalizedAudioPath) {
            return null;
        }
        await ensureBroadcastClockFileIndexLoaded();
        const resolvedAudioPath = findBroadcastClockFileIndexMatch({ relativePath: normalizedAudioPath });
        if (resolvedAudioPath) {
            normalizedAudioPath = resolvedAudioPath;
        }
        return {
            kind: 'File',
            group: 'content',
            relativePath: normalizedAudioPath,
            fadeSetting: resolveClockItemFadeSetting(item, 'fast'),
            label: item?.item_name || displayName,
            scheduledMinute: item?.minute ?? null,
            queueType: item?.__queueType || 'default',
            combination: item?.combination_key ? {
                key: item.combination_key,
                index: Number(item.combination_index) || 0,
                planQueueIndex: Number.isInteger(Number(item.combination_plan_index))
                    ? Number(item.combination_plan_index)
                    : null,
                isMusicBed: Boolean(item.combination_is_music_bed),
                bedStartNextAtSec: item.combination_bed_start_next_at_sec,
                bedDuckToDb: item.combination_bed_duck_to_db,
                bedFadeLeadSec: item.combination_bed_fade_lead_sec,
                hasRunningBed: Boolean(item.combination_has_running_bed),
                runningBedStartNextBeforeEndSec: item.combination_running_bed_start_next_before_end_sec,
                runningBedFadeToNext: item.combination_running_bed_fade_to_next,
                bedDuckTriggered: false,
                bedNextTriggered: false,
                runningBedNextTriggered: false
            } : null,
            clockItem: item || null
        };
    }

    const folder = item?.content_current_folder || 'Mods';
    const storedBasename = resolveBroadcastContentStoredMp3Basename(item);
    const fileStem = broadcastContentPlaybackStemFromStoredBasename(storedBasename);
    if (!fileStem) {
        return null;
    }
    return {
        kind: 'Content',
        group: 'content',
        fileName: fileStem,
        folder,
        fadeSetting: resolveClockItemFadeSetting(item, 'fast'),
        label: item?.item_name || storedBasename.replace(/\.mp3$/i, '') || fileStem,
        scheduledMinute: item?.minute ?? null,
        queueType: item?.__queueType || 'default',
        combination: item?.combination_key ? {
            key: item.combination_key,
            index: Number(item.combination_index) || 0,
            planQueueIndex: Number.isInteger(Number(item.combination_plan_index))
                ? Number(item.combination_plan_index)
                : null,
            isMusicBed: Boolean(item.combination_is_music_bed),
            bedStartNextAtSec: item.combination_bed_start_next_at_sec,
            bedDuckToDb: item.combination_bed_duck_to_db,
            bedFadeLeadSec: item.combination_bed_fade_lead_sec,
            hasRunningBed: Boolean(item.combination_has_running_bed),
            runningBedStartNextBeforeEndSec: item.combination_running_bed_start_next_before_end_sec,
            runningBedFadeToNext: item.combination_running_bed_fade_to_next,
            bedDuckTriggered: false,
            bedNextTriggered: false,
            runningBedNextTriggered: false
        } : null,
        clockItem: item || null
    };
}

async function createDefaultMusicSpec() {
    return createPlaybackSpecFromClockItem({ element_type: 'Music', item_name: 'Default Music' });
}

function combinationSequencePlanHasPendingItems() {
    const test = broadcastPlayer.combinationTest;
    if (!test?.active || !Array.isArray(test.plannedQueue) || !test.plannedQueue.length) {
        return false;
    }
    const idx = Number(test.nextPlanIndex) || 0;
    return idx < test.plannedQueue.length;
}

function combinationLiveSequenceHasPendingItems() {
    const seq = broadcastPlayer.combinationLiveSequence;
    if (!seq || !Array.isArray(seq.items)) {
        return false;
    }
    const idx = Number(seq.nextPlanIndex) || 0;
    return idx < seq.items.length;
}

function getCombinationLiveSequencePreloadIndex() {
    const seq = broadcastPlayer.combinationLiveSequence;
    if (!seq || !Array.isArray(seq.items)) {
        return null;
    }
    const idx = Number(seq.nextPlanIndex) || 0;
    return idx < seq.items.length ? idx : null;
}

function pinCombinationLiveSequence(combinationEntries) {
    if (!Array.isArray(combinationEntries) || !combinationEntries.length) {
        broadcastPlayer.combinationLiveSequence = null;
        return;
    }
    const combinationKey = combinationEntries[0]?.combination_key || '';
    broadcastPlayer.combinationLiveSequence = {
        key: combinationKey,
        items: combinationEntries.map((entry) => ({ ...entry })),
        nextPlanIndex: 1
    };
    logBroadcastCombination('liveSequencePinned', {
        key: combinationKey,
        totalItems: combinationEntries.length,
        nextPlanIndex: 1,
        order: combinationEntries.map((entry) => entry.item_name || entry.element_type || '')
    });
}

function advanceCombinationLiveSequenceAfterEntryStarted(entry) {
    if (broadcastPlayer.combinationTest?.active) {
        return;
    }
    const seq = broadcastPlayer.combinationLiveSequence;
    if (!seq || !entry?.spec?.combination?.key || seq.key !== entry.spec.combination.key) {
        return;
    }
    const startedIndex = Number(entry.spec.combination.index);
    if (!Number.isInteger(startedIndex) || startedIndex < 0) {
        return;
    }
    const nextIdx = startedIndex + 1;
    const currentPlanIndex = Number(seq.nextPlanIndex) || 0;
    if (nextIdx > currentPlanIndex) {
        seq.nextPlanIndex = nextIdx;
    }
    logBroadcastCombination('liveSequenceIndexAdvanced', {
        startedIndex,
        nextPlanIndex: seq.nextPlanIndex,
        totalItems: seq.items.length,
        label: entry.spec.label || '',
        kind: entry.spec.kind || ''
    });
}

function isCombinationLiveSequenceItemAlreadyPrefetched(item, combinationKey) {
    const targetIndex = Number(item?.combination_index);
    if (!Number.isInteger(targetIndex) || !combinationKey) {
        return false;
    }
    const slots = [
        broadcastPlayer.activeEntry,
        broadcastPlayer.preloadedEntry,
        broadcastPlayer.bufferedEntry,
        broadcastPlayer.overlappingEntry,
        broadcastPlayer.backgroundBedEntry
    ];
    return slots.some((entry) =>
        entry?.spec?.combination?.key === combinationKey
        && Number(entry.spec.combination.index) === targetIndex
    );
}

async function buildNextPlaybackSpecFromCombinationLiveSequence() {
    const seq = broadcastPlayer.combinationLiveSequence;
    if (!seq) {
        return null;
    }
    let idx = Number(seq.nextPlanIndex) || 0;
    while (idx < seq.items.length) {
        const item = seq.items[idx];
        if (isCombinationLiveSequenceItemAlreadyPrefetched(item, seq.key)) {
            idx += 1;
            continue;
        }
        const spec = await createPlaybackSpecFromClockItem(item);
        if (spec) {
            logBroadcastCombination('liveSequenceSpecResolved', {
                planIndex: idx,
                nextPlanIndex: seq.nextPlanIndex,
                label: spec.label || '',
                kind: spec.kind || '',
                remainingItems: seq.items.length - idx
            });
            return spec;
        }
        logBroadcastCombination('liveSequenceSpecCreateFailed', {
            planIndex: idx,
            nextPlanIndex: seq.nextPlanIndex,
            itemName: item?.item_name || '',
            elementType: item?.element_type || ''
        });
        break;
    }
    return null;
}

function clearCombinationLiveSequenceIfIdle() {
    const seq = broadcastPlayer.combinationLiveSequence;
    if (!seq) {
        return;
    }
    if (combinationLiveSequenceHasPendingItems()) {
        return;
    }
    const key = seq.key;
    const holdsCombination = [
        broadcastPlayer.activeEntry,
        broadcastPlayer.preloadedEntry,
        broadcastPlayer.bufferedEntry,
        broadcastPlayer.backgroundBedEntry,
        broadcastPlayer.overlappingEntry
    ].some((entry) => entry?.spec?.combination?.key === key);
    if (!holdsCombination) {
        logBroadcastCombination('liveSequenceCleared', { key });
        broadcastPlayer.combinationLiveSequence = null;
    }
}

function hasCombinationSequencePlan() {
    return combinationSequencePlanHasPendingItems();
}

function clearCombinationSequencePrefetchSlots() {
    if (broadcastPlayer.bufferedEntry) {
        try {
            unloadChannel(broadcastPlayer.bufferedEntry.channelIndex);
        } catch (error) {
            console.error('Combo buffer unload:', error);
        }
        broadcastPlayer.bufferedEntry = null;
    }
}

function getCombinationPlanPreloadIndex() {
    if (!hasCombinationSequencePlan()) {
        return null;
    }
    const idx = Number(broadcastPlayer.combinationTest.nextPlanIndex) || 0;
    const length = broadcastPlayer.combinationTest.plannedQueue.length;
    return idx < length ? idx : null;
}

function buildCombinationPlanQueueEntries(entries, combinationKey) {
    return (entries || []).map((entry, planIndex) => ({
        ...entry,
        combination_key: combinationKey || entry.combination_key || '',
        combination_plan_index: planIndex
    }));
}

function resolveCombinationPlanQueueIndexFromEntry(entry) {
    const fromSpec = Number(entry?.spec?.combination?.planQueueIndex);
    if (Number.isInteger(fromSpec) && fromSpec >= 0) {
        return fromSpec;
    }
    const test = broadcastPlayer.combinationTest;
    if (!test?.plannedQueue?.length) {
        return null;
    }
    const configIndex = Number(entry?.spec?.combination?.index);
    const label = String(entry?.spec?.label || '').trim();
    const foundIdx = test.plannedQueue.findIndex((row) =>
        Number(row?.combination_index) === configIndex
        && String(row?.item_name || row?.name || '').trim() === label
    );
    return foundIdx !== -1 ? foundIdx : null;
}

function advanceCombinationPlanAfterEntryStarted(entry) {
    if (!entry?.spec) {
        return;
    }
    if (hasCombinationSequencePlan()) {
        let planIndex = Number(entry.spec.combination?.planQueueIndex);
        if (!Number.isInteger(planIndex) || planIndex < 0) {
            planIndex = resolveCombinationPlanQueueIndexFromEntry(entry);
        }
        if (planIndex === null) {
            advanceCombinationLiveSequenceAfterEntryStarted(entry);
            return;
        }
        const test = broadcastPlayer.combinationTest;
        test.nextPlanIndex = planIndex + 1;
        logBroadcastCombination('planIndexAdvanced', {
            startedPlanIndex: planIndex,
            configIndex: entry.spec.combination?.index,
            nextPlanIndex: test.nextPlanIndex,
            label: entry.spec.label || '',
            kind: entry.spec.kind || ''
        });
        return;
    }
    advanceCombinationLiveSequenceAfterEntryStarted(entry);
}

async function buildNextPlaybackSpecFromCombinationPlan() {
    const test = broadcastPlayer.combinationTest;
    if (!test?.active || !Array.isArray(test.plannedQueue)) {
        return null;
    }
    const idx = getCombinationPlanPreloadIndex();
    if (idx === null) {
        return null;
    }
    const item = test.plannedQueue[idx];
    const spec = await createPlaybackSpecFromClockItem(item);
    if (!spec) {
        logBroadcastCombination('planSpecCreateFailed', {
            planIndex: idx,
            nextPlanIndex: test.nextPlanIndex,
            itemName: item?.item_name || '',
            elementType: item?.element_type || ''
        });
        return null;
    }
    logBroadcastCombination('planSpecResolved', {
        planIndex: idx,
        nextPlanIndex: test.nextPlanIndex,
        label: spec.label || '',
        kind: spec.kind || ''
    });
    return spec;
}

async function ensureNextCombinationSequencePreloaded() {
    if (!hasCombinationSequencePlan() || broadcastPlayer.preloadedEntry) {
        return;
    }
    await ensurePreloadedEntry();
}

function getActiveCombinationPlaybackKey() {
    const activeKey = broadcastPlayer.activeEntry?.spec?.combination?.key || '';
    if (activeKey) {
        return activeKey;
    }
    return broadcastPlayer.backgroundBedEntry?.spec?.combination?.key || '';
}

function getCombinationKeyFromQueueItem(item) {
    if (!item) {
        return '';
    }
    return String(item.combination_key || item.__resolvedSpec?.combination?.key || '').trim();
}

function queueHasPendingCombinationItems(combinationKey) {
    if (!combinationKey) {
        return false;
    }
    return broadcastPlayer.queue.some((item) => getCombinationKeyFromQueueItem(item) === combinationKey);
}

function prefetchHoldsPendingCombinationItems(combinationKey) {
    if (!combinationKey) {
        return false;
    }
    return [broadcastPlayer.preloadedEntry, broadcastPlayer.bufferedEntry].some(
        (entry) => entry?.spec?.combination?.key === combinationKey
    );
}

function isWithinActiveCombinationPlayback() {
    const combinationKey = getActiveCombinationPlaybackKey();
    if (!combinationKey) {
        return false;
    }
    if (combinationSequencePlanHasPendingItems()) {
        return true;
    }
    const liveSeq = broadcastPlayer.combinationLiveSequence;
    if (liveSeq?.key === combinationKey && combinationLiveSequenceHasPendingItems()) {
        return true;
    }
    return queueHasPendingCombinationItems(combinationKey) || prefetchHoldsPendingCombinationItems(combinationKey);
}

function shouldKeepPrefetchEntryDuringPrequeue(entry, activeCombinationKey) {
    if (!entry?.spec) {
        return false;
    }
    if (entry.spec.queueType === 'scheduled') {
        return true;
    }
    return Boolean(activeCombinationKey && entry.spec.combination?.key === activeCombinationKey);
}

function shouldContinueCombinationBackgroundBed(currentCombination, nextCombination) {
    return Boolean(
        broadcastPlayer.backgroundBedEntry
        && currentCombination?.key
        && nextCombination?.key
        && currentCombination.key === nextCombination.key
        && nextCombination.hasRunningBed
        && !nextCombination.isMusicBed
    );
}

function resolveRunningBedBedFadeSetting(backgroundBedEntry, currentCombination, nextCombination) {
    if (shouldContinueCombinationBackgroundBed(currentCombination, nextCombination)) {
        return 'none';
    }
    return normalizeFadeSetting(backgroundBedEntry?.spec?.fadeSetting, 'fast');
}

function scheduleOverlappingForegroundUnload(overlapEntry) {
    if (!overlapEntry || !Number.isInteger(overlapEntry.channelIndex)) {
        return;
    }
    const fadeSetting = normalizeFadeSetting(overlapEntry.spec?.fadeSetting, 'none');
    const unloadDelayMs = fadeSetting === 'none'
        ? 0
        : fadeSetting === 'abrupt'
            ? 600
            : getFadeOutUnloadDelayMs(fadeSetting, { extraBufferMs: 400 });
    logBroadcastCombination('scheduleOverlappingUnload', {
        label: overlapEntry.spec?.label || '',
        channelIndex: overlapEntry.channelIndex,
        fadeSetting,
        unloadDelayMs
    });
    scheduleConditionalChannelUnload(overlapEntry.channelIndex, overlapEntry.loadSerial, unloadDelayMs);
}

function hasOverlappingForegroundPlayback() {
    return Boolean(broadcastPlayer.overlappingEntry);
}

function maintainOverlappingForegroundEntry() {
    const overlapEntry = broadcastPlayer.overlappingEntry;
    if (!overlapEntry) {
        return;
    }
    if (!channelPlaybackHasFinished(overlapEntry.channelIndex)) {
        return;
    }
    scheduleOverlappingForegroundUnload(overlapEntry);
    clearCombinationTimers(overlapEntry);
    broadcastPlayer.overlappingEntry = null;
}

async function startRunningBedFollowerEarly(activeEntry, backgroundBedEntry) {
    await ensurePreloadedEntry();
    const nextEntry = broadcastPlayer.preloadedEntry;
    if (!nextEntry) {
        return false;
    }

    const currentCombination = activeEntry?.spec?.combination || null;
    const nextCombination = nextEntry?.spec?.combination || null;
    const continueExistingBed = shouldContinueCombinationBackgroundBed(currentCombination, nextCombination);
    const bedFadeSetting = resolveRunningBedBedFadeSetting(backgroundBedEntry, currentCombination, nextCombination);

    logBroadcastCombination('runningBedEarlyStart', {
        foregroundLabel: activeEntry?.spec?.label || '',
        foregroundChannelIndex: activeEntry?.channelIndex ?? null,
        nextLabel: nextEntry?.spec?.label || '',
        nextChannelIndex: nextEntry?.channelIndex ?? null,
        bedLabel: backgroundBedEntry?.spec?.label || '',
        bedChannelIndex: backgroundBedEntry?.channelIndex ?? null,
        bedRemaining: getChannelRemainingSeconds(backgroundBedEntry?.channelIndex),
        bedFadeSetting,
        continueExistingBed
    });

    if (hasCombinationSequencePlan()) {
        broadcastPlayer.preloadedEntry = null;
        clearCombinationSequencePrefetchSlots();
    } else {
        broadcastPlayer.preloadedEntry = broadcastPlayer.bufferedEntry;
        broadcastPlayer.bufferedEntry = null;
    }

    if (nextEntry.spec?.kind === 'Pause') {
        const sec = Math.max(0, Number(nextEntry.spec.pauseSeconds) || 0);
        nextEntry.pauseStartedAt = Date.now();
        nextEntry.pauseEndsAt = Date.now() + sec * 1000;
        scheduleMusicBedCombinationTimers(nextEntry);
    } else {
        const started = await startChannelPlayback(nextEntry.channelIndex);
        if (!started) {
            logBroadcastCombination('runningBedEarlyStartFailed', {
                nextLabel: nextEntry?.spec?.label || '',
                nextChannelIndex: nextEntry?.channelIndex ?? null
            });
            broadcastPlayer.preloadedEntry = nextEntry;
            await ensurePreloadedEntry();
            return false;
        }
    }

    if (nextEntry.spec.selection === 'Music' || nextEntry.spec.selection === 'Jingles') {
        await markTrackLastPlayed(nextEntry.spec.selection, nextEntry.spec.fileName);
    }

    clearCombinationTimers(activeEntry);
    broadcastPlayer.overlappingEntry = activeEntry;
    broadcastPlayer.activeEntry = nextEntry;
    advanceCombinationPlanAfterEntryStarted(nextEntry);
    scheduleMusicBedCombinationTimers(nextEntry);

    if (backgroundBedEntry && !continueExistingBed) {
        applyRunningBedFadeOutNow(backgroundBedEntry, currentCombination, nextCombination);
    }

    await preloadFollowerForShortActiveEntry();
    return true;
}

function shouldInsertAutoJingle(nextSpec) {
    const currentClock = getSelectedBroadcastClock();
    return Boolean(
        currentClock
        && isBcTruthy(currentClock.jingle_between_music)
        && broadcastPlayer.activeEntry
        && broadcastPlayer.activeEntry.spec.kind === 'Music'
        && nextSpec
        && nextSpec.kind === 'Music'
        && !nextSpec.skipAutoJingle
    );
}

function promoteBufferedBroadcastFollowerIfNeeded() {
    if (broadcastPlayer.preloadedEntry || !broadcastPlayer.bufferedEntry) {
        return false;
    }
    broadcastPlayer.preloadedEntry = broadcastPlayer.bufferedEntry;
    broadcastPlayer.bufferedEntry = null;
    logBroadcastCombination('promoteBufferedToPreloaded', {
        label: broadcastPlayer.preloadedEntry?.spec?.label || '',
        channelIndex: broadcastPlayer.preloadedEntry?.channelIndex ?? null
    });
    return true;
}

function requeueCombinationQueueItemIfNeeded(queued, nextSpec) {
    if (nextSpec || !queued) {
        return;
    }
    const combinationKey = getCombinationKeyFromQueueItem(queued);
    if (!combinationKey || !isWithinActiveCombinationPlayback()) {
        return;
    }
    broadcastPlayer.queue.unshift(queued);
    logBroadcastCombination('requeueUnresolvedCombinationItem', {
        itemName: queued.item_name || queued.__resolvedSpec?.label || '',
        elementType: queued.element_type || queued.__resolvedSpec?.kind || '',
        combinationKey,
        queueLength: broadcastPlayer.queue.length
    });
}

async function ensureActiveCombinationFollowerPreloaded() {
    if (!broadcastPlayer.running || broadcastPlayer.paused || broadcastPlayer.preloadedEntry) {
        return;
    }
    if (!isWithinActiveCombinationPlayback()) {
        return;
    }
    promoteBufferedBroadcastFollowerIfNeeded();
    if (broadcastPlayer.preloadedEntry) {
        return;
    }
    await ensurePreloadedEntry();
    promoteBufferedBroadcastFollowerIfNeeded();
}

function maybeResetCombinationRunningBedHandoff(previousEntry, nextEntry) {
    const prevComb = previousEntry?.spec?.combination;
    const nextComb = nextEntry?.spec?.combination;
    if (!prevComb?.key || prevComb.key !== nextComb?.key) {
        return;
    }
    const prevIndex = Number(prevComb.index);
    const nextIndex = Number(nextComb.index);
    if (Number.isInteger(prevIndex) && Number.isInteger(nextIndex) && nextIndex > prevIndex) {
        clearRunningBedFollowerHandoffState();
    }
}

async function buildNextPlaybackSpec() {
    let nextSpec = null;

    if (hasCombinationSequencePlan()) {
        return buildNextPlaybackSpecFromCombinationPlan();
    }

    if (getCombinationLiveSequencePreloadIndex() !== null) {
        nextSpec = await buildNextPlaybackSpecFromCombinationLiveSequence();
    }

    const activeComboKey = getActiveCombinationPlaybackKey();
    const blockMainQueueDuringCombination = Boolean(
        !nextSpec
        && activeComboKey
        && isWithinActiveCombinationPlayback()
        && !broadcastPlayer.combinationTest?.active
        && (
            combinationLiveSequenceHasPendingItems()
            || prefetchHoldsPendingCombinationItems(activeComboKey)
        )
    );

    if (!nextSpec && !blockMainQueueDuringCombination) {
        while (broadcastPlayer.queue.length > 0) {
            const queued = broadcastPlayer.queue.shift();
            nextSpec = await resolveQueuedPlaybackSpec(queued);
            if (nextSpec) {
                break;
            }
            requeueCombinationQueueItemIfNeeded(queued, nextSpec);
            if (isWithinActiveCombinationPlayback() && getCombinationKeyFromQueueItem(queued)) {
                break;
            }
        }
    }

    if (!nextSpec) {
        if (broadcastPlayer.combinationTest?.active) {
            return null;
        }
        if (isWithinActiveCombinationPlayback() && !broadcastPlayer.combinationTest?.active) {
            return null;
        }
        nextSpec = await createDefaultMusicSpec();
    }

    if (!nextSpec) {
        return null;
    }

    if (!broadcastPlayer.combinationTest?.active && shouldInsertAutoJingle(nextSpec)) {
        nextSpec.skipAutoJingle = true;
        nextSpec.queueType = 'deferred_after_jingle';
        broadcastPlayer.queue.unshift({
            __resolvedSpec: nextSpec,
            __queueType: 'deferred_after_jingle',
            minute: nextSpec.scheduledMinute
        });
        const autoJingle = await createPlaybackSpecFromClockItem({ element_type: 'Jingle', item_name: 'Auto Jingle' });
        if (autoJingle) {
            autoJingle.isAutoInserted = true;
            autoJingle.queueType = 'auto_jingle';
            return autoJingle;
        }
    }

    return nextSpec;
}

async function resolveQueuedPlaybackSpec(item) {
    if (normalizeClockElementType(item?.element_type) === 'Combination Element') {
        const combinationEntries = buildCombinationQueueEntries(item);
        if (!combinationEntries.length) {
            appendAutomationLog(
                'ai-content',
                'WARN',
                `[resolveQueue] Combination «${String(item?.item_name || '').trim()}» has no entries (AI/Content omitted in combos) — choose next queue entry.`
            );
            if (!broadcastPlayer.queue.length) {
                return null;
            }
            const nextQueued = broadcastPlayer.queue.shift();
            return resolveQueuedPlaybackSpec(nextQueued);
        }
        if (broadcastPlayer.combinationTest?.active) {
            for (let index = combinationEntries.length - 1; index >= 1; index -= 1) {
                broadcastPlayer.queue.unshift(combinationEntries[index]);
            }
        } else {
            pinCombinationLiveSequence(combinationEntries);
        }
        return createPlaybackSpecFromClockItem(combinationEntries[0]);
    }
    if (item && item.__resolvedSpec) {
        return item.__resolvedSpec;
    }
    return createPlaybackSpecFromClockItem(item);
}

async function preloadBroadcastEntry(spec) {
    if (!spec) {
        return null;
    }

    if (spec.kind === 'Pause') {
        const channelIndex = getNextBroadcastClockChannel(spec.group, { allowOccupiedFallback: true });
        if (channelIndex === null || channelIndex === undefined) {
            logBroadcastCombination('preloadEntryFailed', {
                label: spec.label || '',
                kind: spec.kind || '',
                group: spec.group || '',
                type: 'preloaded'
            });
            return null;
        }
        const channel = channels[channelIndex];
        channel.mediaSelection = null;
        channel.mediaKind = 'Pause';
        channel.mediaPath = null;
        channel.fadeSetting = spec.fadeSetting || 'fast';

        const entry = { spec, channelIndex, loadSerial: channel.loadSerial, pauseEndsAt: null, pauseStartedAt: null };
        broadcastPlayer.preloadedEntry = entry;
        return entry;
    }

    const channelIndex = getNextBroadcastClockChannel(spec.group, { allowOccupiedFallback: true });
    if (channelIndex === null || channelIndex === undefined) {
        logBroadcastCombination('preloadEntryFailed', {
            label: spec.label || '',
            kind: spec.kind || '',
            group: spec.group || '',
            type: 'preloaded'
        });
        return null;
    }
    const mediaOk = await loadBroadcastSpecOntoChannel(channelIndex, spec, { allowWhileLocked: true });
    if (!mediaOk) {
        logBroadcastCombination('preloadEntryMediaFailed', {
            label: spec.label || '',
            kind: spec.kind || '',
            relativePath: spec.relativePath || '',
            fileName: spec.fileName || '',
            channelIndex
        });
        unloadChannel(channelIndex);
        return null;
    }

    const channel = channels[channelIndex];
    const entry = { spec, channelIndex, loadSerial: channel.loadSerial };
    broadcastPlayer.preloadedEntry = entry;
    return entry;
}

async function preloadBufferedBroadcastEntry(spec) {
    if (!spec) {
        return null;
    }

    if (spec.kind === 'Pause') {
        const channelIndex = getNextBroadcastClockChannel(spec.group, { allowOccupiedFallback: false });
        if (channelIndex === null || channelIndex === undefined) {
            logBroadcastCombination('preloadEntryBlocked', {
                label: spec.label || '',
                kind: spec.kind || '',
                group: spec.group || '',
                type: 'buffered',
                activeChannel: broadcastPlayer.activeEntry?.channelIndex ?? null,
                preloadedChannel: broadcastPlayer.preloadedEntry?.channelIndex ?? null,
                backgroundBedChannel: broadcastPlayer.backgroundBedEntry?.channelIndex ?? null,
                queueLength: broadcastPlayer.queue.length
            });
            return null;
        }
        const channel = channels[channelIndex];
        channel.mediaSelection = null;
        channel.mediaKind = 'Pause';
        channel.mediaPath = null;
        channel.fadeSetting = spec.fadeSetting || 'fast';

        const entry = { spec, channelIndex, loadSerial: channel.loadSerial, pauseEndsAt: null, pauseStartedAt: null };
        broadcastPlayer.bufferedEntry = entry;
        return entry;
    }

    const channelIndex = getNextBroadcastClockChannel(spec.group, { allowOccupiedFallback: false });
    if (channelIndex === null || channelIndex === undefined) {
        logBroadcastCombination('preloadEntryBlocked', {
            label: spec.label || '',
            kind: spec.kind || '',
            group: spec.group || '',
            type: 'buffered',
            activeChannel: broadcastPlayer.activeEntry?.channelIndex ?? null,
            preloadedChannel: broadcastPlayer.preloadedEntry?.channelIndex ?? null,
            backgroundBedChannel: broadcastPlayer.backgroundBedEntry?.channelIndex ?? null,
            queueLength: broadcastPlayer.queue.length
        });
        return null;
    }
    const mediaOk = await loadBroadcastSpecOntoChannel(channelIndex, spec, { allowWhileLocked: true });
    if (!mediaOk) {
        logBroadcastCombination('preloadBufferedMediaFailed', {
            label: spec.label || '',
            kind: spec.kind || '',
            relativePath: spec.relativePath || '',
            fileName: spec.fileName || '',
            channelIndex
        });
        unloadChannel(channelIndex);
        return null;
    }

    const channel = channels[channelIndex];
    const entry = { spec, channelIndex, loadSerial: channel.loadSerial };
    broadcastPlayer.bufferedEntry = entry;
    return entry;
}

function requeueResolvedPlaybackSpec(spec) {
    if (!spec) {
        return;
    }

    broadcastPlayer.queue.unshift({
        __resolvedSpec: spec,
        __queueType: spec.queueType || 'default',
        minute: spec.scheduledMinute ?? null
    });
}

function isActiveCombinationPlaybackContext() {
    return Boolean(
        broadcastPlayer.combinationTest?.active
        || isWithinActiveCombinationPlayback()
    );
}

async function preloadPlaybackSpecWithFileFallback(spec, preloadFn) {
    if (!spec || typeof preloadFn !== 'function') {
        return null;
    }

    let loadedEntry = await preloadFn(spec);
    if (loadedEntry || spec.kind !== 'File' || !spec.relativePath) {
        return loadedEntry;
    }

    await ensureBroadcastClockFileIndexLoaded();
    const alternatePath = findBroadcastClockFileIndexMatch(spec);
    if (!alternatePath || alternatePath === spec.relativePath) {
        return null;
    }

    logBroadcastCombination('retryPreloadWithAlternatePath', {
        label: spec.label || '',
        fromPath: spec.relativePath,
        toPath: alternatePath
    });
    const retrySpec = { ...spec, relativePath: alternatePath };
    loadedEntry = await preloadFn(retrySpec);
    if (loadedEntry) {
        spec.relativePath = alternatePath;
    }
    return loadedEntry;
}

async function tryPreloadNextQueuedBroadcastSpec() {
    let nextSpec = null;
    if (hasCombinationSequencePlan()) {
        nextSpec = await buildNextPlaybackSpecFromCombinationPlan();
    } else {
        nextSpec = await buildNextPlaybackSpec();
    }
    if (!nextSpec) {
        return { loaded: false, stopQueueWalk: true };
    }

    const loadedEntry = await preloadPlaybackSpecWithFileFallback(nextSpec, preloadBroadcastEntry);
    if (loadedEntry) {
        return { loaded: true, stopQueueWalk: false };
    }

    if (hasCombinationSequencePlan()) {
        logBroadcastCombination('requeueFailedCombinationPlanPreload', {
            label: nextSpec.label || '',
            kind: nextSpec.kind || '',
            relativePath: nextSpec.relativePath || '',
            planIndex: getCombinationPlanPreloadIndex()
        });
        return { loaded: false, stopQueueWalk: true };
    }

    if (isActiveCombinationPlaybackContext() && nextSpec.combination?.key) {
        if (getCombinationLiveSequencePreloadIndex() !== null) {
            logBroadcastCombination('requeueFailedCombinationLivePreload', {
                label: nextSpec.label || '',
                kind: nextSpec.kind || '',
                relativePath: nextSpec.relativePath || '',
                planIndex: getCombinationLiveSequencePreloadIndex()
            });
            return { loaded: false, stopQueueWalk: true };
        }
        requeueResolvedPlaybackSpec(nextSpec);
        logBroadcastCombination('requeueFailedCombinationPreload', {
            label: nextSpec.label || '',
            kind: nextSpec.kind || '',
            relativePath: nextSpec.relativePath || '',
            queueLength: broadcastPlayer.queue.length
        });
        return { loaded: false, stopQueueWalk: true };
    }

    logBroadcastCombination('skipUnplayableQueueItem', {
        label: nextSpec.label || '',
        kind: nextSpec.kind || '',
        relativePath: nextSpec.relativePath || '',
        queueLength: broadcastPlayer.queue.length
    });
    return { loaded: false, stopQueueWalk: false };
}

function hasPendingBroadcastFollowerWork() {
    return broadcastPlayer.queue.length > 0
        || combinationSequencePlanHasPendingItems()
        || combinationLiveSequenceHasPendingItems();
}

async function ensurePreloadedEntry() {
    if (!broadcastPlayer.running || broadcastPlayer.paused) {
        return;
    }
    promoteBufferedBroadcastFollowerIfNeeded();
    if (broadcastPlayer.preloadedEntry) {
        return;
    }
    if (broadcastPlayer.transitionInProgress && !broadcastPlayer.combinationTest?.active) {
        return;
    }

    while (!broadcastPlayer.preloadedEntry && hasPendingBroadcastFollowerWork()) {
        const result = await tryPreloadNextQueuedBroadcastSpec();
        if (result.loaded || result.stopQueueWalk) {
            break;
        }
        if (hasCombinationSequencePlan()) {
            break;
        }
    }

    if (!broadcastPlayer.preloadedEntry && !hasCombinationSequencePlan()) {
        await tryPreloadNextQueuedBroadcastSpec();
    }
}

async function preloadBroadcastFollowerNow() {
    if (!broadcastPlayer.running || broadcastPlayer.paused) {
        return;
    }
    promoteBufferedBroadcastFollowerIfNeeded();
    if (broadcastPlayer.preloadedEntry) {
        return;
    }

    while (!broadcastPlayer.preloadedEntry && hasPendingBroadcastFollowerWork()) {
        const result = await tryPreloadNextQueuedBroadcastSpec();
        if (result.loaded || result.stopQueueWalk) {
            break;
        }
        if (hasCombinationSequencePlan()) {
            break;
        }
    }

    if (!broadcastPlayer.preloadedEntry && !hasCombinationSequencePlan()) {
        await tryPreloadNextQueuedBroadcastSpec();
    }
}

function shouldBufferFollowerForPreloadedEntry() {
    const preloadedSpec = broadcastPlayer.preloadedEntry?.spec;
    if (!preloadedSpec || broadcastPlayer.bufferedEntry) {
        return false;
    }

    return preloadedSpec.group === 'jingle' || preloadedSpec.group === 'content';
}

async function ensureBufferedFollowerEntry() {
    if (hasCombinationSequencePlan() || broadcastPlayer.combinationLiveSequence?.key) {
        return;
    }
    if (!broadcastPlayer.running || broadcastPlayer.paused || broadcastPlayer.transitionInProgress || !shouldBufferFollowerForPreloadedEntry()) {
        return;
    }
    if (isActiveCombinationPlaybackContext() && !broadcastPlayer.preloadedEntry) {
        return;
    }
    if (broadcastPlayer.queue.length === 0 && !combinationLiveSequenceHasPendingItems()) {
        return;
    }

    const nextSpec = await buildNextPlaybackSpec();
    if (!nextSpec) {
        return;
    }

    const loadedEntry = await preloadPlaybackSpecWithFileFallback(nextSpec, preloadBufferedBroadcastEntry);
    if (!loadedEntry && getCombinationLiveSequencePreloadIndex() === null) {
        requeueResolvedPlaybackSpec(nextSpec);
    }
}

async function startPreloadedBroadcastEntry() {
    const entry = broadcastPlayer.preloadedEntry;
    if (!entry) {
        return;
    }

    logBroadcastCombination('startPreloadedEntry', {
        label: entry.spec?.label || '',
        kind: entry.spec?.kind || '',
        channelIndex: entry.channelIndex,
        queueType: entry.spec?.queueType || ''
    });

    if (hasCombinationSequencePlan()) {
        broadcastPlayer.preloadedEntry = null;
        clearCombinationSequencePrefetchSlots();
    } else {
        broadcastPlayer.preloadedEntry = broadcastPlayer.bufferedEntry;
        broadcastPlayer.bufferedEntry = null;
    }
    broadcastPlayer.activeEntry = entry;
    advanceCombinationPlanAfterEntryStarted(entry);

    if (entry.spec?.kind === 'Pause') {
        const sec = Math.max(0, Number(entry.spec.pauseSeconds) || 0);
        entry.pauseStartedAt = Date.now();
        entry.pauseEndsAt = Date.now() + sec * 1000;
        scheduleMusicBedCombinationTimers(entry);
        await preloadFollowerForShortActiveEntry();
        return;
    }

    await startChannelPlayback(entry.channelIndex);

    if (entry.spec.selection === 'Music' || entry.spec.selection === 'Jingles') {
        await markTrackLastPlayed(entry.spec.selection, entry.spec.fileName);
    }

    scheduleMusicBedCombinationTimers(entry);
    if (entry.spec?.combination?.isMusicBed) {
        ensureCombinationMusicBedFollowerPreloaded().catch((error) => {
            console.error('Music bed follower preload failed:', error);
        });
    } else if (entry.spec?.combination?.hasRunningBed && broadcastPlayer.backgroundBedEntry) {
        scheduleRunningBedFollowerStartTimer(entry);
        await preloadFollowerForShortActiveEntry();
    } else if (hasCombinationSequencePlan()) {
        await ensureNextCombinationSequencePreloaded();
    } else {
        await preloadFollowerForShortActiveEntry();
    }
    clearCombinationLiveSequenceIfIdle();
}

async function startPreloadedBroadcastEntryOverBed() {
    const bedEntry = broadcastPlayer.activeEntry;
    if (!bedEntry) {
        return false;
    }
    if (!broadcastPlayer.preloadedEntry) {
        await ensureCombinationMusicBedFollowerPreloaded();
    }
    const nextEntry = broadcastPlayer.preloadedEntry;
    if (!nextEntry) {
        return false;
    }

    if (bedEntry.spec?.combination?.isMusicBed && !bedEntry.spec.combination.bedDuckTriggered) {
        const fadeLeadSec = Math.max(0, parseFlexibleNumber(bedEntry.spec.combination.bedFadeLeadSec) || 0);
        applyCombinationBedDuck(bedEntry, Math.max(120, fadeLeadSec * 1000));
    }

    logBroadcastCombination('startPreloadedEntryOverBed', {
        bedLabel: bedEntry.spec?.label || '',
        bedChannelIndex: bedEntry.channelIndex,
        nextLabel: nextEntry.spec?.label || '',
        nextChannelIndex: nextEntry.channelIndex,
        nextRelativePath: nextEntry.spec?.relativePath || ''
    });

    if (nextEntry.spec?.kind === 'Pause') {
        if (hasCombinationSequencePlan()) {
            broadcastPlayer.preloadedEntry = null;
            clearCombinationSequencePrefetchSlots();
        } else {
            broadcastPlayer.preloadedEntry = broadcastPlayer.bufferedEntry;
            broadcastPlayer.bufferedEntry = null;
        }
        broadcastPlayer.backgroundBedEntry = bedEntry;
        broadcastPlayer.activeEntry = nextEntry;
        advanceCombinationPlanAfterEntryStarted(nextEntry);
        const sec = Math.max(0, Number(nextEntry.spec.pauseSeconds) || 0);
        nextEntry.pauseStartedAt = Date.now();
        nextEntry.pauseEndsAt = Date.now() + sec * 1000;
        scheduleMusicBedCombinationTimers(nextEntry);
        if (nextEntry.spec?.combination?.hasRunningBed) {
            scheduleRunningBedFollowerStartTimer(nextEntry);
        }
        await preloadFollowerForShortActiveEntry();
        return true;
    }

    const started = await startChannelPlayback(nextEntry.channelIndex);
    if (!started) {
        logBroadcastCombination('overBedPlaybackFailed', {
            bedLabel: bedEntry.spec?.label || '',
            nextLabel: nextEntry.spec?.label || '',
            nextChannelIndex: nextEntry.channelIndex,
            nextRelativePath: nextEntry.spec?.relativePath || '',
            audioError: channels[nextEntry.channelIndex]?.audio?.error?.code ?? null
        });
        unloadChannel(nextEntry.channelIndex);
        broadcastPlayer.preloadedEntry = null;
        await ensurePreloadedEntry();
        if (broadcastPlayer.preloadedEntry) {
            return startPreloadedBroadcastEntryOverBed();
        }
        return false;
    }

    if (hasCombinationSequencePlan()) {
        broadcastPlayer.preloadedEntry = null;
        clearCombinationSequencePrefetchSlots();
    } else {
        broadcastPlayer.preloadedEntry = broadcastPlayer.bufferedEntry;
        broadcastPlayer.bufferedEntry = null;
    }
    broadcastPlayer.backgroundBedEntry = bedEntry;
    broadcastPlayer.activeEntry = nextEntry;
    advanceCombinationPlanAfterEntryStarted(nextEntry);

    if (nextEntry.spec.selection === 'Music' || nextEntry.spec.selection === 'Jingles') {
        await markTrackLastPlayed(nextEntry.spec.selection, nextEntry.spec.fileName);
    }

    if (nextEntry.spec?.combination?.hasRunningBed) {
        scheduleRunningBedFollowerStartTimer(nextEntry);
    }
    if (hasCombinationSequencePlan()) {
        await ensureNextCombinationSequencePreloaded();
    } else {
        await preloadFollowerForShortActiveEntry();
        if (!broadcastPlayer.preloadedEntry && nextEntry.spec?.combination?.key) {
            await ensurePreloadedEntry();
            await ensureBufferedFollowerEntry();
        }
    }
    return true;
}

async function preloadFollowerForShortActiveEntry() {
    if (!broadcastPlayer.running || broadcastPlayer.paused || broadcastPlayer.preloadedEntry || broadcastPlayer.transitionInProgress) {
        return;
    }

    const activeEntry = broadcastPlayer.activeEntry;
    if (!activeEntry) {
        return;
    }

    if (hasCombinationSequencePlan()) {
        await ensureNextCombinationSequencePreloaded();
        return;
    }

    const activeChannel = channels[activeEntry.channelIndex];
    const activeDuration = Number(activeChannel.duration) || 0;
    const isPauseActive = activeEntry.spec?.kind === 'Pause';
    const shouldPreloadImmediately = isPauseActive
        || activeEntry.spec?.group === 'jingle'
        || activeEntry.spec?.group === 'content';
    if (shouldPreloadImmediately || (activeDuration > 0 && activeDuration <= 31)) {
        await preloadBroadcastFollowerNow();
        if (!broadcastPlayer.preloadedEntry) {
            window.setTimeout(() => {
                preloadBroadcastFollowerNow().catch((error) => {
                    console.error('Broadcast clock follower preload error:', error);
                });
            }, 300);
        }
    }
}

function shouldUseNaturalFastOverlap(spec) {
    return Boolean(
        spec
        && spec.fadeSetting === 'fast'
        && (spec.kind === 'Music' || spec.kind === 'Jingle' || spec.kind === 'File')
    );
}

async function handleCombinationPlaybackFlow() {
    const activeEntry = broadcastPlayer.activeEntry;
    if (!activeEntry?.spec?.combination) {
        return false;
    }

    const activeSpec = activeEntry.spec;
    const activeChannel = channels[activeEntry.channelIndex];
    let activeTime = Number(activeChannel?.currentTime) || 0;
    if (activeSpec.kind === 'Pause' && activeEntry.pauseStartedAt) {
        activeTime = Math.max(0, (Date.now() - activeEntry.pauseStartedAt) / 1000);
    }

    if (activeSpec.combination.isMusicBed) {
        return handleCombinationMusicBedPlaybackFlow();
    }

    if (activeSpec.combination.hasRunningBed && broadcastPlayer.backgroundBedEntry) {
        if (isRunningBedFollowerHandoffDone(activeSpec.combination.key)) {
            return false;
        }
        const triggerLead = getRunningBedTriggerLeadSec(activeSpec.combination);
        const activeRemaining = getActiveEntryRemainingSeconds(activeEntry);
        const bedRemaining = getChannelRemainingSeconds(broadcastPlayer.backgroundBedEntry.channelIndex);

        logBroadcastCombination('runningBedMonitor', {
            activeLabel: activeSpec.label || '',
            activeChannelIndex: activeEntry.channelIndex,
            activeRemaining,
            bedChannelIndex: broadcastPlayer.backgroundBedEntry.channelIndex,
            bedRemaining,
            triggerLead,
            preloadedChannelIndex: broadcastPlayer.preloadedEntry?.channelIndex ?? null,
            bufferedChannelIndex: broadcastPlayer.bufferedEntry?.channelIndex ?? null,
            queueLength: broadcastPlayer.queue.length,
            hasOverlappingForeground: Boolean(broadcastPlayer.overlappingEntry)
        });

        if (
            !activeSpec.combination.runningBedNextTriggered
            && triggerLead > 0
            && Number.isFinite(activeRemaining)
            && activeRemaining > triggerLead
            && !activeEntry.runningBedFollowerTimeoutId
        ) {
            scheduleRunningBedFollowerStartTimer(activeEntry);
        }

        if (!activeSpec.combination.runningBedNextTriggered && triggerLead > 0 && activeRemaining <= triggerLead) {
            logBroadcastCombination('runningBedTrigger', {
                activeLabel: activeSpec.label || '',
                activeChannelIndex: activeEntry.channelIndex,
                activeRemaining,
                bedRemaining,
                triggerLead
            });
            const started = await tryStartRunningBedFollowerEarly(activeEntry);
            if (!started) {
                logBroadcastCombination('runningBedMissingPreloaded', {
                    activeLabel: activeSpec.label || '',
                    queueLength: broadcastPlayer.queue.length
                });
            }
            return started;
        }
    }

    return false;
}

function getBroadcastTransitionLeadTimeSeconds(spec, channelIndex = null) {
    if (spec?.fadeSetting === 'none') {
        return 0;
    }
    if (spec?.fadeSetting === 'abrupt') {
        return 0.4;
    }
    if (spec?.fadeSetting === 'slowfadeout') {
        if (Number.isInteger(channelIndex)) {
            const duration = Number(channels[channelIndex]?.duration) || 0;
            if (duration > 0) {
                return Math.max(0, Math.min(10, duration - 0.1));
            }
        }
        return 10;
    }
    if (shouldUseNaturalFastOverlap(spec)) {
        const configuredLeadTime = getBroadcastSettingNumber('crossfade_after_fast_ending_seconds', 1.5);
        if (Number.isInteger(channelIndex)) {
            const duration = Number(channels[channelIndex]?.duration) || 0;
            if (duration > 0) {
                return Math.max(0, Math.min(configuredLeadTime, duration - 0.1));
            }
        }
        return configuredLeadTime;
    }
    return 4;
}

function shouldPreserveBufferedEntryForScheduledTransition(nextEntry) {
    const bufferedEntry = broadcastPlayer.bufferedEntry;
    if (!bufferedEntry || !nextEntry?.spec) {
        return false;
    }

    const nextCombinationKey = nextEntry.spec.combination?.key || '';
    const bufferedCombinationKey = bufferedEntry.spec?.combination?.key || '';
    if (nextCombinationKey && bufferedCombinationKey && nextCombinationKey === bufferedCombinationKey) {
        return true;
    }

    return Boolean(
        nextEntry.spec.queueType === 'scheduled'
        && bufferedEntry.spec?.queueType === 'scheduled'
        && nextEntry.spec.scheduledMinute !== null
        && nextEntry.spec.scheduledMinute === bufferedEntry.spec?.scheduledMinute
    );
}

async function transitionToPreparedBroadcastEntry(force = false) {
    if (broadcastPlayer.transitionInProgress) {
        return;
    }

    const currentEntry = broadcastPlayer.activeEntry;
    if (!currentEntry) {
        await ensurePreloadedEntry();
        await startPreloadedBroadcastEntry();
        return;
    }

    const channel = channels[currentEntry.channelIndex];
    const remaining = getChannelRemainingSeconds(currentEntry.channelIndex);
    const leadTime = getBroadcastTransitionLeadTimeSeconds(currentEntry.spec, currentEntry.channelIndex);
    if (!force && remaining > leadTime) {
        return;
    }

    await ensureActiveCombinationFollowerPreloaded();
    await ensureBufferedFollowerEntry();
    promoteBufferedBroadcastFollowerIfNeeded();
    if (!broadcastPlayer.preloadedEntry) {
        if (broadcastPlayer.combinationTest?.active) {
            if (combinationSequencePlanHasPendingItems()) {
                logBroadcastCombination('transitionBlockedPlanPending', {
                    currentLabel: currentEntry.spec?.label || '',
                    nextPlanIndex: broadcastPlayer.combinationTest.nextPlanIndex,
                    planLength: broadcastPlayer.combinationTest.plannedQueue?.length || 0
                });
            }
            return;
        }
        if (isWithinActiveCombinationPlayback()) {
            await preloadBroadcastFollowerNow();
            promoteBufferedBroadcastFollowerIfNeeded();
            if (!broadcastPlayer.preloadedEntry) {
                logBroadcastCombination('transitionBlockedNoCombinationFollower', {
                    currentLabel: currentEntry.spec?.label || '',
                    combinationKey: getActiveCombinationPlaybackKey(),
                    queueLength: broadcastPlayer.queue.length,
                    liveSequenceNextPlanIndex: broadcastPlayer.combinationLiveSequence?.nextPlanIndex ?? null,
                    liveSequenceTotalItems: broadcastPlayer.combinationLiveSequence?.items?.length || 0,
                    hasBuffered: Boolean(broadcastPlayer.bufferedEntry)
                });
                return;
            }
        } else {
            const emergencySpec = await createDefaultMusicSpec();
            if (emergencySpec) {
                await preloadBroadcastEntry(emergencySpec);
            }
            if (!broadcastPlayer.preloadedEntry) {
                return;
            }
        }
    }

    const preloadedEntry = broadcastPlayer.preloadedEntry;
    const preloadedComb = preloadedEntry?.spec?.combination;
    const currentComb = currentEntry.spec?.combination;
    if (
        preloadedComb?.key
        && currentComb?.key === preloadedComb.key
        && Number(currentComb.index) === Number(preloadedComb.index)
    ) {
        logBroadcastCombination('transitionBlockedDuplicateCombinationIndex', {
            label: currentEntry.spec?.label || '',
            combinationIndex: currentComb.index
        });
        broadcastPlayer.preloadedEntry = null;
        broadcastPlayer.bufferedEntry = null;
        await preloadBroadcastFollowerNow();
        promoteBufferedBroadcastFollowerIfNeeded();
        if (!broadcastPlayer.preloadedEntry) {
            return;
        }
    }

    broadcastPlayer.transitionInProgress = true;
    const nextEntry = broadcastPlayer.preloadedEntry;
    const backgroundBedEntry = broadcastPlayer.backgroundBedEntry;
    const nextCombination = nextEntry?.spec?.combination || null;
    const currentCombination = currentEntry.spec?.combination || null;
    const continueExistingBed = shouldContinueCombinationBackgroundBed(currentCombination, nextCombination);
    if (nextEntry?.spec?.queueType === 'scheduled') {
        const channelsToKeep = [currentEntry.channelIndex, nextEntry.channelIndex];
        if (broadcastPlayer.overlappingEntry?.channelIndex !== undefined && broadcastPlayer.overlappingEntry !== null) {
            channelsToKeep.push(broadcastPlayer.overlappingEntry.channelIndex);
        }
        if (backgroundBedEntry?.channelIndex !== undefined && backgroundBedEntry !== null) {
            channelsToKeep.push(backgroundBedEntry.channelIndex);
        }
        const preserveBufferedEntry = shouldPreserveBufferedEntryForScheduledTransition(nextEntry);
        if (
            preserveBufferedEntry
            && broadcastPlayer.bufferedEntry
            && broadcastPlayer.bufferedEntry.channelIndex !== nextEntry.channelIndex
        ) {
            channelsToKeep.push(broadcastPlayer.bufferedEntry.channelIndex);
        }
        if (
            broadcastPlayer.bufferedEntry
            && broadcastPlayer.bufferedEntry.channelIndex !== nextEntry.channelIndex
            && !preserveBufferedEntry
        ) {
            unloadChannel(broadcastPlayer.bufferedEntry.channelIndex);
            broadcastPlayer.bufferedEntry = null;
        }
        resetBroadcastClockChannelsExcept(channelsToKeep);
    }
    logBroadcastCombination('transitionDecision', {
        currentLabel: currentEntry.spec?.label || '',
        currentChannelIndex: currentEntry.channelIndex,
        currentKind: currentEntry.spec?.kind || '',
        nextLabel: nextEntry?.spec?.label || '',
        nextChannelIndex: nextEntry?.channelIndex ?? null,
        nextQueueType: nextEntry?.spec?.queueType || '',
        backgroundBedChannelIndex: backgroundBedEntry?.channelIndex ?? null,
        continueExistingBed,
        remaining,
        leadTime,
        currentIsPlaying: channels[currentEntry.channelIndex]?.isPlaying,
        currentTime: channels[currentEntry.channelIndex]?.currentTime,
        currentDuration: channels[currentEntry.channelIndex]?.duration
    });
    if (
        currentEntry.spec?.fadeSetting !== 'none'
        && currentEntry.spec?.fadeSetting !== 'abrupt'
        && !shouldUseNaturalFastOverlap(currentEntry.spec)
        && window.MixerAPI
        && typeof window.MixerAPI.fadeOut === 'function'
    ) {
        window.MixerAPI.fadeOut(currentEntry.channelIndex, getMixerFadeSpeed(currentEntry.spec.fadeSetting || 'fast'));
    }

    if (backgroundBedEntry && !continueExistingBed) {
        const bedFadeSetting = resolveRunningBedBedFadeSetting(
            backgroundBedEntry,
            currentCombination,
            nextCombination
        );
        logBroadcastCombination('finalBedTransition', {
            currentLabel: currentEntry.spec?.label || '',
            nextLabel: nextEntry?.spec?.label || '',
            bedLabel: backgroundBedEntry.spec?.label || '',
            bedChannelIndex: backgroundBedEntry.channelIndex,
            bedFadeSetting
        });
        if (
            bedFadeSetting !== 'none'
            && bedFadeSetting !== 'abrupt'
            && window.MixerAPI
            && typeof window.MixerAPI.fadeOut === 'function'
        ) {
            window.MixerAPI.fadeOut(backgroundBedEntry.channelIndex, getMixerFadeSpeed(bedFadeSetting));
        }
        const bedUnloadDelayMs = bedFadeSetting === 'none'
            ? 0
            : bedFadeSetting === 'abrupt'
                ? 600
                : getFadeOutUnloadDelayMs(bedFadeSetting, { extraBufferMs: 400 });
        logBroadcastCombination('scheduleFinalBedUnload', {
            label: backgroundBedEntry.spec?.label || '',
            channelIndex: backgroundBedEntry.channelIndex,
            bedFadeSetting,
            bedUnloadDelayMs
        });
        scheduleConditionalChannelUnload(backgroundBedEntry.channelIndex, backgroundBedEntry.loadSerial, bedUnloadDelayMs);
        broadcastPlayer.backgroundBedEntry = null;
    }

    maybeResetCombinationRunningBedHandoff(currentEntry, nextEntry);
    await startPreloadedBroadcastEntry();

    const unloadDelayMs = currentEntry.spec?.fadeSetting === 'none'
        ? 0
        : currentEntry.spec?.fadeSetting === 'abrupt'
            ? Math.max(600, Math.round(remaining * 1000) + 400)
        : shouldUseNaturalFastOverlap(currentEntry.spec)
            ? 4000
            : getFadeOutUnloadDelayMs(currentEntry.spec?.fadeSetting, { extraBufferMs: 400 });
    logBroadcastCombination('scheduleCurrentUnload', {
        label: currentEntry.spec?.label || '',
        channelIndex: currentEntry.channelIndex,
        fadeSetting: currentEntry.spec?.fadeSetting || '',
        unloadDelayMs
    });
    scheduleConditionalChannelUnload(currentEntry.channelIndex, currentEntry.loadSerial, unloadDelayMs);

    broadcastPlayer.transitionInProgress = false;
    clearCombinationLiveSequenceIfIdle();
    await preloadFollowerForShortActiveEntry();
}

/**
 * We moved the upcoming program clock forward ("prestart"), but wall clock is still in the previous hour.
 * Then do not resolve/sync against still-valid old matrix or run enqueue/prequeue logic from previous hour.
 */
function isBroadcastExclusivePrestartedClockHeld(now) {
    const ps = broadcastPlayer.prestartedHourState;
    if (!ps?.explicitClockId || selectedClockId !== ps.explicitClockId) {
        return false;
    }
    if (getBroadcastHourToken(now) === ps.targetHourKey) {
        return false;
    }
    const boundary = new Date(now.getTime());
    boundary.setHours(boundary.getHours() + 1, 0, 0, 0);
    if (boundary.getTime() <= now.getTime()) {
        return false;
    }
    const boundaryToken = getBroadcastHourToken(boundary);
    if (ps.targetHourKey !== boundaryToken) {
        broadcastPlayer.prestartedHourState = null;
        return false;
    }
    const clockAtBoundary = resolveBroadcastClockForDate(boundary);
    if (!clockAtBoundary || clockAtBoundary.id !== ps.explicitClockId || !isBcTruthy(clockAtBoundary.start_at_totp)) {
        broadcastPlayer.prestartedHourState = null;
        return false;
    }
    return true;
}

/** During automation: if resolved program clock has different ID, reload items and clear queue. */
async function syncResolvedBroadcastClockDuringPlayback(now) {
    if (!broadcastPlayer.running) {
        return;
    }
    if (isBroadcastExclusivePrestartedClockHeld(now)) {
        return;
    }
    const resolved = resolveBroadcastClockForDate(now);
    if (!resolved?.id || resolved.id === selectedClockId) {
        return;
    }
    selectedClockId = resolved.id;
    updateCurrentBroadcastClockDisplay(resolved);
    await loadBroadcastClockData(selectedClockId);
    broadcastPlayer.clockId = selectedClockId || null;
    broadcastPlayer.queue = [];
    broadcastPlayer.processedScheduleKeys.clear();
    broadcastPlayer.prestartedHourState = null;
    broadcastPlayer.lastHourKey = getBroadcastHourToken(now);
    resetBroadcastPlaybackPrefetchState();
}

function enqueueScheduledClockItems(now) {
    const psPre = broadcastPlayer.prestartedHourState;
    if (psPre?.explicitClockId && selectedClockId === psPre.explicitClockId && getBroadcastHourToken(now) === psPre.targetHourKey) {
        if (psPre.processedScheduleKeys) {
            psPre.processedScheduleKeys.forEach((key) => {
                broadcastPlayer.processedScheduleKeys.add(key);
            });
        }
        broadcastPlayer.prestartedHourState = null;
    }
    if (isBroadcastExclusivePrestartedClockHeld(now)) {
        return;
    }

    const hourKey = getBroadcastHourToken(now);
    if (broadcastPlayer.lastHourKey !== hourKey) {
        broadcastPlayer.queue = [];
        broadcastPlayer.lastHourKey = hourKey;
        broadcastPlayer.processedScheduleKeys.clear();
        clearBroadcastFileIndexCache();
        resetBroadcastPlaybackPrefetchState();
        clearPendingTotpRestart();
        void refreshBroadcastClockFileIndexIfChanged();
        if (broadcastPlayer.prestartedHourState?.targetHourKey === hourKey) {
            broadcastPlayer.prestartedHourState.processedScheduleKeys.forEach((key) => {
                broadcastPlayer.processedScheduleKeys.add(key);
            });
        } else {
            broadcastPlayer.prestartedHourState = null;
        }
    }

    const currentMinute = now.getMinutes();
    const sortedItems = getCurrentClockItemsSorted();
    const items = sortedItems.filter((item) => Number(item.minute) === currentMinute);
    items.forEach((item) => {
        const scheduleKey = broadcastScheduleKeyForClockItem(hourKey, sortedItems, item);
        if (!scheduleKey || broadcastPlayer.processedScheduleKeys.has(scheduleKey)) {
            return;
        }
        broadcastPlayer.processedScheduleKeys.add(scheduleKey);
        enqueueAutoAiContentGenerationForPlaybackSlot(now, item);

        if (shouldExcludeStandaloneAiContentFromMixerQueue(item)) {
            return;
        }
        broadcastPlayer.queue.push({
            ...item,
            __queueType: 'scheduled'
        });
    });
}

function prequeueUpcomingScheduledClockItems(now, remainingSeconds) {
    if (!Number.isFinite(remainingSeconds) || remainingSeconds <= 0) {
        return false;
    }
    if (isBroadcastExclusivePrestartedClockHeld(now)) {
        return false;
    }

    const activeSpec = broadcastPlayer.activeEntry?.spec || null;
    if (!activeSpec || activeSpec.kind !== 'Music') {
        return false;
    }
    if (activeSpec.combination) {
        return false;
    }

    const endTime = new Date(now.getTime() + (remainingSeconds * 1000));
    if (getBroadcastHourToken(endTime) !== getBroadcastHourToken(now)) {
        return false;
    }

    const currentMinute = now.getMinutes();
    const endMinute = endTime.getMinutes();
    if (endMinute <= currentMinute) {
        return false;
    }

    const hourKey = getBroadcastHourToken(now);
    const sortedItems = getCurrentClockItemsSorted();
    const items = sortedItems.filter((item) => {
        const minute = Number(item.minute);
        return minute > currentMinute && minute <= endMinute;
    });

    if (!items.length) {
        return false;
    }

    let inserted = false;
    items.forEach((item) => {
        const scheduleKey = broadcastScheduleKeyForClockItem(hourKey, sortedItems, item);
        if (!scheduleKey || broadcastPlayer.processedScheduleKeys.has(scheduleKey)) {
            return;
        }
        broadcastPlayer.processedScheduleKeys.add(scheduleKey);
        enqueueAutoAiContentGenerationForPlaybackSlot(now, item);

        if (shouldExcludeStandaloneAiContentFromMixerQueue(item)) {
            return;
        }
        broadcastPlayer.queue.push({
            ...item,
            __queueType: 'scheduled'
        });
        inserted = true;
    });

    if (!inserted) {
        return false;
    }

    broadcastPlayer.queue = broadcastPlayer.queue.filter((item) => {
        const queueType = item?.__queueType || item?.__resolvedSpec?.queueType || 'default';
        return queueType === 'scheduled';
    });

    const activeCombinationKey = activeSpec.combination?.key || '';
    if (broadcastPlayer.preloadedEntry && !shouldKeepPrefetchEntryDuringPrequeue(broadcastPlayer.preloadedEntry, activeCombinationKey)) {
        unloadChannel(broadcastPlayer.preloadedEntry.channelIndex);
        broadcastPlayer.preloadedEntry = null;
    }
    if (broadcastPlayer.bufferedEntry && !shouldKeepPrefetchEntryDuringPrequeue(broadcastPlayer.bufferedEntry, activeCombinationKey)) {
        unloadChannel(broadcastPlayer.bufferedEntry.channelIndex);
        broadcastPlayer.bufferedEntry = null;
    }

    logBroadcastCombination('prequeueScheduledItems', {
        currentLabel: activeSpec.label || '',
        currentMinute,
        endMinute,
        queuedLabels: items.map((item) => item.item_name || item.element_type || '')
    });
    return true;
}

async function maybePrestartUpcomingBroadcastClock(now, remainingSeconds) {
    if (!broadcastPlayer.activeEntry) {
        return false;
    }

    const activeSpec = broadcastPlayer.activeEntry.spec || null;
    const canPrestartFromCurrentEntry = activeSpec?.kind === 'Music'
        || (activeSpec?.kind === 'Jingle' && activeSpec?.isAutoInserted);
    if (!canPrestartFromCurrentEntry) {
        return false;
    }

    // "Start before TOTP" (seconds): only relevant when upcoming program clock uses "Start at TOTP" –
    // then do not start another shortened piece before hour-head cut.
    // Without start_at_totp: play previous element; matrix switch when sync/resolve applies to new hour.
    const thresholdSeconds = getBroadcastSettingNumber('broadcast_clock_start_before_totp_seconds', 3);
    const nextHour = new Date(now.getTime());
    nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);
    const millisUntilNextHour = nextHour.getTime() - now.getTime();
    if (millisUntilNextHour > (thresholdSeconds * 1000)) {
        return false;
    }

    const transitionLeadTime = getBroadcastTransitionLeadTimeSeconds(activeSpec, broadcastPlayer.activeEntry?.channelIndex ?? null);
    if (remainingSeconds > transitionLeadTime) {
        return false;
    }

    const targetClock = resolveBroadcastClockForDate(nextHour);
    if (!targetClock) {
        return false;
    }
    if (!isBcTruthy(targetClock.start_at_totp)) {
        broadcastPlayer.prestartedHourState = null;
        return false;
    }

    const targetHourKey = getBroadcastHourToken(nextHour);
    if (broadcastPlayer.prestartedHourState?.targetHourKey === targetHourKey) {
        return false;
    }

    clearPendingTotpRestart();

    const currentEntry = broadcastPlayer.activeEntry;
    const activeChannelIndex = currentEntry?.channelIndex ?? null;

    if (broadcastPlayer.preloadedEntry) {
        unloadChannel(broadcastPlayer.preloadedEntry.channelIndex);
        broadcastPlayer.preloadedEntry = null;
    }
    if (broadcastPlayer.bufferedEntry) {
        unloadChannel(broadcastPlayer.bufferedEntry.channelIndex);
        broadcastPlayer.bufferedEntry = null;
    }

    selectedClockId = targetClock.id;
    await loadBroadcastClockData(selectedClockId);
    broadcastPlayer.clockId = selectedClockId;
    updateCurrentBroadcastClockDisplay(targetClock);

    primeFollowHourEarlyQueue(targetHourKey, targetClock.id);

    resetBroadcastClockChannelsExcept(activeChannelIndex !== null ? [activeChannelIndex] : []);
    await ensurePreloadedEntry();
    await transitionToPreparedBroadcastEntry(true);

    return true;
}

// --- Auto-create AI/content elements when minute slot is reached ---
// Stand-alone "AI Content" / "Content" are not played in mixer (no queue).
// When global "Create AI Content" and element checkbox active: scrape/prompt/TTS runs in background.

function shouldExcludeStandaloneAiContentFromMixerQueue(itemLike) {
    const et = String(itemLike?.element_type || '').trim().toLowerCase();
    return et === 'ai content' || et === 'content';
}

function clearMixerCreateAiErrorBanner() {
    const el = document.getElementById('mixer-create-ai-content-error');
    if (!el) {
        return;
    }
    el.textContent = '';
    el.classList.remove('is-visible');
}

function showMixerCreateAiErrorBanner(message) {
    const el = document.getElementById('mixer-create-ai-content-error');
    if (!el) {
        return;
    }
    const text = String(message || '').trim();
    el.textContent = text;
    el.classList.toggle('is-visible', Boolean(text));
}

function appendAutomationLog(channel, level, message) {
    const normalizedChannel = channel === 'content-element' ? 'content-element' : 'ai-content';
    const body = JSON.stringify({
        channel: normalizedChannel,
        level: level || 'INFO',
        message: String(message ?? '')
    });
    fetch('broadcast-automation-log.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body
    }).catch(() => {});
}

function isLiveBroadcastAutomatedMusicPlaybackContext() {
    return Boolean(
        broadcastPlayer.running
        && !broadcastPlayer.paused
        && isBroadcastClockUiLocked()
        && !broadcastPlayer.combinationTest?.active
        && !audioSettingsFadePreview.active
        && isBroadcastSettingTruthy('music_logging_enabled')
    );
}

function isBroadcastMusicChannel(channelIndex) {
    const channel = channels[channelIndex];
    if (!channel?.fileName) {
        return false;
    }
    if (channel.mediaKind === 'Music' || channel.mediaSelection === 'Music') {
        return true;
    }
    const relatedEntries = [
        broadcastPlayer.activeEntry,
        broadcastPlayer.preloadedEntry,
        broadcastPlayer.overlappingEntry
    ].filter(Boolean);
    return relatedEntries.some((entry) => {
        if (entry.channelIndex !== channelIndex) {
            return false;
        }
        return entry.spec?.kind === 'Music' || entry.spec?.selection === 'Music';
    });
}

function logAutomatedMusicPlayback(fileName) {
    const stem = String(fileName ?? '').trim().replace(/\.mp3$/i, '');
    if (!stem) {
        return;
    }
    fetch('log-music-playback.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: stem })
    }).catch(() => {});
}

function isCdNowPlayingChannel(channelIndex) {
    return channelIndex === 0 || channelIndex === 1;
}

function normalizeNowPlayingTitle(fileName) {
    return String(fileName ?? '').trim().replace(/\.mp3$/i, '');
}

function isCdChannelCurrentlyPlaying(channelIndex) {
    const channel = channels[channelIndex];
    if (!channel?.fileName || !channel.audio) {
        return false;
    }
    return channel.isPlaying && !channel.audio.paused;
}

function resolveCdNowPlayingTitle() {
    const activeChannels = CD_NOW_PLAYING_CHANNEL_INDICES.filter(isCdChannelCurrentlyPlaying);
    if (activeChannels.length === 0) {
        return '';
    }
    activeChannels.sort((a, b) => (cdNowPlayingLastStartedAt[b] || 0) - (cdNowPlayingLastStartedAt[a] || 0));
    return normalizeNowPlayingTitle(channels[activeChannels[0]].fileName);
}

function queueSyncNowPlayingToServer() {
    if (nowPlayingSyncTimer) {
        window.clearTimeout(nowPlayingSyncTimer);
    }
    nowPlayingSyncTimer = window.setTimeout(() => {
        nowPlayingSyncTimer = null;
        const title = resolveCdNowPlayingTitle();
        fetch('update-now-playing.php', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title })
        }).catch(() => {});
    }, 50);
}

function handleCdNowPlayingPlay(channelIndex) {
    if (!isCdNowPlayingChannel(channelIndex)) {
        return;
    }
    cdNowPlayingLastStartedAt[channelIndex] = Date.now();
    queueSyncNowPlayingToServer();
}

function handleCdNowPlayingPlaybackChanged(channelIndex) {
    if (!isCdNowPlayingChannel(channelIndex)) {
        return;
    }
    queueSyncNowPlayingToServer();
}

async function disableAutomatedContentCheckboxOnError(visibleMessage) {
    showMixerCreateAiErrorBanner(visibleMessage);
    if (!bcState.settings) {
        bcState.settings = {};
    }
    bcState.settings.create_ai_content_enabled = '0';
    syncCreateAiContentCheckboxElements(false);
    try {
        const response = await fetch('broadcast-clock-settings.php', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(buildBroadcastSettingsPayloadFromBcState({
                create_ai_content_enabled: false
            }))
        });
        let data = null;
        try {
            data = await response.json();
        } catch (e) {
            data = null;
        }
        if (data && data.settings) {
            bcState.settings = data.settings;
        }
    } catch (e) {
        appendAutomationLog(
            'ai-content',
            'ERROR',
            `disableAutomatedContentCheckboxOnError failed: ${e && e.message ? e.message : e}`
        );
    }
}

function automationTtsSpeedFromItem(itemLike) {
    return parseFloat(normalizeMainItemTtsSpeedKey(itemLike?.tts_speed ?? 1));
}

function automationVoiceIdForSubItem(sub, parentRow) {
    const fromSub = String(sub?.voice_id || '').trim();
    if (fromSub) {
        return fromSub;
    }
    return String(parentRow?.voice_id || '').trim();
}

function patchStandaloneQueueFilePath(minute, itemName, elementType, relativePath) {
    broadcastPlayer.queue.forEach((q) => {
        if (Number(q?.minute) !== Number(minute)) {
            return;
        }
        if (String(q?.item_name || '') !== String(itemName || '')) {
            return;
        }
        if (String(q?.element_type || '') !== String(elementType || '')) {
            return;
        }
        q.file_path = relativePath || '';
    });
}

function automationPrepKey(playHourToken, targetMinute, kind, extras) {
    const extraPart = extras.map((x) => String(x ?? '').replace(/[|]/g, '_')).join('::');
    return `${playHourToken}|m${Number(targetMinute)}|${kind}|${extraPart}`;
}

function isStandaloneClockItemAutoAiEligible(itemLike) {
    if (!itemLike || !isMixerCreateAiContentEnabled()) {
        return false;
    }
    const et = String(itemLike.element_type || '').trim().toLowerCase();
    if (et !== 'ai content' && et !== 'content') {
        return false;
    }
    return isBcTruthy(itemLike.create_ai_content_automatically);
}

function queueBackgroundAutoAiContentJob(jobAsync) {
    broadcastPlayer.autoAiContentChain = broadcastPlayer.autoAiContentChain
        .then(() => jobAsync())
        .catch((error) => {
            const msg = error && error.message ? error.message : String(error);
            console.error('[BC auto AI content]', msg);
            appendAutomationLog(
                'ai-content',
                'ERROR',
                `Background AI/Content pipeline error: ${msg}`
            );
        });
}

async function automationFetchScrapeToTexts(url1, url2, url3, logChannel, contextLabel) {
    const u1 = String(url1 || '').trim();
    const u2 = String(url2 || '').trim();
    const u3 = String(url3 || '').trim();
    if (!u1 && !u2 && !u3) {
        appendAutomationLog(logChannel, 'INFO', `${contextLabel} Scrape skipped (no URLs).`);
        return { text1: '', text2: '', text3: '' };
    }

    appendAutomationLog(
        logChannel,
        'INFO',
        `${contextLabel} Scrape POST hasUrl1=${u1 ? '1' : '0'} hasUrl2=${u2 ? '1' : '0'} hasUrl3=${u3 ? '1' : '0'}`
    );

    const response = await fetch('broadcast-clock-scrape-urls.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url_1: u1, url_2: u2, url_3: u3 })
    });
    let data = null;
    try {
        data = await response.json();
    } catch (error) {
        data = null;
    }
    if (!response.ok || !data || data.success !== true) {
        throw new Error((data && data.error) ? data.error : 'Scrape request failed.');
    }

    const errs = data.errors || {};
    ['1', '2', '3'].forEach((k) => {
        if (errs[k]) {
            appendAutomationLog(logChannel, 'WARN', `${contextLabel} Scrape partial error URL ${k}: ${errs[k]}`);
        }
    });

    const text1 = data.text_1 != null ? String(data.text_1) : '';
    const text2 = data.text_2 != null ? String(data.text_2) : '';
    const text3 = data.text_3 != null ? String(data.text_3) : '';
    appendAutomationLog(
        logChannel,
        'INFO',
        `${contextLabel} Scrape OK lengths L1=${text1.length} L2=${text2.length} L3=${text3.length}`
    );
    return { text1, text2, text3 };
}

async function automationRunAiPromptLogged(workingAiItem, contextLabel, logChannel) {
    const prompt = String(workingAiItem.ai_prompt || '').trim();
    if (!prompt) {
        throw new Error('Prompt is empty.');
    }
    const provider = normalizeAiPromptProvider(workingAiItem.ai_prompt_provider);

    const combinedPrompt = buildAiContentPromptWithScrapedSources(
        prompt,
        String(workingAiItem.ai_scrape_url_1 || ''),
        String(workingAiItem.ai_scrape_text_1 || ''),
        String(workingAiItem.ai_scrape_url_2 || ''),
        String(workingAiItem.ai_scrape_text_2 || ''),
        String(workingAiItem.ai_scrape_url_3 || ''),
        String(workingAiItem.ai_scrape_text_3 || ''),
    );

    appendAutomationLog(
        logChannel,
        'INFO',
        `${contextLabel} Prompt POST provider=${provider} combinedPromptLength=${combinedPrompt.length}`
    );
    const result = await requestBroadcastAiPrompt(combinedPrompt, provider);
    workingAiItem.ai_prompt_provider = provider;
    workingAiItem.ai_prompt_result = result;
    appendAutomationLog(logChannel, 'INFO', `${contextLabel} Prompt OK resultLength=${String(result || '').length}`);
    return result;
}

async function automationCreateAudioLoggedAuto(payload, contextLabel, logChannel) {
    appendAutomationLog(
        logChannel,
        'INFO',
        `${contextLabel} CreateAudio type=${payload.element_type} speed=${payload.speed} file=${payload.filename} textLen=${String(payload.text || '').length}`
    );
    const result = await requestBroadcastCreateAudio(payload);
    const relativePath = result.relative_path
        || (Array.isArray(result.files) && result.files[0] ? result.files[0].relative_path : '');
    const names = Array.isArray(result.files) && result.files.length
        ? result.files.map((f) => f.file_name).filter(Boolean)
        : (result.file_name ? [result.file_name] : []);
    appendAutomationLog(logChannel, 'INFO', `${contextLabel} CreateAudio OK path=${relativePath} files=${names.join(',')}`);
    return { relativePath: relativePath || '', result };
}

async function persistBroadcastClockItemsAfterAuto(contextLabel, logChannel) {
    if (!selectedClockId) {
        appendAutomationLog(logChannel, 'WARN', `${contextLabel}: no selectedClockId, skip persist.`);
        return;
    }
    appendAutomationLog(logChannel, 'INFO', `${contextLabel}: broadcast-clock-items save clock_id=${selectedClockId}`);
    const response = await fetch('broadcast-clock-items.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save', clock_id: selectedClockId, items: bcState.items })
    });
    if (!response.ok) {
        throw new Error(`broadcast-clock-items save failed (${response.status})`);
    }
}

function locateBcStateMainClockItem(minute, itemName, elementType) {
    const M = Number(minute);
    const nm = String(itemName || '');
    const et = String(elementType || '').trim();
    return bcState.items.find((row) =>
        Number(row?.minute) === M
        && String(row?.item_name || '') === nm
        && String(row?.element_type || '').trim() === et
    ) || null;
}

async function runStandaloneClockItemAutoAiContentPipeline(itemSnapshot, ctxBase) {
    const minute = Number(itemSnapshot.minute);
    const nm = String(itemSnapshot.item_name || '').trim();
    const etRaw = String(itemSnapshot.element_type || '').trim();
    const logChan = etRaw === 'Content' ? 'content-element' : 'ai-content';

    if (!selectedClockId) {
        appendAutomationLog(logChan, 'WARN', `${ctxBase}: missing selectedClockId, abort.`);
        return;
    }

    const stateRow = locateBcStateMainClockItem(minute, nm, etRaw);
    if (!stateRow) {
        appendAutomationLog(logChan, 'WARN', `${ctxBase}: clock item vanished from bcState, abort.`);
        return;
    }

    appendAutomationLog(logChan, 'INFO', `${ctxBase}: pipeline begin`);

    if (etRaw === 'Content') {
        const text = String(stateRow.content_script || '').trim();
        const voiceId = String(stateRow.voice_id || '').trim();
        let filenameStored = normalizeBroadcastOutputFilenameStored(String(stateRow.output_filename || '').trim());
        if (!text || !voiceId || !filenameStored) {
            throw new Error(`${ctxBase}: missing script, voice-id or filename.`);
        }
        const speed = automationTtsSpeedFromItem(stateRow);
        const { relativePath } = await automationCreateAudioLoggedAuto({
            element_type: 'Content',
            text,
            voice_id: voiceId,
            filename: filenameStored.replace(/\.mp3$/i, ''),
            speed
        }, `${ctxBase}[createAudio]`, logChan);

        stateRow.output_filename = filenameStored;
        stateRow.file_path = relativePath || stateRow.file_path;
        patchStandaloneQueueFilePath(minute, nm, 'Content', stateRow.file_path);

        await persistBroadcastClockItemsAfterAuto(`${ctxBase}[persist]`, logChan);
        appendAutomationLog(logChan, 'INFO', `${ctxBase}: Content pipeline finished`);
        return;
    }

    if (etRaw !== 'AI Content') {
        appendAutomationLog(logChan, 'WARN', `${ctxBase}: unexpected element_type=${etRaw}, abort.`);
        return;
    }

    const working = JSON.parse(JSON.stringify(stateRow));
    const scrape = await automationFetchScrapeToTexts(
        working.ai_scrape_url_1,
        working.ai_scrape_url_2,
        working.ai_scrape_url_3,
        logChan,
        `${ctxBase}[scrape]`
    );
    working.ai_scrape_text_1 = scrape.text1;
    working.ai_scrape_text_2 = scrape.text2;
    working.ai_scrape_text_3 = scrape.text3;

    await automationRunAiPromptLogged(working, `${ctxBase}[prompt]`, logChan);

    const text = String(working.ai_prompt_result || '').trim();
    const voiceId = String(working.voice_id || '').trim();
    if (!text || !voiceId) {
        throw new Error(`${ctxBase}: empty prompt result or voice-id after prompt.`);
    }

    let filenameStored = normalizeBroadcastOutputFilenameStored(String(working.output_filename || '').trim());
    if (!filenameStored) {
        throw new Error(`${ctxBase}: filename missing.`);
    }

    const speed = automationTtsSpeedFromItem(working);
    const { relativePath } = await automationCreateAudioLoggedAuto({
        element_type: 'AI Content',
        text,
        voice_id: voiceId,
        filename: filenameStored.replace(/\.mp3$/i, ''),
        speed
    }, `${ctxBase}[createAudio]`, logChan);

    const row = locateBcStateMainClockItem(minute, nm, etRaw);
    if (!row) {
        appendAutomationLog(logChan, 'ERROR', `${ctxBase}: row lost mid-pipeline`);
        return;
    }
    row.ai_scrape_text_1 = working.ai_scrape_text_1;
    row.ai_scrape_text_2 = working.ai_scrape_text_2;
    row.ai_scrape_text_3 = working.ai_scrape_text_3;
    row.ai_prompt_result = working.ai_prompt_result;
    row.ai_prompt_provider = working.ai_prompt_provider;
    row.output_filename = filenameStored;
    row.file_path = relativePath || row.file_path;

    patchStandaloneQueueFilePath(minute, nm, 'AI Content', row.file_path);

    await persistBroadcastClockItemsAfterAuto(`${ctxBase}[persist]`, logChan);
    appendAutomationLog(logChan, 'INFO', `${ctxBase}: AI Content pipeline finished`);
}

function enqueueAutoAiContentGenerationForPlaybackSlot(now, itemFromClock) {
    if (!broadcastPlayer.running || broadcastPlayer.paused || !selectedClockId || broadcastPlayer.combinationTest?.active) {
        return;
    }
    if (!isStandaloneClockItemAutoAiEligible(itemFromClock)) {
        return;
    }
    const snapshot = { ...itemFromClock };
    const minute = Number(snapshot.minute);
    const nm = String(snapshot.item_name || '').trim();
    const etRaw = String(snapshot.element_type || '').trim();
    const hr = getBroadcastHourToken(now);
    const ctx = `[playbackAutoAi hour=${hr} minute=${minute} "${nm}" ${etRaw}]`;
    queueBackgroundAutoAiContentJob(() =>
        runStandaloneClockItemAutoAiContentPipeline(snapshot, ctx)
    );
}

async function tickBroadcastClockPlayback() {
    if (!broadcastPlayer.running || broadcastPlayer.paused) {
        return;
    }

    const isCombinationTest = Boolean(broadcastPlayer.combinationTest?.active);
    const now = getCurrentSystemDate();

    if (!isCombinationTest) {
    maintainOverlappingForegroundEntry();
    await syncResolvedBroadcastClockDuringPlayback(now);
    const nowMs = now.getTime();
    const currentHourToken = getBroadcastHourToken(now);
    const timeJumpDetected = broadcastPlayer.lastObservedTimeMs !== null
        && Math.abs(nowMs - broadcastPlayer.lastObservedTimeMs - 250) > 2000;
    const hourChanged = broadcastPlayer.lastObservedHourToken !== null
        && broadcastPlayer.lastObservedHourToken !== currentHourToken;
    broadcastPlayer.lastObservedTimeMs = nowMs;
    broadcastPlayer.lastObservedHourToken = currentHourToken;

    if (timeJumpDetected || hourChanged) {
        const currentHourClock = resolveBroadcastClockForDate(now);
        if (currentHourClock && isBcTruthy(currentHourClock.start_at_totp)) {
            const seamlessTotpContinuation = broadcastPlayer.running
                && hourChanged
                && !timeJumpDetected
                && selectedClockId === currentHourClock.id
                && Boolean(broadcastPlayer.activeEntry);
            if (!seamlessTotpContinuation) {
                const restarted = await performImmediateTopOfHourRestart(currentHourClock);
                if (restarted) {
                    return;
                }
            }
        } else if (currentHourClock) {
            resetBroadcastPlaybackPrefetchState();
            clearPendingTotpRestart();
            if (
                broadcastPlayer.prestartedHourState
                && broadcastPlayer.prestartedHourState.targetHourKey !== currentHourToken
            ) {
                broadcastPlayer.prestartedHourState = null;
            }
            if (timeJumpDetected) {
                const restarted = await performImmediateTopOfHourRestart(currentHourClock);
                if (restarted) {
                    return;
                }
            }
        }
    }

    const nextHour = new Date(now.getTime());
    nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);
    const millisUntilNextHour = nextHour.getTime() - now.getTime();
    if (millisUntilNextHour <= getTotpScheduleArmLeadMs() && !isBroadcastExclusivePrestartedClockHeld(now)) {
        const nextHourKey = getBroadcastHourToken(nextHour);
        if (broadcastPlayer.pendingTotpRestart?.targetHourKey !== nextHourKey) {
            const totpScheduled = await scheduleTopOfHourRestart(now);
            if (totpScheduled) {
                return;
            }
        }
    }
    enqueueScheduledClockItems(now);
    } else {
        const nowMs = now.getTime();
        broadcastPlayer.lastObservedTimeMs = nowMs;
        broadcastPlayer.lastObservedHourToken = getBroadcastHourToken(now);
    }

    if (!broadcastPlayer.activeEntry) {
        await ensurePreloadedEntry();
        await startPreloadedBroadcastEntry();
        return;
    }

    if (broadcastPlayer.activeEntry.spec?.kind === 'Pause') {
        const pauseEntry = broadcastPlayer.activeEntry;
        if (pauseEntry.pauseEndsAt != null && Date.now() >= pauseEntry.pauseEndsAt) {
            await transitionToPreparedBroadcastEntry(true);
            return;
        }
        const pauseRemaining = pauseEntry.pauseEndsAt != null
            ? Math.max(0, (pauseEntry.pauseEndsAt - Date.now()) / 1000)
            : 0;
        if (!isCombinationTest) {
            prequeueUpcomingScheduledClockItems(now, pauseRemaining);
            const prestartedUpcomingClock = await maybePrestartUpcomingBroadcastClock(now, pauseRemaining);
            if (prestartedUpcomingClock) {
                return;
            }
        }
        const handledCombinationFlow = await handleCombinationPlaybackFlow();
        if (handledCombinationFlow) {
            return;
        }
        if (pauseEntry.spec?.combination?.isMusicBed) {
            const handledPauseBed = await handleCombinationMusicBedPlaybackFlow();
            if (!handledPauseBed) {
                await ensureCombinationMusicBedFollowerPreloaded();
                await ensureBufferedFollowerEntry();
            }
            return;
        }
        if (pauseEntry.spec?.combination?.hasRunningBed && broadcastPlayer.backgroundBedEntry) {
            await ensureBufferedFollowerEntry();
        }
        if (!broadcastPlayer.preloadedEntry && pauseRemaining <= 31) {
            await ensurePreloadedEntry();
        }
        await ensureBufferedFollowerEntry();
        return;
    }

    const currentChannel = channels[broadcastPlayer.activeEntry.channelIndex];
    if (!channelIsActivelyPlaying(broadcastPlayer.activeEntry.channelIndex) && !channelHasStartedPlayback(broadcastPlayer.activeEntry.channelIndex)) {
        await startChannelPlayback(broadcastPlayer.activeEntry.channelIndex);
        return;
    }
    const remaining = Number(currentChannel.duration) > 0
        ? Math.max(0, (currentChannel.duration || 0) - (currentChannel.currentTime || 0))
        : Number.POSITIVE_INFINITY;
    if (!isCombinationTest) {
        prequeueUpcomingScheduledClockItems(now, remaining);
        const prestartedUpcomingClock = await maybePrestartUpcomingBroadcastClock(now, remaining);
        if (prestartedUpcomingClock) {
            return;
        }
    }
    const handledCombinationFlow = await handleCombinationPlaybackFlow();
    if (handledCombinationFlow) {
        return;
    }
    if (broadcastPlayer.activeEntry?.spec?.combination?.isMusicBed) {
        const handledMusicBed = await handleCombinationMusicBedPlaybackFlow();
        if (!handledMusicBed) {
            await ensureCombinationMusicBedFollowerPreloaded();
            await ensureBufferedFollowerEntry();
        }
        return;
    }
    if (broadcastPlayer.activeEntry?.spec?.combination?.hasRunningBed && broadcastPlayer.backgroundBedEntry) {
        await ensureBufferedFollowerEntry();
    }
    if (
        broadcastPlayer.activeEntry?.spec?.combination
        && !broadcastPlayer.activeEntry.spec.combination.isMusicBed
        && isWithinActiveCombinationPlayback()
        && !broadcastPlayer.preloadedEntry
    ) {
        await ensureActiveCombinationFollowerPreloaded();
        await ensureBufferedFollowerEntry();
    }
    const activeEntry = broadcastPlayer.activeEntry;
    const activeSpec = activeEntry?.spec || null;
    const activeCombination = activeSpec?.combination || null;
    const runningBedTriggerLead = getRunningBedTriggerLeadSec(activeCombination);
    const hasRunningBedHandoff = Boolean(
        activeCombination?.hasRunningBed
        && broadcastPlayer.backgroundBedEntry
        && runningBedTriggerLead > 0
        && !isRunningBedFollowerHandoffDone(activeCombination?.key)
    );

    if (channelPlaybackHasFinished(activeEntry.channelIndex)) {
        if (hasRunningBedHandoff && !activeCombination.runningBedNextTriggered) {
            const started = await tryStartRunningBedFollowerEarly(activeEntry);
            if (started) {
                if (isCombinationTest) {
                    await maybeFinishCombinationTestPlayback();
                }
                return;
            }
        }
        if (hasOverlappingForegroundPlayback()) {
            if (!channelPlaybackHasFinished(activeEntry.channelIndex)) {
                return;
            }
            await transitionToPreparedBroadcastEntry(true);
            if (isCombinationTest) {
                await maybeFinishCombinationTestPlayback();
            }
            return;
        }
        await transitionToPreparedBroadcastEntry(true);
        if (isCombinationTest) {
            await maybeFinishCombinationTestPlayback();
        }
        return;
    }
    const queuedItems = broadcastPlayer.queue;
    const shouldPreloadQueuedFollower = activeSpec?.isAutoInserted && queuedItems.length > 0;
    if (!broadcastPlayer.preloadedEntry && (remaining <= 31 || shouldPreloadQueuedFollower)) {
        await ensurePreloadedEntry();
    }
    await ensureBufferedFollowerEntry();

    const leadTime = getBroadcastTransitionLeadTimeSeconds(activeSpec, activeEntry.channelIndex);
    if (hasRunningBedHandoff && !activeCombination.runningBedNextTriggered && remaining <= runningBedTriggerLead) {
        const started = await tryStartRunningBedFollowerEarly(activeEntry);
        if (started) {
            if (isCombinationTest) {
                await maybeFinishCombinationTestPlayback();
            }
            return;
        }
    }
    if (!hasOverlappingForegroundPlayback() && (remaining <= leadTime || currentChannel.audio?.ended)) {
        if (!hasRunningBedHandoff || activeCombination.runningBedNextTriggered) {
            await transitionToPreparedBroadcastEntry(currentChannel.audio?.ended === true);
        }
    }

    if (isCombinationTest) {
        await maybeFinishCombinationTestPlayback();
    }
}

async function startBroadcastClockPlayback(options = {}) {
    if (!(await ensureBroadcastClockLoaded(selectedClockId))) {
        alert('Please select a broadcast clock first.');
        return;
    }

    const totpIncomingCrossfadeMs =
        options && options.totpIncomingCrossfadeMs != null
            ? Number(options.totpIncomingCrossfadeMs)
            : null;
    const totpPrimeTargetHourKey = options?.totpPrimeTargetHourKey || null;
    const totpPrimeTargetClockId = options?.totpPrimeTargetClockId || null;
    const totpOutgoingChannelIndex = options?.totpOutgoingChannelIndex ?? null;

    clearPendingTotpRestart();
    if (broadcastPlayer.combinationTest?.active) {
        broadcastPlayer.combinationTest = null;
        updateCombinationTestButton();
    }
    const isResumeForSameClock = broadcastPlayer.clockId === selectedClockId;
    const hasResumeState = isResumeForSameClock ? reconcileBroadcastClockResumeState() : false;

    broadcastPlayer.running = true;
    broadcastPlayer.paused = false;
    broadcastPlayer.clockId = selectedClockId || null;
    const now = getCurrentSystemDate();
    broadcastPlayer.lastObservedTimeMs = now.getTime();
    broadcastPlayer.lastObservedHourToken = getBroadcastHourToken(now);
    setBroadcastClockUiLocked(true);
    if (!hasResumeState) {
        clearBroadcastRuntimeState(true);
    } else {
        broadcastPlayer.transitionInProgress = false;
    }

    if (totpPrimeTargetHourKey && totpPrimeTargetClockId) {
        primeFollowHourEarlyQueue(totpPrimeTargetHourKey, totpPrimeTargetClockId);
    }

    if (totpIncomingCrossfadeMs != null && Number.isFinite(totpIncomingCrossfadeMs)) {
        const outgoingCh = Number.isInteger(totpOutgoingChannelIndex)
            ? totpOutgoingChannelIndex
            : broadcastPlayer.totpHandoff?.outgoingChannelIndex;
        broadcastPlayer.totpHandoff = {
            outgoingChannelIndex: Number.isInteger(outgoingCh) ? outgoingCh : null,
            deferIncomingAutomatedRamp: true
        };
    } else if (!broadcastPlayer.totpHandoff?.outgoingUnloadTimeoutId) {
        clearTotpHandoff();
    }

    if (broadcastPlayer.intervalId) {
        clearInterval(broadcastPlayer.intervalId);
    }

    maybeApplyAutomatedBroadcastFullMixerPower();

    if (totpIncomingCrossfadeMs != null && Number.isFinite(totpIncomingCrossfadeMs)) {
        const totpOutgoing = Number.isInteger(totpOutgoingChannelIndex)
            ? totpOutgoingChannelIndex
            : broadcastPlayer.totpHandoff?.outgoingChannelIndex;
        const exclude = Number.isInteger(totpOutgoing) ? [totpOutgoing] : [];
        unloadInactiveBroadcastChannels(exclude);
    }

    await tickBroadcastClockPlayback();

    if (totpIncomingCrossfadeMs != null && Number.isFinite(totpIncomingCrossfadeMs) && broadcastPlayer.activeEntry) {
        applyTotpIncomingCrossfadeAfterTick(
            broadcastPlayer.activeEntry.channelIndex,
            totpIncomingCrossfadeMs
        );
        if (broadcastPlayer.totpHandoff) {
            broadcastPlayer.totpHandoff.deferIncomingAutomatedRamp = false;
        }
    }

    broadcastPlayer.intervalId = window.setInterval(() => {
        tickBroadcastClockPlayback().catch((error) => {
            console.error('Broadcast clock tick error:', error);
        });
    }, 250);
}

function pauseBroadcastClockPlayback() {
    broadcastPlayer.paused = true;
    if (broadcastPlayer.activeEntry) {
        const channelIndex = broadcastPlayer.activeEntry.channelIndex;
        if (channels[channelIndex]?.audio && !channels[channelIndex].audio.paused) {
            channels[channelIndex].audio.pause();
        }
    }
}

function stopBroadcastClockPlayback() {
    broadcastPlayer.running = false;
    broadcastPlayer.paused = false;
    clearPendingTotpRestart();
    setBroadcastClockUiLocked(false);
    broadcastPlayer.transitionInProgress = false;
    broadcastPlayer.lastObservedTimeMs = null;
    broadcastPlayer.lastObservedHourToken = null;
    clearMixerCreateAiErrorBanner();

    if (broadcastPlayer.intervalId) {
        clearInterval(broadcastPlayer.intervalId);
        broadcastPlayer.intervalId = null;
    }

    if (broadcastPlayer.combinationTest?.active) {
        broadcastPlayer.combinationTest = null;
        updateCombinationTestButton();
    }
}

function renderBroadcastClockList() {
    const list = document.getElementById('bc-clock-list');
    if (!list) {
        return;
    }
    list.innerHTML = '';

    if (!bcState.clocks.length) {
        list.innerHTML = '<div class="bc-card-row"><span class="bc-card-meta">No broadcast clocks available.</span></div>';
        return;
    }

    bcState.clocks.forEach((clock) => {
        const row = document.createElement('div');
        row.className = 'bc-card-row';
        if (clock.id === selectedClockId) {
            row.classList.add('is-selected');
        }

        row.innerHTML = `
            <div class="bc-card-main">
                <div>
                    <span class="bc-card-title">${escapeHtml(clock.name)}</span>
                    <span class="bc-card-meta">${escapeHtml(formatClockMeta(clock))}</span>
                </div>
                <span class="bc-badge${isBcTruthy(clock.is_standard) ? ' standard' : ''}">${isBcTruthy(clock.is_standard) ? 'Standard' : 'Clock'}</span>
            </div>
        `;

        const actions = document.createElement('div');
        actions.className = 'bc-card-actions';
        actions.appendChild(createBcActionButton('Edit', () => {
            loadClockIntoForm(clock.id);
        }));
        actions.appendChild(createBcActionButton('Copy', () => {
            openBroadcastClockCopyOverlay(clock.id);
        }));
        actions.appendChild(createBcActionButton('Modify', async () => {
            await openBroadcastClockDetailsView(clock.id);
        }));
        actions.appendChild(createBcActionButton('Delete', async () => {
            await deleteBroadcastClock(clock.id);
            if (selectedClockId === clock.id) {
                selectedClockId = null;
            }
            if (bcEditingClockId === clock.id) {
                clearBroadcastClockForm();
            }
            await loadBroadcastClockData(selectedClockId);
        }, true));
        row.appendChild(actions);

        row.addEventListener('click', async () => {
            pinBroadcastClockItemsEditingId(clock.id);
            clearBroadcastClockItemForm(false);
            await loadBroadcastClockData(clock.id, { preserveEditorSelection: true });
            updateBroadcastClockItemsTargetLabel();
        });
        row.addEventListener('dblclick', () => {
            loadClockIntoForm(clock.id);
        });
        list.appendChild(row);
    });
}

function renderBroadcastClockDetails() {
    const nameInput = document.getElementById('bc-clock-name');
    const hourSelect = document.getElementById('bc-clock-hour');
    const dateInput = document.getElementById('bc-clock-date');
    const typeSelect = document.getElementById('bc-clock-type');
    const standardCheckbox = document.getElementById('bc-clock-standard');
    const jingleBetweenMusicCheckbox = document.getElementById('bc-clock-jingle-between-music');
    const startAtTotpCheckbox = document.getElementById('bc-clock-start-at-totp');
    const title = document.getElementById('bc-clock-editor-title');

    if (!nameInput || !hourSelect || !dateInput || !typeSelect || !standardCheckbox || !jingleBetweenMusicCheckbox || !startAtTotpCheckbox || !title) {
        return;
    }

    populateSelect(hourSelect, getClockHourOptions());
    populateSelect(typeSelect, getClockTypeOptions());

    if (bcEditingClockId) {
        const clock = bcState.clocks.find((c) => c.id === bcEditingClockId);
        if (!clock) {
            clearBroadcastClockForm();
            return;
        }
        title.textContent = `Edit ${clock.name}`;
        nameInput.value = clock.name;
        hourSelect.value = normalizeClockHour(clock.hour);
        typeSelect.value = clock.type;
        dateInput.value = clock.date || '';
        standardCheckbox.checked = isBcTruthy(clock.is_standard);
        jingleBetweenMusicCheckbox.checked = isBcTruthy(clock.jingle_between_music);
        startAtTotpCheckbox.checked = isBcTruthy(clock.start_at_totp);
    } else {
        title.textContent = 'Create or edit a clock';
        nameInput.value = '';
        hourSelect.value = getClockHourOptions()[0] ? getClockHourOptions()[0].value : '00';
        typeSelect.value = getClockTypeOptions()[0] ? getClockTypeOptions()[0].value : 'Individual';
        dateInput.value = '';
        standardCheckbox.checked = false;
        jingleBetweenMusicCheckbox.checked = false;
        startAtTotpCheckbox.checked = false;
    }
}

function renderBroadcastClockItems() {
    renderBroadcastClockSwitch();

    const list = document.getElementById('bc-items-list');
    if (!list) {
        return;
    }

    list.innerHTML = '';

    if (!getBroadcastClockItemsTargetId()) {
        list.innerHTML = '<div class="bc-card-row"><span class="bc-card-meta">Select a clock first.</span></div>';
        clearBroadcastClockItemForm(false);
        updateBroadcastClockItemsTargetLabel();
        return;
    }

    if (!bcState.items.length) {
        list.innerHTML = '<div class="bc-card-row"><span class="bc-card-meta">No clock items configured yet.</span></div>';
        clearBroadcastClockItemForm(false);
        return;
    }

    bcState.items.forEach((item, index) => {
        const row = document.createElement('div');
        row.className = 'bc-card-row';
        if (index === bcSelectedItemIndex) {
            row.classList.add('is-selected');
        }

        row.innerHTML = `
            <div class="bc-card-main">
                <div>
                    <span class="bc-card-title">${escapeHtml(formatClockItemTitle(item))}</span>
                    <span class="bc-card-meta">${escapeHtml(formatClockItemMeta(item))}</span>
                </div>
                <span class="bc-badge">${escapeHtml(item.element_type || 'Item')}</span>
            </div>
        `;

        const actions = document.createElement('div');
        actions.className = 'bc-card-actions';
        actions.appendChild(createBcActionButton('Edit', () => {
            startEditingBroadcastClockItem(index);
        }));
        actions.appendChild(createBcActionButton('Delete', async () => {
            const deleteMinute = Number(item.minute);
            const deleteName = String(item.item_name || '').trim();
            const deleteType = String(item.element_type || '').trim();
            const prepared = await prepareBcStateItemsForPersist({ requireValidForm: false });
            if (!prepared.ok) {
                alert(prepared.message || 'Open changes could not be applied.');
                return;
            }
            const deleteIndex = findBcClockItemIndexByIdentity(deleteMinute, deleteName, deleteType);
            if (deleteIndex === -1) {
                return;
            }
            bcState.items.splice(deleteIndex, 1);
            if (bcEditingItemIndex === deleteIndex) {
                clearBroadcastClockItemForm();
            } else if (bcEditingItemIndex !== null && bcEditingItemIndex > deleteIndex) {
                bcEditingItemIndex -= 1;
                bcSelectedItemIndex = bcEditingItemIndex;
            }
            const saved = await saveBroadcastClockItems({ skipFormSync: true });
            if (!saved) {
                alert('Clock element could not be deleted (network or server error).');
                await loadBroadcastClockData(selectedClockId);
                return;
            }
            if (bcEditingItemIndex !== null) {
                renderBroadcastClockItems();
            }
        }, true));
        row.appendChild(actions);

        row.addEventListener('click', () => {
            bcSelectedItemIndex = index;
            renderBroadcastClockItems();
        });
        row.addEventListener('dblclick', () => {
            startEditingBroadcastClockItem(index);
        });
        list.appendChild(row);
    });

    if (bcEditingItemIndex !== null && bcState.items[bcEditingItemIndex]) {
        fillBroadcastClockItemForm(bcState.items[bcEditingItemIndex]);
    } else {
        resetBroadcastClockItemFormToDefault();
    }
}

function renderBroadcastClockSwitch() {
    const switcher = document.getElementById('bc-items-clock-switch');
    if (!switcher) {
        return;
    }
    switcher.innerHTML = '';
    bcState.clocks.forEach((clock) => {
        const chip = document.createElement('button');
        chip.className = `bc-chip${broadcastClockIdsEqual(clock.id, getBroadcastClockItemsTargetId()) ? ' is-active' : ''}`;
        chip.textContent = clock.name;
        chip.addEventListener('click', async () => {
            if (broadcastClockIdsEqual(clock.id, getBroadcastClockItemsTargetId())) {
                return;
            }
            const previousClockId = getBroadcastClockItemsTargetId();
            if (previousClockId) {
                const prepared = await prepareBcStateItemsForPersist({ requireValidForm: false });
                if (prepared.ok && prepared.synced) {
                    await saveBroadcastClockItems({
                        reload: false,
                        clockId: previousClockId,
                        skipFormSync: true
                    });
                }
            }
            pinBroadcastClockItemsEditingId(clock.id);
            clearBroadcastClockItemForm(false);
            await loadBroadcastClockData(clock.id, { preserveEditorSelection: true });
            updateBroadcastClockItemsTargetLabel();
        });
        switcher.appendChild(chip);
    });
}

function startEditingBroadcastClockItem(index) {
    const item = bcState.items[index];
    if (!item) {
        return;
    }
    if (getBroadcastClockItemsTargetId()) {
        pinBroadcastClockItemsEditingId(getBroadcastClockItemsTargetId());
    }
    bcSelectedItemIndex = index;
    bcEditingItemIndex = index;
    fillBroadcastClockItemForm(item);
    renderBroadcastClockItems();
    setBroadcastClockView('items');
    updateBroadcastClockItemsTargetLabel();
}

const BC_MAIN_ITEM_TTS_SPEED_KEYS = ['0.7', '0.8', '1.0', '1.1', '1.2'];

function normalizeMainItemTtsSpeedKey(raw) {
    const n = parseFloat(raw);
    if (!Number.isFinite(n)) {
        return '1.0';
    }
    const key = n.toFixed(1);
    return BC_MAIN_ITEM_TTS_SPEED_KEYS.includes(key) ? key : '1.0';
}

function setMainItemTtsSpeedRadios(groupName, rawSpeed) {
    const value = normalizeMainItemTtsSpeedKey(rawSpeed);
    document.querySelectorAll(`input[name="${groupName}"]`).forEach((input) => {
        input.checked = input.value === value;
    });
}

function getMainItemTtsSpeedRadioFloat(groupName) {
    const checked = document.querySelector(`input[name="${groupName}"]:checked`);
    if (!checked) {
        return 1.0;
    }
    return parseFloat(normalizeMainItemTtsSpeedKey(checked.value));
}

function fillBroadcastClockItemForm(item) {
    const minuteInput = document.getElementById('bc-item-minute');
    const nameInput = document.getElementById('bc-item-name');
    const elementSelect = document.getElementById('bc-item-element');
    const editorTitle = document.getElementById('bc-item-editor-title');
    if (!minuteInput || !nameInput || !elementSelect || !editorTitle) {
        return;
    }

    populateSelect(elementSelect, getClockElementOptions());
    bcCurrentItemDraft = normalizeBroadcastClockItem(item || getDefaultBroadcastClockItem());
    minuteInput.value = item?.minute ?? '';
    nameInput.value = item?.item_name ?? '';
    elementSelect.value = resolveBroadcastClockItemElementType(item?.element_type);
    const previousCombinationIndex = bcCombinationEditingIndex;
    bcCombinationEditingIndex = null;
    if (
        normalizeClockElementType(item?.element_type) === 'Combination Element'
        && previousCombinationIndex !== null
        && normalizeCombinationConfig(item?.combination_config).items[previousCombinationIndex]
    ) {
        bcCombinationEditingIndex = previousCombinationIndex;
    }
    editorTitle.textContent = item ? `Edit ${formatClockItemTitle(item)}` : 'Create or edit an item';
    renderBroadcastClockItemFormFields(item);
}

function resetBroadcastClockItemFormToDefault() {
    bcEditingItemIndex = null;
    bcCombinationEditingIndex = null;
    bcCurrentItemDraft = normalizeBroadcastClockItem(getDefaultBroadcastClockItem());
    fillBroadcastClockItemForm(getDefaultBroadcastClockItem());
    const minuteInput = document.getElementById('bc-item-minute');
    const nameInput = document.getElementById('bc-item-name');
    const editorTitle = document.getElementById('bc-item-editor-title');
    if (minuteInput) {
        minuteInput.value = '';
    }
    if (nameInput) {
        nameInput.value = '';
    }
    if (editorTitle) {
        editorTitle.textContent = 'Create or edit an item';
    }
    updateCombinationTestButton();
}

function clearBroadcastClockItemForm(shouldRender = true) {
    bcEditingItemIndex = null;
    bcSelectedItemIndex = null;
    bcCombinationEditingIndex = null;
    bcCurrentItemDraft = normalizeBroadcastClockItem(getDefaultBroadcastClockItem());
    fillBroadcastClockItemForm(getDefaultBroadcastClockItem());
    const minuteInput = document.getElementById('bc-item-minute');
    const nameInput = document.getElementById('bc-item-name');
    const editorTitle = document.getElementById('bc-item-editor-title');
    if (minuteInput) {
        minuteInput.value = '';
    }
    if (nameInput) {
        nameInput.value = '';
    }
    if (editorTitle) {
        editorTitle.textContent = 'Create or edit an item';
    }
    if (shouldRender) {
        renderBroadcastClockItems();
    }
}

function renderBroadcastClockItemFormFields(sourceItem) {
    const elementSelect = document.getElementById('bc-item-element');
    const fileField = document.getElementById('bc-item-file-field');
    const filePathInput = document.getElementById('bc-item-file-path');
    const speedField = document.getElementById('bc-item-speed-field');
    const speedSelect = document.getElementById('bc-item-speed');
    const typeField = document.getElementById('bc-item-type-field');
    const typeSelect = document.getElementById('bc-item-type');
    const categoryField = document.getElementById('bc-item-category-field');
    const categorySelect = document.getElementById('bc-item-category');
    const aiFields = document.getElementById('bc-item-ai-fields');
    const contentFields = document.getElementById('bc-item-content-fields');
    const combinationEditor = document.getElementById('bc-combination-editor');
    if (!elementSelect || !fileField || !filePathInput || !speedField || !speedSelect || !typeField || !typeSelect || !categoryField || !categorySelect || !aiFields || !contentFields || !combinationEditor) {
        return;
    }

    const item = normalizeBroadcastClockItem(sourceItem || (bcEditingItemIndex !== null ? bcState.items[bcEditingItemIndex] : getDefaultBroadcastClockItem()));
    bcCurrentItemDraft = normalizeBroadcastClockItem(item);
    const elementType = elementSelect.value || item.element_type || 'Music';
    const isMusic = elementType === 'Music';
    const isJingle = elementType === 'Jingle';
    const isFile = elementType === 'File';
    const isAiContent = elementType === 'AI Content';
    const isContent = elementType === 'Content';
    const isCombination = elementType === 'Combination Element';

    fileField.classList.toggle('bc-hidden', !isFile);
    speedField.classList.toggle('bc-hidden', !(isMusic || isJingle));
    typeField.classList.toggle('bc-hidden', !isMusic);
    categoryField.classList.toggle('bc-hidden', !isMusic);
    aiFields.classList.toggle('bc-hidden', !isAiContent);
    contentFields.classList.toggle('bc-hidden', !isContent);
    combinationEditor.classList.toggle('bc-hidden', !isCombination);
    filePathInput.value = item.file_path || '';
    const scrapeUrl1 = document.getElementById('bc-item-ai-scrape-url-1');
    const scrapeText1 = document.getElementById('bc-item-ai-scrape-text-1');
    const scrapeUrl2 = document.getElementById('bc-item-ai-scrape-url-2');
    const scrapeText2 = document.getElementById('bc-item-ai-scrape-text-2');
    const scrapeUrl3 = document.getElementById('bc-item-ai-scrape-url-3');
    const scrapeText3 = document.getElementById('bc-item-ai-scrape-text-3');
    if (scrapeUrl1) scrapeUrl1.value = isAiContent ? (item.ai_scrape_url_1 || '') : '';
    if (scrapeText1) scrapeText1.value = isAiContent ? (item.ai_scrape_text_1 || '') : '';
    if (scrapeUrl2) scrapeUrl2.value = isAiContent ? (item.ai_scrape_url_2 || '') : '';
    if (scrapeText2) scrapeText2.value = isAiContent ? (item.ai_scrape_text_2 || '') : '';
    if (scrapeUrl3) scrapeUrl3.value = isAiContent ? (item.ai_scrape_url_3 || '') : '';
    if (scrapeText3) scrapeText3.value = isAiContent ? (item.ai_scrape_text_3 || '') : '';
    document.getElementById('bc-item-ai-prompt').value = item.ai_prompt || '';
    document.getElementById('bc-item-ai-prompt-result').value = item.ai_prompt_result || '';
    setAiPromptProviderRadios('bc-item-ai-provider', item.ai_prompt_provider);
    document.getElementById('bc-item-ai-voice-id').value = isAiContent ? (item.voice_id || '') : '';
    document.getElementById('bc-item-ai-filename').value = isAiContent ? (item.output_filename || '') : '';
    document.getElementById('bc-item-content-script').value = item.content_script || '';
    document.getElementById('bc-item-content-voice-id').value = isContent ? (item.voice_id || '') : '';
    document.getElementById('bc-item-content-filename').value = isContent ? (item.output_filename || '') : '';
    const ttsSpeedSource = item.tts_speed != null && item.tts_speed !== '' ? item.tts_speed : 1;
    setMainItemTtsSpeedRadios('bc-item-ai-tts-speed', ttsSpeedSource);
    setMainItemTtsSpeedRadios('bc-item-content-tts-speed', ttsSpeedSource);

    populateSelect(
        speedSelect,
        isMusic ? optionValuesToSelect(getGroupOptions('music_speed')) : optionValuesToSelect(getGroupOptions('jingles_speed'))
    );
    if (isMusic) {
        speedSelect.value = item.music_speed || getDefaultOptionValue('music_speed');
    } else if (isJingle) {
        speedSelect.value = item.jingles_speed || getDefaultOptionValue('jingles_speed');
    }

    populateSelect(categorySelect, optionValuesToSelect(getGroupOptions('music_category')));
    categorySelect.value = item.music_category || getDefaultOptionValue('music_category');

    populateSelect(typeSelect, optionValuesToSelect(getGroupOptions('music_type')));
    typeSelect.value = item.music_type || getDefaultOptionValue('music_type');

    const wrapAiAuto = document.getElementById('bc-item-auto-ai-wrap-ai');
    const wrapCoAuto = document.getElementById('bc-item-auto-ai-wrap-co');
    const chkAiAuto = document.getElementById('bc-item-auto-create-ai-ai');
    const chkCoAuto = document.getElementById('bc-item-auto-create-ai-co');
    const autoOn = isBcTruthy(item.create_ai_content_automatically);
    if (wrapAiAuto) wrapAiAuto.classList.toggle('bc-hidden', !isAiContent);
    if (wrapCoAuto) wrapCoAuto.classList.toggle('bc-hidden', !isContent);
    if (chkAiAuto) chkAiAuto.checked = autoOn;
    if (chkCoAuto) chkCoAuto.checked = autoOn;

    if (isCombination) {
        renderCombinationElementEditor(item);
    }

    updateCombinationTestButton();
}

function syncBcItemAutoAiCheckboxes(checked) {
    const chkAiAuto = document.getElementById('bc-item-auto-create-ai-ai');
    const chkCoAuto = document.getElementById('bc-item-auto-create-ai-co');
    if (chkAiAuto) chkAiAuto.checked = !!checked;
    if (chkCoAuto) chkCoAuto.checked = !!checked;
}

function getCurrentBroadcastClockItemDraft() {
    const minuteInput = document.getElementById('bc-item-minute');
    const nameInput = document.getElementById('bc-item-name');
    const elementSelect = document.getElementById('bc-item-element');
    const stateItem =
        bcEditingItemIndex !== null && bcState.items[bcEditingItemIndex]
            ? normalizeBroadcastClockItem(bcState.items[bcEditingItemIndex])
            : null;
    const selectedElementType = elementSelect ? elementSelect.value : stateItem?.element_type;
    const isEditingCombination =
        normalizeClockElementType(selectedElementType || stateItem?.element_type) === 'Combination Element';
    const baseItem = normalizeBroadcastClockItem(
        (isEditingCombination && stateItem && bcCurrentItemDraft)
            ? { ...stateItem, ...bcCurrentItemDraft }
            : (isEditingCombination && stateItem)
                ? stateItem
                : (bcCurrentItemDraft || stateItem || getDefaultBroadcastClockItem())
    );
    const filePathInput = document.getElementById('bc-item-file-path');
    const speedSelect = document.getElementById('bc-item-speed');
    const typeSelect = document.getElementById('bc-item-type');
    const categorySelect = document.getElementById('bc-item-category');
    const aiPromptInput = document.getElementById('bc-item-ai-prompt');
    const aiPromptResultInput = document.getElementById('bc-item-ai-prompt-result');
    const aiVoiceIdInput = document.getElementById('bc-item-ai-voice-id');
    const aiFilenameInput = document.getElementById('bc-item-ai-filename');
    const contentScriptInput = document.getElementById('bc-item-content-script');
    const contentVoiceIdInput = document.getElementById('bc-item-content-voice-id');
    const contentFilenameInput = document.getElementById('bc-item-content-filename');
    const draft = {
        ...baseItem,
        minute: minuteInput ? minuteInput.value : baseItem.minute,
        item_name: nameInput ? nameInput.value.trim() : baseItem.item_name,
        element_type: selectedElementType,
        file_path: filePathInput ? filePathInput.value.trim() : baseItem.file_path,
        music_speed: speedSelect ? (speedSelect.value || baseItem.music_speed) : baseItem.music_speed,
        music_type: typeSelect ? (typeSelect.value || baseItem.music_type) : baseItem.music_type,
        music_category: categorySelect ? (categorySelect.value || baseItem.music_category) : baseItem.music_category,
        ai_prompt: aiPromptInput ? aiPromptInput.value : baseItem.ai_prompt,
        ai_prompt_result: aiPromptResultInput ? aiPromptResultInput.value : baseItem.ai_prompt_result,
        ai_prompt_provider: getAiPromptProviderRadioValue('bc-item-ai-provider'),
        content_script: contentScriptInput ? contentScriptInput.value : baseItem.content_script,
        voice_id: selectedElementType === 'AI Content'
            ? ((aiVoiceIdInput?.value || '').trim())
            : selectedElementType === 'Content'
                ? ((contentVoiceIdInput?.value || '').trim())
                : baseItem.voice_id,
        output_filename: selectedElementType === 'AI Content'
            ? ((aiFilenameInput?.value || '').trim())
            : selectedElementType === 'Content'
                ? ((contentFilenameInput?.value || '').trim())
                : baseItem.output_filename,
        tts_speed: selectedElementType === 'AI Content'
            ? getMainItemTtsSpeedRadioFloat('bc-item-ai-tts-speed')
            : selectedElementType === 'Content'
                ? getMainItemTtsSpeedRadioFloat('bc-item-content-tts-speed')
                : baseItem.tts_speed,
        ai_scrape_url_1: selectedElementType === 'AI Content'
            ? ((document.getElementById('bc-item-ai-scrape-url-1')?.value || '').trim())
            : baseItem.ai_scrape_url_1,
        ai_scrape_text_1: selectedElementType === 'AI Content'
            ? (document.getElementById('bc-item-ai-scrape-text-1')?.value ?? baseItem.ai_scrape_text_1)
            : baseItem.ai_scrape_text_1,
        ai_scrape_url_2: selectedElementType === 'AI Content'
            ? ((document.getElementById('bc-item-ai-scrape-url-2')?.value || '').trim())
            : baseItem.ai_scrape_url_2,
        ai_scrape_text_2: selectedElementType === 'AI Content'
            ? (document.getElementById('bc-item-ai-scrape-text-2')?.value ?? baseItem.ai_scrape_text_2)
            : baseItem.ai_scrape_text_2,
        ai_scrape_url_3: selectedElementType === 'AI Content'
            ? ((document.getElementById('bc-item-ai-scrape-url-3')?.value || '').trim())
            : baseItem.ai_scrape_url_3,
        ai_scrape_text_3: selectedElementType === 'AI Content'
            ? (document.getElementById('bc-item-ai-scrape-text-3')?.value ?? baseItem.ai_scrape_text_3)
            : baseItem.ai_scrape_text_3,
        create_ai_content_automatically: selectedElementType === 'AI Content'
            ? (document.getElementById('bc-item-auto-create-ai-ai')?.checked ? '1' : '0')
            : selectedElementType === 'Content'
                ? (document.getElementById('bc-item-auto-create-ai-co')?.checked ? '1' : '0')
                : '0',
        combination_config: isEditingCombination
            ? mergeCombinationConfigWithOpenSubItemEditor(resolveCombinationConfigForEditing())
            : normalizeCombinationConfig(baseItem.combination_config)
    };
    bcCurrentItemDraft = normalizeBroadcastClockItem(draft);
    return bcCurrentItemDraft;
}

function renderCombinationElementEditor(sourceItem) {
    const item = normalizeBroadcastClockItem(sourceItem || getCurrentBroadcastClockItemDraft());
    bcCurrentItemDraft = normalizeBroadcastClockItem(item);
    const list = document.getElementById('bc-combination-list');
    if (!list) {
        return;
    }
    const combinationItems = item.combination_config?.items || [];
    if (bcCombinationEditingIndex !== null && !combinationItems[bcCombinationEditingIndex]) {
        bcCombinationEditingIndex = null;
    }

    list.innerHTML = '';
    if (!combinationItems.length) {
        list.innerHTML = '<div class="bc-simple-row"><span class="bc-card-meta">No combination items yet.</span></div>';
    } else {
        combinationItems.forEach((combinationItem, index) => {
            const row = document.createElement('div');
            row.className = `bc-simple-row${index === bcCombinationEditingIndex ? ' is-selected' : ''}`;
            row.draggable = true;
            row.dataset.combinationIndex = String(index);
            row.innerHTML = `
                <div class="bc-card-main">
                    <div>
                        <span class="bc-card-title">${escapeHtml(combinationItem.name || `Item ${index + 1}`)}</span>
                        <span class="bc-card-meta">${escapeHtml(combinationItem.type || 'Element')}${combinationItem.type === 'Music' ? ` · ${escapeHtml([combinationItem.music_type, combinationItem.music_category].filter(Boolean).join(' / ') || 'Music')}` : ''}</span>
                    </div>
                </div>
            `;
            row.addEventListener('click', () => {
                bcCombinationEditingIndex = index;
                fillCombinationItemForm(combinationItems[index]);
                renderCombinationElementEditor(item);
            });
            row.addEventListener('dblclick', () => {
                bcCombinationEditingIndex = index;
                fillCombinationItemForm(combinationItems[index]);
            });
            row.addEventListener('dragstart', (event) => {
                bcCombinationDragIndex = index;
                row.classList.add('is-dragging');
                if (event.dataTransfer) {
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', String(index));
                }
            });
            row.addEventListener('dragend', () => {
                bcCombinationDragIndex = null;
                row.classList.remove('is-dragging');
                list.querySelectorAll('.is-drop-target').forEach((element) => {
                    element.classList.remove('is-drop-target');
                });
            });
            row.addEventListener('dragover', (event) => {
                event.preventDefault();
                row.classList.add('is-drop-target');
                if (event.dataTransfer) {
                    event.dataTransfer.dropEffect = 'move';
                }
            });
            row.addEventListener('dragleave', (event) => {
                if (!row.contains(event.relatedTarget)) {
                    row.classList.remove('is-drop-target');
                }
            });
            row.addEventListener('drop', (event) => {
                event.preventDefault();
                row.classList.remove('is-drop-target');
                reorderCombinationItems(index);
            });
            list.appendChild(row);
        });
    }

    fillCombinationItemForm(
        bcCombinationEditingIndex !== null
            ? combinationItems[bcCombinationEditingIndex]
            : (() => {
                const blank = { ...buildDefaultCombinationItem() };
                const pCat = item.music_category;
                if (pCat != null && String(pCat).trim() !== '') {
                    blank.music_category = String(pCat).trim();
                }
                const pType = item.music_type;
                if (pType != null && String(pType).trim() !== '') {
                    blank.music_type = String(pType).trim();
                }
                return blank;
            })()
    );
}

function reorderCombinationItems(targetIndex) {
    if (bcCombinationDragIndex === null || targetIndex === bcCombinationDragIndex) {
        return;
    }
    const draftItem = getCurrentBroadcastClockItemDraft();
    const combinationConfig = normalizeCombinationConfig(draftItem.combination_config);
    const items = combinationConfig.items.slice();
    const [movedItem] = items.splice(bcCombinationDragIndex, 1);
    if (!movedItem) {
        bcCombinationDragIndex = null;
        return;
    }
    items.splice(targetIndex, 0, movedItem);
    combinationConfig.items = items;
    draftItem.combination_config = combinationConfig;
    bcCurrentItemDraft = normalizeBroadcastClockItem(draftItem);
    syncCombinationConfigToBcState(draftItem);
    bcCombinationEditingIndex = targetIndex;
    bcCombinationDragIndex = null;
    renderCombinationElementEditor(draftItem);
}

function setCombinationRadioValue(name, value) {
    document.querySelectorAll(`input[name="${name}"]`).forEach((radio) => {
        radio.checked = radio.value === value;
    });
}

function getCombinationRadioValue(name) {
    const selected = document.querySelector(`input[name="${name}"]:checked`);
    return selected ? selected.value : 'None';
}

function normalizeAiPromptProvider(raw) {
    return String(raw || '').toLowerCase() === 'deepseek' ? 'deepseek' : 'chatgpt';
}

function setAiPromptProviderRadios(name, rawValue) {
    const v = normalizeAiPromptProvider(rawValue);
    document.querySelectorAll(`input[name="${name}"]`).forEach((el) => {
        if (el.type === 'radio') {
            el.checked = el.value === v;
        }
    });
}

function getAiPromptProviderRadioValue(name) {
    const selected = document.querySelector(`input[name="${name}"]:checked`);
    return normalizeAiPromptProvider(selected ? selected.value : 'chatgpt');
}

function buildAiContentPromptWithScrapedSources(userPrompt, url1, text1, url2, text2, url3, text3) {
    const p = String(userPrompt || '').trim();
    const t1 = String(text1 || '').trim();
    const t2 = String(text2 || '').trim();
    const t3 = String(text3 || '').trim();
    const u1 = String(url1 || '').trim();
    const u2 = String(url2 || '').trim();
    const u3 = String(url3 || '').trim();
    const blocks = [];
    if (t1) {
        blocks.push(`--- Gescrapter Inhalt Quelle 1 (${u1 || 'URL 1'}) ---\n${t1}`);
    }
    if (t2) {
        blocks.push(`--- Gescrapter Inhalt Quelle 2 (${u2 || 'URL 2'}) ---\n${t2}`);
    }
    if (t3) {
        blocks.push(`--- Gescrapter Inhalt Quelle 3 (${u3 || 'URL 3'}) ---\n${t3}`);
    }
    if (blocks.length === 0) {
        return p;
    }
    return `${blocks.join('\n\n')}\n\n--- Anweisung ---\n${p}`;
}

async function requestBroadcastAiPrompt(prompt, provider = 'chatgpt') {
    const normalizedProvider = normalizeAiPromptProvider(provider);
    const response = await fetch('broadcast-clock-ai-prompt.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, provider: normalizedProvider })
    });

    let data = null;
    try {
        data = await response.json();
    } catch (error) {
        data = null;
    }

    if (!response.ok) {
        throw new Error((data && data.error) ? data.error : 'Prompt request failed.');
    }

    return String((data && data.result) || '');
}

async function requestBroadcastCreateAudio(payload) {
    const response = await fetch('broadcast-clock-elevenlabs-audio.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });

    let data = null;
    try {
        data = await response.json();
    } catch (error) {
        data = null;
    }

    if (!response.ok || !data || data.success !== true) {
        throw new Error((data && data.error) ? data.error : 'Audio creation failed.');
    }

    const writtenPaths = [];
    if (data.relative_path) {
        writtenPaths.push(data.relative_path);
    }
    if (Array.isArray(data.files)) {
        data.files.forEach((file) => {
            if (file?.relative_path) {
                writtenPaths.push(file.relative_path);
            }
        });
    }
    writtenPaths.forEach((relativePath) => invalidateBroadcastAudioCacheAfterFileWrite(relativePath));

    return data;
}

async function sendAiPromptFromMainItem() {
    const elementSelect = document.getElementById('bc-item-element');
    const promptInput = document.getElementById('bc-item-ai-prompt');
    const resultInput = document.getElementById('bc-item-ai-prompt-result');
    const sendButton = document.getElementById('bc-item-send-prompt');
    if (!elementSelect || !promptInput || !resultInput) {
        return;
    }
    if (elementSelect.value !== 'AI Content') {
        alert('Send Prompt is only available for AI Content.');
        return;
    }

    const prompt = promptInput.value.trim();
    if (!prompt) {
        alert('Please enter a prompt first.');
        promptInput.focus();
        return;
    }

    const provider = getAiPromptProviderRadioValue('bc-item-ai-provider');
    const scrapeUrl1Input = document.getElementById('bc-item-ai-scrape-url-1');
    const scrapeText1Input = document.getElementById('bc-item-ai-scrape-text-1');
    const scrapeUrl2Input = document.getElementById('bc-item-ai-scrape-url-2');
    const scrapeText2Input = document.getElementById('bc-item-ai-scrape-text-2');
    const scrapeUrl3Input = document.getElementById('bc-item-ai-scrape-url-3');
    const scrapeText3Input = document.getElementById('bc-item-ai-scrape-text-3');

    const previousValue = resultInput.value;
    try {
        if (sendButton) {
            sendButton.disabled = true;
        }
        resultInput.value = provider === 'deepseek' ? 'Waiting for DeepSeek response...' : 'Waiting for ChatGPT response...';
        const combinedPrompt = buildAiContentPromptWithScrapedSources(
            prompt,
            scrapeUrl1Input ? scrapeUrl1Input.value : '',
            scrapeText1Input ? scrapeText1Input.value : '',
            scrapeUrl2Input ? scrapeUrl2Input.value : '',
            scrapeText2Input ? scrapeText2Input.value : '',
            scrapeUrl3Input ? scrapeUrl3Input.value : '',
            scrapeText3Input ? scrapeText3Input.value : ''
        );
        const result = await requestBroadcastAiPrompt(combinedPrompt, provider);
        resultInput.value = result;
        if (bcCurrentItemDraft) {
            bcCurrentItemDraft.ai_prompt = promptInput.value;
            bcCurrentItemDraft.ai_prompt_result = result;
            bcCurrentItemDraft.ai_prompt_provider = provider;
            bcCurrentItemDraft.ai_scrape_url_1 = scrapeUrl1Input ? scrapeUrl1Input.value.trim() : '';
            bcCurrentItemDraft.ai_scrape_text_1 = scrapeText1Input ? scrapeText1Input.value : '';
            bcCurrentItemDraft.ai_scrape_url_2 = scrapeUrl2Input ? scrapeUrl2Input.value.trim() : '';
            bcCurrentItemDraft.ai_scrape_text_2 = scrapeText2Input ? scrapeText2Input.value : '';
            bcCurrentItemDraft.ai_scrape_url_3 = scrapeUrl3Input ? scrapeUrl3Input.value.trim() : '';
            bcCurrentItemDraft.ai_scrape_text_3 = scrapeText3Input ? scrapeText3Input.value : '';
        }
        await persistCurrentEditingBroadcastClockItemSilent();
    } catch (error) {
        resultInput.value = previousValue;
        alert(error.message || 'Prompt request failed.');
    } finally {
        if (sendButton) {
            sendButton.disabled = false;
        }
    }
}

async function scrapeWebsitesForMainAiItem() {
    const elementSelect = document.getElementById('bc-item-element');
    const url1Input = document.getElementById('bc-item-ai-scrape-url-1');
    const text1Input = document.getElementById('bc-item-ai-scrape-text-1');
    const url2Input = document.getElementById('bc-item-ai-scrape-url-2');
    const text2Input = document.getElementById('bc-item-ai-scrape-text-2');
    const url3Input = document.getElementById('bc-item-ai-scrape-url-3');
    const text3Input = document.getElementById('bc-item-ai-scrape-text-3');
    const button = document.getElementById('bc-item-ai-scrape-websites');
    if (!elementSelect || elementSelect.value !== 'AI Content') {
        alert('Scrape Websites is only available for AI Content.');
        return;
    }
    const url1 = (url1Input?.value || '').trim();
    const url2 = (url2Input?.value || '').trim();
    const url3 = (url3Input?.value || '').trim();
    if (!url1 && !url2 && !url3) {
        alert('Please enter at least one URL.');
        return;
    }

    const originalText = button ? button.textContent : '';
    try {
        if (button) {
            button.disabled = true;
            button.textContent = 'Scraping...';
        }
        const response = await fetch('broadcast-clock-scrape-urls.php', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url_1: url1, url_2: url2, url_3: url3 })
        });
        let data = null;
        try {
            data = await response.json();
        } catch (error) {
            data = null;
        }
        if (!response.ok || !data || data.success !== true) {
            throw new Error((data && data.error) ? data.error : 'Scrape request failed.');
        }
        if (text1Input) text1Input.value = data.text_1 != null ? String(data.text_1) : '';
        if (text2Input) text2Input.value = data.text_2 != null ? String(data.text_2) : '';
        if (text3Input) text3Input.value = data.text_3 != null ? String(data.text_3) : '';
        if (bcCurrentItemDraft) {
            bcCurrentItemDraft.ai_scrape_url_1 = url1Input ? url1Input.value.trim() : '';
            bcCurrentItemDraft.ai_scrape_text_1 = text1Input ? text1Input.value : '';
            bcCurrentItemDraft.ai_scrape_url_2 = url2Input ? url2Input.value.trim() : '';
            bcCurrentItemDraft.ai_scrape_text_2 = text2Input ? text2Input.value : '';
            bcCurrentItemDraft.ai_scrape_url_3 = url3Input ? url3Input.value.trim() : '';
            bcCurrentItemDraft.ai_scrape_text_3 = text3Input ? text3Input.value : '';
        }
        const errs = data.errors || {};
        const msgs = [];
        if (errs['1']) msgs.push(`URL 1: ${errs['1']}`);
        if (errs['2']) msgs.push(`URL 2: ${errs['2']}`);
        if (errs['3']) msgs.push(`URL 3: ${errs['3']}`);
        if (msgs.length) {
            alert(`Scrape finished with errors:\n${msgs.join('\n')}`);
        }
        await persistCurrentEditingBroadcastClockItemSilent();
    } catch (error) {
        alert(error.message || 'Scrape failed.');
    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = originalText || 'Scrape Websites';
        }
    }
}

async function sendAiPromptFromCombinationItem() {
    const typeSelect = document.getElementById('bc-combination-type');
    const promptInput = document.getElementById('bc-combination-ai-prompt');
    const resultInput = document.getElementById('bc-combination-ai-prompt-result');
    const sendButton = document.getElementById('bc-combination-send-prompt');
    if (!typeSelect || !promptInput || !resultInput) {
        return;
    }
    if (typeSelect.value !== 'AI Content') {
        alert('Send Prompt is only available for AI Content.');
        return;
    }

    const prompt = promptInput.value.trim();
    if (!prompt) {
        alert('Please enter a prompt first.');
        promptInput.focus();
        return;
    }

    const provider = getAiPromptProviderRadioValue('bc-combination-ai-provider');
    const cscrapeU1 = document.getElementById('bc-combination-ai-scrape-url-1');
    const cscrapeT1 = document.getElementById('bc-combination-ai-scrape-text-1');
    const cscrapeU2 = document.getElementById('bc-combination-ai-scrape-url-2');
    const cscrapeT2 = document.getElementById('bc-combination-ai-scrape-text-2');
    const cscrapeU3 = document.getElementById('bc-combination-ai-scrape-url-3');
    const cscrapeT3 = document.getElementById('bc-combination-ai-scrape-text-3');

    const previousValue = resultInput.value;
    try {
        if (sendButton) {
            sendButton.disabled = true;
        }
        resultInput.value = provider === 'deepseek' ? 'Waiting for DeepSeek response...' : 'Waiting for ChatGPT response...';
        const combinedPrompt = buildAiContentPromptWithScrapedSources(
            prompt,
            cscrapeU1 ? cscrapeU1.value : '',
            cscrapeT1 ? cscrapeT1.value : '',
            cscrapeU2 ? cscrapeU2.value : '',
            cscrapeT2 ? cscrapeT2.value : '',
            cscrapeU3 ? cscrapeU3.value : '',
            cscrapeT3 ? cscrapeT3.value : ''
        );
        const result = await requestBroadcastAiPrompt(combinedPrompt, provider);
        resultInput.value = result;
        if (bcCombinationEditingIndex !== null && bcCurrentItemDraft) {
            const draftItem = getCurrentBroadcastClockItemDraft();
            const cfg = normalizeCombinationConfig(draftItem.combination_config);
            if (cfg.items[bcCombinationEditingIndex]) {
                cfg.items[bcCombinationEditingIndex] = readCombinationItemForm();
                draftItem.combination_config = cfg;
                bcCurrentItemDraft = normalizeBroadcastClockItem(draftItem);
            }
        }
        await persistCurrentEditingBroadcastClockItemSilent();
    } catch (error) {
        resultInput.value = previousValue;
        alert(error.message || 'Prompt request failed.');
    } finally {
        if (sendButton) {
            sendButton.disabled = false;
        }
    }
}

async function scrapeWebsitesForCombinationScrapeBlock(expectedType, idBase, buttonId) {
    const typeSelect = document.getElementById('bc-combination-type');
    const url1Input = document.getElementById(`${idBase}-url-1`);
    const text1Input = document.getElementById(`${idBase}-text-1`);
    const url2Input = document.getElementById(`${idBase}-url-2`);
    const text2Input = document.getElementById(`${idBase}-text-2`);
    const url3Input = document.getElementById(`${idBase}-url-3`);
    const text3Input = document.getElementById(`${idBase}-text-3`);
    const button = document.getElementById(buttonId);
    if (!typeSelect || typeSelect.value !== expectedType) {
        alert(`Scrape Websites is only available for ${expectedType}.`);
        return;
    }
    const url1 = (url1Input?.value || '').trim();
    const url2 = (url2Input?.value || '').trim();
    const url3 = (url3Input?.value || '').trim();
    if (!url1 && !url2 && !url3) {
        alert('Please enter at least one URL.');
        return;
    }

    const originalText = button ? button.textContent : '';
    try {
        if (button) {
            button.disabled = true;
            button.textContent = 'Scraping...';
        }
        const response = await fetch('broadcast-clock-scrape-urls.php', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url_1: url1, url_2: url2, url_3: url3 })
        });
        let data = null;
        try {
            data = await response.json();
        } catch (error) {
            data = null;
        }
        if (!response.ok || !data || data.success !== true) {
            throw new Error((data && data.error) ? data.error : 'Scrape request failed.');
        }
        if (text1Input) text1Input.value = data.text_1 != null ? String(data.text_1) : '';
        if (text2Input) text2Input.value = data.text_2 != null ? String(data.text_2) : '';
        if (text3Input) text3Input.value = data.text_3 != null ? String(data.text_3) : '';
        if (bcCombinationEditingIndex !== null && bcCurrentItemDraft) {
            const draftItem = getCurrentBroadcastClockItemDraft();
            const cfg = normalizeCombinationConfig(draftItem.combination_config);
            if (cfg.items[bcCombinationEditingIndex]) {
                cfg.items[bcCombinationEditingIndex] = readCombinationItemForm();
                draftItem.combination_config = cfg;
                bcCurrentItemDraft = normalizeBroadcastClockItem(draftItem);
            }
        }
        const errs = data.errors || {};
        const msgs = [];
        if (errs['1']) msgs.push(`URL 1: ${errs['1']}`);
        if (errs['2']) msgs.push(`URL 2: ${errs['2']}`);
        if (errs['3']) msgs.push(`URL 3: ${errs['3']}`);
        if (msgs.length) {
            alert(`Scrape finished with errors:\n${msgs.join('\n')}`);
        }
        await persistCurrentEditingBroadcastClockItemSilent();
    } catch (error) {
        alert(error.message || 'Scrape failed.');
    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = originalText || 'Scrape Websites';
        }
    }
}

async function scrapeWebsitesForCombinationItem() {
    await scrapeWebsitesForCombinationScrapeBlock(
        'AI Content',
        'bc-combination-ai-scrape',
        'bc-combination-ai-scrape-websites'
    );
}

async function createAudioFromMainItem() {
    const elementSelect = document.getElementById('bc-item-element');
    const aiResultInput = document.getElementById('bc-item-ai-prompt-result');
    const aiVoiceIdInput = document.getElementById('bc-item-ai-voice-id');
    const aiFilenameInput = document.getElementById('bc-item-ai-filename');
    const aiCreateButton = document.getElementById('bc-item-create-audio');
    const contentScriptInput = document.getElementById('bc-item-content-script');
    const contentVoiceIdInput = document.getElementById('bc-item-content-voice-id');
    const contentFilenameInput = document.getElementById('bc-item-content-filename');
    const contentCreateButton = document.getElementById('bc-item-content-create-audio');
    if (!elementSelect || !aiResultInput || !aiVoiceIdInput || !aiFilenameInput || !contentScriptInput || !contentVoiceIdInput || !contentFilenameInput) {
        return;
    }

    const elementType = elementSelect.value;
    if (elementType !== 'AI Content' && elementType !== 'Content') {
        alert('Create Audio is only available for AI Content and Content.');
        return;
    }

    let text = '';
    if (elementType === 'AI Content') {
        text = aiResultInput.value.trim();
    } else {
        text = contentScriptInput.value.trim();
    }
    const voiceId = elementType === 'AI Content' ? aiVoiceIdInput.value.trim() : contentVoiceIdInput.value.trim();
    const filename = elementType === 'AI Content' ? aiFilenameInput.value.trim() : contentFilenameInput.value.trim();
    const button = elementType === 'AI Content' ? aiCreateButton : contentCreateButton;

    if (!text) {
        alert(elementType === 'AI Content' ? 'Prompt Result is empty.' : 'Host Script is empty.');
        (elementType === 'AI Content' ? aiResultInput : contentScriptInput).focus();
        return;
    }
    if (!voiceId) {
        alert('Please enter a Voice-ID first.');
        (elementType === 'AI Content' ? aiVoiceIdInput : contentVoiceIdInput).focus();
        return;
    }
    if (!filename) {
        alert('Please enter a Filename first.');
        (elementType === 'AI Content' ? aiFilenameInput : contentFilenameInput).focus();
        return;
    }

    const originalButtonText = button ? button.textContent : '';
    try {
        if (button) {
            button.disabled = true;
            button.textContent = 'Creating...';
        }
        const result = await requestBroadcastCreateAudio({
            element_type: elementType,
            text,
            voice_id: voiceId,
            filename,
            speed: elementType === 'AI Content'
                ? getMainItemTtsSpeedRadioFloat('bc-item-ai-tts-speed')
                : getMainItemTtsSpeedRadioFloat('bc-item-content-tts-speed')
        });

        const filePathInput = document.getElementById('bc-item-file-path');
        const relativePath = result.relative_path
            || (Array.isArray(result.files) && result.files[0] ? result.files[0].relative_path : '');
        if (filePathInput) {
            filePathInput.value = relativePath || '';
        }
        if (bcCurrentItemDraft) {
            bcCurrentItemDraft.file_path = relativePath || bcCurrentItemDraft.file_path;
        }
        const createdNames = Array.isArray(result.files) && result.files.length
            ? result.files.map((f) => f.file_name).filter(Boolean)
            : (result.file_name ? [result.file_name] : []);
        alert(`Audio created: ${createdNames.join(', ')}`);
    } catch (error) {
        alert(error.message || 'Audio creation failed.');
    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = originalButtonText;
        }
    }
}

async function createAudioFromCombinationItem(expectedType) {
    const typeSelect = document.getElementById('bc-combination-type');
    const aiBtn = document.getElementById('bc-combination-create-audio');
    const contentBtn = document.getElementById('bc-combination-content-create-audio');
    if (!typeSelect) {
        return;
    }
    if (typeSelect.value !== expectedType) {
        alert(`Create Audio is only available when the combination type is "${expectedType}".`);
        return;
    }
    const combo = readCombinationItemForm();
    let text = '';
    if (expectedType === 'AI Content') {
        text = String(document.getElementById('bc-combination-ai-prompt-result')?.value || '').trim();
    } else {
        text = String(document.getElementById('bc-combination-content-script')?.value || '').trim();
    }

    const parentDraft = getCurrentBroadcastClockItemDraft();
    const voiceId = String(parentDraft?.voice_id || '').trim();

    const storedName = String(combo.output_filename || '').trim();
    const filenameForApi = storedName.replace(/\.mp3$/i, '');

    const button = expectedType === 'AI Content' ? aiBtn : contentBtn;

    if (!text) {
        alert(expectedType === 'AI Content' ? 'Prompt Result is empty.' : 'Host Script is empty.');
        return;
    }
    if (!voiceId) {
        alert('Please enter a Voice-ID on the parent clock item (Combination) first.');
        return;
    }
    if (!storedName) {
        alert('Please enter a Filename first.');
        return;
    }

    const originalButtonText = button ? button.textContent : '';
    try {
        if (button) {
            button.disabled = true;
            button.textContent = 'Creating...';
        }
        const result = await requestBroadcastCreateAudio({
            element_type: expectedType,
            text,
            voice_id: voiceId,
            filename: filenameForApi,
            speed: expectedType === 'AI Content'
                ? getMainItemTtsSpeedRadioFloat('bc-combination-ai-tts-speed')
                : getMainItemTtsSpeedRadioFloat('bc-combination-content-tts-speed')
        });

        const filePathInput = document.getElementById('bc-combination-file-path');
        const relativePath = result.relative_path
            || (Array.isArray(result.files) && result.files[0] ? result.files[0].relative_path : '');
        if (filePathInput && expectedType !== 'File') {
            filePathInput.value = relativePath || '';
        }
        if (bcCombinationEditingIndex !== null && bcCurrentItemDraft) {
            const draftItem = getCurrentBroadcastClockItemDraft();
            const cfg = normalizeCombinationConfig(draftItem.combination_config);
            if (cfg.items[bcCombinationEditingIndex]) {
                const row = readCombinationItemForm();
                row.file_path = relativePath || '';
                row.output_filename = normalizeBroadcastOutputFilenameStored(storedName);
                cfg.items[bcCombinationEditingIndex] = row;
                draftItem.combination_config = cfg;
                bcCurrentItemDraft = normalizeBroadcastClockItem(draftItem);
            }
        }
        const createdNames = Array.isArray(result.files) && result.files.length
            ? result.files.map((f) => f.file_name).filter(Boolean)
            : (result.file_name ? [result.file_name] : []);
        alert(`Audio created: ${createdNames.join(', ')}`);
    } catch (error) {
        alert(error.message || 'Audio creation failed.');
    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = originalButtonText;
        }
    }
}

function fillCombinationItemForm(item) {
    const combinationItem = { ...buildDefaultCombinationItem(), ...(item || {}) };
    const nameInput = document.getElementById('bc-combination-name');
    const typeSelect = document.getElementById('bc-combination-type');
    const fileField = document.getElementById('bc-combination-file-field');
    const pauseField = document.getElementById('bc-combination-pause-field');
    const filePathInput = document.getElementById('bc-combination-file-path');
    const aiFields = document.getElementById('bc-combination-ai-fields');
    const contentFields = document.getElementById('bc-combination-content-fields');
    const isBedCheckbox = document.getElementById('bc-combination-is-bed');
    const isBedFields = document.getElementById('bc-combination-is-bed-fields');
    const hasRunningBedCheckbox = document.getElementById('bc-combination-has-running-bed');
    const hasRunningBedFields = document.getElementById('bc-combination-running-bed-fields');
    const musicCategorySelect = document.getElementById('bc-combination-music-category');
    const musicCategoryField = document.getElementById('bc-combination-music-category-field');
    const musicTypeSelect = document.getElementById('bc-combination-music-type');
    const musicTypeField = document.getElementById('bc-combination-music-type-field');

    if (!nameInput || !typeSelect || !fileField || !pauseField || !filePathInput || !aiFields || !contentFields || !isBedCheckbox || !isBedFields || !hasRunningBedCheckbox || !hasRunningBedFields || !musicCategorySelect || !musicCategoryField || !musicTypeSelect || !musicTypeField) {
        return;
    }

    populateSelect(typeSelect, getCombinationElementTypeOptions());
    populateSelect(musicCategorySelect, optionValuesToSelect(getGroupOptions('music_category')));
    populateSelect(musicTypeSelect, optionValuesToSelect(getGroupOptions('music_type')));
    nameInput.value = combinationItem.name || '';
    typeSelect.value = combinationItem.type || getCombinationElementTypeOptions()[0]?.value || 'Music';
    musicTypeSelect.value = combinationItem.music_type || getDefaultOptionValue('music_type');
    musicCategorySelect.value = combinationItem.music_category || getDefaultOptionValue('music_category');
    filePathInput.value = combinationItem.file_path || '';
    fileField.classList.toggle('bc-hidden', typeSelect.value !== 'File');
    pauseField.classList.toggle('bc-hidden', typeSelect.value !== 'Pause');
    musicTypeField.classList.toggle('bc-hidden', typeSelect.value !== 'Music');
    musicCategoryField.classList.toggle('bc-hidden', typeSelect.value !== 'Music');
    aiFields.classList.toggle('bc-hidden', typeSelect.value !== 'AI Content');
    contentFields.classList.toggle('bc-hidden', typeSelect.value !== 'Content');
    const combIsAi = typeSelect.value === 'AI Content';
    const csu1 = document.getElementById('bc-combination-ai-scrape-url-1');
    const cst1 = document.getElementById('bc-combination-ai-scrape-text-1');
    const csu2 = document.getElementById('bc-combination-ai-scrape-url-2');
    const cst2 = document.getElementById('bc-combination-ai-scrape-text-2');
    const csu3 = document.getElementById('bc-combination-ai-scrape-url-3');
    const cst3 = document.getElementById('bc-combination-ai-scrape-text-3');
    if (csu1) csu1.value = combIsAi ? (combinationItem.ai_scrape_url_1 || '') : '';
    if (cst1) cst1.value = combIsAi ? (combinationItem.ai_scrape_text_1 || '') : '';
    if (csu2) csu2.value = combIsAi ? (combinationItem.ai_scrape_url_2 || '') : '';
    if (cst2) cst2.value = combIsAi ? (combinationItem.ai_scrape_text_2 || '') : '';
    if (csu3) csu3.value = combIsAi ? (combinationItem.ai_scrape_url_3 || '') : '';
    if (cst3) cst3.value = combIsAi ? (combinationItem.ai_scrape_text_3 || '') : '';
    document.getElementById('bc-combination-ai-prompt').value = combinationItem.ai_prompt || '';
    document.getElementById('bc-combination-ai-prompt-result').value = combinationItem.ai_prompt_result || '';
    setAiPromptProviderRadios('bc-combination-ai-provider', combinationItem.ai_prompt_provider);
    document.getElementById('bc-combination-ai-filename').value = typeSelect.value === 'AI Content' ? (combinationItem.output_filename || '') : '';
    document.getElementById('bc-combination-content-script').value = combinationItem.content_script || '';
    document.getElementById('bc-combination-content-filename').value = typeSelect.value === 'Content' ? (combinationItem.output_filename || '') : '';

    const combTts = combinationItem.tts_speed != null && combinationItem.tts_speed !== ''
        ? combinationItem.tts_speed
        : 1;
    setMainItemTtsSpeedRadios('bc-combination-ai-tts-speed', combTts);
    setMainItemTtsSpeedRadios('bc-combination-content-tts-speed', combTts);

    const pauseSecInput = document.getElementById('bc-combination-pause-seconds');
    if (pauseSecInput) {
        pauseSecInput.value = typeSelect.value === 'Pause' && combinationItem.pause_sec != null
            ? String(combinationItem.pause_sec)
            : '';
    }

    setCombinationRadioValue('bc-combination-fade-next', combinationItem.fade_to_next || 'None');
    isBedCheckbox.checked = Boolean(combinationItem.is_music_bed);
    document.getElementById('bc-combination-bed-next-start').value = combinationItem.bed_start_next_at_sec ?? '';
    document.getElementById('bc-combination-bed-duck-db').value = combinationItem.bed_duck_to_db ?? '';
    document.getElementById('bc-combination-bed-fade-lead').value = combinationItem.bed_fade_lead_sec ?? '';
    isBedFields.classList.toggle('bc-hidden', !isBedCheckbox.checked);

    hasRunningBedCheckbox.checked = Boolean(combinationItem.has_running_bed);
    document.getElementById('bc-combination-running-bed-next-start').value = combinationItem.running_bed_start_next_before_end_sec ?? '';
    setCombinationRadioValue('bc-combination-running-bed-fade', combinationItem.running_bed_fade_to_next || 'None');
    hasRunningBedFields.classList.toggle('bc-hidden', !hasRunningBedCheckbox.checked);
}

function readCombinationItemForm() {
    const typeSelect = document.getElementById('bc-combination-type');
    const filePathInput = document.getElementById('bc-combination-file-path');
    const isBedCheckbox = document.getElementById('bc-combination-is-bed');
    const hasRunningBedCheckbox = document.getElementById('bc-combination-has-running-bed');
    const selType = typeSelect ? typeSelect.value : 'Music';
    const isAi = selType === 'AI Content';
    const isContent = selType === 'Content';
    const comboItems = getStoredCombinationConfigItems();
    const prevComboItem = bcCombinationEditingIndex !== null && comboItems[bcCombinationEditingIndex]
        ? comboItems[bcCombinationEditingIndex]
        : null;
    const prevTts = prevComboItem?.tts_speed != null && prevComboItem.tts_speed !== ''
        ? parseFloat(normalizeMainItemTtsSpeedKey(prevComboItem.tts_speed))
        : 1;
    const tts_speed = selType === 'AI Content'
        ? getMainItemTtsSpeedRadioFloat('bc-combination-ai-tts-speed')
        : selType === 'Content'
            ? getMainItemTtsSpeedRadioFloat('bc-combination-content-tts-speed')
            : prevTts;
    const valueOrNull = (id) => {
        const rawValue = document.getElementById(id)?.value ?? '';
        if (rawValue === '') {
            return null;
        }
        return parseFlexibleNumber(rawValue);
    };
    let outputFilename = '';
    if (selType === 'AI Content') {
        const raw = (document.getElementById('bc-combination-ai-filename')?.value || '').trim();
        outputFilename = raw ? normalizeBroadcastOutputFilenameStored(raw) : '';
    } else if (selType === 'Content') {
        const raw = (document.getElementById('bc-combination-content-filename')?.value || '').trim();
        outputFilename = raw ? normalizeBroadcastOutputFilenameStored(raw) : '';
    }

    return {
        ...buildDefaultCombinationItem(),
        name: (document.getElementById('bc-combination-name')?.value || '').trim(),
        type: typeSelect ? typeSelect.value : 'Music',
        music_type: (typeSelect && typeSelect.value === 'Music'
            ? (document.getElementById('bc-combination-music-type')?.value || getDefaultOptionValue('music_type'))
            : buildDefaultCombinationItem().music_type
        ).trim(),
        music_category: (typeSelect && typeSelect.value === 'Music'
            ? (document.getElementById('bc-combination-music-category')?.value || getDefaultOptionValue('music_category'))
            : buildDefaultCombinationItem().music_category
        ).trim(),
        file_path: selType === 'File' ? (filePathInput?.value || '').trim() : '',
        pause_sec: selType === 'Pause' ? parseFlexibleNumber(document.getElementById('bc-combination-pause-seconds')?.value ?? '') : null,
        ai_prompt: document.getElementById('bc-combination-ai-prompt')?.value || '',
        ai_prompt_result: document.getElementById('bc-combination-ai-prompt-result')?.value || '',
        ai_prompt_provider: getAiPromptProviderRadioValue('bc-combination-ai-provider'),
        ai_scrape_url_1: isAi ? ((document.getElementById('bc-combination-ai-scrape-url-1')?.value || '').trim()) : '',
        ai_scrape_text_1: isAi ? (document.getElementById('bc-combination-ai-scrape-text-1')?.value || '') : '',
        ai_scrape_url_2: isAi ? ((document.getElementById('bc-combination-ai-scrape-url-2')?.value || '').trim()) : '',
        ai_scrape_text_2: isAi ? (document.getElementById('bc-combination-ai-scrape-text-2')?.value || '') : '',
        ai_scrape_url_3: isAi ? ((document.getElementById('bc-combination-ai-scrape-url-3')?.value || '').trim()) : '',
        ai_scrape_text_3: isAi ? (document.getElementById('bc-combination-ai-scrape-text-3')?.value || '') : '',
        content_script: document.getElementById('bc-combination-content-script')?.value || '',
        output_filename: outputFilename,
        tts_speed,
        fade_to_next: getCombinationRadioValue('bc-combination-fade-next'),
        is_music_bed: Boolean(isBedCheckbox?.checked),
        bed_start_next_at_sec: valueOrNull('bc-combination-bed-next-start'),
        bed_duck_to_db: valueOrNull('bc-combination-bed-duck-db'),
        bed_fade_lead_sec: valueOrNull('bc-combination-bed-fade-lead'),
        has_running_bed: Boolean(hasRunningBedCheckbox?.checked),
        running_bed_start_next_before_end_sec: valueOrNull('bc-combination-running-bed-next-start'),
        running_bed_fade_to_next: getCombinationRadioValue('bc-combination-running-bed-fade')
    };
}

async function saveCombinationItemFromForm() {
    const draftItem = getCurrentBroadcastClockItemDraft();
    const combinationConfig = normalizeCombinationConfig(draftItem.combination_config);
    const combinationItem = readCombinationItemForm();

    if (!combinationItem.name) {
        alert('Please enter a combination item name.');
        return;
    }
    if (combinationItem.type === 'File' && !combinationItem.file_path) {
        alert('Please select an MP3 file for this combination item.');
        return;
    }
    if (combinationItem.type === 'Pause') {
        const sec = parseFlexibleNumber(combinationItem.pause_sec);
        if (sec === null || sec <= 0) {
            alert('Please enter a pause duration in seconds (greater than 0).');
            return;
        }
    }

    if (bcCombinationEditingIndex !== null) {
        combinationConfig.items.splice(bcCombinationEditingIndex, 1, combinationItem);
    } else {
        combinationConfig.items.push(combinationItem);
        bcCombinationEditingIndex = combinationConfig.items.length - 1;
    }

    draftItem.combination_config = combinationConfig;
    bcCurrentItemDraft = normalizeBroadcastClockItem(draftItem);
    syncCombinationConfigToBcState(draftItem);
    renderCombinationElementEditor(draftItem);
}

function deleteCombinationItemFromForm() {
    if (bcCombinationEditingIndex === null) {
        alert('Please select a combination item in the list first.');
        return;
    }

    const deleteIndex = bcCombinationEditingIndex;
    const draftItem = getCurrentBroadcastClockItemDraft();
    const combinationConfig = normalizeCombinationConfig(draftItem.combination_config);
    if (!combinationConfig.items[deleteIndex]) {
        return;
    }

    combinationConfig.items.splice(deleteIndex, 1);
    if (combinationConfig.items.length === 0) {
        bcCombinationEditingIndex = null;
    } else {
        bcCombinationEditingIndex = Math.min(deleteIndex, combinationConfig.items.length - 1);
    }

    draftItem.combination_config = combinationConfig;
    bcCurrentItemDraft = normalizeBroadcastClockItem(draftItem);
    syncCombinationConfigToBcState(draftItem);
    renderCombinationElementEditor(draftItem);
}

function buildSourceOptions() {
    return [
        { value: '', label: 'None' },
        { value: 'Jingles', label: 'Jingles' },
        { value: 'Music', label: 'Music' },
        { value: 'File', label: 'File' }
    ];
}

function buildBedsOptions() {
    return [{ value: '', label: 'Bed' }].concat(bcState.beds.map((b) => ({ value: b, label: b })));
}

function buildCurrentFolders() {
    return [
        { value: 'Mods', label: 'Mods' },
        { value: 'News', label: 'News' },
        { value: 'AdHoc', label: 'AdHoc' }
    ];
}

function getDefaultOptionValue(groupName) {
    const options = getGroupOptions(groupName);
    const def = options.find((opt) => isBcTruthy(opt.is_default));
    return def ? def.value : (options[0] ? options[0].value : '');
}

function getGroupOptions(groupName) {
    return bcState.optionsByGroup[groupName] || [];
}

function getOptionsWithStandard(groupName) {
    const options = getGroupOptions(groupName) || [];
    const seen = new Set();
    return [{ value: 'Standard', label: 'Standard' }]
        .concat(optionValuesToSelect(options))
        .filter((option) => {
            const key = String(option.value);
            if (seen.has(key)) {
                return false;
            }
            seen.add(key);
            return true;
        });
}

function getBroadcastSettingNumber(key, fallbackValue) {
    const rawValue = bcState.settings ? bcState.settings[key] : null;
    const parsed = Number(rawValue);
    return Number.isFinite(parsed) ? parsed : fallbackValue;
}

function optionValuesToSelect(options) {
    return (options || []).map((opt) => ({ value: opt.value, label: opt.value }));
}

function getFallbackChatGptModelOptions() {
    return [
        { value: 'gpt-5.1', label: 'gpt-5.1' },
        { value: 'gpt-5', label: 'gpt-5' },
        { value: 'gpt-5-mini', label: 'gpt-5-mini' },
        { value: 'gpt-5-nano', label: 'gpt-5-nano' },
        { value: 'gpt-4.1', label: 'gpt-4.1' },
        { value: 'gpt-4.1-mini', label: 'gpt-4.1-mini' },
        { value: 'gpt-4o', label: 'gpt-4o' },
        { value: 'gpt-4o-mini', label: 'gpt-4o-mini' },
        { value: 'o4-mini', label: 'o4-mini' },
        { value: 'o3', label: 'o3' },
        { value: 'o3-mini', label: 'o3-mini' }
    ];
}

function getChatGptModelOptions() {
    const loadedOptions = Array.isArray(bcState.chatGptModelOptions) ? bcState.chatGptModelOptions : [];
    return loadedOptions.length ? loadedOptions : getFallbackChatGptModelOptions();
}

function ensureChatGptModelSelection(selectElement, selectedValue) {
    if (!selectElement) {
        return;
    }
    const normalizedValue = String(selectedValue || 'gpt-5-mini');
    const hasOption = Array.from(selectElement.options).some((option) => option.value === normalizedValue);
    if (!hasOption) {
        const customOption = document.createElement('option');
        customOption.value = normalizedValue;
        customOption.textContent = normalizedValue;
        selectElement.appendChild(customOption);
    }
    selectElement.value = normalizedValue;
}

function getFallbackDeepSeekModelOptions() {
    return [
        { value: 'deepseek-chat', label: 'deepseek-chat' },
        { value: 'deepseek-reasoner', label: 'deepseek-reasoner' }
    ];
}

function ensureDeepSeekModelSelection(selectElement, selectedValue) {
    if (!selectElement) {
        return;
    }
    const normalizedValue = String(selectedValue || 'deepseek-chat');
    const hasOption = Array.from(selectElement.options).some((option) => option.value === normalizedValue);
    if (!hasOption) {
        const customOption = document.createElement('option');
        customOption.value = normalizedValue;
        customOption.textContent = normalizedValue;
        selectElement.appendChild(customOption);
    }
    selectElement.value = normalizedValue;
}

async function ensureChatGptModelOptionsLoaded() {
    if (Array.isArray(bcState.chatGptModelOptions) && bcState.chatGptModelOptions.length) {
        return bcState.chatGptModelOptions;
    }
    if (chatGptModelOptionsRequest) {
        return chatGptModelOptionsRequest;
    }

    chatGptModelOptionsRequest = (async () => {
        try {
            const response = await fetch('broadcast-clock-models.php');
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            const data = await response.json();
            const models = Array.isArray(data.models) ? data.models.filter((model) => model && model.value) : [];
            if (models.length) {
                bcState.chatGptModelOptions = models;
                const select = document.getElementById('bc-setting-chatgpt-model');
                if (select) {
                    populateSelect(select, getChatGptModelOptions());
                    ensureChatGptModelSelection(select, String((bcState.settings && bcState.settings.chatgpt_model) || data.default || 'gpt-5-mini'));
                }
            }
            return bcState.chatGptModelOptions || getFallbackChatGptModelOptions();
        } catch (error) {
            console.error('Could not load ChatGPT models:', error);
            bcState.chatGptModelOptions = getFallbackChatGptModelOptions();
            return bcState.chatGptModelOptions;
        } finally {
            chatGptModelOptionsRequest = null;
        }
    })();

    return chatGptModelOptionsRequest;
}

function getClockHourOptions() {
    const options = optionValuesToSelect(getGroupOptions('clock_hour'));
    if (options.length) {
        return options;
    }
    return Array.from({ length: 24 }, (_, hour) => {
        const value = String(hour).padStart(2, '0');
        return { value, label: value };
    });
}

function getClockTypeOptions() {
    const options = optionValuesToSelect(getGroupOptions('clock_type'));
    return options.length ? options : [
        { value: 'Standard', label: 'Standard' },
        { value: 'Individual', label: 'Individual' }
    ];
}

function getClockElementOptions() {
    const options = optionValuesToSelect(getGroupOptions('clock_element'));
    return options.length ? options : [
        { value: 'Jingle', label: 'Jingle' },
        { value: 'Music', label: 'Music' },
        { value: 'Content', label: 'Content' },
        { value: 'AI Content', label: 'AI Content' },
        { value: 'File', label: 'File' },
        { value: 'Combination Element', label: 'Combination Element' }
    ];
}

function getCombinationElementTypeOptions() {
    const base = getClockElementOptions().filter((option) => option.value !== 'Combination Element');
    const fileIdx = base.findIndex((option) => option.value === 'File');
    const pauseOpt = { value: 'Pause', label: 'Pause' };
    if (fileIdx === -1) {
        return base.concat([pauseOpt]).filter((option) =>
            option.value !== 'AI Content' && option.value !== 'Content'
        );
    }
    const next = base.slice();
    next.splice(fileIdx + 1, 0, pauseOpt);
    return next.filter((option) =>
        option.value !== 'AI Content' && option.value !== 'Content'
    );
}

function buildDefaultCombinationItem() {
    return {
        name: '',
        type: 'Music',
        file_path: '',
        pause_sec: null,
        music_speed: null,
        music_type: getDefaultOptionValue('music_type'),
        music_category: getDefaultOptionValue('music_category'),
        ai_prompt: '',
        ai_prompt_result: '',
        ai_prompt_provider: 'chatgpt',
        ai_scrape_url_1: '',
        ai_scrape_text_1: '',
        ai_scrape_url_2: '',
        ai_scrape_text_2: '',
        ai_scrape_url_3: '',
        ai_scrape_text_3: '',
        content_script: '',
        tts_speed: 1,
        output_filename: '',
        fade_to_next: 'None',
        is_music_bed: false,
        bed_start_next_at_sec: null,
        bed_duck_to_db: null,
        bed_fade_lead_sec: null,
        has_running_bed: false,
        running_bed_start_next_before_end_sec: null,
        running_bed_fade_to_next: 'None'
    };
}

function resolveBroadcastClockItemElementType(rawType) {
    const options = getClockElementOptions();
    const rawTrimmed = String(rawType || '').trim();
    const directMatch = options.find(
        (option) => String(option.value || '').trim().toLowerCase() === rawTrimmed.toLowerCase()
    );
    if (directMatch) {
        return directMatch.value;
    }
    const normalized = normalizeClockElementType(rawType || '');
    if (normalized && options.some((option) => option.value === normalized)) {
        return normalized;
    }
    return options.find((option) => option.value === 'Music')?.value
        || options[0]?.value
        || 'Music';
}

function populateSelect(select, options) {
    if (!select) {
        return;
    }
    const currentValue = select.value;
    select.innerHTML = '';
    (options || []).forEach((opt) => {
        const option = document.createElement('option');
        option.value = opt.value;
        option.textContent = opt.label;
        select.appendChild(option);
    });
    if (currentValue && (options || []).some((opt) => opt.value === currentValue)) {
        select.value = currentValue;
    }
}

function normalizeClockHour(value) {
    return String(value ?? '00').padStart(2, '0');
}

function formatClockMeta(clock) {
    const parts = [`${normalizeClockHour(clock.hour)}:00`, clock.type || 'Individual'];
    if (clock.date) {
        parts.push(clock.date);
    }
    return parts.join(' | ');
}

function createBcActionButton(label, onClick, destructive = false) {
    const button = document.createElement('button');
    button.className = destructive ? 'scan-btn scan-btn-stop' : 'scan-btn';
    button.textContent = label;
    button.addEventListener('click', (event) => {
        event.stopPropagation();
        onClick();
    });
    return button;
}

function getDefaultBroadcastClockItem() {
    return {
        minute: '',
        item_name: '',
        element_type: 'Music',
        file_path: '',
        music_speed: getDefaultOptionValue('music_speed'),
        music_type: getDefaultOptionValue('music_type'),
        music_category: getDefaultOptionValue('music_category'),
        jingles_speed: getDefaultOptionValue('jingles_speed'),
        jingles_type: getDefaultOptionValue('jingles_type'),
        ai_prompt: '',
        ai_prompt_result: '',
        ai_prompt_provider: 'chatgpt',
        content_script: '',
        output_filename: '',
        voice_id: '',
        tts_speed: 1,
        ai_scrape_url_1: '',
        ai_scrape_text_1: '',
        ai_scrape_url_2: '',
        ai_scrape_text_2: '',
        ai_scrape_url_3: '',
        ai_scrape_text_3: '',
        content_prev_source: '',
        content_prev_name: '',
        content_prev_bed: '',
        content_prev_start_sec: null,
        content_current_folder: '',
        content_current_name: '',
        content_next_source: '',
        content_next_name: '',
        combination_config: {
            items: []
        },
        create_ai_content_automatically: '0'
    };
}

function normalizeBroadcastOutputFilenameStored(value) {
    let raw = String(value ?? '').trim().replace(/\0/g, '');
    if (!raw) {
        return '';
    }
    raw = raw.replace(/^.*[/\\]/, '');
    if (raw === '' || raw === '.' || raw === '..') {
        return '';
    }
    if (/[\\/:*?"<>|]/.test(raw)) {
        raw = raw.replace(/[\\/:*?"<>|]+/g, '_');
    }
    if (!/\.mp3$/i.test(raw)) {
        raw += '.mp3';
    }
    return raw;
}

function broadcastContentPlaybackStemFromStoredBasename(storedBasenameWithMp3) {
    const base = normalizeBroadcastOutputFilenameStored(storedBasenameWithMp3);
    if (!base) {
        return '';
    }
    return base.replace(/\.mp3$/i, '');
}

function resolveBroadcastContentStoredMp3Basename(item) {
    const rel = String(item?.file_path || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const lastSeg = rel.split('/').filter(Boolean).pop() || '';
    if (/\.mp3$/i.test(lastSeg)) {
        const low = rel.toLowerCase();
        if (low.startsWith('audio/files/') || low.startsWith('files/')) {
            return normalizeBroadcastOutputFilenameStored(lastSeg);
        }
    }
    const fromOutput = normalizeBroadcastOutputFilenameStored(item?.output_filename || '');
    if (fromOutput) {
        return fromOutput;
    }
    return normalizeBroadcastOutputFilenameStored(
        String(item?.content_current_name || item?.item_name || '').trim()
    );
}

function normalizeCombinationConfig(rawConfig) {
    let config = rawConfig;
    if (typeof config === 'string' && config.trim() !== '') {
        try {
            config = JSON.parse(config);
        } catch (error) {
            config = null;
        }
    }
    if (!config || typeof config !== 'object') {
        return { items: [] };
    }
    const items = Array.isArray(config.items) ? config.items : [];
    return {
        items: items.map((item) => ({
            ...buildDefaultCombinationItem(),
            ...(item || {}),
            tts_speed: parseFloat(normalizeMainItemTtsSpeedKey(item?.tts_speed ?? 1)),
            pause_sec: item?.pause_sec != null && item.pause_sec !== ''
                ? parseFlexibleNumber(item.pause_sec)
                : null,
            fade_to_next: item?.fade_to_next || 'None',
            running_bed_fade_to_next: item?.running_bed_fade_to_next || 'None',
            is_music_bed: Boolean(item?.is_music_bed),
            has_running_bed: Boolean(item?.has_running_bed),
            output_filename: String(item?.output_filename || '').trim()
                ? normalizeBroadcastOutputFilenameStored(item.output_filename)
                : '',
            type: (() => {
                const rt = String((item || {}).type || '').trim();
                if (rt === 'AI Content' || rt === 'Content') {
                    return 'Music';
                }
                return rt || 'Music';
            })()
        }))
    };
}

function normalizeBroadcastClockItem(rawItem) {
    const merged = {
        ...getDefaultBroadcastClockItem(),
        ...(rawItem || {}),
        combination_config: normalizeCombinationConfig(rawItem?.combination_config)
    };
    merged.tts_speed = parseFloat(normalizeMainItemTtsSpeedKey(merged.tts_speed));
    const outputRaw = String(merged.output_filename || '').trim();
    merged.output_filename = outputRaw ? normalizeBroadcastOutputFilenameStored(merged.output_filename) : '';
    merged.create_ai_content_automatically = isBcTruthy(merged.create_ai_content_automatically)
        ? '1'
        : '0';
    return merged;
}

function formatClockItemTitle(item) {
    const minute = String(item.minute ?? '').padStart(2, '0');
    return `${minute} | ${item.element_type || 'Item'} | ${item.item_name || ''}`.replace(/\s+\|\s*$/, '');
}

function formatClockItemMeta(item) {
    if (item.element_type === 'Combination Element') {
        const combinationItems = normalizeCombinationConfig(item.combination_config).items;
        return combinationItems.length
            ? combinationItems.map((entry) => entry.name || entry.type || 'Item').join(' > ')
            : 'Combination Element';
    }
    if (item.element_type === 'File') {
        return item.file_path || 'File';
    }
    if (item.element_type === 'Music') {
        return [item.music_speed, item.music_type, item.music_category].filter(Boolean).join(' | ') || 'Music';
    }
    if (item.element_type === 'Jingle') {
        return item.jingles_speed || 'Jingle';
    }
    if (item.element_type === 'AI Content') {
        return item.output_filename || 'AI Content';
    }
    if (item.element_type === 'Content') {
        return item.output_filename || 'Content';
    }
    return 'Content';
}

function loadClockIntoForm(clockId) {
    bcEditingClockId = clockId;
    renderBroadcastClockDetails();
    setBroadcastClockView('clocks');
}

function clearBroadcastClockForm() {
    bcEditingClockId = null;
    renderBroadcastClockDetails();
}

function escapeHtml(value) {
    return String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

async function openBroadcastClockFileOverlay(targetInputId = 'bc-item-file-path') {
    const overlay = document.getElementById('bc-file-overlay');
    if (!overlay) {
        return;
    }
    bcFilePickerTargetInputId = targetInputId || 'bc-item-file-path';
    await refreshBroadcastClockFileIndexIfChanged({ forceRender: true });
    const search = document.getElementById('bc-file-search');
    if (search) {
        search.value = '';
    }
    renderBroadcastClockFileList('');
    setSubOverlayVisible(overlay, true);
}

function closeBroadcastClockFileOverlay() {
    const overlay = document.getElementById('bc-file-overlay');
    if (!overlay) {
        return;
    }
    setSubOverlayVisible(overlay, false);
}

function openBroadcastClockCopyOverlay(clockId) {
    const overlay = document.getElementById('bc-copy-overlay');
    const nameInput = document.getElementById('bc-copy-name');
    const hourSelect = document.getElementById('bc-copy-hour');
    const dateInput = document.getElementById('bc-copy-date');
    if (!overlay || !nameInput || !hourSelect || !dateInput) {
        return;
    }

    const sourceClock = bcState.clocks.find((clock) => clock.id === clockId);
    if (!sourceClock) {
        alert('Broadcast clock not found.');
        return;
    }

    bcCopySourceClockId = clockId;
    populateSelect(hourSelect, getClockHourOptions());
    nameInput.value = `${sourceClock.name} Copy`;
    hourSelect.value = normalizeClockHour(sourceClock.hour);
    dateInput.value = sourceClock.date || '';
    setSubOverlayVisible(overlay, true);
    window.setTimeout(() => {
        nameInput.focus();
        nameInput.select();
    }, 0);
}

function closeBroadcastClockCopyOverlay() {
    const overlay = document.getElementById('bc-copy-overlay');
    if (!overlay) {
        return;
    }
    bcCopySourceClockId = null;
    setSubOverlayVisible(overlay, false);
}

function sanitizeBroadcastClockItemForExport(item) {
    const normalized = normalizeBroadcastClockItem(item);
    const exported = JSON.parse(JSON.stringify(normalized));
    delete exported.id;
    delete exported.clock_id;
    return exported;
}

function buildBroadcastClockExportPayload(clock, items) {
    return {
        format: BROADCAST_CLOCK_EXPORT_FORMAT,
        format_version: BROADCAST_CLOCK_EXPORT_VERSION,
        exported_at: new Date().toISOString(),
        clock: {
            name: clock.name || '',
            hour: normalizeClockHour(clock.hour),
            type: clock.type || 'Individual',
            date: clock.date || null,
            is_standard: isBcTruthy(clock.is_standard),
            jingle_between_music: isBcTruthy(clock.jingle_between_music),
            start_at_totp: isBcTruthy(clock.start_at_totp),
            locked_from_playing_minutes: Number(clock.locked_from_playing_minutes) || 0,
            locked_from_rotation_minutes: Number(clock.locked_from_rotation_minutes) || 0,
            jingles_locked_from_playing_seconds: Number(clock.jingles_locked_from_playing_seconds) || 0
        },
        items: sortBroadcastClockItemsForPersist(items).map(sanitizeBroadcastClockItemForExport)
    };
}

function sanitizeBroadcastClockExportFilename(name) {
    const base = String(name || 'broadcast-clock')
        .trim()
        .replace(/[\\/:*?"<>|]+/g, '_')
        .replace(/\s+/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '');
    return `${base || 'broadcast-clock'}.json`;
}

async function exportBroadcastClock(clockId) {
    const clock = bcState.clocks.find((row) => broadcastClockIdsEqual(row.id, clockId));
    if (!clock) {
        alert('Broadcast clock not found.');
        return;
    }

    let items = [];
    if (broadcastClockIdsEqual(selectedClockId, clockId) && bcState.items?.length) {
        items = bcState.items;
    } else {
        try {
            items = await fetchBroadcastClockItemsForClock(clockId);
        } catch (error) {
            console.error('[BC] Export load items failed', error);
            alert(error?.message || 'Could not load clock items for export.');
            return;
        }
    }

    const payload = buildBroadcastClockExportPayload(clock, items);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = sanitizeBroadcastClockExportFilename(clock.name);
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

function validateBroadcastClockImportPayload(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return { ok: false, message: 'Invalid import file: expected a JSON object.' };
    }
    if (data.format !== BROADCAST_CLOCK_EXPORT_FORMAT) {
        return { ok: false, message: 'Invalid import file: unsupported or missing format identifier.' };
    }
    if (!Number.isInteger(Number(data.format_version)) || Number(data.format_version) < 1) {
        return { ok: false, message: 'Invalid import file: unsupported format version.' };
    }
    if (!data.clock || typeof data.clock !== 'object' || Array.isArray(data.clock)) {
        return { ok: false, message: 'Invalid import file: missing clock settings.' };
    }
    if (!Array.isArray(data.items)) {
        return { ok: false, message: 'Invalid import file: items must be an array.' };
    }
    return { ok: true, payload: data };
}

function openBroadcastClockImportOverlay(payload) {
    const overlay = document.getElementById('bc-import-overlay');
    const nameInput = document.getElementById('bc-import-name');
    const hourSelect = document.getElementById('bc-import-hour');
    const dateInput = document.getElementById('bc-import-date');
    const typeSelect = document.getElementById('bc-import-type');
    if (!overlay || !nameInput || !hourSelect || !dateInput || !typeSelect) {
        return;
    }

    const clock = payload?.clock || {};
    bcImportPayload = payload;
    populateSelect(hourSelect, getClockHourOptions());
    populateSelect(typeSelect, getClockTypeOptions());
    nameInput.value = String(clock.name || '').trim();
    hourSelect.value = normalizeClockHour(clock.hour || '00');
    dateInput.value = clock.date || '';
    typeSelect.value = clock.type || (getClockTypeOptions()[0]?.value || 'Individual');
    setSubOverlayVisible(overlay, true);
    window.setTimeout(() => {
        nameInput.focus();
        nameInput.select();
    }, 0);
}

function closeBroadcastClockImportOverlay() {
    const overlay = document.getElementById('bc-import-overlay');
    if (!overlay) {
        return;
    }
    bcImportPayload = null;
    setSubOverlayVisible(overlay, false);
}

async function importBroadcastClockFromOverlay() {
    const nameInput = document.getElementById('bc-import-name');
    const hourSelect = document.getElementById('bc-import-hour');
    const dateInput = document.getElementById('bc-import-date');
    const typeSelect = document.getElementById('bc-import-type');
    if (!nameInput || !hourSelect || !dateInput || !typeSelect || !bcImportPayload) {
        return;
    }

    const name = nameInput.value.trim();
    if (!name) {
        alert('Please enter a clock name.');
        nameInput.focus();
        return;
    }

    const response = await fetch('broadcast-clock-clock.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            action: 'import',
            name,
            hour: normalizeClockHour(hourSelect.value),
            type: typeSelect.value,
            date: dateInput.value,
            clock: bcImportPayload.clock,
            items: bcImportPayload.items.map(sanitizeBroadcastClockItemForExport)
        })
    });

    let data = null;
    try {
        data = await response.json();
    } catch (error) {
        data = null;
    }

    if (!response.ok) {
        alert((data && data.error) ? data.error : 'Broadcast clock could not be imported.');
        return;
    }

    closeBroadcastClockImportOverlay();
    selectedClockId = data.id || selectedClockId;
    bcEditingClockId = selectedClockId;
    await loadBroadcastClockData(selectedClockId);
    loadClockIntoForm(selectedClockId);
    alert(`Broadcast clock "${name}" imported successfully.`);
}

function formatBroadcastClockSelectLabel(clock) {
    if (!clock) {
        return '';
    }
    const meta = formatClockMeta(clock);
    return meta ? `${clock.name} (${meta})` : String(clock.name || '');
}

function resolveBroadcastClockItemToCopy() {
    if (bcEditingItemIndex !== null) {
        const assembled = assembleBroadcastClockItemFromMainFormForPersist();
        if (assembled.ok && assembled.item) {
            return assembled.item;
        }
        if (bcState.items[bcEditingItemIndex]) {
            return bcState.items[bcEditingItemIndex];
        }
    }
    if (bcSelectedItemIndex !== null && bcState.items[bcSelectedItemIndex]) {
        return bcState.items[bcSelectedItemIndex];
    }
    const assembled = assembleBroadcastClockItemFromMainFormForPersist();
    if (assembled.ok && assembled.item) {
        return assembled.item;
    }
    return null;
}

function cloneBroadcastClockItemForCopy(sourceItem) {
    const normalized = normalizeBroadcastClockItem(sourceItem);
    const clone = JSON.parse(JSON.stringify(normalized));
    delete clone.id;
    return normalizeBroadcastClockItem(clone);
}

function sortBroadcastClockItemsForPersist(items) {
    return (items || []).slice().sort((a, b) => {
        const minuteDiff = (Number(a.minute) || 0) - (Number(b.minute) || 0);
        if (minuteDiff !== 0) {
            return minuteDiff;
        }
        return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
    });
}

function insertBroadcastClockItemAfterSameMinute(items, newItem) {
    const minute = Number(newItem.minute) || 0;
    const sorted = sortBroadcastClockItemsForPersist(items);
    let insertAt = sorted.length;
    let lastSameMinuteIndex = -1;

    sorted.forEach((item, index) => {
        const itemMinute = Number(item.minute) || 0;
        if (itemMinute === minute) {
            lastSameMinuteIndex = index;
        } else if (itemMinute > minute && insertAt === sorted.length && lastSameMinuteIndex === -1) {
            insertAt = index;
        }
    });

    if (lastSameMinuteIndex >= 0) {
        insertAt = lastSameMinuteIndex + 1;
    }

    sorted.splice(insertAt, 0, normalizeBroadcastClockItem(newItem));
    return sorted.map((item, index) => ({
        ...item,
        sort_order: index
    }));
}

async function fetchBroadcastClockItemsForClock(clockId) {
    const response = await fetch(`broadcast-clock-data.php?clock_id=${encodeURIComponent(clockId)}`);
    if (!response.ok) {
        throw new Error(`Could not load clock items (${response.status})`);
    }
    const data = await response.json();
    return (data.items || []).map(normalizeBroadcastClockItem);
}

async function persistBroadcastClockItemsForClock(clockId, items) {
    const response = await fetch('broadcast-clock-items.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save', clock_id: clockId, items })
    });
    if (!response.ok) {
        let message = `Could not save clock items (${response.status})`;
        try {
            const data = await response.json();
            if (data?.error) {
                message = data.error;
            }
        } catch (error) {
            // ignore parse errors
        }
        throw new Error(message);
    }
}

function openBroadcastClockItemCopyOverlay() {
    const overlay = document.getElementById('bc-item-copy-overlay');
    const clockSelect = document.getElementById('bc-item-copy-clock');
    if (!overlay || !clockSelect) {
        return;
    }
    if (!selectedClockId) {
        alert('Please select a broadcast clock first.');
        return;
    }

    const sourceItem = resolveBroadcastClockItemToCopy();
    if (!sourceItem) {
        alert('Please select or edit a clock item to copy.');
        return;
    }

    const minute = Number(sourceItem.minute);
    if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
        alert('Please enter a valid minute (0–59) before copying.');
        return;
    }

    const targetClocks = (bcState.clocks || []).filter((clock) => !broadcastClockIdsEqual(clock.id, selectedClockId));
    if (!targetClocks.length) {
        alert('No other broadcast clocks are available to copy to.');
        return;
    }

    bcItemCopySourceItem = cloneBroadcastClockItemForCopy(sourceItem);
    populateSelect(
        clockSelect,
        targetClocks.map((clock) => ({
            value: String(clock.id),
            label: formatBroadcastClockSelectLabel(clock)
        }))
    );
    setSubOverlayVisible(overlay, true);
    window.setTimeout(() => clockSelect.focus(), 0);
}

function closeBroadcastClockItemCopyOverlay() {
    const overlay = document.getElementById('bc-item-copy-overlay');
    if (!overlay) {
        return;
    }
    bcItemCopySourceItem = null;
    setSubOverlayVisible(overlay, false);
}

async function copyBroadcastClockItemToTarget() {
    const clockSelect = document.getElementById('bc-item-copy-clock');
    if (!clockSelect || !bcItemCopySourceItem) {
        return;
    }

    const targetClockId = Number(clockSelect.value);
    if (!Number.isInteger(targetClockId) || targetClockId <= 0) {
        alert('Please select a target broadcast clock.');
        return;
    }

    const targetClock = bcState.clocks.find((clock) => broadcastClockIdsEqual(clock.id, targetClockId));
    if (!targetClock) {
        alert('Target broadcast clock not found.');
        return;
    }

    try {
        const targetItems = await fetchBroadcastClockItemsForClock(targetClockId);
        const mergedItems = insertBroadcastClockItemAfterSameMinute(targetItems, bcItemCopySourceItem);
        await persistBroadcastClockItemsForClock(targetClockId, mergedItems);
        closeBroadcastClockItemCopyOverlay();
        alert(`Item copied to "${targetClock.name}".`);
        if (broadcastClockIdsEqual(selectedClockId, targetClockId)) {
            await loadBroadcastClockData(selectedClockId);
        }
    } catch (error) {
        console.error('[BC] Copy clock item failed', error);
        alert(error?.message || 'Clock item could not be copied.');
    }
}

function renderBroadcastClockFileList(filterValue) {
    const list = document.getElementById('bc-file-list');
    const filePathInput = document.getElementById(bcFilePickerTargetInputId || 'bc-item-file-path');
    if (!list) {
        return;
    }

    const normalizedFilter = String(filterValue || '').trim().toLowerCase();
    const files = bcAvailableFiles.filter((file) => file.toLowerCase().includes(normalizedFilter));
    list.innerHTML = '';

    if (!files.length) {
        list.innerHTML = '<div class="bc-simple-row"><span class="bc-card-meta">No MP3 files found.</span></div>';
        return;
    }

    files.forEach((file) => {
        const row = document.createElement('div');
        row.className = 'bc-simple-row bc-file-item';
        row.dataset.fileName = file.toLowerCase();
        if (filePathInput && filePathInput.value === file) {
            row.classList.add('is-selected');
        }
        row.innerHTML = `
            <div class="bc-card-main">
                <div>
                    <span class="bc-card-title">${escapeHtml(file.split('/').pop() || file)}</span>
                    <span class="bc-card-meta">${escapeHtml(file)}</span>
                </div>
            </div>
        `;
        row.addEventListener('click', () => {
            if (filePathInput) {
                filePathInput.value = file;
            }
            closeBroadcastClockFileOverlay();
        });
        row.addEventListener('dblclick', () => {
            if (filePathInput) {
                filePathInput.value = file;
            }
            closeBroadcastClockFileOverlay();
        });
        list.appendChild(row);
    });

    filterBroadcastClockFileList(filterValue);
}

function filterBroadcastClockFileList(searchTerm) {
    const items = document.querySelectorAll('#bc-file-list .bc-file-item');
    const normalized = String(searchTerm || '').trim().toLowerCase();
    if (!normalized) {
        items.forEach((item) => item.classList.remove('hidden'));
        return;
    }

    items.forEach((item) => {
        const fileName = item.dataset.fileName || item.textContent.toLowerCase();
        item.classList.toggle('hidden', !fileName.includes(normalized));
    });
}

async function saveBroadcastOption(action, group, value, oldValue) {
    await fetch('broadcast-clock-option.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, group, value, old_value: oldValue })
    });
}

async function copyBroadcastClock() {
    const nameInput = document.getElementById('bc-copy-name');
    const hourSelect = document.getElementById('bc-copy-hour');
    const dateInput = document.getElementById('bc-copy-date');
    if (!nameInput || !hourSelect || !dateInput) {
        return;
    }
    if (!bcCopySourceClockId) {
        alert('Please select a broadcast clock first.');
        return;
    }

    const name = nameInput.value.trim();
    if (!name) {
        alert('Please enter a clock name.');
        nameInput.focus();
        return;
    }

    const response = await fetch('broadcast-clock-clock.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            action: 'copy',
            source_id: bcCopySourceClockId,
            name,
            hour: normalizeClockHour(hourSelect.value),
            date: dateInput.value
        })
    });

    let data = null;
    try {
        data = await response.json();
    } catch (error) {
        data = null;
    }

    if (!response.ok) {
        alert((data && data.error) ? data.error : 'Broadcast clock could not be copied.');
        return;
    }

    closeBroadcastClockCopyOverlay();
    selectedClockId = data.id || selectedClockId;
    bcEditingClockId = selectedClockId;
    await loadBroadcastClockData(selectedClockId);
    loadClockIntoForm(selectedClockId);
}

async function saveBroadcastClock() {
    const nameInput = document.getElementById('bc-clock-name');
    const hourSelect = document.getElementById('bc-clock-hour');
    const dateInput = document.getElementById('bc-clock-date');
    const typeSelect = document.getElementById('bc-clock-type');
    const standardCheckbox = document.getElementById('bc-clock-standard');
    const jingleBetweenMusicCheckbox = document.getElementById('bc-clock-jingle-between-music');
    const startAtTotpCheckbox = document.getElementById('bc-clock-start-at-totp');

    if (!nameInput || !hourSelect || !dateInput || !typeSelect || !standardCheckbox || !jingleBetweenMusicCheckbox || !startAtTotpCheckbox) {
        return;
    }

    const name = nameInput.value.trim();
    if (!name) {
        alert('Please enter a clock name.');
        return;
    }

    const targetClockId = bcEditingClockId || null;

    const response = await fetch('broadcast-clock-clock.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            action: 'save',
            id: targetClockId,
            name,
            hour: normalizeClockHour(hourSelect.value),
            type: typeSelect.value,
            date: dateInput.value,
            is_standard: standardCheckbox.checked,
            jingle_between_music: jingleBetweenMusicCheckbox.checked,
            start_at_totp: startAtTotpCheckbox.checked
        })
    });

    let data = null;
    try {
        data = await response.json();
    } catch (error) {
        data = null;
    }

    if (!response.ok) {
        alert((data && data.error) ? data.error : 'Broadcast clock could not be saved.');
        return;
    }

    const savedClockId = data.id || selectedClockId;
    if (selectedClockId && broadcastClockIdsEqual(selectedClockId, savedClockId)) {
        const prepared = await prepareBcStateItemsForPersist({ requireValidForm: false });
        if (prepared.ok && (prepared.synced || bcState.items.length)) {
            await saveBroadcastClockItems({
                reload: false,
                clockId: savedClockId,
                skipFormSync: true
            });
        }
    }

    selectedClockId = savedClockId;
    clearBroadcastClockForm();
    await loadBroadcastClockData(selectedClockId);
}

async function deleteBroadcastClock(clockId) {
    await fetch('broadcast-clock-clock.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', id: clockId })
    });
}

function snapshotBcStateClockItemsDeep() {
    try {
        return structuredClone(bcState.items);
    } catch (e) {
        return JSON.parse(JSON.stringify(bcState.items || []));
    }
}

function isBroadcastClockItemEditorActive() {
    if (bcEditingItemIndex !== null) {
        return true;
    }
    const minuteInput = document.getElementById('bc-item-minute');
    const nameInput = document.getElementById('bc-item-name');
    if (!minuteInput || !nameInput) {
        return false;
    }
    const minuteRaw = minuteInput.value;
    const hasMinute = minuteRaw !== '' && Number.isInteger(Number(minuteRaw));
    const hasName = nameInput.value.trim() !== '';
    return hasMinute || hasName;
}

function applyAssembledBroadcastClockItemToBcState(item) {
    const normalized = normalizeBroadcastClockItem(item);
    if (bcEditingItemIndex !== null && bcEditingItemIndex >= 0 && bcEditingItemIndex < bcState.items.length) {
        bcState.items.splice(bcEditingItemIndex, 1, normalized);
    } else {
        bcState.items.push(normalized);
    }
    bcState.items = sortBroadcastClockItemsForPersist(bcState.items).map((row, index) => ({
        ...row,
        sort_order: index
    }));
    const newIdx = findBcClockItemIndexByIdentity(
        normalized.minute,
        normalized.item_name,
        normalized.element_type
    );
    if (newIdx !== -1) {
        bcEditingItemIndex = newIdx;
        bcSelectedItemIndex = newIdx;
        bcCurrentItemDraft = normalizeBroadcastClockItem(bcState.items[newIdx]);
    } else {
        bcCurrentItemDraft = normalized;
    }
}

async function syncOpenBroadcastClockItemFormToBcStateBeforePersist(options = {}) {
    if (!isBroadcastClockItemEditorActive()) {
        return { hadOpenForm: false, ok: true, synced: false, message: '' };
    }
    const assembled = assembleBroadcastClockItemFromMainFormForPersist();
    if (!assembled.ok) {
        const requireValid = options.requireValid !== false;
        return {
            hadOpenForm: true,
            ok: !requireValid,
            synced: false,
            message: assembled.message
        };
    }
    applyAssembledBroadcastClockItemToBcState(assembled.item);
    return { hadOpenForm: true, ok: true, synced: true, message: '' };
}

async function prepareBcStateItemsForPersist(options = {}) {
    const sync = await syncOpenBroadcastClockItemFormToBcStateBeforePersist({
        requireValid: options.requireValidForm !== false
    });
    if (!sync.ok) {
        return { ok: false, synced: false, message: sync.message };
    }
    bcState.items = sortBroadcastClockItemsForPersist(bcState.items).map((row, index) => ({
        ...row,
        sort_order: index
    }));
    return { ok: true, synced: sync.synced, message: '' };
}

async function saveBroadcastClockItems(opts = {}) {
    const clockId = opts.clockId || getBroadcastClockItemsTargetId();
    if (!clockId) {
        return false;
    }

    const task = async () => {
        if (!opts.skipFormSync) {
            const prepared = await prepareBcStateItemsForPersist({ requireValidForm: false });
            if (!prepared.ok) {
                alert(prepared.message || 'Open changes could not be saved.');
                return false;
            }
        } else {
            bcState.items = sortBroadcastClockItemsForPersist(bcState.items).map((row, index) => ({
                ...row,
                sort_order: index
            }));
        }

        const reload = opts.reload !== false;
        const itemsSnapshot = snapshotBcStateClockItemsDeep();
        try {
            await persistBroadcastClockItemsForClock(clockId, bcState.items);
            if (reload) {
                await loadBroadcastClockData(clockId, { preserveEditorSelection: true });
            }
            return true;
        } catch (error) {
            console.error('[BC] Saving clock items failed', error);
            bcState.items = itemsSnapshot;
            alert(error?.message || 'Clock elements could not be saved (network or server error).');
            return false;
        }
    };

    const run = bcItemsSaveQueue.then(task, task);
    bcItemsSaveQueue = run.catch(() => {});
    return run;
}

/** Builds same payload as "Save Clock Item" without persisting or closing form. */
function assembleBroadcastClockItemFromMainFormForPersist() {
    const minuteInput = document.getElementById('bc-item-minute');
    const nameInput = document.getElementById('bc-item-name');
    const elementSelect = document.getElementById('bc-item-element');
    const filePathInput = document.getElementById('bc-item-file-path');
    const speedSelect = document.getElementById('bc-item-speed');
    const typeSelect = document.getElementById('bc-item-type');
    const categorySelect = document.getElementById('bc-item-category');
    const aiPromptInput = document.getElementById('bc-item-ai-prompt');
    const aiPromptResultInput = document.getElementById('bc-item-ai-prompt-result');
    const aiVoiceIdInput = document.getElementById('bc-item-ai-voice-id');
    const aiFilenameInput = document.getElementById('bc-item-ai-filename');
    const contentScriptInput = document.getElementById('bc-item-content-script');
    const contentVoiceIdInput = document.getElementById('bc-item-content-voice-id');
    const contentFilenameInput = document.getElementById('bc-item-content-filename');
    if (
        !minuteInput || !nameInput || !elementSelect || !filePathInput || !speedSelect || !typeSelect || !categorySelect
        || !aiPromptInput || !aiPromptResultInput || !aiVoiceIdInput || !aiFilenameInput
        || !contentScriptInput || !contentVoiceIdInput || !contentFilenameInput
    ) {
        return { ok: false, message: 'Clock form is not ready.', item: null };
    }

    const minute = Number(minuteInput.value);
    if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
        return { ok: false, message: 'Minute must be an integer between 0 and 59.', item: null };
    }

    const elementType = elementSelect.value;
    const baseItem = bcEditingItemIndex !== null ? { ...bcState.items[bcEditingItemIndex] } : getDefaultBroadcastClockItem();
    const item = {
        ...normalizeBroadcastClockItem(baseItem),
        minute,
        item_name: nameInput.value.trim(),
        element_type: elementType,
        file_path: filePathInput.value.trim(),
        ai_prompt: aiPromptInput.value,
        ai_prompt_result: aiPromptResultInput.value,
        ai_prompt_provider: getAiPromptProviderRadioValue('bc-item-ai-provider'),
        content_script: contentScriptInput.value,
        voice_id: elementType === 'AI Content'
            ? aiVoiceIdInput.value.trim()
            : elementType === 'Content'
                ? contentVoiceIdInput.value.trim()
                : '',
        output_filename: elementType === 'AI Content'
            ? aiFilenameInput.value.trim()
            : elementType === 'Content'
                ? contentFilenameInput.value.trim()
                : '',
        create_ai_content_automatically: elementType === 'AI Content'
            ? (document.getElementById('bc-item-auto-create-ai-ai')?.checked ? '1' : '0')
            : elementType === 'Content'
                ? (document.getElementById('bc-item-auto-create-ai-co')?.checked ? '1' : '0')
                : '0'
    };

    if (elementType === 'AI Content') {
        item.tts_speed = getMainItemTtsSpeedRadioFloat('bc-item-ai-tts-speed');
        item.ai_scrape_url_1 = (document.getElementById('bc-item-ai-scrape-url-1')?.value || '').trim();
        item.ai_scrape_text_1 = document.getElementById('bc-item-ai-scrape-text-1')?.value ?? '';
        item.ai_scrape_url_2 = (document.getElementById('bc-item-ai-scrape-url-2')?.value || '').trim();
        item.ai_scrape_text_2 = document.getElementById('bc-item-ai-scrape-text-2')?.value ?? '';
        item.ai_scrape_url_3 = (document.getElementById('bc-item-ai-scrape-url-3')?.value || '').trim();
        item.ai_scrape_text_3 = document.getElementById('bc-item-ai-scrape-text-3')?.value ?? '';
    } else if (elementType === 'Content') {
        item.tts_speed = getMainItemTtsSpeedRadioFloat('bc-item-content-tts-speed');
    }

    if (elementType === 'File' && !item.file_path) {
        return { ok: false, message: 'Please select an MP3 file.', item: null };
    }

    if (elementType === 'Music') {
        item.music_speed = speedSelect.value || getDefaultOptionValue('music_speed');
        item.music_type = typeSelect.value || getDefaultOptionValue('music_type');
        item.music_category = categorySelect.value || getDefaultOptionValue('music_category');
    } else if (elementType === 'Jingle') {
        item.jingles_speed = speedSelect.value || getDefaultOptionValue('jingles_speed');
        item.jingles_type = item.jingles_type || getDefaultOptionValue('jingles_type');
    } else if (elementType === 'Combination Element') {
        item.combination_config = normalizeCombinationConfig(
            mergeCombinationConfigWithOpenSubItemEditor(resolveCombinationConfigForEditing())
        );
        if (!item.combination_config.items.length) {
            return { ok: false, message: 'Please add at least one combination item.', item: null };
        }
    }

    return { ok: true, message: '', item };
}

function findBcClockItemIndexByIdentity(minute, itemName, elementType) {
    const m = Number(minute);
    const nm = String(itemName ?? '').trim();
    const et = String(elementType ?? '').trim();
    return bcState.items.findIndex((row) =>
        Number(row?.minute) === m
        && String(row?.item_name || '').trim() === nm
        && String(row?.element_type || '').trim() === et
    );
}

/** Saves current form content without closing editor (e.g. after scrape/prompt). */
async function persistCurrentEditingBroadcastClockItemSilent() {
    if (!selectedClockId) {
        return false;
    }
    const assembled = assembleBroadcastClockItemFromMainFormForPersist();
    if (!assembled.ok) {
        alert(`Could not save draft:\n${assembled.message}`);
        return false;
    }

    const backupItems = snapshotBcStateClockItemsDeep();
    const backupEditIdx = bcEditingItemIndex;
    const backupSelIdx = bcSelectedItemIndex;

    applyAssembledBroadcastClockItemToBcState(assembled.item);

    const ok = await saveBroadcastClockItems({ reload: false, skipFormSync: true });
    if (!ok) {
        bcState.items = backupItems;
        bcEditingItemIndex = backupEditIdx;
        bcSelectedItemIndex = backupSelIdx;
        return false;
    }

    renderBroadcastClockItems();
    return true;
}

async function saveBroadcastClockItemFromForm() {
    const targetClockId = getBroadcastClockItemsTargetId();
    if (!targetClockId) {
        alert('Please select a broadcast clock first.');
        return;
    }

    pinBroadcastClockItemsEditingId(targetClockId);

    const assembled = assembleBroadcastClockItemFromMainFormForPersist();
    if (!assembled.ok) {
        alert(assembled.message);
        return;
    }

    applyAssembledBroadcastClockItemToBcState(assembled.item);
    const saved = await saveBroadcastClockItems({
        clockId: targetClockId,
        reload: true,
        skipFormSync: true
    });
    if (!saved) {
        alert('Clock element could not be saved to the database (network or server error).');
        return;
    }
    bcCurrentItemDraft = null;
    clearBroadcastClockItemForm();
}

function clearAllCombinationPlaybackTimers() {
    [
        broadcastPlayer.activeEntry,
        broadcastPlayer.overlappingEntry,
        broadcastPlayer.preloadedEntry,
        broadcastPlayer.bufferedEntry,
        broadcastPlayer.backgroundBedEntry
    ].forEach((entry) => {
        if (entry) {
            clearCombinationTimers(entry);
        }
    });
}

function updateCombinationTestButton() {
    const testBtn = document.getElementById('bc-item-test');
    if (!testBtn) {
        return;
    }

    const elementType = normalizeClockElementType(document.getElementById('bc-item-element')?.value || '');
    const isCombination = elementType === 'Combination Element';
    testBtn.classList.toggle('bc-hidden', !isCombination);
    if (!isCombination) {
        testBtn.textContent = 'Test';
        testBtn.classList.remove('scan-btn-stop');
        testBtn.disabled = false;
        return;
    }

    if (broadcastPlayer.combinationTest?.active) {
        testBtn.textContent = 'Stop Test';
        testBtn.classList.add('scan-btn-stop');
    } else {
        testBtn.textContent = 'Test';
        testBtn.classList.remove('scan-btn-stop');
    }
    testBtn.disabled = false;
}

async function interruptPlaybackForCombinationTest() {
    clearAllCombinationPlaybackTimers();
    if (broadcastPlayer.running) {
        stopBroadcastClockPlayback();
    }
    clearPendingTotpRestart();
    clearBroadcastRuntimeState(true);
    broadcastPlayer.combinationTest = null;
    broadcastPlayer.transitionInProgress = false;

    for (let channelIndex = 0; channelIndex < 7; channelIndex += 1) {
        stopFade(channelIndex);
    }

    await resetMixerForTopOfHour();
}

async function maybeFinishCombinationTestPlayback() {
    const combinationTest = broadcastPlayer.combinationTest;
    if (!combinationTest?.active) {
        return;
    }
    if (hasOverlappingForegroundPlayback()) {
        return;
    }
    if (broadcastPlayer.preloadedEntry || broadcastPlayer.bufferedEntry) {
        return;
    }
    if (combinationSequencePlanHasPendingItems()) {
        return;
    }
    if (!hasCombinationSequencePlan() && broadcastPlayer.queue.length > 0) {
        return;
    }
    if (broadcastPlayer.transitionInProgress) {
        return;
    }

    const activeEntry = broadcastPlayer.activeEntry;
    if (!activeEntry) {
        await stopCombinationElementTest();
        return;
    }

    if (activeEntry.spec?.combination?.isMusicBed) {
        const handledBed = await handleCombinationMusicBedPlaybackFlow();
        if (!handledBed && !channelPlaybackHasFinished(activeEntry.channelIndex)) {
            return;
        }
    }

    if (
        activeEntry.spec?.combination
        && !channelPlaybackHasFinished(activeEntry.channelIndex)
        && (channelIsActivelyPlaying(activeEntry.channelIndex) || channelHasStartedPlayback(activeEntry.channelIndex))
    ) {
        return;
    }

    if (!activeEntry.spec?.combination || channelPlaybackHasFinished(activeEntry.channelIndex)) {
        await stopCombinationElementTest();
    }
}

async function stopCombinationElementTest() {
    if (!broadcastPlayer.combinationTest?.active && !broadcastPlayer.running) {
        updateCombinationTestButton();
        return;
    }

    broadcastPlayer.combinationTest = null;
    stopBroadcastClockPlayback();
    clearAllCombinationPlaybackTimers();
    clearBroadcastRuntimeState(true);
    broadcastPlayer.transitionInProgress = false;

    for (let channelIndex = 0; channelIndex < 7; channelIndex += 1) {
        stopFade(channelIndex);
    }

    await resetMixerForTopOfHour();
    updateCombinationTestButton();
}

function resolveCombinationParentItemForTest() {
    let parent = null;
    if (bcEditingItemIndex !== null && bcState.items[bcEditingItemIndex]) {
        const row = normalizeBroadcastClockItem(bcState.items[bcEditingItemIndex]);
        if (normalizeClockElementType(row.element_type) === 'Combination Element') {
            parent = row;
        }
    }
    if (!parent) {
        const found = bcState.items.find(
            (row) => normalizeClockElementType(row.element_type) === 'Combination Element'
        );
        parent = found ? normalizeBroadcastClockItem(found) : null;
    }
    if (!parent) {
        return null;
    }

    const minuteInput = document.getElementById('bc-item-minute');
    const nameInput = document.getElementById('bc-item-name');
    const elementSelect = document.getElementById('bc-item-element');
    if (elementSelect && normalizeClockElementType(elementSelect.value) === 'Combination Element') {
        if (minuteInput && minuteInput.value !== '') {
            const minute = Number(minuteInput.value);
            if (Number.isInteger(minute) && minute >= 0 && minute <= 59) {
                parent.minute = minute;
            }
        }
        if (nameInput) {
            parent.item_name = nameInput.value.trim();
        }
    }

    parent.combination_config = mergeCombinationConfigWithOpenSubItemEditor(parent.combination_config);
    return normalizeBroadcastClockItem(parent);
}

async function persistCombinationParentItemSilent(parentItem) {
    if (!selectedClockId || !parentItem) {
        return false;
    }

    let targetIdx = bcEditingItemIndex;
    if (
        targetIdx === null
        || !bcState.items[targetIdx]
        || normalizeClockElementType(bcState.items[targetIdx].element_type) !== 'Combination Element'
    ) {
        targetIdx = bcState.items.findIndex(
            (row) => normalizeClockElementType(row.element_type) === 'Combination Element'
        );
    }
    if (targetIdx === null || targetIdx < 0) {
        return false;
    }

    const normalized = normalizeBroadcastClockItem({ ...bcState.items[targetIdx], ...parentItem });
    const backupItems = snapshotBcStateClockItemsDeep();
    const backupEditIdx = bcEditingItemIndex;
    const backupSelIdx = bcSelectedItemIndex;
    const backupComboIdx = bcCombinationEditingIndex;

    bcState.items.splice(targetIdx, 1, normalized);
    bcState.items.sort((a, b) => (Number(a.minute) || 0) - (Number(b.minute) || 0));

    const newIdx = findBcClockItemIndexByIdentity(
        normalized.minute,
        normalized.item_name,
        normalized.element_type
    );
    if (newIdx !== -1) {
        bcEditingItemIndex = newIdx;
        bcSelectedItemIndex = newIdx;
    }

    const ok = await saveBroadcastClockItems({ reload: false });
    if (!ok) {
        bcState.items = backupItems;
        bcEditingItemIndex = backupEditIdx;
        bcSelectedItemIndex = backupSelIdx;
        bcCombinationEditingIndex = backupComboIdx;
        return false;
    }

    const syncedIdx = newIdx !== -1 ? newIdx : targetIdx;
    bcCurrentItemDraft = normalizeBroadcastClockItem(bcState.items[syncedIdx]);
    renderBroadcastClockItems();
    return true;
}

async function preloadCombinationTestStartEntry(plannedQueue) {
    if (!plannedQueue?.length) {
        return null;
    }
    const entry = plannedQueue[0];
    const spec = await createPlaybackSpecFromClockItem(entry);
    if (!spec) {
        return null;
    }
    const loaded = await preloadPlaybackSpecWithFileFallback(spec, preloadBroadcastEntry);
    if (!loaded) {
        return null;
    }
    return { spec, loaded, offset: 0, entry };
}

async function startCombinationElementTest() {
    if (!selectedClockId) {
        alert('Please select a broadcast clock first.');
        return;
    }

    const selectedCombinationConfigIndex = bcCombinationEditingIndex;

    let parentItem = resolveCombinationParentItemForTest();
    if (!parentItem) {
        alert('Test is only available for combination elements.');
        return;
    }

    if (!parentItem.combination_config.items.length) {
        alert('Please add at least one combination item.');
        return;
    }

    await persistCombinationParentItemSilent(parentItem);
    parentItem = resolveCombinationParentItemForTest();
    if (!parentItem) {
        alert('Combination element could not be loaded for test.');
        return;
    }

    await ensureBroadcastClockFileIndexLoaded();

    await interruptPlaybackForCombinationTest();

    parentItem.__queueType = 'scheduled';
    const combinationEntries = buildCombinationQueueEntries(parentItem);
    if (!combinationEntries.length) {
        alert('This combination has no playable items (AI/Content entries are excluded from the mixer).');
        return;
    }

    const startPlayableIndex = resolveCombinationTestStartPlayableIndex(
        parentItem.combination_config.items,
        selectedCombinationConfigIndex
    );
    const entriesFromStart = combinationEntries.slice(startPlayableIndex);
    if (!entriesFromStart.length) {
        alert('No playable combination items from the selected start position.');
        return;
    }

    const combinationKey =
        entriesFromStart[0]?.combination_key
        || `${parentItem?.minute ?? 'x'}-${parentItem?.item_name || 'combination'}-${Date.now()}`;
    const plannedQueue = buildCombinationPlanQueueEntries(entriesFromStart, combinationKey);
    const startEntry = plannedQueue[0];

    broadcastPlayer.combinationTest = {
        active: true,
        combinationKey: combinationKey,
        startPlayableIndex: startPlayableIndex,
        plannedQueue: plannedQueue,
        nextPlanIndex: 0
    };

    broadcastPlayer.running = true;
    broadcastPlayer.paused = false;
    maybeApplyAutomatedBroadcastFullMixerPower();

    // Important: preload only AFTER clearBroadcastRuntimeState — otherwise start file is unloaded.
    clearBroadcastRuntimeState(true);

    broadcastPlayer.clockId = selectedClockId || null;
    const now = getCurrentSystemDate();
    broadcastPlayer.lastObservedTimeMs = now.getTime();
    broadcastPlayer.lastObservedHourToken = getBroadcastHourToken(now);

    const preloadResult = await preloadCombinationTestStartEntry(plannedQueue);
    if (!preloadResult) {
        broadcastPlayer.combinationTest = null;
        broadcastPlayer.running = false;
        clearBroadcastRuntimeState(true);
        alert('Combination test could not be started (channel preload failed).');
        updateCombinationTestButton();
        return;
    }

    broadcastPlayer.combinationTest.combinationKey =
        preloadResult.spec?.combination?.key || startEntry?.combination_key || '';

    await startPreloadedBroadcastEntry();

    if (broadcastPlayer.intervalId) {
        clearInterval(broadcastPlayer.intervalId);
    }
    broadcastPlayer.intervalId = window.setInterval(() => {
        tickBroadcastClockPlayback().catch((error) => {
            console.error('Combination test tick error:', error);
        });
    }, 250);

    updateCombinationTestButton();
    logBroadcastCombination('combinationTestStarted', {
        version: 'bc127',
        parentName: parentItem.item_name || '',
        itemCount: combinationEntries.length,
        startPlayableIndex: startPlayableIndex,
        startItemName: startEntry?.item_name || startEntry?.element_type || '',
        startElementType: startEntry?.element_type || '',
        selectedConfigIndex: selectedCombinationConfigIndex,
        planLength: broadcastPlayer.combinationTest.plannedQueue.length,
        planOrder: broadcastPlayer.combinationTest.plannedQueue
            .map((q, i) => `${i}:${q.item_name || q.element_type}${q.combination_is_music_bed ? ':bed' : ''}`)
            .join(' → ')
    });
}

async function toggleCombinationElementTest() {
    if (broadcastPlayer.combinationTest?.active) {
        await stopCombinationElementTest();
        return;
    }
    await startCombinationElementTest();
}

// Compute current volume in dB from analyser
async function testBroadcastClockItemNow() {
    if (!selectedClockId) {
        alert('Please select a broadcast clock first.');
        return;
    }

    const elementType = normalizeClockElementType(document.getElementById('bc-item-element')?.value || '');
    if (elementType === 'Combination Element') {
        await toggleCombinationElementTest();
        return;
    }

    const minuteInput = document.getElementById('bc-item-minute');
    if (!minuteInput) {
        return;
    }

    const now = getCurrentSystemDate();
    minuteInput.value = String(now.getMinutes());
    await saveBroadcastClockItemFromForm();

    closeBcListOverlay();
    closeBroadcastClockFileOverlay();
    closeBroadcastClockCopyOverlay();
    closeBroadcastClockEditor();
}

function computeDbFromAnalyser(analyser) {
    if (!analyser) {
        return -60;
    }

    try {
        if (!Number.isFinite(analyser.frequencyBinCount) || analyser.frequencyBinCount <= 0) {
            return -60;
        }

        const frequencyData = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(frequencyData);

        let sum = 0;
        for (let i = 0; i < frequencyData.length; i++) {
            sum += frequencyData[i];
        }
        const avgAmplitude = frequencyData.length > 0 ? (sum / frequencyData.length) : 0;
        const level = (avgAmplitude / 255) * 100;

        const timeData = new Uint8Array(analyser.fftSize);
        analyser.getByteTimeDomainData(timeData);
        let rmsSum = 0;
        for (let i = 0; i < timeData.length; i++) {
            const sample = (timeData[i] - 128) / 128;
            rmsSum += sample * sample;
        }
        const rms = timeData.length > 0 ? Math.sqrt(rmsSum / timeData.length) : 0;
        const rmsLevel = rms * 100;

        const finalLevel = Math.max(level, rmsLevel * 0.8);
        const normalized = Math.min(1, Math.max(0, finalLevel / 100));
        const dbValue = normalized > 0.00001 ? (20 * Math.log10(normalized)) : -60;
        const clamped = Math.max(-60, dbValue);
        return Number.isFinite(clamped) ? clamped : -60;
    } catch (e) {
        return -60;
    }
}

function normalizeDbValue(value) {
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num)) {
        return -60;
    }
    // Kalibrierung: -9.5 dB entspricht 0 dB Anzeige
    const calibrated = num + 9.5;
    return Math.round(calibrated * 100) / 100;
}

function toFadeDisplayDb(value) {
    return normalizeDbValue(value);
}

function roundDbValue(value) {
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num)) {
        return -60;
    }
    return Math.round(num * 100) / 100;
}

function getDbTargets() {
    const targets = [];
    for (let i = 10; i >= 0; i--) {
        targets.push(i);
    }
    return targets;
}

function getAnalysisWindowFrames(frames, minTimeFromEnd, maxTimeFromEnd) {
    return frames.filter((frame) => frame.timeFromEnd >= minTimeFromEnd && frame.timeFromEnd <= maxTimeFromEnd);
}

function averageFrameValue(frames, key, fallback = 0) {
    const values = frames.map((frame) => Number(frame[key])).filter((value) => Number.isFinite(value));
    if (!values.length) {
        return fallback;
    }
    return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function maxFrameValue(frames, key, fallback = 0) {
    const values = frames.map((frame) => Number(frame[key])).filter((value) => Number.isFinite(value));
    if (!values.length) {
        return fallback;
    }
    return Math.max(...values);
}

function countTransientEvents(frames) {
    let count = 0;
    let previousWasTransient = false;
    frames.forEach((frame) => {
        if (frame.transient && !previousWasTransient) {
            count += 1;
        }
        previousWasTransient = Boolean(frame.transient);
    });
    return count;
}

function computeTrailingSilenceDuration(frames, lowThresholdDb = -44, highThresholdDb = -38) {
    let duration = 0;
    let silenceActive = false;
    for (const frame of frames) {
        const db = Number(frame.db);
        if (!Number.isFinite(db)) {
            continue;
        }
        if (!silenceActive && db <= lowThresholdDb) {
            silenceActive = true;
        } else if (silenceActive && db >= highThresholdDb) {
            silenceActive = false;
            duration = 0;
        }
        duration = silenceActive ? duration + (Number(frame.deltaSec) || 0) : 0;
    }
    return duration;
}

function computeRegressionStats(frames) {
    const points = frames
        .filter((frame) => Number.isFinite(frame.db))
        .map((frame) => ({ x: 10 - frame.timeFromEnd, y: frame.db }));
    if (points.length < 3) {
        return { slope: 0, r2: 0 };
    }

    const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
    const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
    let numerator = 0;
    let denominator = 0;
    for (const point of points) {
        const dx = point.x - meanX;
        const dy = point.y - meanY;
        numerator += dx * dy;
        denominator += dx * dx;
    }
    const slope = denominator !== 0 ? numerator / denominator : 0;
    const intercept = meanY - slope * meanX;
    let ssTot = 0;
    let ssRes = 0;
    for (const point of points) {
        const predicted = intercept + slope * point.x;
        ssTot += Math.pow(point.y - meanY, 2);
        ssRes += Math.pow(point.y - predicted, 2);
    }
    return {
        slope,
        r2: ssTot > 0 ? 1 - (ssRes / ssTot) : 0
    };
}

function computeBeatConfidence(frames) {
    const transientTimes = frames.filter((frame) => frame.transient).map((frame) => 10 - frame.timeFromEnd);
    if (transientTimes.length < 3) {
        return 0;
    }
    const intervals = [];
    for (let index = 1; index < transientTimes.length; index += 1) {
        intervals.push(transientTimes[index] - transientTimes[index - 1]);
    }
    const avgInterval = intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
    if (!Number.isFinite(avgInterval) || avgInterval <= 0) {
        return 0;
    }
    const variance = intervals.reduce((sum, value) => {
        const diff = value - avgInterval;
        return sum + diff * diff;
    }, 0) / intervals.length;
    return Math.max(0, Math.min(1, 1 - (Math.sqrt(variance) / Math.max(avgInterval, 0.001))));
}

function detectQuietStableTailEnding(metrics, orderedFrames) {
    const midTailFrames = getAnalysisWindowFrames(orderedFrames, 2.5, 5);
    const preMidTailFrames = getAnalysisWindowFrames(orderedFrames, 5, 8);
    if (midTailFrames.length < 2 || preMidTailFrames.length < 2) {
        return false;
    }

    const { dropLastSecond, earlyDb, finalDb, endDb } = metrics;
    const midTailDb = averageFrameValue(midTailFrames, 'db', endDb);
    const preMidTailDb = averageFrameValue(preMidTailFrames, 'db', earlyDb);
    const dropPreToMidTail = preMidTailDb - midTailDb;
    const dropMidTailToFinal = midTailDb - finalDb;
    const totalDrop = earlyDb - finalDb;
    if (totalDrop < 10) {
        return false;
    }

    const midTailRegression = computeRegressionStats(midTailFrames);
    const quietMidTail = toFadeDisplayDb(midTailDb) <= -16;
    const stableMidTail =
        dropPreToMidTail <= 6
        && midTailRegression.slope >= -2.2;
    const terminalHeavyDrop =
        dropMidTailToFinal >= Math.max(10, totalDrop * 0.5);
    const suddenFinish = dropLastSecond >= 6;

    return quietMidTail && stableMidTail && terminalHeavyDrop && suddenFinish;
}

function detectLoudStableTailEnding(metrics, orderedFrames) {
    const plateauFrames = getAnalysisWindowFrames(orderedFrames, 3.5, 8.5);
    if (plateauFrames.length < 3) {
        return false;
    }

    const { dropLastSecond, finalDb, earlyDb } = metrics;
    const plateauDb = averageFrameValue(plateauFrames, 'db', earlyDb);
    const plateauRegression = computeRegressionStats(plateauFrames);
    const dropPlateauToFinal = plateauDb - finalDb;
    const totalDrop = earlyDb - finalDb;
    if (totalDrop < 10) {
        return false;
    }

    const nearFullPlateau = toFadeDisplayDb(plateauDb) >= -3.5;
    const stablePlateau =
        plateauRegression.slope >= -1.8
        && (plateauRegression.r2 <= 0.85 || Math.abs(plateauRegression.slope) <= 1.2);
    const lateFadeFrames = getAnalysisWindowFrames(orderedFrames, 0, 3);
    const lateFadeDb = averageFrameValue(lateFadeFrames, 'db', finalDb);
    const dropIntoFade = plateauDb - lateFadeDb;
    const concentratedLateFade =
        dropLastSecond >= 6
        || (dropPlateauToFinal >= 20 && dropIntoFade >= 8);

    return nearFullPlateau && stablePlateau && concentratedLateFade;
}

function detectStableTailForSlowCrossfade(metrics, orderedFrames) {
    return detectQuietStableTailEnding(metrics, orderedFrames)
        || detectLoudStableTailEnding(metrics, orderedFrames);
}

function buildDbBucketFrames(scanResult) {
    const frames = [];
    for (let second = 10; second >= 0; second -= 1) {
        const db = roundDbValue(scanResult[`db${second}`]);
        if (typeof db === 'number' && Number.isFinite(db)) {
            frames.push({ timeFromEnd: second, db, deltaSec: 1 });
        }
    }
    return frames.sort((left, right) => left.timeFromEnd - right.timeFromEnd);
}

function buildStableTailMetrics(orderedFrames) {
    const earlyDb = averageFrameValue(getAnalysisWindowFrames(orderedFrames, 6, 10), 'db', -24);
    const lateDb = averageFrameValue(getAnalysisWindowFrames(orderedFrames, 0.8, 2), 'db', earlyDb);
    const endDb = averageFrameValue(getAnalysisWindowFrames(orderedFrames, 0.15, 0.8), 'db', lateDb);
    const finalDb = averageFrameValue(getAnalysisWindowFrames(orderedFrames, 0, 0.15), 'db', endDb);
    return {
        dropLastSecond: lateDb - finalDb,
        earlyDb,
        finalDb,
        endDb
    };
}

function getDbBucketCurve(scanResult) {
    const values = [];
    for (let second = 10; second >= 0; second -= 1) {
        const raw = roundDbValue(scanResult[`db${second}`]);
        if (Number.isFinite(raw)) {
            values.push({ second, db: raw, displayDb: toFadeDisplayDb(raw) });
        }
    }
    return values;
}

function averageDbCurveValue(items, key = 'displayDb') {
    if (!items.length) {
        return -60;
    }
    return items.reduce((sum, item) => sum + item[key], 0) / items.length;
}

function stdDevDbCurveValue(items, key = 'displayDb') {
    if (items.length < 2) {
        return 0;
    }
    const mean = averageDbCurveValue(items, key);
    const variance = items.reduce((sum, item) => sum + Math.pow(item[key] - mean, 2), 0) / items.length;
    return Math.sqrt(variance);
}

function computeDbCurveRegression(items) {
    const points = items.map((item) => ({ x: 10 - item.second, y: item.displayDb }));
    if (points.length < 3) {
        return { slope: 0, r2: 0 };
    }

    const meanX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
    const meanY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
    let numerator = 0;
    let denominator = 0;
    for (const point of points) {
        const dx = point.x - meanX;
        const dy = point.y - meanY;
        numerator += dx * dy;
        denominator += dx * dx;
    }
    const slope = denominator !== 0 ? numerator / denominator : 0;
    const intercept = meanY - slope * meanX;
    let ssTot = 0;
    let ssRes = 0;
    for (const point of points) {
        const predicted = intercept + slope * point.x;
        ssTot += Math.pow(point.y - meanY, 2);
        ssRes += Math.pow(point.y - predicted, 2);
    }
    return {
        slope,
        r2: ssTot > 0 ? 1 - (ssRes / ssTot) : 0
    };
}

function getMaxStepDrop(values, minNewerSecond = 0) {
    let maxDrop = 0;
    let maxDropSecond = null;
    for (let i = 0; i < values.length - 1; i += 1) {
        const older = values[i];
        const newer = values[i + 1];
        if (newer.second < minNewerSecond) {
            continue;
        }
        const stepDrop = older.displayDb - newer.displayDb;
        if (stepDrop > maxDrop) {
            maxDrop = stepDrop;
            maxDropSecond = newer.second;
        }
    }
    return { maxDrop, maxDropSecond };
}

// After seemingly fast end: 1–2 s quiet tail (reverb) → crossfade "Fast" causes gaps.
function detectLingeringQuietTailFromDbCurve(values) {
    if (values.length < 7) {
        return false;
    }

    const displayDbAt = (second) => values.find((item) => item.second === second)?.displayDb;
    const db0 = displayDbAt(0);
    const db1 = displayDbAt(1);
    const db2 = displayDbAt(2);
    const db3 = displayDbAt(3);

    if (!Number.isFinite(db2) || !Number.isFinite(db3)) {
        return false;
    }

    const bodyItems = values.filter((item) => item.second >= 6 && item.second <= 9);
    const midItems = values.filter((item) => item.second >= 4 && item.second <= 6);
    const earlyTailItems = values.filter((item) => item.second >= 2 && item.second <= 4);
    const lateItems = values.filter((item) => item.second >= 0 && item.second <= 2);

    const bodyAvg = averageDbCurveValue(bodyItems);
    const midAvg = averageDbCurveValue(midItems);
    const earlyTailAvg = averageDbCurveValue(earlyTailItems);
    const lateAvg = averageDbCurveValue(lateItems);

    const mainEndingDrop = bodyAvg - midAvg;
    const quietTailDrop = earlyTailAvg - lateAvg;
    const tailStepDrop = db3 - (Number.isFinite(db1) ? db1 : db0);

    const mainEndingBeforeTail =
        mainEndingDrop >= 6
        && midAvg - earlyTailAvg >= 3
        && quietTailDrop <= Math.max(8, mainEndingDrop * 0.95);

    const audibleQuietTail =
        earlyTailAvg > -44
        && db2 > -42
        && db3 > -40;

    const gradualReverbTail =
        quietTailDrop >= 1.5
        && quietTailDrop <= 16
        && tailStepDrop >= 1
        && tailStepDrop <= 14;

    const stillAudibleNearEnd =
        (Number.isFinite(db1) && db1 > -48)
        || (Number.isFinite(db0) && db0 > -54 && db2 > -38);

    return (
        mainEndingBeforeTail
        && audibleQuietTail
        && gradualReverbTail
        && stillAudibleNearEnd
    );
}

function detectLingeringQuietTailFromDbBuckets(scanResult) {
    return detectLingeringQuietTailFromDbCurve(getDbBucketCurve(scanResult));
}

function getScanResultStoredDb(scanResult, second) {
    const raw = roundDbValue(scanResult[`db${second}`]);
    if (!Number.isFinite(raw)) {
        return null;
    }
    return normalizeDbValue(raw);
}

// Hard end-bucket rules (independent of curve analysis and indicator majority)
function classifyFadeFromTerminalDbRules(scanResult) {
    const db0 = getScanResultStoredDb(scanResult, 0);
    const db1 = getScanResultStoredDb(scanResult, 1);
    const db2 = getScanResultStoredDb(scanResult, 2);

    if (
        Number.isFinite(db0)
        && Number.isFinite(db1)
        && Number.isFinite(db2)
        && db0 < -34
        && db1 < -34
        && db2 < -34
    ) {
        return 'slowfadeout';
    }

    if (Number.isFinite(db0) && Number.isFinite(db1) && db0 < -30 && db1 < -28) {
        return 'slow';
    }

    return null;
}

// dB curve analysis (Liquidsoap dB thresholds + Essentia fade detection principle)
function classifyFadeFromDbBuckets(scanResult) {
    const values = getDbBucketCurve(scanResult);
    if (values.length < 6) {
        return 'fast';
    }

    const plateauItems = values.filter((item) => item.second >= 4);
    const fadeItems = values.filter((item) => item.second <= 6);
    const fadeCoreItems = values.filter((item) => item.second >= 2 && item.second <= 8);
    const tailItems = values.filter((item) => item.second >= 2 && item.second <= 5);
    const lateItems = values.filter((item) => item.second <= 3);
    const terminalItems = values.filter((item) => item.second <= 1);
    const preLast3Items = values.filter((item) => item.second === 3 || item.second === 4);
    const last3Items = values.filter((item) => item.second <= 2);

    const plateauAvg = averageDbCurveValue(plateauItems);
    const plateauStd = stdDevDbCurveValue(plateauItems);
    const lateAvg = averageDbCurveValue(lateItems);
    const terminalAvg = averageDbCurveValue(terminalItems);
    const tailAvg = averageDbCurveValue(tailItems);
    const dropTotal = plateauAvg - terminalAvg;

    const { maxDrop, maxDropSecond } = getMaxStepDrop(values, 0);
    const { maxDrop: maxCoreDrop } = getMaxStepDrop(fadeCoreItems, 2);

    const dropLast3 = averageDbCurveValue(preLast3Items) - averageDbCurveValue(last3Items);
    const concentratedEndDrop = dropTotal > 0 && (dropLast3 / dropTotal) >= 0.5;

    const fadeRegionRegression = computeDbCurveRegression(fadeItems);
    const fadeCoreStart = values.find((item) => item.second === 8);
    const fadeCoreEnd = values.find((item) => item.second === 2);
    const fadeCoreDrop = fadeCoreStart && fadeCoreEnd
        ? fadeCoreStart.displayDb - fadeCoreEnd.displayDb
        : 0;

    const db2 = values.find((item) => item.second === 2);
    const db1 = values.find((item) => item.second === 1);

    // Slow: quieter, stable tail before final drop (check before SlowFadeOut)
    const quietStableTail =
        tailAvg <= -16
        && stdDevDbCurveValue(tailItems) <= 3.5
        && dropTotal >= 10
        && (dropLast3 >= 8 || maxDrop >= 6);
    if (quietStableTail) {
        return 'slow';
    }

    if (detectLingeringQuietTailFromDbCurve(values)) {
        return 'slow';
    }

    // Abrupt: hard cut at still very high level, without prior gradual fade
    const stillVeryLoudBeforeCut =
        (db2 && db2.displayDb >= -5)
        || (db1 && db1.displayDb >= -7);
    const hardTerminalCut = maxDrop >= 12 && maxDropSecond <= 1;
    if (stillVeryLoudBeforeCut && hardTerminalCut && fadeCoreDrop < 5 && dropTotal >= 12) {
        return 'abrupt';
    }

    // Fast: loud/stable plateau, then break (Liquidsoap: no long crossfade needed)
    const stablePlateau = plateauStd <= 1.8 && plateauAvg >= -8;
    const loudFlatEnding = plateauAvg >= -4 && plateauStd <= 2.2;
    const kneeEnding = (maxDrop >= 4 && maxDropSecond <= 4) || concentratedEndDrop;
    if ((stablePlateau || loudFlatEnding) && kneeEnding && dropTotal >= 6) {
        return 'fast';
    }

    if (plateauStd <= 1.8 && (plateauAvg - lateAvg) >= 8 && maxDrop >= 4) {
        return 'fast';
    }

    // SlowFadeOut: even drop over several seconds (Essentia minLength ~3 s)
    const gradualLongFade =
        dropTotal >= 12
        && fadeRegionRegression.r2 >= 0.48
        && fadeRegionRegression.slope <= -1.1
        && maxCoreDrop <= 8
        && fadeCoreDrop >= 6
        && terminalAvg <= -26;
    if (gradualLongFade && !(loudFlatEnding && kneeEnding)) {
        return 'slowfadeout';
    }

    return 'fast';
}

const FADE_INDICATOR_VOTE_KEYS = [
    'spectral_flux_result',
    'transient_result',
    'silence_hysteresis_result',
    'high_frequency_result',
    'beat_confidence_result',
    'vocal_end_result'
];

function countIndicatorVotes(indicatorResults) {
    const counts = { fast: 0, slow: 0, abrupt: 0 };
    FADE_INDICATOR_VOTE_KEYS.forEach((key) => {
        const vote = indicatorResults?.[key];
        if (vote === 'fast' || vote === 'slow' || vote === 'abrupt') {
            counts[vote] += 1;
        }
    });
    return counts;
}

function applyIndicatorMajorityOverride(fadeAnalysis) {
    const indicatorResults = fadeAnalysis.indicatorResults || {};
    const votes = countIndicatorVotes(indicatorResults);

    if (fadeAnalysis.fade === 'slow' && votes.fast >= 4) {
        fadeAnalysis.fade = 'fast';
    }

    if (fadeAnalysis.fade === 'slowfadeout' && votes.fast >= 4) {
        fadeAnalysis.fade = 'fast';
        indicatorResults.slow_fade_out_result = 'fast';
    }

    fadeAnalysis.indicatorResults = indicatorResults;
    return fadeAnalysis;
}

function applyDbFadeCorrection(fadeAnalysis, scanResult) {
    fadeAnalysis.fade = classifyFadeFromDbBuckets(scanResult);
    if (!fadeAnalysis.indicatorResults) {
        fadeAnalysis.indicatorResults = {};
    }
    fadeAnalysis.indicatorResults.slow_fade_out_result =
        fadeAnalysis.fade === 'slowfadeout' ? 'slowfadeout' : 'fast';
    const corrected = applyIndicatorMajorityOverride(fadeAnalysis);
    if (
        (corrected.fade === 'fast' || corrected.fade === 'abrupt')
        && detectLingeringQuietTailFromDbBuckets(scanResult)
    ) {
        corrected.fade = 'slow';
        corrected.indicatorResults.lingering_quiet_tail = 'slow';
    }

    const terminalFade = classifyFadeFromTerminalDbRules(scanResult);
    if (terminalFade) {
        corrected.fade = terminalFade;
        corrected.indicatorResults.terminal_db_rule = terminalFade;
        if (terminalFade === 'slowfadeout') {
            corrected.indicatorResults.slow_fade_out_result = 'slowfadeout';
        }
    }

    return corrected;
}

function resolveFadeAnalysis(analysisFrames, scanResult) {
    const fadeAnalysis = determineFadeFromIndicators(analysisFrames);
    return applyDbFadeCorrection(fadeAnalysis, scanResult);
}

function detectGradualLongFadeOut(metrics, orderedFrames) {
    const {
        dropTotal,
        dropMidToEnd,
        earlyDb,
        lateDb,
        endDb,
        finalDb,
        longRegression,
        sustainedLoudEnding
    } = metrics;

    if (sustainedLoudEnding) {
        return false;
    }

    if (Array.isArray(orderedFrames) && detectStableTailForSlowCrossfade(metrics, orderedFrames)) {
        return false;
    }

    const gradualDecline =
        dropTotal >= 12
        && dropMidToEnd >= 6
        && endDb <= -18
        && finalDb <= -24;

    const longSmoothFade =
        longRegression.slope <= -1.0
        && longRegression.r2 >= 0.55;

    const notSuddenCutoff =
        (earlyDb - lateDb) >= 7
        || dropMidToEnd >= 7;

    const strongDbCurve =
        dropTotal >= 14
        && dropMidToEnd >= 8
        && endDb <= -20
        && finalDb <= -30
        && (earlyDb - lateDb) >= 8;

    return (gradualDecline && notSuddenCutoff && (longSmoothFade || strongDbCurve));
}

function isSuddenTerminalDrop(metrics) {
    const { dropLastSecond, dropMidToEnd, earlyDb, lateDb, fadeMidDb } = metrics;
    if (dropLastSecond < 8) {
        return false;
    }
    if (dropMidToEnd >= 7) {
        return false;
    }
    if ((earlyDb - lateDb) >= 8) {
        return false;
    }
    if ((earlyDb - fadeMidDb) >= 6 && dropMidToEnd < 5) {
        return true;
    }
    return (earlyDb - lateDb) < 6;
}

function determineFadeFromIndicators(frames) {
    if (!Array.isArray(frames) || frames.length < 8) {
        return {
            fade: 'fast',
            indicatorResults: {
                spectral_flux_result: 'fast',
                transient_result: 'fast',
                silence_hysteresis_result: 'fast',
                high_frequency_result: 'fast',
                beat_confidence_result: 'fast',
                vocal_end_result: 'fast',
                slow_fade_out_result: 'fast'
            }
        };
    }

    const orderedFrames = frames.slice().sort((left, right) => left.timeFromEnd - right.timeFromEnd);
    const middleFrames = getAnalysisWindowFrames(orderedFrames, 2, 6);
    const endFrames = getAnalysisWindowFrames(orderedFrames, 0.15, 0.8);
    const lateFrames = getAnalysisWindowFrames(orderedFrames, 0.8, 2);
    const finalFrames = getAnalysisWindowFrames(orderedFrames, 0, 0.15);
    const longFadeFrames = getAnalysisWindowFrames(orderedFrames, 0.25, 8.5);
    const deepFadeFrames = getAnalysisWindowFrames(orderedFrames, 2.5, 6.5);
    const regression = computeRegressionStats(orderedFrames);
    const longRegression = computeRegressionStats(longFadeFrames);
    const beatConfidence = computeBeatConfidence(orderedFrames);
    const trailingSilenceSec = computeTrailingSilenceDuration(orderedFrames);
    const earlyDb = averageFrameValue(getAnalysisWindowFrames(orderedFrames, 6, 10), 'db', -24);
    const fadeMidDb = averageFrameValue(deepFadeFrames, 'db', earlyDb);
    const lateDb = averageFrameValue(lateFrames, 'db', earlyDb);
    const endDb = averageFrameValue(endFrames, 'db', lateDb);
    const finalDb = averageFrameValue(finalFrames, 'db', endDb);
    const dropTotal = earlyDb - endDb;
    const dropToMid = earlyDb - fadeMidDb;
    const dropMidToEnd = fadeMidDb - endDb;
    const dropLastSecond = lateDb - finalDb;
    const avgFluxEarly = averageFrameValue(middleFrames, 'spectralFlux', 0);
    const avgFluxLate = averageFrameValue(endFrames, 'spectralFlux', avgFluxEarly);
    const maxFluxLate = maxFrameValue(endFrames, 'spectralFlux', avgFluxLate);
    const hfEarly = averageFrameValue(middleFrames, 'highFrequencyRatio', 0);
    const hfLate = averageFrameValue(endFrames, 'highFrequencyRatio', hfEarly);
    const vocalBandLate = averageFrameValue(lateFrames, 'vocalBandRatio', 0);
    const vocalBandEnd = averageFrameValue(endFrames, 'vocalBandRatio', vocalBandLate);
    const vocalBandFinal = averageFrameValue(finalFrames, 'vocalBandRatio', vocalBandEnd);
    const vocalCoreEnd = averageFrameValue(endFrames, 'vocalCoreRatio', 0);
    const vocalCoreFinal = averageFrameValue(finalFrames, 'vocalCoreRatio', vocalCoreEnd);
    const vocalPresenceEnd = averageFrameValue(endFrames, 'vocalPresenceRatio', 0);
    const vocalPresenceFinal = averageFrameValue(finalFrames, 'vocalPresenceRatio', vocalPresenceEnd);
    const transientLate = countTransientEvents(getAnalysisWindowFrames(orderedFrames, 0, 1.2));
    const transientTotal = countTransientEvents(getAnalysisWindowFrames(orderedFrames, 0, 4));
    const fadeMetrics = {
        dropTotal,
        dropToMid,
        dropMidToEnd,
        dropLastSecond,
        earlyDb,
        lateDb,
        fadeMidDb,
        endDb,
        finalDb,
        longRegression
    };
    const sustainedLoudEnding =
        endDb >= -16
        && lateDb >= -17
        && dropTotal <= 6
        && dropLastSecond <= 7;
    fadeMetrics.sustainedLoudEnding = sustainedLoudEnding;
    const stableTailForSlowCrossfade = detectStableTailForSlowCrossfade(fadeMetrics, orderedFrames);
    const gradualLongFadeOut = detectGradualLongFadeOut(fadeMetrics, orderedFrames);
    const suddenTerminalDrop = isSuddenTerminalDrop(fadeMetrics);
    const votes = { slow: 0, fast: 0, abrupt: 0 };

    const spectralFluxResult =
        suddenTerminalDrop && maxFluxLate >= Math.max(0.18, avgFluxEarly * 1.7)
            ? 'abrupt'
            : avgFluxLate <= Math.max(0.08, avgFluxEarly * 0.75) && dropTotal >= 8 && regression.r2 >= 0.55
                ? 'slow'
                : 'fast';
    const transientResult =
        suddenTerminalDrop && transientLate >= 2
            ? 'abrupt'
            : transientLate === 0 && transientTotal <= 2 && regression.r2 >= 0.55
                ? 'slow'
                : 'fast';
    const silenceHysteresisResult =
        suddenTerminalDrop && trailingSilenceSec >= 0.18
            ? 'abrupt'
            : trailingSilenceSec >= 0.35 && dropTotal >= 8 && !suddenTerminalDrop
                ? 'slow'
                : 'fast';
    const highFrequencyResult =
        suddenTerminalDrop && hfLate >= Math.max(0.12, hfEarly * 0.9)
            ? 'abrupt'
            : hfLate <= hfEarly * 0.72 && dropTotal >= 7
                ? 'slow'
                : 'fast';
    const beatConfidenceResult =
        suddenTerminalDrop && beatConfidence >= 0.62 && transientLate >= 1
            ? 'abrupt'
            : beatConfidence <= 0.35 && transientLate === 0 && dropTotal >= 7
                ? 'slow'
                : 'fast';
    let vocalEndScore = 0;
    if (endDb >= -18 || finalDb >= -22) vocalEndScore += 1;
    if (vocalBandEnd >= 0.24) vocalEndScore += 1;
    if (vocalBandFinal >= 0.24) vocalEndScore += 1;
    if (vocalPresenceEnd >= 0.10) vocalEndScore += 1;
    if (vocalPresenceFinal >= 0.10) vocalEndScore += 1;
    if (vocalCoreEnd >= 0.08 || vocalCoreFinal >= 0.08) vocalEndScore += 1;
    if (vocalBandFinal >= Math.max(0.18, hfLate * 0.95)) vocalEndScore += 1;
    if (vocalBandEnd >= Math.max(0.18, hfLate * 0.9)) vocalEndScore += 1;
    if (transientLate <= 1) vocalEndScore += 1;
    const vocalEndStrongSignal =
        vocalBandEnd >= 0.19
        && vocalPresenceEnd >= 0.075
        && (vocalCoreEnd >= 0.055 || vocalCoreFinal >= 0.055)
        && endDb >= -22;
    const vocalEndResult =
        gradualLongFadeOut
            ? 'fast'
            : sustainedLoudEnding
                || (vocalEndScore >= 4 && vocalBandEnd >= 0.18 && vocalPresenceEnd >= 0.07)
                || vocalEndStrongSignal
                    ? 'abrupt'
                    : 'fast';
    let slowFadeOutScore = 0;
    if (dropTotal >= 12) slowFadeOutScore += 1;
    if (dropToMid >= 6) slowFadeOutScore += 1;
    if (dropMidToEnd >= 8) slowFadeOutScore += 1;
    if (endDb <= -24 || finalDb <= -24) slowFadeOutScore += 1;
    if (dropLastSecond <= 4.5) slowFadeOutScore += 1;
    if (longRegression.slope <= -1.4 && longRegression.r2 >= 0.72) slowFadeOutScore += 1;
    if (transientLate <= 1 && transientTotal <= 2) slowFadeOutScore += 1;
    if (maxFluxLate <= Math.max(0.15, avgFluxEarly * 1.05)) slowFadeOutScore += 1;
    const slowFadeOutStrongSignal =
        dropTotal >= 14
        && dropMidToEnd >= 9
        && longRegression.slope <= -1.55
        && longRegression.r2 >= 0.78
        && dropLastSecond <= 4.2
        && transientLate <= 1
        && !sustainedLoudEnding;
    const slowFadeOutResult =
        stableTailForSlowCrossfade
            ? 'fast'
            : gradualLongFadeOut
                || (!sustainedLoudEnding && (slowFadeOutStrongSignal || slowFadeOutScore >= 6))
                    ? 'slowfadeout'
                    : 'fast';

    votes[spectralFluxResult] += 1;
    votes[transientResult] += 1;
    votes[silenceHysteresisResult] += 1;
    votes[highFrequencyResult] += 1;
    votes[beatConfidenceResult] += 1;
    votes[vocalEndResult] += 1;

    let fade = 'fast';
    if (slowFadeOutResult === 'slowfadeout') {
        fade = 'slowfadeout';
    } else if (votes.abrupt >= 3) {
        fade = 'abrupt';
    } else if (votes.slow >= 3) {
        fade = 'slow';
    } else if (votes.fast >= 3) {
        fade = 'fast';
    } else if (votes.abrupt > votes.slow && votes.abrupt > votes.fast) {
        fade = 'abrupt';
    } else if (votes.slow > votes.fast) {
        fade = 'slow';
    }

    if (fade !== 'slowfadeout' && vocalEndResult === 'abrupt' && !gradualLongFadeOut) {
        fade = 'abrupt';
    }

    return {
        fade,
        indicatorResults: {
            spectral_flux_result: spectralFluxResult,
            transient_result: transientResult,
            silence_hysteresis_result: silenceHysteresisResult,
            high_frequency_result: highFrequencyResult,
            beat_confidence_result: beatConfidenceResult,
            vocal_end_result: vocalEndResult,
            slow_fade_out_result: slowFadeOutResult
        }
    };
}

function determineFadeFromDb(samples) {
    return classifyFadeFromDbBuckets(samples);
}

// Analyze audio file (dB values at 10..0 seconds before end)
async function analyzeAudioFile(fileName, folder) {
    return new Promise((resolve) => {
        const audio = new Audio();
        audio.crossOrigin = 'anonymous';
        audio.preload = 'auto';
        // Do not mute at element — otherwise analyser only measures silence.
        // Muting only via GainNode.
        audio.muted = false;
        audio.volume = 1.0;
        currentScanAudio = audio; // For stop function
        
        // Create audio context for analysis
        const audioContext = new (window.AudioContext || window.webkitAudioContext)();
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.3;
        
        // Create GainNode for near-silent playback
        const gainNode = audioContext.createGain();
        gainNode.gain.value = 0.0001; // Nahezu stumm, aber Signal bleibt aktiv
        
        let source = null;
        let checkInterval = null;
        
        // Samples of last seconds before end
        const levelSamples = [];
        const analysisFrames = [];
        let lastFrequencyData = null;
        let lastSampleTime = null;
        
        // Cleanup-Funktion
        const cleanup = () => {
            if (checkInterval) {
                clearInterval(checkInterval);
                checkInterval = null;
            }
            if (source) {
                source.disconnect();
                source = null;
            }
            if (gainNode) {
                gainNode.disconnect();
            }
            if (analyser) {
                analyser.disconnect();
            }
            audio.pause();
            if (audioContext.state !== 'closed') {
                audioContext.close();
            }
        };
        
        audio.addEventListener('loadedmetadata', () => {
            const duration = audio.duration;
            
            if (isNaN(duration) || duration <= 0) {
                audioContext.close();
                const fallbackDb = roundDbValue(computeDbFromAnalyser(analyser));
                resolve({ db10: fallbackDb, db7: fallbackDb, db4: fallbackDb, db1: fallbackDb, fade: 'fast' });
                return;
            }
            
            // Connect audio to analyser and silent output
            // Important: analyser must be IN audio chain to destination,
            // otherwise graph is not processed.
            source = audioContext.createMediaElementSource(audio);
            source.connect(analyser);
            analyser.connect(gainNode);
            gainNode.connect(audioContext.destination); // stumm, aber aktiv
            
            // Seek to 11 seconds before end (so 10s measurement point is included)
            const targetTime = Math.max(0, duration - 11);
            audio.currentTime = targetTime;
            
            // High playback rate (near browser max) so last section runs quickly.
            const SCAN_PLAYBACK_RATE = 16.0;
            audio.playbackRate = SCAN_PLAYBACK_RATE;

            const startPlayback = () => {
                if (audioContext.state === 'suspended') {
                    audioContext.resume();
                }

                audio.play().catch((e) => {
                    console.warn(`Could not play ${fileName} silently:`, e);
                    const fallbackDb = roundDbValue(computeDbFromAnalyser(analyser));
                    cleanup();
                    resolve({ db10: fallbackDb, db7: fallbackDb, db4: fallbackDb, db1: fallbackDb, fade: 'fast' });
                });

                const sampleMs = 40;
                checkInterval = setInterval(() => {
                    if (audioContext.state === 'suspended') {
                        audioContext.resume();
                    }

                    if (!audio.duration || audio.paused || audio.ended) {
                        if (audio.ended || audio.currentTime >= audio.duration - 0.1) {
                            if (levelSamples.length === 0) {
                                const fallbackDb = roundDbValue(computeDbFromAnalyser(analyser));
                                cleanup();
                                resolve({ db10: fallbackDb, db7: fallbackDb, db4: fallbackDb, db1: fallbackDb, fade: 'fast' });
                            } else {
                                cleanup();
                                const scanResult = pickDbValues(levelSamples, getDbTargets());
                                const fadeAnalysis = resolveFadeAnalysis(analysisFrames, scanResult);
                                scanResult.fade = fadeAnalysis.fade;
                                scanResult.indicator_results = fadeAnalysis.indicatorResults;
                                resolve(scanResult);
                            }
                        }
                        return;
                    }
                    
                    const currentTime = audio.currentTime;
                    const duration = audio.duration;
                    const timeFromEnd = duration - currentTime;
                    
                    // Use frequencyDomainData for better level metering
                    const frequencyData = new Uint8Array(analyser.frequencyBinCount);
                    analyser.getByteFrequencyData(frequencyData);
                    
                    // Compute average amplitude across frequencies
                    let sum = 0;
                    for (let i = 0; i < frequencyData.length; i++) {
                        sum += frequencyData[i];
                    }
                    const avgAmplitude = sum / frequencyData.length;
                    // Normalize to 0-100 scale (frequencyData is 0-255)
                    const level = (avgAmplitude / 255) * 100;
                    
                    // Alternative: also use timeDomainData for RMS
                    const timeData = new Uint8Array(analyser.fftSize);
                    analyser.getByteTimeDomainData(timeData);
                    let rmsSum = 0;
                    for (let i = 0; i < timeData.length; i++) {
                        const sample = (timeData[i] - 128) / 128;
                        rmsSum += sample * sample;
                    }
                    const rms = Math.sqrt(rmsSum / timeData.length);
                    const rmsLevel = rms * 100;
                    
                    // Use higher value for more robust measurement
                    const clampedDb = roundDbValue(computeDbFromAnalyser(analyser));
                    let spectralFlux = 0;
                    let totalEnergy = 0;
                    let highFrequencyEnergy = 0;
                    let vocalBandEnergy = 0;
                    let vocalCoreEnergy = 0;
                    let vocalPresenceEnergy = 0;
                    for (let i = 0; i < frequencyData.length; i++) {
                        const amplitude = frequencyData[i] / 255;
                        const frequencyHz = (i * audioContext.sampleRate) / analyser.fftSize;
                        totalEnergy += amplitude;
                        if (i >= Math.floor(frequencyData.length * 0.65)) {
                            highFrequencyEnergy += amplitude;
                        }
                        if (frequencyHz >= 300 && frequencyHz <= 3400) {
                            vocalBandEnergy += amplitude;
                        }
                        if (frequencyHz >= 300 && frequencyHz <= 900) {
                            vocalCoreEnergy += amplitude;
                        }
                        if (frequencyHz > 900 && frequencyHz <= 3400) {
                            vocalPresenceEnergy += amplitude;
                        }
                        if (lastFrequencyData) {
                            const delta = amplitude - lastFrequencyData[i];
                            if (delta > 0) {
                                spectralFlux += delta;
                            }
                        }
                    }
                    
                    // Collect samples for last ~11 seconds
                    if (timeFromEnd <= 11 && timeFromEnd >= 0) {
                        levelSamples.push({ timeFromEnd, db: clampedDb });
                        analysisFrames.push({
                            timeFromEnd,
                            db: clampedDb,
                            level,
                            rmsLevel,
                            spectralFlux,
                            highFrequencyRatio: totalEnergy > 0 ? (highFrequencyEnergy / totalEnergy) : 0,
                            vocalBandRatio: totalEnergy > 0 ? (vocalBandEnergy / totalEnergy) : 0,
                            vocalCoreRatio: totalEnergy > 0 ? (vocalCoreEnergy / totalEnergy) : 0,
                            vocalPresenceRatio: totalEnergy > 0 ? (vocalPresenceEnergy / totalEnergy) : 0,
                            transient: spectralFlux >= 0.14 && rmsLevel >= 8,
                            deltaSec: lastSampleTime !== null ? Math.max(0.01, currentTime - lastSampleTime) : 0.1
                        });
                    }
                    lastFrequencyData = frequencyData.slice();
                    lastSampleTime = currentTime;
                    
                    // When at end or past duration
                    if (currentTime >= duration - 0.1 || timeFromEnd < 0) {
                        if (levelSamples.length === 0) {
                            const fallbackDb = roundDbValue(computeDbFromAnalyser(analyser));
                            cleanup();
                            resolve({ db10: fallbackDb, db7: fallbackDb, db4: fallbackDb, db1: fallbackDb, fade: 'fast' });
                        } else {
                            cleanup();
                            const scanResult = pickDbValues(levelSamples, getDbTargets());
                            const fadeAnalysis = resolveFadeAnalysis(analysisFrames, scanResult);
                            scanResult.fade = fadeAnalysis.fade;
                            scanResult.indicator_results = fadeAnalysis.indicatorResults;
                            resolve(scanResult);
                        }
                    }
                }, sampleMs);
            };

            requestAnimationFrame(() => {
                requestAnimationFrame(startPlayback);
            });
        });
        
        audio.addEventListener('ended', () => {
            if (levelSamples.length === 0) {
                const fallbackDb = roundDbValue(computeDbFromAnalyser(analyser));
                cleanup();
                resolve({ db10: fallbackDb, db7: fallbackDb, db4: fallbackDb, db1: fallbackDb, fade: 'fast' });
            } else {
                cleanup();
                const scanResult = pickDbValues(levelSamples, getDbTargets());
                const fadeAnalysis = resolveFadeAnalysis(analysisFrames, scanResult);
                scanResult.fade = fadeAnalysis.fade;
                scanResult.indicator_results = fadeAnalysis.indicatorResults;
                resolve(scanResult);
            }
        });
        
        audio.addEventListener('error', (e) => {
            console.warn(`Error analyzing ${fileName}, using empty values as fallback`);
            const fallbackDb = roundDbValue(computeDbFromAnalyser(analyser));
            cleanup();
            resolve({ db10: fallbackDb, db7: fallbackDb, db4: fallbackDb, db1: fallbackDb, fade: 'fast' });
        });
        
        const safeFolder = folder === 'Jingles' ? 'Jingles' : 'Music';
        audio.src = appendNoCacheQueryToUrl(`audio/${safeFolder}/${fileName}.mp3`, Date.now());
        audio.load();
        
        // Timeout for very long files (5 minutes max)
        setTimeout(() => {
            if (audio && !audio.ended && !audio.paused) {
                clearInterval(checkInterval);
                audio.pause();
                if (source) {
                    source.disconnect();
                }
                if (audioContext) {
                    audioContext.close();
                }
                const fallbackDb = roundDbValue(computeDbFromAnalyser(analyser));
                resolve({ db10: fallbackDb, db7: fallbackDb, db4: fallbackDb, db1: fallbackDb, fade: 'fast' });
            }
        }, 300000); // 5 minute timeout
    });
}

// Determine dB values for target times (nearest sample)
function pickDbValues(samples, targets) {
    const result = {};
    targets.forEach((target) => {
        let closest = null;
        let minDiff = Infinity;
        for (const sample of samples) {
            const diff = Math.abs(sample.timeFromEnd - target);
            if (diff < minDiff) {
                minDiff = diff;
                closest = sample;
            }
        }
        const key = `db${target}`;
        result[key] = closest ? roundDbValue(closest.db) : roundDbValue(-60);
    });
    return result;
}

// Save scan result (DB)
async function saveScanResult(fileName, scanResult, selection) {
    try {
        const payload = {
            fileName: fileName,
            fade: scanResult.fade,
            selection: selection ? selection.value : 'Music'
        };
        const indicatorResults = scanResult.indicator_results || {};
        payload.spectral_flux_result = indicatorResults.spectral_flux_result || null;
        payload.transient_result = indicatorResults.transient_result || null;
        payload.silence_hysteresis_result = indicatorResults.silence_hysteresis_result || null;
        payload.high_frequency_result = indicatorResults.high_frequency_result || null;
        payload.beat_confidence_result = indicatorResults.beat_confidence_result || null;
        payload.vocal_end_result = indicatorResults.vocal_end_result || null;
        payload.slow_fade_out_result = indicatorResults.slow_fade_out_result || null;
        for (let i = 10; i >= 0; i--) {
            const key = `db${i}`;
            payload[key] = normalizeDbValue(scanResult[key]);
        }

        const response = await fetch('save-fade-file.php', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload)
        });
        
        if (!response.ok) {
            throw new Error(`Error saving: ${response.statusText}`);
        }
    } catch (error) {
        console.error(`Error saving scan result for ${fileName}:`, error);
    }
}

// Delete excess DB entries
async function cleanupFadeFiles(musicFiles, selection) {
    try {
        const response = await fetch('cleanup-fade-files.php', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                musicFiles: musicFiles,
                selection: selection ? selection.value : 'Music'
            })
        });
        
        if (!response.ok) {
            throw new Error(`Error during cleanup: ${response.statusText}`);
        }
    } catch (error) {
        console.error('Error during cleanup:', error);
    }
}

// ============================================
// EXTERNAL API FOR FADER CONTROL
// ============================================

// Expose functions globally for external apps
// IMPORTANT: runs when script loads
// fadeOutFader, fadeInFader, stopFade must already be defined
window.MixerAPI = {
    // Fade fader to 0% (fade-out)
    // channelIndex: 0-7 (channel index)
    // speed: "fast" (3 seconds) or "slow" (5 seconds)
    fadeOut: (channelIndex, speed = "fast", durationOverrideMs, onComplete) => {
        fadeOutFader(channelIndex, speed, durationOverrideMs, onComplete);
    },
    
    // Fade fader to target (fade-in)
    // channelIndex: 0-7 (channel index)
    // targetPercentage: 0-100 (target position, default: 70%)
    // speed: "fast" (3 seconds) or "slow" (5 seconds)
    fadeIn: (channelIndex, targetPercentage, speed = "fast") => {
        fadeInFader(channelIndex, targetPercentage == null ? getMixerDefaultFaderPercent() : targetPercentage, speed);
    },
    
    // Stop running fade animation
    // channelIndex: 0-7 (channel index)
    stopFade: (channelIndex) => {
        stopFade(channelIndex);
    },
    
    // Set fader directly (no animation)
    // channelIndex: 0-7 (channel index)
    // percentage: 0-100 (Position)
    setFader: (channelIndex, percentage) => {
        if (channelIndex >= 0 && channelIndex < 8 && percentage >= 0 && percentage <= 100) {
            stopFade(channelIndex); // Stop running animations
            updateFader(channelIndex, percentage);
        }
    },
    
    // Helper: fade all faders to 0%
    // speed: "fast" (3 seconds) or "slow" (5 seconds)
    fadeOutAll: (speed = "fast") => {
        for (let i = 0; i < 8; i++) {
            fadeOutFader(i, speed);
        }
    },

    getMasterMixStream: () => {
        ensureMixerMasterBus();
        return mixerMasterStreamDestination?.stream || null;
    },

    setLocalMonitorMuted: (muted) => {
        if (!bcState.settings) {
            bcState.settings = {};
        }
        bcState.settings.browser_local_monitor_muted = muted ? '1' : '0';
        applyMixerLocalMonitorMasterGain();
    },

    isLocalMonitorMuted: () => isBroadcastSettingTruthy('browser_local_monitor_muted'),

    getAudioContext: () => audioContext,
    
    // Helper: print API information
    info: () => {
        console.log(`
MixerAPI - Available functions:
- fadeOut(channelIndex, speed): Fades a fader to 0%
  - channelIndex: 0-7
  - speed: "fast" (3s) or "slow" (5s)
  Example: MixerAPI.fadeOut(0, "slow")

- fadeIn(channelIndex, targetPercentage, speed): Fades a fader to target position
  - channelIndex: 0-7
  - targetPercentage: 0-100 (default: 70)
  - speed: "fast" (3s) or "slow" (5s)
  Example: MixerAPI.fadeIn(0, 70, "fast")

- stopFade(channelIndex): Stops a running fade animation
  - channelIndex: 0-7
  Example: MixerAPI.stopFade(0)

- setFader(channelIndex, percentage): Sets fader directly to position
  - channelIndex: 0-7
  - percentage: 0-100
  Example: MixerAPI.setFader(0, 80)

- fadeOutAll(speed): Fades all faders to 0%
  - speed: "fast" (3s) or "slow" (5s)
  Example: MixerAPI.fadeOutAll("slow")

- getMasterMixStream(): Returns master mix as MediaStream (for radio sound/plugin)
  Example: const stream = MixerAPI.getMasterMixStream()
        `);
    }
};

// Console log on load so developers find the API
// Wait for script to finish loading
setTimeout(() => {
    if (window.MixerAPI) {
        console.log('✅ MixerAPI loaded. Use MixerAPI.info() for help or MixerAPI.fadeOut(0, "slow") to test.');
    } else {
        console.error('❌ MixerAPI could not be loaded. Please reload the page.');
    }
}, 100);

// PostMessage API for cross-origin communication
// External apps can control faders via window.postMessage()
window.addEventListener('message', (event) => {
    // Security check: optional — remove this line to allow external origins
    // if (event.origin !== window.location.origin && event.origin !== "allowed-domain.com") {
    //     return; // Ignore messages from untrusted sources
    // }
    
    // Expected format: { type: "fadeOut", channelIndex: 0, speed: "fast" }
    const data = event.data;
    
    if (!data || typeof data !== 'object' || !data.type) {
        return; // Invalid message
    }
    
    switch (data.type) {
        case 'fadeOut':
            if (typeof data.channelIndex === 'number') {
                window.MixerAPI.fadeOut(data.channelIndex, data.speed || "fast");
            }
            break;
            
        case 'fadeIn':
            if (typeof data.channelIndex === 'number') {
                window.MixerAPI.fadeIn(
                    data.channelIndex,
                    typeof data.targetPercentage === 'number' ? data.targetPercentage : null,
                    data.speed || "fast"
                );
            }
            break;
            
        case 'stopFade':
            if (typeof data.channelIndex === 'number') {
                window.MixerAPI.stopFade(data.channelIndex);
            }
            break;
            
        case 'setFader':
            if (typeof data.channelIndex === 'number' && typeof data.percentage === 'number') {
                window.MixerAPI.setFader(data.channelIndex, data.percentage);
            }
            break;
            
        case 'fadeOutAll':
            window.MixerAPI.fadeOutAll(data.speed || "fast");
            break;
    }
});
