# Remate UX propietarios Implementation Plan
> **For agentic workers:** Test first, run the application at its normal entry points, ship the checked commit.
**Goal:** Corregir y simplificar todas las pantallas de propietario revisadas.
**Architecture:** Mantener flujos y acceso existentes; montar elementos de UX según el rol y reutilizar la referencia de estados del calendario.
**Tech Stack:** HTML, CSS, módulos JS, JSDOM, Chromium.
**Spec:** docs/superpowers/specs/2026-12-13-remate-ux-propietarios.md

1. Reproducir habitación manual y pie móvil, corregir y comprobar el regreso a fechas.
2. Probar y añadir leyenda, estados en las filas y lista del día con ficha completa.
3. Probar y simplificar Alojamientos, Habitaciones y Usuarios sin alterar validaciones.
4. Comprobar anchos, navegación por teclado, reservas, alta inicial y enlace de activación con datos ficticios.
5. Publicar el mismo cambio probado desde main y verificar dominio y versión.
