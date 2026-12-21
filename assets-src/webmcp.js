// WebMCP: tarayıcıdaki yapay zeka ajanlarına sitenin araçlarını tanıtır.
// static-page.js ve app.js bunu yalnız tarayıcı API'yi destekliyorsa yükler.
// Araçlar /mcp sunucusundakilerle aynıdır; liste de çağrı da oradan gelir.
const rpc = async (method, params) => {
  const res = await fetch('/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(body.error.message);
  return body.result;
};

const { tools } = await rpc('tools/list');
for (const t of tools) {
  const execute = (args) => rpc('tools/call', { name: t.name, arguments: args || {} });
  const { name, title, description, inputSchema, annotations } = t;
  if (window.toolManager) {
    window.toolManager.registerTool({ name, title, annotations, naturalLanguageProperties: { description, inputSchema, outputSchema: { type: 'object' } }, execute });
  } else {
    document.modelContext.registerTool({ name, title, description, inputSchema, annotations, execute });
  }
}
