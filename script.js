// Initialize map with a harmless global view; we'll fit to data when ready
const map = L.map('map').setView([0, 0], 2);

// Add OpenStreetMap base layer
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors'
}).addTo(map);

// Store layer references
const layers = {
    landslides: null,
    boundary: null,
    buildings: null
};

// Ensure consistent z-order: boundary (back) < landslides (middle) < buildings (top)
function updateLayerOrder() {
    try {
        if (layers.boundary && typeof layers.boundary.eachLayer === 'function') {
            layers.boundary.eachLayer(l => l.bringToBack && l.bringToBack());
        }
        if (layers.landslides && typeof layers.landslides.eachLayer === 'function') {
            layers.landslides.eachLayer(l => l.bringToFront && l.bringToFront());
        }
        if (layers.buildings && typeof layers.buildings.eachLayer === 'function') {
            layers.buildings.eachLayer(l => l.bringToFront && l.bringToFront());
        }
    } catch (e) {
        console.warn('updateLayerOrder failed', e);
    }
}

// Feature counter
let totalFeatures = 0;

// Style functions for different layers
const styles = {
    landslides: {
        color: '#9e2733ff',
        weight: 4,
        opacity: 0.6,
        fillColor: '#dc3545',
        fillOpacity: 0.6
    },
    boundary: {
        color: '#07ff13ff',
        weight: 3,
        opacity: 0.8,
        fillColor: '#28a745',
        fillOpacity: 0.3
    },
    buildings: {
        color: '#2d26b8ff',
        weight: 2,
        opacity: 0.8,
        fillColor: '#2916b4ff',
        fillOpacity: 0.9
    }
};

// Helper: try multiple possible filenames and return the first successfully fetched JSON
async function fetchFirstJSON(possiblePaths) {
    for (const p of possiblePaths) {
        try {
            const resp = await fetch(p);
            if (!resp.ok) continue;
            return { data: await resp.json(), path: p };
        } catch (e) {
            // try next
        }
    }
    return null;
}

// Load GeoJSON files (robust to filename/case differences and missing files)
async function loadGeoJSONFiles() {
    try {
        // Candidate filenames for each layer (order = preferred)
        const landslideCandidates = ['data/landslides.geojson', 'data/Risk_Zones.geojson', 'data/risk_zones.geojson'];
        const boundaryCandidates = ['data/IdukkiBoundary.geojson'];
        const buildingCandidates = ['data/buildings.geojson', 'data/Buildings.geojson'];

        const [landslidesResult, boundaryResult, buildingsResult] = await Promise.all([
            fetchFirstJSON(landslideCandidates),
            fetchFirstJSON(boundaryCandidates),
            fetchFirstJSON(buildingCandidates)
        ]);

        // Utility: convert Web Mercator (EPSG:3857) x,y to lon,lat (WGS84)
        function mercatorToLonLat(x, y) {
            const R = 6378137.0;
            const lon = (x / R) * (180 / Math.PI);
            const lat = (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI);
            return [lon, lat];
        }

        // Recursively transform coordinates array for a geometry to lon/lat
        function transformCoords(coords) {
            if (!Array.isArray(coords)) return coords;
            if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
                return mercatorToLonLat(coords[0], coords[1]);
            }
            return coords.map(transformCoords);
        }

        // Detect likely WebMercator by inspecting a numeric coordinate pair
        function looksLikeWebMercator(fc) {
            if (!fc || !fc.features || !fc.features.length) return false;
            const geom = fc.features[0].geometry;
            if (!geom) return false;
            let c = geom.coordinates;
            while (Array.isArray(c) && Array.isArray(c[0])) c = c[0];
            if (!Array.isArray(c) || typeof c[0] !== 'number') return false;
            const x = Math.abs(c[0]);
            const y = Math.abs(c[1]);
            // WebMercator uses meter coordinates usually much larger than degrees
            return x > 1000 || y > 1000;
        }

        // Return a new GeoJSON with coordinates transformed to lon/lat if needed
        function ensureWGS84(geojson) {
            if (!geojson || !geojson.type || !geojson.features) return geojson;
            if (!looksLikeWebMercator(geojson)) return geojson;
            const out = JSON.parse(JSON.stringify(geojson));
            out.features.forEach(f => {
                if (f.geometry && f.geometry.coordinates) {
                    f.geometry.coordinates = transformCoords(f.geometry.coordinates);
                }
            });
            return out;
        }

        if (landslidesResult) {
            const landslidesData = ensureWGS84(landslidesResult.data);
            layers.landslides = L.geoJSON(landslidesData, {
                style: styles.landslides,
                // Ensure point features are visible as circle markers
                pointToLayer: (feature, latlng) => L.circleMarker(latlng, {
                    radius: 6,
                    fillColor: styles.landslides.fillColor,
                    color: styles.landslides.color,
                    weight: styles.landslides.weight,
                    opacity: styles.landslides.opacity,
                    fillOpacity: styles.landslides.fillOpacity
                }),
                onEachFeature: (feature, layer) => addPopup(feature, layer, 'landslide')
            }).addTo(map);
            updateLayerOrder();
        } else {
            console.warn('No landslide GeoJSON found. Tried:', landslideCandidates.join(', '));
        }

        if (boundaryResult) {
            const boundaryData = ensureWGS84(boundaryResult.data);
            layers.boundary = L.geoJSON(boundaryData, {
                style: styles.boundary,
                onEachFeature: (feature, layer) => addPopup(feature, layer, 'boundary')
            }).addTo(map);
            updateLayerOrder();
        } else {
            console.warn('No boundary GeoJSON found. Tried:', boundaryCandidates.join(', '));
        }

        if (buildingsResult) {
            const buildingsData = ensureWGS84(buildingsResult.data);
            layers.buildings = L.geoJSON(buildingsData, {
                style: styles.buildings,
                pointToLayer: (feature, latlng) => L.circleMarker(latlng, {
                    radius: 5,
                    fillColor: styles.buildings.fillColor,
                    color: styles.buildings.color,
                    weight: styles.buildings.weight,
                    opacity: styles.buildings.opacity,
                    fillOpacity: styles.buildings.fillOpacity
                }),
                onEachFeature: (feature, layer) => addPopup(feature, layer, 'building')
            }).addTo(map);
            updateLayerOrder();
        } else {
            console.warn('No buildings GeoJSON found. Tried:', buildingCandidates.join(', '));
        }

        // If we loaded a boundary and no other layers are present, fit to it.
        if (layers.boundary && (!layers.landslides && !layers.buildings)) {
            try { map.fitBounds(layers.boundary.getBounds()); } catch (e) { console.warn('fitBounds boundary failed', e); }
        }

        // Compute total features reliably from loaded layers
        totalFeatures = Object.values(layers).reduce((sum, l) => {
            if (l && typeof l.getLayers === 'function') return sum + l.getLayers().length;
            return sum;
        }, 0);
        const fcElem = document.getElementById('feature-count');
        if (fcElem) fcElem.textContent = totalFeatures;

        // Diagnostic logs
        console.log('Layers loaded:', {
            landslides: layers.landslides ? layers.landslides.getLayers().length : 0,
            boundary: layers.boundary ? layers.boundary.getLayers().length : 0,
            buildings: layers.buildings ? layers.buildings.getLayers().length : 0,
            totalFeatures
        });

        // Fit map to show all loaded layers (if any)
        const presentLayers = Object.values(layers).filter(Boolean);
        if (presentLayers.length) {
            const allLayers = L.featureGroup(presentLayers);
            try { map.fitBounds(allLayers.getBounds()); } catch (e) { console.warn('fitBounds failed', e); }
        }

    } catch (error) {
        console.error('Error loading GeoJSON files:', error);
        alert('Error loading map data. Please check console for details.');
    }
}

// Add popup to features
function addPopup(feature, layer, type) {
    if (feature.properties) {
        let popupContent = `<div class="${type}-popup"><strong>${type.toUpperCase()}</strong><br>`;
        
        // Add all properties to popup
        for (const [key, value] of Object.entries(feature.properties)) {
            if (value !== null && value !== undefined) {
                popupContent += `<strong>${key}:</strong> ${value}<br>`;
            }
        }
        
        popupContent += `</div>`;
        layer.bindPopup(popupContent);
    }
}

// Layer control handlers (safe: guard DOM refs and reuse a small helper)
function setupToggle(elementId, layerKey) {
    const el = document.getElementById(elementId);
    if (!el) return;
    el.addEventListener('change', e => {
        const layer = layers[layerKey];
        if (!layer) return;
        if (e.target.checked) map.addLayer(layer);
        else map.removeLayer(layer);
        // Keep z-order consistent after toggling
        updateLayerOrder();
    });
}

setupToggle('landslides', 'landslides');
setupToggle('boundary', 'boundary');
setupToggle('buildings', 'buildings');

// Reset view button
const resetBtn = document.getElementById('reset-view');
if (resetBtn) {
    resetBtn.addEventListener('click', () => {
        const present = Object.values(layers).filter(Boolean);
        if (!present.length) {
            map.setView([0, 0], 2);
            return;
        }
        const all = L.featureGroup(present);
        try { map.fitBounds(all.getBounds()); } catch (e) { console.warn('reset-view fitBounds failed', e); }
    });
}

// Load data when page loads
document.addEventListener('DOMContentLoaded', loadGeoJSONFiles);