import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, ApiError, errorText, UNAUTHENTICATED_EVENT } from "./api.js";
import { href, useRoute } from "./lib/route.js";
import { Browse } from "./screens/Browse.js";
import { Decks } from "./screens/Decks.js";
import { Import } from "./screens/Import.js";
import { Login } from "./screens/Login.js";
import { NoteForm } from "./screens/NoteForm.js";
import { Settings } from "./screens/Settings.js";
import { Study } from "./screens/Study.js";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      refetchOnWindowFocus: true,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <Shell />
    </QueryClientProvider>
  );
}

function Shell() {
  const qc = useQueryClient();
  // Settings are needed everywhere (scheduler config, TTS voice) and double as the session check.
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings, staleTime: 60_000 });
  const route = useRoute();
  // Any 401 (session expired, password changed) sends us back to the login screen.
  const [loggedOut, setLoggedOut] = useState(false);
  useEffect(() => {
    const on = () => setLoggedOut(true);
    window.addEventListener(UNAUTHENTICATED_EVENT, on);
    return () => window.removeEventListener(UNAUTHENTICATED_EVENT, on);
  }, []);

  if (loggedOut || (settings.error instanceof ApiError && settings.error.status === 401)) {
    return (
      <Login
        onDone={() => {
          setLoggedOut(false);
          void qc.resetQueries();
        }}
      />
    );
  }
  if (settings.isPending) return <main className="page center muted">Đang tải…</main>;
  if (settings.isError) {
    return (
      <main className="page center">
        <p className="error">{errorText(settings.error)}</p>
        <button className="btn" onClick={() => settings.refetch()}>
          Thử lại
        </button>
      </main>
    );
  }

  const logout = async () => {
    await api.logout().catch(() => undefined);
    qc.clear();
    setLoggedOut(true);
  };

  const deckId = "deckId" in route ? route.deckId : undefined;

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href={href({ name: "decks" })}>
          Veyora
        </a>
        <nav>
          <a className={route.name === "decks" || route.name === "study" ? "active" : ""} href={href({ name: "decks" })}>
            Decks
          </a>
          <a className={route.name === "add" || route.name === "import" ? "active" : ""} href={href({ name: "add", deckId })}>
            Thêm từ
          </a>
          <a className={route.name === "browse" ? "active" : ""} href={href({ name: "browse", deckId })}>
            Browse
          </a>
          <a className={route.name === "settings" ? "active" : ""} href={href({ name: "settings" })}>
            Settings
          </a>
          <button className="link" onClick={logout}>
            Đăng xuất
          </button>
        </nav>
      </header>
      {route.name === "decks" && <Decks />}
      {route.name === "study" && <Study key={route.deckId ?? "all"} deckId={route.deckId} settings={settings.data} />}
      {route.name === "add" && <NoteForm key={route.deckId ?? ""} initialDeckId={route.deckId} />}
      {route.name === "import" && <Import key={route.deckId ?? ""} initialDeckId={route.deckId} />}
      {route.name === "browse" && <Browse key={route.deckId ?? ""} initialDeckId={route.deckId} />}
      {route.name === "settings" && <Settings settings={settings.data} />}
    </div>
  );
}
