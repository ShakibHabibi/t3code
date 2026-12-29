import { textDirection } from "~/textDirection";

export function StoryStateDot({ color }: { readonly color: string | null }) {
  return (
    <span
      aria-hidden
      className="size-2 shrink-0 rounded-full bg-muted-foreground"
      {...(color ? { style: { backgroundColor: color } } : {})}
    />
  );
}

export function StoryStateTag({
  name,
  color,
}: {
  readonly name: string;
  readonly color: string | null;
}) {
  return (
    <span
      className="inline-flex h-5 min-w-0 max-w-64 shrink-0 items-center gap-1.5 rounded-sm bg-secondary px-1.5 font-medium text-secondary-foreground text-xs"
      {...(color
        ? {
            style: {
              backgroundColor: `color-mix(in srgb, ${color} 18%, transparent)`,
              color: `color-mix(in srgb, ${color} 35%, var(--color-foreground))`,
            },
          }
        : {})}
    >
      <StoryStateDot color={color} />
      <span className="truncate" dir={textDirection(name)}>
        {name}
      </span>
    </span>
  );
}
