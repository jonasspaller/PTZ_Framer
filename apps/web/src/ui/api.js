let browserCredentials = '';

async function request(path, method = 'GET', body) {
  const headers = body === undefined ? {} : { 'content-type': 'application/json' };
  if (browserCredentials) headers.authorization = `Basic ${browserCredentials}`;
  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const isJson = response.headers.get('content-type')?.includes('application/json');
  const result = isJson ? await response.json() : { error: await response.text() };
  if (!response.ok) {
    const error = new Error(result.error || `API request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return result;
}

const browserApi = {
  getStatus: () => request('/api/status'),
  getSettings: () => request('/api/settings'),
  getPlugins: () => request('/api/plugins'),
  installPlugin: (pluginId) => request(`/api/plugins/${encodeURIComponent(pluginId)}/install`, 'POST'),
  uninstallPlugin: (pluginId) => request(`/api/plugins/${encodeURIComponent(pluginId)}/uninstall`, 'POST'),
  setAutomationEnabled: (enabled) => request('/api/automation', 'PUT', { enabled }),
  authenticate: async (username, password) => {
    browserCredentials = btoa(Array.from(new TextEncoder().encode(`${username}:${password}`), (byte) => String.fromCharCode(byte)).join(''));
    try { await request('/api/status'); }
    catch (error) { browserCredentials = ''; throw error; }
  },
  saveSettings: (config) => request('/api/settings', 'PUT', config),
  connect: () => request('/api/connect', 'POST'),
  setMicrophoneStatus: (systemId, seatNumber, active) => request(
    `/api/microphones/${encodeURIComponent(systemId)}/seats/${encodeURIComponent(seatNumber)}`, 'PUT', { active }
  ),
  controlCamera: (cameraId, action, value) => request(
    `/api/cameras/${encodeURIComponent(cameraId)}/control`, 'POST', { action, value }
  ),
  getCameraNdiStatus: (cameraId) => request(`/api/cameras/${encodeURIComponent(cameraId)}/ndi`),
  getCameraNdiFrame: async (cameraId, after) => {
    const response = await fetch(`/api/cameras/${encodeURIComponent(cameraId)}/ndi/frame?after=${after}`, {
      headers: browserCredentials ? { authorization: `Basic ${browserCredentials}` } : {}
    });
    if (response.status === 204) return null;
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || `API request failed (${response.status}).`);
    }
    return { seq: Number(response.headers.get('x-frame-seq')), data: await response.arrayBuffer() };
  },
  setAtemProgramInput: (switcherId, inputNumber) => request(
    `/api/atem/${encodeURIComponent(switcherId)}/program`, 'POST', { inputNumber }
  ),
  subscribeStatus: (onStatus) => {
    if (browserCredentials) {
      let closed = false;
      const refresh = () => request('/api/status').then((status) => { if (!closed) onStatus(status); }).catch(() => {});
      refresh();
      const timer = setInterval(refresh, 500);
      return () => { closed = true; clearInterval(timer); };
    }
    const events = new EventSource('/api/events');
    events.addEventListener('status', (event) => {
      try { onStatus(JSON.parse(event.data)); } catch { /* Ignore malformed status updates. */ }
    });
    return () => events.close();
  }
};

const electronBridge = typeof window !== 'undefined' ? window.ptzControl : null;
const electronApi = electronBridge ? {
  ...electronBridge,
  subscribeStatus: (onStatus) => {
    let closed = false;
    const refresh = () => electronBridge.getStatus().then((status) => { if (!closed) onStatus(status); }).catch(() => {});
    refresh();
    const timer = setInterval(refresh, 500);
    return () => { closed = true; clearInterval(timer); };
  }
} : null;

export const ptzControl = electronApi || browserApi;
