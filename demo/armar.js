// Arma demo/demo.html, una sola página sin servidor: node demo/armar.js
import { readFileSync, writeFileSync } from 'node:fs';
const l = (n) => readFileSync(new URL('../' + n, import.meta.url), 'utf8');
const letra = readFileSync(new URL('../public/archivo.woff2', import.meta.url)).toString('base64');
const js = [l('public/logica.js').replace(/^export /gm, ''), l('demo/api.js'), l('public/app.js').replace(/^import .*\n/m, '')].join('\n');
const html = l('public/index.html')
  .replace(/<!-- pwa -->[^]*<!-- \/pwa -->\n/, '')
  .replace(/<title>.*<\/title>/, () => '<title>Estados Flex demo</title>\n<meta name="claude:search" content="Demo de una app para agencias de motos: lista de envíos Flex de varios vendedores, con cantidades por estado y filtros por estado, fecha, vendedor y texto. Bandas grandes de color. Panel de logística, seguimiento de pedidos.">')
  .replace('<link rel="stylesheet" href="/estilo.css">', () => `<style>${l('public/estilo.css').replace('/archivo.woff2', 'data:font/woff2;base64,' + letra)}</style>`)
  .replace('<script type="module" src="/app.js"></script>', () => `<script type="module">\n${js}\n</script>`)
  .replace('<ul id="lista"></ul>', '<ul id="lista"></ul>\n    <p class="nota">Demo con pedidos inventados.</p>')
  .replaceAll('{{AGENCIA}}', 'Tu agencia');
writeFileSync(new URL('./demo.html', import.meta.url), html);
