// Thin fetch wrapper around the backend (served under /api; see vite.config.ts).
import type {
  DeckDto,
  NoteCreate,
  NoteUpdate,
  NoteWithCardsDto,
  ReviewRequest,
  ReviewResponse,
  SettingsDto,
  StudyCountsResponse,
  StudyNextResponse,
  UndoResponse,
  CardDto,
} from "shared";

const BASE = import.meta.env.VITE_API_BASE ?? "/api";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

/** Fired on any 401 so the app can show the login screen. */
export const UNAUTHENTICATED_EVENT = "veyora:unauthenticated";

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: "same-origin", headers: {} };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, init);
  } catch (err) {
    throw new ApiError(0, "network", err instanceof Error ? err.message : String(err));
  }
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (data ?? {}) as { error?: string; message?: string };
    if (res.status === 401 && path !== "/auth/login") window.dispatchEvent(new Event(UNAUTHENTICATED_EVENT));
    throw new ApiError(res.status, e.error ?? `http_${res.status}`, e.message);
  }
  return data as T;
}

const q = (params: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : "";
};

export const api = {
  login: (password: string) => request<{ ok: true }>("POST", "/auth/login", { password }),
  logout: () => request<{ ok: true }>("POST", "/auth/logout"),

  settings: () => request<SettingsDto>("GET", "/settings"),

  decks: () => request<DeckDto[]>("GET", "/decks"),
  createDeck: (name: string) => request<DeckDto>("POST", "/decks", { name }),
  deleteDeck: (id: string) => request<void>("DELETE", `/decks/${id}`),

  note: (id: string) => request<NoteWithCardsDto>("GET", `/notes/${id}`),
  createNote: (body: NoteCreate) => request<NoteWithCardsDto>("POST", "/notes", body),
  updateNote: (id: string, body: NoteUpdate) => request<NoteWithCardsDto>("PATCH", `/notes/${id}`, body),

  studyCounts: () => request<StudyCountsResponse>("GET", "/study/counts"),
  studyNext: (deck: string | undefined, limit = 20) =>
    request<StudyNextResponse>("GET", `/study/next${q({ deck, limit })}`),

  review: (body: ReviewRequest) => request<ReviewResponse>("POST", "/reviews", body),
  undo: () => request<UndoResponse>("POST", "/reviews/undo"),
  suspend: (cardId: string) => request<CardDto>("POST", `/cards/${cardId}/suspend`),
};

export function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "network") return "Không kết nối được server.";
    return err.message && err.message !== err.code ? `${err.code}: ${err.message}` : err.code;
  }
  return err instanceof Error ? err.message : String(err);
}
