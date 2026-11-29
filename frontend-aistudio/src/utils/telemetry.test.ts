import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyStationThresholdOverrides,
  buildFallbackSsePlan,
  buildScenarioChartData,
  buildStationGeoJson,
  CLOUD_RUN_API_BASE,
  computeDetourRouteDistanceKm,
  computeFloodIntensity,
  estimateImpactedBusDelay,
  extractImpactedBusIdsFromToolOutput,
  extractMapsGroundingLinks,
  extractPolygonRing,
  filterBuses,
  formatRiderAlertClipboard,
  getBusRegion,
  getFallbackTelemetryState,
  getHistoricalCorridorProfile,
  isBusMoving,
  normalizeDetourGeoJson,
  normalizeHydrologyStations,
  resolveApiBase,
  resolveMandarinAdvisory,
  summarizeImpactedDelays,
  validateChatPayload,
  validateIncidentPayload,
  validateStationThresholdPayload,
  validateWatchlistPayload,
} from './telemetry';

test('computeFloodIntensity transitions smoothly from green to red by water_level_m vs danger_threshold_m', () => {
  const low = computeFloodIntensity(1.0, 2.6);
  const warning = computeFloodIntensity(2.24, 2.6);
  const critical = computeFloodIntensity(2.88, 2.6);

  assert.equal(low.label, 'Low');
  assert.ok(low.ratio < 0.5);
  assert.equal(warning.label, 'Warning');
  assert.ok(warning.ratio > 0.8 && warning.ratio < 1.0);
  assert.equal(critical.label, 'Critical');
  assert.equal(critical.color, '#ef4444');
  assert.ok(critical.percentage >= 110);
});

test('isBusMoving distinguishes moving vs stationary vehicles via speed_kmh', () => {
  assert.equal(isBusMoving({ speed_kmh: 28 }), true);
  assert.equal(isBusMoving({ speed_kmh: 0 }), false);
  assert.equal(isBusMoving({ speed_kmh: 0.4 }), false);
});

test('getFallbackTelemetryState seeds Penang Island & Mainland fleet, 5 JPS stations, and exact SG_PINANG polygon', () => {
  const state = getFallbackTelemetryState('FLASH_FLOOD_DANGER', 0);
  assert.equal(state.buses.length, 13);
  assert.equal(state.stations.length, 5);
  // Original 4 George Town seed buses preserved at indices 0..3
  assert.deepEqual(
    state.buses.slice(0, 4).map((b) => b.vehicle_id),
    ['PG-301-A', 'PG-302-B', 'PG-401E-C', 'PG-101-D'],
  );
  assert.equal(state.buses[0].lon, 100.3186);
  assert.equal(state.buses[0].lat, 5.4112);

  // Island + Mainland coverage
  assert.equal(state.buses.filter((b) => getBusRegion(b) === 'island').length, 7);
  assert.equal(state.buses.filter((b) => getBusRegion(b) === 'mainland').length, 6);
  assert.ok(state.stations.some((s) => s.station_key === 'SG_PERAI'));
  assert.ok(state.stations.some((s) => s.station_key === 'SG_JURU'));

  const sgPinang = state.stations.find((s) => s.station_key === 'SG_PINANG');
  assert.ok(sgPinang);
  assert.equal(sgPinang.water_level_m, 2.88);
  assert.equal(sgPinang.status, 'DANGER');
  assert.deepEqual(sgPinang.polygon.geometry.coordinates[0], [
    [100.314, 5.4075],
    [100.323, 5.4075],
    [100.323, 5.4145],
    [100.314, 5.4145],
    [100.314, 5.4075],
  ]);
});

test('filterBuses supports search query, Island/Mainland regions, and moving/stationary/impacted modes', () => {
  const { buses } = getFallbackTelemetryState('NORMAL', 0);
  assert.equal(filterBuses(buses, '', 'all', [], 'island').length, 7);
  assert.equal(filterBuses(buses, '', 'all', [], 'mainland').length, 6);
  assert.ok(filterBuses(buses, '', 'moving', []).length >= 9);
  const stationary = filterBuses(buses, '', 'stationary', []);
  assert.ok(stationary.some((b) => b.vehicle_id === 'PG-302-B'));
  assert.equal(filterBuses(buses, '401E', 'all', []).length, 1);
  assert.equal(filterBuses(buses, 'Butterworth', 'all', [], 'mainland').length >= 1, true);
  assert.equal(filterBuses(buses, '', 'impacted', ['PG-301-A', 'PG-302-B']).length, 2);
});

test('buildStationGeoJson attaches intensity properties for MapLibre flood-intensity layer', () => {
  const { stations } = getFallbackTelemetryState('FLASH_FLOOD_DANGER', 0);
  const fc = buildStationGeoJson(stations);
  assert.equal(fc.type, 'FeatureCollection');
  assert.equal(fc.features.length, stations.length);
  const props = fc.features[0].properties as Record<string, unknown>;
  assert.equal(props.station_key, 'SG_PINANG');
  assert.equal(props.intensity_color, '#ef4444');
  assert.ok(typeof props.intensity_ratio === 'number' && props.intensity_ratio > 1);
});

test('buildFallbackSsePlan creates 3 specialist steps, impacted bus IDs, and detour map_update', () => {
  const state = getFallbackTelemetryState('FLASH_FLOOD_DANGER', 0);
  const plan = buildFallbackSsePlan('FLASH_FLOOD_DANGER', state.buses, state.stations);
  assert.equal(plan.steps.length, 3);
  assert.equal(plan.steps[0].stepEvent.tool, 'hydrology_sentinel_check');
  assert.equal(plan.steps[1].stepEvent.tool, 'transit_telemetry_impact');
  assert.equal(plan.steps[2].stepEvent.tool, 'dispatcher_compute_reroute');

  const extracted = extractImpactedBusIdsFromToolOutput(plan.steps[1].resultEvent.output);
  assert.deepEqual(extracted, ['PG-301-A', 'PG-302-B']);
  assert.ok(plan.mapUpdate);
  assert.equal(plan.mapUpdate.detour_geojson.geometry.type, 'LineString');
  assert.ok(plan.mapUpdate.advisory_en.includes('2.88m'));
  assert.ok(plan.mapUpdate.advisory_bm.includes('2.88m'));
  assert.ok(plan.mapUpdate.advisory_zh.includes('2.88m'));
});

test('resolveMandarinAdvisory honors backend advisory_zh and synthesizes fallback when omitted', () => {
  const fromBackend = resolveMandarinAdvisory({
    advisory_zh: '后端实时中文水灾通告',
    scenario: 'FLASH_FLOOD_DANGER',
  });
  assert.equal(fromBackend, '后端实时中文水灾通告');

  const synthesized = resolveMandarinAdvisory({
    advisory_en:
      'FLASH FLOOD ALERT at Sungai Pinang. Rapid Penang routes (301, 302) diverted via Jalan Perak → Tun Dr Lim Chong Eu Expressway.',
    scenario: 'FLASH_FLOOD_DANGER',
    bypass_corridor: 'Jalan Perak → Tun Dr Lim Chong Eu Expressway',
    detour_distance_km: 7.9,
    added_travel_time_mins: 3,
  });
  assert.ok(synthesized.includes('突发水灾警报'));
  assert.ok(synthesized.includes('301, 302'));
  assert.ok(synthesized.includes('7.9 公里'));
  assert.ok(synthesized.includes('+3 分钟'));

  const airItam = resolveMandarinAdvisory({
    advisory_en: 'FLASH FLOOD ALERT at Sungai Air Itam (Kampung Melayu).',
    scenario: 'FLASH_FLOOD_DANGER',
  });
  assert.ok(airItam.includes('亚依淡河（甘榜马来由）'));
});

test('formatRiderAlertClipboard and payload validators enforce strict contracts', () => {
  const formatted = formatRiderAlertClipboard('English alert', 'Amaran Bahasa', '中文警报');
  assert.ok(formatted.includes('EN: English alert'));
  assert.ok(formatted.includes('BM: Amaran Bahasa'));
  assert.ok(formatted.includes('ZH: 中文警报'));

  const valid = validateIncidentPayload({
    scenario: 'FLASH_FLOOD_DANGER',
    stationKey: 'SG_PINANG',
    waterLevelM: 2.88,
    dangerThresholdM: 2.6,
    impactedBusIds: ['PG-301-A'],
    advisoryEn: 'Reroute active',
    advisoryBm: 'Lencongan aktif',
    summary: 'Summary text',
  });
  assert.equal(valid.ok, true);

  const invalid = validateIncidentPayload({ scenario: 'UNKNOWN' });
  assert.equal(invalid.ok, false);

  const validWatch = validateWatchlistPayload({
    stationKey: 'SG_PINANG',
    customAlertLevelM: 2.35,
    notes: 'Watch Jln P. Ramlee bridge',
  });
  assert.equal(validWatch.ok, true);

  const invalidWatch = validateWatchlistPayload({
    stationKey: 'SG_PINANG',
    customAlertLevelM: -5,
  });
  assert.equal(invalidWatch.ok, false);
});

test('buildScenarioChartData normalizes PostgreSQL GROUP BY rows across all 3 scenarios', () => {
  const result = buildScenarioChartData([
    { scenario: 'FLASH_FLOOD_DANGER', count: 6 },
    { scenario: 'HEAVY_RAIN', count: 3 },
    { scenario: 'NORMAL', count: 1 },
  ]);
  assert.equal(result.total, 10);
  assert.equal(result.distribution.length, 3);
  assert.equal(result.distribution[0].scenario, 'NORMAL');
  assert.equal(result.distribution[0].percentage, 10);
  assert.equal(result.distribution[1].scenario, 'HEAVY_RAIN');
  assert.equal(result.distribution[1].count, 3);
  assert.equal(result.distribution[2].scenario, 'FLASH_FLOOD_DANGER');
  assert.equal(result.distribution[2].percentage, 60);
  assert.equal(result.distribution[2].color, '#ef4444');

  const empty = buildScenarioChartData([]);
  assert.equal(empty.total, 0);
  assert.deepEqual(
    empty.distribution.map((d) => d.count),
    [0, 0, 0],
  );
});

test('extractMapsGroundingLinks extracts safe Google Maps URIs and review snippets while blocking unsafe schemes', () => {
  const links = extractMapsGroundingLinks([
    {
      maps: {
        title: 'Hospital Pulau Pinang',
        uri: 'https://maps.google.com/?cid=12345',
        placeAnswerSources: {
          reviewSnippets: [
            {
              content: '24-hour emergency trauma center near Jalan Residensi.',
              googleMapsUri: 'https://maps.google.com/review/1',
            },
          ],
        },
      },
    },
    {
      maps: {
        title: 'Malicious Link',
        uri: 'javascript:alert(1)',
      },
    },
  ]);

  assert.equal(links.length, 2);
  assert.ok(links.some((l) => l.uri === 'https://maps.google.com/?cid=12345'));
  assert.ok(links.some((l) => l.uri === 'https://maps.google.com/review/1'));
  assert.ok(!links.some((l) => l.uri.startsWith('javascript:')));
});

test('validateChatPayload enforces message structure and allowlisted Gemini models', () => {
  const ok = validateChatPayload({
    messages: [{ role: 'user', text: 'Where is the nearest emergency shelter near Jalan P. Ramlee?' }],
    model: 'gemini-4-hydrogen',
    useMapsGrounding: true,
    scenario: 'FLASH_FLOOD_DANGER',
    userLocation: { latitude: 5.411, longitude: 100.324 },
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.data.model, 'gemini-4-hydrogen');
    assert.equal(ok.data.useMapsGrounding, true);
  }

  const bad = validateChatPayload({ messages: [] });
  assert.equal(bad.ok, false);
});

test('validateStationThresholdPayload validates stationKey and danger_threshold_m range', () => {
  const valid = validateStationThresholdPayload({
    stationKey: 'sg_pinang',
    dangerThresholdM: 2.15,
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.data.stationKey, 'SG_PINANG');
    assert.equal(valid.data.dangerThresholdM, 2.15);
  }

  assert.equal(
    validateStationThresholdPayload({ stationKey: 'SG_PINANG', dangerThresholdM: 0.2 }).ok,
    false,
  );
  assert.equal(
    validateStationThresholdPayload({ stationKey: 'SG_PINANG', dangerThresholdM: 25 }).ok,
    false,
  );
  assert.equal(
    validateStationThresholdPayload({ stationKey: 'bad key!', dangerThresholdM: 2.5 }).ok,
    false,
  );
});

test('applyStationThresholdOverrides updates danger_threshold_m and recalculates station status', () => {
  const { stations } = getFallbackTelemetryState('NORMAL', 0);
  // SG_PINANG starts at water_level_m = 1.18m, danger_threshold_m = 2.6m (NORMAL)
  const overridden = applyStationThresholdOverrides(stations, [
    { stationKey: 'SG_PINANG', dangerThresholdM: 1.1 },
    { stationKey: 'SG_AIR_ITAM', dangerThresholdM: 1.25 },
  ]);

  const sgPinang = overridden.find((s) => s.station_key === 'SG_PINANG');
  const sgAirItam = overridden.find((s) => s.station_key === 'SG_AIR_ITAM');
  const sgJelutong = overridden.find((s) => s.station_key === 'SG_JELUTONG');

  assert.equal(sgPinang?.danger_threshold_m, 1.1);
  assert.equal(sgPinang?.status, 'DANGER');
  assert.equal(sgAirItam?.danger_threshold_m, 1.25);
  assert.equal(sgAirItam?.status, 'WARNING');
  assert.equal(sgJelutong?.danger_threshold_m, 2.2);
  assert.equal(sgJelutong?.status, 'NORMAL');
});

test('resolveApiBase defaults to Cloud Run and ignores self-referential port 3000 origin', () => {
  assert.equal(resolveApiBase(undefined), CLOUD_RUN_API_BASE);
  assert.equal(resolveApiBase('http://localhost:3000'), CLOUD_RUN_API_BASE);
  assert.equal(
    resolveApiBase('https://preview.example.com/', 'https://preview.example.com'),
    CLOUD_RUN_API_BASE,
  );
  assert.equal(
    resolveApiBase('https://custom-backend.run.app/'),
    'https://custom-backend.run.app',
  );
});

test('normalizeHydrologyStations and extractPolygonRing handle Feature, raw Polygon, and bbox-only stations', () => {
  const { stations } = getFallbackTelemetryState('NORMAL', 0);
  const rawGeometryStation = {
    ...stations[0],
    // Exact shape returned by Cloud Run POST /api/simulator/scenario
    polygon: {
      type: 'Polygon',
      coordinates: [
        [
          [100.3125, 5.4045],
          [100.3168, 5.412],
          [100.3255, 5.4105],
          [100.3125, 5.4045],
        ],
      ],
    },
  } as unknown as typeof stations[0];

  const bboxOnlyStation = {
    ...stations[1],
    polygon: undefined,
  } as unknown as typeof stations[1];

  const normalized = normalizeHydrologyStations([stations[0], rawGeometryStation, bboxOnlyStation]);
  assert.equal(normalized.length, 3);
  assert.equal(normalized[1].polygon.type, 'Feature');
  assert.equal(normalized[1].polygon.geometry.type, 'Polygon');
  assert.equal(normalized[1].polygon.geometry.coordinates[0].length, 4);
  assert.equal(extractPolygonRing(rawGeometryStation).length, 4);
  assert.equal(normalized[2].polygon.geometry.coordinates[0].length, 5);

  const rawLine = normalizeDetourGeoJson({
    type: 'LineString',
    coordinates: [
      [100.318, 5.408],
      [100.324, 5.411],
    ],
  });
  assert.equal(rawLine?.type, 'Feature');
  assert.equal(rawLine?.geometry.coordinates.length, 2);
  assert.equal(normalizeDetourGeoJson(null), null);
});

test('computeDetourRouteDistanceKm and getHistoricalCorridorProfile compute realistic Penang baselines', () => {
  const state = getFallbackTelemetryState('FLASH_FLOOD_DANGER', 0);
  const plan = buildFallbackSsePlan('FLASH_FLOOD_DANGER', state.buses, state.stations);
  const geomKm = computeDetourRouteDistanceKm(plan.mapUpdate?.detour_geojson);
  assert.ok(geomKm !== null && geomKm > 3 && geomKm < 10);
  assert.equal(computeDetourRouteDistanceKm(null), null);

  const profile301 = getHistoricalCorridorProfile(state.buses[0]);
  assert.equal(profile301.routeKey, '301');
  assert.ok(profile301.historicalAvgSpeedKmh > 15);

  const unknownMainland = getHistoricalCorridorProfile({
    route: '999X',
    lon: 100.41,
    region: 'mainland',
  });
  assert.equal(unknownMainland.routeKey, 'MAINLAND_DEFAULT');
});

test('estimateImpactedBusDelay and summarizeImpactedDelays calculate arrival delays from detour route and historical travel times', () => {
  const state = getFallbackTelemetryState('FLASH_FLOOD_DANGER', 0);
  const plan = buildFallbackSsePlan('FLASH_FLOOD_DANGER', state.buses, state.stations);
  const movingBus = state.buses[0]; // PG-301-A (6 km/h)
  const stationaryBus = state.buses[1]; // PG-302-B (0 km/h)

  const movingEst = estimateImpactedBusDelay(movingBus, {
    detourGeoJson: plan.mapUpdate?.detour_geojson,
    scenario: 'FLASH_FLOOD_DANGER',
    stations: state.stations,
  });
  const stationaryEst = estimateImpactedBusDelay(stationaryBus, {
    detourGeoJson: plan.mapUpdate?.detour_geojson,
    scenario: 'FLASH_FLOOD_DANGER',
    stations: state.stations,
  });

  assert.equal(movingEst.basis, 'detour_route');
  assert.ok(movingEst.delayMins >= 3 && movingEst.delayMins <= 25);
  assert.ok(stationaryEst.delayMins >= movingEst.delayMins);
  assert.equal(Number((movingEst.baselineMins + movingEst.delayMins).toFixed(1)), movingEst.detourMins);
  assert.equal(movingEst.detourDistanceKm, 4.8);

  const heavyRainEst = estimateImpactedBusDelay(stationaryBus, {
    detourGeoJson: null,
    scenario: 'HEAVY_RAIN',
    stations: getFallbackTelemetryState('HEAVY_RAIN', 0).stations,
  });
  assert.equal(heavyRainEst.basis, 'corridor_estimate');
  assert.ok(heavyRainEst.delayMins >= 1);
  assert.ok(heavyRainEst.delayMins < stationaryEst.delayMins);

  const summary = summarizeImpactedDelays(state.buses, ['PG-301-A', 'PG-302-B'], {
    detourGeoJson: plan.mapUpdate?.detour_geojson,
    scenario: 'FLASH_FLOOD_DANGER',
    stations: state.stations,
  });
  assert.equal(summary.impactedCount, 2);
  assert.equal(summary.minDelayMins, Math.min(movingEst.delayMins, stationaryEst.delayMins));
  assert.equal(summary.maxDelayMins, Math.max(movingEst.delayMins, stationaryEst.delayMins));
  assert.ok(summary.avgDelayMins >= summary.minDelayMins && summary.avgDelayMins <= summary.maxDelayMins);
  assert.equal(summary.byVehicleId['PG-301-A'].delayMins, movingEst.delayMins);
  assert.equal(summary.byVehicleId['PG-302-B'].delayMins, stationaryEst.delayMins);
});

test('computeDetourRouteDistanceKm measures Haversine distance along detour GeoJSON LineString', () => {
  const state = getFallbackTelemetryState('FLASH_FLOOD_DANGER', 0);
  const plan = buildFallbackSsePlan('FLASH_FLOOD_DANGER', state.buses, state.stations);
  assert.ok(plan.mapUpdate);

  const km = computeDetourRouteDistanceKm(plan.mapUpdate.detour_geojson);
  assert.ok(km !== null && km > 3.5 && km < 6.5, `Expected George Town detour ~4.5-5.5km, got ${km}`);
  assert.equal(computeDetourRouteDistanceKm(null), null);
});

test('estimateImpactedBusDelay and summarizeImpactedDelays compute route- and detour-aware arrival delays', () => {
  const floodState = getFallbackTelemetryState('FLASH_FLOOD_DANGER', 0);
  const floodPlan = buildFallbackSsePlan('FLASH_FLOOD_DANGER', floodState.buses, floodState.stations);
  const rainState = getFallbackTelemetryState('HEAVY_RAIN', 0);
  const rainPlan = buildFallbackSsePlan('HEAVY_RAIN', rainState.buses, rainState.stations);

  const bus301 = floodState.buses.find((b) => b.vehicle_id === 'PG-301-A')!;
  const bus302 = floodState.buses.find((b) => b.vehicle_id === 'PG-302-B')!;
  const mainlandBus = floodState.buses.find((b) => b.vehicle_id === 'SP-701-H')!;

  assert.equal(getHistoricalCorridorProfile(bus301).routeKey, '301');
  assert.equal(getHistoricalCorridorProfile(mainlandBus).routeKey, '701');
  assert.equal(
    getHistoricalCorridorProfile({ route: 'UNKNOWN', lon: 100.4, region: 'mainland' }).routeKey,
    'MAINLAND_DEFAULT',
  );

  const floodMoving = estimateImpactedBusDelay(bus301, {
    detourGeoJson: floodPlan.mapUpdate?.detour_geojson,
    scenario: 'FLASH_FLOOD_DANGER',
    stations: floodState.stations,
  });
  const floodStationary = estimateImpactedBusDelay(bus302, {
    detourGeoJson: floodPlan.mapUpdate?.detour_geojson,
    scenario: 'FLASH_FLOOD_DANGER',
    stations: floodState.stations,
  });
  const rainMoving = estimateImpactedBusDelay(
    rainState.buses.find((b) => b.vehicle_id === 'PG-301-A')!,
    {
      detourGeoJson: rainPlan.mapUpdate?.detour_geojson,
      scenario: 'HEAVY_RAIN',
      stations: rainState.stations,
    },
  );

  assert.equal(floodMoving.basis, 'detour_route');
  assert.ok(floodMoving.delayMins >= 3 && floodMoving.delayMins <= 20);
  assert.ok(
    floodStationary.delayMins >= floodMoving.delayMins,
    `Stationary bus (${floodStationary.delayMins}m) should have >= delay than moving bus (${floodMoving.delayMins}m)`,
  );
  assert.ok(
    floodMoving.delayMins >= rainMoving.delayMins,
    `Flash flood delay (${floodMoving.delayMins}m) should be >= heavy rain delay (${rainMoving.delayMins}m)`,
  );
  assert.ok(floodMoving.detourMins > floodMoving.baselineMins);

  const summary = summarizeImpactedDelays(floodState.buses, ['PG-301-A', 'PG-302-B'], {
    detourGeoJson: floodPlan.mapUpdate?.detour_geojson,
    scenario: 'FLASH_FLOOD_DANGER',
    stations: floodState.stations,
  });
  assert.equal(summary.impactedCount, 2);
  assert.equal(summary.byVehicleId['PG-301-A'].delayMins, floodMoving.delayMins);
  assert.equal(summary.byVehicleId['PG-302-B'].delayMins, floodStationary.delayMins);
  assert.ok(summary.minDelayMins <= summary.avgDelayMins && summary.avgDelayMins <= summary.maxDelayMins);
  assert.ok(summary.detourDistanceKm !== null && summary.detourDistanceKm > 0);
});

