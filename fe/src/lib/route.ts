// Hash routes: #/ (decks), #/study/<deckId|all>, #/add?deck=<id>, #/browse?deck=<id>,
// #/import?deck=<id>, #/settings.
import { useEffect, useState } from "react";

export type Route =
  | { name: "decks" }
  | { name: "study"; deckId: string | undefined }
  | { name: "add"; deckId: string | undefined }
  | { name: "browse"; deckId: string | undefined }
  | { name: "import"; deckId: string | undefined }
  | { name: "settings" };

export function parseRoute(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#/, "").split("?");
  const parts = path.split("/").filter(Boolean);
  const params = new URLSearchParams(query);
  const deckId = params.get("deck") ?? undefined;
  switch (parts[0]) {
    case "study": {
      const id = parts[1];
      return { name: "study", deckId: id === undefined || id === "all" ? undefined : decodeURIComponent(id) };
    }
    case "add":
    case "browse":
    case "import":
      return { name: parts[0], deckId };
    case "settings":
      return { name: "settings" };
    default:
      return { name: "decks" };
  }
}

export function href(route: Route): string {
  switch (route.name) {
    case "decks":
      return "#/";
    case "settings":
      return "#/settings";
    case "study":
      return `#/study/${route.deckId === undefined ? "all" : encodeURIComponent(route.deckId)}`;
    case "add":
    case "browse":
    case "import":
      return route.deckId === undefined ? `#/${route.name}` : `#/${route.name}?deck=${encodeURIComponent(route.deckId)}`;
  }
}

export function navigate(route: Route): void {
  window.location.hash = href(route);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
