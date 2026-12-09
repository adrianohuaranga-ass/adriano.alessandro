# adriano.alessandro
IncendiosForestales

## Comparación de estadísticas

Las áreas resumidas por distrito se guardan en `data\Modelos_de_Severidad\estadisticas\` para comparar años sin descargar todos los polígonos. Al reconstruir las capas, estos resúmenes se generan automáticamente. La geometría de 2019 conserva sus formas originales, sin reparación ni simplificación; sus coordenadas se redondean a seis decimales para mantener el archivo publicable. Para regenerar los resúmenes desde los GeoJSON de visualización existentes:

```powershell
python tools\build_severity_layers.py --statistics-only
```
