import { useEffect, useState } from "react";
import { playBridge } from "./bridge";

const urls = new Map<string, Promise<string | null>>();

function coverUrl(id: string): Promise<string | null> {
  let url = urls.get(id);
  if (!url) {
    url = (playBridge?.cover(id) ?? Promise.resolve(null)).then((data) => (data ? URL.createObjectURL(new Blob([data], { type: "image/jpeg" })) : null));
    // A failed request is tried again next time.
    url.catch(() => urls.delete(id));
    urls.set(id, url);
  }
  return url;
}

/** The song's album cover as an object URL, or null while loading or without one. */
export function useCover(id: string | undefined): string | null {
  const [cover, setCover] = useState<{ id: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!id) return;
    let active = true;
    coverUrl(id).then(
      (url) => active && setCover({ id, url }),
      () => {},
    );
    return () => {
      active = false;
    };
  }, [id]);
  return cover && cover.id === id ? cover.url : null;
}

export function Cover({ id, title, className = "" }: { id: string; title: string; className?: string }) {
  const url = useCover(id);
  return (
    <span className={`cover ${className}`} aria-hidden>
      {url ? <img src={url} alt="" draggable={false} /> : <span className="cover__letter">{title.trim().charAt(0).toUpperCase()}</span>}
    </span>
  );
}
