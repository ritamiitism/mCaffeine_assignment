const state = {
  limit: 20,
  offset: 0,
  total: 0,
  stores: [],
};

const els = {
  sseStatus: document.getElementById('sseStatus'),
  metricTotal: document.getElementById('metricTotal'),
  metricStores: document.getElementById('metricStores'),
  metricUnknown: document.getElementById('metricUnknown'),
  metricDiffs: document.getElementById('metricDiffs'),
  metricDlq: document.getElementById('metricDlq'),
  storesList: document.getElementById('storesList'),
  filterStore: document.getElementById('filterStore'),
  filterCategory: document.getElementById('filterCategory'),
  filterAction: document.getElementById('filterAction'),
  filterActorType: document.getElementById('filterActorType'),
  filterFromIst: document.getElementById('filterFromIst'),
  filterToIst: document.getElementById('filterToIst'),
  filterSearch: document.getElementById('filterSearch'),
  btnResetFilters: document.getElementById('btnResetFilters'),
  btnExportCsv: document.getElementById('btnExportCsv'),
  activitiesBody: document.getElementById('activitiesBody'),
  paginationSummary: document.getElementById('paginationSummary'),
  btnPrevPage: document.getElementById('btnPrevPage'),
  btnNextPage: document.getElementById('btnNextPage'),
  detailDrawer: document.getElementById('detailDrawer'),
  drawerBackdrop: document.getElementById('drawerBackdrop'),
  btnCloseDrawer: document.getElementById('btnCloseDrawer'),
  drawerTitle: document.getElementById('drawerTitle'),
  drawerSubtitle: document.getElementById('drawerSubtitle'),
  drawerBody: document.getElementById('drawerBody'),
  connectModal: document.getElementById('connectModal'),
  connectBackdrop: document.getElementById('connectBackdrop'),
  btnOpenConnect: document.getElementById('btnOpenConnect'),
  btnCloseConnect: document.getElementById('btnCloseConnect'),
  connectForm: document.getElementById('connectForm'),
  connectError: document.getElementById('connectError'),
  btnSubmitConnect: document.getElementById('btnSubmitConnect'),
  eventModal: document.getElementById('eventModal'),
  eventBackdrop: document.getElementById('eventBackdrop'),
  btnOpenEventModal: document.getElementById('btnOpenEventModal'),
  btnCloseEventModal: document.getElementById('btnCloseEventModal'),
  eventForm: document.getElementById('eventForm'),
  eventShopDomain: document.getElementById('eventShopDomain'),
  eventError: document.getElementById('eventError'),
  btnSubmitEvent: document.getElementById('btnSubmitEvent'),
  btnSyncAll: document.getElementById('btnSyncAll'),
  btnSeedDemo: document.getElementById('btnSeedDemo'),
  statusToast: document.getElementById('statusToast'),
};

let toastTimer = null;
function showToast(message, type = 'success') {
  if (!els.statusToast) return;
  els.statusToast.textContent = message;
  els.statusToast.className = `toast toast--${type}`;
  els.statusToast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.statusToast.hidden = true;
  }, 4500);
}

function istInputToUtcIso(localDateStr) {
  if (!localDateStr) return '';
  // Treat datetime-local input explicitly as +05:30 (IST)
  const dt = new Date(`${localDateStr}:00+05:30`);
  return Number.isNaN(dt.getTime()) ? '' : dt.toISOString();
}

function buildFilterParams({ includePaging = true } = {}) {
  const params = new URLSearchParams();
  if (els.filterStore.value) params.set('storeId', els.filterStore.value);
  if (els.filterCategory.value) params.set('category', els.filterCategory.value);
  if (els.filterAction.value) params.set('action', els.filterAction.value);
  if (els.filterActorType.value) params.set('actorType', els.filterActorType.value);
  if (els.filterSearch.value.trim()) params.set('search', els.filterSearch.value.trim());

  const fromUtc = istInputToUtcIso(els.filterFromIst.value);
  const toUtc = istInputToUtcIso(els.filterToIst.value);
  if (fromUtc) params.set('fromUtc', fromUtc);
  if (toUtc) params.set('toUtc', toUtc);

  if (includePaging) {
    params.set('limit', String(state.limit));
    params.set('offset', String(state.offset));
  }
  return params;
}

function makeTextEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = text ?? '';
  return el;
}

async function fetchStores() {
  const res = await fetch('/api/stores');
  const json = await res.json();
  state.stores = json.data || [];

  const prevSelected = els.filterStore.value;
  els.filterStore.replaceChildren(new Option('All connected stores', ''));
  if (els.eventShopDomain) els.eventShopDomain.replaceChildren();
  els.storesList.replaceChildren();

  if (state.stores.length === 0) {
    els.storesList.appendChild(
      makeTextEl('span', 'hint', 'No stores connected yet. Click "+ Connect Store" or "Seed Multi-Store Demo".')
    );
  }

  for (const store of state.stores) {
    els.filterStore.appendChild(new Option(`${store.store_name} (${store.shop_domain})`, store.id));
    if (els.eventShopDomain) {
      els.eventShopDomain.appendChild(
        new Option(`${store.store_name} (${store.shop_domain})`, store.shop_domain)
      );
    }

    const chip = document.createElement('div');
    const isSelected = prevSelected === store.id;
    chip.className = isSelected ? 'store-chip store-chip--active' : 'store-chip';
    chip.title = 'Click to filter activity feed by this store';
    chip.style.cursor = 'pointer';
    chip.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      els.filterStore.value = els.filterStore.value === store.id ? '' : store.id;
      onFilterChanged();
      fetchStores();
    });

    const info = document.createElement('div');
    info.appendChild(makeTextEl('strong', '', store.store_name));
    const syncMeta = store.last_synced_at_ist ? ` • Synced: ${store.last_synced_at_ist}` : '';
    info.appendChild(
      makeTextEl(
        'div',
        'store-chip__meta',
        `${store.shop_domain} • ${store.installation_status}${syncMeta}`
      )
    );
    chip.appendChild(info);

    if (store.has_token) {
      const syncBtn = makeTextEl('button', 'btn btn--secondary btn--xs', 'Sync Events API');
      syncBtn.type = 'button';
      syncBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        syncBtn.disabled = true;
        syncBtn.textContent = 'Syncing...';
        try {
          const syncRes = await fetch(`/api/stores/${encodeURIComponent(store.id)}/sync-events`, {
            method: 'POST',
          });
          const syncJson = await syncRes.json().catch(() => ({}));
          if (!syncRes.ok) {
            throw new Error(syncJson?.error?.message || `Sync failed (${syncRes.status})`);
          }
          const count = syncJson?.meta?.syncedCount ?? 0;
          showToast(`Synced ${count} new event(s) from ${store.shop_domain}`, 'success');
          await refreshAll();
        } catch (err) {
          showToast(err.message || 'Failed to sync store events', 'error');
        } finally {
          syncBtn.disabled = false;
          syncBtn.textContent = 'Sync Events API';
        }
      });
      chip.appendChild(syncBtn);
    }

    els.storesList.appendChild(chip);
  }

  if (prevSelected) els.filterStore.value = prevSelected;
}

async function fetchSummary() {
  const params = new URLSearchParams();
  if (els.filterStore.value) params.set('storeId', els.filterStore.value);
  const res = await fetch(`/api/activities/summary?${params.toString()}`);
  const json = await res.json();
  const d = json.data || {};
  els.metricTotal.textContent = String(d.total_activities ?? 0);
  els.metricStores.textContent = String(d.connected_stores ?? 0);
  els.metricUnknown.textContent = String(d.unknown_actor_count ?? 0);
  els.metricDiffs.textContent = String(d.diff_available_count ?? 0);
  els.metricDlq.textContent = String(d.open_dead_letters ?? 0);
}

async function fetchActivities() {
  const params = buildFilterParams({ includePaging: true });
  const res = await fetch(`/api/activities?${params.toString()}`);
  const json = await res.json();

  const items = json.data || [];
  const p = json.pagination || { total: 0, limit: state.limit, offset: 0, hasMore: false };
  state.total = p.total;

  els.activitiesBody.replaceChildren();

  if (items.length === 0) {
    const tr = document.createElement('tr');
    const td = makeTextEl(
      'td',
      'empty-cell',
      'No matching activities found. Try adjusting filters or click "Seed Multi-Store Demo".'
    );
    td.colSpan = 7;
    tr.appendChild(td);
    els.activitiesBody.appendChild(tr);
  } else {
    for (const item of items) {
      const tr = document.createElement('tr');
      tr.addEventListener('click', () => openDetailDrawer(item.id));

      // Timestamp (IST)
      const tdTime = document.createElement('td');
      tdTime.appendChild(makeTextEl('span', '', item.event_timestamp_ist));
      const delaySec =
        typeof item.ingestion_delay_ms === 'number'
          ? `${(item.ingestion_delay_ms / 1000).toFixed(1)}s lag`
          : '';
      tdTime.appendChild(makeTextEl('span', 'subtext', delaySec));
      tr.appendChild(tdTime);

      // Store
      const tdStore = document.createElement('td');
      tdStore.appendChild(makeTextEl('strong', '', item.store_name));
      tdStore.appendChild(makeTextEl('span', 'subtext', item.shop_domain));
      tr.appendChild(tdStore);

      // Category & Action
      const tdCat = document.createElement('td');
      tdCat.appendChild(makeTextEl('span', 'badge', `${item.category} · ${item.action}`));
      tr.appendChild(tdCat);

      // Resource & Description
      const tdRes = document.createElement('td');
      tdRes.appendChild(
        makeTextEl('strong', '', `${item.resource_name || '-'} (${item.resource_id || '-'})`)
      );
      tdRes.appendChild(makeTextEl('span', 'subtext', item.description));
      tr.appendChild(tdRes);

      // Actor
      const tdActor = document.createElement('td');
      const actorBadgeClass =
        item.actor_type === 'unknown' ? 'badge badge--unknown' : 'badge badge--verified';
      tdActor.appendChild(makeTextEl('span', actorBadgeClass, item.actor_type));
      tdActor.appendChild(makeTextEl('span', 'subtext', item.actor_name));
      tr.appendChild(tdActor);

      // Source
      const tdSource = document.createElement('td');
      tdSource.appendChild(makeTextEl('span', '', item.source));
      tr.appendChild(tdSource);

      // Diff
      const tdDiff = document.createElement('td');
      const diffStatus = item.diff_status || 'unavailable';
      const hasDiff =
        diffStatus === 'available' || diffStatus === 'created_snapshot';
      tdDiff.appendChild(
        makeTextEl(
          'span',
          hasDiff ? 'badge badge--diff' : 'badge',
          diffStatus.replace(/_/g, ' ')
        )
      );
      tr.appendChild(tdDiff);

      els.activitiesBody.appendChild(tr);
    }
  }

  const start = p.total === 0 ? 0 : p.offset + 1;
  const end = Math.min(p.offset + items.length, p.total);
  els.paginationSummary.textContent = `Showing ${start}–${end} of ${p.total}`;
  els.btnPrevPage.disabled = p.offset <= 0;
  els.btnNextPage.disabled = !p.hasMore;
}

async function openDetailDrawer(activityId) {
  const res = await fetch(`/api/activities/${encodeURIComponent(activityId)}`);
  const json = await res.json();
  const item = json.data;
  if (!item) return;

  els.drawerTitle.textContent = `${item.category.toUpperCase()} · ${item.action}`;
  els.drawerSubtitle.textContent = `${item.store_name} (${item.shop_domain})`;
  els.drawerBody.replaceChildren();

  const metaSection = document.createElement('div');
  metaSection.className = 'detail-section';
  metaSection.appendChild(makeTextEl('h3', '', 'Event Metadata & Timing'));
  metaSection.appendChild(makeTextEl('p', '', item.description));
  metaSection.appendChild(
    makeTextEl('div', 'subtext', `Event Time (IST): ${item.event_timestamp_ist}`)
  );
  metaSection.appendChild(
    makeTextEl('div', 'subtext', `Received Time (IST): ${item.received_at_ist}`)
  );
  metaSection.appendChild(
    makeTextEl('div', 'subtext', `Event Time (UTC): ${item.event_timestamp_utc}`)
  );
  metaSection.appendChild(makeTextEl('div', 'subtext', `Source: ${item.source}`));
  els.drawerBody.appendChild(metaSection);

  const actorSection = document.createElement('div');
  actorSection.className = 'detail-section';
  actorSection.appendChild(makeTextEl('h3', '', 'Actor Attribution'));
  actorSection.appendChild(
    makeTextEl('div', '', `Actor: ${item.actor_name} (${item.actor_type})`)
  );
  actorSection.appendChild(
    makeTextEl('div', 'subtext', `Attribution status: ${item.actor_attribution_status}`)
  );
  els.drawerBody.appendChild(actorSection);

  const diffSection = document.createElement('div');
  diffSection.className = 'detail-section';
  diffSection.appendChild(makeTextEl('h3', '', `Changed Fields (${item.diff_status})`));

  if (Array.isArray(item.changed_fields) && item.changed_fields.length > 0) {
    const table = document.createElement('table');
    table.className = 'diff-table';
    const thead = document.createElement('thead');
    const htr = document.createElement('tr');
    htr.appendChild(makeTextEl('th', '', 'Field'));
    htr.appendChild(makeTextEl('th', '', 'Previous Value'));
    htr.appendChild(makeTextEl('th', '', 'Updated Value'));
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const field of item.changed_fields) {
      const tr = document.createElement('tr');
      tr.appendChild(makeTextEl('td', '', field));
      const prevVal = item.previous_values ? item.previous_values[field] : 'N/A';
      const nextVal = item.updated_values ? item.updated_values[field] : 'N/A';
      tr.appendChild(
        makeTextEl('td', 'diff-prev', typeof prevVal === 'object' ? JSON.stringify(prevVal) : String(prevVal))
      );
      tr.appendChild(
        makeTextEl('td', 'diff-next', typeof nextVal === 'object' ? JSON.stringify(nextVal) : String(nextVal))
      );
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    diffSection.appendChild(table);
  } else {
    diffSection.appendChild(
      makeTextEl(
        'p',
        'subtext',
        'Before/after values were not supplied by this event source and no prior snapshot diff was available.'
      )
    );
  }
  els.drawerBody.appendChild(diffSection);

  if (item.metadata) {
    const rawSection = document.createElement('div');
    rawSection.className = 'detail-section';
    rawSection.appendChild(makeTextEl('h3', '', 'Sanitized Metadata'));
    const pre = document.createElement('pre');
    pre.className = 'json-box';
    pre.textContent = JSON.stringify(item.metadata, null, 2);
    rawSection.appendChild(pre);
    els.drawerBody.appendChild(rawSection);
  }

  els.detailDrawer.hidden = false;
}

async function refreshAll() {
  await fetchStores();
  await Promise.all([fetchSummary(), fetchActivities()]);
}

let sseRefreshTimer = null;
function initSse() {
  const source = new EventSource('/api/activities/stream');
  source.addEventListener('connected', () => {
    els.sseStatus.textContent = 'Live SSE Connected';
    els.sseStatus.className = 'status-pill status-pill--live';
  });
  source.addEventListener('activity', () => {
    clearTimeout(sseRefreshTimer);
    sseRefreshTimer = setTimeout(() => {
      fetchSummary();
      fetchActivities();
    }, 250);
  });
  source.onerror = () => {
    els.sseStatus.textContent = 'SSE Reconnecting...';
    els.sseStatus.className = 'status-pill status-pill--connecting';
  };
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (els.detailDrawer && !els.detailDrawer.hidden) els.detailDrawer.hidden = true;
  if (els.connectModal && !els.connectModal.hidden) els.connectModal.hidden = true;
  if (els.eventModal && !els.eventModal.hidden) els.eventModal.hidden = true;
});

let searchTimer = null;
const onFilterChanged = () => {
  state.offset = 0;
  fetchStores();
  fetchSummary();
  fetchActivities();
};

[
  els.filterStore,
  els.filterCategory,
  els.filterAction,
  els.filterActorType,
  els.filterFromIst,
  els.filterToIst,
].forEach((el) => el.addEventListener('change', onFilterChanged));

els.filterSearch.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(onFilterChanged, 250);
});

els.btnResetFilters.addEventListener('click', () => {
  els.filterStore.value = '';
  els.filterCategory.value = '';
  els.filterAction.value = '';
  els.filterActorType.value = '';
  els.filterFromIst.value = '';
  els.filterToIst.value = '';
  els.filterSearch.value = '';
  onFilterChanged();
});

els.btnExportCsv.addEventListener('click', () => {
  const params = buildFilterParams({ includePaging: false });
  window.location.href = `/api/activities/export?${params.toString()}`;
});

els.btnPrevPage.addEventListener('click', () => {
  state.offset = Math.max(0, state.offset - state.limit);
  fetchActivities();
});

els.btnNextPage.addEventListener('click', () => {
  state.offset += state.limit;
  fetchActivities();
});

els.btnCloseDrawer.addEventListener('click', () => {
  els.detailDrawer.hidden = true;
});
els.drawerBackdrop.addEventListener('click', () => {
  els.detailDrawer.hidden = true;
});

els.btnOpenConnect.addEventListener('click', () => {
  if (els.connectError) els.connectError.hidden = true;
  els.connectModal.hidden = false;
});
els.btnCloseConnect.addEventListener('click', () => {
  els.connectModal.hidden = true;
});
els.connectBackdrop.addEventListener('click', () => {
  els.connectModal.hidden = true;
});

els.connectForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (els.connectError) els.connectError.hidden = true;
  if (els.btnSubmitConnect) {
    els.btnSubmitConnect.disabled = true;
    els.btnSubmitConnect.textContent = 'Connecting...';
  }
  try {
    const fd = new FormData(els.connectForm);
    const body = Object.fromEntries(fd.entries());
    for (const k of Object.keys(body)) {
      if (!body[k]) delete body[k];
    }
    const res = await fetch('/api/stores/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error?.message || `Could not connect store (${res.status})`);
    }
    const store = json.data;
    if (store?.id && body.access_token) {
      await fetch(`/api/stores/${encodeURIComponent(store.id)}/sync-events`, {
        method: 'POST',
      }).catch(() => {});
    }
    els.connectForm.reset();
    els.connectModal.hidden = true;
    showToast(`Connected store ${store?.shop_domain || ''}`, 'success');
    await refreshAll();
  } catch (err) {
    if (els.connectError) {
      els.connectError.textContent = err.message || 'Failed to connect store';
      els.connectError.hidden = false;
    } else {
      showToast(err.message || 'Failed to connect store', 'error');
    }
  } finally {
    if (els.btnSubmitConnect) {
      els.btnSubmitConnect.disabled = false;
      els.btnSubmitConnect.textContent = 'Connect Store';
    }
  }
});

if (els.btnOpenEventModal) {
  els.btnOpenEventModal.addEventListener('click', () => {
    if (els.eventError) els.eventError.hidden = true;
    if (state.stores.length === 0) {
      showToast('Connect a store or seed demo data first before logging an event.', 'error');
      return;
    }
    els.eventModal.hidden = false;
  });
}
if (els.btnCloseEventModal) {
  els.btnCloseEventModal.addEventListener('click', () => {
    els.eventModal.hidden = true;
  });
}
if (els.eventBackdrop) {
  els.eventBackdrop.addEventListener('click', () => {
    els.eventModal.hidden = true;
  });
}
if (els.eventForm) {
  els.eventForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (els.eventError) els.eventError.hidden = true;
    if (els.btnSubmitEvent) {
      els.btnSubmitEvent.disabled = true;
      els.btnSubmitEvent.textContent = 'Logging...';
    }
    try {
      const fd = new FormData(els.eventForm);
      const body = Object.fromEntries(fd.entries());
      body.resource_type = body.category;
      body.resource_id = `manual-${Date.now()}`;
      body.source = 'Master Logs Dashboard UI';
      const res = await fetch('/api/activities/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error?.message || `Failed to log event (${res.status})`);
      }
      els.eventForm.reset();
      els.eventModal.hidden = true;
      showToast('Activity logged and broadcast via SSE!', 'success');
      await refreshAll();
    } catch (err) {
      if (els.eventError) {
        els.eventError.textContent = err.message || 'Failed to log event';
        els.eventError.hidden = false;
      }
    } finally {
      if (els.btnSubmitEvent) {
        els.btnSubmitEvent.disabled = false;
        els.btnSubmitEvent.textContent = 'Log Event';
      }
    }
  });
}

if (els.btnSyncAll) {
  els.btnSyncAll.addEventListener('click', async () => {
    els.btnSyncAll.disabled = true;
    els.btnSyncAll.textContent = 'Syncing...';
    try {
      const res = await fetch('/api/stores/sync-all', { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error?.message || 'Sync failed');
      }
      const total = json?.meta?.totalSynced ?? 0;
      const checked = json?.meta?.storesChecked ?? 0;
      showToast(`Checked ${checked} live store(s), synced ${total} new event(s).`, 'success');
      await refreshAll();
    } catch (err) {
      showToast(err.message || 'Failed to sync live stores', 'error');
    } finally {
      els.btnSyncAll.disabled = false;
      els.btnSyncAll.textContent = 'Sync Live Events';
    }
  });
}

els.btnSeedDemo.addEventListener('click', async () => {
  els.btnSeedDemo.disabled = true;
  els.btnSeedDemo.textContent = 'Seeding...';
  try {
    const res = await fetch('/api/demo/seed', { method: 'POST' });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      throw new Error(json?.error?.message || 'Seed failed');
    }
    showToast('Demo stores & activities seeded.', 'success');
    await refreshAll();
  } catch (err) {
    showToast(err.message || 'Failed to seed demo data', 'error');
  } finally {
    els.btnSeedDemo.disabled = false;
    els.btnSeedDemo.textContent = 'Seed Multi-Store Demo';
  }
});

refreshAll().catch((err) => {
  showToast(`Could not load dashboard data: ${err.message}`, 'error');
});
initSse();
