import { useEffect, useRef, useState } from "react";

/** Where you are on Home: the front page, every project, the ones in no folder, one folder, or search. */
export type HomePlace = { page: "home" | "all" | "loose" | "search" } | { page: "folder"; id: string };
export type HomeView = "projects" | "posts" | "library";
type Spot = { view: HomeView; place: HomePlace; stage: string; project?: string };

/** Moves around Home, and remembers where search was opened from so closing it goes back there. */
export function useHomePlace({ home, show, reopen }: {
  home: boolean;
  /** Leaves the open video for Home. */
  show: () => void;
  /** Opens a video again (search was opened from its page). */
  reopen: (id: string) => void;
}) {
  const [view, setView] = useState<HomeView>("projects");
  const [place, setPlace] = useState<HomePlace>({ page: "home" });
  const [stage, setStage] = useState("All stages");
  /** The folder a new folder is being named in (null is the top level), or undefined. */
  const [naming, setNaming] = useState<string | null | undefined>(undefined);
  const from = useRef<Spot | null>(null);
  function put(spot: Spot) {
    from.current = null;
    setView(spot.view);
    setPlace(spot.place);
    setStage(spot.stage);
    setNaming(undefined);
  }
  const back = () => {
    const spot = from.current ?? { view: "projects" as const, place: { page: "home" as const }, stage: "All stages" };
    put(spot);
    return spot.project;
  };
  // A video opened from search comes back to where search was opened, not to an empty search.
  useEffect(() => { if (!home && place.page === "search") back(); }, [home]);
  return {
    view, place, stage, setStage, naming, setNaming,
    go(next: HomePlace, nextStage = "All stages") {
      put({ view: "projects", place: next, stage: nextStage });
      show();
    },
    openView(next: HomeView) {
      put({ view: next, place: { page: "home" }, stage: "All stages" });
      show();
    },
    nameFolderIn(parentId: string | null) {
      put({ view: "projects", place: parentId ? { page: "folder", id: parentId } : { page: "home" }, stage: "All stages" });
      setNaming(parentId);
      show();
    },
    /** `project` is the video on screen, when there is one. */
    search(project?: string) {
      if (home && view === "projects" && place.page === "search") {
        document.querySelector<HTMLInputElement>(".home-search-field input")?.focus();
        return;
      }
      const spot = { view, place, stage, project };
      put({ view: "projects", place: { page: "search" }, stage: "All stages" });
      from.current = spot;
      show();
    },
    closeSearch() {
      const project = back();
      if (project) reopen(project);
    },
  };
}
export type HomeNav = ReturnType<typeof useHomePlace>;
