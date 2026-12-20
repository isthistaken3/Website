
async function loadVisitorData() {
    const status = document.getElementById("visitorDataStatus");

    const categoryLabel = value =>
        !value || value === "Unknown" ? "Unknown (bot)" : value;

    try {
        const response = await fetch("visitors.json");
        if (!response.ok) {
            throw new Error(`Request failed with status ${response.status}`);
        }

        const visitors = await response.json();
        if (!Array.isArray(visitors)) {
            throw new Error("Visitor data has an unexpected format");
        }

        document.getElementById("visitorCount").textContent = visitors.length;

        const browserCounts = visitors.reduce((counts, visitor) => {
            const browser = categoryLabel(visitor.browser);
            counts[browser] = (counts[browser] || 0) + 1;
            return counts;
        }, {});

        new Chart(document.getElementById("visitorChart"), {
            type: "pie",
            data: {
                labels: Object.keys(browserCounts),
                datasets: [{
                    data: Object.values(browserCounts)
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                layout: {
                    padding: 10
                },
                plugins: {
                    legend: {
                        position: "bottom",
                        labels: {
                            padding: 12,
                            boxWidth: 12,
                            boxHeight: 12,
                            font: {
                                size: 13,
                                family: "MySegoe"
                            }
                        }
                    }
                }
            }
        });

        const operatingSystemCounts = visitors.reduce((counts, visitor) => {
            const operatingSystem = categoryLabel(visitor.operating_system);
            counts[operatingSystem] = (counts[operatingSystem] || 0) + 1;
            return counts;
        }, {});

        new Chart(document.getElementById("operatingSystemChart"), {
            type: "pie",
            data: {
                labels: Object.keys(operatingSystemCounts),
                datasets: [{
                    data: Object.values(operatingSystemCounts),
                    backgroundColor: [
                        "rgba(54, 162, 235, 0.85)",
                        "rgba(255, 159, 64, 0.85)",
                        "rgba(75, 192, 192, 0.85)",
                        "rgba(153, 102, 255, 0.85)",
                        "rgba(255, 99, 132, 0.85)",
                        "rgba(201, 203, 207, 0.85)"
                    ],
                    borderColor: "rgba(255, 255, 255, 0.9)",
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                layout: {
                    padding: 10
                },
                plugins: {
                    legend: {
                        position: "bottom",
                        labels: {
                            padding: 12,
                            boxWidth: 12,
                            boxHeight: 12,
                            font: {
                                size: 13,
                                family: "MySegoe"
                            }
                        }
                    },
                    tooltip: {
                        callbacks: {
                            label(context) {
                                const total = context.dataset.data.reduce((sum, value) => sum + value, 0);
                                const percentage = total ? (context.raw / total * 100).toFixed(1) : "0.0";
                                return `${context.label}: ${context.raw} (${percentage}%)`;
                            }
                        }
                    }
                }
            }
        });

        const architectureCounts = visitors.reduce((counts, visitor) => {
            const architecture = categoryLabel(visitor.architecture);
            counts[architecture] = (counts[architecture] || 0) + 1;
            return counts;
        }, {});

        new Chart(document.getElementById("architectureChart"), {
            type: "pie",
            data: {
                labels: Object.keys(architectureCounts),
                datasets: [{
                    data: Object.values(architectureCounts),
                    backgroundColor: [
                        "rgba(54, 162, 235, 0.85)",
                        "rgba(255, 159, 64, 0.85)",
                        "rgba(75, 192, 192, 0.85)",
                        "rgba(153, 102, 255, 0.85)",
                        "rgba(255, 99, 132, 0.85)",
                        "rgba(201, 203, 207, 0.85)"
                    ],
                    borderColor: "rgba(255, 255, 255, 0.9)",
                    borderWidth: 2
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                layout: {
                    padding: 10
                },
                plugins: {
                    legend: {
                        position: "bottom",
                        labels: {
                            padding: 12,
                            boxWidth: 12,
                            boxHeight: 12,
                            font: {
                                size: 13,
                                family: "MySegoe"
                            }
                        }
                    },
                    tooltip: {
                        callbacks: {
                            label(context) {
                                const total = context.dataset.data.reduce((sum, value) => sum + value, 0);
                                const percentage = total ? (context.raw / total * 100).toFixed(1) : "0.0";
                                return `${context.label}: ${context.raw} (${percentage}%)`;
                            }
                        }
                    }
                }
            }
        });

        new Chart(document.getElementById("visitorCountChart"), {
            type: "line",
            data: {
                labels: visitors.map((visitor, index) => {
                    const match = visitor.date?.match(/^(\d{4})-(\d{2})-(\d{2})/);
                    return match ? `${match[2]}/${match[3]}` : `Entry ${index + 1}`;
                }),
                datasets: [{
                    label: "Total visitors",
                    data: visitors.map((visitor, index) => index + 1),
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
                        }
                    }
                }
            }
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        status.textContent = `Unable to load visitor data: ${message}`;
        console.error("Unable to load visitor data", error);
    }
}

loadVisitorData();