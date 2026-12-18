let popupShown = false;

document.addEventListener("mouseout", function(event) {
    if (event.clientY <= 0 && !popupShown) {
        popupShown = true;
        let answer = prompt("don't you dare leave. Enter these exact words to continue: 'I will install Windows 11 on all my devices and never touch Windows 10 ever again.'");
        while (answer !== "I will install Windows 11 on all my devices and never touch Windows 10 ever again.") {
            const tryAgain = confirm("Answer again or you will be redirected to a page that will make you install Windows 11.");
            if (!tryAgain) {
                window.location.href = "https://www.microsoft.com/en-us/windows/get-windows-11";
                break;
            }
            answer = prompt("don't you dare leave. Enter these exact words to continue: 'I will install Windows 11 on all my devices and never touch Windows 10 ever again.'");
        }
        if (answer === "I will install Windows 11 on all my devices and never touch Windows 10 ever again.") {
            alert("Good. Now go install Windows 11.");
        }
    }
});

// D1 database connection test

if (new URL(request.url).pathname === "/db-test") {
    try {
        const result = await env.DB.prepare(
            "SELECT 1 AS connected, datetime('now') AS database_time"
        ).first();

        return Response.json({
            success: true,
            message: "D1 database connection successful!",
            database: result
        });

    } catch (error) {
        return Response.json({
            success: false,
            error: error.message
        }, { status: 500 });
    }
}
