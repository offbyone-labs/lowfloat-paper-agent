// Lowfloat Labs paper-craft agents. Original characters drawn as inline SVG.
// Glide = folded paper plane (momentum). Plumb = plumb bob on a string (mean reversion).
// Dipper = little ladle (dip buyer). mood: "up" | "down" | "idle".
(function () {
  const INK = "#1F4FD8";
  const PENCIL = "#8A9099";
  const FILL = "#FFFFFF";
  const TINT = "#E8EEFC";
  const EYE = "#16181D";

  function face(x, y, gap, mood) {
    const l = x - gap / 2, r = x + gap / 2;
    const eyes =
      `<g class="eyes"><ellipse cx="${l}" cy="${y}" rx="3.2" ry="3.8" fill="${EYE}"/>` +
      `<ellipse cx="${r}" cy="${y}" rx="3.2" ry="3.8" fill="${EYE}"/>` +
      `<circle cx="${l + 1}" cy="${y - 1.4}" r="1" fill="#fff"/><circle cx="${r + 1}" cy="${y - 1.4}" r="1" fill="#fff"/></g>`;
    let mouth, brows = "";
    const my = y + 10;
    if (mood === "up") {
      mouth = `<path d="M${x - 6} ${my - 1} Q${x} ${my + 5} ${x + 6} ${my - 1}" fill="none" stroke="${EYE}" stroke-width="2" stroke-linecap="round"/>`;
    } else if (mood === "down") {
      mouth = `<path d="M${x - 5} ${my + 2} Q${x} ${my - 3} ${x + 5} ${my + 2}" fill="none" stroke="${EYE}" stroke-width="2" stroke-linecap="round"/>`;
      brows = `<path d="M${l - 4} ${y - 8} L${l + 3} ${y - 6}" stroke="${EYE}" stroke-width="1.6" stroke-linecap="round"/>` +
        `<path d="M${r + 4} ${y - 8} L${r - 3} ${y - 6}" stroke="${EYE}" stroke-width="1.6" stroke-linecap="round"/>`;
    } else {
      mouth = `<path d="M${x - 4} ${my} L${x + 4} ${my}" stroke="${EYE}" stroke-width="2" stroke-linecap="round"/>`;
    }
    return eyes + brows + mouth;
  }

  const draw = {
    glide(mood) {
      return `
        <g class="motion" stroke="${PENCIL}" stroke-width="2" stroke-linecap="round">
          <path d="M4 52 H16"/><path d="M2 61 H12"/><path d="M8 70 H18"/>
        </g>
        <g class="body" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round">
          <path d="M48 78 L110 24 L58 100 Z" fill="${TINT}"/>
          <path d="M14 58 L110 24 L48 78 Z" fill="${FILL}"/>
        </g>
        <g stroke="${PENCIL}" stroke-width="1" opacity=".7"><path d="M62 88 L74 74"/><path d="M68 88 L80 72"/></g>
        ${face(53, 53, 12, mood)}`;
    },
    plumb(mood) {
      return `
        <path d="M60 4 V30" stroke="${PENCIL}" stroke-width="2" stroke-dasharray="3 3"/>
        <g class="swing" stroke="${PENCIL}" stroke-width="1.6" fill="none" stroke-linecap="round">
          <path d="M24 60 Q20 72 26 84"/><path d="M96 60 Q100 72 94 84"/>
        </g>
        <g stroke="${INK}" stroke-width="2.5" stroke-linejoin="round">
          <rect x="49" y="28" width="22" height="12" rx="4" fill="${TINT}"/>
          <path d="M38 42 H82 Q90 62 60 110 Q30 62 38 42 Z" fill="${FILL}"/>
        </g>
        <g stroke="${PENCIL}" stroke-width="1" opacity=".7"><path d="M44 50 L50 44"/><path d="M44 58 L56 46"/></g>
        ${face(60, 62, 16, mood)}`;
    },
    dipper(mood) {
      return `
        <g stroke="${INK}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round">
          <path d="M84 56 L108 12" stroke-width="7"/>
          <path d="M84 56 L108 12" stroke="${FILL}" stroke-width="2.5"/>
          <path d="M18 56 H94 Q94 100 56 100 Q18 100 18 56 Z" fill="${FILL}"/>
          <ellipse cx="56" cy="56" rx="38" ry="7" fill="${TINT}"/>
        </g>
        <path class="drop" d="M56 106 Q60 112 56 116 Q52 112 56 106 Z" fill="${INK}" opacity=".55"/>
        <g stroke="${PENCIL}" stroke-width="1" opacity=".7"><path d="M26 70 L32 64"/><path d="M28 80 L38 70"/></g>
        ${face(57, 74, 18, mood)}`;
    },
  };

  window.Characters = {
    svg(id, mood = "idle", label = "") {
      if (!Object.prototype.hasOwnProperty.call(draw, id)) id = "glide";
      if (!["up", "down", "idle"].includes(mood)) mood = "idle";
      const body = draw[id](mood);
      return `<svg class="char char-${id} mood-${mood}" viewBox="0 0 120 120" role="img" aria-label="${label}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
    },
  };
})();
