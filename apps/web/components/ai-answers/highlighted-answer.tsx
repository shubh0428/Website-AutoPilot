const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Answer text with the brand in the accent colour and competitor names underlined.
 * Names match case insensitively on word boundaries; longer names win over shorter overlaps.
 */
export function HighlightedAnswer({
  text,
  brand,
  competitors,
}: {
  text: string;
  brand: string[];
  competitors: string[];
}) {
  const terms = [
    ...brand.map((t) => ({ t, kind: "brand" as const })),
    ...competitors.map((t) => ({ t, kind: "competitor" as const })),
  ]
    .filter((x) => x.t.trim().length >= 2)
    .sort((a, b) => b.t.length - a.t.length);
  if (!terms.length) return <>{text}</>;
  const kindOf = new Map(terms.map((x) => [x.t.toLowerCase(), x.kind]));
  const re = new RegExp(`\\b(${terms.map((x) => escape(x.t)).join("|")})\\b`, "gi");
  const parts = text.split(re);
  return (
    <>
      {parts.map((p, i) => {
        if (i % 2 === 0) return p;
        return kindOf.get(p.toLowerCase()) === "brand" ? (
          <mark key={i} className="bg-transparent font-medium text-accent">
            {p}
          </mark>
        ) : (
          <span key={i} className="underline decoration-muted decoration-1 underline-offset-[3px]">
            {p}
          </span>
        );
      })}
    </>
  );
}
