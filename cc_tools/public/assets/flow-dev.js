import { appUrl } from './webPaths.js';
const pane = document.querySelector('#flow-dev');
const $ = id => pane.querySelector('#flow-' + id);
const report = message => { $('message').textContent = message || ''; };
let settings, pending, page = 1, total = 1, working = false;
const local = date => new Date(date).toLocaleString(document.documentElement.lang || 'es');
async function request(action, data = {}) {
  const response = await fetch(appUrl('api/flow'),{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action,...data}), cache:'no-store'});
  const result = await response.json();
  if (!result.ok) throw new Error(result.message || 'No se pudo completar la operación.');
  return result;
}
async function run(operation) {
  if (working) return;
  working = true;
  $('body').inert = true;
  pane.setAttribute('aria-busy','true');
  report('Consultando…');
  try { await operation(); }
  catch (error) { report(error.message); }
  finally { working = false; $('body').inert = false; pane.removeAttribute('aria-busy'); }
}
function controls() {
  $('options').hidden = !$('enabled').checked;
  $('plan').hidden = !$('scheduled').checked;
  $('catalog').hidden = !settings?.enabled || !settings.deviceName || !$('enabled').checked || pending;
  $('save').textContent = $('enabled').checked ? 'Guardar FlowSlicer' : 'Desactivar FlowSlicer';
  $('save').hidden = !settings?.enabled && !$('enabled').checked;
}
function render(result) {
  settings = result.settings;
  pending = Boolean(result.pending);
  $('enabled').checked = settings.enabled;
  $('scheduled').checked = settings.scheduled;
  $('general').checked = settings.general;
  for (const id of ['windowStart','windowEnd','dailyLimit','interval','rating']) $(id).value = settings[id];
  $('device').replaceChildren(new Option('Selecciona una impresora',''));
  if (settings.deviceName) $('device').add(new Option(settings.printerName + ' · ' + settings.deviceName, settings.deviceName,true,true));
  $('list').replaceChildren();
  $('pager').hidden = true;
  $('badge').textContent = pending ? 'En seguimiento' : settings.scheduled ? 'Make programado' : !settings.enabled ? 'Desactivado' : settings.deviceName ? 'Manual' : 'Selecciona una impresora';
  $('pending').hidden = !pending;
  $('pending').textContent = pending ? result.pending.title + ' · ' + local(result.pending.startedAt) + ' · ' +
    (result.pending.accepted ? 'Envío aceptado. Seguimiento automático activo.' : 'Envío incierto. Revisa el Banco de trabajo. Se mantiene la reserva para impedir duplicados.') : '';
  controls();
  report([settings.message, Date.parse(settings.retryAt)>Date.now() ? 'Nuevo intento a partir de ' + local(settings.retryAt) : ''].filter(Boolean).join(' · '));
}
async function status() { render(await request('status')); }
pane.addEventListener('toggle', () => { if (pane.open) run(status); });
$('refresh').onclick = () => run(status);
$('enabled').onchange = $('scheduled').onchange = controls;
$('devices').onclick = () => run(async () => {
  const {printers} = await request('devices');
  const previous = $('device').value;
  $('device').replaceChildren(new Option('Selecciona una impresora',''));
  for (const p of printers) $('device').add(new Option(p.name + ' · ' + p.deviceName,p.deviceName,false,p.deviceName === previous));
  report(printers.length ? 'Se comprobará el modelo interno al guardar.' : 'No se encontraron impresoras.');
});
$('save').onclick = () => run(async () => {
  const enabled = $('enabled').checked;
  const data = {enabled,scheduled:$('scheduled').checked, general:$('general').checked,
    deviceName:$('device').value, windowStart:$('windowStart').value,windowEnd:$('windowEnd').value,
    interval:Number($('interval').value),dailyLimit:Number($('dailyLimit').value),rating:Number($('rating').value)};
  if (enabled) {
    if (!data.deviceName) return report('Actualiza las impresoras y selecciona una Ender-3 V3.');
    const plan = data.scheduled ? 'Comprueba que la cama esté libre antes de cada impresión. Make podrá iniciar impresiones automáticamente en el horario elegido, desde favoritos' +
      (data.general ? ' y desde el catálogo público.' : '.') : 'Solo se imprimirán diseños que confirmes manualmente.';
    const rating = data.rating ? 'Se publicará una valoración de ' + data.rating + '/5 al finalizar correctamente.' : 'Sin valoración automática.';
    data.consent = confirm('Confirma que ' + $('device').selectedOptions[0].text + ' usa boquilla de 0,4 mm y PLA.\n' + plan + '\n' + rating);
    if (!data.consent) return report('Cambios sin guardar.');
  }
  await request('settings',data);
  await status();
  report(enabled ? 'Configuración guardada.' : 'FlowSlicer desactivado. Los trabajos ya enviados seguirán en seguimiento.');
});
async function catalog(number,refresh=false) {
  const result = await request('catalog',{page:number,sort:$('sort').value,refresh});
  page = result.page;
  total = result.totalPages;
  $('list').replaceChildren();
  for (const row of result.rows) {
    const card = document.createElement('article');
    const text = document.createElement('div'), title = document.createElement('a'), meta = document.createElement('small');
    title.textContent = row.title || 'Diseño';
    title.href = row.url;
    title.target = '_blank';
    title.rel = 'noopener noreferrer';
    meta.textContent = row.author + ' · Bandeja ' + row.plateIndex + ' · ' + Math.ceil(row.printTime/60) + ' min aprox.';
    text.append(title,meta);
    if (/^https:\/\//.test(row.thumbnail)) {
      const img = document.createElement('img');
      img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer'; img.src = row.thumbnail;
      card.append(img);
    }
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = 'Imprimir';
    button.onclick = () => {
      if (!confirm('¿Laminar y enviar «' + row.title + '» a ' + settings.printerName + ' (' + settings.deviceName + ')?\nBandeja ' +
        row.plateIndex + ' · PLA · 0,4 mm. Comprueba que la cama esté libre.' +
        (settings.rating ? '\nValoración automática de ' + settings.rating + '/5 al terminar.' : ''))) return;
      run(async () => {
        report('Laminando y verificando el G-code. Esta operación puede tardar varios minutos.');
        try {
          await request('print',{confirm:true,deviceName:settings.deviceName,revision:settings.revision,
            row:{profileId:row.profileId,plateIndex:row.plateIndex,modelGroupId:row.modelGroupId,authorUserId:row.authorUserId}});
        } finally { await status(); }
      });
    };
    card.append(text,button);
    $('list').append(card);
  }
  $('pager').hidden = total < 2;
  $('previous').disabled = page <= 1;
  $('next').disabled = page >= total;
  $('page').textContent = page + ' / ' + total;
  report(result.totalCompatible + ' diseños compatibles de tus autores favoritos.');
}
$('load').onclick = () => run(() => catalog(1,true));
$('previous').onclick = () => run(() => catalog(page-1));
$('next').onclick = () => run(() => catalog(page+1));
$('sort').onchange = () => run(() => catalog(1));
