import type { CuisineArtKind } from "@/lib/storefront";

/** Small inline-SVG food illustrations (no photos, no external images). Drawn on a 300x160 canvas, decorative only. */
const BG: Record<CuisineArtKind, string> = {
  biryani: "linear-gradient(135deg, #5a2a17 0%, #3a1a10 100%)",
  dosa: "linear-gradient(135deg, #5d4219 0%, #3c2a14 100%)",
  curry: "linear-gradient(135deg, #5b2418 0%, #381711 100%)",
  chaat: "linear-gradient(135deg, #4d3a14 0%, #2f2410 100%)",
  noodles: "linear-gradient(135deg, #4a2418 0%, #2d1812 100%)",
  dessert: "linear-gradient(135deg, #51213a 0%, #301528 100%)",
  plate: "linear-gradient(135deg, #3d2a1c 0%, #26190f 100%)",
};

function Shadow() { return <ellipse cx="150" cy="128" rx="92" ry="13" fill="#000" opacity=".38" />; }

function Art({ kind }: { kind: CuisineArtKind }) {
  switch (kind) {
    case "biryani":
      return (<>
        <Shadow />
        <ellipse cx="150" cy="104" rx="76" ry="16" fill="#b85a2e" />
        <path d="M74 92 Q150 134 226 92 Z" fill="#c8693a" />
        <ellipse cx="150" cy="90" rx="76" ry="22" fill="#f4e7c5" />
        <ellipse cx="150" cy="88" rx="64" ry="16" fill="#fbf1d6" />
        <path d="M100 86 Q125 70 150 84 T200 80" stroke="#8a4a24" strokeWidth="5" fill="none" strokeLinecap="round" />
        <circle cx="122" cy="82" r="6" fill="#7a3d1e" /><circle cx="150" cy="88" r="7" fill="#c9622c" /><circle cx="178" cy="82" r="5" fill="#7a3d1e" />
        <path d="M186 74 q10 -10 18 -4 q-6 9 -18 4Z" fill="#6aa84f" /><path d="M96 90 q-10 4 -14 -2 q8 -6 14 2Z" fill="#6aa84f" />
        <path d="M132 50 q-8 10 0 20 M146 44 q-8 12 0 24 M160 50 q-8 10 0 20" stroke="#fff" strokeOpacity=".35" strokeWidth="3" fill="none" strokeLinecap="round" />
      </>);
    case "dosa":
      return (<>
        <Shadow />
        <ellipse cx="150" cy="100" rx="92" ry="22" fill="#efece4" />
        <ellipse cx="150" cy="97" rx="82" ry="17" fill="#fbf9f3" />
        <path d="M68 96 Q110 38 232 70 Q190 104 68 96 Z" fill="#d79b43" />
        <path d="M84 94 Q120 56 214 74 Q180 96 84 94Z" fill="#e8b25c" opacity=".8" />
        <circle cx="106" cy="104" r="11" fill="#fff" stroke="#d9d6cc" strokeWidth="2" /><circle cx="132" cy="108" r="9" fill="#d9532a" />
      </>);
    case "curry":
      return (<>
        <Shadow />
        <path d="M70 92 Q70 126 150 126 Q230 126 230 92 Z" fill="#2f3f5c" />
        <ellipse cx="150" cy="92" rx="80" ry="22" fill="#e1713a" />
        <ellipse cx="150" cy="91" rx="70" ry="17" fill="#ee8a4c" />
        <rect x="112" y="78" width="16" height="14" rx="3" fill="#fbecd0" /><rect x="142" y="84" width="16" height="14" rx="3" fill="#fbecd0" /><rect x="168" y="76" width="16" height="14" rx="3" fill="#fbecd0" />
        <path d="M236 98 q22 -22 36 -4 q-14 22 -36 4Z" fill="#e8c07a" />
      </>);
    case "chaat":
      return (<>
        <Shadow />
        <ellipse cx="150" cy="104" rx="84" ry="19" fill="#e9e3d3" />
        <ellipse cx="150" cy="101" rx="74" ry="14" fill="#f8f4e8" />
        <circle cx="112" cy="90" r="17" fill="#d8a24d" /><circle cx="150" cy="82" r="19" fill="#e0ad58" /><circle cx="188" cy="90" r="17" fill="#d8a24d" />
        <path d="M100 86 q12 -12 24 0 M138 78 q12 -12 24 0 M176 86 q12 -12 24 0" stroke="#3d7a3a" strokeWidth="5" fill="none" strokeLinecap="round" />
        <circle cx="150" cy="80" r="5" fill="#b1331f" />
      </>);
    case "noodles":
      return (<>
        <Shadow />
        <path d="M72 90 Q72 126 150 126 Q228 126 228 90 Z" fill="#b8352a" />
        <ellipse cx="150" cy="90" rx="78" ry="21" fill="#e9c372" />
        <path d="M92 90 q15 -16 30 0 t30 0 t30 0 t30 0" stroke="#c99a41" strokeWidth="5" fill="none" strokeLinecap="round" />
        <path d="M100 96 q15 -12 30 0 t30 0 t30 0" stroke="#f3d78f" strokeWidth="4" fill="none" strokeLinecap="round" />
        <circle cx="126" cy="84" r="5" fill="#6aa84f" /><circle cx="170" cy="86" r="5" fill="#d9532a" />
        <path d="M200 40 L248 76 M212 36 L258 70" stroke="#d9b779" strokeWidth="5" strokeLinecap="round" />
      </>);
    case "dessert":
      return (<>
        <Shadow />
        <ellipse cx="150" cy="104" rx="76" ry="17" fill="#e8dfe4" />
        <ellipse cx="150" cy="101" rx="66" ry="13" fill="#faf6f8" />
        <circle cx="122" cy="88" r="17" fill="#8a3b1f" /><circle cx="156" cy="84" r="19" fill="#9b4724" /><circle cx="184" cy="92" r="15" fill="#8a3b1f" />
        <circle cx="156" cy="78" r="5" fill="#f2d27a" opacity=".8" /><circle cx="118" cy="82" r="4" fill="#f2d27a" opacity=".8" />
      </>);
    default:
      return (<>
        <Shadow />
        <ellipse cx="150" cy="102" rx="88" ry="21" fill="#e9e3d6" />
        <ellipse cx="150" cy="99" rx="64" ry="14" fill="#f8f4e8" />
        <ellipse cx="136" cy="94" rx="30" ry="9" fill="#e0a84f" /><ellipse cx="172" cy="96" rx="24" ry="8" fill="#6aa84f" />
        <circle cx="150" cy="90" r="6" fill="#d9532a" />
      </>);
  }
}

export function CuisineArt({ kind, className }: { kind: CuisineArtKind; className?: string }) {
  return (
    <div className={className} style={{ background: BG[kind] }} aria-hidden>
      <svg viewBox="0 0 300 160" className="h-full w-full" preserveAspectRatio="xMidYMid meet" focusable="false"><Art kind={kind} /></svg>
    </div>
  );
}
