// Both registration forms use the same optional farm or clinic pin.
function registrationCoordinates(form) {
  const latitude = form.elements.namedItem('locationLatitude');
  const longitude = form.elements.namedItem('locationLongitude');
  if (!latitude?.value && !longitude?.value) return {};
  if (!latitude?.value || !longitude?.value || !latitude.validity.valid || !longitude.validity.valid) {
    throw new Error('Enter both latitude and longitude, or leave both empty.');
  }
  return { lat: latitude.valueAsNumber, lng: longitude.valueAsNumber };
}

function addRegistrationLocation(form) {
  const field = document.createElement('fieldset');
  field.dataset.locationField = '';
  field.className = 'field bg-surface-container-low p-space-sm rounded-lg';
  field.innerHTML = `<legend>Farm or clinic location (optional)</legend>
    <p>Farmers can save their farm. Veterinarians can share their clinic pin in the verified directory.</p>
    <button type="button" class="btn btn-ghost font-label-action py-space-sm">Use my current GPS</button>
    <details><summary>Choose a pin on the map</summary><div data-pin-map style="height:220px"></div></details>
    <label>Latitude <input name="locationLatitude" type="number" step="any" min="-90" max="90" placeholder="Latitude"></label>
    <label>Longitude <input name="locationLongitude" type="number" step="any" min="-180" max="180" placeholder="Longitude"></label>
    <small role="status" aria-live="polite"></small>`;
  const button = field.querySelector('button');
  const status = field.querySelector('small');
  const picker = field.querySelector('details');
  let map, marker;
  function place(lat, lng) {
    field.querySelector('[name="locationLatitude"]').value = lat.toFixed(6);
    field.querySelector('[name="locationLongitude"]').value = lng.toFixed(6);
    if (!map) return;
    if (marker) marker.setLatLng([lat,lng]);
    else marker = L.circleMarker([lat,lng], {radius:7}).addTo(map);
  }
  picker.addEventListener('toggle', () => {
    if (!picker.open) return;
    if (!map) {
      map = L.map(field.querySelector('[data-pin-map]')).setView([22,79], 5);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      }).addTo(map);
      map.on('click', ({latlng}) => {
        place(latlng.lat,latlng.lng);
        status.textContent = 'Selected map pin.';
      });
    }
    map.invalidateSize();
    const lat = field.querySelector('[name="locationLatitude"]').valueAsNumber;
    const lng = field.querySelector('[name="locationLongitude"]').valueAsNumber;
    if (Number.isFinite(lat) && Number.isFinite(lng)) { place(lat,lng); map.setView([lat,lng],15); }
  });
  button.onclick = () => {
    if (!navigator.geolocation) { status.textContent = 'GPS unavailable. Enter the coordinates from your map pin.'; return; }
    status.textContent = 'Getting GPS location…';
    button.disabled = true;
    const onOk = ({coords}) => {
      place(coords.latitude,coords.longitude);
      if (map) map.setView([coords.latitude,coords.longitude],15);
      status.textContent = 'GPS accuracy approximately ' + Math.round(coords.accuracy) + ' m. Check the pin before registering.';
      button.disabled = false;
    };
    const onFail = () => {
      status.textContent = 'GPS unavailable. Allow location in browser/OS settings or enter coordinates from your map pin.';
      button.disabled = false;
    };
    navigator.geolocation.getCurrentPosition(onOk, (err) => {
      if (err && err.code === 1) return onFail();
      navigator.geolocation.getCurrentPosition(onOk, onFail, {enableHighAccuracy:false, maximumAge:60000, timeout:8000});
    }, {enableHighAccuracy:true, maximumAge:0, timeout:7000});
  };
  if (form.id === 'auth-form') field.hidden = field.disabled = true;
  const submit = form.querySelector('[type="submit"]');
  if (submit) submit.parentNode.insertBefore(field, submit);
}
document.querySelectorAll('#auth-form,#create-account-form').forEach(addRegistrationLocation);
