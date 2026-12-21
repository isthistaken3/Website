(() => {
    if (!window.isSecureContext || !navigator.geolocation) {
        console.warn(
            "Geolocation requires HTTPS or a trusted local origin."
        );
        return;
    }

    navigator.geolocation.getCurrentPosition(async position => {
        const geolocation = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude
        };
        const geoAccuracy = position.coords.accuracy;

        try {
            const response = await fetch("/api/geolocation", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    geolocation,
                    geo_accuracy: geoAccuracy
                })
            });
            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.error || `Request failed (${response.status}).`);
            }
        } catch (error) {
            console.error(
                "Could not save browser geolocation:",
                error instanceof Error ? error.message : String(error)
            );
        }
    }, error => {
        console.warn("Browser geolocation request was not granted:", error.message);
    }, {
        enableHighAccuracy: false,
        maximumAge: 60000,
        timeout: 15000
    });
})();
