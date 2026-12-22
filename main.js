const { execFileSync } = require("child_process");
const { Feed } = require("feed");
const fs = require("fs");
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const BASE = "https://www.fanxinzhui.com";
const OUT_DIR = "data/dist";
const PAGE_SIZE = 30;
fs.mkdirSync(OUT_DIR, { recursive: true });

const fail = (err) => {
  console.error(err);
  process.exit(1);
};

// Cloudflare rejects node's TLS fingerprint (403) but accepts curl's, so the
// API is fetched through curl.
const curlGet = (url) =>
  execFileSync(
    "curl",
    [
      "-fsSL",
      "--compressed",
      "--max-time",
      "25",
      "-A",
      UA,
      "-H",
      "Accept: application/json, */*;q=0.8",
      "-H",
      "Accept-Language: zh-CN,zh;q=0.9,en;q=0.8",
      url,
    ],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }
  );

const fetchJson = async (url) => {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return JSON.parse(curlGet(url));
    } catch (err) {
      lastErr = err;
      console.error("fetch attempt " + attempt + " failed: " + url);
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 3000 * attempt));
      }
    }
  }
  throw lastErr;
};

const writeOut = (name, contents) =>
  fs.writeFileSync(OUT_DIR + "/" + name, contents);

function nl2p(lines) {
  return (
    "<p>" +
    lines
      .trim()
      .replace(/\r\n?/g, "\n")
      .replace(/\n{2,}/g, "</p><p>")
      .replace(/\n/g, "<br>") +
    "</p>"
  );
}

const cleanField = (value) => String(value || "").trim();

function buildDescription(resource) {
  const lines = [];
  const add = (label, value) => {
    const text = cleanField(value);
    if (text) lines.push(label + ": " + text);
  };
  add("导演", resource.director);
  add("编剧", resource.writer);
  add("主演", resource.actor);
  if (resource.categories && resource.categories.length) {
    lines.push("类型: " + resource.categories.join("/"));
  }
  if (resource.release_year) {
    lines.push(
      "首播日期: " +
        [resource.release_year, resource.release_day].filter(Boolean).join("-")
    );
  }
  const intro = cleanField(resource.intro);
  if (intro) lines.push(intro);
  return nl2p(lines.join("\n\n"));
}

function downloadLine(download) {
  const address = cleanField(download.address);
  const password = cleanField(download.password);
  let line = "";
  if (address) {
    let href = address;
    if (
      address.indexOf("pan.baidu.com") > 0 &&
      address.indexOf("?pwd=") < 0 &&
      password
    ) {
      href = address + "?pwd=" + password;
    }
    line += `<a href="${href}" target="_blank">${address}</a>`;
  }
  if (password) {
    if (line) line += "<br>";
    line += `<span>&nbsp;密码:&nbsp;</span><span>${password}</span>`;
  }
  return line;
}

function buildFeedItem(item) {
  const resource = item.resource || {};
  const episode =
    cleanField(item.season_episode) || cleanField(item.item_name) || String(item.id);
  const year = resource.release_year ? `(${resource.release_year})` : "";
  const baseTitle = resource.enname
    ? `${resource.cnname} ${resource.enname}${year}`
    : `${resource.cnname}${year ? " " + year : ""}`;
  const description = buildDescription(resource);
  const downloads = (item.downloads || [])
    .map(downloadLine)
    .filter(Boolean);
  const cover = cleanField(resource.poster);
  const img = cover
    ? `<img src="${cover}" referrerpolicy="no-referrer" />`
    : "";
  const links = downloads.length ? nl2p(downloads.join("\n")) : "";
  return {
    title: `${baseTitle} ${episode}`.trim(),
    date: new Date(item.updated_at || item.created_at),
    url: `${BASE}/rr/${resource.id}#${episode}`,
    description,
    image: cover,
    content: img + links + description,
    item_name: cleanField(item.item_name),
  };
}

async function main() {
  const data = await fetchJson(
    `${BASE}/api/v1/latest?page=1&page_size=${PAGE_SIZE}`
  );
  const items = Array.isArray(data.items) ? data.items : [];
  if (items.length === 0) {
    return fail("no entries returned from " + BASE + "/api/v1/latest");
  }
  const updates = items.map(buildFeedItem);
  const author = {
    name: "追新番",
    link: "http://www.fanxinzhui.com/",
    email: "zhuixinfan@qq.com",
  };
  const feed = new Feed({
    title: "追新番",
    description: "追新番最新更新",
    id: "http://www.fanxinzhui.com/",
    link: "http://www.fanxinzhui.com/",
    image: "http://www.fanxinzhui.com/res/logo.png",
    generator: "Zhuixinfan updater",
    feedLinks: {
      json: "https://etng.github.io/fanxinzhui_feed/fanxinzhui.json",
      atom: "https://etng.github.io/fanxinzhui_feed/fanxinzhui.atom",
      rss: "https://etng.github.io/fanxinzhui_feed/fanxinzhui.rss",
    },
    author: author,
  });
  updates.forEach((post) => {
    feed.addItem({
      title: post.title,
      id: post.url,
      link: post.url,
      description: post.description,
      content: post.content,
      author: [author],
      contributor: [author],
      date: post.date,
      image: post.image,
      ...(post.item_name
        ? { extensions: [{ name: "_fanxinzhui", objects: { item_name: post.item_name } }] }
        : {}),
    });
  });

  feed.addCategory("TV");
  feed.addCategory("Jpanese");
  feed.addContributor(author);
  // RSS 2.0
  writeOut("fanxinzhui.rss", feed.rss2());
  //  Atom 1.0
  writeOut("fanxinzhui.atom", feed.atom1());
  // JSON Feed 1.0
  writeOut("fanxinzhui.json", feed.json1());
  writeOut("index.htm", "<h1>404 Not Found!</h1>");
  writeOut(
    "README.md",
    "[Subscribe](https://etng.github.io/fanxinzhui_feed/fanxinzhui.rss)"
  );
  console.log("wrote " + updates.length + " items to " + OUT_DIR);
}

main().catch(fail);
