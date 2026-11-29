/**************************************************************************
 * Workshop: Ecological Niche Modeling to predict the spatial distribution
 *           of disease vectors
 * Case study: Aedes aegypti in the city of Córdoba
 * Preparing satellite predictors in Google Earth Engine
 *
 * For each season, exports two GeoTIFFs (COG) to Google Drive, all on the
 * same grid (30 m, UTM 20S):
 *   1) s2_cordoba_<season>.tif : Sentinel-2 L2A median (B2, B3, B4, B8, B11, B12),
 *                                surface reflectance x 10000,
 *                                + n_obs band (Int16)
 *   2) lst_cordoba_<season>.tif: median land surface temperature from
 *                                Landsat 8 (Collection 2, Level 2, ST_B10),
 *                                in °C, + n_obs band (Float32)
 *
 * n_obs (last band): number of clear observations per pixel used to compute
 * the median.
 *
 * Seasons:
 *   - 1718 (Oct 2017 - Apr 2018): the larval survey season, used to fit the model.
 *   - 2526 (Oct 2025 - Apr 2026): used to project the model to another time.
 *
 * Spectral indices (NDVI, NDWI, NDMI, NDBI) are computed in R during the
 * workshop, from the Sentinel-2 bands.
 *
 * Paste into the Code Editor (https://code.earthengine.google.com) and run.
 * The console lists the images used (Sentinel-2 with the % of the AOI each
 * scene covers) and a chart of LST by date.
 * Then, in the "Tasks" tab, run the four exports.
 **************************************************************************/

// ----------------------------- Parameters --------------------------------
// Ae. aegypti activity season (October to April).
// In filterDate, the end date is excluded.
var SEASONS = [
  {name: '1718', start: '2017-10-01', end: '2018-05-01'},  // larval surveys
  {name: '2526', start: '2025-10-01', end: '2026-05-01'}   // projection
];

var SCALE = 30;              // m
var CRS   = 'EPSG:32720';    // WGS 84 / UTM zone 20S
var DRIVE_FOLDER = 'IILA_taller_enm';  // folder at the root of My Drive

// Study area: rectangle containing the city of Córdoba.
var aoi = ee.Geometry.Rectangle([-64.33, -31.53, -64.05, -31.30]);

// Alternative: Capital department (= city limits) from FAO GAUL.
// var aoi = ee.FeatureCollection('FAO/GAUL/2015/level2')
//   .filter(ee.Filter.eq('ADM1_NAME', 'Cordoba'))
//   .filter(ee.Filter.eq('ADM2_NAME', 'Capital'))
//   .geometry();

Map.centerObject(aoi, 12);
Map.addLayer(aoi, {color: 'yellow'}, 'AOI', false);

// ------------------------- Sentinel-2 + Cloud Score+ ---------------------
// L2A (surface reflectance, SR) in both seasons, so the model is fitted and
// projected with the same product. HARMONIZED corrects the January 2022
// offset change (baseline 04.00), so 1718 and 2526 are on the same scale.
// Note: before December 2018, L2A coverage is incomplete, so 1718 may have
// fewer scenes (check the console and n_obs).
var S2_COLLECTION = 'COPERNICUS/S2_SR_HARMONIZED';

var S2_BANDS = ['B2', 'B3', 'B4', 'B8', 'B11', 'B12'];
var QA_BAND = 'cs_cdf';
var CLEAR_THRESHOLD = 0.60;
// Scenes whose footprint covers less than this fraction of the AOI are dropped.
var MIN_AOI_COVER = 0.40;
// Minimum fraction of each 30 m pixel that must be clear at 10 m.
var MIN_CLEAR_FRACTION = 0.5;
var AOI_AREA = aoi.area(100);

var csPlus = ee.ImageCollection('GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED');

// Candidate scenes, with the fraction of the AOI each one covers ('aoi_cover').
function s2Candidates(start, end) {
  return ee.ImageCollection(S2_COLLECTION)
    .filterBounds(aoi)
    .filterDate(start, end)
    .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 60))
    .map(function (img) {
      var cover = img.geometry().intersection(aoi, ee.ErrorMargin(100))
                     .area(100).divide(AOI_AREA);
      return img.set('aoi_cover', cover);
    })
    .sort('system:time_start');
}

// Each scene, from its native resolution to the output grid (30 m):
//   1) B11 and B12 (20 m) are moved to the 10 m grid without changing their
//      values (each 20 m pixel is repeated in 2x2 10 m pixels).
//   2) The Cloud Score+ cloud mask is applied at 10 m.
//   3) reduceResolution averages the clear 10 m pixels falling in each
//      30 m pixel (3x3), weighted by area.
//   4) 30 m pixels are kept if at least MIN_CLEAR_FRACTION of their area
//      is clear.
function s2To30m(img) {
  var proj10 = img.select('B4').projection();
  var clear = img.select(QA_BAND).gte(CLEAR_THRESHOLD);
  var s30 = img.select(S2_BANDS)
    .reproject(proj10)                       // nearest neighbour, 20 m -> 10 m
    .updateMask(clear)
    .reduceResolution({reducer: ee.Reducer.mean(), maxPixels: 64})
    .reproject({crs: CRS, scale: SCALE});
  // after reduceResolution, the mask is the clear fraction of each pixel:
  // make it 0/1 so the median and n_obs do not use partial masks
  var enough = s30.select('B4').mask().gte(MIN_CLEAR_FRACTION);
  return s30.unmask(0).updateMask(enough)
            .copyProperties(img, ['system:time_start', 'MGRS_TILE', 'aoi_cover']);
}

// Scenes used: those covering at least MIN_AOI_COVER of the AOI.
function getS2(candidates) {
  return candidates
    .filter(ee.Filter.gte('aoi_cover', MIN_AOI_COVER))
    .linkCollection(csPlus, [QA_BAND])
    .map(function (img) { return ee.Image(s2To30m(img)); });
}

// ------------------------- Landsat 8 LST ---------------------------------
// Landsat 8 only in both seasons, so the medians are comparable: Landsat 9
// starts in October 2021 (it would double the dates in 2526) and Landsat 7
// has striped data gaps due to the SLC failure.
function landsatLST(img) {
  var qa = img.select('QA_PIXEL');
  var clear = qa.bitwiseAnd(1 << 0).eq(0)        // no data (fill)
      .and(qa.bitwiseAnd(1 << 1).eq(0))          // dilated cloud
      .and(qa.bitwiseAnd(1 << 3).eq(0))          // cloud
      .and(qa.bitwiseAnd(1 << 4).eq(0))          // cloud shadow
      .and(qa.bitwiseAnd(1 << 5).eq(0));         // snow
  var lst = img.select('ST_B10')
      .multiply(0.00341802).add(149.0)           // C2 L2 scale factors -> K
      .subtract(273.15)                          // K -> °C
      .rename('LST');
  // arithmetic drops the metadata: copy the properties we use
  return lst.updateMask(clear)
      .copyProperties(img, ['system:time_start', 'SPACECRAFT_ID',
                            'WRS_PATH', 'WRS_ROW', 'CLOUD_COVER']);
}

function getLST(start, end) {
  return ee.ImageCollection('LANDSAT/LC08/C02/T1_L2')
    .filterBounds(aoi)
    .filterDate(start, end)
    .filter(ee.Filter.lt('CLOUD_COVER', 60))
    .map(function (img) { return ee.Image(landsatLST(img)); })
    .sort('system:time_start');
}

// ------------------------- Image listing ---------------------------------
// Shows a multi-line text in the console. The label is printed right away
// (so it keeps the script order) and filled in when the data arrive.
function printText(text) {
  var label = ui.Label('Computing...',
    {whiteSpace: 'pre', fontFamily: 'monospace', fontSize: '12px'});
  print(label);
  ee.String(text).evaluate(function (txt, err) {
    label.setValue(err ? 'Error: ' + err : txt);
  });
}

// integer -> text
function fmt(n) { return ee.Number(n).round().int().format(); }

// Sentinel-2: summary and, for each scene used, date, tile and % of the AOI covered.
function printS2Scenes(candidates, col, season) {
  var scenes = col.toList(col.size()).map(function (img) {
    img = ee.Image(img);
    return ee.String(img.date().format('YYYY-MM-dd'))
      .cat('  tile ').cat(img.get('MGRS_TILE'))
      .cat('  AOI ').cat(fmt(ee.Number(img.get('aoi_cover')).multiply(100))).cat('%');
  });
  var nDates = col.aggregate_array('system:time_start')
    .map(function (t) { return ee.Date(t).format('YYYY-MM-dd'); })
    .distinct().size();
  var header = ee.String('Sentinel-2 ' + season + ': ')
    .cat(fmt(candidates.size())).cat(' candidate scenes, ')
    .cat(fmt(candidates.size().subtract(col.size())))
    .cat(' dropped (< ' + MIN_AOI_COVER * 100 + '% of the AOI), ')
    .cat(fmt(col.size())).cat(' used, ')
    .cat(fmt(nDates)).cat(' distinct dates');
  printText(header.cat('\n').cat(ee.List(scenes).join('\n')));
}

// Landsat: summary and, for each scene, date, path/row and scene cloud cover.
function printLandsatScenes(col, season) {
  var scenes = col.toList(col.size()).map(function (img) {
    img = ee.Image(img);
    return ee.String(img.date().format('YYYY-MM-dd'))
      .cat('  path/row ').cat(fmt(img.get('WRS_PATH')))
      .cat('/').cat(fmt(img.get('WRS_ROW')))
      .cat('  clouds ').cat(fmt(img.get('CLOUD_COVER'))).cat('%');
  });
  var header = ee.String('Landsat 8 ' + season + ': ')
    .cat(fmt(col.size())).cat(' scenes');
  printText(header.cat('\n').cat(ee.List(scenes).join('\n')));

  // Mean LST over the AOI for each date (clear pixels only).
  // Scenes from neighbouring path/rows on the same day show as separate points.
  print(ui.Chart.image.series({
    imageCollection: col,
    region: aoi,
    reducer: ee.Reducer.mean(),
    scale: 90,
    xProperty: 'system:time_start'
  }).setOptions({
    title: 'Mean LST over the AOI ' + season + ' (°C)',
    lineWidth: 0, pointSize: 5,
    vAxis: {title: 'LST (°C)'}, legend: {position: 'none'}
  }));
}

// ----------------------------- Export ------------------------------------
function exportImage(img, name) {
  Export.image.toDrive({
    image: img,
    description: name,
    folder: DRIVE_FOLDER,
    fileNamePrefix: name,
    region: aoi,
    scale: SCALE,
    crs: CRS,
    maxPixels: 1e9,
    formatOptions: {cloudOptimized: true}
  });
}

// ----------------------------- By season ---------------------------------
var LST_VIS = {min: 25, max: 50,
  palette: ['313695', '4575b4', 'abd9e9', 'ffffbf', 'fdae61', 'f46d43', 'a50026']};
var NOBS_VIS = {min: 0, max: 30, palette: ['000000', '440154', '21918c', 'fde725']};

SEASONS.forEach(function (season, i) {
  var s2cand = s2Candidates(season.start, season.end);
  var s2col = getS2(s2cand);
  var lstcol = getLST(season.start, season.end);

  printS2Scenes(s2cand, s2col, season.name);
  printLandsatScenes(lstcol, season.name);

  // n_obs: clear observations per pixel (0 = no data)
  var s2nobs  = s2col.select('B4').count().unmask(0).rename('n_obs');
  var lstnobs = lstcol.count().unmask(0).rename('n_obs');

  var s2 = s2col.median().addBands(s2nobs).clip(aoi).toInt16();
  var lst = lstcol.median().addBands(lstnobs).clip(aoi).toFloat();

  var shown = (i === 0);   // only the first season is shown on the map
  Map.addLayer(s2, {bands: ['B4', 'B3', 'B2'], min: 0, max: 2500},
               'S2 true colour ' + season.name, shown);
  Map.addLayer(s2, {bands: ['B8', 'B4', 'B3'], min: 0, max: 4000},
               'S2 false colour ' + season.name, false);
  Map.addLayer(lst.select('LST'), LST_VIS, 'Median LST (°C) ' + season.name, shown);
  Map.addLayer(s2.select('n_obs'), NOBS_VIS, 'S2 n_obs ' + season.name, false);
  Map.addLayer(lst.select('n_obs'), NOBS_VIS, 'LST n_obs ' + season.name, false);

  exportImage(s2,  's2_cordoba_' + season.name);
  exportImage(lst, 'lst_cordoba_' + season.name);
});
