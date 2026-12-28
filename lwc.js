const STORAGE_KEY = 'lwc-locations';
const LEGACY_STORAGE_KEY = 'locations';
const SHOW_LOCAL_KEY = 'lwc-show-local';
const DEFAULT_LOCATIONS = [
    { name: "東京", id: "Asia/Tokyo" },
    { name: "UTC", id: "UTC" },
    { name: "ニューヨーク", id: "America/New_York" },
    { name: "ロサンゼルス", id: "America/Los_Angeles" },
    { name: "ロンドン", id: "Europe/London" },
];

// Global state
let locations = [];
let showLocal = false;
let initialized = false;
let dragSrcIndex = null;
let redrawTimer = null;
let cachedLocalTz = null;
let cachedLocalCanonicalTz = null;

function defaultLocations() {
    return DEFAULT_LOCATIONS.map((entry) => ({ ...entry }));
}

function parseLocations(raw) {
    if (!raw) {
        return null;
    }
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
            return null;
        }
        const valid = parsed.filter(
            (entry) => entry && typeof entry.name === 'string' && typeof entry.id === 'string'
        );
        if (valid.length !== parsed.length) {
            console.warn('Dropped malformed location entries from storage.');
        }
        return valid;
    } catch (e) {
        console.error('Failed to parse saved locations from storage:', e);
        return null;
    }
}

function isValidTimeZone(tzId) {
    try {
        Temporal.Now.instant().toZonedDateTimeISO(tzId);
        return true;
    } catch (e) {
        return false;
    }
}

function canonicalTimeZone(tzId) {
    try {
        return new Intl.DateTimeFormat('en-US', { timeZone: tzId }).resolvedOptions().timeZone;
    } catch (e) {
        return tzId;
    }
}

// Save locations to localStorage, returning whether the write succeeded
function writeLocations(nextLocations) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(nextLocations));
        return true;
    } catch (e) {
        console.error('Failed to save locations to storage:', e);
        return false;
    }
}

function commitLocations(nextLocations) {
    if (!writeLocations(nextLocations)) {
        alert('Failed to save location changes to browser storage.');
        return false;
    }
    locations = nextLocations;
    return true;
}

// Load locations from localStorage (migrating once from legacy key) or use defaults
function loadLocations() {
    let storedRaw = null;
    try {
        storedRaw = localStorage.getItem(STORAGE_KEY);
    } catch (e) {
        console.error('Failed to read saved locations from storage:', e);
        locations = defaultLocations();
        return;
    }

    const stored = parseLocations(storedRaw);
    if (stored !== null) {
        locations = stored;
        return;
    }

    if (storedRaw === null) {
        try {
            const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
            const legacy = parseLocations(legacyRaw);
            if (legacy !== null) {
                locations = legacy;
                if (writeLocations(legacy)) {
                    localStorage.removeItem(LEGACY_STORAGE_KEY);
                }
                return;
            }
        } catch (e) {
            console.error('Failed to migrate legacy locations from storage:', e);
        }
    }

    locations = defaultLocations();
}

function applyShowLocal() {
    const wcList = document.getElementById('wc-list');
    if (wcList) {
        wcList.classList.toggle('show-local', showLocal);
    }
    const checkbox = document.getElementById('showLocal');
    if (checkbox) {
        checkbox.checked = showLocal;
    }
}

function loadShowLocal() {
    try {
        showLocal = localStorage.getItem(SHOW_LOCAL_KEY) === 'true';
    } catch (e) {
        console.error('Failed to read show-local setting from storage:', e);
        showLocal = false;
    }
    applyShowLocal();
}

function toggleShowLocal() {
    if (!initialized) {
        return;
    }
    const checkbox = document.getElementById('showLocal');
    const nextValue = Boolean(checkbox && checkbox.checked);
    try {
        localStorage.setItem(SHOW_LOCAL_KEY, String(nextValue));
    } catch (e) {
        console.error('Failed to save show-local setting to storage:', e);
        alert('Failed to save setting to browser storage.');
        applyShowLocal();
        return;
    }
    showLocal = nextValue;
    applyShowLocal();
}

// Toggle the settings panel
function toggleSettings() {
    const panel = document.getElementById('settings-panel');
    panel.classList.toggle('hidden');
    const wcList = document.getElementById('wc-list');
    if (panel.classList.contains('hidden')) {
        wcList.classList.remove('edit-mode');
    } else {
        wcList.classList.add('edit-mode');
    }
}



// Add a new location
function addLocation(event) {
    event.preventDefault();
    if (!initialized) {
        return;
    }
    const newName = document.getElementById('newName').value;
    const newId = document.getElementById('newId').value.trim();
    if (!isValidTimeZone(newId)) {
        alert(`'${newId}' is not a valid timezone.`);
        return;
    }
    if (!commitLocations([...locations, { name: newName, id: newId }])) {
        return;
    }
    draw_clocks();
    redraw_clock();
    document.getElementById('newName').value = '';
    document.getElementById('newId').value = '';
    const suggestionsPanel = document.getElementById('tz-suggestions');
    suggestionsPanel.innerHTML = '';
    suggestionsPanel.style.display = 'none';
}

// Remove a location
function removeLocation(index) {
    if (!initialized || index < 0 || index >= locations.length) {
        return;
    }
    const nextLocations = locations.slice();
    nextLocations.splice(index, 1);
    if (!commitLocations(nextLocations)) {
        return;
    }
    draw_clocks();
    redraw_clock();
}

// Drag and drop functions
function handleDragStart(e) {
    const index = Number.parseInt(this.dataset.index, 10);
    if (!Number.isInteger(index) || index < 0 || index >= locations.length) {
        e.preventDefault();
        return;
    }
    this.style.opacity = '0.4';
    dragSrcIndex = index;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
}

function handleDragOver(e) {
    if (dragSrcIndex === null) {
        return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
}

function handleDragEnter(e) {
    if (dragSrcIndex === null) {
        return;
    }
    this.classList.add('over');
}

function handleDragLeave(e) {
    this.classList.remove('over');
}

function handleDrop(e) {
    if (dragSrcIndex === null) {
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    const srcIndex = dragSrcIndex;
    const destIndex = Number.parseInt(this.dataset.index, 10);
    dragSrcIndex = null;
    if (
        !Number.isInteger(destIndex) ||
        srcIndex < 0 || srcIndex >= locations.length ||
        destIndex < 0 || destIndex >= locations.length ||
        srcIndex === destIndex
    ) {
        return;
    }
    const nextLocations = locations.slice();
    const [item] = nextLocations.splice(srcIndex, 1);
    nextLocations.splice(destIndex, 0, item);
    commitLocations(nextLocations);
}

function handleDragEnd(e) {
    dragSrcIndex = null;
    this.style.opacity = '1';
    const items = document.querySelectorAll('#wc-list .wc');
    items.forEach(function (item) {
        item.classList.remove('over');
    });
    draw_clocks();
    redraw_clock();
}

function relative_offset_string(targetTz)
{
    const targetZdt = Temporal.Now.zonedDateTimeISO(targetTz);
    const localZdt = Temporal.Now.zonedDateTimeISO();
    const diffSeconds = (targetZdt.offsetNanoseconds - localZdt.offsetNanoseconds) / 1e9;

    if (diffSeconds === 0) return "";

    const sign = diffSeconds > 0 ? "+" : "-";
    const absDiff = Math.abs(diffSeconds);
    const h = Math.floor(absDiff / 3600);
    const m = Math.floor((absDiff % 3600) / 60);

    return sign + (m === 0 ? `${h}H` : `${h}H${m}`);
}

function draw_local_date(zdt, dateWidget)
{
    dateWidget.textContent = zdt.toLocaleString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric'
    });
}

function draw_local_clock(zdt, clockWidget)
{
    clockWidget.textContent = zdt.toPlainTime().toString({ precision: 'second' });
}

function reschedule(millis)
{
    clearTimeout(redrawTimer);
    redrawTimer = setTimeout(redraw_clock, millis);
}

function redraw_clock()
{
    const now = Temporal.Now.instant();
    let instant = now.epochMilliseconds;

    let millis = (instant % 1000);
    instant -= millis;
    if (500 < millis)
        instant += 1000;
    millis = 1000 - millis;

    const snappedInstant = Temporal.Instant.fromEpochMilliseconds(instant);
    const localTz = Temporal.Now.timeZoneId();
    if (localTz !== cachedLocalTz) {
        cachedLocalTz = localTz;
        cachedLocalCanonicalTz = canonicalTimeZone(localTz);
    }
    const localZdt = snappedInstant.toZonedDateTimeISO(localTz);

    for (const w of document.querySelectorAll("div.wc-local-date"))
        draw_local_date(localZdt, w);
    for (const w of document.querySelectorAll("div.wc-local-clock"))
        draw_local_clock(localZdt, w);
    for (const w of document.querySelectorAll("div.wc"))
        w.mydraw(snappedInstant, cachedLocalCanonicalTz);

    reschedule(millis);
}

function new_elem_class_in(elemName, className, parent)
{
    var elem = document.createElement(elemName);
    elem.setAttribute("class", className);
    parent.appendChild(elem);
    return elem;
}

function create_wc_widget(tzrow, index, parent)
{
    var wc = new_elem_class_in("div", "wc", parent);
    wc.setAttribute('draggable', true);
    wc.dataset.index = index;

    var wc_l = new_elem_class_in("div", "wc-l", wc);

    var wc_tz_name = new_elem_class_in("div", "wc-tz-name", wc_l);
    var wc_tz_ofs = new_elem_class_in("div", "wc-tz-ofs", wc_l);
    var wc_tz_id = new_elem_class_in("div", "wc-tz-id", wc_l);

    var removeBtn = new_elem_class_in("button", "remove-button", wc);
    removeBtn.textContent = 'X';
    removeBtn.onclick = () => removeLocation(index);

    wc_tz_name.textContent = tzrow.name;
    if (isValidTimeZone(tzrow.id)) {
        const canonicalTz = canonicalTimeZone(tzrow.id);
        wc_tz_id.textContent = tzrow.id;

        var wc_r = new_elem_class_in("div", "wc-r", wc);
        var wc_time = new_elem_class_in("div", "wc-time", wc_r);

        wc.mydraw = (instant, localCanonicalTz) => {
            const zdt = instant.toZonedDateTimeISO(tzrow.id);
            wc_time.textContent = zdt.toPlainTime().toString().slice(0, 5);
            wc_tz_ofs.textContent = relative_offset_string(tzrow.id);
            wc.classList.toggle('is-local', canonicalTz === localCanonicalTz);
        };
    } else {
        wc.classList.add("invalid");
        wc_tz_id.textContent = `${tzrow.id} (invalid)`;
        wc.mydraw = () => {}; // empty mydraw
    }

    // Add drag and drop event listeners
    wc.addEventListener('dragstart', handleDragStart, false);
    wc.addEventListener('dragenter', handleDragEnter, false);
    wc.addEventListener('dragover', handleDragOver, false);
    wc.addEventListener('dragleave', handleDragLeave, false);
    wc.addEventListener('drop', handleDrop, false);
    wc.addEventListener('dragend', handleDragEnd, false);

    return wc;
}

function draw_clocks() {
    var wc_list = document.getElementById("wc-list");
    while (wc_list.firstChild)
        wc_list.removeChild(wc_list.firstChild);

    locations.forEach((e, i) => {
        create_wc_widget(e, i, wc_list);
    });
}

function initialize ()
{
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('sw.js').
            then(
                function(registration) {
                    console.log('Service Worker Registered');
                },
                function(error) {
                    console.log('Service Worker Registration Failed');
                },
            );
    }

    if (navigator.storage && navigator.storage.persist) {
        navigator.storage.persist().then(
            (granted) => console.log(`Persistent storage ${granted ? 'granted' : 'not granted'}`),
            (error) => console.warn('Persistent storage request failed:', error)
        );
    }

    loadLocations();
    loadShowLocal();
    initialized = true;
    draw_clocks();
    redraw_clock();

    window.addEventListener('storage', (e) => {
        if (e.storageArea !== localStorage) {
            return;
        }
        if (e.key === STORAGE_KEY || e.key === null) {
            dragSrcIndex = null;
            loadLocations();
            draw_clocks();
            redraw_clock();
        }
        if (e.key === SHOW_LOCAL_KEY || e.key === null) {
            loadShowLocal();
        }
    });

    window.addEventListener('pageshow', (e) => {
        if (e.persisted) {
            dragSrcIndex = null;
            loadLocations();
            loadShowLocal();
            draw_clocks();
            redraw_clock();
        }
    });

    const timezoneInput = document.getElementById('newId');
    const suggestionsPanel = document.getElementById('tz-suggestions');
    const timezones = Intl.supportedValuesOf('timeZone');

    timezoneInput.addEventListener('input', () => {
        const inputText = timezoneInput.value.toLowerCase();
        suggestionsPanel.innerHTML = '';
        if (inputText.length === 0) {
            suggestionsPanel.style.display = 'none';
            return;
        }

        const suggestions = timezones.filter(tz => tz.toLowerCase().includes(inputText));

        suggestions.slice(0, 10).forEach(tz => {
            const suggestionDiv = document.createElement('div');
            suggestionDiv.textContent = tz;
            suggestionDiv.classList.add('tz-suggestion');
            suggestionDiv.addEventListener('click', () => {
                timezoneInput.value = tz;
                suggestionsPanel.style.display = 'none';
            });
            suggestionsPanel.appendChild(suggestionDiv);
        });

        if (suggestions.length > 0) {
            suggestionsPanel.style.display = 'block';
        } else {
            suggestionsPanel.style.display = 'none';
        }
    });

    document.addEventListener('click', (e) => {
        if (e.target !== timezoneInput && e.target.parentNode !== suggestionsPanel) {
            suggestionsPanel.style.display = 'none';
        }
    });
}

window.addEventListener('load', initialize);
