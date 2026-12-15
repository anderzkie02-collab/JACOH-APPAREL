const fs = require("node:fs");
const path = require("node:path");
let index = null;
try { index = require("../public/locations/index.json"); } catch { /* Manual entry is available if the PSA data cannot be loaded. */ }
const areaCache = new Map();
const metroRegion = index?.regions?.find((region) => region.name === "National Capital Region (NCR)") || null;

function invalid(message) {
  throw Object.assign(new Error(message), { statusCode: 400 });
}

function text(value, label, maxLength) {
  const normalized = String(value || "").trim();
  if (!normalized || normalized.length > maxLength) invalid("Enter a valid " + label + ".");
  return normalized;
}

function normalizeSupplierPhone(value) {
  let phone = String(value || "").trim().replace(/[\s-]/g, "");
  if (phone.startsWith("+63")) phone = "0" + phone.slice(3);
  if (!/^09\d{9}$/.test(phone)) invalid("Enter an 11-digit phone number starting with 09.");
  return phone;
}

function loadArea(code) {
  if (!areaCache.has(code)) {
    const filename = path.join(__dirname, "../public/locations/areas", code + ".json");
    areaCache.set(code, JSON.parse(fs.readFileSync(filename, "utf8")));
  }
  return areaCache.get(code);
}

function provinceAreas() {
  if (!index?.regions) return [];
  const options = [];
  for (const region of index.regions) {
    for (const province of region.provinces) options.push(province);
    if (region === metroRegion) options.push({ code: region.code, name: "Metro Manila", kind: "metro" });
    for (const area of region.independent) {
      if (region !== metroRegion) options.push(area);
    }
  }
  return options;
}

function cityOptions(provinceCode) {
  if (!index?.regions) return [];
  if (metroRegion && provinceCode === metroRegion.code) return metroRegion.independent;
  return loadArea(provinceCode).cities || [];
}

function barangayOptions(provinceCode, cityCode) {
  if (!index?.regions) return [];
  if (metroRegion && provinceCode === metroRegion.code) {
    const cityArea = loadArea(cityCode);
    const city = cityArea.cities.find((row) => row.code === cityCode);
    return city?.barangays || [];
  }
  const city = loadArea(provinceCode).cities.find((row) => row.code === cityCode);
  return city?.barangays || [];
}

function supplierAddress(body) {
  const provinceCode = String(body.provinceCode || "").trim();
  const cityCode = String(body.cityCode || "").trim();
  const barangayCode = String(body.barangayCode || "").trim();
  const provinceInput = text(body.province, "province", 120);
  const cityInput = text(body.city, "city or municipality", 120);
  const barangayInput = text(body.barangay, "barangay", 120);
  let province = provinceInput, city = cityInput, barangay = barangayInput;

  let selectedProvinceCode = provinceCode, selectedCityCode = cityCode, selectedBarangayCode = barangayCode;
  let addressCodes = { province: selectedProvinceCode || null, city: selectedCityCode || null, barangay: selectedBarangayCode || null };
  if (index?.regions) {
    let resolved = false;
    try {
      if (!provinceCode && !cityCode && !barangayCode) {
        const selectedProvince = provinceAreas().find((area) => area.name === provinceInput);
        if (!selectedProvince) invalid("Choose a province from the address list.");
        selectedProvinceCode = selectedProvince.code;
        const selectedCity = cityOptions(selectedProvinceCode).find((area) => area.name === cityInput);
        if (!selectedCity) invalid("Choose a city or municipality in the selected province.");
        selectedCityCode = selectedCity.code;
        const selectedBarangay = barangayOptions(selectedProvinceCode, selectedCityCode).find((area) => area[1] === barangayInput);
        if (!selectedBarangay) invalid("Choose a barangay in the selected city or municipality.");
        selectedBarangayCode = selectedBarangay[0];
      }
      if (selectedProvinceCode || selectedCityCode || selectedBarangayCode) {
        const selectedProvince = provinceAreas().find((area) => area.code === selectedProvinceCode);
        if (!selectedProvince) invalid("Choose a province from the address list.");
        const selectedCity = cityOptions(selectedProvinceCode).find((area) => area.code === selectedCityCode);
        if (!selectedCity) invalid("Choose a city or municipality in the selected province.");
        const selectedBarangay = barangayOptions(selectedProvinceCode, selectedCityCode).find((area) => area[0] === selectedBarangayCode);
        if (!selectedBarangay) invalid("Choose a barangay in the selected city or municipality.");
        if (provinceInput !== selectedProvince.name || cityInput !== selectedCity.name || barangayInput !== selectedBarangay[1]) {
          invalid("Choose each address from the matching location list.");
        }
        province = selectedProvince.name;
        city = selectedCity.name;
        barangay = selectedBarangay[1];
        addressCodes = { province: selectedProvince.code, city: selectedCity.code, barangay: selectedBarangay[0] };
        resolved = true;
      }
    } catch (error) {
      if (error?.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    }
    if (!resolved && addressCodes.province && !provinceCode) {
      invalid("Choose each address from the matching location list.");
    }
    if (!resolved && provinceCode && cityCode && barangayCode) {
      invalid("The selected address could not be verified. Use the manual address fields.");
    }
    if (!resolved) addressCodes = { province: null, city: null, barangay: null };
  } else addressCodes = { province: null, city: null, barangay: null };

  const street = text(body.streetAddress, "street or building address", 180);
  const postalCode = String(body.postalCode || "").trim();
  if (postalCode.length > 16) invalid("Enter a valid postal code.");
  const address = [street, barangay, city, province, postalCode].filter(Boolean).join(", ");
  if (address.length > 500) invalid("This address is too long. Shorten the street or building address.");
  return { province, provinceCode: addressCodes.province, city, cityCode: addressCodes.city, barangay, barangayCode: addressCodes.barangay, streetAddress: street, postalCode, address };
}

module.exports = { normalizeSupplierPhone, provinceAreas, cityOptions, barangayOptions, supplierAddress, addressListAvailable: Boolean(index?.regions) };
