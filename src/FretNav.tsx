import { useEffect, useState, type RefObject } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
export const frets = Array.from({ length: 25 }, (_, i) => i);
export function FretNav({
  board,
}: {
  board: RefObject<HTMLDivElement | null>;
}) {
  const [ends, setEnds] = useState(3);
  useEffect(() => {
    const el = board.current!;
    function update() {
      setEnds(
        Number(el.scrollLeft < 1) +
          2 * Number(el.scrollLeft + el.clientWidth >= el.scrollWidth - 1),
      );
    }
    const observer = new ResizeObserver(update);
    observer.observe(el);
    observer.observe(el.firstElementChild!);
    el.addEventListener("scroll", update);
    update();
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, [board]);
  function move(sign: number) {
    const el = board.current!;
    const row = el.firstElementChild!;
    const step =
      (row.clientWidth - row.firstElementChild!.clientWidth) / frets.length;
    el.scrollBy({ left: sign * step * 4, behavior: "smooth" });
  }
  return ends === 3 ? null : (
    <div className="fretNav">
      <button
        aria-label="向低把位移动四品"
        disabled={!!(ends & 1)}
        onClick={() => move(-1)}
      >
        <ChevronLeft size={16} />
      </button>
      <button
        aria-label="向高把位移动四品"
        disabled={!!(ends & 2)}
        onClick={() => move(1)}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}
