// Inicio recibe solamente el inventario y las reservas autorizadas para el propietario.
export function mountOwnerHome({
  escapeHtml: html, formatDate, dateToISO, reservationStatusBadge, guestLabelInList,
  onCalendar, onDetail, onRefresh
}) {
  const root = document.querySelector('#dashboardOverview');
  root.replaceChildren(document.querySelector('#ownerHomeTemplate').content.cloneNode(true));
  const get = id => root.querySelector('#' + id);
  const setup = document.querySelector('#dashboardEmpty');
  const select = get('ownerProperty');
  const byProperty = get('ownerByProperty');

  let data;
  let selectedId = '';
  let currentDay = '';

  function showGroup(id) {
    const section = get(id);
    if (id === 'ownerAttention') {
      for (const group of section.querySelectorAll('details')) {
        group.open = Number(group.querySelector('b').textContent) > 0;
      }
    }
    section.focus({preventScroll:true});
    section.scrollIntoView?.({block:'start'});
  }

  select.addEventListener('change', () => {
    selectedId = select.value;
    render();
  });
  get('ownerRefresh').addEventListener('click', onRefresh);
  root.addEventListener('click', event => {
    const target = event.target.closest('[data-jump],[data-home-id],[data-calendar],#ownerCalendar');
    if (!target || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (target.dataset.jump) {
      showGroup(target.dataset.jump);
    } else if (target.dataset.homeId) {
      event.preventDefault();
      onDetail(target.dataset.homeId, target);
    } else {
      onCalendar(target.dataset.calendar || selectedId);
    }
  });

  function updateSelector(properties) {
    if (!properties.some(p => p.id === selectedId)) selectedId = '';
    const options = [{id:'', nombre:'Todos los alojamientos'}, ...properties];
    if (select.options.length !== options.length || options.some((p,i) =>
      select.options[i].value !== p.id || select.options[i].textContent !== p.nombre)) {
      select.replaceChildren(...options.map(p => new window.Option(p.nombre, p.id)));
    }
    select.value = selectedId;
    const propertyName = get('ownerSoleProperty');
    propertyName.hidden = properties.length !== 1;
    propertyName.textContent = properties.length === 1 ? properties[0].nombre : '';
    get('ownerPropertyField').hidden = properties.length < 2;
    select.dispatchEvent(new window.Event('m3:sync'));
  }

  function setupActions(rows, total) {
    if (setup.parentElement !== get('ownerSetup')) get('ownerSetup').append(setup);
    const only = rows.length === 1 ? rows[0].property : null;
    const newLink = get('ownerNewReservation');
    newLink.hidden = !total;
    newLink.href = 'nueva_reserva.html' + (selectedId ? '?propiedad=' + encodeURIComponent(selectedId) : '');
    get('dashboardEmpty').hidden = total > 0;
    get('dashboardEmptyTitle').textContent = !rows.length ? 'Creá tu primer alojamiento' : rows.some(row=>row.hasCatalog) ? 'No hay habitaciones activas' : 'Agregá tu primera habitación';
    get('dashboardEmptyText').textContent = rows.length
      ? 'Agregá o activá habitaciones para ver la disponibilidad de esta noche.'
      : 'Después vas a poder cargar habitaciones y registrar reservas.';
    const action = get('dashboardEmptyAction');
    action.hidden = false;
    action.textContent = !rows.length ? 'Agregar alojamiento' : only && !only.hasCatalog ? 'Agregar habitación' : 'Gestionar habitaciones';
    action.href = only ? 'unidades.html?propiedad=' + encodeURIComponent(only.id) + (only.hasCatalog ? '' : '&agregar=1') : rows.length ? 'propiedades.html' : 'propiedades.html?nuevo=1';
    const manual = get('ownerManual');
    const eligible = rows.filter(row => !row.hasCatalog);
    manual.hidden = total > 0 || !eligible.length;
    manual.href = 'nueva_reserva.html' + (eligible.length === 1 ? '?propiedad=' + encodeURIComponent(eligible[0].property.id) : '');
  }

  function renderInventory(rows) {
    const sum = key => rows.reduce((count,row) => count + row[key],0);
    const total = sum('total'), free = total - sum('occupied');
    const counts = [free, sum('reserved'), sum('blocked'), sum('maintenance')];
    get('kpiUnidades').textContent = String(total);
    get('ownerReservedLabel').textContent = counts[1] === 1 ? ' reservada' : ' reservadas';
    get('ownerBlockedLabel').textContent = counts[2] === 1 ? ' bloqueada' : ' bloqueadas';
    get('ownerFreeLabel').textContent = total === 1 ? 'habitación libre' : 'habitaciones libres';
    ['kpiDisponiblesHoy','ownerReserved','ownerBlocked','ownerMaintenance'].forEach((id,i) => {
      get(id).textContent = String(counts[i]);
    });
    root.querySelector('.oh-bar').innerHTML = counts.map(n => '<i style="flex-grow:' + n + '"></i>').join('');
    root.querySelector('.oh-availability').hidden = !rows.length || (!total && rows.length === 1);
    get('ownerInventory').hidden = !total;
    byProperty.hidden = !total && rows.length < 2;
    byProperty.querySelector('summary').textContent = rows.length > 1 ? 'Por alojamiento' : 'Detalle del alojamiento';
    get('dashboardProperties').innerHTML = rows.map(({property,total,occupied,reserved,blocked,maintenance,hasCatalog}) => {
      const free = total - occupied;
      const tone = !total ? 'no-rooms' : !free ? 'full' : occupied ? 'partial' : 'available';
      const label = total ? free + ' de ' + total + (total === 1 ? ' habitación libre' : ' habitaciones libres') : 'Sin habitaciones activas';
      const link = total ? 'dashboard.html#calendario' : 'unidades.html?propiedad=' + encodeURIComponent(property.id) + (hasCatalog ? '' : '&agregar=1');
      const breakdown = [
        reserved && (reserved === 1 ? '1 reservada' : reserved + ' reservadas'),
        blocked && (blocked === 1 ? '1 bloqueada' : blocked + ' bloqueadas'),
        maintenance && maintenance + ' en mantenimiento'
      ].filter(Boolean).join(' · ');
      return `<li class="property-summary-card" data-availability="${tone}">
        <a href="${link}" ${total ? 'data-calendar="' + html(property.id) + '"' : ''}>
          <strong>${html(property.nombre)}</strong>
          <span>${!free && total ? 'Sin disponibilidad · ' : ''}${label}</span>
          ${breakdown ? '<small>' + breakdown + '</small>' : ''}
        </a></li>`;
    }).join('');
    setupActions(rows,total);
  }

  function render() {
    const {summary, reservations, units, now} = data;
    const rows = summary.filter(row => !selectedId || row.property.id === selectedId);
    const names = new Map(rows.map(row=>[row.property.id,row.property.nombre]));
    const today = dateToISO(now);
    const end = dateToISO(new Date(now.getFullYear(),now.getMonth(),now.getDate()+7));
    const stays = reservations.filter(item => names.has(item.propiedad_id) &&
      item.fecha_inicio && item.fecha_inicio < end && item.fecha_fin >= today &&
      ['confirmada','pendiente','pendiente de pago'].includes(item.estado));
    const byName = (a,b) => (a.cliente || '').localeCompare(b.cliente || '', 'es');
    const arrivals = stays.filter(item=>item.fecha_inicio === today).sort(byName);
    const departures = stays.filter(item=>item.fecha_fin === today).sort(byName);
    const payments = stays.filter(item=>item.estado === 'pendiente de pago')
      .sort((a,b)=>a.fecha_fin.localeCompare(b.fecha_fin) || byName(a,b));
    const confirmations = stays.filter(item=>item.estado === 'pendiente')
      .sort((a,b)=>a.fecha_inicio.localeCompare(b.fecha_inicio) || byName(a,b));

    function card(item, context = '') {
      const property = names.get(item.propiedad_id);
      const unit = units.get(item.propiedad_id)?.find(u=>u.id === item.unidad_id);
      const room = item.unidad_nombre || item.unidad || unit?.nombre || unit?.codigo;
      const info = [names.size > 1 && property, room].filter(Boolean).join(' · ');
      return `<li><a class="oh-stay" href="nueva_reserva.html?id=${encodeURIComponent(item.id)}" data-home-id="${html(item.id)}">
        <span class="oh-person"><strong>${html(guestLabelInList(item,property))}</strong>
        ${info ? '<span>' + html(info) + '</span>' : ''}
        ${context ? '<small>' + html(context) + '</small>' : ''}</span>
        ${reservationStatusBadge(item.estado)}</a></li>`;
    }
    function list(items,context) {
      return '<ul>' + items.map(item => card(item,context?.(item))).join('') + '</ul>';
    }
    function group(id,items,empty) {
      get(id).querySelector('div').innerHTML = items.length ? list(items) : '<p class="oh-caption">' + empty + '</p>';
    }
    function pending(id,items) {
      const el = get(id);
      el.querySelector('b').textContent = String(items.length);
      el.querySelector('div').innerHTML = items.length ? list(items,item =>
        item.fecha_fin === today ? 'Sale hoy' : formatDate(item.fecha_inicio) + ' → ' + formatDate(item.fecha_fin))
        : '<p class="oh-caption">Sin pendientes.</p>';
    }
    get('ownerArrivals').textContent = String(arrivals.length);
    get('ownerDepartures').textContent = String(departures.length);
    get('ownerPending').textContent = String(payments.length + confirmations.length);
    group('ownerIn',arrivals,'No hay entradas para hoy.');
    group('ownerOut',departures,'No hay salidas para hoy.');
    pending('ownerPayments',payments);
    pending('ownerConfirmations',confirmations);
    const next = stays.flatMap(item => [
      {item,date:item.fecha_fin,kind:'Salida'}, {item,date:item.fecha_inicio,kind:'Entrada'}
    ]).filter(x=>x.date>today && x.date<end).sort((a,b)=>a.date.localeCompare(b.date) ||
      b.kind.localeCompare(a.kind) || byName(a.item,b.item));
    get('ownerUpcoming').hidden = !next.length;
    get('ownerUpcomingMovements').innerHTML = '<ul>' + next.map(x=>card(x.item,x.kind + ' · ' + formatDate(x.date))).join('') + '</ul>';
    renderInventory(rows);
    get('dashboardOverviewDetails').hidden = !rows.length || (!rows.some(row=>row.total) && !stays.length && rows.length === 1);
    root.querySelector('.oh-metrics').hidden = get('dashboardOverviewDetails').hidden;
    get('ownerCalendar').hidden = !rows.length;
  }

  function update(snapshot) {
    if (!data) byProperty.open = snapshot.summary.length === 2 && !window.matchMedia('(max-width: 839px)').matches;
    data = snapshot;
    currentDay = dateToISO(data.now);
    const date = new Intl.DateTimeFormat('es-AR',{weekday:'long',day:'numeric',month:'long'}).format(data.now);
    get('ownerToday').textContent = date[0].toUpperCase() + date.slice(1);
    get('ownerUpdated').textContent = 'Actualizado ' + data.updatedAt.toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    updateSelector(data.summary.map(row=>row.property));
    render();
  }

  return {update, day:()=>currentDay};
}
