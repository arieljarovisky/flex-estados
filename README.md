# Estados Flex

Una agencia ve en una sola lista los envíos Flex de todos sus vendedores y los filtra por estado, fecha de entrega, vendedor o texto. También abre las etiquetas de los envíos listos para despachar; al hacerlo, Mercado Libre las marca como impresas. No cambia nada más.

Necesita Node 22.13 o más nuevo. Instalá con `npm ci`.

## Publicarla en Railway

1. Creá un servicio con este repositorio (usa el Dockerfile) y sumale un volumen montado en `/data`. Dejá una sola réplica.
2. Cargá las variables de `.env.example`.
3. En la app de Mercado Libre configurá:
   - Redirect URI: `https://TU-DOMINIO/conectar/listo`
   - Notificaciones: `https://TU-DOMINIO/ml/avisos`, tópicos `orders_v2` y `shipments`
   - Permisos: ventas y envíos, y acceso offline, con PKCE activado
4. Entrá, agregá un vendedor y mandale su link.

Cada agencia va en su propia instalación, con su base y su clave.

### Compartir la app de Mercado Libre con otro sistema

Poné `ML_APP_COMPARTIDA=1`. Las notificaciones van a una sola dirección: si quedan para el otro sistema, esta app se entera de los cambios en la revisión de cada 3 minutos.

Esta instalación usa la app **Envios Posta** y ocupa la dirección que tenía su servidor, `envios-erp.up.railway.app`, porque es la que Mercado Libre tiene autorizada (`/api/auth/mercadolibre/callback` y `/api/integrations/mercadolibre/notifications`). Para volver a prender Posta hay que devolverle esa dirección y registrar acá una propia.

## Instalarla en el celular

Es una PWA: en Android y en computadora aparece el botón Instalar; en iPhone, Compartir → Agregar a inicio. Necesita https. Sin señal la app abre igual y avisa, pero los pedidos no se guardan en el teléfono porque tienen datos de compradores.

## Cómo se actualiza

Mercado Libre avisa cada cambio. Además, se revisa todo cada 3 minutos por si se pierde un aviso. Al conectar un vendedor se traen sus ventas de los últimos 30 días.

## Comandos

- `npm start`: arranca la app
- `npm test`: corre las pruebas contra un Mercado Libre simulado
- `node demo/armar.js`: arma la demo sin servidor en `demo/demo.html`
