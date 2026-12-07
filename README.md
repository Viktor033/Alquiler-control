# Control de Alquileres (Multi-Propiedad)

Aplicación web estática desarrollada en HTML, CSS y JavaScript puro para administrar alquileres tradicionales de múltiples propiedades, controlar pagos y aumentos, gestionar inquilinos y garantes con sus documentos, generar comprobantes y desplegar fácilmente en **Netlify**.

## Características principales

* **Gestión multi-propiedad:** administración independiente de varias casas o propiedades con filtro por propiedad o vista consolidada, resumen mensual (propiedades activas, cobrado, pendiente y esperado), reseteo individual por casa y etiquetas de estado:
  * **Alquilado** (rojo)
  * **Disponible** (verde)
  * **En refacción** (azul)
* **Calendario mensual y contratos:** visualización de la vigencia/duración del alquiler, fechas de pago y vencimientos, y fechas/porcentajes de aumentos programados con alertas de próximos vencimientos y aumentos.
* **Comprobantes de pago y WhatsApp:** emisión de recibos numerados con vista imprimible/PDF, envío directo por WhatsApp y eliminación de pagos mal cargados con recálculo automático.
* **Inquilinos, garantes y archivos:** registro de inquilinos y de 1 o 2 garantes con sus datos y carga de imágenes/documentos (fotos, documentos y contrato) con vista previa ampliada y descarga.
* **Navegación, tema y seguridad:** botones de **Volver atrás** e **Inicio**, selector de **modo claro / oscuro**, bloqueo opcional mediante **PIN de 4 dígitos** y persistencia local en `localStorage` con exportación/importación de respaldo en formato `.json`.

## Estructura del proyecto

```text
ALQUILER-CONTROL/
├── index.html
├── README.md
├── css/
│   └── styles.css
└── js/
    ├── storage.js
    ├── properties.js
    ├── receipts.js
    └── app.js
```

## Uso local

No requiere instalación de dependencias ni paso de compilación:

1. Abrí directamente `index.html` en cualquier navegador moderno.
2. Opcionalmente, usá **Cargar datos de ejemplo** desde la pantalla inicial o desde *Configuración* para probar todas las funciones de inmediato.

## Despliegue en Netlify

* **Netlify Drop:** arrastrá y soltá la carpeta del proyecto directamente en [app.netlify.com/drop](https://app.netlify.com/drop).
* **Desde Git:** conectá el repositorio en Netlify dejando **Build command** vacío y **Publish directory** en `.` (raíz del proyecto).
