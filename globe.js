(() => {
    const container = document.getElementById("globe-container");
    const message = document.getElementById("globe-message");
    const status = document.getElementById("globe-data-status");
    const details = document.getElementById("visitor-details");
    const emptyDetails = document.getElementById("visitor-empty");
    const countryFilter = document.getElementById("country-filter");
    const platformFilter = document.getElementById("platform-filter");
    const dateFrom = document.getElementById("date-from");
    const dateTo = document.getElementById("date-to");

    let globe;
    let records = [];
    let locatedRecords = [];
    let selectedRecord = null;
    let globeAvailable = false;

    const unknown = "Unknown";
    function safeText(value, fallback = unknown) {
        if (typeof value !== "string" && typeof value !== "number") {
            return fallback;
        }
        const text = String(value).trim();
        return text && !["null", "undefined", "unknown (bot)", "not provided"].includes(
            text.toLowerCase()
        ) ? text : fallback;
    }

    function parseObject(value) {
        if (value && typeof value === "object" && !Array.isArray(value)) {
            return value;
        }
        if (typeof value !== "string") return null;
        try {
            const parsed = JSON.parse(value);
            return parsed && typeof parsed === "object" && !Array.isArray(parsed)
                ? parsed
                : null;
        } catch {
            return null;
        }
    }

    function coordinatesFor(row) {
        const position = parseObject(row.geolocation);
        if (!position) return null;
        if (
            (typeof position.latitude !== "number" &&
                typeof position.latitude !== "string") ||
            (typeof position.longitude !== "number" &&
                typeof position.longitude !== "string") ||
            String(position.latitude).trim() === "" ||
            String(position.longitude).trim() === ""
        ) {
            return null;
        }
        const lat = Number(position.latitude);
        const lng = Number(position.longitude);
        if (
            !Number.isFinite(lat) || lat < -90 || lat > 90 ||
            !Number.isFinite(lng) || lng < -180 || lng > 180
        ) {
            return null;
        }
        return { lat, lng };
    }

    function dateKey(value) {
        const match = typeof value === "string" &&
            value.match(/^(\d{4}-\d{2}-\d{2})/);
        return match ? match[1] : "";
    }

    function parseDate(value) {
        if (typeof value !== "string" || !value.trim()) return null;
        const eastern = value.match(
            /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}) (?:Eastern Standard Time|EST)$/
        );
        const normalized = eastern
            ? `${eastern[1]}T${eastern[2]}-05:00`
            : value.replace(
                /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) Eastern Daylight Time$/,
                "$1T$2-04:00"
            );
        const parsed = new Date(normalized);
        return Number.isNaN(parsed.getTime()) ? null : parsed;
    }

    function formatDate(value) {
        const parsed = parseDate(value);
        if (!parsed) return safeText(value, "Not available");
        return new Intl.DateTimeFormat(undefined, {
            dateStyle: "medium",
            timeStyle: "short"
        }).format(parsed);
    }

    function readableBrowser(value) {
        const raw = safeText(value, unknown);
        if (/g\*+le chrome/i.test(raw)) return "Google Chrome";
        if (/^chrome$/i.test(raw)) return "Google Chrome";
        return raw;
    }

    function readableOperatingSystem(value) {
        const raw = safeText(value, unknown);
        if (/^windows 10\/11$/i.test(raw)) return "Windows 10 / 11";
        if (/^mac os x$/i.test(raw)) return "macOS";
        return raw;
    }

    function readableCountry(value) {
        const country = safeText(value, "");
        if (!/^[A-Z]{2}$/.test(country)) return country;
        try {
            return new Intl.DisplayNames([navigator.language], {
                type: "region"
            }).of(country) || country;
        } catch {
            return country;
        }
    }

    function locationInfo(record) {
        const location = parseObject(record.location);
        const city = safeText(location?.city, "");
        const region = safeText(location?.region, "");
        const country = readableCountry(location?.country);
        const readable = [city, region, country]
            .filter(Boolean)
            .filter((part, index, list) => list.indexOf(part) === index)
            .join(", ");
        const plainLocation = safeText(record.location, "");
        const label = readable || (
            /^[\[{]/.test(plainLocation)
                ? "Location unavailable"
                : plainLocation || "Location unavailable"
        );
        const countryName = country ||
            readableCountry(safeText(location?.country_code, ""));
        return {
            label,
            country: countryName,
            source: safeText(location?.source, "")
        };
    }

    function normalizeRecord(row, index) {
        const coordinates = coordinatesFor(row);
        const location = locationInfo(row);
        const platform = String(row.platform || "").toLowerCase();
        return {
            key: `visitor-${index}`,
            row,
            coordinates,
            location,
            platform: platform === "local"
                ? "Local"
                : platform === "cloudflare"
                    ? "Cloudflare"
                    : safeText(row.platform, unknown),
            visits: Math.max(1, Number(row.visits) || 1),
            date: safeText(row.date, "")
        };
    }

    function initializeGlobe() {
        if (typeof window.Globe !== "function") {
            setMessage("The 3D globe library could not be loaded. Check your connection and reload.");
            setStatus("Globe library unavailable", "error");
            return false;
        }
        try {
            globe = window.Globe()(container)
                .backgroundColor("rgba(0, 0, 0, 0)")
                .globeImageUrl("https://unpkg.com/three-globe@2.45.0/example/img/earth-blue-marble.jpg")
                .bumpImageUrl("https://unpkg.com/three-globe@2.45.0/example/img/earth-topology.png")
                .showAtmosphere(true)
                .atmosphereColor("#83bfff")
                .atmosphereAltitude(0.19)
                .width(container.clientWidth)
                .height(container.clientHeight)
                .htmlElementsData([])
                .htmlLat("lat")
                .htmlLng("lng")
                .htmlAltitude(0.02)
                .htmlElement(marker => {
                    const element = document.createElement("button");
                    element.type = "button";
                    const platforms = new Set(
                        marker.records.map(record => record.platform)
                    );
                    element.className = [
                        "visitor-globe-marker",
                        marker.records.length > 1
                            ? platforms.has("Local") && platforms.has("Cloudflare")
                                ? "is-mixed"
                                : platforms.has("Local")
                                    ? "is-local"
                                    : "is-cloudflare"
                            : marker.records[0].platform === "Local"
                            ? "is-local"
                            : marker.records[0].platform === "Cloudflare"
                                ? "is-cloudflare"
                                : "is-other",
                        marker.records.length > 1 ? "has-count" : "",
                        marker.selected ? "is-selected" : ""
                    ].filter(Boolean).join(" ");
                    if (marker.records.length > 1) {
                        element.textContent = String(marker.records.length);
                    }
                    element.dataset.visitorKeys =
                        marker.records.map(record => record.key).join(",");
                    const location = marker.records[0].location.label;
                    const label = marker.records.length > 1
                        ? `View ${marker.records.length} visitors at ${location}`
                        : `Select ${location}, ${marker.records[0].platform} visitor`;
                    element.setAttribute(
                        "aria-label",
                        label
                    );
                    element.title = label;
                    element.addEventListener("click", event => {
                        event.stopPropagation();
                        if (marker.records.length > 1) {
                            showLocationGroup(marker.records);
                        } else {
                            selectRecord(marker.records[0]);
                        }
                    });
                    return element;
                })
                .htmlTransitionDuration(180);

            const controls = globe.controls();
            controls.autoRotate = false;
            controls.enableDamping = true;
            controls.dampingFactor = 0.08;
            globe.pointOfView({ lat: 18, lng: 8, altitude: 2.45 }, 0);
            globeAvailable = true;
            return true;
        } catch (error) {
            console.error("Unable to initialize the visitor globe:", error);
            setMessage("The 3D globe could not be initialized in this browser.");
            setStatus("Globe unavailable", "error");
            return false;
        }
    }

    function setMessage(text, visible = true) {
        message.textContent = text;
        message.classList.toggle("is-visible", visible);
    }

    function setStatus(text, state = "ready") {
        status.classList.toggle("is-error", state === "error");
        status.classList.toggle("is-loading", state === "loading");
        status.querySelector(".globe-status-dot").hidden = state === "loading";
        status.lastChild.textContent = ` ${text}`;
    }

    function updateCountryOptions() {
        const selected = countryFilter.value;
        const countries = new Map();
        for (const record of locatedRecords) {
            if (!record.location.country) continue;
            const key = record.location.country;
            countries.set(key, key);
        }
        countryFilter.replaceChildren(new Option("All countries", "all"));
        [...countries.keys()]
            .sort((a, b) => a.localeCompare(b))
            .forEach(country => countryFilter.add(new Option(country, country)));
        countryFilter.value = countries.has(selected) ? selected : "all";
    }

    function filteredRecords() {
        const source = platformFilter.value;
        const country = countryFilter.value;
        const from = dateFrom.value;
        const to = dateTo.value;
        return locatedRecords.filter(record => {
            if (source !== "all" && record.platform.toLowerCase() !== source) {
                return false;
            }
            if (country !== "all" && record.location.country !== country) {
                return false;
            }
            const key = dateKey(record.date);
            if (from && (!key || key < from)) return false;
            if (to && (!key || key > to)) return false;
            return true;
        });
    }

    function groupCoincidentVisitors(filtered) {
        const groups = new Map();
        for (const record of filtered) {
            const { lat, lng } = record.coordinates;
            const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
            const group = groups.get(key) || {
                lat,
                lng,
                records: []
            };
            group.records.push(record);
            groups.set(key, group);
        }

        return [...groups.values()].map(group => ({
            ...group,
            selected: group.records.includes(selectedRecord)
        }));
    }

    function updateStatistics(filtered) {
        const localCount = filtered.filter(record => record.platform === "Local").length;
        const cloudflareCount = filtered.filter(
            record => record.platform === "Cloudflare"
        ).length;
        document.getElementById("stat-total").textContent =
            locatedRecords.length.toLocaleString();
        document.getElementById("stat-local").textContent = localCount.toLocaleString();
        document.getElementById("stat-cloudflare").textContent =
            cloudflareCount.toLocaleString();
        document.getElementById("stat-visible").textContent =
            filtered.length.toLocaleString();
        document.getElementById("stat-excluded").textContent =
            (records.length - locatedRecords.length).toLocaleString();
    }

    function refreshGlobe() {
        const filtered = filteredRecords();
        updateStatistics(filtered);

        if (selectedRecord && !filtered.includes(selectedRecord)) {
            showEmptyDetails();
        }
        if (globeAvailable) {
            globe.htmlElementsData(groupCoincidentVisitors(filtered));
        }

        if (records.length === 0) {
            setMessage("No visitor records have been returned from D1.");
        } else if (locatedRecords.length === 0) {
            setMessage("No saved coordinates yet. Visitors without coordinates are excluded; positions are never guessed.");
        } else if (filtered.length === 0) {
            setMessage("No visitors match these filters.");
        } else {
            setMessage("", false);
        }
    }

    function putDetail(id, value, fallback = "Not available") {
        document.getElementById(id).textContent = safeText(value, fallback);
    }

    function showEmptyDetails() {
        selectedRecord = null;
        updateMarkerSelection();
        document.getElementById("visitor-group-picker").hidden = true;
        document.getElementById("visitor-title").textContent = "Select a marker";
        document.getElementById("visitor-platform-badge").textContent = "—";
        details.hidden = true;
        emptyDetails.hidden = false;
    }

    function showLocationGroup(group) {
        selectedRecord = null;
        updateMarkerSelection();
        details.hidden = true;
        emptyDetails.hidden = true;
        const picker = document.getElementById("visitor-group-picker");
        const heading = document.getElementById("visitor-group-heading");
        const list = document.getElementById("visitor-group-list");
        document.getElementById("visitor-title").textContent =
            `${group.length.toLocaleString()} visitors at ${group[0].location.label}`;
        document.getElementById("visitor-platform-badge").textContent = "Multiple";
        heading.textContent = "Choose a visitor record at this location.";
        list.replaceChildren();

        for (const record of group) {
            const option = document.createElement("button");
            option.type = "button";
            option.className = "visitor-group-option";
            option.setAttribute(
                "aria-label",
                `Select ${record.platform} visitor ${safeText(record.row.ip, "")}`
            );
            const visitor = document.createElement("strong");
            visitor.textContent = `${record.platform} · ${readableBrowser(record.row.browser)}`;
            const ip = document.createElement("span");
            ip.textContent = safeText(record.row.ip, "IP address not available");
            option.append(visitor, ip);
            option.addEventListener("click", () => selectRecord(record));
            list.append(option);
        }
        picker.hidden = false;
    }

    function updateMarkerSelection() {
        for (const marker of container.querySelectorAll(".visitor-globe-marker")) {
            const visitorKeys = marker.dataset.visitorKeys.split(",");
            marker.classList.toggle(
                "is-selected",
                Boolean(selectedRecord && visitorKeys.includes(selectedRecord.key))
            );
        }
    }

    function selectRecord(record) {
        selectedRecord = record;
        updateMarkerSelection();
        const row = record.row;
        const browser = readableBrowser(row.browser);
        const os = readableOperatingSystem(row.operating_system);
        const device = /android|ios|iphone|ipad|mobile/i.test(os)
            ? "Mobile / tablet"
            : os === unknown
                ? unknown
                : "Desktop / laptop";
        const location = record.location;
        const accuracy = Number(row.geo_accuracy);

        document.getElementById("visitor-title").textContent =
            location.label === "Location unavailable"
                ? "Visitor details"
                : location.label;
        document.getElementById("visitor-platform-badge").textContent =
            record.platform;
        putDetail("detail-location", location.label);
        putDetail("detail-ip", row.ip);
        putDetail("detail-browser", browser);
        putDetail("detail-os", os);
        putDetail("detail-device", device);
        putDetail(
            "detail-location-source",
            Number.isFinite(accuracy) && accuracy > 0
                ? `Browser-provided position · reported precision ±${Math.round(accuracy).toLocaleString()} m.`
                : location.source === "Cloudflare IP geolocation"
                    ? "Approximate IP-based location from Cloudflare."
                    : "Coordinates are stored with this visitor record; precision was not recorded."
        );
        putDetail("detail-first-visit", formatDate(row.date));
        putDetail("detail-visits", `${record.visits.toLocaleString()} recorded`);
        putDetail(
            "detail-last-visit",
            "Not available — D1 stores the first recorded date and an aggregate visit count."
        );
        putDetail("detail-page", row.page);
        putDetail("detail-referrer", row.referrer);
        const language = safeText(row.language, "");
        putDetail(
            "detail-language",
            language ? language.split(",")[0].replace(/;q=.*$/i, "").trim() : ""
        );
        putDetail("detail-architecture", row.architecture);
        putDetail("detail-browser-version", row.browser_version);
        putDetail("detail-platform-version", row.platform_version_hint);

        emptyDetails.hidden = true;
        document.getElementById("visitor-group-picker").hidden = true;
        details.hidden = false;
        if (globeAvailable) {
            globe.pointOfView({
                lat: record.coordinates.lat,
                lng: record.coordinates.lng,
                altitude: 1.65
            }, 850);
            refreshGlobe();
        }
    }

    async function loadVisitors() {
        setStatus("Loading D1 records", "loading");
        try {
            const response = await fetch("/api/visitor-globe", {
                headers: { Accept: "application/json" },
                cache: "no-store"
            });
            if (!response.ok) {
                let detail = "";
                try {
                    const body = await response.json();
                    detail = body.error ? `: ${body.error}` : "";
                } catch {
                    // Report the HTTP status when the server did not return JSON.
                }
                throw new Error(`Request failed (${response.status})${detail}`);
            }
            const result = await response.json();
            if (!Array.isArray(result)) {
                throw new Error("D1 returned visitor data in an unexpected format.");
            }

            records = result.map(normalizeRecord);
            locatedRecords = records.filter(record => record.coordinates);
            updateCountryOptions();
            refreshGlobe();
            setStatus(`${records.length.toLocaleString()} D1 records`);
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            setMessage(`Unable to load visitor records from D1: ${reason}`);
            setStatus("D1 data unavailable", "error");
            console.error("Unable to load visitor globe data from D1:", error);
        }
    }

    function handleFilterChange() {
        if (!document.getElementById("visitor-group-picker").hidden) {
            showEmptyDetails();
        }
        refreshGlobe();
    }

    platformFilter.addEventListener("change", handleFilterChange);
    countryFilter.addEventListener("change", handleFilterChange);
    dateFrom.addEventListener("change", handleFilterChange);
    dateTo.addEventListener("change", handleFilterChange);
    document.getElementById("reset-view").addEventListener("click", () => {
        platformFilter.value = "all";
        countryFilter.value = "all";
        dateFrom.value = "";
        dateTo.value = "";
        showEmptyDetails();
        if (globeAvailable) {
            globe.pointOfView({ lat: 18, lng: 8, altitude: 2.45 }, 850);
        }
        refreshGlobe();
    });

    const resizeObserver = new ResizeObserver(() => {
        if (!globeAvailable) return;
        globe.width(container.clientWidth).height(container.clientHeight);
    });
    resizeObserver.observe(container);

    initializeGlobe();
    loadVisitors();
})();
