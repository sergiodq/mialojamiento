# Candidato de trabajo — empresas, sesiones y reservas

**No fusionar ni desplegar todavía.** Esta rama introduce cambios en Authentication y Firestore. No ejecuta migraciones ni modifica registros de producción.

- Nuevas empresas: documento estable con ID generado a partir de nombre normalizado. Alta del primer administrador y el índice por correo en una sola transacción. Las empresas antiguas siguen usando sus ID existentes; se requiere conciliación manual y migración antes de poder suspenderlas desde el nuevo panel.
- Las invitaciones usan Firebase Auth por enlace de correo, con dirección autorizada y elección de contraseña después de probar el correo. Debe habilitarse Email link (passwordless sign-in), verificar dominio autorizado y cuotas en el proyecto de prueba y luego producción. No cambiar el plan de facturación sin autorización.
- Sesión de pestaña, 30 minutos de inactividad, límite absoluto de ocho horas en cliente y reglas. Cierre cruzado en pestañas abiertas del mismo usuario; no equivale a revocar tokens en todos los dispositivos.
- Reserva: transacción verifica actividad y capacidad real de propiedad/habitación. Reglas verifican inventario, pero **no prueban que existan todos los bloqueos nocturnos** para una reserva arbitraria. Esto debe cerrarse mediante una operación de servidor de confianza (Firebase Admin SDK en un entorno con credenciales de alcance mínimo); no basta con publicar estas reglas. Conservar las reservas históricas y las unidades manuales legacy.
- Pendiente: verificar códigos postales reales y unicidad transaccional de códigos de inventario. Completar pruebas autenticadas con dos empresas, correo de prueba controlado y diferentes roles en Firebase separado.
- Despliegue: verificar las suites de GitHub Actions; confirmar opciones de Auth, migración y reglas publicadas en Firebase antes de desplegar Vercel. No hacer merge hasta completar los bloqueantes. No probar escrituras con datos de clientes.
