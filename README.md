# King's Questers — Prototype 0.1

Primer prototipo 3D del reino de Albor, construido con Three.js + Vite.

## Incluye
- Mapa medieval low-poly generado con geometrías de Three.js.
- Modelo GLB del rey cargado desde la raíz del repositorio.
- Movimiento en tercera persona con WASD y flechas.
- Correr con Shift.
- Cámara orbital con arrastre del mouse.
- Lugares y habitantes con interacciones básicas usando E.
- Flujo de despliegue automático en GitHub Pages.

## Desarrollo local
\`\`\`bash
npm install
npm run dev
\`\`\`

## Build
\`\`\`bash
npm run build
npm run preview
\`\`\`

## GitHub Pages
El workflow de GitHub Actions publica el contenido de \`dist\` cuando hay cambios en \`main\`.

La URL prevista es:
https://matibh.github.io/kingsquesters/

En Settings → Pages, seleccionar **GitHub Actions** como Build and deployment source si todavía no está configurado.