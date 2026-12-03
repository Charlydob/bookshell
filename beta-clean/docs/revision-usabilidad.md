# Revisión de Bookshell por pestañas

Base de producción comprobada: `fce4853`. El trabajo está en `review/bookshell-guardado-usabilidad`; no se fusionó ni se desplegó y no requiere migraciones.

| Pestaña | Pantallas recorridas | Cambio y commits de referencia |
| --- | --- | --- |
| Libros | Principal, Estadísticas | Página, fecha de finalización y diario se confirman juntos. Si no carga el mapa, queda el mensaje y la lista. `751296f`, `cb51dd8` |
| Notas | Notas, Recordatorios | No quita fotos o adjuntos hasta confirmar la nota, no toca otros campos de la carpeta y rechaza ediciones que se abrieron sobre una versión antigua. `d3bf10d`, `85327da`, `bcd53fc` |
| Proyectos | Resumen, Hoy, Kanban, Lista, Calendario, Cronograma, Notas, Documentación, Materiales, Recordatorios y Actividad | Permite reintentar la carga, ignora respuestas obsoletas y mejora el desplazamiento entre pestañas en móvil. `7e82b0b`, `b26a7ab` |
| Recetas | Recetas, Macros, Estadística y Compra | Mantiene el editor abierto ante un fallo; alta y baja de consumos no borran otras entradas. Conserva días, agua y catálogo. `4a7a8ca`, `53c802c`, `d4d2828` |
| Hábitos | Hoy, Horario y Reportes | Navegación con teclado, paneles etiquetados y aviso si quedan cambios de hábito pendientes o en conflicto. `41bec8b` |
| Mundo | Mapa, Locales y Estancias | Solo cambia el lugar seleccionado; la conversión del guardado es atómica. Cambiar la ubicación de una estancia conserva las fechas y su duración. `9586646`, `b4c9b1f`, `97c8b78` |
| Cuentas | Inicio, Balance, Objetivos, Calendario y Productos | Las cinco secciones tienen nombre. El movimiento conserva el formulario y el identificador al reintentar. `a6dee5d`, `28496e9` |
| Gym | Entrenamientos y Estadísticas | Mueve la fecha de una sesión en un solo paso; el resto de la cola queda disponible si falla la primera escritura. `b26094b`, `1ef60b0` |

Para deshacer un bloque, revertir sus commits en orden inverso si se han aplicado los cambios posteriores del mismo bloque. No hay que restaurar una base de datos para revertir esta rama.

## Pruebas y límites

- Pruebas automatizadas: `npm ci && node --test tests/*.test.mjs tests/*.test.cjs` desde `beta-clean`. Incluyen fallos simulados, conflictos y conservación de registros vecinos.
- Prueba de navegación sin datos reales: `node tests/bookshell-mobile-smoke.cjs`, con las dependencias de navegador indicadas al principio del archivo. Sirve la aplicación localmente, simula el usuario y la API y bloquea peticiones externas. Recorre las 32 subpestañas de la tabla; no sustituye pruebas completas de todos los formularios.
- No se verificó una instalación física en iOS ni se hicieron escrituras sobre cuentas reales. Faltan pruebas de integración con datos de QA poblados para importaciones, sincronizaciones externas y trabajo sin conexión al cerrar la aplicación. En Macros hay ediciones avanzadas (p. ej., agrupación de entradas o ajustes de ingredientes dentro de una receta consumida) que aún guardan el conjunto de la comida, aunque ya no pisan otras comidas ni días.
