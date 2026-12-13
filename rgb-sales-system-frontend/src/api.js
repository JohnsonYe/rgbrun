const base = process.env.REACT_APP_API_URL || "https://ga6s88cd35.execute-api.us-west-1.amazonaws.com/prod";
const key = "rgb-session";
export const session = () => sessionStorage.getItem(key);
export const saveSession = token => sessionStorage.setItem(key, token);

export function endSession() {
  sessionStorage.removeItem(key);
  window.dispatchEvent(new Event("signed-out"));
}

export async function api(path, options = {}) {
  const token = session();
  const response = await fetch(base + path, {
    ...options,
    headers: {
      ...(options.body && { "Content-Type": "application/json" }),
      ...(token && { Authorization: "Bearer " + token }),
    },
  });
  if (response.status === 401 && token && token === session() && path !== "/accept") endSession();
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || "The request failed. Try again.");
  return result;
}

export const post = (path, data) => api(path, { method: "POST", body: JSON.stringify(data) });
