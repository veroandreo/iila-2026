![Curso de formación en Córdoba, Argentina: Aplicaciones avanzadas de datos satelitales abiertos. Proyecto ASI-IILA de Space Education y Capacity Building, 24 de noviembre al 2 de diciembre de 2026](img/portada.jpg)

# Modelado de nicho ecológico para predecir la distribución espacial de vectores de enfermedades

### Caso de estudio: *Aedes aegypti* en la ciudad de Córdoba

Taller del curso **Aplicaciones avanzadas de datos satelitales abiertos**
(Proyecto ASI-IILA de Space Education y Capacity Building · CONAE / UNC · Córdoba, 2026).

En este taller modelamos y mapeamos la aptitud ambiental para *Ae. aegypti* en la ciudad
de Córdoba con Maxent ([SDMtune](https://consbiol-unibern.github.io/SDMtune/)) en R.
Usamos índices espectrales de Sentinel-2, temperatura de superficie de
Landsat 8 y sitios donde se encontraron larvas del mosquito.

## Cómo abrir el notebook

| Español | English |
|---|---|
| [![Abrir en Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/veroandreo/iila-2026/blob/main/taller_enm_aedes_cordoba.ipynb) | [![Open in Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/veroandreo/iila-2026/blob/main/taller_enm_aedes_cordoba_en.ipynb) |

O bien, en [Google Colab](https://colab.research.google.com/): `Archivo` → `Abrir notebook`
→ pestaña **GitHub** → pegar la URL de este repositorio → elegir
`taller_enm_aedes_cordoba.ipynb` (o `taller_enm_aedes_cordoba_en.ipynb`, en inglés).

Para guardar tus cambios: `Archivo` → `Guardar una copia en Drive`.

## Contenido

| Archivo | Descripción |
|---|---|
| `taller_enm_aedes_cordoba.ipynb` | Notebook del taller (Python + R vía `%%R`) |
| `taller_enm_aedes_cordoba_en.ipynb` | El mismo notebook, en inglés |
| `gee/gee_export_cordoba.js` | Script de Google Earth Engine que genera los predictores (Sentinel-2 y Landsat LST) |
| `gee/gee_export_cordoba_en.js` | El mismo script, en inglés |

Los datos (rásters de Sentinel-2 y Landsat, y sitios con larvas en `aedes_cordoba.gpkg`) se
copian a la carpeta `MyDrive/IILA_taller_enm` de tu Google Drive desde el mismo notebook.

## Contacto

**Verónica Andreo**

- Afiliación: CONICET · Instituto Gulich (CONAE/UNC), Córdoba, Argentina
- Mail: [veronica.andreo@ig.edu.ar](mailto:veronica.andreo@ig.edu.ar)
- ORCID: [0000-0002-4633-2161](https://orcid.org/0000-0002-4633-2161)
- Sitio web: [veroandreo.github.io](https://veroandreo.github.io/) · otros cursos en
  [veroandreo.github.io/courses](https://veroandreo.github.io/courses/)

## Licencia

© 2026 Verónica Andreo, licenciado bajo [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
(texto completo en [`LICENSE`](LICENSE)).
Podés copiar, adaptar y redistribuir este material citando la fuente; si lo modificás,
tenés que compartir tu versión con la misma licencia.

**Excepción:** la imagen de portada (`img/portada.jpg`) es de la IILA (Proyecto ASI-IILA
de Space Education y Capacity Building) y no está incluida en esta licencia.
