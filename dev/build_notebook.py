"""Genera taller_enm_aedes_cordoba.ipynb para Google Colab.

Runtime de Python (como en Pavia): las celdas de Python montan el Drive y bajan los
datos; las de R corren con la magia %%R de rpy2 (ya instalado en Colab).

Editar las celdas acá y volver a correr:  python dev/build_notebook.py
Con --rscript, escribe además test_notebook.R con las celdas de R
(sin las de instalación) para probar el flujo localmente.
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).parent        # dev/
ROOT = HERE.parent
cells = []

# tamaño de las figuras de R en Colab
R_MAGIC = "%%R -w 1100 -h 650"


def md(text):
    cells.append(("markdown", text.strip("\n"), False))


def py(code, colab_only=True):
    cells.append(("python", code.strip("\n"), colab_only))


def r(code, colab_only=False):
    cells.append(("r", code.strip("\n"), colab_only))


# ---------------------------------------------------------------------------
md(r"""
# Modelado de nicho ecológico de *Aedes aegypti* en la ciudad de Córdoba

**Curso ASI-IILA · Aplicaciones avanzadas de datos satelitales abiertos · CONAE / UNC**
Verónica Andreo

En este taller vamos a:

1. Calcular **predictores ambientales** a partir de imágenes **Sentinel-2** y **Landsat 8/9**
   (preprocesadas en Google Earth Engine).
2. Combinarlos con registros de presencia de *Ae. aegypti* (ovitrampas positivas).
3. Ajustar un modelo de **máxima entropía (Maxent)** con el paquete
   [SDMtune](https://consbiol-unibern.github.io/SDMtune/), seleccionar variables y evaluarlo.
4. Generar un **mapa de aptitud ambiental** para el vector en la ciudad.

> El notebook usa el entorno de ejecución de **Python** que viene por defecto en Colab.
> Las celdas que empiezan con `%%R` se ejecutan en **R**.
""")

md(r"""
## 0. Preparar el entorno

### Montar Google Drive

Al ejecutar la celda, Colab pide permiso para acceder a tu Drive: aceptá con tu cuenta
de Google. También se puede montar haciendo clic en el ícono de carpeta 🗂 de la barra
izquierda y luego en el ícono de Drive.
""")

py(r"""
from google.colab import drive
drive.mount('/content/drive')
""")

md(r"""
### Bajar los datos a tu Drive

Descargamos el archivo `taller_enm.zip` en `MyDrive` y lo descomprimimos en la carpeta
`MyDrive/taller_enm`. Si ya existe, no se vuelve a descargar.
""")

py(r"""
import gdown, os, zipfile

dest = '/content/drive/MyDrive'
data_dir = f'{dest}/taller_enm'
zip_path = f'{dest}/taller_enm.zip'
file_id = 'ID_DEL_ZIP_EN_DRIVE'   # <- reemplazar por el ID del zip compartido

if not os.path.exists(zip_path):
    gdown.download(id=file_id, output=zip_path, quiet=False)
else:
    print(f'El archivo ya existe: {zip_path}')

if not os.path.exists(f'{data_dir}/s2_cordoba.tif'):
    with zipfile.ZipFile(zip_path, 'r') as z:
        z.extractall(dest)

os.listdir(data_dir)
""")

md(r"""
Para verificar, abrí el ícono de carpeta 🗂 de la barra izquierda y navegá a
`drive` → `MyDrive` → `taller_enm`. Tienen que estar estos archivos:

```
taller_enm
├── aedes_cordoba.csv
├── lst_cordoba.tif
└── s2_cordoba.tif
```
""")

md(r"""
### Instalar los paquetes de R

Activamos la conexión con R (rpy2) e instalamos los paquetes desde los binarios de
Posit Package Manager. Tarda alrededor de un minuto, en lugar de los más de 10 minutos
que lleva compilarlos.
""")

py(r"""
# librerías de sistema que necesita terra
!apt-get -qq update > /dev/null && apt-get -qq install -y libgdal-dev libgeos-dev libproj-dev libudunits2-dev > /dev/null

%load_ext rpy2.ipython
""")

r(r"""
t0 <- Sys.time()

# binarios de CRAN para la versión de Ubuntu de Colab
codename <- system("lsb_release -cs", intern = TRUE)
options(
  repos = c(CRAN = sprintf("https://packagemanager.posit.co/cran/__linux__/%s/latest", codename)),
  HTTPUserAgent = sprintf("R/%s R (%s)", getRversion(),
                          paste(getRversion(), R.version["platform"],
                                R.version["arch"], R.version["os"]))
)

pkgs <- c("terra", "SDMtune", "maxnet", "zeallot", "ggplot2", "patchwork")
install.packages(setdiff(pkgs, rownames(installed.packages())))

Sys.time() - t0
""", colab_only=True)

r(r"""
library(terra)
library(SDMtune)
library(zeallot)    # operador %<-%
library(ggplot2)
library(patchwork)  # para combinar gráficos
""")

md(r"""
## 1. Datos

- `s2_cordoba.tif`: mediana de Sentinel-2 SR (bandas B2, B3, B4, B8, B11, B12) en la
  temporada de actividad del mosquito, con nubes enmascaradas con Cloud Score+.
- `lst_cordoba.tif`: mediana de temperatura de superficie (LST, °C) de Landsat 8/9.
- `aedes_cordoba.csv`: ovitrampas con presencia de *Ae. aegypti* (columnas `lon`, `lat`).

Los dos rásters están en la misma grilla: 30 m, UTM 20S (EPSG:32720).
El script de GEE que los genera está en
[`gee/gee_export_cordoba.js`](https://github.com/veroandreo/iila-cordoba-2026/blob/main/gee/gee_export_cordoba.js).
""")

r(r"""
data_dir <- "/content/drive/MyDrive/taller_enm"

files <- file.path(data_dir, c(s2 = "s2_cordoba.tif",
                               lst = "lst_cordoba.tif",
                               pts = "aedes_cordoba.csv"))
names(files) <- c("s2", "lst", "pts")
file.exists(files)
""")

r(r"""
s2  <- rast(files["s2"]) / 10000          # reflectancia (0-1)
names(s2) <- c("B2", "B3", "B4", "B8", "B11", "B12")

lst <- rast(files["lst"])
names(lst) <- "LST"

s2
""")

r(r"""
par(mfrow = c(1, 2))
plotRGB(s2, r = "B4", g = "B3", b = "B2", stretch = "lin", main = "Color verdadero (4-3-2)")
plotRGB(s2, r = "B8", g = "B4", b = "B3", stretch = "lin", main = "Falso color (8-4-3)")
""")

md(r"""
## 2. Predictores: índices espectrales y temperatura

*Ae. aegypti* es un mosquito urbano y doméstico: cría en recipientes artificiales
alrededor de las viviendas. ¿Qué características del ambiente urbano podemos medir
desde el espacio?

| Índice | Fórmula (Sentinel-2) | Qué representa |
|---|---|---|
| NDVI | (B8 − B4) / (B8 + B4) | vegetación (sombra, patios, arbolado) |
| NDWI | (B3 − B8) / (B3 + B8) | agua superficial |
| NDMI | (B8 − B11) / (B8 + B11) | humedad de la vegetación |
| NDBI | (B11 − B8) / (B11 + B8) | superficie construida |
| NDVI 150 m | media móvil de NDVI en ventana de 5×5 píxeles | verde del vecindario |
| LST | Landsat 8/9 banda térmica | temperatura de superficie (islas de calor) |

👀 Mirá con atención las fórmulas de NDMI y NDBI: ¿qué relación hay entre ellas?
Con las bandas de Sentinel-2, NDBI = −NDMI: es la misma información con el signo cambiado.
Calculamos los dos para verlo, pero **solo NDMI entra como predictor**. Una variable
perfectamente redundante no aporta nada y además puede hacer fallar el ajuste de Maxnet.
""")

r(r"""
nd <- function(a, b) (a - b) / (a + b)   # diferencia normalizada

ndvi <- nd(s2$B8,  s2$B4)
ndwi <- nd(s2$B3,  s2$B8)
ndmi <- nd(s2$B8,  s2$B11)
ndbi <- nd(s2$B11, s2$B8)

# contexto de vecindario: NDVI promedio en ~150 m alrededor de cada píxel
ndvi_150 <- focal(ndvi, w = 5, fun = "mean", na.rm = TRUE)

# por seguridad, LST en la grilla de Sentinel-2
if (!compareGeom(lst, s2, stopOnError = FALSE)) lst <- resample(lst, s2, "bilinear")

# NDBI vs NDMI: correlación exacta de -1
plot(c(ndmi, ndbi), col = hcl.colors(100, "viridis"), main = c("NDMI", "NDBI"))

predictors <- c(ndvi, ndwi, ndmi, ndvi_150, lst)
names(predictors) <- c("NDVI", "NDWI", "NDMI", "NDVI_150m", "LST")

# dejar NA donde cualquier capa sea NA
predictors <- mask(predictors, sum(predictors))

plot(predictors, col = hcl.colors(100, "viridis"))
""")

md(r"""
## 3. Presencias y fondo (background)

Maxent usa **presencias** y **puntos de fondo**. Los puntos de fondo describen el
ambiente disponible en el área de estudio; no son ausencias.

Primero dejamos una sola presencia por píxel con `thinData()`, que además descarta las
que caen en NA.
""")

r(r"""
pts <- read.csv(files["pts"])
head(pts)

pres <- vect(pts, geom = c("lon", "lat"), crs = "EPSG:4326") |>
  project(crs(predictors))

coords <- as.data.frame(crds(pres))                      # columnas x, y
coords <- thinData(coords, env = predictors, x = "x", y = "y")
nrow(coords)
""")

r(r"""
seed <- 49
set.seed(seed)

bg <- spatSample(predictors, size = 5000, method = "random",
                 na.rm = TRUE, xy = TRUE, values = FALSE) |>
  as.data.frame()

plotRGB(s2, r = "B4", g = "B3", b = "B2", stretch = "lin")
points(bg, col = "grey20", pch = ".", cex = 1.5)
points(coords, col = "red", pch = 20, cex = 1.2)
legend("bottomleft", c("presencia", "fondo"), col = c("red", "grey20"),
       pch = c(20, 15), bg = "white")
""")

md(r"""
> **Sesgo de muestreo.** Las ovitrampas no están distribuidas al azar: si ciertas zonas
> de la ciudad se muestrean más, el modelo puede aprender *dónde se muestreó* en vez de
> *dónde está el mosquito*. Una solución común es tomar el fondo de los mismos sitios
> de muestreo (fondo de *target group*). Y si tenemos ovitrampas **negativas**, ¡tenemos
> datos de presencia/ausencia!
""")

md(r"""
## 4. Preparar los datos para SDMtune

Armamos una tabla *samples with data* (SWD): coordenadas de presencias y de fondo,
junto con el valor de cada predictor en esos puntos.
""")

r(r"""
sp        <- "Aedes aegypti"
perc_test <- 0.2        # 20 % de las presencias para evaluación final
k         <- 4          # folds de validación cruzada
method    <- "Maxnet"   # Maxent implementado en R (no necesita Java)
fc        <- "lqp"      # features: lineal, cuadrática y producto
cor_th    <- 0.7        # umbral de correlación
perm      <- 10         # permutaciones para la importancia de variables
imp_th    <- 10         # importancia mínima (%) para retener una variable

data_sp <- prepareSWD(species = sp, p = coords, a = bg, env = predictors)
data_sp
""")

md(r"""
### Colinealidad entre predictores

Predictores muy correlacionados aportan información redundante. ¿Cuáles pares superan 0.7?
""")

r(r"""
bg_sp <- prepareSWD(species = sp, a = bg, env = predictors)
plotCor(bg_sp, method = "spearman", cor_th = cor_th)
""")

md(r"""
### Datos de entrenamiento y prueba, y folds de validación cruzada
""")

r(r"""
c(train_sp, test_sp) %<-% trainValTest(data_sp, test = perc_test,
                                       only_presence = TRUE, seed = seed)

folds <- randomFolds(train_sp, k = k, only_presence = TRUE, seed = seed)
""")

md(r"""
> En una ciudad, puntos cercanos tienden a parecerse (autocorrelación espacial). Los folds
> aleatorios pueden dar una evaluación demasiado optimista. Para un análisis real
> conviene usar folds espaciales, por ejemplo con `blockCV` o `ENMeval`. SDMtune los
> acepta directamente en el argumento `folds`.
""")

md(r"""
## 5. Modelo completo (todas las variables)

Maxent transforma cada predictor en *features*: lineal (`l`), cuadrática (`q`),
producto entre pares (`p`) y otras como *hinge* (`h`). Usamos `lqp`, que da curvas de
respuesta suaves y fáciles de interpretar.
""")

r(r"""
full_model <- train(method = method, data = train_sp, folds = folds, fc = fc)
full_model

cat("AUC entrenamiento:", auc(full_model), "\n")
cat("AUC validación:   ", auc(full_model, test = TRUE), "\n")
""")

md(r"""
## 6. Selección de variables

1. `varSel()`: de cada par de variables con correlación > 0.7, elimina la menos
   importante, pero solo si así no baja el AUC.
2. `reduceVar()`: elimina las variables que aportan menos del 10 % al modelo, también
   solo si no baja el AUC.
""")

r(r"""
vs_model <- varSel(full_model, metric = "auc", bg4cor = bg_sp,
                   cor_th = cor_th, permut = perm,
                   interactive = FALSE, progress = FALSE)

reduced_model <- reduceVar(vs_model, th = imp_th, metric = "auc", test = TRUE,
                           permut = perm, use_jk = TRUE, interactive = FALSE)

retained <- names(reduced_model@data@data)
retained
""")

md(r"""
## 7. Modelo final y predicción
""")

r(r"""
env <- subset(predictors, retained)

data_sel <- prepareSWD(species = sp, p = coords, a = bg, env = env)
c(train_sp, test_sp) %<-% trainValTest(data_sel, test = perc_test,
                                       only_presence = TRUE, seed = seed)

final_model <- train(method = method, data = train_sp,
                     fc  = reduced_model@models[[1]]@model@fc,
                     reg = reduced_model@models[[1]]@model@reg)

map_aedes <- predict(final_model, data = env, type = "cloglog")
names(map_aedes) <- "aptitud"

plot(map_aedes, col = hcl.colors(100, "YlOrRd", rev = TRUE),
     main = "Aptitud ambiental para Ae. aegypti (cloglog)")
points(coords, pch = 1, cex = 0.6)
""")

md(r"""
## 8. Evaluación

Usamos el 20 % de las presencias que separamos al principio y que el modelo nunca vio.
""")

r(r"""
cat("AUC test:", auc(final_model, test = test_sp), "\n")
cat("TSS test:", tss(final_model, test = test_sp), "\n")

th_tab <- thresholds(final_model, type = "cloglog", test = test_sp)
th_tab
""")

md(r"""
### Mapa binario

Para pasar de aptitud continua a un mapa "apto / no apto" hay que elegir un umbral.
Acá usamos el que maximiza sensibilidad + especificidad en los datos de prueba.
""")

r(r"""
th <- th_tab[th_tab$Threshold == "Maximum test sensitivity plus specificity",
             "Cloglog value"]
th

binary <- map_aedes >= th

par(mfrow = c(1, 2))
plot(map_aedes, col = hcl.colors(100, "YlOrRd", rev = TRUE), main = "Aptitud")
plot(binary, col = c("grey85", "firebrick"), main = sprintf("Apto (umbral = %.2f)", th),
     plg = list(legend = c("no apto", "apto")))
""")

md(r"""
## 9. ¿Qué aprendió el modelo?

### Importancia de variables
""")

r(r"""
vi <- varImp(final_model, permut = perm, progress = FALSE)
plotVarImp(vi)
""")

md(r"""
### Curvas de respuesta

Muestran cómo cambia la aptitud a lo largo del gradiente de cada variable,
manteniendo las demás en su valor medio.
""")

r(r"""
curves <- lapply(retained, function(v)
  plotResponse(final_model, var = v, type = "cloglog",
               marginal = TRUE, rug = TRUE) + ggtitle(v))
wrap_plots(curves)
""")

md(r"""
### Guardar el resultado

Guardamos el mapa en la carpeta `taller_enm` de tu Drive, para abrirlo después en QGIS.
""")

r(r"""
writeRaster(map_aedes, file.path(data_dir, "aedes_aegypti_cordoba_maxnet.tif"),
            overwrite = TRUE)
""")

md(r"""
## Para discutir

- ¿Las variables y curvas de respuesta tienen sentido biológico para *Ae. aegypti*?
- Aptitud ambiental **no es** riesgo de dengue: faltan la población humana, la
  circulación viral, las condiciones de las viviendas...
- Usamos una sola imagen de la temporada: ¿cómo cambiaría el modelo usando series
  temporales, o en otro año?
- Resolución: ¿30 m es suficiente para un mosquito que se mueve en una manzana?
- Siguientes pasos: folds espaciales, optimizar hiperparámetros (`optimizeModel()`),
  otros algoritmos (RF, BRT), ensambles, y mapas de incertidumbre.
""")


# ---------------------------------------------------------------------------
def to_ipynb():
    nb_cells = []
    for kind, code, _ in cells:
        if kind == "markdown":
            nb_cells.append({"cell_type": "markdown", "metadata": {},
                             "source": code.splitlines(keepends=True)})
            continue
        if kind == "r":
            code = R_MAGIC + "\n" + code
        nb_cells.append({"cell_type": "code", "metadata": {}, "execution_count": None,
                         "outputs": [], "source": code.splitlines(keepends=True)})
    nb = {
        "nbformat": 4, "nbformat_minor": 0,
        "metadata": {
            "kernelspec": {"name": "python3", "display_name": "Python 3"},
            "language_info": {"name": "python"},
            "colab": {"provenance": []},
        },
        "cells": nb_cells,
    }
    out = ROOT / "taller_enm_aedes_cordoba.ipynb"
    out.write_text(json.dumps(nb, ensure_ascii=False, indent=1))
    print("escrito", out)


def to_rscript():
    code = [c for kind, c, colab_only in cells if kind == "r" and not colab_only]
    out = HERE / "test_notebook.R"
    out.write_text("\n\n".join(code) + "\n")
    print("escrito", out)


to_ipynb()
if "--rscript" in sys.argv:
    to_rscript()
