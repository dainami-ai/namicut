/** Original vector wallpapers inspired by classic desktop eras; no Apple artwork bundled. */
export const WALLPAPERS = [
  {
    id: "aqua-blue",
    name: "Aqua blue",
    family: "Aqua",
    colors: ["#062d70", "#73cff1", "#d4f4ff"],
  },
  {
    id: "aqua-graphite",
    name: "Aqua graphite",
    family: "Aqua",
    colors: ["#202b39", "#8597ac", "#e7edf4"],
  },
  {
    id: "aqua-jade",
    name: "Aqua jade",
    family: "Aqua",
    colors: ["#073e4a", "#53c7c0", "#cdf6df"],
  },
  {
    id: "aurora-violet",
    name: "Violet aurora",
    family: "Aurora",
    colors: ["#0b072b", "#794fbb", "#ea82dc"],
  },
  {
    id: "aurora-green",
    name: "Northern lights",
    family: "Aurora",
    colors: ["#031c2b", "#35a798", "#c0f8ac"],
  },
  {
    id: "galaxy",
    name: "Deep galaxy",
    family: "Galaxy",
    colors: ["#090a26", "#6849a2", "#f9b7e4"],
  },
  {
    id: "galaxy-blue",
    name: "Blue nebula",
    family: "Galaxy",
    colors: ["#020d26", "#306bc1", "#b6daff"],
  },
  {
    id: "mountain-day",
    name: "Alpine morning",
    family: "Landscape",
    colors: ["#96c6dc", "#657e93", "#f2d5b5"],
  },
  {
    id: "mountain-night",
    name: "Alpine night",
    family: "Landscape",
    colors: ["#0c2045", "#36476c", "#a3a8bf"],
  },
  {
    id: "dunes-day",
    name: "Desert daylight",
    family: "Dunes",
    colors: ["#7caed0", "#c89568", "#f7d3a2"],
  },
  {
    id: "dunes-night",
    name: "Desert dusk",
    family: "Dunes",
    colors: ["#142a4d", "#48516e", "#a88d9c"],
  },
  {
    id: "coast",
    name: "Pacific coast",
    family: "Landscape",
    colors: ["#6ba8c5", "#335f76", "#9bbbaf"],
  },
  {
    id: "waves-coral",
    name: "Coastal coral",
    family: "Waves",
    colors: ["#edc3ab", "#c75a65", "#603b75"],
  },
  {
    id: "waves-purple",
    name: "Violet waves",
    family: "Waves",
    colors: ["#36145f", "#9255ae", "#d7a1e7"],
  },
  {
    id: "waves-orange",
    name: "Golden waves",
    family: "Waves",
    colors: ["#9c2647", "#f1784f", "#ffe7a4"],
  },
  {
    id: "waves-green",
    name: "Valley green",
    family: "Waves",
    colors: ["#133c45", "#4e947c", "#d7d6a5"],
  },
  {
    id: "spectrum-blue",
    name: "Spectrum blue",
    family: "Spectrum",
    colors: ["#163e9e", "#5ea5ef", "#d9efff"],
  },
  {
    id: "spectrum-pink",
    name: "Spectrum pink",
    family: "Spectrum",
    colors: ["#882750", "#e98fae", "#ffe4db"],
  },
  {
    id: "spectrum-silver",
    name: "Spectrum silver",
    family: "Spectrum",
    colors: ["#464e5c", "#adb4c2", "#f4f5f8"],
  },
] as const;
export function wallpaperSVG(id: string, width = 1920, height = 1080): string {
  const theme = WALLPAPERS.find((t) => t.id === id);
  if (!theme) throw new Error("Unknown wallpaper");
  const [a, b, c] = theme.colors;
  let art = "";
  if (theme.family === "Aqua")
    art = Array.from(
      { length: 7 },
      (_, i) =>
        `<path d="M-150 ${140 + i * 70} C280 ${-110 + i * 85} 710 ${900 - i * 45} 1500 ${150 + i * 50} L1500 1000 H-150Z" fill="url(#g${i % 2})" opacity="${0.17 + i * 0.055}"/>`,
    ).join("");
  else if (theme.family === "Aurora" || theme.family === "Galaxy") {
    art = `<ellipse cx="670" cy="450" rx="720" ry="90" transform="rotate(-35 670 450)" fill="${b}" filter="url(#blur)"/><path d="M-100 860 Q300 -130 660 420 T1400 -100" fill="none" stroke="${c}" stroke-width="${theme.family === "Aurora" ? 65 : 18}" opacity=".5" filter="url(#blur)"/>`;
    art += Array.from(
      { length: 180 },
      (_, i) =>
        `<circle cx="${(i * 313 + 71) % 1200}" cy="${(i * i * 47 + 31) % 800}" r="${i % 7 === 0 ? 1.6 : 0.7}" fill="white" opacity="${0.25 + (i % 5) * 0.12}"/>`,
    ).join("");
  } else if (theme.family === "Dunes")
    art = `<path d="M0 540 Q600 170 1200 510 V800 H0Z" fill="${c}"/><path d="M0 570 Q360 280 760 560 T1300 530 V800 H0Z" fill="${b}"/><path d="M0 760 Q720 410 1200 640 V800 H0Z" fill="url(#g1)"/>`;
  else if (theme.family === "Landscape")
    art = `<path d="M0 650 210 340 340 460 550 170 740 450 970 230 1200 620 V800 H0Z" fill="${c}"/><path d="m550 170 190 280-130-90-60-15-75 40Z" fill="#f0f0eb" opacity=".8"/><path d="M0 660 250 440 430 630 680 390 940 640 1100 470 1200 610 V800 H0Z" fill="${b}"/><path d="M0 750 Q330 550 610 740 T1200 680 V800 H0Z" fill="${a}" opacity=".6"/>`;
  else
    art = Array.from(
      { length: 6 },
      (_, i) =>
        `<path d="M${-500 + i * 120} -200 Q${1200 - i * 150} ${300 + i * 70} ${-120 + i * 220} 1000 L1600 1000 V-200Z" fill="url(#g${i % 2})" opacity="${0.35 + i * 0.08}"/>`,
    ).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="g0" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient><linearGradient id="g1" x2="0.8" y2="1"><stop stop-color="${c}"/><stop offset="1" stop-color="${b}"/></linearGradient><filter id="blur"><feGaussianBlur stdDeviation="28"/></filter></defs><path fill="url(#g0)" d="M0 0h1200v800H0z"/>${art}</svg>`;
}
export function wallpaperDataURL(id: string): string {
  return (
    "data:image/svg+xml;charset=utf-8," + encodeURIComponent(wallpaperSVG(id))
  );
}
