// app.js - FINAL VERSION (Using MusicBrainz API)

// Constants
const FESTIVAL_COORDS = { lat: 50.972, lon: -2.016, name: 'Larmer Tree Gardens, UK' };
const TIMEZONE = 'Europe/London';
const FORECAST_BASE = 'https://api.open-meteo.com/v1/forecast';
const ARCHIVE_BASE = 'https://archive-api.open-meteo.com/v1/era5';
const GEOCODE_BASE = 'https://geocoding-api.open-meteo.com/v1/search';
const ARTIST_DATA_CACHE = 'artistDataCache';
const CACHE_VERSION = 2; // Incremented version to invalidate old iTunes data

class FestivalApp {
    constructor() {
        this.currentDay = 'Thursday';
        this.selectedActs = this.loadFromStorage();
        this.offlineArtistData = this.loadOfflineArtistData();
        this.isOnline = navigator.onLine;
        this.festivalData = null;
        this.artistMap = {};
        this.weatherOptions = null;
        this.audioEl = null;
        this.deferredPrompt = null;
        this.offlineArtistData = {};
        this.artistNameCache = {};
    }

    // =================================================================
    // REPLACE this function in app.js
    // =================================================================
    async init() {
        try {
            // Load all our local data files at once.
            const [scheduleResponse, detailsResponse] = await Promise.all([
                fetch('data/EOTR2025.json'),
                fetch('data/artist-details.json') // Loading our new local database
            ]);

            if (!scheduleResponse.ok || !detailsResponse.ok) {
                throw new Error('Could not load core data files. App cannot start.');
            }

            this.festivalData = await scheduleResponse.json();
            this.offlineArtistData = await detailsResponse.json(); // Our new local database!
            console.log("All local data loaded successfully.");


            // The rest of your startup process remains the same
            this.weatherOptions = {
                locationQuery: "",
                startDate: this.computeDefaultStartDate(this.extractYearFromName(this.festivalData.name))
            };
            this.renderDayTabs();
            this.selectDay('Thursday');
            this.updateScheduleSummary();
            this.setupEventListeners();
            this.setupMiniPlayer();
            if (this.isOnline) {
                this.initWeather();
            }
            this.registerServiceWorker();

            // Listen for SW messages (UI feedback)
            if ('serviceWorker' in navigator) {
                // Listen for SW messages
                navigator.serviceWorker.addEventListener('message', event => {
                    if (event.data?.type === 'CACHE_READY') {
                        document.getElementById('offline-status').textContent = '✅ Offline cache complete';
                        document.getElementById('loader').style.display = 'none';
                    }
                });

                if (navigator.serviceWorker.controller) {
                    navigator.serviceWorker.controller.postMessage({ type: 'CACHE_STATUS_REQUEST' });
                } else {
                    console.warn('No active service worker controller. CACHE_STATUS_REQUEST not sent.');
                }    

                // Normal registration — no blanket unregister
                navigator.serviceWorker.register('./sw.js?v=8')
                    .then(reg => console.log('SW registered', reg))
                    .catch(err => console.error('SW registration failed', err));
            }

            this.setupInstallPrompt();
            this.setupOfflineDetection();

            // Enable the button, which is now for caching media
            const prefetchBtn = document.getElementById('prefetchBtn');
            if (prefetchBtn) {
                prefetchBtn.disabled = false;
                prefetchBtn.innerHTML = '<i class="fas fa-cloud-download-alt"></i> Cache Media';
                prefetchBtn.title = 'Download all images and audio for guaranteed offline use';
            }
        } catch (error) {
            console.error("Failed to initialize the festival app:", error);
            alert(`CRITICAL ERROR: Could not load app data. ${error.message}`);
        }
    }

    // =================================================================
    // ADD this new function to your FestivalApp class in app.js
    // =================================================================
    async prefetchMediaForOffline() {
        const btn = document.getElementById('prefetchBtn');
        btn.disabled = true;
        btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Caching...`;

        const mediaUrlsToPrefetch = new Set();
        // Loop through our local database to find all media files
        for (const artist of Object.values(this.offlineArtistData)) {
            if (artist.image) {
                mediaUrlsToPrefetch.add(artist.image);
            }
            if (artist.tracks && Array.isArray(artist.tracks)) {
                artist.tracks.forEach(track => {
                    if (track.previewUrl) {
                        mediaUrlsToPrefetch.add(track.previewUrl);
                    }
                });
            }
        }

        if (mediaUrlsToPrefetch.size > 0 && navigator.serviceWorker.controller) {
            // Send the complete list of media URLs to the service worker
            navigator.serviceWorker.controller.postMessage({
                type: 'PREFETCH_MEDIA',
                urls: [...mediaUrlsToPrefetch]
            });
            
            // We will assume success and update the UI. A more complex app
            // might wait for a "complete" message back from the service worker.
            btn.innerHTML = '<i class="fas fa-check"></i> Media Cached!';
            this.showNotification('✓ All images and audio are now cached for offline use!', 'success');
        } else {
            btn.innerHTML = '<i class="fas fa-info-circle"></i> No Media Found';
            this.showNotification('No media files were found in the local database to cache.', 'warning');
        }
    }    


    // =================================================================
    // REPLACE your setupEventListeners function in app.js with this FINAL version.
    // =================================================================
    setupEventListeners() {
        // Main header controls
        document.getElementById('viewScheduleBtn').onclick = () => this.viewSchedule();
        document.getElementById('exportBtn').onclick = () => this.exportSchedule();
        document.getElementById('printBtn').onclick = () => window.print();

        // The "Make Fully Offline" button, which now calls our new function
        const prefetchBtn = document.getElementById('prefetchBtn');
        if (prefetchBtn) {
            prefetchBtn.addEventListener('click', () => this.prefetchMediaForOffline());
        }

        // Search input
        document.getElementById('searchInput').addEventListener('input', (e) => this.filterArtists(e.target.value));

        // Artist Info Modal close actions
        document.getElementById('modalCloseBtn').onclick = () => this.closeModal();
        document.getElementById('artistModal').addEventListener('click', e => {
            if (e.target === e.currentTarget) {
                this.closeModal();
            }
        });
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                this.closeModal();
            }
        });

        // Weather widget controls
        document.getElementById('editWeatherBtn').onclick = () => this.toggleWeatherEdit();
        document.getElementById('saveWeatherBtn').onclick = () => this.saveWeatherOptions();
        document.getElementById('refreshWeatherBtn').onclick = () => this.fetchAndRenderWeather();

        // Listener for messages from the service worker (e.g., "prefetch complete")
        if (navigator.serviceWorker) {
            navigator.serviceWorker.addEventListener('message', event => {
                if (event.data?.type === 'PREFETCH_COMPLETE') {
                    this.showNotification('✓ All media is now saved for offline use!', 'success');
                    const btn = document.getElementById('prefetchBtn');
                    if(btn) {
                        btn.innerHTML = '<i class="fas fa-check"></i> Media Saved!';
                    }
                }
            });
        }
        
    }

    closeModal() {
        document.getElementById('artistModal').classList.remove('active');
    }
    
    filterArtists(query) {
        const q = query.toLowerCase();
        document.querySelectorAll('.performance').forEach(el => {
            const artist = el.dataset.artist.toLowerCase();
            const genre = el.dataset.genre.toLowerCase();
            el.style.display = (artist.includes(q) || genre.includes(q)) ? 'flex' : 'none';
        });
    }

    async registerServiceWorker() {
        if ('serviceWorker' in navigator) {
            try {
                const registration = await navigator.serviceWorker.register('./sw.js');
                console.log('Service Worker registered successfully:', registration);
            } catch (error) {
                console.error('Service Worker registration failed:', error);
            }
        }
    }

    setupInstallPrompt() {
        const installBtn = document.getElementById('installBtn');
        window.addEventListener('beforeinstallprompt', (e) => {
          e.preventDefault();
          this.deferredPrompt = e;
          installBtn.style.display = 'inline-flex';
        });
        installBtn.onclick = async () => {
          if (!this.deferredPrompt) return;
          this.deferredPrompt.prompt();
          await this.deferredPrompt.userChoice;
          this.deferredPrompt = null;
          installBtn.style.display = 'none';
        };
        window.addEventListener('appinstalled', () => 
          this.showNotification('App installed', 'success')
        );
    }
    
    // DATA FETCHING & CACHING (HYBRID MODEL with MusicBrainz)
    async fetchAllDataForOffline() {
        if (!navigator.onLine) {
            alert("You must be online to download all artist data.");
            return;
        }

        const artistsToFetch = this.getAllArtistNames().filter(name => !this.offlineArtistData[name]);
        if (artistsToFetch.length === 0) {
            this.showNotification('✓ All artist info is already saved!', 'success');
            return;
        }

        const btn = document.getElementById('prefetchBtn');
        btn.disabled = true;
        btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> 0/${artistsToFetch.length}`;

        const BATCH_SIZE = 10;
        let fetchedCount = 0;

        for (let i = 0; i < artistsToFetch.length; i += BATCH_SIZE) {
            const batch = artistsToFetch.slice(i, i + BATCH_SIZE);
            const promises = batch.map(artistName => (async () => {
                try {
                    const artistData = await this.fetchArtistData(artistName);
                    if (artistData) {
                        this.offlineArtistData[artistName] = artistData;
                    }
                    fetchedCount++;
                } catch (e) {
                    console.warn(`Failed to fetch ${artistName} in batch`, e);
                }
            })());
            await Promise.all(promises);
            btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> ${fetchedCount}/${artistsToFetch.length}`;
            this.saveOfflineArtistData();
        }
        
        btn.innerHTML = '<i class="fas fa-check"></i> All Saved!';
        this.showNotification('✓ All artist info is now saved for offline use!', 'success');
    }

    // =================================================================
    // REPLACE your showArtistInfo function in app.js with this FINAL version.
    // This version is offline-first and uses your local database.
    // =================================================================
// =================================================================
// REPLACE your showArtistInfo function with THIS trusted version
// =================================================================
// =================================================================
// REPLACE your showArtistInfo function with this NEW, INTELLIGENT version
// =================================================================
showArtistInfo(btn) {
    const perf = btn.closest('.performance');
    const artistName = perf.dataset.artist;

    // --- Reset the modal UI immediately ---
    document.getElementById('artistModal').classList.add('active');
    document.getElementById('modalTitle').textContent = artistName;
    document.getElementById('artistName').textContent = artistName;
    // ... (rest of your reset logic is the same)
    document.getElementById('artistGenres').innerHTML = '';
    document.getElementById('artistImage').src = '';
    document.getElementById('artistBio').textContent = 'Loading...';
    document.getElementById('trackList').innerHTML = '';

    // --- THE NEW "SMART LOOKUP" LOGIC ---
    let artistData = null;
    let foundKey = null;

    // Helper function to clean up names for comparison
    const normalizeName = (name) => name.toLowerCase().replace(/[&.]/g, '').replace(/\s+/g, ' ').trim();
    const normalizedArtistName = normalizeName(artistName);

    // Step 1: Check our performance cache first
    if (this.artistNameCache[artistName]) {
        foundKey = this.artistNameCache[artistName];
        artistData = this.offlineArtistData[foundKey];
        console.log(`Found "${artistName}" in cache, maps to "${foundKey}"`);
    } else {
        // Step 2: Try a direct, exact match
        if (this.offlineArtistData[artistName]) {
            foundKey = artistName;
        }
        // Step 3: If no direct match, try a fuzzy search
        else {
            for (const key in this.offlineArtistData) {
                const normalizedKey = normalizeName(key);
                if (normalizedKey.includes(normalizedArtistName) || normalizedArtistName.includes(normalizedKey)) {
                    foundKey = key;
                    break; // Stop once we find the first match
                }
            }
        }
        
        if (foundKey) {
            console.log(`Fuzzy match successful: "${artistName}" maps to "${foundKey}"`);
            artistData = this.offlineArtistData[foundKey];
            this.artistNameCache[artistName] = foundKey; // Save to cache for next time
        }
    }

    // --- Now, populate the modal with whatever we found ---
    this.populateArtistModal(artistName, artistData);
}

// =================================================================
// REPLACE your populateArtistModal function with this FINAL, CORRECTED version.
// =================================================================
populateArtistModal(artistName, artistData) {
    // --- Get all the HTML elements we need to update ---
    const genreElement = document.getElementById('artistGenres');
    const spotifyLink = document.getElementById('spotifyLink');
    const youtubeLink = document.getElementById('youtubeLink');
    const wikiLink = document.getElementById('wikiLink');
    const bioElement = document.getElementById('artistBio');
    const imageElement = document.getElementById('artistImage');

    // --- Set the static content that is always the same ---
    const perf = document.querySelector(`.performance[data-artist="${artistName}"]`);
    const genre = perf?.dataset.genre || 'Live Performance';
    genreElement.innerHTML = `<span class="genre-tag">${genre}</span>`;
    spotifyLink.href = `https://open.spotify.com/search/${encodeURIComponent(artistName)}`;
    youtubeLink.href = `https://www.youtube.com/results?search_query=${encodeURIComponent(artistName)}`;
    
    // --- Check if we found data for the artist in our local database ---
    if (artistData) {
        // --- DATA WAS FOUND ---
        
        // Populate Bio
        bioElement.textContent = artistData.bio || `No biography found for ${artistName}.`;
        
        // Populate Image
        imageElement.src = artistData.image || ''; // Use the local image path

        // Populate Wikipedia Link
        wikiLink.href = `https://en.wikipedia.org/wiki/${encodeURIComponent(this.artistMap[artistName] || artistName)}`;
        wikiLink.style.display = 'inline-flex';
        
        // Populate Tracks
        this.renderTrackList(artistName, artistData.tracks || []);

    } else {
        // --- DATA WAS NOT FOUND ---
        
        // Display helpful messages to the user.
        bioElement.textContent = `No details for ${artistName} were found in the local app data.`;
        this.renderTrackList(artistName, []); // Render an empty track list
        wikiLink.style.display = 'none'; // Hide the wiki link
    }
    
    // --- Final fallback for the image if nothing was found ---
    if (!imageElement.src) {
       imageElement.src = `data:image/svg+xml,${encodeURIComponent(this.placeholderSvg(220, 220, artistName))}`;
    }
}
    

    // API FETCHING HELPERS (REPLACED iTunes with MusicBrainz)
    async fetchArtistData(artistName) {
        const [musicData, wikiData] = await Promise.all([
            this.fetchMusicBrainzData(artistName),
            this.fetchWikiMusicBio(artistName)
        ]);
        return { music: musicData, wiki: wikiData, timestamp: Date.now() };
    }
    
    async fetchMusicBrainzData(artistName) {
        try {
            const searchTerm = this.artistMap[artistName] || artistName;
            const headers = new Headers({ 'User-Agent': 'FestivalCompanionApp/1.0 (your.email@example.com)' });
            const url = `https://musicbrainz.org/ws/2/artist/?query=artist:${encodeURIComponent(searchTerm)}&fmt=json`;
            const response = await fetch(url);
            if (!response.ok) throw new Error('MusicBrainz request failed');
            const data = await response.json();
            const artist = data.artists?.[0];
            if (!artist) return null;
            return {
                id: artist.id,
                name: artist.name,
                country: artist.country,
                disambiguation: artist.disambiguation
            };
        } catch (error) {
            console.error(`MusicBrainz fetch error for "${artistName}":`, error);
            return null;
        }
    }

    async fetchWikiMusicBio(artistName) {
        const searchTerm = this.artistMap[artistName] || artistName;
        const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(searchTerm)}`;
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`Wikipedia query failed for: ${searchTerm}`);
            const data = await response.json();
            return {
                summary: data?.extract || null,
                image: data?.thumbnail?.source || null,
                url: data?.content_urls?.desktop?.page || null
            };
        } catch (error) {
            console.warn(`Wikipedia fetch failed for ${artistName}:`, error);
            return null;
        }
    }

    // STORAGE & DATA HELPERS
    loadFromStorage() {
        try {
            return JSON.parse(localStorage.getItem('festivalSchedule') || '[]');
        } catch { return []; }
    }

    saveToStorage() {
        try {
            localStorage.setItem('festivalSchedule', JSON.stringify(this.selectedActs));
        } catch {}
    }

    loadOfflineArtistData() {
        try {
            const stored = localStorage.getItem(ARTIST_DATA_CACHE);
            if (stored) {
                const data = JSON.parse(stored);
                if (data.version === CACHE_VERSION) return data.artists || {};
            }
        } catch {}
        return {};
    }

    saveOfflineArtistData() {
        try {
            localStorage.setItem(ARTIST_DATA_CACHE, JSON.stringify({
                version: CACHE_VERSION,
                artists: this.offlineArtistData,
                timestamp: Date.now()
            }));
        } catch {}
    }

    getAllArtistNames() {
        const artistNames = new Set();
        if (!this.festivalData?.schedule) return [];
        for (const day of Object.values(this.festivalData.schedule)) {
            for (const stage of Object.values(day)) {
                for (const performance of stage) {
                    if (performance.artist && performance.artist.toUpperCase() !== 'SECRET SET' && performance.artist !== '?') {
                        artistNames.add(performance.artist);
                    }
                }
            }
        }
        return [...artistNames];
    }

    // UI RENDERING FUNCTIONS
    renderDayTabs() {
        const container = document.getElementById('dayTabs');
        container.innerHTML = '';
        this.festivalData.days.forEach(day => {
            const b = document.createElement('button');
            b.className = 'day-tab';
            b.textContent = day;
            b.onclick = () => this.selectDay(day);
            container.appendChild(b);
        });
    }

    selectDay(day) {
        this.currentDay = day;
        document.querySelectorAll('.day-tab').forEach(tab => 
            tab.classList.toggle('active', tab.textContent === day)
        );
        this.renderSchedule();
    }

    renderSchedule() {
        const grid = document.getElementById('festivalGrid');
        grid.innerHTML = '';
        const daySchedule = this.festivalData.schedule[this.currentDay];
        if (!daySchedule) return;
        Object.entries(daySchedule).forEach(([stageId, perfs]) => {
            const stage = this.festivalData.stages[stageId];
            const card = document.createElement('div');
            card.className = 'stage-card';
            card.innerHTML = `
                <div class="stage-header">
                    <div class="stage-icon"><i class="fas ${stage.icon}"></i></div>
                    <div class="stage-name">${stage.name}</div>
                </div>
                <div class="performances">
                    ${perfs.map(p => this.renderPerformance(p, stageId)).join('')}
                </div>`;
            grid.appendChild(card);
        });
        this.attachPerformanceListeners();
        this.updateScheduleSummary();
    }

    renderPerformance(perf, stageId) {
        const isSelected = this.selectedActs.some(a => 
            a.artist === perf.artist && a.stage === stageId && a.day === this.currentDay
        );
        return `
            <div class="performance ${isSelected ? 'selected' : ''}" 
                 data-artist="${perf.artist}" 
                 data-time="${perf.time}" 
                 data-stage="${stageId}" 
                 data-genre="${perf.genre}">
                <div class="performance-time">${perf.time}</div>
                <div class="performance-artist">${perf.artist}</div>
                <div class="performance-actions">
                    <button class="action-btn select-btn ${isSelected ? 'active' : ''}" title="Add to schedule">
                        <i class="fas fa-star"></i>
                    </button>
                    <button class="action-btn info-btn" title="Artist info">
                        <i class="fas fa-info"></i>
                    </button>
                </div>
            </div>`;
    }

// =================================================================
// REPLACE your renderTrackList function with THIS version that shows the audio
// =================================================================
renderTrackList(artistName, tracks = []) {
    const list = document.getElementById('trackList');
    if (!list) return;

    if (tracks && tracks.length > 0) {
        // If we have tracks in our JSON, build the HTML for them
        let html = '<ul>';
        tracks.forEach(track => {
            // This uses the clean HTML structure and local audio paths
            html += `
                <li>
                    <div class="track-name">${track.trackName}</div>
                    <audio controls src="${track.previewUrl}"></audio>
                </li>
            `;
        });
        html += '</ul>';
        list.innerHTML = html;
    } else {
        // If there are no tracks in our JSON, show a helpful message
        list.innerHTML = '<p style="color:#6b7b88; font-size: 0.9em;">No audio previews are available in the local database for this artist.</p>';
    }
}    
    // SCHEDULE MANAGEMENT
    attachPerformanceListeners() {
        document.querySelectorAll('.select-btn').forEach(b => 
            b.onclick = () => this.toggleSelection(b)
        );
        document.querySelectorAll('.info-btn').forEach(b => 
            b.onclick = () => this.showArtistInfo(b)
        );
    }

    toggleSelection(button) {
        const el = button.closest('.performance');
        const act = {
            artist: el.dataset.artist, time: el.dataset.time,
            stage: el.dataset.stage, genre: el.dataset.genre,
            day: this.currentDay
        };
        const idx = this.selectedActs.findIndex(a => 
            a.artist === act.artist && a.stage === act.stage && a.day === act.day
        );
        if (idx > -1) {
            this.selectedActs.splice(idx, 1);
            this.showNotification('Removed from schedule', 'warning');
        } else {
            const clash = this.selectedActs.find(a => 
                a.day === act.day && this.overlap(this.parseRange(a.time), this.parseRange(act.time))
            );
            if (clash && !confirm(`⚠️ Time clash with "${clash.artist}" at ${clash.time}\n\nAdd anyway?`)) {
                return;
            }
            this.selectedActs.push(act);
            this.showNotification('Added to schedule', 'success');
        }
        this.saveToStorage();
        this.updateScheduleSummary();
        this.renderSchedule();
    }

    parseRange(t) {
        const [s, e] = t.split(' - ');
        const toMin = x => {
            const [h, m] = x.split(':').map(Number);
            return h * 60 + m;
        };
        return [toMin(s), toMin(e)];
    }

    overlap(a, b) {
        return a[0] < b[1] && b[0] < a[1];
    }

    updateScheduleSummary() {
        const summary = document.getElementById('scheduleSummary');
        if (!this.selectedActs.length) {
            summary.style.display = 'none';
            return;
        }
        summary.style.display = 'block';
        document.getElementById('scheduleCount').textContent = 
            `${this.selectedActs.length} act${this.selectedActs.length > 1 ? 's' : ''} selected`;
        const list = document.getElementById('scheduleList');
        const grouped = {};
        this.selectedActs.forEach(a => ((grouped[a.day] ||= []).push(a)));
        let html = '';
        this.festivalData.days.forEach(day => {
            (grouped[day] || [])
                .sort((a, b) => this.parseRange(a.time)[0] - this.parseRange(b.time)[0])
                .forEach(a => {
                    const stage = this.festivalData.stages[a.stage];
                    html += `
                        <div class="schedule-item">
                            <div class="schedule-item-time">${a.time}</div>
                            <div class="schedule-item-info">
                                <div class="schedule-item-artist">${a.artist}</div>
                                <div class="schedule-item-stage">${day} • ${stage?.name || a.stage}</div>
                            </div>
                            <button class="schedule-item-remove" data-artist="${a.artist}" data-stage="${a.stage}" data-day="${a.day}">
                                <i class="fas fa-times"></i>
                            </button>
                        </div>`;
                });
        });
        list.innerHTML = html || '<p>No acts selected</p>';
        list.querySelectorAll('.schedule-item-remove').forEach(btn => 
            btn.onclick = () => this.removeFromSchedule(btn.dataset.artist, btn.dataset.stage, btn.dataset.day)
        );
    }

    removeFromSchedule(artist, stage, day) {
        const i = this.selectedActs.findIndex(a => 
            a.artist === artist && a.stage === stage && a.day === day
        );
        if (i > -1) {
            this.selectedActs.splice(i, 1);
            this.saveToStorage();
            this.updateScheduleSummary();
            if (day === this.currentDay) this.renderSchedule();
        }
    }
    
    // MINI-PLAYER, NOTIFICATIONS, WEATHER & HELPERS
    setupMiniPlayer() {
        this.audioEl = document.getElementById('globalAudio');
        const playBtn = document.getElementById('miniPlayPause');
        const seek = document.getElementById('miniSeek');
        const time = document.getElementById('miniTime');
        playBtn.onclick = () => {
            if (!this.audioEl.src) return;
            this.audioEl.paused ? this.audioEl.play() : this.audioEl.pause();
        };
        this.audioEl.addEventListener('play', () => playBtn.innerHTML = '<i class="fa-solid fa-pause"></i>');
        this.audioEl.addEventListener('pause', () => playBtn.innerHTML = '<i class="fa-solid fa-play"></i>');
        this.audioEl.addEventListener('timeupdate', () => {
            if (!this.audioEl.duration || isNaN(this.audioEl.duration)) return;
            seek.value = (this.audioEl.currentTime / this.audioEl.duration) * 100;
            time.textContent = this.formatTime(this.audioEl.currentTime);
        });
        seek.oninput = () => {
            if (this.audioEl.duration) this.audioEl.currentTime = (seek.value / 100) * this.audioEl.duration;
        };
    }

    playInMiniPlayer({ src, title, artist, art }) {
        document.getElementById('miniArt').src = art || `data:image/svg+xml,${encodeURIComponent(this.placeholderSvg(48, 48, artist))}`;
        document.getElementById('miniTitle').textContent = title || 'Preview';
        document.getElementById('miniSub').textContent = artist || '';
        document.getElementById('miniPlayer').classList.remove('hidden');
        this.audioEl.src = src;
        this.audioEl.play().catch(() => this.showNotification('Tap play to start preview', 'warning'));
    }

    formatTime(sec) {
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60);
        return `${m}:${s.toString().padStart(2, '0')}`;
    }

    showNotification(message, type = 'success') {
        const n = document.createElement('div');
        n.className = `notification ${type}`;
        const icon = type === 'success' ? 'check' : type === 'warning' ? 'exclamation' : 'times';
        n.innerHTML = `<div class="notification-icon"><i class="fas fa-${icon}"></i></div><div>${message}</div>`;
        document.body.appendChild(n);
        setTimeout(() => {
            n.style.animation = 'slideIn .3s ease reverse';
            setTimeout(() => n.remove(), 300);
        }, 2200);
    }
    
    placeholderSvg(w, h, text) {
        const t = (text || 'Artist').substring(0, 2).toUpperCase();
        return `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'><rect width='100%' height='100%' fill='#e0e0e0'/><text x='50%' y='50%' text-anchor='middle' dy='.35em' fill='#556' font-size='48' font-family='Montserrat, sans-serif'>${t}</text></svg>`;
    }

    viewSchedule() {
        const s = document.getElementById('scheduleSummary');
        if (!this.selectedActs.length) {
            return this.showNotification('No acts selected yet', 'warning');
        }
        s.style.display = s.style.display === 'none' ? 'block' : 'none';
        if (s.style.display === 'block') s.scrollIntoView({ behavior: 'smooth' });
    }

    exportSchedule() {
        if (!this.selectedActs.length) {
            return this.showNotification('No acts to export', 'warning');
        }
        const blob = new Blob([JSON.stringify(this.selectedActs, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `festival-schedule-${Date.now()}.json`;
        a.click();
        URL.revokeObjectURL(url);
    }

    setupOfflineDetection() {
        const updateOnlineStatus = () => {
          this.isOnline = navigator.onLine;
          document.getElementById('offlineIndicator').classList.toggle('show', !this.isOnline);
        };
        window.addEventListener('online', updateOnlineStatus);
        window.addEventListener('offline', updateOnlineStatus);
        updateOnlineStatus();
    }

    async initWeather() {
        this.renderWeatherNote();
        await this.fetchAndRenderWeather();
    }

    toggleWeatherEdit() {
        const ed = document.getElementById('weatherEdit');
        ed.style.display = ed.style.display === 'none' ? 'grid' : 'none';
        if (ed.style.display !== 'none') {
            document.getElementById('weatherLocationInput').value = this.weatherOptions.locationQuery || '';
            document.getElementById('weatherStartDateInput').value = this.weatherOptions.startDate || '';
        }
    }

    async saveWeatherOptions() {
        const loc = document.getElementById('weatherLocationInput').value.trim();
        const date = document.getElementById('weatherStartDateInput').value;
        this.weatherOptions.locationQuery = loc;
        if (date) this.weatherOptions.startDate = date;
        document.getElementById('weatherEdit').style.display = 'none';
        await this.fetchAndRenderWeather();
    }

    renderWeatherNote() {
        const yr = this.extractYearFromName(this.festivalData.name) || new Date().getFullYear();
        document.getElementById('weatherNote').textContent = 
          `Weather by Open‑Meteo. Default dates: 1st Thu–Sun of Sep ${yr}.`;
    }

    async fetchAndRenderWeather() {
        const daysWrap = document.getElementById('weatherDays');
        const dr = document.getElementById('weatherDateRange');
        const locEl = document.getElementById('weatherLocation');
        const srcTag = document.getElementById('weatherSourceTag');

        daysWrap.innerHTML = `<div style="grid-column:1/-1;color:#6b7b88;">Loading weather...</div>`;

        const dates = this.datesFromStart(this.weatherOptions.startDate, 4);
        dr.textContent = ` • ${this.formatRangeLabel(dates)}`;

        try {
          const geo = await this.geocodeSmart(this.weatherOptions.locationQuery);
          locEl.textContent = geo.display || this.weatherOptions.locationQuery || FESTIVAL_COORDS.name;
          const daysToStart = this.daysAhead(dates[0]);
          const withinForecast = daysToStart <= 16 && daysToStart > -2;
          let data = null;
          if (withinForecast) {
            srcTag.textContent = ' • Forecast';
            const url = this.buildForecastURL({ lat: geo.lat, lon: geo.lon, start: dates[0], end: dates[3] });
            const res = await fetch(url);
            if (!res.ok) throw new Error(`Forecast error: ${res.status}`);
            data = await res.json().then(j => j.daily);
          } else {
            srcTag.textContent = ' • Historical (last year)';
            const prevStart = new Date(dates[0]); prevStart.setFullYear(prevStart.getFullYear() - 1);
            const prevEnd = new Date(dates[3]); prevEnd.setFullYear(prevEnd.getFullYear() - 1);
            const url = this.buildArchiveURL({ lat: geo.lat, lon: geo.lon, start: prevStart.toISOString().slice(0, 10), end: prevEnd.toISOString().slice(0, 10) });
            const res = await fetch(url);
            if (!res.ok) throw new Error(`Archive error: ${res.status}`);
            data = await res.json().then(j => j.daily);
          }
          if (!data?.time?.length) throw new Error('No daily weather data');

          daysWrap.innerHTML = '';
          for (let i = 0; i < data.time.length; i++) {
            const date = withinForecast ? data.time[i] : dates[i] || data.time[i];
            const code = data.weathercode[i];
            const tmax = Math.round(data.temperature_2m_max[i]);
            const tmin = Math.round(data.temperature_2m_min[i]);
            const prcp = Math.round(data.precipitation_sum?.[i] ?? 0);
            const wind = Math.round(data.windspeed_10m_max?.[i] ?? 0);
            const { label, icon } = this.mapWeatherCode(code);
            daysWrap.innerHTML += `
              <div class="weather-card">
                <div class="w-icon"><i class="fa-solid ${icon}"></i></div>
                <div class="w-main">
                  <div class="w-day">${this.shortDay(date)} ${this.niceDate(date)}</div>
                  <div class="w-desc">${label.replace('Mainly ', '')} • 💨 ${wind} km/h • ☔ ${prcp} mm</div>
                </div>
                <div class="w-temp">${tmax}° / ${tmin}°</div>
              </div>`;
          }
        } catch (e) {
            console.warn('Weather error', e);
            daysWrap.innerHTML = `<div style="grid-column:1/-1;color:#e74c3c;">Couldn't load weather.</div>`;
        }
    }
    
    // Date and time helpers
    extractYearFromName(name) { return (name || '').match(/(20\d{2})/) ? +RegExp.$1 : new Date().getFullYear(); }
    computeDefaultStartDate(year) {
        const d = new Date(Date.UTC(year, 8, 1));
        d.setDate(1 + (4 - d.getUTCDay() + 7) % 7);
        return d.toISOString().slice(0, 10);
    }
    datesFromStart(start, n = 4) { return Array.from({length:n}, (_,i) => { const d=new Date(start); d.setDate(d.getDate()+i); return d.toISOString().slice(0,10) }) }
    daysAhead(dateStr) { return Math.ceil((Date.parse(dateStr) - Date.now()) / 86400000) }
    shortDay(s) { return new Date(s + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short' }) }
    niceDate(s) { return new Date(s + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) }
    formatRangeLabel(dates) { return `${this.niceDate(dates[0])}–${this.niceDate(dates[dates.length-1])}` }
    mapWeatherCode(code) {
        const map = {
          0: { label: 'Clear', icon: 'fa-sun' }, 1: { label: 'Mainly clear', icon: 'fa-cloud-sun' },
          2: { label: 'Partly cloudy', icon: 'fa-cloud-sun' }, 3: { label: 'Overcast', icon: 'fa-cloud' },
          45: { label: 'Fog', icon: 'fa-smog' }, 48: { label: 'Rime fog', icon: 'fa-smog' },
          51: { label: 'Light drizzle', icon: 'fa-cloud-rain' }, 53: { label: 'Drizzle', icon: 'fa-cloud-rain' },
          55: { label: 'Dense drizzle', icon: 'fa-cloud-rain' }, 61: { label: 'Slight rain', icon: 'fa-cloud-showers-heavy' },
          63: { label: 'Rain', icon: 'fa-cloud-showers-heavy' }, 65: { label: 'Heavy rain', icon: 'fa-cloud-showers-heavy' },
          71: { label: 'Snow', icon: 'fa-snowflake' }, 73: { label: 'Snow', icon: 'fa-snowflake' },
          75: { label: 'Heavy snow', icon: 'fa-snowflake' }, 80: { label: 'Rain showers', icon: 'fa-cloud-showers-heavy' },
          81: { label: 'Rain showers', icon: 'fa-cloud-showers-heavy' }, 82: { label: 'Heavy showers', icon: 'fa-cloud-showers-heavy' },
          95: { label: 'Thunderstorm', icon: 'fa-cloud-bolt' }
        };
        return map[code] || { label: 'Weather', icon: 'fa-cloud' };
    }
    buildForecastURL({ lat, lon, start, end }) {
        const params = new URLSearchParams({ latitude: lat, longitude: lon, start_date: start, end_date: end, timezone: TIMEZONE, daily: 'weathercode,temperature_2m_max,temperature_2m_min,precipitation_sum,windspeed_10m_max', windspeed_unit: 'kmh' });
        return `${FORECAST_BASE}?${params.toString()}`;
    }
    buildArchiveURL({ lat, lon, start, end }) {
        const params = new URLSearchParams({ latitude: lat, longitude: lon, start_date: start, end_date: end, timezone: TIMEZONE, daily: 'weathercode,temperature_2m_max,temperature_2m_min,precipitation_sum,windspeed_10m_max', windspeed_unit: 'kmh' });
        return `${ARCHIVE_BASE}?${params.toString()}`;
    }
    async geocodeSmart(query) {
        if (!query?.trim()) return { ...FESTIVAL_COORDS, display: FESTIVAL_COORDS.name };
        try {
            const url = `${GEOCODE_BASE}?${new URLSearchParams({ name: query, count: 1 })}`;
            const r = await fetch(url);
            if (!r.ok) throw new Error('Geocode failed');
            const j = await r.json();
            const g = j?.results?.[0];
            if (g) return { lat: g.latitude, lon: g.longitude, display: `${g.name}${g.country ? ', '+g.country : ''}` };
        } catch (e) {
            console.warn('Geocoding error, falling back', e);
        }
        return { ...FESTIVAL_COORDS, display: FESTIVAL_COORDS.name };
    }
}

// This should be the only code outside of the class
document.addEventListener('DOMContentLoaded', () => {
    const app = new FestivalApp();
    app.init();
});