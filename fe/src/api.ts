// Thin fetch wrapper around the backend (served under /api; see vite.config.ts).
import type {
  CardFilter,
  DeckDto,
  NoteImport,
  NoteImportResponse,
  SettingsPatch,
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
  return (await requestWithResponse<T>(method, path, body)).data;
}

async function requestWithResponse<T>(method: string, path: string, body?: unknown): Promise<{ data: T; res: Response }> {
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
  if (res.status === 204) return { data: undefined as T, res };
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (data ?? {}) as { error?: string; message?: string };
    if (res.status === 401 && path !== "/auth/login") window.dispatchEvent(new Event(UNAUTHENTICATED_EVENT));
    throw new ApiError(res.status, e.error ?? `http_${res.status}`, e.message);
  }
  return { data: data as T, res };
}

const q = (params: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : "";
};

export interface NoteQuery {
  deck?: string | undefined;
  q?: string | undefined;
  tag?: string | undefined;
  card?: CardFilter | undefined;
  limit?: number;
  offset?: number;
}

export const api = {
  login: (password: string) => request<{ ok: true }>("POST", "/auth/login", { password }),
  logout: () => request<{ ok: true }>("POST", "/auth/logout"),

  settings: () => request<SettingsDto>("GET", "/settings"),
  updateSettings: (patch: SettingsPatch) => request<SettingsDto>("PATCH", "/settings", patch),

  decks: () => request<DeckDto[]>("GET", "/decks"),
  createDeck: (name: string) => request<DeckDto>("POST", "/decks", { name }),
  deleteDeck: (id: string) => request<void>("DELETE", `/decks/${id}`),

  note: (id: string) => request<NoteWithCardsDto>("GET", `/notes/${id}`),
  createNote: (body: NoteCreate) => request<NoteWithCardsDto>("POST", "/notes", body),
  updateNote: (id: string, body: NoteUpdate) => request<NoteWithCardsDto>("PATCH", `/notes/${id}`, body),
  deleteNote: (id: string) => request<void>("DELETE", `/notes/${id}`),
  notes: async (params: NoteQuery): Promise<{ items: NoteWithCardsDto[]; total: number }> => {
    const { data, res } = await requestWithResponse<NoteWithCardsDto[]>("GET", `/notes${q({ ...params })}`);
    return { items: data, total: Number(res.headers.get("x-total-count") ?? data.length) };
  },
  importNotes: (body: NoteImport) => request<NoteImportResponse>("POST", "/notes/import", body),

  studyCounts: () => request<StudyCountsResponse>("GET", "/study/counts"),
  studyNext: (deck: string | undefined, limit = 20) =>
    request<StudyNextResponse>("GET", `/study/next${q({ deck, limit })}`),

  review: (body: ReviewRequest) => request<ReviewResponse>("POST", "/reviews", body),
  undo: () => request<UndoResponse>("POST", "/reviews/undo"),
  suspend: (cardId: string) => request<CardDto>("POST", `/cards/${cardId}/suspend`),
  unsuspend: (cardId: string) => request<CardDto>("POST", `/cards/${cardId}/unsuspend`),
};

export function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "network") return "Không kết nối được server.";
    return err.message && err.message !== err.code ? `${err.code}: ${err.message}` : err.code;
  }
  return err instanceof Error ? err.message : String(err);
}
