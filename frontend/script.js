const API_BASE_URL = 'http://localhost:3000';

let map;
let markersGroup;
let nearbyCircle = null;
let airportsData = []; // Guardará una copia local para búsquedas rápidas en mapa si es necesario

// Elementos del DOM
const airportInfoEl = document.getElementById('airport-info');
const inputRadiusEl = document.getElementById('input-radius');
const nearbyResultsContainer = document.getElementById('nearby-results-container');
const nearbyCountEl = document.getElementById('nearby-count');
const nearbyListEl = document.getElementById('nearby-list');
const btnClearNearby = document.getElementById('btn-clear-nearby');
const popularityListEl = document.getElementById('popularity-list');
const popularityTimestampEl = document.getElementById('popularity-timestamp');
const btnRefreshPopular = document.getElementById('btn-refresh-popular');
const toastEl = document.getElementById('toast');

// Inicializar la aplicación
function init() {
  // 1. Inicializar Iconos Lucide
  lucide.createIcons();

  // 2. Inicializar el mapa de Leaflet
  // Centrado por defecto en una vista global
  map = L.map('map', {
    center: [20, 0],
    zoom: 2.5,
    zoomControl: false // Desactivamos el control por defecto en la izquierda
  });

  // Agregamos el control de zoom en la esquina superior derecha
  L.control.zoom({
    position: 'topright'
  }).addTo(map);

  // Capa de mapa oscura minimalista (CartoDB Dark Matter)
  L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
    subdomains: 'abcd',
    maxZoom: 20
  }).addTo(map);

  // Inicializar grupo de clustering
  markersGroup = L.markerClusterGroup({
    showCoverageOnHover: false,
    maxClusterRadius: 50
  });
  map.addLayer(markersGroup);

  // 3. Registrar Eventos del Mapa
  // Buscar cercanos al hacer clic en el mapa
  map.on('click', onMapClick);

  // 4. Registrar Eventos de Botones
  btnClearNearby.addEventListener('click', clearNearbySearch);
  btnRefreshPopular.addEventListener('click', loadPopularityRanking);

  // 5. Cargar Datos Iniciales
  loadAllAirports();
  loadPopularityRanking();
}

// Cargar todos los aeropuertos para el mapa
async function loadAllAirports() {
  showToast('Cargando aeropuertos en el mapa...');
  try {
    const response = await fetch(`${API_BASE_URL}/airports`);
    if (!response.ok) throw new Error('Error al obtener la lista de aeropuertos');
    
    airportsData = await response.json();
    
    // Limpiar marcadores existentes
    markersGroup.clearLayers();

    // Crear marcadores circulares minimalistas para cada aeropuerto
    airportsData.forEach(airport => {
      if (!airport.lat || !airport.lng) return;

      const marker = L.circleMarker([airport.lat, airport.lng], {
        radius: 4,
        fillColor: '#3b82f6',
        color: '#3b82f6',
        weight: 1,
        opacity: 0.8,
        fillOpacity: 0.8
      });

      // Asociar Popup básico
      marker.bindPopup(`
        <div style="font-family: 'Inter', sans-serif;">
          <strong>Cargando datos reales...</strong>
        </div>
      `, { closeButton: false });

      // Cargar datos reales e incrementar popularidad al abrir el popup (hacer clic)
      marker.on('popupopen', async () => {
        // Guardar coordenadas para centrar
        map.panTo([airport.lat, airport.lng]);
        
        const details = await fetchAirportDetails(airport.iata_code);
        if (details) {
          marker.setPopupContent(`
            <div style="font-family: 'Inter', sans-serif;">
              <h3 style="margin: 0; font-size: 0.95rem; color: #fff;">${details.name}</h3>
              <p style="margin: 3px 0 0; font-size: 0.75rem; color: #9ca3af;">${details.city}, ${details.country}</p>
              <span class="popup-iata">${details.iata_code}</span>
            </div>
          `);
          updateDetailsCard(details);
          // Recargar ranking ya que esta acción incrementa la popularidad
          loadPopularityRanking();
        }
      });

      // Guardar referencia del código IATA en el objeto marcador para buscarlo luego
      marker.iata_code = airport.iata_code;
      
      markersGroup.addLayer(marker);
    });

    showToast(`Se cargaron ${airportsData.length} aeropuertos con éxito.`);
  } catch (error) {
    console.error(error);
    showToast('Error de conexión con el backend API.');
  }
}

// Obtener detalles de un aeropuerto desde la API (Suma +1 popularidad)
async function fetchAirportDetails(iataCode) {
  try {
    const response = await fetch(`${API_BASE_URL}/airports/${iataCode}`);
    if (!response.ok) throw new Error('No se pudieron obtener los detalles');
    return await response.json();
  } catch (error) {
    console.error(error);
    showToast(`Error al obtener detalles del aeropuerto ${iataCode}`);
    return null;
  }
}

// Actualizar la tarjeta de detalles del sidebar
function updateDetailsCard(airport) {
  airportInfoEl.className = 'detail-card-active';
  airportInfoEl.innerHTML = `
    <div class="detail-header">
      <div class="detail-title">
        <h3>${airport.name}</h3>
        <p>${airport.city}, ${airport.country}</p>
      </div>
      <span class="iata-badge">${airport.iata_code}</span>
    </div>
    
    <div class="detail-grid">
      <div class="detail-item">
        <span class="label">Latitud</span>
        <span class="val">${airport.lat.toFixed(6)}</span>
      </div>
      <div class="detail-item">
        <span class="label">Longitud</span>
        <span class="val">${airport.lng.toFixed(6)}</span>
      </div>
    </div>
    
    <div class="detail-visits">
      <i data-lucide="eye"></i>
      <span>Visitas registradas en Redis: <strong>${airport.visits || 'N/A (Cargando...)'}</strong></span>
    </div>
  `;
  
  // Si no se incluyó la cantidad de visitas en el endpoint normal (porque viene del GET directo),
  // intentamos cruzar las visitas desde la API de popularidad
  if (airport.visits === undefined) {
    fetch(`${API_BASE_URL}/airports/popular`)
      .then(res => res.json())
      .then(popular => {
        const found = popular.find(p => p.iata_code === airport.iata_code);
        const count = found ? found.visits : 1; // Mínimo 1 porque lo acabamos de consultar
        const visitsValEl = airportInfoEl.querySelector('.detail-visits span strong');
        if (visitsValEl) visitsValEl.textContent = count;
      })
      .catch(console.error);
  }

  lucide.createIcons();
}

// Cargar el ranking de popularidad de Redis
async function loadPopularityRanking() {
  try {
    const response = await fetch(`${API_BASE_URL}/airports/popular`);
    if (!response.ok) throw new Error('Error al obtener popularidad');

    const popularAirports = await response.json();
    popularityListEl.innerHTML = '';

    if (popularAirports.length === 0) {
      popularityListEl.innerHTML = '<div class="loading-state">Aún no hay visitas registradas.</div>';
    } else {
      popularAirports.forEach((airport, index) => {
        const li = document.createElement('li');
        li.innerHTML = `
          <div class="rank-left">
            <span class="rank-number">#${index + 1}</span>
            <div class="rank-details">
              <span class="rank-name">${airport.name}</span>
              <span class="rank-city">${airport.city} (${airport.iata_code})</span>
            </div>
          </div>
          <div class="rank-right">
            <span class="rank-score">${airport.visits} ${airport.visits === 1 ? 'visita' : 'visitas'}</span>
          </div>
        `;
        
        // Centrar y seleccionar el aeropuerto al hacer clic en el ranking
        li.addEventListener('click', () => zoomToAirport(airport.iata_code, airport.lat, airport.lng));
        popularityListEl.appendChild(li);
      });
    }

    // Actualizar timestamp
    const now = new Date();
    popularityTimestampEl.textContent = `Última actualización: ${now.toLocaleTimeString()}`;
  } catch (error) {
    console.error(error);
    popularityListEl.innerHTML = '<div class="loading-state">Error al conectar con Redis.</div>';
  }
}

// Evento de clic en el mapa para búsqueda geoespacial
async function onMapClick(e) {
  const lat = e.latlng.lat;
  const lng = e.latlng.lng;
  const radius = parseFloat(inputRadiusEl.value) || 200;

  showToast(`Buscando aeropuertos en un radio de ${radius} km...`);

  // 1. Dibujar el círculo de búsqueda en el mapa
  if (nearbyCircle) {
    map.removeLayer(nearbyCircle);
  }
  nearbyCircle = L.circle(e.latlng, {
    radius: radius * 1000, // En metros
    color: '#3b82f6',
    fillColor: '#3b82f6',
    fillOpacity: 0.08,
    weight: 1.5,
    dashArray: '5, 5'
  }).addTo(map);

  // 2. Realizar petición de cercanía a la API
  try {
    const response = await fetch(`${API_BASE_URL}/airports/nearby?lat=${lat}&lng=${lng}&radius=${radius}`);
    if (!response.ok) throw new Error('Error al buscar aeropuertos cercanos');

    const nearbyAirports = await response.json();
    displayNearbyResults(nearbyAirports);
  } catch (error) {
    console.error(error);
    showToast('Error al procesar consulta geoespacial.');
  }
}

// Mostrar los resultados de cercanía en el panel
function displayNearbyResults(airports) {
  nearbyListEl.innerHTML = '';
  nearbyResultsContainer.classList.remove('hidden');
  nearbyCountEl.textContent = airports.length;

  if (airports.length === 0) {
    nearbyListEl.innerHTML = '<li class="loading-state" style="background:none;">No se encontraron aeropuertos.</li>';
    return;
  }

  airports.forEach(airport => {
    const li = document.createElement('li');
    li.innerHTML = `
      <div style="overflow:hidden;">
        <div class="res-name">${airport.name}</div>
        <div class="res-city">${airport.city}</div>
      </div>
      <span class="res-iata">${airport.iata_code}</span>
    `;

    li.addEventListener('click', () => zoomToAirport(airport.iata_code, airport.lat, airport.lng));
    nearbyListEl.appendChild(li);
  });
}

// Limpiar la consulta de cercanía
function clearNearbySearch() {
  if (nearbyCircle) {
    map.removeLayer(nearbyCircle);
    nearbyCircle = null;
  }
  nearbyResultsContainer.classList.add('hidden');
  nearbyListEl.innerHTML = '';
}

// Zoom e interactuar con un aeropuerto específico
function zoomToAirport(iataCode, lat, lng) {
  map.setView([lat, lng], 10);
  
  // Buscar el marcador correspondiente dentro del MarkerClusterGroup para abrir su popup
  markersGroup.eachLayer(marker => {
    if (marker.iata_code === iataCode) {
      // Si el marcador está en un cluster, Leaflet marker cluster lo expande automáticamente
      markersGroup.zoomToShowLayer(marker, () => {
        marker.openPopup();
      });
    }
  });
}

// Mostrar mensajes Toast flotantes
let toastTimeout;
function showToast(message) {
  clearTimeout(toastTimeout);
  toastEl.textContent = message;
  toastEl.classList.remove('hidden');
  toastEl.style.opacity = '1';
  toastEl.style.transform = 'translateY(0)';

  toastTimeout = setTimeout(() => {
    toastEl.style.opacity = '0';
    toastEl.style.transform = 'translateY(10px)';
    setTimeout(() => {
      toastEl.classList.add('hidden');
    }, 300);
  }, 3500);
}

// Arrancar la aplicación al cargar la ventana
window.onload = init;
