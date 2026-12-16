"use client";
// Vue 3D isométrique (sans librairie) : bâtiments transparents, véhicules en volumes.
// Glisser = déplacer la vue · molette = zoom · boutons = tourner de 90°.
import { useEffect, useMemo, useRef, useState } from "react";
import { batimentDe, type Objet } from "@/lib/plan-remisage";

type P3 = [number, number, number];

export default function Vue3D({ objets, selection, problemes, actifRef }: { objets: Objet[]; selection: string[]; problemes: Map<string, string[]>; actifRef?: React.RefObject<boolean> }) {
  const [rotation, setRotation] = useState(0);   // quarts de tour
  const [toits, setToits] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [decal, setDecal] = useState({ x: 0, y: 0 });
  const glisse = useRef<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  // Molette : écouteur natif non passif pour ne pas faire défiler la page en même temps
  useEffect(() => {
    const svg = svgRef.current; if (!svg) return;
    const molette = (e: WheelEvent) => {
      if (actifRef && !actifRef.current) return;   // inactif : la page défile
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      const f = Math.exp(-Math.max(-120, Math.min(120, delta)) * 0.0018);
      setZoom((z) => Math.min(20, Math.max(0.5, z * f)));
    };
    svg.addEventListener("wheel", molette, { passive: false });
    return () => svg.removeEventListener("wheel", molette);
  }, [actifRef]);

  const dessin = useMemo(() => {
    if (!objets.length) return null;
    const minX = Math.min(...objets.map((o) => o.x)), maxX = Math.max(...objets.map((o) => o.x + o.l));
    const minY = Math.min(...objets.map((o) => o.y)), maxY = Math.max(...objets.map((o) => o.y + o.w));
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const tourner = (x: number, y: number): [number, number] => {
      let dx = x - cx, dy = y - cy;
      for (let i = 0; i < ((rotation % 4) + 4) % 4; i++) [dx, dy] = [-dy, dx];
      return [dx, dy];
    };
    const proj = ([x, y, z]: P3) => [(x - y) * 0.866, (x + y) * 0.5 - z] as const;
    const pts = (ps: P3[]) => ps.map((p) => proj(p).map((v) => v.toFixed(2)).join(",")).join(" ");

    // Boîte tournée : coins min/max dans le repère de la vue
    const boite = (o: Objet) => {
      const c = [tourner(o.x, o.y), tourner(o.x + o.l, o.y), tourner(o.x + o.l, o.y + o.w), tourner(o.x, o.y + o.w)];
      const xs = c.map((p) => p[0]), ys = c.map((p) => p[1]);
      return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    };
    const faces = (o: Objet) => {
      const { x0, x1, y0, y1 } = boite(o);
      const h = o.h;
      return {
        sol: pts([[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]]),
        dessus: pts([[x0, y0, h], [x1, y0, h], [x1, y1, h], [x0, y1, h]]),
        arriereX: pts([[x0, y0, 0], [x0, y1, 0], [x0, y1, h], [x0, y0, h]]),
        arriereY: pts([[x0, y0, 0], [x1, y0, 0], [x1, y0, h], [x0, y0, h]]),
        avantX: pts([[x1, y0, 0], [x1, y1, 0], [x1, y1, h], [x1, y0, h]]),
        avantY: pts([[x0, y1, 0], [x1, y1, 0], [x1, y1, h], [x0, y1, h]]),
        profondeur: (x0 + x1) / 2 + (y0 + y1) / 2,
        b: { x0, x1, y0, y1 },
      };
    };
    // Toit en pignon : faîte sur la longueur réelle du bâtiment
    const toit = (o: Objet) => {
      const { x0, x1, y0, y1 } = boite(o);
      const h = o.h, f = o.faite ?? h;
      const surX = (rotation % 2 === 0) === (o.l >= o.w) ; // faîte parallèle à x dans la vue ?
      if (surX) {
        const ym = (y0 + y1) / 2;
        return [pts([[x0, y0, h], [x1, y0, h], [x1, ym, f], [x0, ym, f]]), pts([[x0, y1, h], [x1, y1, h], [x1, ym, f], [x0, ym, f]])];
      }
      const xm = (x0 + x1) / 2;
      return [pts([[x0, y0, h], [x0, y1, h], [xm, y1, f], [xm, y0, f]]), pts([[x1, y0, h], [x1, y1, h], [xm, y1, f], [xm, y0, f]])];
    };

    const batiments = objets.filter((o) => o.type === "batiment").map((o) => ({ o, f: faces(o) }));
    // Volumes pleins : véhicules et poteaux (un poteau monte jusqu'au plafond de son bâtiment)
    const vehicules = objets.filter((o) => o.type === "vehicule" || o.type === "poteau")
      .map((o) => ({ o, f: faces(o.type === "poteau" ? { ...o, h: batimentDe(o, objets)?.h ?? 14 } : o) }))
      .sort((a, b) => a.f.profondeur - b.f.profondeur);
    const interdits = objets.filter((o) => o.type === "interdit").map((o) => ({ o, f: faces(o) }));
    const plafonds = objets.filter((o) => o.type === "plafond").map((o) => ({ o, f: faces(o) }));

    // Cadre de la vue
    const tous: [number, number][] = [];
    for (const o of objets) {
      const { x0, x1, y0, y1 } = boite(o);
      for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as const) for (const z of [0, o.faite ?? o.h]) tous.push(proj([x, y, z]) as [number, number]);
    }
    const vx = Math.min(...tous.map((p) => p[0])), vX = Math.max(...tous.map((p) => p[0]));
    const vy = Math.min(...tous.map((p) => p[1])), vY = Math.max(...tous.map((p) => p[1]));
    return { batiments, vehicules, interdits, plafonds, toit, cadre: { x: vx - 20, y: vy - 20, l: vX - vx + 40, h: vY - vy + 40 }, proj };
  }, [objets, rotation]);

  if (!dessin) return <p className="p-6">Aucun objet à afficher.</p>;
  const { cadre } = dessin;
  const l = cadre.l / zoom, h = cadre.h / zoom;
  const vb = `${cadre.x + (cadre.l - l) / 2 - decal.x} ${cadre.y + (cadre.h - h) / 2 - decal.y} ${l} ${h}`;
  const bouton = "min-h-[36px] px-3 border-2 border-encre bg-white font-etiquette font-bold text-[14px]";

  return (
    <div className="relative h-full">
      <div className="absolute left-2 top-2 z-10 flex flex-wrap gap-2">
        <button type="button" className={bouton} onClick={() => setRotation((r) => r - 1)} title="Tourner la vue">↺</button>
        <button type="button" className={bouton} onClick={() => setRotation((r) => r + 1)} title="Tourner la vue">↻</button>
        <label className={`${bouton} inline-flex items-center gap-2`}><input type="checkbox" checked={toits} onChange={(e) => setToits(e.target.checked)} /> Toits</label>
        <button type="button" className={bouton} onClick={() => { setZoom(1); setDecal({ x: 0, y: 0 }); }}>Tout voir</button>
      </div>
      <svg ref={svgRef} viewBox={vb} className="h-full w-full touch-none cursor-grab bg-[#EFE6D2]"
        onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); glisse.current = { x: e.clientX, y: e.clientY, dx: decal.x, dy: decal.y }; }}
        onPointerMove={(e) => {
          const g = glisse.current; if (!g) return;
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const k = l / r.width;
          setDecal({ x: g.dx + (e.clientX - g.x) * k, y: g.dy + (e.clientY - g.y) * k });
        }}
        onPointerUp={() => { glisse.current = null; }}>
        {dessin.batiments.map(({ o, f }) => <polygon key={`s${o.id}`} points={f.sol} fill="#E8D9BA" stroke="#2A1D14" strokeWidth={0.6} />)}
        {dessin.batiments.map(({ o, f }) => (
          <g key={`a${o.id}`} fill="#8E2A1E" fillOpacity={0.1} stroke="#2A1D14" strokeWidth={0.4}>
            <polygon points={f.arriereX} /><polygon points={f.arriereY} />
          </g>
        ))}
        {dessin.interdits.map(({ o, f }) => <polygon key={o.id} points={f.sol} fill="#B4432F" fillOpacity={0.35} stroke="#8E2A1E" strokeWidth={0.4} strokeDasharray="2 1" />)}
        {dessin.vehicules.map(({ o, f }) => {
          const pb = problemes.has(o.id), choisi = selection.includes(o.id);
          const base = o.type === "poteau" ? "#3B2A1E" : pb ? "#B4432F" : "#6A97A3";
          return (
            <g key={o.id} stroke={choisi ? "#D9A441" : "#1E140D"} strokeWidth={choisi ? 1 : 0.35}>
              <title>{`${o.nom}${pb ? ` : ${problemes.get(o.id)!.join(", ")}` : ""}`}</title>
              <polygon points={f.avantX} fill={base} style={{ filter: "brightness(0.78)" }} />
              <polygon points={f.avantY} fill={base} style={{ filter: "brightness(0.9)" }} />
              <polygon points={f.dessus} fill={base} />
            </g>
          );
        })}
        {dessin.plafonds.map(({ o, f }) => (
          <g key={o.id} fill="#6A97A3" fillOpacity={0.3} stroke="#2F5C68" strokeWidth={0.4}>
            <title>{o.nom}</title><polygon points={f.dessus} /><polygon points={f.avantX} fillOpacity={0.12} /><polygon points={f.avantY} fillOpacity={0.12} />
          </g>
        ))}
        {dessin.batiments.map(({ o, f }) => (
          <g key={`f${o.id}`} fill="#8E2A1E" fillOpacity={toits ? 0.55 : 0.08} stroke="#2A1D14" strokeWidth={0.4}>
            <polygon points={f.avantX} /><polygon points={f.avantY} />
            {toits && (o.faite ? dessin.toit(o).map((p, i) => <polygon key={i} points={p} fill="#5C4A39" fillOpacity={0.9} />) : <polygon points={f.dessus} fill="#5C4A39" fillOpacity={0.9} />)}
            <text {...(() => { const [x, y] = dessin.proj([(f.b.x0 + f.b.x1) / 2, (f.b.y0 + f.b.y1) / 2, 0]); return { x, y }; })()}
              fontSize={Math.max(4, Math.min(o.l, o.w) / 4)} textAnchor="middle" fill="#1E140D" fillOpacity={1} stroke="none" fontWeight={700}>{o.nom}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}
