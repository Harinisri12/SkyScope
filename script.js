// ---------------- Elements ----------------
const predictBtn = document.getElementById('predictBtn');
const bgVideo = document.getElementById('bgVideo');
const cityInput = document.getElementById('city');

// Activity Card
const activityText = document.getElementById('activityText');

// Default location (India)
let selectedLat = 20.5937;
let selectedLng = 78.9629;

// ---------------- Initialize Leaflet Map ----------------
const map = L.map('map').setView([selectedLat, selectedLng], 5);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  attribution: '&copy; OpenStreetMap contributors'
}).addTo(map);

let marker = L.marker([selectedLat, selectedLng], { draggable: true }).addTo(map);

// ---------------- Marker Drag Event ----------------
marker.on('dragend', async function (e) {
  const pos = e.target.getLatLng();
  selectedLat = pos.lat;
  selectedLng = pos.lng;

  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${selectedLat}&lon=${selectedLng}`
    );
    const data = await res.json();
    cityInput.value =
      data.address.city || data.address.town || data.address.village || '';
  } catch (err) {
    console.error('Error reverse geocoding:', err);
  }
});

// ---------------- City Input Change Event ----------------
cityInput.addEventListener('change', async () => {
  const city = cityInput.value;
  if (!city) return;

  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&q=${city}`
    );
    const data = await res.json();
    if (data.length > 0) {
      const { lat, lon } = data[0];
      selectedLat = parseFloat(lat);
      selectedLng = parseFloat(lon);
      marker.setLatLng([selectedLat, selectedLng]);
      map.setView([selectedLat, selectedLng], 10);
    }
  } catch (err) {
    console.error('Error fetching city coordinates:', err);
  }
});

const arButton = document.getElementById('arBtn');

function updateARButton(p) {
  // p = weather prediction object from backend

  if (p.totalPrecipIn >= 1 || p.probPrecip >= 50) {
    // Rainy weather → Rain model
    arButton.onclick = () => window.open("https://go.echo3d.com/4c40", "_blank");
  } else if (p.maxTempF >= 85) {
    // Sunny weather → Sun model
    arButton.onclick = () => window.open("https://go.echo3d.com/2MMH", "_blank");
  } else {
    // Cloudy/normal weather → Cloud model
    arButton.onclick = () => window.open("https://go.echo3d.com/brdn", "_blank");
  }
}

// ---------------- Predict Weather Button ----------------
predictBtn.addEventListener('click', async () => {
  const city = cityInput.value.trim();
  const date =
    document.getElementById('date').value ||
    new Date().toISOString().split('T')[0];

  if (!city) {
    alert('Please enter a city name');
    return;
  }

  try {
    // Send lat, lon, and date to backend
    const res = await fetch('http://localhost:5001/predict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat: selectedLat,
        lon: selectedLng,
        date: date
      })
    });

    const p = await res.json();

    if (!res.ok) {
      alert('Backend error: ' + (p.error || 'Unknown error'));
      return;
    }

    // ---------------- Update Weather Cards ----------------
    document.getElementById(
      'maxTemp'
    ).innerText = `Maximum Air Temperature: ${p.maxTempF.toFixed(
      1
    )} °F / ${((p.maxTempF - 32) * 5 / 9).toFixed(1)} °C`;
    document.getElementById(
      'minTemp'
    ).innerText = `Minimum Air Temperature: ${p.minTempF.toFixed(
      1
    )} °F / ${((p.minTempF - 32) * 5 / 9).toFixed(1)} °C`;
    document.getElementById(
      'totalPrecip'
    ).innerText = `Total Rainfall/Snowfall: ${p.totalPrecipIn.toFixed(
      2
    )} inches / ${(p.totalPrecipIn * 25.4).toFixed(1)} mm`;
    document.getElementById(
      'probPrecip'
    ).innerText = `Probability of Precipitation: ${p.probPrecip}%`;
    document.getElementById(
      'windSpeed'
    ).innerText = `Maximum Wind Speed: ${p.windSpeedMph.toFixed(
      1
    )} mph / ${(p.windSpeedMph * 0.447).toFixed(1)} m/s`;
    document.getElementById(
      'airQuality'
    ).innerText = `AOD / Dust Concentration: ${p.airQuality}`;
    document.getElementById(
      'summaryText'
    ).innerText = `Overall Discomfort Index: ${p.summaryText}`;
    document.getElementById('summaryDetails').innerText = p.summaryDetails;

    // ---------------- Activity Card (Gemini API) ----------------
    if (p.activitySuggestions) {
      activityText.innerHTML = p.activitySuggestions.replace(/\n/g, '<br>');
    } else {
      activityText.innerText = "No activity suggestions available.";
    }

    // ---------------- Dynamic Background Video ----------------
    if (p.totalPrecipIn >= 1 || p.probPrecip >= 50) {
      bgVideo.src = 'videos/rain.mp4';
    } else if (p.maxTempF >= 85) {
      bgVideo.src = 'videos/sunny.mp4';
    } else if (p.minTempF <= 40) {
      bgVideo.src = 'videos/snow.mp4';
    } else {
      bgVideo.src = 'videos/cloudy.mp4';
    }
    bgVideo.play();
    updateARButton(p);


    // ---------------- Update Chart.js for 5-Month Temperature ----------------
    const ctx = document.getElementById('weatherChart').getContext('2d');
    if (window.weatherChart && typeof window.weatherChart.destroy === 'function') {
      window.weatherChart.destroy();
    }

    const monthNames = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    const labels = p.trendMonths.map(m => monthNames[m - 1]);
    const dataSet = p.tempTrend || [];

    window.weatherChart = new Chart(ctx, {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          {
            label: 'Average Temperature (°F) over 5 Months',
            data: dataSet,
            borderColor: '#ff5722',
            borderWidth: 3,
            backgroundColor: 'rgba(255,87,34,0.2)',
            fill: true,
            tension: 0.3
          }
        ]
      },
      options: {
        scales: {
          y: { 
            beginAtZero: false,
            ticks: { color: '#fff' }
          },
          x: { 
            ticks: { color: '#fff' }
          }
        },
        plugins: { 
          legend: { labels: { color: '#fff' } } 
        }
      }
    });

  } catch (err) {
    console.error('Error fetching prediction:', err);
    alert('Prediction server not running or failed. Check backend.');
    activityText.innerText = 'No activity suggestions available.';
  }
});
// ---------------- Download CSV ----------------
const downloadBtn = document.getElementById('downloadBtn');

downloadBtn.addEventListener('click', () => {
  try {
    // Collect all weather data displayed
    const data = [
      {
        City: cityInput.value,
        Latitude: selectedLat,
        Longitude: selectedLng,
        Date: document.getElementById('date').value || new Date().toISOString().split('T')[0],
        MaxTempF: document.getElementById('maxTemp').innerText.split(': ')[1],
        MinTempF: document.getElementById('minTemp').innerText.split(': ')[1],
        TotalPrecip: document.getElementById('totalPrecip').innerText.split(': ')[1],
        ProbPrecip: document.getElementById('probPrecip').innerText.split(': ')[1],
        WindSpeed: document.getElementById('windSpeed').innerText.split(': ')[1],
        AirQuality: document.getElementById('airQuality').innerText.split(': ')[1],
        SummaryText: document.getElementById('summaryText').innerText,
        SummaryDetails: document.getElementById('summaryDetails').innerText,
        ActivitySuggestions: activityText.innerText.replace(/\n/g, '; '),
        TempTrend: window.weatherChart ? window.weatherChart.data.datasets[0].data.join(', ') : '',
        TrendMonths: window.weatherChart ? window.weatherChart.data.labels.join(', ') : ''
      }
    ];

    // Convert to CSV
    const csvRows = [];
    const headers = Object.keys(data[0]);
    csvRows.push(headers.join(','));
    for (const row of data) {
      const values = headers.map(h => `"${row[h]}"`);
      csvRows.push(values.join(','));
    }
    const csvString = csvRows.join('\n');

    // Download CSV
    const blob = new Blob([csvString], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `weather_data_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);

  } catch (err) {
    console.error('Error downloading CSV:', err);
    alert('Failed to download CSV.');
  }
});

