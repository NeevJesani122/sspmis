const API_BASE = import.meta.env.VITE_API_BASE_URL || "/api";

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    ...options
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.message || `Request failed: ${response.status}`);
  }

  return data;
}

export const api = {
  call(functionName, ...args) {
    return request(`/${encodeURIComponent(functionName)}`, {
      method: "POST",
      body: JSON.stringify({ args })
    });
  },

  health() {
    return request("/health");
  }
};
