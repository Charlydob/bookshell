# Cafeína y azúcares en nutrición

Los campos opcionales macros.caffeineMg, macros.sugarsG y macros.freeSugarsG se expresan por la cantidad base del producto, en mg/g/g. Null/ausente es desconocido, cero es conocido. Los azúcares libres incluyen añadidos y los presentes en miel, jarabes y zumos; no equivalen a los totales. No se suman calorías adicionales.

MCP: consultar primero nutrition_query (products). Solo buscar fuentes si falta un producto o nutriente, distinguiendo marca, tamaño, preparación y número de shots. Guardar fuente, fecha y estimación en notes con nutrition_product_create/update. Registrar una sola entrada con nutrition_entry_create. Los límites diarios se devuelven en macroTargets y en dailyLogsByDate; trackedByDate contiene totales conocidos y cobertura, sin margen cuando faltan datos. Límite de libres: kcalTarget * 0.05 / 4; cafeína: 400 mg para adultos sanos no embarazados. No son objetivos de consumo. No actualizar históricos automáticamente.

Referencias: https://www.efsa.europa.eu/en/topics/topic/caffeine y https://www.who.int/tools/elena/interventions/free-sugars-adults-ncds.
