// Hash routes: #/ (decks), #/study/<deckId|all>, #/add?deck=<id>.
import { useEffect, useState } from "react";

export type Route =
  | { name: "decks" }
  | { name: "study"; deckId: string | undefined }
  | { name: "add"; deckId: string | undefined };

export function parseRoute(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#/, "").split("?");
  const parts = path.split("/").filter(Boolean);
  const params = new URLSearchParams(query);
  if (parts[0] === "study") {
    const id = parts[1];
    return { name: "study", deckId: id === undefined || id === "all" ? undefined : decodeURIComponent(id) };
  }
  if (parts[0] === "add") return { name: "add", deckId: params.get("deck") ?? undefined };
  return { name: "decks" };
}

export function href(route: Route): string {
  switch (route.name) {
    case "decks":
      return "#/";
    case "study":
      return `#/study/${route.deckId === undefined ? "all" : encodeURIComponent(route.deckId)}`;
    case "add":
      return route.deckId === undefined ? "#/add" : `#/add?deck=${encodeURIComponent(route.deckId)}`;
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
