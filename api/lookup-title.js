const catalog = {
  anime: require("../catalog/anime.json"),
  movie: require("../catalog/movie.json"),
  game: require("../catalog/game.json"),
};

function normalize(value) {
  return value.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
}

const index = new Map();
for (const [category, entries] of Object.entries(catalog)) {
  for (const entry of entries) {
    for (const name of [entry.title, ...entry.aliases]) {
      const key = normalize(name);
      if (!index.has(key)) index.set(key, new Map());
      index.get(key).set(category, entry);
    }
  }
}

module.exports = function lookupTitle(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.statusCode = 405;
    return res.end();
  }
  const params = new URL(req.url, "http://localhost").searchParams;
  const title = params.get("title") || "";
  const category = params.get("category") || "";
  const key = normalize(title);
  if (!key || title.length > 120 || (category && !Object.hasOwn(catalog, category))) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ status: "invalid" }));
  }
  if (key === "avatar" && !category) {
    return res.end(JSON.stringify({ status: "ambiguous", categories: ["movie", "anime"] }));
  }
  const matches = index.get(key);
  if (!category && matches?.size > 1) {
    return res.end(JSON.stringify({ status: "ambiguous", categories: [...matches.keys()] }));
  }
  const kind = category || matches?.keys().next().value;
  const entry = matches?.get(kind);
  if (!entry) return res.end(JSON.stringify({ status: "missing" }));

  const { title: canonical, premise, reference, theory, joke, plot } = entry;
  res.setHeader("Cache-Control", "public, max-age=300, s-maxage=3600");
  return res.end(JSON.stringify({
    status: "found", title: canonical, category: kind, premise, reference, theory, joke,
    ...(params.get("spoilers") === "true" ? { plot } : {}),
  }));
};
