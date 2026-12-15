//async function readData() {
   // let response = await fetch("visitors.json");
  //  let data = await response.json();
 //   const paragraph = document.getElementById("data");
  //  paragraph.textContent = JSON.stringify(data);
//}



///readData();
//document.getElementById("data");

//const response = await fetch('visitors.json');
//const visitors = await response.json();

//new Chart(document.getElementById('visitorChart'), {
    //type: 'pie',
  //  data: {
    //    labels: Object.keys(visitors.browsers),
   //     datasets: [{
  //          data: Object.values(visitors.browsers)
  //      }]
//    }
//});
//
//document.getElementById("test").textContent = "Random visitor's IP: " + visitors.ip;

async function loadVisitorData() {
    const testOutput = document.getElementById("test");

    try {
        const response = await fetch("visitors.json");
        if (!response.ok) {
            throw new Error(`Request failed with status ${response.status}`);
        }

        const visitors = await response.json();
        if (!Array.isArray(visitors) || visitors.length === 0) {
            throw new Error("Visitor data is empty or has an unexpected format");
        }

        testOutput.textContent = `Visitor IP: ${visitors[0].ip || "Unavailable"}`;

        const browserCounts = visitors.reduce((counts, visitor) => {
            const browser = visitor.browser || "Unknown";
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
            }
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        testOutput.textContent = `Unable to load visitor data: ${message}`;
        console.error("Unable to load visitor data", error);
    }
}

loadVisitorData();