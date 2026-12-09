import type { VideoDetail } from "@/lib/queries";
import { cn } from "@/lib/utils";

/**
 * The transcript panel. With `onSelect`, each line is a button that jumps the
 * player there. Without it the text is read-only, for when there is no player
 * yet because a safety notice is still outstanding.
 */
export function Transcript({
  lines,
  activeId,
  onSelect,
}: {
  lines: VideoDetail["transcript"];
  activeId?: string;
  onSelect?: (startSeconds: number) => void;
}) {
  if (lines.length === 0) return null;

  return (
    <section className="mt-6 rounded-[18px] border-2 border-line bg-surface px-[26px] py-6">
      <h2 className="m-0 mb-1 text-[1.3em]">Transcript</h2>
      <p className="m-0 mb-4 text-[1.02em] text-muted">
        {onSelect
          ? "Tap any line to jump the video to that moment."
          : "Read what this session covers before you start."}
      </p>
      <ol className="m-0 flex list-none flex-col gap-1 p-0">
        {lines.map((line) => {
          const active = activeId === line.id;
          const content = (
            <>
              <span className="mr-3.5 font-semibold tabular-nums text-accent-dark">
                {line.timecode}
              </span>
              {line.text}
            </>
          );
          const layout = "flex w-full items-start rounded-[10px] p-3.5 text-left text-[1.08em] leading-normal";

          return (
            <li key={line.id}>
              {onSelect ? (
                <button
                  type="button"
                  onClick={() => onSelect(line.startSeconds)}
                  aria-current={active}
                  className={cn(layout, active ? "bg-accent-soft" : "hover:bg-accent-soft/60")}
                >
                  {content}
                </button>
              ) : (
                <p className={cn(layout, "m-0")}>{content}</p>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
