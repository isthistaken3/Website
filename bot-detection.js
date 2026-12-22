(() => {
    const webdriver = navigator.webdriver === true;

    fetch("/api/bot-detection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            webdriver,
            javascript_confirmed: true
        }),
        cache: "no-store"
    }).catch(error => {
        console.warn("Could not report browser bot signal:", error);
    });
})();
