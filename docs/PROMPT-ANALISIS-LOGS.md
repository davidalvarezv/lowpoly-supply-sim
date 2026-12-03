# Prompt para analizar bitácoras de /logs (etapas posteriores)

Úsalo en una nueva sesión cuando haya bitácoras nuevas en `logs/` (o cuando se abra un issue con etiqueta `bitacora`).

```text
Hay bitácoras nuevas en /logs. Sigue CLAUDE.md §11 al pie de la letra:
analiza solo las no listadas en logs/PROCESADOS.md, valida contra docs/log-schema.json,
ejecuta npm run analyze-logs, evalúa con la tabla de umbrales §11.2 y escribe el informe en
docs/informes/. Si la simulación requiere mejora, crea tests de regresión con la semilla de la
bitácora, implementa las correcciones, verifica lint/test/e2e/build, actualiza PROCESADOS.md y
CHANGELOG.md, y abre un Pull Request hacia main que cierre el issue "bitacora" correspondiente.
No modifiques ni borres nada dentro de logs/ salvo PROCESADOS.md.
```
