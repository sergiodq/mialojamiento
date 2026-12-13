# DondeParar: auditoría reproducible del sitio

Base de producción: `9c1714bb3ccc06623649b4cd0c09a22a3788b6ed`. Los recursos de prueba no contactan Firebase real, proveedores de correo o sitios de contacto: el corredor usa un SDK ficticio en localhost. La verificación del dominio productivo es una pasada separada de solo lectura.

## Inventario

| Ruta | Acciones o estados | Acceso |
|---|---|---|
| `/` / `index.html` | Navegación pública; búsqueda por localidad, tipo o nombre; sugerencias; resultados, mapa, ficha y créditos; enlaces de contacto y rutas | Visitante |
| `login.html` | Ingresar, activar cuenta invitada, recuperar contraseña | Visitante |
| `dashboard.html` | Inicio, Resumen, Reservas/Calendario, selector de período y alcance, filtros, día, vista previa y ficha; Actividad global | Propietarios, superadmin, recepción y soporte según permisos existentes |
| `nueva_reserva.html` | Alta, edición, disponibilidad, asignación manual o de catálogo, confirmación y edición de notas según rol | Roles autorizados existentes |
| `propiedades.html` | Buscar, filtrar, alta, edición, acceso a habitaciones, activar y desactivar | Administradores y consulta/contacto de soporte |
| `unidades.html?propiedad=…` | Listado, alta, edición, desactivar/reactivar con validaciones | Administradores; consulta autorizada |
| `usuarios.html` | Buscar, filtrar, acceso, ficha, edición, estado | Administración y consulta de soporte |
| `nuevo_usuario.html` | Alta, edición, asignación, activación | Administradores autorizados |
| `fotos_directorio.html` | Verificar ficha, previsualizar, acreditar, aprobar o retirar foto editorial | Superadmin |
| Menú Cuenta | Perfil en la navegación, atajos permitidos y cerrar sesión | Usuarios autorizados |

No hay pantallas independientes de Favoritos, Perfil editable o Configuración en esta revisión. La ficha pública y los tres modos de acceso son estados dentro de sus rutas, no nuevas URLs de inventario. Se mantienen las capacidades y reglas existentes.

Componentes compartidos: barra/riel lateral, barra inferior, menú Cuenta, botones y grupos de acciones, encabezados, buscadores, campos, selectores, calendarios, fichas y hojas de opciones, chips de estado, tarjetas, listas/tablas, toasts de feedback, errores/estados vacíos, panel de disponibilidad, formularios y validación. Componentes públicos: buscador con sugerencias, tarjetas de resultado, mapa, ficha y fuentes/atribución.

## Repetición local

```sh
npm ci
npx playwright-core install chromium webkit firefox
npm test
npm run test:browser
QA_ENGINES=chromium,webkit,firefox npm run test:browser
QA_QUICK=1 QA_STRICT=1 npm run test:browser
```

Los resultados JSON y PNG se guardan en `qa-output/` (ignorado por Git). `QA_SIZES=390x844,1366x768` limita tamaños y `QA_SCENARIOS=ingreso,alojamientos` limita estados. `QA_AXE_ALL=1` aumenta las pasadas axe; la pasada normal lo ejecuta en 390 y 1366 CSS px. Para infraestructura que ya trae navegadores, `QA_CHROMIUM` permite indicar un ejecutable y `PLAYWRIGHT_BROWSERS_PATH` una instalación de motores.

Casos adicionales: 812×375 horizontal; altura 480 para probar reflow con menos espacio; 1024×576, 853×480 y 640×360 aproximan el espacio CSS disponible a 125/150/200% desde 1280×720. No equivalen al zoom nativo ni reproducen un teclado o las barras de un teléfono real.

Referencias: [Material 3](https://m3.material.io/), [WCAG 2.2](https://www.w3.org/TR/WCAG22/) y [Web Vitals](https://web.dev/articles/vitals).
