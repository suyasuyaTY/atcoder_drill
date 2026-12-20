import type { QueryClient } from "@tanstack/react-query";

// 画面を開いたときのログインに固定する。Cookie が他タブで変わっても送信先を切り替えない。
let context: string | null = null;
let leaving = false;
let cache: QueryClient;
const requests = new AbortController();
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("drill-auth");

export function installSessionEvents(client: QueryClient) {
  cache = client;
  if (channel) channel.onmessage = () => leave("/login");
  // 戻る・進むで古い画面や入力がブラウザのキャッシュから復元されるのを防ぐ。
  window.addEventListener("pagehide", (e) => {
    if (e.persisted) document.documentElement.hidden = true;
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) window.location.reload();
  });
}

export function bindSession(contextId: string | null) {
  if (context !== null && context !== contextId) leave("/login");
  else context = contextId;
}

export function sessionChanged(destination: string) {
  channel?.postMessage("changed");
  leave(destination);
}

function leave(destination: string) {
  if (leaving) return;
  leaving = true;
  document.documentElement.hidden = true;
  requests.abort();
  cache.clear();
  window.location.replace(destination);
}

export function checkSessionError(status: number, code?: string) {
  if ((context && status === 401) || code === "context_changed" || code === "already_logged_in") leave("/login");
}

export function sessionFetch(input: RequestInfo | URL, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  if (context) headers.set("X-Drill-Context", context);
  return fetch(input, { ...init, headers, signal: requests.signal });
}
