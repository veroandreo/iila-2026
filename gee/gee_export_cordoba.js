/**************************************************************************
 * Taller: Modelado de nicho ecológico para predecir la distribución espacial
 *         de vectores de enfermedades
 * Caso de estudio: Aedes aegypti en la ciudad de Córdoba
 * Preparación de predictores satelitales en Google Earth Engine
 *
 * Para cada temporada exporta dos GeoTIFF (COG) a Google Drive, todos en la
 * misma grilla (30 m, UTM 20S):
 *   1) s2_cordoba_<temporada>.tif : mediana Sentinel-2 L2A (B2, B3, B4, B8, B11, B12),
 *                                   reflectancia de superficie x 10000,
 *                                   + banda n_obs (Int16)
 *   2) lst_cordoba_<temporada>.tif: mediana de temperatura de superficie
 *                                   Landsat 8 (Collection 2, Level 2, ST_B10),
 *                                   en °C, + banda n_obs (Float32)
 *
 * n_obs (última banda): cantidad de observaciones despejadas de cada píxel
 * con las que se calculó la mediana.
 *
 * Temporadas:
 *   - 1718 (oct 2017 - abr 2018): la de los muestreos de larvas, para ajustar el modelo.
 *   - 2526 (oct 2025 - abr 2026): para proyectar el modelo a otro momento.
 *
 * Los índices espectrales (NDVI, NDWI, NDMI, NDBI) se calculan en R durante
 * el taller, a partir de las bandas de Sentinel-2.
 *
 * Pegar en el Code Editor (https://code.earthengine.google.com) y ejecutar.
 * En la consola se listan las imágenes usadas (Sentinel-2 con el % del AOI
 * que cubre cada escena) y un gráfico de LST por fecha.
 * Luego, en la pestaña "Tasks", correr las cuatro exportaciones.
 **************************************************************************/

// ----------------------------- Parámetros --------------------------------
// Temporada de actividad de Ae. aegypti (octubre a abril).
// En filterDate, la fecha final no se incluye.
var SEASONS = [
  {name: '1718', start: '2017-10-01', end: '2018-05-01'},  // muestreos de larvas
  {name: '2526', start: '2025-10-01', end: '2026-05-01'}   // proyección
];

var SCALE = 30;              // m
var CRS   = 'EPSG:32720';    // WGS 84 / UTM zona 20S
var DRIVE_FOLDER = 'IILA_taller_enm';  // carpeta en la raíz de Mi unidad

// Área de estudio: rectángulo que contiene al ejido de la ciudad de Córdoba.
var aoi = ee.Geometry.Rectangle([-64.33, -31.53, -64.05, -31.30]);

// Alternativa: departamento Capital (= ejido municipal) desde FAO GAUL.
// var aoi = ee.FeatureCollection('FAO/GAUL/2015/level2')
//   .filter(ee.Filter.eq('ADM1_NAME', 'Cordoba'))
//   .filter(ee.Filter.eq('ADM2_NAME', 'Capital'))
//   .geometry();

Map.centerObject(aoi, 12);
Map.addLayer(aoi, {color: 'yellow'}, 'AOI', false);

// ------------------------- Sentinel-2 + Cloud Score+ ---------------------
// L2A (reflectancia de superficie, SR) en las dos temporadas, para ajustar y
// proyectar el modelo con el mismo producto. HARMONIZED corrige el cambio de
// offset de enero de 2022 (baseline 04.00), para que 1718 y 2526 estén en la
// misma escala. Ojo: antes de diciembre de 2018 el L2A no tiene cobertura
// completa, así que en 1718 puede haber menos escenas (ver consola y n_obs).
var S2_COLLECTION = 'COPERNICUS/S2_SR_HARMONIZED';

var S2_BANDS = ['B2', 'B3', 'B4', 'B8', 'B11', 'B12'];
var QA_BAND = 'cs_cdf';
var CLEAR_THRESHOLD = 0.60;
// Se descartan las escenas cuyo footprint cubre menos de esta fracción del AOI.
var MIN_AOI_COVER = 0.40;
// Fracción mínima de cada píxel de 30 m que tiene que estar despejada a 10 m.
var MIN_CLEAR_FRACTION = 0.5;
var AOI_AREA = aoi.area(100);

var csPlus = ee.ImageCollection('GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED');

// Escenas candidatas, con la fracción del AOI que cubre cada una ('aoi_cover').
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

// Cada escena, de su resolución original a la grilla de salida (30 m):
//   1) B11 y B12 (20 m) pasan a la grilla de 10 m sin cambiar sus valores
//      (cada píxel de 20 m se repite en 2x2 píxeles de 10 m).
//   2) La máscara de nubes de Cloud Score+ se aplica a 10 m.
//   3) reduceResolution promedia los píxeles despejados de 10 m que caen en
//      cada píxel de 30 m (3x3), ponderando por área.
//   4) Se conservan los píxeles de 30 m con al menos MIN_CLEAR_FRACTION de su
//      superficie despejada.
function s2To30m(img) {
  var proj10 = img.select('B4').projection();
  var clear = img.select(QA_BAND).gte(CLEAR_THRESHOLD);
  var s30 = img.select(S2_BANDS)
    .reproject(proj10)                       // vecino más cercano, 20 m -> 10 m
    .updateMask(clear)
    .reduceResolution({reducer: ee.Reducer.mean(), maxPixels: 64})
    .reproject({crs: CRS, scale: SCALE});
  // tras reduceResolution, la máscara es la fracción despejada de cada píxel:
  // la pasamos a 0/1 para que la mediana y n_obs no usen máscaras parciales
  var enough = s30.select('B4').mask().gte(MIN_CLEAR_FRACTION);
  return s30.unmask(0).updateMask(enough)
            .copyProperties(img, ['system:time_start', 'MGRS_TILE', 'aoi_cover']);
}

// Escenas usadas: cubren al menos MIN_AOI_COVER del AOI.
function getS2(candidates) {
  return candidates
    .filter(ee.Filter.gte('aoi_cover', MIN_AOI_COVER))
    .linkCollection(csPlus, [QA_BAND])
    .map(function (img) { return ee.Image(s2To30m(img)); });
}

// ------------------------- Landsat 8 LST ---------------------------------
// Solo Landsat 8 en las dos temporadas, para que las medianas sean
// comparables: Landsat 9 empieza en octubre de 2021 (duplicaría las fechas
// de 2526) y Landsat 7 tiene franjas sin datos por la falla del SLC.
function landsatLST(img) {
  var qa = img.select('QA_PIXEL');
  var clear = qa.bitwiseAnd(1 << 0).eq(0)        // sin datos (fill)
      .and(qa.bitwiseAnd(1 << 1).eq(0))          // nube dilatada
      .and(qa.bitwiseAnd(1 << 3).eq(0))          // nube
      .and(qa.bitwiseAnd(1 << 4).eq(0))          // sombra de nube
      .and(qa.bitwiseAnd(1 << 5).eq(0));         // nieve
  var lst = img.select('ST_B10')
      .multiply(0.00341802).add(149.0)           // factores de escala C2 L2 -> K
      .subtract(273.15)                          // K -> °C
      .rename('LST');
  // las operaciones aritméticas pierden los metadatos: copiamos los que usamos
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

// ------------------------- Listado de imágenes ---------------------------
// Muestra un texto de varias líneas en la consola. La etiqueta se imprime
// enseguida (así respeta el orden del script) y se completa al llegar el dato.
function printText(text) {
  var label = ui.Label('Calculando...',
    {whiteSpace: 'pre', fontFamily: 'monospace', fontSize: '12px'});
  print(label);
  ee.String(text).evaluate(function (txt, err) {
    label.setValue(err ? 'Error: ' + err : txt);
  });
}

// número entero -> texto
function fmt(n) { return ee.Number(n).round().int().format(); }

// Sentinel-2: resumen y, por escena usada, fecha, tile y % del AOI que cubre.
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
    .cat(fmt(candidates.size())).cat(' escenas candidatas, ')
    .cat(fmt(candidates.size().subtract(col.size())))
    .cat(' descartadas (< ' + MIN_AOI_COVER * 100 + '% del AOI), ')
    .cat(fmt(col.size())).cat(' usadas, ')
    .cat(fmt(nDates)).cat(' fechas distintas');
  printText(header.cat('\n').cat(ee.List(scenes).join('\n')));
}

// Landsat: resumen y, por escena, fecha, path/row y % de nubes de la escena.
function printLandsatScenes(col, season) {
  var scenes = col.toList(col.size()).map(function (img) {
    img = ee.Image(img);
    return ee.String(img.date().format('YYYY-MM-dd'))
      .cat('  path/row ').cat(fmt(img.get('WRS_PATH')))
      .cat('/').cat(fmt(img.get('WRS_ROW')))
      .cat('  nubes ').cat(fmt(img.get('CLOUD_COVER'))).cat('%');
  });
  var header = ee.String('Landsat 8 ' + season + ': ')
    .cat(fmt(col.size())).cat(' escenas');
  printText(header.cat('\n').cat(ee.List(scenes).join('\n')));

  // LST media en el AOI para cada fecha (solo píxeles despejados).
  // Escenas de path/row vecinos el mismo día aparecen como puntos separados.
  print(ui.Chart.image.series({
    imageCollection: col,
    region: aoi,
    reducer: ee.Reducer.mean(),
    scale: 90,
    xProperty: 'system:time_start'
  }).setOptions({
    title: 'LST media en el AOI ' + season + ' (°C)',
    lineWidth: 0, pointSize: 5,
    vAxis: {title: 'LST (°C)'}, legend: {position: 'none'}
  }));
}

// ----------------------------- Exportación -------------------------------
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

// ----------------------------- Por temporada -----------------------------
var LST_VIS = {min: 25, max: 50,
  palette: ['313695', '4575b4', 'abd9e9', 'ffffbf', 'fdae61', 'f46d43', 'a50026']};
var NOBS_VIS = {min: 0, max: 30, palette: ['000000', '440154', '21918c', 'fde725']};

SEASONS.forEach(function (season, i) {
  var s2cand = s2Candidates(season.start, season.end);
  var s2col = getS2(s2cand);
  var lstcol = getLST(season.start, season.end);

  printS2Scenes(s2cand, s2col, season.name);
  printLandsatScenes(lstcol, season.name);

  // n_obs: observaciones despejadas por píxel (0 = sin datos)
  var s2nobs  = s2col.select('B4').count().unmask(0).rename('n_obs');
  var lstnobs = lstcol.count().unmask(0).rename('n_obs');

  var s2 = s2col.median().addBands(s2nobs).clip(aoi).toInt16();
  var lst = lstcol.median().addBands(lstnobs).clip(aoi).toFloat();

  var shown = (i === 0);   // en el mapa se ve solo la primera temporada
  Map.addLayer(s2, {bands: ['B4', 'B3', 'B2'], min: 0, max: 2500},
               'S2 color verdadero ' + season.name, shown);
  Map.addLayer(s2, {bands: ['B8', 'B4', 'B3'], min: 0, max: 4000},
               'S2 falso color ' + season.name, false);
  Map.addLayer(lst.select('LST'), LST_VIS, 'LST mediana (°C) ' + season.name, shown);
  Map.addLayer(s2.select('n_obs'), NOBS_VIS, 'S2 n_obs ' + season.name, false);
  Map.addLayer(lst.select('n_obs'), NOBS_VIS, 'LST n_obs ' + season.name, false);

  exportImage(s2,  's2_cordoba_' + season.name);
  exportImage(lst, 'lst_cordoba_' + season.name);
});
