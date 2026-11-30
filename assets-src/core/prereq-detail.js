// Önşart haritası detay paneli (vanilla DOM): ders önşart ağacı ve seçmeli
// havuz listesi. Havuz verisi branş branş akarken arama sorgusu, sıralama
// tercihi, girdi odağı ve açık/kapalı grup durumu aynı havuz için korunur.

let host = null;
let currentProps = null;
let poolState = null;

const fold = (s) => String(s ?? '').toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function makeEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function makeHead(titleMain, titleSub, closeAria, onClose) {
  const head = makeEl('div', 'pg-detail-head');
  const h3 = document.createElement('h3');
  h3.append(document.createTextNode(`${titleMain} `));
  const span = document.createElement('span');
  span.textContent = titleSub || '';
  h3.appendChild(span);
  const close = makeEl('button', 'pg-detail-close', '×');
  close.type = 'button';
  if (closeAria) close.setAttribute('aria-label', closeAria);
  close.addEventListener('click', () => onClose?.());
  head.append(h3, close);
  return head;
}

function renderCourseDetail(container, props) {
  const { data, labels, onClose, onPanTo, onOpenCourseDetail } = props;
  const frag = document.createDocumentFragment();
  frag.appendChild(makeHead(data.code, data.name || '', labels.closeCourseAria, onClose));

  if (data.prereqTreeHTML) {
    frag.appendChild(makeEl('h4', '', labels.prereqHeading));
    const ul = makeEl('ul', 'req-tree');
    ul.innerHTML = data.prereqTreeHTML;
    frag.appendChild(ul);
  } else {
    frag.appendChild(makeEl('p', 'pg-empty', labels.noPrereq));
  }

  if (data.required?.length) {
    frag.appendChild(makeEl('h4', '', `${labels.requiredCourses} (${data.required.length})`));
    const chips = makeEl('div', 'pg-chips');
    data.required.forEach((code, i) => {
      const btn = makeEl('button', 'pg-chip stagger-in', code);
      btn.type = 'button';
      btn.style.animationDelay = `${Math.min(i * 30, 180)}ms`;
      btn.addEventListener('click', () => onPanTo?.(code));
      chips.appendChild(btn);
    });
    frag.appendChild(chips);
  }

  if (data.dependents?.length) {
    frag.appendChild(makeEl('h4', '', `${labels.requestedBy} (${data.dependents.length})`));
    const chips = makeEl('div', 'pg-chips');
    data.dependents.forEach((code, i) => {
      const btn = makeEl('button', 'pg-chip stagger-in', code);
      btn.type = 'button';
      btn.style.animationDelay = `${Math.min(i * 30, 180)}ms`;
      btn.addEventListener('click', () => onPanTo?.(code));
      chips.appendChild(btn);
    });
    frag.appendChild(chips);
  }

  if (data.source) {
    const src = makeEl('div', 'pg-source');
    src.appendChild(makeEl('b', '', labels.sourceVerification));
    src.appendChild(makeEl('span', '', `${data.source.verifiedLabel}${data.source.verifiedAt ? ` · ${data.source.verifiedAt}` : ''}`));
    const a = makeEl('a', '', labels.openObsRecord);
    a.href = data.source.sourceUrl;
    a.target = '_blank';
    a.rel = 'noopener';
    src.appendChild(a);
    frag.appendChild(src);
  }

  const openBtn = makeEl('button', 'btn-ghost pg-detail-open', labels.viewCourseDetail);
  openBtn.type = 'button';
  openBtn.addEventListener('click', () => onOpenCourseDetail?.(data.code));
  frag.appendChild(openBtn);

  container.replaceChildren(frag);
}

function buildPoolGroups(data, query, sortKey) {
  const f = fold(query.trim());
  let list = data.options || [];
  if (f) list = list.filter((o) => fold(`${o.code} ${o.name}`).includes(f));
  const status = data.status || {};
  const seat = (code) => {
    const s = status[code];
    return s && s.open && s.cap > 0 ? s.cap - s.enr : -1;
  };
  const order = {
    code: (a, b) => a.code.localeCompare(b.code),
    name: (a, b) => (a.name || '').localeCompare(b.name || '', 'tr') || a.code.localeCompare(b.code),
    open: (a, b) => {
      const oa = status[a.code]?.open ? 0 : 1;
      const ob = status[b.code]?.open ? 0 : 1;
      return oa - ob || a.code.localeCompare(b.code);
    },
    cap: (a, b) => seat(b.code) - seat(a.code) || a.code.localeCompare(b.code),
  };
  list = list.slice().sort(order[sortKey] || order.code);
  const byBranch = new Map();
  for (const o of list) {
    const b = o.code.split(' ')[0];
    if (!byBranch.has(b)) byBranch.set(b, []);
    byBranch.get(b).push(o);
  }
  return byBranch;
}

function fillPoolBadge(badge, st, taken, labels) {
  const frag = document.createDocumentFragment();
  if (taken) frag.appendChild(makeEl('span', 'taken-mark', labels.takenMark));
  if (!st) {
    frag.appendChild(makeEl('span', 'loading', '…'));
  } else if (st.open) {
    frag.appendChild(makeEl('span', 'open', `● ${labels.openBadge} · ${st.sectionsCount} ${labels.branchUnit} · ${st.enr}/${st.cap || '·'}`));
  } else {
    frag.appendChild(makeEl('span', 'closed', `● ${st.last ? `${labels.lastOpenedPrefix} ${st.last}` : labels.neverOpened}`));
  }
  badge.replaceChildren(frag);
}

function updatePoolBody() {
  if (!poolState || !currentProps || currentProps.data?.kind !== 'pool') return;
  const { data, labels } = currentProps;
  const status = data.status || {};
  const openCount = Object.values(status).filter((s) => s && s.open).length;
  poolState.statusEl.textContent = `${data.options.length} ${labels.alternativesWord} · ${openCount} ${labels.openThisTermWord}`;

  const groups = buildPoolGroups(data, poolState.query, poolState.sortKey);
  const takenSet = new Set(data.taken || []);
  const big = data.options.length > 30;
  const searching = poolState.query.trim().length > 0;
  const orderKey = [...groups.entries()].map(([b, items]) => `${b}:${items.map((o) => o.code).join(',')}`).join('|');

  // Aynı sıralama ve gruplarda mevcut satırların yalnızca rozet/durum alanını
  // güncelle: akış halinde gelen branş yanıtları DOM'u söküp titretmesin.
  if (poolState.lastOrderKey === orderKey && poolState.rowsByCode) {
    for (const [, items] of groups) {
      for (const o of items) {
        const entry = poolState.rowsByCode.get(o.code);
        if (!entry) continue;
        const taken = takenSet.has(o.code);
        entry.row.classList.toggle('pg-pool-taken', taken);
        fillPoolBadge(entry.badge, status[o.code], taken, labels);
      }
    }
    return;
  }

  const frag = document.createDocumentFragment();
  const rowsByCode = new Map();

  for (const [branch, items] of groups) {
    const det = makeEl('details', 'pg-pool-group');
    det.dataset.branch = branch;
    det.open = searching ? true : (poolState.groupOpen.has(branch) ? poolState.groupOpen.get(branch) : !big);

    const sum = document.createElement('summary');
    sum.append(document.createTextNode(`${branch} `));
    sum.appendChild(makeEl('span', '', String(items.length)));
    det.appendChild(sum);

    items.forEach((o, i) => {
      const st = status[o.code];
      const taken = takenSet.has(o.code);
      const row = makeEl('div', `pg-pool-row stagger-in${taken ? ' pg-pool-taken' : ''}`);
      row.style.animationDelay = `${Math.min(i * 25, 200)}ms`;

      const nameWrap = makeEl('div', 'pg-pool-name');
      nameWrap.appendChild(makeEl('b', '', o.code));
      const em = makeEl('em', '', o.name || labels.courseNameUnavailable);
      if (o.name) em.title = o.name;
      nameWrap.appendChild(em);

      const badge = makeEl('span', 'pg-pool-status-badge');
      fillPoolBadge(badge, st, taken, labels);

      const actions = makeEl('span', 'pg-pool-actions');
      const detBtn = makeEl('button', '', labels.detailButton);
      detBtn.type = 'button';
      detBtn.dataset.act = 'detay';
      detBtn.dataset.code = o.code;
      const crsBtn = makeEl('button', '', labels.openInCourses);
      crsBtn.type = 'button';
      crsBtn.dataset.act = 'courses';
      crsBtn.dataset.code = o.code;
      actions.append(detBtn, crsBtn);

      row.append(nameWrap, badge, actions);
      det.appendChild(row);
      rowsByCode.set(o.code, { row, badge });
    });

    frag.appendChild(det);
  }

  poolState.lastOrderKey = orderKey;
  poolState.rowsByCode = rowsByCode;
  poolState.groupsEl.replaceChildren(frag);
}

function mountPoolShell(container, props) {
  const { data, labels } = props;
  const head = makeHead(data.name, labels.electivePool, labels.closePoolAria, () => currentProps?.onClose?.());

  const controls = makeEl('div', 'pg-pool-head');
  const search = makeEl('input', 'pg-pool-search');
  search.type = 'search';
  search.placeholder = labels.poolSearchPlaceholder || '';
  if (labels.poolSearchAria) search.setAttribute('aria-label', labels.poolSearchAria);

  const sort = makeEl('select', 'pg-pool-sort');
  if (labels.sortAria) sort.setAttribute('aria-label', labels.sortAria);
  const sortOptions = [
    ['code', labels.sortByCode],
    ['name', labels.sortByName],
    ['open', labels.sortOpenFirst],
    ['cap', labels.sortSeatsFirst],
  ];
  for (const [val, label] of sortOptions) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label || val;
    sort.appendChild(opt);
  }
  controls.append(search, sort);

  const statusEl = makeEl('p', 'pg-pool-status');
  const groupsEl = makeEl('div', 'pg-pool-groups');

  poolState = {
    container,
    name: data.name,
    query: '',
    sortKey: 'code',
    groupOpen: new Map(),
    statusEl,
    groupsEl,
  };

  search.addEventListener('input', () => {
    if (!poolState) return;
    poolState.query = search.value;
    updatePoolBody();
  });
  sort.addEventListener('change', () => {
    if (!poolState) return;
    poolState.sortKey = sort.value;
    updatePoolBody();
  });
  groupsEl.addEventListener('toggle', (ev) => {
    const det = ev.target;
    if (!poolState || !det?.classList?.contains('pg-pool-group')) return;
    const branch = det.dataset.branch;
    if (branch && !poolState.query.trim()) poolState.groupOpen.set(branch, det.open);
  }, true);
  groupsEl.addEventListener('click', (ev) => {
    const btn = ev.target.closest('button[data-act]');
    if (!btn || !groupsEl.contains(btn)) return;
    const code = btn.dataset.code;
    if (!code) return;
    if (btn.dataset.act === 'detay') currentProps?.onOpenCourseDetail?.(code);
    else if (btn.dataset.act === 'courses') currentProps?.onOpenInCourses?.(code);
  });

  container.replaceChildren(head, controls, statusEl, groupsEl);
}

export function mountPrereqDetail(container, props) {
  host = container;
  currentProps = props;
  if (!container) return;
  const data = props?.data;
  if (!data) {
    poolState = null;
    container.replaceChildren();
    return;
  }
  if (data.kind === 'course') {
    poolState = null;
    renderCourseDetail(container, props);
    return;
  }
  const samePool = poolState
    && poolState.container === container
    && poolState.name === data.name
    && container.contains(poolState.groupsEl);
  if (!samePool) mountPoolShell(container, props);
  updatePoolBody();
}

export function unmountPrereqDetail() {
  if (host) host.replaceChildren();
  host = null;
  currentProps = null;
  poolState = null;
}
