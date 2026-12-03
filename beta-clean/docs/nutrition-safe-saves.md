# Nutrición: guardado y primera pasada de usabilidad

Base revisada: `fce4853`. La versión base ya contiene el arreglo del gasto que no aparecía en el dashboard (`048a5c3`); la prueba de proyección del modal sigue pasando. Esta revisión no vuelve a mover código de Finanzas.

- El guardado web de nutrición antes reemplazaba la raíz completa. Ahora una comida actualiza únicamente sus entradas; los controles de objetivos, integración y presupuesto tienen su propio ámbito. No se reemplazan el agua, otros días o comidas, ni el índice de códigos de barras. Abrir el detalle de una receta ya no genera un guardado.
- El lector del catálogo acepta tanto listas como mapas por ID del MCP. Guardar un producto actualiza la colección mediante transacción sin borrar los demás productos ni los campos desconocidos de ese registro. La copia de caché solo puede inicializar una raíz inexistente, no sustituir datos remotos.
- El modal de consumo conserva fecha e ID. La edición usa una transacción que retiene nuevas entradas concurrentes, se detiene si el objetivo desaparece o sus campos básicos cambian, y solo aplica los efectos asociados después de confirmar el guardado.
- El ajuste manual de agua queda plegado por defecto; el volumen escrito permanece disponible si falla el guardado. Los botones de 250 y 500 ml siguen a un toque. La interfaz avisa de fallos de sincronización.

## Comprobaciones

- `node --test tests/*.test.mjs tests/*.test.cjs` desde `beta-clean`.
- Prueba de componente en Chromium con las funciones y el CSS reales y un almacenamiento ficticio: anchos 320, 390 y 1280 px. Incluye edición plegada, incremento desde un valor remoto concurrente, fallo de guardado y reintento del volumen, conservación de comidas y ausencia de desplazamiento horizontal.
- No se corrieron mutaciones sobre una cuenta real, ni un turno de prueba con el servidor de producción. No hay migraciones de base de datos.

## Siguiente pasada

Probar Macros y Finanzas en una cuenta de QA conectada al servidor completo y una PWA iOS instalada. Revisar también un futuro guardado transaccional por entrada para el resto de las altas/bajas del diario y una cola recuperable al cerrar la app sin conexión. La advertencia actual no equivale a una cola duradera.
