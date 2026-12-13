# Cuaderno de propietarios Implementation Plan
> **For agentic workers:** Use test-driven-development and verify through the real entry points in a browser.
**Goal:** Orientar Inicio, Reservas y la carga nueva a las tareas diarias.
**Architecture:** Reutilizar el resumen por período y el formulario; activar la presentación por rol autenticado.
**Tech stack:** HTML, CSS, JavaScript, Node tests y Chromium.
**Spec:** docs/superpowers/specs/2026-12-13-cuaderno-propietarios-design.md

- [ ] Fix expectations in the existing owner role tests and reservation form test.
- [ ] Order the home summary by today's named entries, add direct actions and keep calendar controls.
- [ ] Use a three-step owner form on PC and phone, preserving booking checks and edit UI.
- [ ] Verify empty home, unavailable rooms, full successful booking, mobile and desktop without writes to production.
