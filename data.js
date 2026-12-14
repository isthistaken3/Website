async function readData() {
    let response = await fetch("visitors.json");
    let data = await response.json();
    const paragraph = document.getElementById("data");
    paragraph.textContent = JSON.stringify(data);
}

readData();
document.getElementById("data");