const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../api/lookup-title");

function lookup(params) {
  let result;
  handler({method: "GET", url: "/?" + new URLSearchParams(params)}, {
    setHeader() {},
    end(body) { result = JSON.parse(body); },
  });
  return result;
}

test("all catalog names resolve and plot requires explicit permission", () => {
  for (const category of ["anime", "movie", "game"]) {
    const entries = require("../catalog/" + category + ".json");
    assert.equal(entries.length, 30);
    for (const entry of entries) {
      for (const title of [entry.title, ...entry.aliases]) {
        const result = lookup({title, category});
        assert.equal(result.title, entry.title);
        assert.equal(result.plot, undefined);
        for (const field of ["premise", "reference", "theory", "joke"]) assert.ok(result[field]);
      }
      assert.equal(lookup({title: entry.title, category, spoilers: true}).plot, entry.plot);
    }
  }
});

test("distinguish ambiguity, missing titles and malformed requests", () => {
  assert.equal(lookup({title: "Avatar"}).status, "ambiguous");
  assert.equal(lookup({title: "avatar", category: "movie"}).status, "found");
  assert.equal(lookup({title: "unknown title"}).status, "missing");
  assert.equal(lookup({title: "!!!"}).status, "invalid");
  assert.equal(lookup({title: "AOT", spoilers: "false"}).plot, undefined);
});
