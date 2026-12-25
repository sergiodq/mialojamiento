# Cambio de rol de otro superadmin

- La interfaz solicita confirmación; el endpoint POST /api/change-superadmin-role verifica el ID token (incluida revocación).
- La transacción lee la identidad canónica y espejo del actor activo, el usuario objetivo, sus referencias e inventario de recepción. El actor nunca puede ser el objetivo, incluso si hay IDs históricos distintos con el mismo UID.
- La transacción cambia el perfil, índice de correo, espejo Auth si existe, y crea un evento en auditoria_roles. Firestore impide que dos transacciones concurrentes eliminen el último superadmin, porque cada una lee al actor de la otra.
- Las reglas de Firestore conservan el bloqueo anterior y no hay permisos de cliente para la colección de auditoría. Las cuentas pendientes sin UID actualizan únicamente los registros que pueden existir.
- No se cambian contraseñas, UID, correo ni estado de habilitación. El cliente no debe escribir una degradación directa.
- Vercel: configurar FIREBASE_ADMIN_SERVICE_ACCOUNT como secreto de producción (JSON de una cuenta de servicio separada de mialojamiento). Requiere permisos de lectura de Firebase Authentication y lectura/escritura Firestore; no asignar roles Owner/Editor. Preferir cuenta dedicada y restringir el alcance IAM. No incluir la clave en ningún archivo del repositorio ni en env.js. El endpoint devuelve 503 sin configuración.
- Validar en emulador con npm run test:rules antes de desplegar. No modificar cuentas productivas para pruebas sin autorización específica.
