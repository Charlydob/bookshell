(function publishBookshellRelease(root) {
  const release = Object.freeze({
    version: "2026-12-03-water1",
    build: "water1",
    releasedAt: "2026-12-03",
    cachePrefix: "bookshell-",
  });

  root.__BOOKSHELL_RELEASE__ = release;
})(globalThis);
