# fit20 Plaza Molina · CRM

Webapp (PWA) para gestionar los clientes del centro, generar las remesas SEPA de adeudos domiciliados y llevar el control de los cobros por TPV. Se puede instalar en el iPad y funciona sin conexión.

## Publicarla
Es una web estática: no necesita servidor ni base de datos. Basta con subir esta carpeta a cualquier hosting con HTTPS:
- **Netlify Drop** (https://app.netlify.com/drop): arrastra la carpeta y te da una URL.
- **GitHub Pages**, **Cloudflare Pages** o **Vercel** sirven igual.

Después, en el iPad: abre la URL en **Safari → Compartir → Añadir a pantalla de inicio**.

## Datos
- Se guardan **solo en el iPad** (almacenamiento local del navegador). No se envía nada a ningún servidor.
- Haz copias desde **Ajustes → Exportar copia** y guárdalas en Archivos/iCloud. La app avisa si pasan más de 14 días sin copia.
- Úsala siempre desde el icono de la pantalla de inicio: Safari puede borrar los datos de webs que no se visitan, pero respeta los de las apps instaladas.

## Reglas de cálculo
- **Prorrateo del alta**: precio del plan × (días que quedan del mes, contando el día de alta) ÷ días del mes. Se cobra siempre por TPV, junto con la matrícula si la hay.
- **Cuotas mensuales**: a partir del mes siguiente al alta. Si el cliente se da de baja, se cobra el mes que contiene la fecha de baja.
- **Descuento**: se aplica al prorrateo y a las N cuotas completas siguientes, o a todas si es indefinido.

## Programa de referidos
- En la ficha de alta, activa "Viene referido por otra persona" y elige el referente (o escribe su nombre si no es cliente).
- Cuando el referido cumple **3 meses desde el alta** y sigue activo, aparece un aviso en Clientes (con contador en la pestaña) para darle un mes gratis al referente.
- Al aplicarlo eliges qué cuota no se cobra: queda a 0 € y no entra en la remesa SEPA ni en las cuotas de TPV de ese mes. Se puede quitar desde la ficha del referente.

## SEPA
- Formato **pain.008.001.02** (SEPA Core Direct Debit), validado contra el esquema XSD oficial.
- En Ajustes hay que rellenar: razón social, IBAN de abono e **Identificador de acreedor** (te lo da el banco). El BIC es opcional.
- Secuencia por defecto: RCUR. Si tu banco pide FRST en el primer cobro de cada mandato, cámbialo en Ajustes.
- Si el banco devuelve un recibo: Remesa → Detalle → "Marcar devuelto", y se crea un cobro pendiente en TPV.

## Actualizar
Cuando cambies los archivos, sube el número de `VERSION` en `sw.js` para que el iPad descargue la versión nueva.
