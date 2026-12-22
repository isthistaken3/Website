async function loadVisitorData() {
    const status = document.getElementById("visitorDataStatus");
    const languageStatus = document.getElementById("languageDataStatus");
    const botScoreStatus = document.getElementById("botScoreDataStatus");
    const countElement = document.getElementById("visitorCount");

    const categoryLabel = value =>
        !value || value === "Unknown" ? "Unknown (bot)" : value;

    const colors = [
        "rgba(54, 162, 235, 0.85)",
        "rgba(255, 159, 64, 0.85)",
        "rgba(75, 192, 192, 0.85)",
        "rgba(153, 102, 255, 0.85)",
        "rgba(255, 99, 132, 0.85)",
        "rgba(201, 203, 207, 0.85)",
        "rgba(255, 205, 86, 0.85)",
        "rgba(100, 181, 100, 0.85)"
    ];

    function countBy(visitors, field) {
        return visitors.reduce((counts, visitor) => {
            const category = categoryLabel(visitor[field]);
            counts[category] = (counts[category] || 0) + visitCount(visitor);
            return counts;
        }, {});
    }

    function visitCount(visitor) {
        const visits = Number(visitor.visits);
        return Number.isFinite(visits) && visits > 0 ? visits : 1;
    }

    function makePieChart(
        canvasId,
        counts,
        layoutPadding = 10,
        compactLegend = false
    ) {
        const labels = Object.keys(counts);

        return new Chart(document.getElementById(canvasId), {
            type: "pie",
            data: {
                labels,
                datasets: [{
                    data: labels.map(label => counts[label]),
                    backgroundColor: labels.map((_, index) => colors[index % colors.length]),
                    borderColor: "rgba(255, 255, 255, 0.9)",
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                layout: { padding: layoutPadding },
                plugins: {
                    legend: {
                        position: "bottom",
                        labels: {
                            padding: compactLegend ? 4 : 12,
                            boxWidth: compactLegend ? 10 : 12,
                            boxHeight: compactLegend ? 10 : 12,
                            font: {
                                size: compactLegend ? 12 : 13,
                                family: "MySegoe"
                            }
                        }
                    },
                    tooltip: {
                        callbacks: {
                            label(context) {
                                const total = context.dataset.data.reduce(
                                    (sum, value) => sum + value, 0
                                );
                                const percentage = total
                                    ? (context.raw / total * 100).toFixed(1)
                                    : "0.0";
                                return `${context.label}: ${context.raw} (${percentage}%)`;
                            }
                        }
                    }
                }
            }
        });
    }

    try {
        status.textContent = "";
        languageStatus.textContent = "";
        botScoreStatus.textContent = "";

        // Hosted pages call the Worker directly. Local pages use server.py
        // to proxy this same endpoint, so both views read the same D1 database.
        const response = await fetch("/api/visitor-stats", {
            method: "GET",
            headers: { "Accept": "application/json" },
            cache: "no-store"
        });

        if (!response.ok) {
            let detail = "";
            try {
                const body = await response.json();
                detail = body.error ? `: ${body.error}` : "";
            } catch {
                // Keep the HTTP status as the useful error if response isn't JSON.
            }
            throw new Error(`Request failed with status ${response.status}${detail}`);
        }

        const visitors = await response.json();

        if (!Array.isArray(visitors)) {
            throw new Error("D1 returned data in an unexpected format.");
        }

        const totalVisits = visitors.reduce(
            (total, visitor) => total + visitCount(visitor),
            0
        );
        countElement.textContent = totalVisits.toLocaleString();

        makePieChart(
            "visitorChart",
            countBy(visitors, "browser")
        );

        makePieChart(
            "operatingSystemChart",
            countBy(visitors, "operating_system")
        );

        makePieChart(
            "architectureChart",
            countBy(visitors, "architecture")
        );

        makePieChart(
            "pageChart",
            countBy(visitors, "page"),
            0,
            true
        );

        // Records are returned in D1 insertion order. Keep the existing
        // date-only x-axis labels so the chart does not become overcrowded.
        const dateLabels = visitors.map((visitor, index) => {
            const match = visitor.date?.match(/^(\d{4})-(\d{2})-(\d{2})/);
            return match
                ? `${match[2]}/${match[3]}`
                : `Entry ${index + 1}`;
        });
        let cumulativeVisits = 0;
        const cumulativeVisitCounts = visitors.map(visitor => {
            cumulativeVisits += visitCount(visitor);
            return cumulativeVisits;
        });

        new Chart(document.getElementById("visitorCountChart"), {
            type: "line",
            data: {
                labels: dateLabels,
                datasets: [{
                    label: "Total visitors",
                    data: cumulativeVisitCounts,
                    borderColor: "rgb(0, 100, 180)",
                    backgroundColor: "rgba(0, 100, 180, 0.2)",
                    fill: true,
                    tension: 0.2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    x: {
                        ticks: {
                            autoSkip: true,
                            maxTicksLimit: 6,
                            maxRotation: 0,
                            minRotation: 0
                        }
                    },
                    y: {
                        beginAtZero: true,
                        title: {
                            display: true,
                            text: "Total visitors"
                        },
                        ticks: { precision: 0 }
                    }
                },
                plugins: {
                    tooltip: {
                        callbacks: {
                            title(items) {
                                const index = items[0]?.dataIndex ?? 0;
                                return visitors[index]?.date || dateLabels[index];
                            }
                        }
                    }
                }
            }
        });

        try {
            const response = await fetch("/api/language-stats", {
                method: "GET",
                headers: { "Accept": "application/json" },
                cache: "no-store"
            });

            if (!response.ok) {
                let detail = "";
                try {
                    const body = await response.json();
                    detail = body.error ? `: ${body.error}` : "";
                } catch {
                    // Keep the HTTP status as the useful error if response isn't JSON.
                }
                throw new Error(`Request failed with status ${response.status}${detail}`);
            }

            const languageStats = await response.json();

            if (!Array.isArray(languageStats)) {
                throw new Error("D1 returned language data in an unexpected format.");
            }

            const languageCounts = {};
            for (const item of languageStats) {
                if (
                    typeof item.language !== "string" ||
                    typeof item.total !== "number"
                ) {
                    throw new Error("D1 returned language data in an unexpected format.");
                }
                languageCounts[item.language] = item.total;
            }

            makePieChart("languageChart", languageCounts);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            languageStatus.textContent =
                `Unable to load language data from D1: ${message}`;
            console.error("Unable to load language data from D1", error);
        }

        try {
            const response = await fetch("/api/bot-score-stats", {
                method: "GET",
                headers: { "Accept": "application/json" },
                cache: "no-store"
            });
            if (!response.ok) {
                throw new Error(`Request failed with status ${response.status}`);
            }
            const rows = await response.json();
            if (!Array.isArray(rows)) {
                throw new Error("D1 returned bot-score data in an unexpected format.");
            }

            const labels = ["0-20", "21-40", "41-60", "61-80", "81-100"];
            const counts = Object.fromEntries(labels.map(label => [label, 0]));
            for (const row of rows) {
                if (typeof row.score_range === "string" &&
                    Object.prototype.hasOwnProperty.call(counts, row.score_range) &&
                    typeof row.visitor_count === "number") {
                    counts[row.score_range] = row.visitor_count;
                }
            }
            makePieChart("botScoreChart", counts, 10, true);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            botScoreStatus.textContent =
                `Unable to load bot-score data from D1: ${message}`;
            console.error("Unable to load bot-score data from D1", error);
        }

    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        status.textContent = `Unable to load visitor data from D1: ${message}`;
        console.error("Unable to load visitor data from D1", error);
    }
}

loadVisitorData();
