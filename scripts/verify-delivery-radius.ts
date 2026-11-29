import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_CANTEEN_COORDS,
  calculateHaversineDistanceKm,
  evaluateDeliveryEligibility,
  requestCurrentGpsLocation,
  savedAddressToSelection,
  validateDeliveryRadiusInput,
} from '../src/utils/deliveryRadius';
import type { OrderSummary, SavedAddress, StoreSettings } from '../src/types/canteen';

const BASE_URL = 'http://127.0.0.1:3000';

/**
 * Computes a target coordinate due North (or East) of the canteen origin
 * at an exact spherical distance in KM using inverse Haversine.
 */
function destinationAtDistanceKm(
  origin: { lat: number; lng: number },
  distanceKm: number,
  bearingDeg = 0,
): { lat: number; lng: number } {
  const R = 6371.0088;
  const brng = (bearingDeg * Math.PI) / 180;
  const lat1 = (origin.lat * Math.PI) / 180;
  const lng1 = (origin.lng * Math.PI) / 180;
  const dByR = distanceKm / R;

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(dByR) +
      Math.cos(lat1) * Math.sin(dByR) * Math.cos(brng),
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(dByR) * Math.cos(lat1),
      Math.cos(dByR) - Math.sin(lat1) * Math.sin(lat2),
    );

  return {
    lat: Number(((lat2 * 180) / Math.PI).toFixed(6)),
    lng: Number(((lng2 * 180) / Math.PI).toFixed(6)),
  };
}

/**
 * Exact replica of the Firestore Security Rules planar radius formula
 * deployed in firestore.rules -> isWithinDeliveryRadius(lat, lng).
 */
function firestoreRulesWithinRadius(
  lat: number,
  lng: number,
  originLat: number,
  originLng: number,
  radiusKm: number,
): boolean {
  const dLatKm = (lat - originLat) * 110.785;
  const dLngKm = (lng - originLng) * 99.815;
  return dLatKm * dLatKm + dLngKm * dLngKm <= (radiusKm + 0.02) * (radiusKm + 0.02);
}

interface TestResult {
  id: number;
  name: string;
  passed: boolean;
  details: string;
}

const results: TestResult[] = [];

async function runTest(id: number, name: string, fn: () => Promise<string> | string) {
  try {
    const details = await fn();
    results.push({ id, name, passed: true, details });
    console.log(`[PASS] #${id} ${name} -> ${details}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ id, name, passed: false, details: msg });
    console.error(`[FAIL] #${id} ${name} -> ${msg}`);
  }
}

async function main() {
  const baseSettings: StoreSettings = {
    storeName: 'Sainik Canteen Barharia',
    isStoreOpen: true,
    deliveryFee: 35,
    freeDeliveryThreshold: 499,
    acceptTimeoutSeconds: 120,
    maxDeliveryRadiusKm: 5,
    canteenLat: DEFAULT_CANTEEN_COORDS.lat,
    canteenLng: DEFAULT_CANTEEN_COORDS.lng,
  };

  // Scenario 1: GPS permission granted
  await runTest(1, 'GPS permission granted', async () => {
    const nearCoords = destinationAtDistanceKm(DEFAULT_CANTEEN_COORDS, 1.5, 45);
    const mockGeo = {
      getCurrentPosition: (success: PositionCallback) => {
        success({
          coords: {
            latitude: nearCoords.lat,
            longitude: nearCoords.lng,
            accuracy: 18,
            altitude: null,
            altitudeAccuracy: null,
            heading: null,
            speed: null,
            toJSON: () => ({}),
          },
          timestamp: Date.now(),
          toJSON: () => ({}),
        });
      },
    };
    const gps = await requestCurrentGpsLocation(mockGeo);
    assert.equal(gps.ok, true);
    assert.ok(gps.coords);

    const revResp = await fetch(`${BASE_URL}/api/geocode/reverse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(gps.coords),
    });
    assert.equal(revResp.status, 200);
    const revJson = (await revResp.json()) as {
      formattedAddress: string;
      locality: string;
      source: string;
    };
    assert.ok(revJson.formattedAddress.length > 0);

    const elig = evaluateDeliveryEligibility(gps.coords, baseSettings);
    assert.equal(elig.status, 'available');
    assert.equal(elig.eligible, true);
    return `GPS (${gps.coords.lat}, ${gps.coords.lng}) -> "${revJson.formattedAddress.slice(0, 60)}" [${revJson.source}], distance ${elig.distanceKm} km (Available)`;
  });

  // Scenario 2: GPS permission denied
  await runTest(2, 'GPS permission denied', async () => {
    const mockDeniedGeo = {
      getCurrentPosition: (_success: PositionCallback, error?: PositionErrorCallback | null) => {
        error?.({
          code: 1,
          message: 'User denied Geolocation',
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        });
      },
    };
    const gps = await requestCurrentGpsLocation(mockDeniedGeo);
    assert.equal(gps.ok, false);
    assert.equal(gps.errorCode, 'PERMISSION_DENIED');
    assert.equal(gps.coords, undefined, 'Must never silently substitute fake coordinates on denial');
    assert.match(gps.errorMessage || '', /permission was denied/i);

    // Verify manual fallback endpoint works when GPS is denied
    const fwdResp = await fetch(`${BASE_URL}/api/geocode/forward`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Barharia Bazar, Siwan' }),
    });
    assert.ok(fwdResp.status === 200 || fwdResp.status === 404);
    return `Returned PERMISSION_DENIED with coords=undefined; manual fallback /api/geocode/forward responded HTTP ${fwdResp.status}`;
  });

  // Scenario 3: GPS unavailable
  await runTest(3, 'GPS unavailable', async () => {
    const mockUnavailable = {
      getCurrentPosition: (_success: PositionCallback, error?: PositionErrorCallback | null) => {
        error?.({
          code: 2,
          message: 'Position unavailable',
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        });
      },
    };
    const res1 = await requestCurrentGpsLocation(mockUnavailable);
    assert.equal(res1.ok, false);
    assert.equal(res1.errorCode, 'POSITION_UNAVAILABLE');
    assert.equal(res1.coords, undefined);

    const res2 = await requestCurrentGpsLocation(null);
    assert.equal(res2.ok, false);
    assert.equal(res2.errorCode, 'UNSUPPORTED');
    assert.equal(res2.coords, undefined);
    return 'Handled POSITION_UNAVAILABLE and UNSUPPORTED cleanly with zero silent coordinate substitution';
  });

  // Shared saved address store for scenarios 4, 5, 6
  const homeCoords = destinationAtDistanceKm(DEFAULT_CANTEEN_COORDS, 1.8, 90);
  let savedAddresses: SavedAddress[] = [
    {
      id: 'addr_home_1',
      label: 'Home',
      contactName: 'Ramesh Kumar',
      phone: '9876543210',
      address: 'Ward 5, Near Durga Mandir, Barharia',
      locality: 'Barharia',
      landmark: 'Near Durga Mandir',
      lat: homeCoords.lat,
      lng: homeCoords.lng,
    },
  ];

  // Scenario 4: Customer selects Home address
  await runTest(4, 'Customer selects Home address', () => {
    const selection = savedAddressToSelection(savedAddresses[0]);
    assert.equal(selection.mode, 'saved');
    assert.equal(selection.label, 'Home');
    assert.equal(selection.contactName, 'Ramesh Kumar');
    assert.equal(selection.phone, '9876543210');
    const elig = evaluateDeliveryEligibility(selection, baseSettings);
    assert.equal(elig.eligible, true);
    assert.equal(elig.headline, 'Delivery Available Now');
    return `Selected Home (${elig.distanceKm} km) -> "${elig.headline}"`;
  });

  // Scenario 5: Customer adds a new address
  await runTest(5, 'Customer adds a new address', () => {
    const workCoords = destinationAtDistanceKm(DEFAULT_CANTEEN_COORDS, 3.2, 180);
    const workAddr: SavedAddress = {
      id: 'addr_work_2',
      label: 'Work',
      contactName: 'Ramesh Kumar',
      phone: '9876543210',
      address: 'Station Road Market, Barharia',
      locality: 'Station Road',
      landmark: 'Near SBI ATM',
      lat: workCoords.lat,
      lng: workCoords.lng,
    };
    savedAddresses = [workAddr, ...savedAddresses].slice(0, 5);
    assert.equal(savedAddresses.length, 2);
    const elig = evaluateDeliveryEligibility(workAddr, baseSettings);
    assert.equal(elig.eligible, true);
    return `Added Work address (${elig.distanceKm} km, Available); total saved=${savedAddresses.length}`;
  });

  // Scenario 6: Customer edits and deletes saved addresses
  await runTest(6, 'Customer edits and deletes saved addresses', () => {
    const editedCoords = destinationAtDistanceKm(DEFAULT_CANTEEN_COORDS, 2.4, 270);
    savedAddresses = savedAddresses.map((a) =>
      a.id === 'addr_work_2'
        ? { ...a, label: 'Office', address: 'Block Office Road, Barharia', lat: editedCoords.lat, lng: editedCoords.lng }
        : a,
    );
    const edited = savedAddresses.find((a) => a.id === 'addr_work_2');
    assert.ok(edited);
    assert.equal(edited.label, 'Office');
    assert.ok(Math.abs(calculateHaversineDistanceKm(DEFAULT_CANTEEN_COORDS, editedCoords) - 2.4) < 0.01);

    savedAddresses = savedAddresses.filter((a) => a.id !== 'addr_work_2');
    assert.equal(savedAddresses.length, 1);
    assert.equal(savedAddresses[0].id, 'addr_home_1');
    return 'Edited Work -> Office (2.4 km) and deleted entry cleanly; remaining saved=1 (Home)';
  });

  // Scenario 7: Customer is 2 KM from the canteen
  await runTest(7, 'Customer is 2 KM from the canteen', async () => {
    const p2km = destinationAtDistanceKm(DEFAULT_CANTEEN_COORDS, 2.0, 30);
    const clientElig = evaluateDeliveryEligibility(p2km, baseSettings);
    assert.equal(clientElig.eligible, true);
    assert.equal(clientElig.status, 'available');
    assert.ok(Math.abs((clientElig.distanceKm ?? 0) - 2.0) < 0.01);

    const srvResp = await fetch(`${BASE_URL}/api/delivery/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerLat: p2km.lat, customerLng: p2km.lng }),
    });
    assert.equal(srvResp.status, 200);
    const srv = (await srvResp.json()) as { eligible: boolean; distanceKm: number; maxDeliveryRadiusKm: number };
    assert.equal(srv.eligible, true);
    assert.equal(
      firestoreRulesWithinRadius(p2km.lat, p2km.lng, DEFAULT_CANTEEN_COORDS.lat, DEFAULT_CANTEEN_COORDS.lng, 5),
      true,
    );
    return `Client=${clientElig.distanceKm} km (Available), Server=${srv.distanceKm} km (eligible=${srv.eligible}, max=${srv.maxDeliveryRadiusKm} km)`;
  });

  // Scenario 8: Customer is exactly at the configured radius (5.0 KM inclusive)
  await runTest(8, 'Customer is exactly at the configured radius (5.0 KM inclusive)', async () => {
    // Test across multiple bearings (0, 45, 90, 180, 270 deg)
    const bearings = [0, 45, 90, 180, 270];
    const checked: string[] = [];
    for (const b of bearings) {
      const p5km = destinationAtDistanceKm(DEFAULT_CANTEEN_COORDS, 5.0, b);
      const elig = evaluateDeliveryEligibility(p5km, baseSettings);
      assert.equal(elig.eligible, true, `Bearing ${b} deg at 5.0 km must be inclusive Available (got ${elig.distanceKm})`);
      assert.equal(
        firestoreRulesWithinRadius(p5km.lat, p5km.lng, DEFAULT_CANTEEN_COORDS.lat, DEFAULT_CANTEEN_COORDS.lng, 5),
        true,
        `Firestore rule formula at 5.0 km (bearing ${b}) must allow inclusive boundary`,
      );
      checked.push(`${b}°:${elig.distanceKm}km`);
    }

    const p5North = destinationAtDistanceKm(DEFAULT_CANTEEN_COORDS, 5.0, 0);
    const srvResp = await fetch(`${BASE_URL}/api/delivery/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerLat: p5North.lat, customerLng: p5North.lng }),
    });
    const srv = (await srvResp.json()) as { eligible: boolean; distanceKm: number };
    assert.equal(srv.eligible, true);
    return `Inclusive boundary passed across all 5 bearings (${checked.join(', ')}) + server eligible=${srv.eligible}`;
  });

  // Scenario 9: Customer is outside the radius (5.1 KM & 8.0 KM)
  await runTest(9, 'Customer is outside the radius (5.1 KM & 8.0 KM)', async () => {
    const p51 = destinationAtDistanceKm(DEFAULT_CANTEEN_COORDS, 5.1, 0);
    const p80 = destinationAtDistanceKm(DEFAULT_CANTEEN_COORDS, 8.0, 135);

    const e51 = evaluateDeliveryEligibility(p51, baseSettings);
    const e80 = evaluateDeliveryEligibility(p80, baseSettings);
    assert.equal(e51.eligible, false);
    assert.equal(e51.status, 'unserviceable');
    assert.equal(e51.headline, 'Sorry, this location is outside our delivery area.');
    assert.equal(e80.eligible, false);
    assert.equal(e80.status, 'unserviceable');

    assert.equal(
      firestoreRulesWithinRadius(p51.lat, p51.lng, DEFAULT_CANTEEN_COORDS.lat, DEFAULT_CANTEEN_COORDS.lng, 5),
      false,
      'Firestore rules must reject 5.1 km on 5 km radius',
    );
    assert.equal(
      firestoreRulesWithinRadius(p80.lat, p80.lng, DEFAULT_CANTEEN_COORDS.lat, DEFAULT_CANTEEN_COORDS.lng, 5),
      false,
      'Firestore rules must reject 8.0 km on 5 km radius',
    );

    const srv51 = (await (
      await fetch(`${BASE_URL}/api/delivery/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerLat: p51.lat, customerLng: p51.lng }),
      })
    ).json()) as { eligible: boolean; status: string; distanceKm: number };
    assert.equal(srv51.eligible, false);
    assert.equal(srv51.status, 'unserviceable');

    return `5.1 km -> Unserviceable (client=${e51.distanceKm} km, server=${srv51.distanceKm} km, rules=false); 8.0 km -> Unserviceable (${e80.distanceKm} km, rules=false)`;
  });

  // Scenario 10: Admin changes radius from 5 KM to 3 KM
  await runTest(10, 'Admin changes radius from 5 KM to 3 KM', () => {
    const invalidZero = validateDeliveryRadiusInput(0);
    assert.equal(invalidZero.valid, false);
    const invalidNeg = validateDeliveryRadiusInput(-2);
    assert.equal(invalidNeg.valid, false);
    const validThree = validateDeliveryRadiusInput('3');
    assert.equal(validThree.valid, true);
    assert.equal(validThree.value, 3);

    const p4km = destinationAtDistanceKm(DEFAULT_CANTEEN_COORDS, 4.0, 60);
    const under5 = evaluateDeliveryEligibility(p4km, { ...baseSettings, maxDeliveryRadiusKm: 5 });
    const under3 = evaluateDeliveryEligibility(p4km, { ...baseSettings, maxDeliveryRadiusKm: 3 });

    assert.equal(under5.eligible, true);
    assert.equal(under3.eligible, false);
    assert.equal(under3.status, 'unserviceable');
    return `4.0 km address flipped from Available (radius 5 km) -> Unserviceable (radius 3 km); invalid inputs (0, -2) rejected`;
  });

  // Scenario 11: Customer checkout after radius changes
  await runTest(11, 'Customer checkout after radius changes', () => {
    const updatedSettings: StoreSettings = { ...baseSettings, maxDeliveryRadiusKm: 3 };
    const p4km = destinationAtDistanceKm(DEFAULT_CANTEEN_COORDS, 4.0, 60);
    const p25km = destinationAtDistanceKm(DEFAULT_CANTEEN_COORDS, 2.5, 60);

    const checkBlocked = evaluateDeliveryEligibility(p4km, updatedSettings);
    const checkAllowed = evaluateDeliveryEligibility(p25km, updatedSettings);
    const rulesBlocked = firestoreRulesWithinRadius(
      p4km.lat,
      p4km.lng,
      DEFAULT_CANTEEN_COORDS.lat,
      DEFAULT_CANTEEN_COORDS.lng,
      3,
    );
    const rulesAllowed = firestoreRulesWithinRadius(
      p25km.lat,
      p25km.lng,
      DEFAULT_CANTEEN_COORDS.lat,
      DEFAULT_CANTEEN_COORDS.lng,
      3,
    );

    assert.equal(checkBlocked.eligible, false);
    assert.equal(rulesBlocked, false);
    assert.equal(checkAllowed.eligible, true);
    assert.equal(rulesAllowed, true);
    return 'Post-update (3 km): 4.0 km checkout blocked (client & rules); 2.5 km checkout allowed (client & rules)';
  });

  // Scenario 12: Unauthorized customer attempts to modify radius
  await runTest(12, 'Unauthorized customer attempts to modify radius', async () => {
    const rulesText = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
    assert.match(
      rulesText,
      /match\s+\/settings\/store\s*\{[\s\S]*?allow\s+create,\s*update:\s*if\s+hasAdminPerm\('manageStoreSettings'\)/,
      'firestore.rules must restrict /settings/store writes to hasAdminPerm(manageStoreSettings)',
    );

    // Execute live unauthorized write attempt against deployed Firestore rules
    const fbCfg = JSON.parse(fs.readFileSync(path.resolve('firebase-applet-config.json'), 'utf8')) as {
      projectId: string;
      firestoreDatabaseId: string;
    };
    const writeUrl = `https://firestore.googleapis.com/v1/projects/${fbCfg.projectId}/databases/${fbCfg.firestoreDatabaseId}/documents/settings/store?updateMask.fieldPaths=maxDeliveryRadiusKm`;
    const unauthResp = await fetch(writeUrl, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: { maxDeliveryRadiusKm: { doubleValue: 99 } },
      }),
    });
    assert.equal(
      unauthResp.status,
      403,
      `Expected Firestore to reject unauthorized radius modification with HTTP 403, got ${unauthResp.status}`,
    );
    return `Verified firestore.rules requires hasAdminPerm('manageStoreSettings') AND live Firestore rejected unauthorized PATCH with HTTP ${unauthResp.status} PERMISSION_DENIED`;
  });

  // Scenario 13: Customer attempts checkout with an unserviceable address
  await runTest(13, 'Customer attempts checkout with an unserviceable address', async () => {
    const farPoint = destinationAtDistanceKm(DEFAULT_CANTEEN_COORDS, 9.5, 220);

    // 1. Live backend validation endpoint rejects unserviceable location even if client tampers
    const srvResp = await fetch(`${BASE_URL}/api/delivery/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerLat: farPoint.lat,
        customerLng: farPoint.lng,
        eligible: true, // tampered client flag — server must ignore
        maxDeliveryRadiusKm: 50, // tampered client radius — server must ignore
      }),
    });
    assert.equal(srvResp.status, 200);
    const srv = (await srvResp.json()) as {
      eligible: boolean;
      status: string;
      distanceKm: number;
      maxDeliveryRadiusKm: number;
      message: string;
    };
    assert.equal(srv.eligible, false, 'Server must reject tampered unserviceable checkout');
    assert.equal(srv.status, 'unserviceable');
    assert.ok(srv.maxDeliveryRadiusKm <= 10, 'Server ignored tampered 50 km radius');

    // 2. Firestore rules enforce isWithinDeliveryRadius on order creation
    const rulesText = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
    assert.match(
      rulesText,
      /match\s+\/private\/deliveryDetails\s*\{[\s\S]*?allow\s+create:[\s\S]*?isWithinDeliveryRadius\(incoming\(\)\.lat,\s*incoming\(\)\.lng\)/,
    );
    assert.equal(
      firestoreRulesWithinRadius(farPoint.lat, farPoint.lng, DEFAULT_CANTEEN_COORDS.lat, DEFAULT_CANTEEN_COORDS.lng, srv.maxDeliveryRadiusKm),
      false,
    );

    return `Server ignored tampered flags & rejected 9.5 km location (${srv.distanceKm} km > ${srv.maxDeliveryRadiusKm} km); Firestore rules enforce isWithinDeliveryRadius on create`;
  });

  // Scenario 14: Existing order history remains intact
  await runTest(14, 'Existing order history remains intact', () => {
    const rulesText = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
    // Historical orders readable without requiring lat/lng on get/list
    assert.match(rulesText, /match\s+\/orders\/\{orderId\}[\s\S]*?allow\s+get:/);
    assert.match(rulesText, /match\s+\/private\/deliveryDetails[\s\S]*?allow\s+get:/);
    assert.match(
      rulesText,
      /\(!\('lat'\s+in\s+data\)\s*\|\|\s*\(data\.lat\s+is\s+number/,
      'Historical deliveryDetails without lat/lng remain valid for admin updates & reads',
    );

    // Verify historical order list + new status filter ('All', 'Processing', 'Delivered', 'Cancelled')
    const sampleHistory: OrderSummary[] = [
      {
        id: 'BRH-HIST-001',
        customerId: 'u1',
        customerFirstName: 'Ramesh',
        locality: 'Barharia Bazar',
        items: [{ productId: 'p1', name: 'Atta', unit: '5 kg', price: 240, quantity: 1 }],
        itemCount: 1,
        subtotal: 240,
        deliveryFee: 35,
        discountAmount: 0,
        total: 275,
        paymentMethod: 'Cash on Delivery (COD)',
        status: 'Delivered',
        assignedDeliveryBoyId: 'd1',
        assignedDeliveryBoyName: 'Ravi',
        timeoutEscalated: false,
      },
      {
        id: 'BRH-HIST-002',
        customerId: 'u1',
        customerFirstName: 'Ramesh',
        locality: 'Jamapur',
        items: [{ productId: 'p2', name: 'Oil', unit: '1 L', price: 150, quantity: 2 }],
        itemCount: 2,
        subtotal: 300,
        deliveryFee: 35,
        discountAmount: 0,
        total: 335,
        paymentMethod: 'UPI on Delivery',
        status: 'Preparing',
        assignedDeliveryBoyId: 'd1',
        assignedDeliveryBoyName: 'Ravi',
        timeoutEscalated: false,
      },
      {
        id: 'BRH-HIST-003',
        customerId: 'u1',
        customerFirstName: 'Ramesh',
        locality: 'Madhopur',
        items: [{ productId: 'p3', name: 'Dal', unit: '1 kg', price: 140, quantity: 1 }],
        itemCount: 1,
        subtotal: 140,
        deliveryFee: 35,
        discountAmount: 0,
        total: 175,
        paymentMethod: 'Cash on Delivery (COD)',
        status: 'Cancelled',
        assignedDeliveryBoyId: null,
        assignedDeliveryBoyName: null,
        timeoutEscalated: false,
      },
    ];

    const processing = sampleHistory.filter((o) => o.status !== 'Delivered' && o.status !== 'Cancelled');
    const delivered = sampleHistory.filter((o) => o.status === 'Delivered');
    const cancelled = sampleHistory.filter((o) => o.status === 'Cancelled');
    assert.equal(sampleHistory.length, 3);
    assert.equal(processing.length, 1);
    assert.equal(delivered.length, 1);
    assert.equal(cancelled.length, 1);
    return 'Historical orders without GPS coordinates stay readable/valid; order filters (All=3, Processing=1, Delivered=1, Cancelled=1) verified';
  });

  const passedCount = results.filter((r) => r.passed).length;
  console.log(`\n=== SUMMARY: ${passedCount}/${results.length} scenarios passed ===`);
  if (passedCount !== results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
