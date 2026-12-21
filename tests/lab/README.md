# Pruebas de laboratorio (PI9 · Prime Audit · Pallet)

Corren en un navegador sin pantalla (Playwright) contra una central **simulada**: no tocan Supabase, Zoho ni Drive.

```
node tests/lab/serve.js "$PWD" 8099 &      # sirve la app en http://localhost:8099
node tests/lab/logic.test.mjs              # reglas: totales, registros rechazados, plantilla Zoho
node tests/lab/gas.test.js                 # script de Google (pallets en Drive), simulado; incluye papeles mal guardados
node tests/lab/pi9.test.js                 # PI9: conteo libre, aviso, ➕ Nuevo con foto, informe, Zoho CSV, respaldo
node tests/lab/pallet.test.js              # Pallet: envío abierto, cortes de internet, página cerrada, SO/estimate/iPhone, clave mala
node tests/lab/pi9_sinred.test.js          # PI9: contar sin internet, cerrar la app, volver → se manda una sola vez
PDFJS=/ruta/a/node_modules/ node tests/lab/audit.test.js   # Audit: login, papel de Drive → factura, IA, 🎥
node tests/lab/credito.test.js            # Audit: cuadro de crédito de la IA (verde/amarillo/rojo, Recargar)
node tests/lab/ordenes.test.js            # Audit: órdenes sin factura (conectar Zoho, por orden, por producto)
node tests/lab/historia.test.js           # Audit: historia de un producto (llegó vs vendido)
node tests/lab/cuadre.test.js             # Audit + PI9: aviso de si Zoho quedó igual al conteo oficial
node tests/lab/buscar_error.test.js       # Audit: Buscar el error (pistas + leer papeles de Drive con IA al tocar)
```
`audit.test.js` necesita `pdfjs-dist@4.10.38` instalado (npm) y su ruta en `PDFJS`.
