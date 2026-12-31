# Pruebas de laboratorio (PI9 · Prime Audit · Pallet)

Corren en un navegador sin pantalla (Playwright) contra una central **simulada**: no tocan Supabase, Zoho ni Drive.

```
node tests/lab/serve.js "$PWD" 8099 &      # sirve la app en http://localhost:8099
node tests/lab/logic.test.mjs              # reglas: totales, registros rechazados, plantilla Zoho
node tests/lab/gas.test.js                 # script de Google (pallets en Drive), simulado; incluye papeles mal guardados
node tests/lab/pi9.test.js                 # PI9: conteo libre, aviso, ➕ Nuevo con foto, informe, Zoho CSV, respaldo
node tests/lab/pallet.test.js              # Pallet: envío abierto, cortes de internet, página cerrada, SO/estimate/iPhone, clave mala
node tests/lab/pallet_directo.test.js      # Pallet: subida directa con cortes, dos órdenes a la vez, botones de órdenes, pantalla apagada
node tests/lab/pi9_sinred.test.js          # PI9: contar sin internet, cerrar la app, volver → se manda una sola vez
PDFJS=/ruta/a/node_modules/ node tests/lab/audit.test.js   # Audit: login, papel de Drive → factura, IA, 🎥
node tests/lab/credito.test.js            # Audit: cuadro de crédito de la IA (verde/amarillo/rojo, Recargar)
node tests/lab/ordenes.test.js            # Audit: órdenes sin factura (conectar Zoho, por orden, por producto)
node tests/lab/historia.test.js           # Audit: historia de un producto (llegó vs vendido)
node tests/lab/cuadre.test.js             # Audit + PI9: aviso de si Zoho quedó igual al conteo oficial
node tests/lab/conteo.test.js             # Audit: Conteo oficial (una pregunta por factura o Bill, dejar para después, deshacer, buscar)
node tests/lab/buscar_error.test.js       # Audit: Buscar el error (pistas + leer papeles de Drive con IA al tocar)
node tests/lab/estricta.test.js           # PI9 + Pallet: doble toque, foto al producto correcto, conteos que no subieron, reanudar subida
node tests/lab/ceros.test.js             # PI9: Ceros por lote enseña solo lo que sigue sin contar
node tests/lab/apartadas.test.js         # PI9: aviso al poner 0 un producto con cajas apartadas para una orden en espera
node tests/lab/informe_base.test.js     # PI9: informe, Excel y Diferencias usan la misma base que el archivo de Zoho
PDFJS=/tmp/nm/node_modules/ node tests/lab/po_recibo.test.js  # Audit: abrir una P.O. sin Bill y marcar lo que vino e imprimirla (reglas: tests/lab/sql/po_recibo.sql, en copia local)
node tests/lab/ajuste_hoy.test.mjs         # reglas: el ajuste sale bien aunque Zoho cambie sin documento
```
Reglas SQL (`tests/lab/sql/estricta.sql`): se corren en un Postgres local con una copia de las tablas y funciones, nunca en Supabase.
La copia (01_ddl.sql y 02_fn.sql, sin datos) está en los archivos del proyecto, carpeta `pi9/central_copia`.
```
createdb base && psql base -f 01_ddl.sql -f 02_fn.sql -f sql/2026-12-21_pruebas_estrictas.sql -f tests/lab/sql/estricta.sql
```
`audit.test.js` necesita `pdfjs-dist@4.10.38` instalado (npm) y su ruta en `PDFJS`.

## Audit simple (de punta a punta)
La página real contra una copia local de la base (Postgres 16), con datos inventados. Nunca contra Supabase ni Zoho.
1. Base `base`: `01_ddl.sql`, `02_fn.sql` y los SQL de `sql/` en orden; al final `2026-12-22_audit_enviar_asi.sql` , `2026-12-22_audit_simple.sql`, `2026-12-22_audit_sin_papel_viejas.sql` , `2026-12-22_audit_bayonne.sql` y `2026-12-22_audit_entrega.sql`.
2. Reglas: `createdb -T base t` y correr `tests/lab/sql/simple.sql`, `bayonne.sql`, `entrega.sql`, `enviar_asi.sql` y `estricta.sql` (una copia nueva para cada uno).
3. Pantalla: `createdb -T base e2e`, cargar la primera parte de `simple.sql` (hasta «== A. Marcar») y correr `tests/lab/simple_e2e.test.js` (necesita `pg` y `pdfjs-dist@4.10.38` en `NODE_PATH`).
4. PDF de Zoho: `node tests/lab/zoho_pdf.test.mjs` (Zoho simulado).
5. Copia en Drive: `node tests/lab/audit_drive.test.mjs` (función audit-drive: guardar el invoice con marcas en Drive (Google simulado))

## Pallet: órdenes como botones
Copia local (01_ddl.sql + 02_fn.sql) + `sql/2026-12-22_pallet_ordenes.sql`, luego `tests/lab/sql/pallet_ordenes.sql` (21 reglas: titular solo, deliveries/anuladas fuera, 2 días sin terminar, 1 día terminada, 12 h sin ✓, número de prueba, no cambia marcas).

## Pedidos tomados en el warehouse
Van aparte: no tocan facturas, marcas, conteos ni Zoho. Primero `sql/2026-12-22_audit_pedidos.sql`, luego la página.
1. Reglas: `createdb -T base t` y correr `tests/lab/sql/pedidos.sql`.
2. Pantalla: `createdb -T base ped` (nueva cada vez; la prueba pone sus propios datos inventados) y correr `tests/lab/pedidos_e2e.test.js` (necesita `pg` en `NODE_PATH`).

## Órdenes al azar y ensayo del conteo
Sobre la copia local con `sql/2026-12-22_pruebas_estrictas_2.sql`. Comparan lo que dice la app con el estante «de verdad» inventado. Necesitan `pg` en `NODE_PATH` y `BASE=<nombre de la copia>`; `PGHOST` y `PGPORT` dicen dónde está el Postgres local.
1. `tests/lab/sql/jefe_cambia.sql`: el jefe cambia, borra o rehace facturas ya marcadas (después de la primera parte de `simple.sql`).
2. `node tests/lab/sql/simulador.js <semilla> <n> <db>`: órdenes al azar, una por una (`DIF=4` agrega faltantes viejos). `silent` = la app se equivocó sin preguntar.
3. `node tests/lab/sql/ensayo_conteo.js <semilla> <db>`: conteo completo, 24 órdenes cruzadas en 60 productos, y el jefe aplica el ajuste. `TARDE=1` = siguen llegando cambios después del ajuste. `VER=1` = detalle.
Queda un caso que no se puede adivinar: que ya faltaran justo las mismas cajas que pide una orden sin preparar.

## P.O. sin Bill («Por llegar»)
Copia local + `sql/2026-12-29_audit_po_sin_bill.sql`, luego `tests/lab/sql/po_sin_bill.sql`: qué P.O. salen, y qué pasa con el conteo si la mercancía llega con el conteo abierto (Bill antes o después del ajuste).

## Nuestro stock: aviso al preparar, «En Zoho pero no ha llegado» y «Productos para contar»
Nuestro stock = lo contado + lo que se marcó que llegó − lo que se marcó que salió. Zoho solo se compara. Nada de esto escribe en Zoho ni en el conteo de PI9. Si la central no contesta, no sale ningún aviso y todo se guarda igual.
1. Primero `sql/2026-12-29_audit_stock.sql` en la copia local (en producción: antes de publicar la página).
2. Reglas: `createdb -T base t`, la primera parte de `simple.sql` (hasta «== A. Marcar») y luego `tests/lab/sql/stock.sql` (46 reglas).
3. Pantalla: `createdb -T base est`, la misma primera parte de `simple.sql`, el principio de `stock.sql` (hasta «== 1. Salidas») y `node tests/lab/stock_e2e.test.js` (necesita `pg` en `NODE_PATH`).

## Pantallas: fotos, charcoal primero, alertas viejas y un solo buscador
Solo cambia lo que se ve: lo guardado, el conteo y la hoja impresa quedan igual. Si la central no contesta, sale un dibujo en lugar de la foto y la orden se prepara igual.
1. Primero `sql/2026-12-29_audit_pantallas.sql` en la copia local, después de `2026-12-29_audit_stock.sql` (en producción: antes de publicar la página).
2. Reglas: `createdb -T base t`, la primera parte de `simple.sql` (hasta «== A. Marcar») y luego `tests/lab/sql/pantallas.sql` (21 reglas).
3. Pantalla: `createdb -T base pan`, la misma primera parte de `simple.sql` y `node tests/lab/pantallas_e2e.test.js`. `simple_e2e.test.js` prepara órdenes con charcoal y revisa que la hoja, WhatsApp y Drive salgan igual.

«No viene: fue directo al cliente»: `sql/2026-12-29_audit_fue_directo.sql` en la copia (después de `audit_stock.sql`). Reglas: igual que `stock.sql`, pero el principio de `stock.sql` (hasta «== 1. Salidas») y luego `tests/lab/sql/fue_directo.sql`. La pantalla está en `stock_e2e.test.js`.

## Página de Bayonne e informe semanal
`/bayonne/` es una página aparte, con su propio acceso, para buscar el stock de Irvington: producto, foto, «Hay» y «En camino». Quien entra ahí está en `audit.bayonne_acceso`, no en `pi9.members`, así que ninguna función de Audit ni de PI9 le contesta. «Hay» = nuestro stock − lo apartado en espera − lo facturado y por preparar. El informe (Audit → Más → Informe semanal) solo lee.
1. Primero `sql/2026-12-29_bayonne_informe.sql` en la copia local, al final (en producción: antes de publicar la página).
2. Reglas: `createdb -T base t`, la primera parte de `simple.sql`, el principio de `stock.sql` (hasta «== 1. Salidas») y `tests/lab/sql/bayonne_informe.sql` (39 reglas; prueba una por una las tablas y funciones que el manager NO puede leer).
3. Pantalla: `createdb -T t bay` y `node tests/lab/bayonne_informe_e2e.test.js` (necesita `pg` en `NODE_PATH`; `FOTOS=<carpeta>` guarda imágenes).
Antes de cada prueba de pantalla corre `analyze` en la copia: sin eso las consultas tardan segundos y la prueba se detiene en «.stop».

Productos nuevos del conteo creados en Zoho con otro nombre: `sql/2026-12-30_audit_nuevos_zoho.sql` en la copia (después de `audit_fue_directo.sql`). Reglas: igual que `fue_directo.sql`, con `tests/lab/sql/nuevos_zoho.sql` al final.

## Menos preguntas del conteo
`sql/2026-12-30_audit_menos_preguntas.sql` va al final. No pregunta por facturas que él marcó como salidas un día después de contar, ni por el ajuste con el que el jefe aplica el conteo. Si se vuelve a aplicar `2026-12-30_audit_nuevos_zoho.sql`, esta se aplica otra vez después.
La página funciona igual sin ese archivo: solo pregunta un poco más. Reglas: la primera parte de `simple.sql`, el principio de `stock.sql` (hasta «== 1. Salidas») y `tests/lab/sql/menos_preguntas.sql`, en la misma sesión de psql.

## Guardián de Zoho, resumen del día y foto de cada noche
Revisa todo lo que el jefe mueve en Zoho y avisa solo lo raro: una compra que vuelve a sumar lo que acaba de salir, una factura o Bill distinto a lo marcado, un ajuste desconocido, un nombre cambiado, un producto que no cuadra. Solo lee: no cambia Zoho, marcas ni conteos. «Lo de antes del conteo» es la pantalla vieja de alertas.
1. Primero `sql/2026-12-30_audit_guardian.sql` en la copia local, al final (en producción: antes de publicar la página). Crea 3 tareas: lectura extra del stock a las 10:02 PM (19 llamadas a Zoho), foto a las 10:25 PM y revisión después de cada lectura de documentos.
2. Reglas: la primera parte de `simple.sql`, el principio de `stock.sql` (hasta «== 1. Salidas») y `tests/lab/sql/guardian.sql`, en la misma sesión de psql (53 reglas).
3. Pantalla: lo mismo en una copia `gua`, con `tests/lab/sql/guardian_pantalla.sql` en lugar de `guardian.sql`, y `node tests/lab/guardian_e2e.test.js`.
`sql/2026-12-31_audit_guardian_viejas.sql` va después: una diferencia se explica primero con la factura más nueva, para no revivir una que el conteo ya arregló.
Con otro conteo oficial se cambia la fecha de `audit.guardian_desde()`.

## Ajuste para Zoho desde el informe
En Audit → Más → Informe semanal, el botón «Bajar ajuste para Zoho» hace el archivo de importación (mismo formato que `logic.js`). Las cantidades las pone la central y solo con el stock al día. Lo que ya va en un archivo no entra en otro (`audit.ajuste_archivo`), y lo que se arregla en una factura o un Bill no entra.
1. Primero `sql/2026-12-30_audit_ajuste.sql` en la copia local, al final (en producción: antes de publicar la página).
2. Reglas: lo mismo que `bayonne_informe.sql` y luego `tests/lab/sql/ajuste.sql`, en la misma sesión de psql (32 reglas).
3. Pantalla: está en `bayonne_informe_e2e.test.js`.

## Factura en Draft de una orden ya marcada
Las cajas se restan una sola vez: `audit.marca_fija.ordenes` guarda qué órdenes reemplaza cada marca de factura. `sql/2026-12-30_audit_draft_doble.sql` va después de `2026-12-30_audit_inventario.sql`. Reglas: la primera parte de `simple.sql`, el principio de `stock.sql` (hasta «== 1. Salidas») y `tests/lab/sql/draft_doble.sql`.

## Inventario en Buscar, y el candado de nuestro stock
Buscar abre con la lista completa: nuestro número manda y Zoho va al lado. Nada de lo que el jefe haga en Zoho mueve ese número: `audit.marca_fija` guarda la orden o la P.O. que tenía cada marca al hacerla, así que borrar, anular, rehacer o cambiar la referencia ya no cuenta.
1. Primero `sql/2026-12-30_audit_inventario.sql` en la copia local, al final (en producción: antes de publicar la página). Cambia `audit.stock`, `audit.compras_estado` y `audit.revisar_auto`; si se vuelve a aplicar un archivo anterior que las tenga, este va otra vez después.
2. Reglas: la primera parte de `simple.sql`, `stock.sql` completo, `tests/lab/sql/jefe_no_mueve.sql` (14 cosas que puede hacer el jefe, sobre cada factura y compra) y `tests/lab/sql/inventario.sql`, en la misma sesión de psql.
3. Pantalla: la primera parte de `simple.sql`, el principio de `stock.sql` (hasta «== 1. Salidas») y `tests/lab/sql/inventario_pantalla.sql` en una copia `inv`, y `node tests/lab/inventario_e2e.test.js`.

## Corregir lo que se marcó al recibir una P.O.
En la página del Bill, «Corregir lo que marqué» abre la misma pantalla de recibir. Bajar una marca vale desde el día en que se marcó de más: si el producto se contó después, no se resta otra vez.
1. Primero `sql/2026-12-30_audit_corregir_recibido.sql` en la copia local, al final, después de `audit_inventario.sql` (en producción: antes de publicar la página). Cambia `audit.stock` y `audit_po_recibo`.
2. Reglas: la primera parte de `simple.sql`, el principio de `stock.sql` (hasta «== 1. Salidas») y `tests/lab/sql/corregir_recibido.sql`, en la misma sesión de psql (10 reglas). La pantalla está en `po_recibo.test.js`.

## Llegó sin P.O.
En Órdenes → Compras (P.O.), el botón «Llegó sin P.O.» anota lo que alguien trae cuando todavía no hay P.O.: suma a nuestro stock al guardar y sale en PDF. Cuando aparece una P.O. o un Bill con esos productos, Audit pregunta si es la misma; hasta que él conteste, la central no deja marcarla como llegada. Así nada se suma dos veces, tampoco si el jefe la parte en dos Bills, cambia cantidades o la borra y la hace con otro número.
1. Primero `sql/2026-12-30_audit_llegada_sin_po.sql` en la copia local, al final (en producción: antes de publicar la página). Cambia `audit.compras_estado` (lo de antes queda en `audit.compras_marcas`) y una línea de `audit_po_recibo`. Si se vuelve a aplicar `audit_inventario.sql`, este va otra vez al final.
2. Reglas: la primera parte de `simple.sql`, el principio de `stock.sql` (hasta «== 1. Salidas») y `tests/lab/sql/llegada_sin_po.sql`, en la misma sesión de psql.
3. Pantalla: lo mismo en una copia `lle`, con `llegada_sin_po.sql` solo hasta «== 1. Anotar», y `node tests/lab/llegada_e2e.test.js`.

## Bills que el jefe borra en Zoho
Zoho no avisa. Cada lectura compara la lista de Bills que ya pedía con los que Audit tiene; por el que falta pregunta una vez, y solo si Zoho contesta «no existe» deja de contar. Lo que él marcó como llegado sigue contando.
1. Primero `sql/2026-12-30_audit_bills_borrados.sql` (solo crea una función; el orden con los demás no importa) y después publicar `audit-sync` v23.
2. Reglas: la primera parte de `simple.sql`, el principio de `stock.sql` (hasta «== 1. Salidas») y `tests/lab/sql/bills_borrados.sql`, en la misma sesión de psql.
3. Lectura: `node tests/lab/audit_sync_bills.test.mjs` (Zoho simulado).

## Audit más rápida
`sql/2026-12-30_audit_mas_rapida.sql` va al final y completo en una transacción (`psql -1`). Solo cambia la forma de buscar: calcula stock, llegadas, reservado, diferencias con Zoho y preguntas del conteo antes y después, y si algo cambia da error y no instala nada. La página y el SQL no dependen uno del otro.
1. Reglas: todas las de arriba dan lo mismo con y sin este archivo. También se puede aplicar sobre las bases que dejan `simulador.js` y `ensayo_conteo.js`.
2. Pantalla: `node tests/lab/rapida.test.js` (central simulada con las cuentas largas a 3 segundos: Hoy y Órdenes no las esperan).

## Copia del invoice en Drive cuando algo cambia después de la marca
Si después de terminar se agrega o se quita un producto, Audit guarda otra copia (`M107-1798656381`) y el script de Google manda la anterior a la papelera. Solo toca copias «con marcas» hechas por Audit; nunca papeles escaneados ni videos.
Orden en producción: `sql/2026-12-30_audit_copia_cambios.sql` y la función `audit-drive`, luego la página. El script de Google (pegar y Nueva versión) puede ir antes o después: sin él se guarda la nueva y la vieja se queda.
Pruebas: `simple_e2e.test.js` (con ese SQL al final de la base), `audit_drive.test.mjs`, `gas.test.js` y `linea_suelta.test.js` (línea escrita a mano por el jefe en Zoho).

## Créditos de Zoho: «¿Regresó la mercancía?»
Cuando el jefe hace un crédito (Credit Note) con productos, Zoho sube su stock. Audit lo lee y pregunta en Hoy y en el Guardián; nuestro stock no cambia hasta que Christian contesta (Sí, No o una parte). Solo pregunta por créditos hechos después del conteo (`audit.guardian_desde()`), nunca por los que son solo dinero ni por los que corrigen una factura que ya marcó con menos. Si ya lo anotó en «Llegó sin P.O.», pregunta si son las mismas cajas para no sumarlas dos veces. Lo que no volvió sale en el informe y en el ajuste.
1. Orden: `sql/2026-12-30_audit_creditos.sql` (al final de todo y completo en una transacción, `psql -1`; se revisa solo: sin créditos nada puede cambiar), luego la función `audit-sync`, luego la página. Si se vuelve a aplicar un archivo anterior que cambie `compras_estado`, `zoho_dif`, `guardian_casos`, `guardian_revisa`, `eventos_conteo`, `audit_informe` o `audit_ajuste`, este va otra vez después.
2. Reglas: la primera parte de `simple.sql`, el principio de `stock.sql` (hasta «== 1. Salidas») y `tests/lab/sql/creditos.sql`, en la misma sesión de psql (53 reglas).
3. Lectura de Zoho: `node --experimental-strip-types tests/lab/audit_sync_creditos.test.mjs` (Zoho simulado, solo GET).
4. Pantalla: lo mismo que las reglas en una copia `cre`, con `creditos_pantalla.sql` en lugar de `creditos.sql`, y `node tests/lab/creditos_e2e.test.js`.
En el Postgres local conviene `alter system set jit=off`: sin eso algunas reglas tardan minutos.

## Peso de cada pallet (sin papel)
Anibal escribe el peso en Pallet («⚖ Falta pesar»); con todos los pesos y el envío terminado, a Christian le sale en Hoy «Lista para pedir truck». Los pesos esperan en el teléfono si no hay internet. No cambia conteos, marcas, stock ni Zoho, y no hay que pegar nada en el script de Google.
Orden en producción: `sql/2026-12-30_pallet_pesos.sql`, `sql/2026-12-30_pallet_nombres.sql` (nombre del cliente en Pallet), la función `read-number`, luego la página.
1. Reglas: `createdb -T base t`, ese SQL y `tests/lab/sql/pallet_pesos.sql` (28 reglas).
2. Pantalla: `createdb -T base pes`, los dos SQL y `node tests/lab/pallet_pesos_e2e.test.js` (necesita `pg` en `NODE_PATH`; base nueva cada vez).

## Respaldo completo y Conteo oficial cerrado
`sql/2026-12-31_respaldo_y_conteo.sql` va al final. El respaldo de cada noche también guarda lo de Audit (`payload.audit`, una lista por tabla), PI9 no deja abrir otro inventario oficial (el stock de Audit arranca del último) y «Conteo oficial» en Audit siempre mira el oficial.
Si se vuelve a aplicar un archivo anterior que cambie `pi9.take_backup`, `public.pi9` o `audit_conteo`, este va otra vez después.
Reglas: la primera parte de `simple.sql`, `stock.sql` completo y `tests/lab/sql/respaldo.sql`, en la misma sesión de psql. Ahí está también cómo se recupera Audit desde un respaldo.

## Después del conteo, todo mezclado
`BASE=<copia> node tests/lab/sql/despues_conteo.js <semilla> <n> <db>`: órdenes, compras, llegadas sin P.O., créditos, recuentos y cambios del jefe al azar sobre los mismos productos. Compara nuestro stock con el estante «de verdad» en cada paso, y al final con Zoho y el Guardián. `CERRADO=1` cierra antes el Conteo oficial; un quinto número repite una sola semilla con su historia. Unos 20 a 25 casos por minuto; corre varias semillas a la vez.
La copia se arma con `21_pruebas_estrictas` primero, `22_audit_revisar_cambios` y `22_audit_revisar_registro` antes de `22_audit_leer_papeles_solo`, y el resto en el orden en que se instaló en producción (`pi9.fn_versions`).

## Leer Zoho ahora
El botón (Órdenes, Compras, Órdenes sin factura, y Buscar cuando no aparece un número) pide la misma lectura de cada 15 minutos sin esperar su turno. Solo lee Zoho. Los frenos están en la central: una lectura a la vez, 90 segundos entre lecturas, 15 al día, nunca junto con la automática, y el límite diario de Zoho.
1. Orden en producción: `sql/2026-12-31_audit_leer_zoho.sql` (solo crea cosas nuevas; el orden con los demás no importa), la función `audit-sync` v24, luego la página. Sin el SQL el botón no sale; sin la función nueva solo las P.O. pueden tardar hasta 30 minutos. Si cambia el horario de la tarea `audit-zoho-docs`, se cambia también `audit.lectura_ocupada`.
2. Reglas: la primera parte de `simple.sql`, ese SQL y `tests/lab/sql/leer_zoho.sql`, en la misma sesión de psql.
3. Pantalla: lo mismo en una copia `lz`, con `leer_zoho.sql` solo hasta «== 1. Turno», `audit.lectura_ocupada` cambiada para que diga siempre `false`, y `node tests/lab/leer_zoho_e2e.test.mjs` (corre la función `audit-sync` real con un Zoho inventado).
