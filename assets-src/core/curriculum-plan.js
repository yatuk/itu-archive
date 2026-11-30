// Müfredat yarıyıl görünümü (vanilla DOM): dersplanim.js'in textContent ile
// oluşturduğu yarıyıl fragment'ini tutarlı .curriculum-plan-root kabuğuna sarar.
// Tüm satır, not ve şube eylemleri #dp-semesters üzerindeki olay delegasyonundadır.

let host = null;

function render(container, props = {}) {
  const { html = '', empty = false, emptyMessage = '', ariaLabel = '' } = props;
  if (empty) {
    const root = document.createElement('div');
    root.className = 'curriculum-plan-root cp-empty';
    root.setAttribute('role', 'status');
    root.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m13.5 8.5-5 5"/><path d="m8.5 8.5 5 5"/><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>';
    const strong = document.createElement('strong');
    strong.textContent = emptyMessage;
    root.appendChild(strong);
    container.replaceChildren(root);
    return;
  }
  const root = document.createElement('div');
  root.className = 'curriculum-plan-root';
  root.setAttribute('role', 'region');
  if (ariaLabel) root.setAttribute('aria-label', ariaLabel);
  const grid = document.createElement('div');
  grid.className = 'cp-semester-grid';
  grid.innerHTML = html;
  root.appendChild(grid);
  container.replaceChildren(root);
}

export function mountCurriculum(container, props) {
  host = container;
  if (host) render(host, props);
}

export function updateCurriculum(props) {
  if (host) render(host, props);
}

export function unmountCurriculum() {
  if (host) host.replaceChildren();
  host = null;
}
